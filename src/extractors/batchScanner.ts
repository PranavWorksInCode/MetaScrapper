import type { Browser } from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ExtractorError, RateLimitError } from '../errors.js';
import { exportBatchMasterReport, exportResult } from '../exporters/exportResults.js';
import type {
  BatchScanErrorEntry,
  BatchScanOptions,
  BatchScanReport,
  ExtractOptions,
  ProfileExtractionResult,
} from '../types.js';
import { normalizeUsername } from '../utils/concurrency.js';
import { loadUsernamesFromFile } from '../utils/fileLoader.js';
import { extractInstagramProfile } from './instagramExtractor.js';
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

async function readNdjsonResults(ndjsonPath: string): Promise<ProfileExtractionResult[]> {
  try {
    const raw = await fs.readFile(ndjsonPath, 'utf8');
    return raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ProfileExtractionResult);
  } catch {
    return [];
  }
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
  extractorFn: ProfileExtractorFn = (opts) => extractInstagramProfile(opts),
): Promise<BatchScanReport> {
  const startedAt = new Date().toISOString();
  const startPerf = performance.now();

  const outDir = path.resolve(options.outDir);
  await fs.mkdir(outDir, { recursive: true });

  const ndjsonPath = path.join(outDir, 'results.ndjson');
  const checkpointPath = path.join(outDir, 'checkpoint.json');
  const reportJsonPath = path.join(outDir, 'scan_report.json');

  const maxAccounts = Math.max(1, options.maxAccounts ?? 50);
  const discoveryDepth = Math.max(0, options.discoveryDepth ?? 1);
  const discoverRelated = options.discoverRelated ?? false;
  const profileConcurrency = Math.max(1, Math.min(6, options.profileConcurrency ?? 2));
  const delayMs = Math.max(0, options.delayMs ?? 600);

  const baseExtract: Omit<ExtractOptions, 'username' | 'sharedBrowser'> = {
    ...(options.extractorOptions ?? {}),
    ...(options.fastMode
      ? {
          noBrowser: true,
          maxPosts: options.extractorOptions?.maxPosts ?? 12,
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
      const normalized = normalizeUsername(raw);
      if (!seedSet.has(normalized)) {
        seedSet.add(normalized);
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
  const results: ProfileExtractionResult[] = [];
  const errors: BatchScanErrorEntry[] = [];
  const queue: Array<{ username: string; depth: number }> = [];

  let skippedFromCheckpoint = 0;

  if (options.resume) {
    const existingResults = await readNdjsonResults(ndjsonPath);
    for (const r of existingResults) {
      results.push(r);
      const u = r.profile.username.toLowerCase();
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
  } else {
    await fs.writeFile(ndjsonPath, '', 'utf8');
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

  const persistProgress = async (newResult?: ProfileExtractionResult): Promise<void> => {
    writeChain = writeChain.then(async () => {
      if (newResult) {
        await fs.appendFile(ndjsonPath, JSON.stringify(newResult) + '\n', 'utf8');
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
        if (results.length >= maxAccounts) {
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

            if (results.length < maxAccounts) {
              results.push(result);
              completedSet.add(result.profile.username.toLowerCase());

              if (options.perAccountExports) {
                const perDir = path.join(outDir, 'profiles', result.profile.username);
                await exportResult(result, perDir, options.perAccountFormat ?? 'json');
              }

              if (discoverRelated && next.depth < discoveryDepth && results.length + queue.length < maxAccounts) {
                const related = extractRelatedAccounts(result, queuedOrVisited);
                for (const handle of related) {
                  if (results.length + queue.length >= maxAccounts) break;
                  queuedOrVisited.add(handle);
                  queue.push({ username: handle, depth: next.depth + 1 });
                  discoveredCount++;
                }
              }

              await persistProgress(result);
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

          if (delayMs > 0 && queue.length > 0 && results.length < maxAccounts) {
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

  const masterFiles = await exportBatchMasterReport(results, errors, outDir);

  const report: BatchScanReport = {
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startPerf),
    totalAttempted,
    succeededCount: results.length - skippedFromCheckpoint,
    failedCount: errors.length,
    skippedFromCheckpoint,
    discoveredCount,
    outputFiles: {
      ndjsonPath,
      masterCsvPath: masterFiles.masterCsvPath,
      masterXlsxPath: masterFiles.masterXlsxPath,
      reportJsonPath,
      checkpointPath,
    },
    errors,
  };

  await fs.writeFile(reportJsonPath, JSON.stringify(report, null, 2), 'utf8');
  return report;
}
