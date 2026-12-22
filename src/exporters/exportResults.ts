import ExcelJS from 'exceljs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BatchScanErrorEntry, ExportFormat, ProfileExtractionResult } from '../types.js';

export interface ExportedFiles {
  jsonPath?: string;
  csvPaths?: string[];
  xlsxPath?: string;
}

/**
 * Serializes a 2D array into an RFC-4180 compliant CSV string.
 */
export function toCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const escapeCell = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

function buildProfileRows(result: ProfileExtractionResult): [string[], unknown[][]] {
  const p = result.profile;
  const headers = [
    'Platform',
    'User ID',
    'Username',
    'Full Name',
    'Profile URL',
    'Biography',
    'Bio Links',
    'Followers Count',
    'Followers Display',
    'Following Count',
    'Following Display',
    'Posts Count',
    'Posts Display',
    'Profile Picture URL',
    'Is Private',
    'Is Verified',
    'Posts Collected',
    'Locations Found',
    'Mentions Found',
    'Extracted At',
  ];
  const row = [
    p.platform,
    p.userId,
    p.username,
    p.fullName,
    p.profileUrl,
    p.biography,
    p.bioLinks.map((l) => `${l.title ? `${l.title}: ` : ''}${l.url}`).join(' | '),
    p.followersCount,
    p.followersDisplay,
    p.followingCount,
    p.followingDisplay,
    p.postsCount,
    p.postsDisplay,
    p.profilePicUrl,
    p.isPrivate,
    p.isVerified,
    result.posts.length,
    result.locationHistory.chronological.length,
    result.mentions.length,
    result.metrics.extractedAt,
  ];
  return [headers, [row]];
}

function buildPostsRows(result: ProfileExtractionResult): [string[], unknown[][]] {
  const headers = [
    'Shortcode',
    'Post URL',
    'Media Type',
    'Product Type',
    'Timestamp (UTC)',
    'Likes',
    'Comments',
    'Location Name',
    'Latitude',
    'Longitude',
    'Coauthors',
    'Tagged Users',
    'Caption Mentions',
    'Hashtags',
    'Caption',
  ];
  const rows = result.posts.map((post) => [
    post.shortcode,
    post.url,
    post.mediaType,
    post.productType,
    post.timestamp,
    post.likeCount,
    post.commentCount,
    post.location?.name ?? '',
    post.location?.latitude ?? '',
    post.location?.longitude ?? '',
    post.coauthors.join(', '),
    post.taggedUsers.join(', '),
    post.captionMentions.join(', '),
    post.hashtags.join(', '),
    post.caption,
  ]);
  return [headers, rows];
}

function buildLocationRows(result: ProfileExtractionResult): [string[], unknown[][]] {
  const headers = [
    'Location Name',
    'Location ID',
    'Latitude',
    'Longitude',
    'Timestamp (UTC)',
    'Post Shortcode',
    'Post URL',
    'Source',
  ];
  const rows = result.locationHistory.chronological.map((loc) => [
    loc.name,
    loc.locationId,
    loc.latitude,
    loc.longitude,
    loc.timestamp,
    loc.postShortcode,
    loc.postUrl,
    loc.source,
  ]);
  return [headers, rows];
}

function buildMentionsRows(result: ProfileExtractionResult): [string[], unknown[][]] {
  const headers = ['Source', 'Title', 'URL', 'Domain', 'Author Handle', 'Timestamp (UTC)', 'Context'];
  const rows = result.mentions.map((m) => [
    m.source,
    m.title,
    m.url,
    m.domain,
    m.authorHandle,
    m.timestamp,
    m.context,
  ]);
  return [headers, rows];
}

function styleWorksheet(sheet: ExcelJS.Worksheet, headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): void {
  sheet.addRow([...headers]);
  for (const row of rows) {
    sheet.addRow([...row]);
  }

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1F4E78' },
  };
  headerRow.alignment = { vertical: 'middle' };

  sheet.columns.forEach((column, idx) => {
    const headerLen = headers[idx]?.length ?? 10;
    let maxLen = headerLen;
    for (const row of rows) {
      const cellStr = String(row[idx] ?? '');
      if (cellStr.length > maxLen) maxLen = cellStr.length;
    }
    column.width = Math.min(60, Math.max(12, maxLen + 3));
  });
}

/**
 * Exports a `ProfileExtractionResult` into JSON, CSV (4 normalized tables), and/or styled XLSX workbook.
 */
export async function exportResult(
  result: ProfileExtractionResult,
  outDir: string,
  format: ExportFormat = 'all',
): Promise<ExportedFiles> {
  const targetDir = path.resolve(outDir);
  await fs.mkdir(targetDir, { recursive: true });
  const username = result.profile.username;
  const exported: ExportedFiles = {};

  if (format === 'json' || format === 'all') {
    const jsonPath = path.join(targetDir, `${username}_profile.json`);
    await fs.writeFile(jsonPath, JSON.stringify(result, null, 2), 'utf8');
    exported.jsonPath = jsonPath;
  }

  if (format === 'csv' || format === 'all') {
    const [pHeaders, pRows] = buildProfileRows(result);
    const [postsHeaders, postsRows] = buildPostsRows(result);
    const [locHeaders, locRows] = buildLocationRows(result);
    const [mHeaders, mRows] = buildMentionsRows(result);

    const files: Array<[string, string]> = [
      [`${username}_profile.csv`, toCsv(pHeaders, pRows)],
      [`${username}_posts.csv`, toCsv(postsHeaders, postsRows)],
      [`${username}_locations.csv`, toCsv(locHeaders, locRows)],
      [`${username}_mentions.csv`, toCsv(mHeaders, mRows)],
    ];

    const written: string[] = [];
    for (const [name, content] of files) {
      const fullPath = path.join(targetDir, name);
      await fs.writeFile(fullPath, content, 'utf8');
      written.push(fullPath);
    }
    exported.csvPaths = written;
  }

  if (format === 'xlsx' || format === 'all') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Meta Profile Data Extractor';
    workbook.created = new Date();

    const [pHeaders, pRows] = buildProfileRows(result);
    const [postsHeaders, postsRows] = buildPostsRows(result);
    const [locHeaders, locRows] = buildLocationRows(result);
    const [mHeaders, mRows] = buildMentionsRows(result);

    styleWorksheet(workbook.addWorksheet('Profile Summary'), pHeaders, pRows);
    styleWorksheet(workbook.addWorksheet('Posts'), postsHeaders, postsRows);
    styleWorksheet(workbook.addWorksheet('Location History'), locHeaders, locRows);
    styleWorksheet(workbook.addWorksheet('Mentions'), mHeaders, mRows);

    const xlsxPath = path.join(targetDir, `${username}_profile.xlsx`);
    await workbook.xlsx.writeFile(xlsxPath);
    exported.xlsxPath = xlsxPath;
  }

  return exported;
}

/**
 * Generates consolidated `master_summary.csv` and multi-sheet `master_report.xlsx`
 * across all profiles collected in a batch or auto-discovery scan.
 */
export async function exportBatchMasterReport(
  results: readonly ProfileExtractionResult[],
  errors: readonly BatchScanErrorEntry[],
  outDir: string,
): Promise<{ masterCsvPath: string; masterXlsxPath: string }> {
  const targetDir = path.resolve(outDir);
  await fs.mkdir(targetDir, { recursive: true });

  const profileHeaders = buildProfileRows(results[0] ?? {
    schemaVersion: '1.0.0',
    profile: {
      platform: 'instagram',
      userId: null,
      username: '',
      fullName: null,
      profileUrl: '',
      biography: '',
      bioLinks: [],
      followersCount: null,
      followersDisplay: null,
      followingCount: null,
      followingDisplay: null,
      postsCount: null,
      postsDisplay: null,
      profilePicUrl: null,
      isPrivate: false,
      isVerified: false,
    },
    posts: [],
    locationHistory: { chronological: [], summary: [] },
    mentions: [],
    pagination: {
      requestedMaxPosts: 0,
      collectedPosts: 0,
      usedBrowserScroll: false,
      hasMoreAvailable: false,
      stoppedReason: 'end_of_feed',
    },
    metrics: {
      extractedAt: '',
      totalDurationMs: 0,
      profileFetchMs: 0,
      scrollPaginationMs: 0,
      postEnrichmentMs: 0,
      mentionsDiscoveryMs: 0,
      cacheHit: false,
      browserBlockedAssetsCount: 0,
    },
    warnings: [],
  })[0];

  const profileRows = results.map((r) => buildProfileRows(r)[1][0]!);
  const masterCsvPath = path.join(targetDir, 'master_summary.csv');
  await fs.writeFile(masterCsvPath, toCsv(profileHeaders, profileRows), 'utf8');

  const locHeaders = [
    'Account',
    'Location Name',
    'Location ID',
    'Latitude',
    'Longitude',
    'Timestamp (UTC)',
    'Post URL',
    'Source',
  ];
  const locRows: unknown[][] = [];
  for (const r of results) {
    for (const loc of r.locationHistory.chronological) {
      locRows.push([
        r.profile.username,
        loc.name,
        loc.locationId,
        loc.latitude,
        loc.longitude,
        loc.timestamp,
        loc.postUrl,
        loc.source,
      ]);
    }
  }

  const mentionHeaders = ['Target Account', 'Source', 'Title', 'URL', 'Domain', 'Author Handle', 'Timestamp (UTC)'];
  const mentionRows: unknown[][] = [];
  for (const r of results) {
    for (const m of r.mentions) {
      mentionRows.push([r.profile.username, m.source, m.title, m.url, m.domain, m.authorHandle, m.timestamp]);
    }
  }

  const errHeaders = ['Username', 'Error Code', 'Retryable', 'Timestamp (UTC)', 'Message'];
  const errRows = errors.map((e) => [e.username, e.code, e.retryable, e.timestamp, e.message]);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Meta Profile Data Extractor';
  workbook.created = new Date();

  styleWorksheet(workbook.addWorksheet('Profiles Summary'), profileHeaders, profileRows);
  styleWorksheet(workbook.addWorksheet('Discovered Locations'), locHeaders, locRows);
  styleWorksheet(workbook.addWorksheet('Discovered Mentions'), mentionHeaders, mentionRows);
  styleWorksheet(workbook.addWorksheet('Scan Errors'), errHeaders, errRows);

  const masterXlsxPath = path.join(targetDir, 'master_report.xlsx');
  await workbook.xlsx.writeFile(masterXlsxPath);

  return { masterCsvPath, masterXlsxPath };
}
