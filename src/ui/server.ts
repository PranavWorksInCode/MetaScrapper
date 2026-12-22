import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ExtractorError, ValidationError } from '../errors.js';
import { exportResult } from '../exporters/exportResults.js';
import { runBatchScan, type ProfileExtractorFn } from '../extractors/batchScanner.js';
import { extractMetaProfile } from '../extractors/metaExtractor.js';
import type { BatchScanOptions, BatchScanReport, Platform, ProfileExtractionResult } from '../types.js';
import { renderDashboardHtml } from './dashboardHtml.js';

export type BatchScannerFn = (options: BatchScanOptions) => Promise<BatchScanReport>;

export interface UiServerOptions {
  port?: number;
  host?: string;
  outRoot?: string;
  openBrowser?: boolean;
  extractorFn?: ProfileExtractorFn;
  batchScannerFn?: BatchScannerFn;
}

interface DownloadEntry {
  filePath: string;
  downloadName: string;
  contentType: string;
}

const MAX_BODY_BYTES = 1_048_576;
const MAX_STORED_JOBS = 40;

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new ValidationError('Request payload exceeds 1MB limit.');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ValidationError('Request body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ExtractorError) throw err;
    throw new ValidationError('Invalid JSON request body.');
  }
}

function mapErrorStatus(err: unknown): number {
  if (err instanceof ExtractorError) {
    if (err.code === 'VALIDATION_ERROR') return 400;
    if (err.code === 'PROFILE_NOT_FOUND') return 404;
    if (err.code === 'PRIVATE_ACCOUNT') return 403;
    if (err.code === 'AUTH_WALL') return 401;
    if (err.code === 'RATE_LIMITED') return 429;
    return err.statusCode ?? 500;
  }
  return 500;
}

function openUrlInDefaultBrowser(url: string): void {
  const platform = os.platform();
  if (platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

/**
 * Starts the local HTTP Web UI server (`127.0.0.1`) with live extraction preview
 * and 1-click JSON, CSV, and XLSX downloads.
 */
export async function startUiServer(options: UiServerOptions = {}): Promise<{
  server: Server;
  url: string;
  port: number;
  close: () => Promise<void>;
}> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? Number.parseInt(process.env['PORT'] ?? '3456', 10);
  const outRoot = path.resolve(options.outRoot ?? path.join(process.cwd(), 'output', 'ui'));
  const extractorFn: ProfileExtractorFn = options.extractorFn ?? ((opts) => extractMetaProfile(opts));
  const batchScannerFn: BatchScannerFn = options.batchScannerFn ?? ((opts) => runBatchScan(opts, extractorFn));

  const jobs = new Map<string, Map<string, DownloadEntry>>();
  const dashboardHtml = renderDashboardHtml();

  const registerJob = (entries: Record<string, DownloadEntry>): string => {
    const jobId = crypto.randomUUID().slice(0, 12);
    const map = new Map<string, DownloadEntry>(Object.entries(entries));
    jobs.set(jobId, map);
    if (jobs.size > MAX_STORED_JOBS) {
      const oldestKey = jobs.keys().next().value;
      if (oldestKey) jobs.delete(oldestKey);
    }
    return jobId;
  };

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, `http://${host}`);
    const pathname = parsedUrl.pathname;

    try {
      if (method === 'GET' && pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(dashboardHtml);
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, branch: 'Expansion' });
        return;
      }

      if (method === 'POST' && pathname === '/api/extract') {
        const body = await readJsonBody(req);
        const platform: Platform | undefined =
          body['platform'] === 'facebook' ? 'facebook' : body['platform'] === 'instagram' ? 'instagram' : undefined;
        const username = typeof body['username'] === 'string' ? body['username'] : '';
        const maxPosts = typeof body['maxPosts'] === 'number' ? Math.max(1, Math.min(200, body['maxPosts'])) : 24;
        const maxEnrichPosts =
          typeof body['maxEnrichPosts'] === 'number' ? Math.max(0, Math.min(200, body['maxEnrichPosts'])) : 12;

        const result: ProfileExtractionResult = await extractorFn({
          platform,
          username,
          maxPosts,
          maxEnrichPosts,
          enrichPosts: maxEnrichPosts > 0,
          noBrowser: Boolean(body['noBrowser']),
          discoverMentions: body['discoverMentions'] !== false,
          allowPrivate: Boolean(body['allowPrivate']),
          cookies: typeof body['cookies'] === 'string' && body['cookies'].trim() ? body['cookies'].trim() : undefined,
        });

        const jobDir = path.join(outRoot, `${result.profile.username}_${Date.now()}`);
        const exported = await exportResult(result, jobDir, 'all');
        const u = result.profile.username;

        const entries: Record<string, DownloadEntry> = {};
        if (exported.xlsxPath) {
          entries['xlsx'] = {
            filePath: exported.xlsxPath,
            downloadName: `${u}_profile.xlsx`,
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          };
        }
        if (exported.jsonPath) {
          entries['json'] = {
            filePath: exported.jsonPath,
            downloadName: `${u}_profile.json`,
            contentType: 'application/json; charset=utf-8',
          };
        }
        const csvKeys: Array<[string, string]> = [
          [`${u}_profile.csv`, 'profileCsv'],
          [`${u}_posts.csv`, 'postsCsv'],
          [`${u}_locations.csv`, 'locationsCsv'],
          [`${u}_mentions.csv`, 'mentionsCsv'],
        ];
        for (const csvPath of exported.csvPaths ?? []) {
          const base = path.basename(csvPath);
          const match = csvKeys.find(([name]) => name === base);
          if (match) {
            entries[match[1]] = {
              filePath: csvPath,
              downloadName: base,
              contentType: 'text/csv; charset=utf-8',
            };
          }
        }

        const jobId = registerJob(entries);
        const downloads = Object.fromEntries(
          Object.keys(entries).map((key) => [key, `/api/download/${jobId}/${key}`]),
        );

        sendJson(res, 200, { result, downloads });
        return;
      }

      if (method === 'POST' && pathname === '/api/batch') {
        const body = await readJsonBody(req);
        const rawListText = typeof body['rawListText'] === 'string' ? body['rawListText'] : '';
        const seedUsernames = rawListText
          .split(/[\r\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);

        if (seedUsernames.length === 0) {
          throw new ValidationError('Enter at least one seed username or account handle.');
        }

        const platform: Platform = body['platform'] === 'facebook' ? 'facebook' : 'instagram';
        const jobDir = path.join(outRoot, `batch_${Date.now()}`);
        const report = await batchScannerFn({
          platform,
          seedUsernames,
          outDir: jobDir,
          maxAccounts: typeof body['maxAccounts'] === 'number' ? Math.max(1, Math.min(500, body['maxAccounts'])) : 10,
          discoveryDepth: typeof body['discoveryDepth'] === 'number' ? Math.max(0, Math.min(3, body['discoveryDepth'])) : 1,
          profileConcurrency:
            typeof body['profileConcurrency'] === 'number' ? Math.max(1, Math.min(5, body['profileConcurrency'])) : 2,
          discoverRelated: body['discoverRelated'] !== false,
          fastMode: body['fastMode'] !== false,
        });

        const ndjsonRaw = await fs.readFile(report.outputFiles.ndjsonPath, 'utf8').catch(() => '');
        const summaries = ndjsonRaw
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => {
            const r = JSON.parse(l) as ProfileExtractionResult;
            return {
              username: r.profile.username,
              fullName: r.profile.fullName,
              profileUrl: r.profile.profileUrl,
              followersCount: r.profile.followersCount,
              followersDisplay: r.profile.followersDisplay,
              followingCount: r.profile.followingCount,
              followingDisplay: r.profile.followingDisplay,
              postsCount: r.profile.postsCount,
              postsDisplay: r.profile.postsDisplay,
              locationsCount: r.locationHistory.chronological.length,
              mentionsCount: r.mentions.length,
            };
          });

        const entries: Record<string, DownloadEntry> = {
          masterXlsx: {
            filePath: report.outputFiles.masterXlsxPath,
            downloadName: 'master_report.xlsx',
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          },
          masterCsv: {
            filePath: report.outputFiles.masterCsvPath,
            downloadName: 'master_summary.csv',
            contentType: 'text/csv; charset=utf-8',
          },
          ndjson: {
            filePath: report.outputFiles.ndjsonPath,
            downloadName: 'results.ndjson',
            contentType: 'application/x-ndjson; charset=utf-8',
          },
          reportJson: {
            filePath: report.outputFiles.reportJsonPath,
            downloadName: 'scan_report.json',
            contentType: 'application/json; charset=utf-8',
          },
        };

        const jobId = registerJob(entries);
        const downloads = Object.fromEntries(
          Object.keys(entries).map((key) => [key, `/api/download/${jobId}/${key}`]),
        );

        sendJson(res, 200, { report, summaries, downloads });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/download/')) {
        const parts = pathname.split('/').filter(Boolean);
        const jobId = parts[2];
        const fileKey = parts[3];
        const entry = jobId && fileKey ? jobs.get(jobId)?.get(fileKey) : undefined;
        if (!entry) {
          sendJson(res, 404, { code: 'NOT_FOUND', message: 'Download link expired or invalid.' });
          return;
        }

        const data = await fs.readFile(entry.filePath);
        res.writeHead(200, {
          'Content-Type': entry.contentType,
          'Content-Disposition': `attachment; filename="${entry.downloadName}"`,
          'Content-Length': data.length,
        });
        res.end(data);
        return;
      }

      sendJson(res, 404, { code: 'NOT_FOUND', message: `Route ${method} ${pathname} not found.` });
    } catch (err) {
      const status = mapErrorStatus(err);
      if (err instanceof ExtractorError) {
        sendJson(res, status, err.toJSON());
      } else {
        sendJson(res, status, {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  const listenOnPort = (portToTry: number): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = (): void => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(portToTry, host);
    });

  if (requestedPort === 0) {
    await listenOnPort(0);
  } else {
    const candidates = [
      ...Array.from({ length: 11 }, (_, i) => requestedPort + i),
      0,
    ];
    let bound = false;
    let lastErr: unknown;
    for (const candidate of candidates) {
      try {
        await listenOnPort(candidate);
        bound = true;
        break;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'EADDRINUSE') throw err;
      }
    }
    if (!bound) throw lastErr;
  }

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  if (options.openBrowser) {
    openUrlInDefaultBrowser(url);
  }

  return {
    server,
    url,
    port: actualPort,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isDirectEntry =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  const openBrowser = process.argv.includes('--open');
  startUiServer({ openBrowser })
    .then(({ url }) => {
      console.log(`Meta Profile Data Extractor Web UI running at ${url}`);
      console.log('Press Ctrl+C to stop.');
    })
    .catch((err) => {
      console.error('Failed to start Web UI:', err);
      process.exit(1);
    });
}
