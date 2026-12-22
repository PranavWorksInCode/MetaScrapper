import type { Browser } from 'playwright-core';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { ExtractorError, RateLimitError } from '../errors.js';
import {
  type BatchSummaryRecord,
  buildProfileSummaryRow,
  exportBatchMasterReport,
  exportResult,
  PROFILE_SUMMARY_HEADERS,
  toBatchSummaryRecord,
  toCsvLine,
} from '../exporters/exportResults.js';
import type {
  BatchScanErrorEntry,
  BatchScanOptions,
  BatchScanReport,
  ExtractOptions,
  ProfileExtractionResult,
} from '../types.js';
import { normalizeFacebookTarget, normalizeUsername } from '../utils/concurrency.js';
import { loadUsernamesFromFile } from '../utils/fileLoader.js';
import { extractMetaProfile } from './metaExtractor.js';
import { launchHeadlessBrowser } from './scrollPaginator.js';

interface CheckpointState {
  completed: string[];
  failed: BatchScanErrorEntry[];
  pendingQueue: Array<{ username: string; depth: number }>;
  updatedAt: string;
}

export type ProfileExtractorFn = (options: ExtractOptions) => Promise<ProfileExtractionResult>;

/**
 * Extracts normalized candidate Instagram usernames from a profile's coauthors,
 * tagged users, caption mentions, and Instagram search/mention links.
 */
export function extractRelatedAccounts(
  result: ProfileExtractionResult,
  excludeSet: ReadonlySet<string>,
): string[] {
  const candidates = new Set<string>();
  const self = result.profile.username.toLowerCase();

  const tryAdd = (raw: string | null | undefined): void => {
    if (!raw) return;
    try {
      const normalized = normalizeUsername(raw);
      if (normalized !== self && !excludeSet.has(normalized)) {
        candidates.add(normalized);
      }
    } catch {
      // Ignore malformed handles
    }
  };

  for (const post of result.posts) {
    for (const handle of post.coauthors) tryAdd(handle);
    for (const handle of post.taggedUsers) tryAdd(handle);
    for (const handle of post.captionMentions) tryAdd(handle);
  }

  for (const mention of result.mentions) {
    tryAdd(mention.authorHandle);
    if (mention.domain.includes('instagram.com') && mention.url) {
      const match = mention.url.match(/instagram\.com\/([a-zA-Z0-9._]{1,30})\/?$/i);
      if (match?.[1]) tryAdd(match[1]);
    }
  }

  return [...candidates];
}

async function streamReadNdjsonSummaries(ndjsonPath: string): Promise<BatchSummaryRecord[]> {
  const summaries: BatchSummaryRecord[] = [];
  try {
    await fs.access(ndjsonPath);
  } catch {
    return summaries;
  }

  const rl = readline.createInterface({
    input: createReadStream(ndjsonPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as ProfileExtractionResult;
      summaries.push(toBatchSummaryRecord(parsed));
    } catch {
      // Skip partial trailing line if a previous run crashed mid-write
    }
  }
  return summaries;
}

async function readCheckpoint(checkpointPath: string): Promise<CheckpointState | null> {
  try {
    const raw = await fs.readFile(checkpointPath, 'utf8');
    return JSON.parse(raw) as CheckpointState;
  } catch {
    return null;
  }
}

/**
 * Runs a high-throughput, resumable batch & BFS auto-discovery scan across many accounts
 * without API keys, sharing a single browser instance and streaming NDJSON checkpoints.
 */
export async function runBatchScan(
  options: BatchScanOptions,
  extractorFn: ProfileExtractorFn = (opts) => extractMetaProfile(opts),
): Promise<BatchScanReport> {
  const startedAt = new Date().toISOString();
  const startPerf = performance.now();

  const outDir = path.resolve(options.outDir);
  await fs.mkdir(outDir, { recursive: true });

  const ndjsonPath = path.join(outDir, 'results.ndjson');
  const masterCsvPath = path.join(outDir, 'master_summary.csv');
  const checkpointPath = path.join(outDir, 'checkpoint.json');
  const reportJsonPath = path.join(outDir, 'scan_report.json');

  const maxAccounts = Math.max(1, options.maxAccounts ?? 50);
  const discoveryDepth = Math.max(0, options.discoveryDepth ?? 1);
  const discoverRelated = options.discoverRelated ?? false;
  const profileConcurrency = Math.max(1, Math.min(6, options.profileConcurrency ?? 2));
  const delayMs = Math.max(0, options.delayMs ?? 600);

  const platform = options.platform ?? 'instagram';
  const baseExtract: Omit<ExtractOptions, 'username' | 'sharedBrowser'> = {
    platform,
    ...(options.extractorOptions ?? {}),
    ...(options.fastMode
      ? {
          noBrowser: platform === 'instagram',
          maxPosts: options.extractorOptions?.maxPosts ?? (platform === 'facebook' ? 6 : 12),
          enrichPosts: false,
          maxEnrichPosts: 0,
          discoverMentions: false,
        }
      : {}),
  };

  // Load seed usernames from CLI + optional file.
  const seedSet = new Set<string>();
  const initialSeeds: string[] = [];

  const pushSeed = (raw: string): void => {
    try {
      const normalized =
        platform === 'facebook' || raw.toLowerCase().includes('facebook.com/')
          ? normalizeFacebookTarget(raw)
          : normalizeUsername(raw);
      if (!seedSet.has(normalized.toLowerCase())) {
        seedSet.add(normalized.toLowerCase());
        initialSeeds.push(normalized);
      }
    } catch {
      // Skip malformed seed
    }
  };

  for (const s of options.seedUsernames) pushSeed(s);
  if (options.inputFile) {
    const loaded = await loadUsernamesFromFile(options.inputFile);
    for (const u of loaded.usernames) pushSeed(u);
  }

  const completedSet = new Set<string>();
  const queuedOrVisited = new Set<string>();
  // Retain only compact summaries in memory; full posts stream directly to results.ndjson.
  const summaryRecords: BatchSummaryRecord[] = [];
  const errors: BatchScanErrorEntry[] = [];
  const queue: Array<{ username: string; depth: number }> = [];

  let skippedFromCheckpoint = 0;

  if (options.resume) {
    const existingSummaries = await streamReadNdjsonSummaries(ndjsonPath);
    for (const s of existingSummaries) {
      summaryRecords.push(s);
      const u = s.profile.username.toLowerCase();
      completedSet.add(u);
      queuedOrVisited.add(u);
    }
    const priorCheckpoint = await readCheckpoint(checkpointPath);
    if (priorCheckpoint) {
      for (const item of priorCheckpoint.pendingQueue) {
        if (!queuedOrVisited.has(item.username)) {
          queuedOrVisited.add(item.username);
          queue.push(item);
        }
      }
    }
    skippedFromCheckpoint = completedSet.size;
    // Ensure master_summary.csv exists and matches resumed records if missing.
    try {
      await fs.access(masterCsvPath);
    } catch {
      const header = toCsvLine(PROFILE_SUMMARY_HEADERS);
      const rows = summaryRecords.map((r) => toCsvLine(buildProfileSummaryRow(r))).join('');
      await fs.writeFile(masterCsvPath, header + rows, 'utf8');
    }
  } else {
    await fs.writeFile(ndjsonPath, '', 'utf8');
    await fs.writeFile(masterCsvPath, toCsvLine(PROFILE_SUMMARY_HEADERS), 'utf8');
  }

  for (const seed of initialSeeds) {
    if (!queuedOrVisited.has(seed)) {
      queuedOrVisited.add(seed);
      queue.push({ username: seed, depth: 0 });
    }
  }

  // Launch a single shared browser instance only when browser scroll mode may be triggered.
  const maxPosts = baseExtract.maxPosts ?? 24;
  const mayUseBrowser = !baseExtract.noBrowser && (baseExtract.forceBrowser || maxPosts > 12);
  let sharedBrowser: Browser | undefined;
  if (mayUseBrowser) {
    try {
      sharedBrowser = await launchHeadlessBrowser(baseExtract.browserPath);
    } catch {
      // Individual extractors will gracefully degrade to SSR if browser cannot launch
    }
  }

  let discoveredCount = 0;
  let totalAttempted = 0;
  let writeChain = Promise.resolve();
  let cooldownUntil = 0;

  const persistProgress = async (
    newResult?: ProfileExtractionResult,
    summary?: BatchSummaryRecord,
  ): Promise<void> => {
    writeChain = writeChain.then(async () => {
      if (newResult && summary) {
        await fs.appendFile(ndjsonPath, JSON.stringify(newResult) + '\n', 'utf8');
        await fs.appendFile(masterCsvPath, toCsvLine(buildProfileSummaryRow(summary)), 'utf8');
      }
      const state: CheckpointState = {
        completed: [...completedSet],
        failed: errors,
        pendingQueue: queue,
        updatedAt: new Date().toISOString(),
      };
      await fs.writeFile(checkpointPath, JSON.stringify(state, null, 2), 'utf8');
    });
    await writeChain;
  };

  try {
    let activeWorkers = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        if (summaryRecords.length >= maxAccounts) {
          return;
        }

        const next = queue.shift();
        if (!next) {
          if (activeWorkers === 0) return;
          await new Promise((r) => setTimeout(r, 40));
          continue;
        }
        if (completedSet.has(next.username)) continue;

        activeWorkers++;
        try {
          const now = Date.now();
          if (cooldownUntil > now) {
            await new Promise((r) => setTimeout(r, cooldownUntil - now));
          }

          totalAttempted++;
          try {
            const result = await extractorFn({
              ...baseExtract,
              username: next.username,
              sharedBrowser,
            });

            if (summaryRecords.length < maxAccounts) {
              const summary = toBatchSummaryRecord(result);
              summaryRecords.push(summary);
              completedSet.add(result.profile.username.toLowerCase());

              if (options.perAccountExports) {
                const perDir = path.join(outDir, 'profiles', result.profile.username);
                await exportResult(result, perDir, options.perAccountFormat ?? 'json');
              }

              if (discoverRelated && next.depth < discoveryDepth && summaryRecords.length + queue.length < maxAccounts) {
                const related = extractRelatedAccounts(result, queuedOrVisited);
                for (const handle of related) {
                  if (summaryRecords.length + queue.length >= maxAccounts) break;
                  queuedOrVisited.add(handle);
                  queue.push({ username: handle, depth: next.depth + 1 });
                  discoveredCount++;
                }
              }

              await persistProgress(result, summary);
            }
          } catch (err) {
            const entry: BatchScanErrorEntry =
              err instanceof ExtractorError
                ? {
                    username: next.username,
                    code: err.code,
                    message: err.message,
                    retryable: err.retryable,
                    timestamp: new Date().toISOString(),
                  }
                : {
                    username: next.username,
                    code: 'UNKNOWN_ERROR',
                    message: err instanceof Error ? err.message : String(err),
                    retryable: false,
                    timestamp: new Date().toISOString(),
                  };
            errors.push(entry);

            if (err instanceof RateLimitError) {
              const pauseMs = ((err.retryAfterSeconds ?? 10) + Math.random() * 4) * 1000;
              cooldownUntil = Math.max(cooldownUntil, Date.now() + Math.min(30_000, pauseMs));
            }
            await persistProgress();
          }

          if (delayMs > 0 && queue.length > 0 && summaryRecords.length < maxAccounts) {
            const jitter = Math.round(delayMs * (0.6 + Math.random() * 0.8));
            await new Promise((r) => setTimeout(r, jitter));
          }
        } finally {
          activeWorkers--;
        }
      }
    };

    const workers = Array.from({ length: profileConcurrency }, () => worker());
    await Promise.all(workers);
  } finally {
    await sharedBrowser?.close().catch(() => undefined);
  }

  const masterFiles = await exportBatchMasterReport(summaryRecords, errors, outDir, { writeCsv: false });

  const report: BatchScanReport = {
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startPerf),
    totalAttempted,
    succeededCount: summaryRecords.length - skippedFromCheckpoint,
    failedCount: errors.length,
    skippedFromCheckpoint,
    discoveredCount,
    outputFiles: {
      ndjsonPath,
      masterCsvPath,
      masterXlsxPath: masterFiles.masterXlsxPath,
      reportJsonPath,
      checkpointPath,
    },
    errors,
  };

  await fs.writeFile(reportJsonPath, JSON.stringify(report, null, 2), 'utf8');
  return report;
}
