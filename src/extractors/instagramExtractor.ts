import path from 'node:path';
import { PrivateAccountError } from '../errors.js';
import type {
  ExtractedPost,
  ExtractOptions,
  PaginationInfo,
  ProfileExtractionResult,
} from '../types.js';
import { TtlCache } from '../utils/cache.js';
import { mapWithConcurrency, normalizeUsername, withRetry } from '../utils/concurrency.js';
import { fetchWithGuard } from './httpClient.js';
import { buildLocationHistory } from './locationAnalyzer.js';
import { discoverAccountMentions } from './mentionsDiscovery.js';
import { parsePostDetailHtml, parseProfileHtml } from './relayParser.js';
import { paginateProfileWithBrowser } from './scrollPaginator.js';

const defaultCache = new TtlCache<ProfileExtractionResult>(path.resolve(process.cwd(), '.cache'));

/**
 * Extracts public Instagram profile metadata, paginated posts, geotagged location history,
 * and cross-platform account mentions without requiring any API keys.
 */
export async function extractInstagramProfile(
  options: ExtractOptions,
  cache: TtlCache<ProfileExtractionResult> = defaultCache,
): Promise<ProfileExtractionResult> {
  const startTotal = performance.now();
  const username = normalizeUsername(options.username);
  const maxPosts = Math.max(0, options.maxPosts ?? 24);
  const enrichPosts = options.enrichPosts ?? true;
  const maxEnrichPosts = Math.max(0, options.maxEnrichPosts ?? 12);
  const concurrency = Math.max(1, Math.min(8, options.concurrency ?? 4));
  const discoverMentions = options.discoverMentions ?? true;
  const cacheTtlSeconds = options.cacheTtlSeconds ?? 300;
  const timeoutMs = options.timeoutMs ?? 15_000;

  const cacheKey = `${username}:m${maxPosts}:e${enrichPosts ? maxEnrichPosts : 0}:w${discoverMentions ? 1 : 0}:b${options.noBrowser ? 0 : 1}`;
  if (cacheTtlSeconds > 0 && !options.cookies) {
    const cached = await cache.get(cacheKey);
    if (cached) {
      return {
        ...cached,
        metrics: {
          ...cached.metrics,
          cacheHit: true,
          totalDurationMs: Math.round(performance.now() - startTotal),
        },
      };
    }
  }

  const warnings: string[] = [];

  // Phase 1: Fast HTTP SSR profile & initial timeline fetch (zero browser overhead).
  const startProfile = performance.now();
  const profileResp = await withRetry(() =>
    fetchWithGuard(`https://www.instagram.com/${username}/`, {
      username,
      cookies: options.cookies,
      timeoutMs,
    }),
  );
  const parsedSsr = parseProfileHtml(profileResp.body, username, profileResp.status);
  const profileFetchMs = Math.round(performance.now() - startProfile);

  if (parsedSsr.profile.isPrivate && !options.allowPrivate) {
    throw new PrivateAccountError(username);
  }

  let posts: ExtractedPost[] = parsedSsr.posts.slice(0, maxPosts || parsedSsr.posts.length);
  let hasMoreAvailable = parsedSsr.hasNextPage;
  let usedBrowserScroll = false;
  let blockedAssetsCount = 0;
  let stoppedReason: PaginationInfo['stoppedReason'] = parsedSsr.profile.isPrivate
    ? 'private_account'
    : posts.length >= maxPosts
      ? 'max_posts_reached'
      : hasMoreAvailable
        ? 'ssr_only'
        : 'end_of_feed';

  if (parsedSsr.profile.isPrivate) {
    warnings.push('Account is private; only public profile header metadata was extracted.');
    posts = [];
  }

  // Phase 2: Browser infinite-scroll / load-more pagination when deeper post coverage is requested.
  const startScroll = performance.now();
  const needsBrowser =
    !parsedSsr.profile.isPrivate &&
    !options.noBrowser &&
    maxPosts > 0 &&
    (options.forceBrowser || (maxPosts > posts.length && hasMoreAvailable));

  if (needsBrowser) {
    try {
      const paginated = await paginateProfileWithBrowser({
        username,
        maxPosts,
        initialPosts: parsedSsr.posts,
        initialEndCursor: parsedSsr.endCursor,
        initialHasNextPage: parsedSsr.hasNextPage,
        browserPath: options.browserPath,
        sharedBrowser: options.sharedBrowser,
        cookies: options.cookies,
        timeoutMs,
      });
      posts = paginated.posts;
      hasMoreAvailable = paginated.hasMoreAvailable;
      stoppedReason = paginated.stoppedReason;
      blockedAssetsCount = paginated.blockedAssetsCount;
      usedBrowserScroll = true;
      warnings.push(...paginated.warnings);
    } catch (err) {
      warnings.push(
        `Browser pagination unavailable (${err instanceof Error ? err.message : String(err)}); kept ${posts.length} SSR posts.`,
      );
      stoppedReason = 'browser_disabled';
    }
  } else if (options.noBrowser && maxPosts > posts.length && hasMoreAvailable) {
    stoppedReason = 'browser_disabled';
  }
  const scrollPaginationMs = Math.round(performance.now() - startScroll);

  // Phase 3: Bounded-concurrency post detail enrichment (location, taken_at, engagement, tags).
  const startEnrich = performance.now();
  if (enrichPosts && posts.length > 0 && maxEnrichPosts > 0) {
    const targetCount = Math.min(posts.length, maxEnrichPosts);
    const targets = posts.slice(0, targetCount);

    const enrichedSlice = await mapWithConcurrency(targets, concurrency, async (post) => {
      try {
        const res = await withRetry(
          () =>
            fetchWithGuard(`https://www.instagram.com/p/${post.shortcode}/`, {
              username,
              cookies: options.cookies,
              timeoutMs,
            }),
          { maxAttempts: 2, baseDelayMs: 400 },
        );
        const detail = parsePostDetailHtml(res.body, post.shortcode);
        if (!detail) return post;
        return {
          ...post,
          timestamp: detail.timestamp ?? post.timestamp,
          timestampUnix: detail.timestampUnix ?? post.timestampUnix,
          likeCount: detail.likeCount ?? post.likeCount,
          commentCount: detail.commentCount ?? post.commentCount,
          location: detail.location ?? post.location,
          taggedUsers: detail.taggedUsers.length > 0 ? detail.taggedUsers : post.taggedUsers,
          coauthors: detail.coauthors.length > 0 ? detail.coauthors : post.coauthors,
        };
      } catch {
        return post;
      }
    });

    posts = [...enrichedSlice, ...posts.slice(targetCount)];
  }
  const postEnrichmentMs = Math.round(performance.now() - startEnrich);

  // Phase 4: Aggregate location history & discover mentions.
  const locationHistory = buildLocationHistory(posts);
  if (!parsedSsr.profile.isPrivate && locationHistory.chronological.length === 0) {
    warnings.push(
      'No geotagged locations found in the inspected posts (many accounts do not attach Instagram location tags to posts).',
    );
  }

  const startMentions = performance.now();
  const mentionsOutcome = await discoverAccountMentions(username, posts, {
    enableWebSearch: discoverMentions,
    timeoutMs,
  });
  warnings.push(...mentionsOutcome.warnings);
  const mentionsDiscoveryMs = Math.round(performance.now() - startMentions);

  const result: ProfileExtractionResult = {
    schemaVersion: '1.0.0',
    profile: parsedSsr.profile,
    posts,
    locationHistory,
    mentions: mentionsOutcome.mentions,
    pagination: {
      requestedMaxPosts: maxPosts,
      collectedPosts: posts.length,
      usedBrowserScroll,
      hasMoreAvailable,
      stoppedReason,
    },
    metrics: {
      extractedAt: new Date().toISOString(),
      totalDurationMs: Math.round(performance.now() - startTotal),
      profileFetchMs,
      scrollPaginationMs,
      postEnrichmentMs,
      mentionsDiscoveryMs,
      cacheHit: false,
      browserBlockedAssetsCount: blockedAssetsCount,
    },
    warnings,
  };

  if (cacheTtlSeconds > 0 && !options.cookies) {
    await cache.set(cacheKey, result, cacheTtlSeconds);
  }

  return result;
}
