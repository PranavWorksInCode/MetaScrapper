import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AuthWallError,
  ProfileNotFoundError,
  RateLimitError,
  ValidationError,
} from '../errors.js';
import { exportResult, toCsv } from '../exporters/exportResults.js';
import { extractRelatedAccounts, runBatchScan } from '../extractors/batchScanner.js';
import { parseFacebookPageSnapshot } from '../extractors/facebookExtractor.js';
import { buildLocationHistory } from '../extractors/locationAnalyzer.js';
import { findObjectsByKeys, parsePostDetailHtml, parseProfileHtml } from '../extractors/relayParser.js';
import { startUiServer } from '../ui/server.js';
import type { ExtractedPost, ProfileExtractionResult } from '../types.js';
import { TtlCache } from '../utils/cache.js';
import { loadUsernamesFromFile } from '../utils/fileLoader.js';
import {
  detectPlatformFromInput,
  extractTextEntities,
  formatCompactCount,
  mapWithConcurrency,
  normalizeFacebookTarget,
  normalizeUsername,
  parseCompactCount,
  unwrapInstagramRedirect,
  withRetry,
} from '../utils/concurrency.js';

function makeRelayHtml(payloads: unknown[], metaDescription = '1.2M Followers, 10 Following, 450 Posts - Test', title = 'Test (@test) • Instagram'): string {
  const scriptTags = payloads
    .map((p) => `<script type="application/json">${JSON.stringify(p)}</script>`)
    .join('\n');
  return `<!DOCTYPE html><html><head><title>${title}</title><meta name="description" content="${metaDescription}" /></head><body>${scriptTags}</body></html>`;
}

test('normalizeUsername handles handles, URLs, and rejects invalid inputs', () => {
  assert.equal(normalizeUsername('NASA'), 'nasa');
  assert.equal(normalizeUsername('  @visitlondon/ '), 'visitlondon');
  assert.equal(normalizeUsername('https://www.instagram.com/starbucks/?hl=en'), 'starbucks');
  assert.throws(() => normalizeUsername(''), ValidationError);
  assert.throws(() => normalizeUsername('bad..name'), ValidationError);
  assert.throws(() => normalizeUsername('https://www.instagram.com/p/DgqSvVqn29N/'), ValidationError);
});

test('parseCompactCount and formatCompactCount round-trip cleanly', () => {
  assert.equal(parseCompactCount('5,062'), 5062);
  assert.equal(parseCompactCount('32K'), 32000);
  assert.equal(parseCompactCount('1.8M'), 1800000);
  assert.equal(parseCompactCount('1.2B'), 1200000000);
  assert.equal(parseCompactCount(null), null);

  assert.equal(formatCompactCount(950), '950');
  assert.equal(formatCompactCount(32000), '32K');
  assert.equal(formatCompactCount(1791398), '1.8M');
});

test('unwrapInstagramRedirect and extractTextEntities parse cleanly', () => {
  const wrapped = 'https://l.instagram.com/?u=https%3A%2F%2Fwww.nasa.gov%2F&e=AT123';
  assert.equal(unwrapInstagramRedirect(wrapped), 'https://www.nasa.gov/');
  assert.equal(unwrapInstagramRedirect('https://example.com'), 'https://example.com');

  const entities = extractTextEntities('Collab with @NASARoman and @esa! #Space #Artemis_2');
  assert.deepEqual(entities.mentions, ['nasaroman', 'esa']);
  assert.deepEqual(entities.hashtags, ['space', 'artemis_2']);
});

test('parseProfileHtml extracts Relay profile, bio links, counts, and initial timeline', () => {
  const profileRelay = {
    require: [
      [
        'ScheduledServerJS',
        'handle',
        null,
        [
          {
            __bbox: {
              require: [
                [
                  'RelayPrefetchedStreamCache',
                  'next',
                  [],
                  [
                    'adp_ProfileRoot',
                    {
                      __bbox: {
                        result: {
                          data: {
                            xig_user_by_username: {
                              pk: '12345',
                              username: 'demo_user',
                              full_name: 'Demo User',
                              biography: 'Hello world',
                              bio_links: [
                                {
                                  title: 'Website',
                                  url: 'https://l.instagram.com/?u=https%3A%2F%2Fexample.com%2F',
                                  link_type: 'external',
                                },
                              ],
                              follower_count: 1500,
                              following_count: 42,
                              all_media_count: null,
                              profile_pic_url: 'https://cdn.example.com/pic.jpg',
                              is_private: false,
                              is_verified: true,
                            },
                          },
                        },
                      },
                    },
                  ],
                ],
              ],
            },
          },
        ],
      ],
    ],
  };

  const timelineRelay = {
    require: [
      [
        'ScheduledServerJS',
        'handle',
        null,
        [
          {
            __bbox: {
              require: [
                [
                  'RelayPrefetchedStreamCache',
                  'next',
                  [],
                  [
                    'adp_ProfilePosts',
                    {
                      __bbox: {
                        result: {
                          data: {
                            xig_user_by_username: {
                              pk: '12345',
                              polaris_ordered_timeline_connection: {
                                edges: [
                                  {
                                    node: {
                                      __typename: 'XIGPolarisImageMedia',
                                      pk: '999',
                                      code: 'ABC123xyz',
                                      caption: { text: 'Visiting @london #travel' },
                                      accessibility_caption: 'Photo by Demo on December 10, 2026.',
                                      display_uri: 'https://cdn.example.com/post.jpg',
                                      product_type: 'feed',
                                    },
                                  },
                                ],
                                page_info: { end_cursor: 'CUR_1', has_next_page: true },
                              },
                            },
                          },
                        },
                      },
                    },
                  ],
                ],
              ],
            },
          },
        ],
      ],
    ],
  };

  const html = makeRelayHtml([profileRelay, timelineRelay], '1,500 Followers, 42 Following, 450 Posts - Demo');
  const parsed = parseProfileHtml(html, 'demo_user', 200);

  assert.equal(parsed.profile.username, 'demo_user');
  assert.equal(parsed.profile.followersCount, 1500);
  assert.equal(parsed.profile.followingCount, 42);
  assert.equal(parsed.profile.postsCount, 450);
  assert.equal(parsed.profile.bioLinks[0]?.url, 'https://example.com/');
  assert.equal(parsed.posts.length, 1);
  assert.equal(parsed.posts[0]?.shortcode, 'ABC123xyz');
  assert.deepEqual(parsed.posts[0]?.captionMentions, ['london']);
  assert.equal(parsed.endCursor, 'CUR_1');
  assert.equal(parsed.hasNextPage, true);
});

test('parseProfileHtml throws ProfileNotFoundError and AuthWallError appropriately', () => {
  const notFoundHtml = '<html><head><title>Page Not Found • Instagram</title></head><body></body></html>';
  assert.throws(() => parseProfileHtml(notFoundHtml, 'missing', 404), ProfileNotFoundError);

  const shellHtml = '<html><head><title>Instagram</title></head><body></body></html>';
  assert.throws(() => parseProfileHtml(shellHtml, 'missing', 200), ProfileNotFoundError);

  const loginHtml = '<html><head><title>Login • Instagram</title></head><body></body></html>';
  assert.throws(() => parseProfileHtml(loginHtml, 'gated', 200), AuthWallError);
});

test('parsePostDetailHtml extracts location, likes, comments, usertags, and coauthors', () => {
  const postRelay = {
    require: [
      [
        'ScheduledServerJS',
        'handle',
        null,
        [
          {
            __bbox: {
              require: [
                [
                  'RelayPrefetchedStreamCache',
                  'next',
                  [],
                  [
                    'adp_PostRoot',
                    {
                      __bbox: {
                        result: {
                          data: {
                            xig_polaris_media: {
                              code: 'Dg-bTOaxPiu',
                              if_not_gated_logged_out: {
                                pk: '405279',
                                code: 'Dg-bTOaxPiu',
                                taken_at: 1797351097,
                                like_count: 3321,
                                comment_count: 341,
                                location: {
                                  pk: 1286888,
                                  name: 'F1 Drive London',
                                  lat: 51.6025,
                                  lng: -0.0674,
                                },
                                usertags: { in: [{ user: { username: 'f1drivelondon' } }] },
                                coauthor_producers: [{ username: 'f1drivelondon' }],
                                caption: { text: 'Race day!' },
                              },
                            },
                          },
                        },
                      },
                    },
                  ],
                ],
              ],
            },
          },
        ],
      ],
    ],
  };

  const detail = parsePostDetailHtml(makeRelayHtml([postRelay]), 'Dg-bTOaxPiu');
  assert.ok(detail);
  assert.equal(detail.location?.name, 'F1 Drive London');
  assert.equal(detail.likeCount, 3321);
  assert.equal(detail.commentCount, 341);
  assert.deepEqual(detail.taggedUsers, ['f1drivelondon']);
  assert.deepEqual(detail.coauthors, ['f1drivelondon']);
});

test('buildLocationHistory sorts chronologically and aggregates occurrences', () => {
  const basePost: Omit<ExtractedPost, 'shortcode' | 'url' | 'timestamp' | 'location'> = {
    id: '1',
    mediaType: 'image',
    productType: 'feed',
    caption: '',
    accessibilityCaption: null,
    timestampUnix: null,
    likeCount: 10,
    commentCount: 1,
    displayUrl: null,
    taggedUsers: [],
    coauthors: [],
    captionMentions: [],
    hashtags: [],
  };

  const posts: ExtractedPost[] = [
    {
      ...basePost,
      shortcode: 'A',
      url: 'https://www.instagram.com/p/A/',
      timestamp: '2026-12-01T10:00:00.000Z',
      location: { id: '10', name: 'Big Ben', latitude: 51.5, longitude: -0.12 },
    },
    {
      ...basePost,
      shortcode: 'B',
      url: 'https://www.instagram.com/p/B/',
      timestamp: '2026-12-10T10:00:00.000Z',
      location: { id: '10', name: 'Big Ben', latitude: 51.5, longitude: -0.12 },
    },
    {
      ...basePost,
      shortcode: 'C',
      url: 'https://www.instagram.com/p/C/',
      timestamp: '2026-12-05T10:00:00.000Z',
      location: { id: '20', name: 'Tower Bridge', latitude: 51.5, longitude: -0.07 },
    },
  ];

  const history = buildLocationHistory(posts);
  assert.equal(history.chronological.length, 3);
  assert.equal(history.chronological[0]?.postShortcode, 'B');
  assert.equal(history.summary.length, 2);
  assert.equal(history.summary[0]?.name, 'Big Ben');
  assert.equal(history.summary[0]?.occurrences, 2);
});

test('mapWithConcurrency bounds in-flight workers and preserves order', async () => {
  let active = 0;
  let peak = 0;
  const inputs = [1, 2, 3, 4, 5, 6];

  const out = await mapWithConcurrency(inputs, 2, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 15));
    active--;
    return n * 10;
  });

  assert.equal(peak <= 2, true);
  assert.deepEqual(out, [10, 20, 30, 40, 50, 60]);
});

test('withRetry retries retryable RateLimitError and stops immediately on ProfileNotFoundError', async () => {
  let attempts = 0;
  const ok = await withRetry(
    async () => {
      attempts++;
      if (attempts < 2) throw new RateLimitError('slow down');
      return 'done';
    },
    { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 20 },
  );
  assert.equal(ok, 'done');
  assert.equal(attempts, 2);

  let nonRetryAttempts = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          nonRetryAttempts++;
          throw new ProfileNotFoundError('ghost');
        },
        { maxAttempts: 3, baseDelayMs: 10 },
      ),
    ProfileNotFoundError,
  );
  assert.equal(nonRetryAttempts, 1);
});

test('toCsv escapes RFC-4180 characters and exportResult writes JSON, CSV, and XLSX', async () => {
  const csv = toCsv(['Name', 'Bio'], [['Alice', 'Hello, "World"\nLine2']]);
  assert.equal(csv, 'Name,Bio\r\nAlice,"Hello, ""World""\nLine2"\r\n');

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'meta-extract-test-'));
  const sample: ProfileExtractionResult = {
    schemaVersion: '1.0.0',
    profile: {
      platform: 'instagram',
      userId: '1',
      username: 'tester',
      fullName: 'Tester',
      profileUrl: 'https://www.instagram.com/tester/',
      biography: 'Bio',
      bioLinks: [],
      followersCount: 100,
      followersDisplay: '100',
      followingCount: 10,
      followingDisplay: '10',
      postsCount: 5,
      postsDisplay: '5',
      profilePicUrl: 'https://example.com/a.jpg',
      isPrivate: false,
      isVerified: false,
    },
    posts: [],
    locationHistory: { chronological: [], summary: [] },
    mentions: [],
    pagination: {
      requestedMaxPosts: 12,
      collectedPosts: 0,
      usedBrowserScroll: false,
      hasMoreAvailable: false,
      stoppedReason: 'end_of_feed',
    },
    metrics: {
      extractedAt: new Date().toISOString(),
      totalDurationMs: 50,
      profileFetchMs: 40,
      scrollPaginationMs: 0,
      postEnrichmentMs: 0,
      mentionsDiscoveryMs: 10,
      cacheHit: false,
      browserBlockedAssetsCount: 0,
    },
    warnings: [],
  };

  try {
    const exported = await exportResult(sample, tmpDir, 'all');
    assert.ok(exported.jsonPath);
    assert.ok(exported.xlsxPath);
    assert.equal(exported.csvPaths?.length, 4);

    const jsonStat = await fs.stat(exported.jsonPath);
    const xlsxStat = await fs.stat(exported.xlsxPath);
    assert.ok(jsonStat.size > 50);
    assert.ok(xlsxStat.size > 1000);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('TtlCache stores, retrieves, and expires entries', async () => {
  const cache = new TtlCache<string>();
  await cache.set('k1', 'v1', 60);
  assert.equal(await cache.get('k1'), 'v1');
  await cache.set('k2', 'v2', 0);
  assert.equal(await cache.get('k2'), null);
});

test('loadUsernamesFromFile parses .txt and .csv files with deduplication and validation', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'meta-loader-test-'));
  try {
    const txtPath = path.join(tmpDir, 'accounts.txt');
    await fs.writeFile(
      txtPath,
      '# comment line\n@NASA\nhttps://www.instagram.com/visitlondon/?hl=en\nnasa\nbad..handle\n',
      'utf8',
    );
    const txtLoaded = await loadUsernamesFromFile(txtPath);
    assert.deepEqual(txtLoaded.usernames, ['nasa', 'visitlondon']);
    assert.equal(txtLoaded.skippedLines.length, 1);

    const csvPath = path.join(tmpDir, 'accounts.csv');
    await fs.writeFile(csvPath, 'id,handle,notes\n1,@starbucks,coffee\n2,natgeo,media\n', 'utf8');
    const csvLoaded = await loadUsernamesFromFile(csvPath);
    assert.deepEqual(csvLoaded.usernames, ['starbucks', 'natgeo']);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('runBatchScan performs BFS discovery, error isolation, master exports, and checkpoint resume', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'meta-batch-test-'));
  const makeFakeResult = (username: string, coauthors: string[]): ProfileExtractionResult => ({
    schemaVersion: '1.0.0',
    profile: {
      platform: 'instagram',
      userId: username,
      username,
      fullName: username.toUpperCase(),
      profileUrl: `https://www.instagram.com/${username}/`,
      biography: 'Bio',
      bioLinks: [],
      followersCount: 1000,
      followersDisplay: '1K',
      followingCount: 10,
      followingDisplay: '10',
      postsCount: 5,
      postsDisplay: '5',
      profilePicUrl: 'https://example.com/p.jpg',
      isPrivate: false,
      isVerified: false,
    },
    posts: [
      {
        id: '1',
        shortcode: `${username}_1`,
        url: `https://www.instagram.com/p/${username}_1/`,
        mediaType: 'image',
        productType: 'feed',
        caption: '',
        accessibilityCaption: null,
        timestamp: '2026-12-20T00:00:00.000Z',
        timestampUnix: 1797724800,
        likeCount: 10,
        commentCount: 1,
        displayUrl: null,
        location: { id: '99', name: 'Test Hub', latitude: 10, longitude: 20 },
        taggedUsers: [],
        coauthors,
        captionMentions: [],
        hashtags: [],
      },
    ],
    locationHistory: {
      chronological: [
        {
          locationId: '99',
          name: 'Test Hub',
          latitude: 10,
          longitude: 20,
          postShortcode: `${username}_1`,
          postUrl: `https://www.instagram.com/p/${username}_1/`,
          timestamp: '2026-12-20T00:00:00.000Z',
          source: 'geotag',
        },
      ],
      summary: [
        {
          name: 'Test Hub',
          locationId: '99',
          latitude: 10,
          longitude: 20,
          occurrences: 1,
          latestTimestamp: '2026-12-20T00:00:00.000Z',
          samplePostUrl: `https://www.instagram.com/p/${username}_1/`,
          source: 'geotag',
        },
      ],
    },
    mentions: [],
    pagination: {
      requestedMaxPosts: 12,
      collectedPosts: 1,
      usedBrowserScroll: false,
      hasMoreAvailable: false,
      stoppedReason: 'end_of_feed',
    },
    metrics: {
      extractedAt: '2026-12-20T00:00:00.000Z',
      totalDurationMs: 25,
      profileFetchMs: 20,
      scrollPaginationMs: 0,
      postEnrichmentMs: 0,
      mentionsDiscoveryMs: 5,
      cacheHit: false,
      browserBlockedAssetsCount: 0,
    },
    warnings: [],
  });

  const calls: string[] = [];
  const fakeExtractor = async (opts: { username: string }) => {
    calls.push(opts.username);
    if (opts.username === 'seed') return makeFakeResult('seed', ['ally', 'ghost']);
    if (opts.username === 'ghost') throw new ProfileNotFoundError('ghost');
    return makeFakeResult(opts.username, []);
  };

  try {
    const firstRun = await runBatchScan(
      {
        seedUsernames: ['seed'],
        outDir: tmpDir,
        discoverRelated: true,
        discoveryDepth: 1,
        maxAccounts: 10,
        profileConcurrency: 2,
        delayMs: 0,
        fastMode: true,
      },
      fakeExtractor,
    );

    assert.equal(firstRun.succeededCount, 2);
    assert.equal(firstRun.failedCount, 1);
    assert.equal(firstRun.discoveredCount, 2);
    assert.ok(await fs.stat(firstRun.outputFiles.masterCsvPath));
    assert.ok(await fs.stat(firstRun.outputFiles.masterXlsxPath));
    assert.ok(await fs.stat(firstRun.outputFiles.ndjsonPath));

    const related = extractRelatedAccounts(makeFakeResult('seed', ['ally']), new Set(['ally']));
    assert.deepEqual(related, []);

    // Resume should skip already completed accounts ('seed', 'ally') and only inspect new seeds.
    calls.length = 0;
    const resumedRun = await runBatchScan(
      {
        seedUsernames: ['seed', 'fresh_user'],
        outDir: tmpDir,
        resume: true,
        maxAccounts: 10,
        delayMs: 0,
        fastMode: true,
      },
      fakeExtractor,
    );

    assert.deepEqual(calls, ['fresh_user']);
    assert.equal(resumedRun.skippedFromCheckpoint, 2);
    assert.equal(resumedRun.succeededCount, 1);

    // Streamed master_summary.csv should contain header + all 3 profiles ('seed', 'ally', 'fresh_user').
    const masterCsv = await fs.readFile(resumedRun.outputFiles.masterCsvPath, 'utf8');
    const csvLines = masterCsv.trim().split(/\r?\n/);
    assert.equal(csvLines.length, 4);
    assert.match(masterCsv, /,seed,/);
    assert.match(masterCsv, /,ally,/);
    assert.match(masterCsv, /,fresh_user,/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('findObjectsByKeys finds multiple target keys in a single traversal pass', () => {
  const tree = {
    nested: [
      { xig_user_by_username: { pk: '1', username: 'a' } },
      { other: { polaris_ordered_timeline_connection: { edges: [] } } },
    ],
  };
  const found = findObjectsByKeys(tree, ['xig_user_by_username', 'polaris_ordered_timeline_connection']);
  assert.equal(found.xig_user_by_username.length, 1);
  assert.equal(found.xig_user_by_username[0]?.['username'], 'a');
  assert.equal(found.polaris_ordered_timeline_connection.length, 1);
});

test('startUiServer serves HTML UI, handles extraction & downloads, and returns structured errors', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'meta-ui-test-'));
  const fakeExtractor = async (opts: { username: string }): Promise<ProfileExtractionResult> => {
    const clean = normalizeUsername(opts.username);
    if (clean === 'missing_user') throw new ProfileNotFoundError(clean);
    return {
      schemaVersion: '1.0.0',
      profile: {
        platform: 'instagram',
        userId: '100',
        username: clean,
        fullName: 'UI Test',
        profileUrl: `https://www.instagram.com/${clean}/`,
        biography: 'Hello UI',
        bioLinks: [],
        followersCount: 500,
        followersDisplay: '500',
        followingCount: 10,
        followingDisplay: '10',
        postsCount: 2,
        postsDisplay: '2',
        profilePicUrl: null,
        isPrivate: false,
        isVerified: true,
      },
      posts: [],
      locationHistory: { chronological: [], summary: [] },
      mentions: [],
      pagination: {
        requestedMaxPosts: 24,
        collectedPosts: 0,
        usedBrowserScroll: false,
        hasMoreAvailable: false,
        stoppedReason: 'end_of_feed',
      },
      metrics: {
        extractedAt: '2026-12-22T00:00:00.000Z',
        totalDurationMs: 12,
        profileFetchMs: 10,
        scrollPaginationMs: 0,
        postEnrichmentMs: 0,
        mentionsDiscoveryMs: 2,
        cacheHit: false,
        browserBlockedAssetsCount: 0,
      },
      warnings: [],
    };
  };

  const ui = await startUiServer({ port: 0, outRoot: tmpDir, extractorFn: fakeExtractor });
  try {
    const homeRes = await fetch(ui.url);
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    assert.match(html, /Meta Profile Data Extractor/);

    const healthRes = await fetch(`${ui.url}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true, branch: 'Expansion' });

    const okRes = await fetch(`${ui.url}/api/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '@nasa', maxPosts: 12, maxEnrichPosts: 0 }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      result: ProfileExtractionResult;
      downloads: Record<string, string>;
    };
    assert.equal(okBody.result.profile.username, 'nasa');
    assert.ok(okBody.downloads['xlsx']);
    assert.ok(okBody.downloads['json']);
    assert.ok(okBody.downloads['profileCsv']);

    const dlXlsx = await fetch(`${ui.url}${okBody.downloads['xlsx']}`);
    assert.equal(dlXlsx.status, 200);
    assert.match(dlXlsx.headers.get('content-disposition') ?? '', /nasa_profile\.xlsx/);
    assert.ok((await dlXlsx.arrayBuffer()).byteLength > 1000);

    const badDownload = await fetch(`${ui.url}/api/download/badjob/xlsx`);
    assert.equal(badDownload.status, 404);

    const notFoundRes = await fetch(`${ui.url}/api/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'missing_user' }),
    });
    assert.equal(notFoundRes.status, 404);

    const invalidRes = await fetch(`${ui.url}/api/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '' }),
    });
    assert.equal(invalidRes.status, 400);

    // If a requested port is already in use, startUiServer should automatically fall back to a free port.
    const fallbackUi = await startUiServer({ port: ui.port, outRoot: tmpDir, extractorFn: fakeExtractor });
    try {
      assert.notEqual(fallbackUi.port, ui.port);
      const fbHealth = await fetch(`${fallbackUi.url}/api/health`);
      assert.equal(fbHealth.status, 200);
    } finally {
      await fallbackUi.close();
    }
  } finally {
    await ui.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('normalizeFacebookTarget, detectPlatformFromInput, and parseFacebookPageSnapshot parse public Facebook Pages', () => {
  assert.equal(normalizeFacebookTarget('https://www.facebook.com/visitlondon/'), 'visitlondon');
  assert.equal(normalizeFacebookTarget('https://www.facebook.com/profile.php?id=100064904321'), 'profile.php?id=100064904321');
  assert.equal(detectPlatformFromInput('https://www.facebook.com/NASA'), 'facebook');
  assert.equal(detectPlatformFromInput('nasa', 'instagram'), 'instagram');

  const parsed = parseFacebookPageSnapshot(
    {
      url: 'https://www.facebook.com/visitlondon',
      title: 'Visit London | Facebook',
      h1: 'Visit London',
      ogDescription: 'Visit London. 2,087,793 followers · 16,517 talking about this. Official London guide.',
      ogImage: 'https://cdn.example.com/fb-og.jpg',
      avatarSrc: 'https://cdn.example.com/fb-avatar.jpg',
      verified: true,
      bodyText:
        'Visit London\n2M followers • 595 following\nIntro\nSharing the best of London\nPhotos\nAccounts with a verified badge',
      introLinks: [{ text: 'visitlondon.com', href: 'https://visitlondon.com' }],
      rawPosts: [
        {
          text: 'Hello @rachfullerphotos #VisitLondon',
          permalink: 'https://www.facebook.com/visitlondon/posts/pfbid02u?__cft__[0]=abc&__tn__=xyz',
          timestampText: 'Tuesday 22 December 2026 at 13:31',
          reactionsText: '163',
          commentsText: '13',
        },
      ],
    },
    'visitlondon',
  );

  assert.equal(parsed.profile.platform, 'facebook');
  assert.equal(parsed.profile.followersCount, 2087793);
  assert.equal(parsed.profile.followingCount, 595);
  assert.equal(parsed.profile.isVerified, true);
  assert.equal(parsed.profile.bioLinks[0]?.url, 'https://visitlondon.com');
  assert.equal(parsed.posts.length, 1);
  assert.equal(parsed.posts[0]?.url, 'https://www.facebook.com/visitlondon/posts/pfbid02u');
  assert.equal(parsed.posts[0]?.likeCount, 163);
  assert.equal(parsed.posts[0]?.commentCount, 13);
  assert.deepEqual(parsed.posts[0]?.captionMentions, ['rachfullerphotos']);

  assert.throws(
    () =>
      parseFacebookPageSnapshot(
        {
          url: 'https://www.facebook.com/ghost',
          title: 'Facebook',
          h1: null,
          ogDescription: null,
          ogImage: null,
          avatarSrc: null,
          verified: false,
          bodyText: "This content isn't available at the moment",
          introLinks: [],
          rawPosts: [],
        },
        'ghost',
      ),
    ProfileNotFoundError,
  );

  assert.throws(
    () =>
      parseFacebookPageSnapshot(
        {
          url: 'https://www.facebook.com/login/',
          title: 'Log in to Facebook',
          h1: null,
          ogDescription: null,
          ogImage: null,
          avatarSrc: null,
          verified: false,
          bodyText: '',
          introLinks: [],
          rawPosts: [],
        },
        'private_fb',
      ),
    AuthWallError,
  );
});
