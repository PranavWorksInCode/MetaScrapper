#!/usr/bin/env node
import path from 'node:path';
import { ExtractorError } from './errors.js';
import { exportResult } from './exporters/exportResults.js';
import { extractInstagramProfile } from './extractors/instagramExtractor.js';
import type { ExportFormat } from './types.js';

interface CliArgs {
  usernames: string[];
  maxPosts: number;
  maxEnrichPosts: number;
  concurrency: number;
  format: ExportFormat;
  outDir: string;
  noBrowser: boolean;
  forceBrowser: boolean;
  noEnrich: boolean;
  noMentions: boolean;
  allowPrivate: boolean;
  browserPath?: string;
  cookies?: string;
  cacheTtlSeconds: number;
  help: boolean;
}

function printHelp(): void {
  console.log(`
Meta Profile Data Extractor (Instagram Public OSINT CLI)
Zero-API-key profile, infinite-scroll posts, location history, and mentions extractor.

Usage:
  meta-extract <username> [options]
  npm start -- <username> [options]

Options:
  -u, --username <handle>      Target Instagram username, @handle, or profile URL
  --usernames <a,b,c>          Comma-separated list of usernames for batch extraction
  -n, --max-posts <num>        Max posts to collect via SSR + infinite scroll (default: 24)
  --max-enrich <num>           Max posts to enrich for geotags/likes/tags (default: 12)
  -c, --concurrency <num>      Bounded concurrency for post enrichment (default: 4)
  -f, --format <fmt>           Output format: json | csv | xlsx | all (default: all)
  -o, --out-dir <dir>          Output directory (default: ./output/<username>)
  --no-browser                 Fast HTTP SSR only (no Playwright infinite scroll)
  --force-browser              Force browser scroll even when max-posts <= 12
  --no-enrich                  Skip individual post detail enrichment
  --no-mentions                Skip public web mention discovery
  --allow-private              Return header metadata for private accounts instead of failing
  --browser-path <path>        Explicit Chrome/Edge/Chromium executable path
  --cookies <header>           Optional Cookie header (or set IG_COOKIES env var)
  --cache-ttl <seconds>        TTL cache duration in seconds (0 disables, default: 300)
  -h, --help                   Show this help message
`);
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    usernames: [],
    maxPosts: 24,
    maxEnrichPosts: 12,
    concurrency: 4,
    format: 'all',
    outDir: '',
    noBrowser: false,
    forceBrowser: false,
    noEnrich: false,
    noMentions: false,
    allowPrivate: false,
    cookies: process.env['IG_COOKIES'],
    cacheTtlSeconds: 300,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token) continue;
    const next = argv[i + 1];

    switch (token) {
      case '-h':
      case '--help':
        args.help = true;
        break;
      case '-u':
      case '--username':
        if (next) {
          args.usernames.push(next);
          i++;
        }
        break;
      case '--usernames':
        if (next) {
          args.usernames.push(...next.split(',').map((s) => s.trim()).filter(Boolean));
          i++;
        }
        break;
      case '-n':
      case '--max-posts':
        if (next) {
          args.maxPosts = Number.parseInt(next, 10);
          i++;
        }
        break;
      case '--max-enrich':
        if (next) {
          args.maxEnrichPosts = Number.parseInt(next, 10);
          i++;
        }
        break;
      case '-c':
      case '--concurrency':
        if (next) {
          args.concurrency = Number.parseInt(next, 10);
          i++;
        }
        break;
      case '-f':
      case '--format':
        if (next && ['json', 'csv', 'xlsx', 'all'].includes(next)) {
          args.format = next as ExportFormat;
          i++;
        }
        break;
      case '-o':
      case '--out-dir':
        if (next) {
          args.outDir = next;
          i++;
        }
        break;
      case '--no-browser':
        args.noBrowser = true;
        break;
      case '--force-browser':
        args.forceBrowser = true;
        break;
      case '--no-enrich':
        args.noEnrich = true;
        break;
      case '--no-mentions':
        args.noMentions = true;
        break;
      case '--allow-private':
        args.allowPrivate = true;
        break;
      case '--browser-path':
        if (next) {
          args.browserPath = next;
          i++;
        }
        break;
      case '--cookies':
        if (next) {
          args.cookies = next;
          i++;
        }
        break;
      case '--cache-ttl':
        if (next) {
          args.cacheTtlSeconds = Number.parseInt(next, 10);
          i++;
        }
        break;
      default:
        if (!token.startsWith('-')) {
          args.usernames.push(token);
        }
        break;
    }
  }

  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.usernames.length === 0) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  let hasErrors = false;

  for (const rawUsername of args.usernames) {
    try {
      const result = await extractInstagramProfile({
        username: rawUsername,
        maxPosts: args.maxPosts,
        enrichPosts: !args.noEnrich,
        maxEnrichPosts: args.maxEnrichPosts,
        concurrency: args.concurrency,
        discoverMentions: !args.noMentions,
        allowPrivate: args.allowPrivate,
        forceBrowser: args.forceBrowser,
        noBrowser: args.noBrowser,
        browserPath: args.browserPath,
        cookies: args.cookies,
        cacheTtlSeconds: args.cacheTtlSeconds,
      });

      const outDir = args.outDir
        ? path.join(args.outDir, args.usernames.length > 1 ? result.profile.username : '')
        : path.join(process.cwd(), 'output', result.profile.username);

      const exported = await exportResult(result, outDir, args.format);

      console.log(`\n=== @${result.profile.username} (${result.profile.fullName ?? 'N/A'}) ===`);
      console.log(`Bio:         ${result.profile.biography.replace(/\s+/g, ' ').slice(0, 120) || '(none)'}`);
      console.log(
        `Stats:       ${result.profile.followersDisplay ?? 'N/A'} followers | ${result.profile.followingDisplay ?? 'N/A'} following | ${result.profile.postsDisplay ?? 'N/A'} posts`,
      );
      console.log(`Posts:       ${result.posts.length} extracted (${result.pagination.stoppedReason})`);
      console.log(
        `Locations:   ${result.locationHistory.chronological.length} geotagged entries (${result.locationHistory.summary.length} unique)`,
      );
      console.log(`Mentions:    ${result.mentions.length} discovered`);
      console.log(
        `Performance: ${result.metrics.totalDurationMs}ms total (cacheHit=${result.metrics.cacheHit}, blockedAssets=${result.metrics.browserBlockedAssetsCount})`,
      );
      if (exported.jsonPath) console.log(`JSON:        ${exported.jsonPath}`);
      if (exported.xlsxPath) console.log(`XLSX:        ${exported.xlsxPath}`);
      if (exported.csvPaths) console.log(`CSV:         ${exported.csvPaths.length} files in ${path.dirname(exported.csvPaths[0]!)}`);
      for (const w of result.warnings) {
        console.warn(`Warning:     ${w}`);
      }
    } catch (err) {
      hasErrors = true;
      if (err instanceof ExtractorError) {
        console.error(`\n[ERROR ${err.code}] ${err.message}`);
      } else {
        console.error(`\n[ERROR] ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (hasErrors) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
