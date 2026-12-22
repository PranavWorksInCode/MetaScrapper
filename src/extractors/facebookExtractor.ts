import path from 'node:path';
import type { Browser } from 'playwright-core';
import { AuthWallError, ProfileNotFoundError } from '../errors.js';
import type {
  BioLink,
  ExtractedPost,
  ExtractOptions,
  PaginationInfo,
  ProfileExtractionResult,
  ProfileInfo,
} from '../types.js';
import { TtlCache } from '../utils/cache.js';
import {
  extractTextEntities,
  formatCompactCount,
  normalizeFacebookTarget,
  parseCompactCount,
  unwrapInstagramRedirect,
} from '../utils/concurrency.js';
import { DEFAULT_USER_AGENT } from './httpClient.js';
import { buildLocationHistory } from './locationAnalyzer.js';
import { discoverAccountMentions } from './mentionsDiscovery.js';
import { launchHeadlessBrowser } from './scrollPaginator.js';

const fbCache = new TtlCache<ProfileExtractionResult>(path.resolve(process.cwd(), '.cache'));

export interface RawFacebookPost {
  text: string;
  permalink: string | null;
  timestampText: string | null;
  reactionsText: string | null;
  commentsText: string | null;
}

export interface FacebookDomSnapshot {
  url: string;
  title: string;
  h1: string | null;
  ogDescription: string | null;
  ogImage: string | null;
  avatarSrc: string | null;
  verified: boolean;
  bodyText: string;
  introLinks: Array<{ text: string; href: string }>;
  rawPosts: RawFacebookPost[];
}

function cleanFacebookPermalink(rawHref: string | null): string | null {
  if (!rawHref) return null;
  try {
    const parsed = new URL(rawHref);
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.startsWith('__cft__') || key === '__tn__' || key === 'ref') {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawHref;
  }
}

function extractPostIdFromFacebookUrl(url: string | null, index: number): string {
  if (!url) return `fb_post_${index + 1}`;
  const match = url.match(/\/(?:posts|videos|reel)\/([^/?]+)/i);
  if (match?.[1]) return match[1];
  const fbid = url.match(/story_fbid=([^&]+)/i);
  if (fbid?.[1]) return fbid[1];
  return `fb_post_${index + 1}`;
}

function parseFacebookIntro(bodyText: string, ogDescription: string | null): string {
  const introMatch = bodyText.match(/(?:^|\n)Intro\n([\s\S]*?)(?:\n(?:Photos|See All Photos|Privacy\b|Page\s*·))/i);
  if (introMatch?.[1]) {
    const cleaned = introMatch[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^https?:\/\//i.test(l) && !/^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(l))
      .join('\n')
      .trim();
    if (cleaned) return cleaned;
  }

  if (ogDescription) {
    const afterTalking = ogDescription.split(/talking about this\.\s*/i)[1]?.trim();
    if (afterTalking) return afterTalking;
  }
  return '';
}

function parseFacebookTimestamp(raw: string | null): { iso: string | null; unix: number | null } {
  if (!raw) return { iso: null, unix: null };
  const dateMatch = raw.match(/([A-Z][a-z]+\s+\d{1,2}\s+[A-Z][a-z]+\s+\d{4}(?:\s+at\s+\d{1,2}:\d{2})?)/);
  const candidate = dateMatch?.[1]?.replace(/\bat\b/, '');
  if (candidate) {
    const ms = Date.parse(candidate);
    if (!Number.isNaN(ms)) {
      return { iso: new Date(ms).toISOString(), unix: Math.floor(ms / 1000) };
    }
  }
  return { iso: null, unix: null };
}

/**
 * Parses an extracted Facebook Page DOM snapshot into structured profile + posts.
 */
export function parseFacebookPageSnapshot(
  snapshot: FacebookDomSnapshot,
  requestedTarget: string,
): { profile: ProfileInfo; posts: ExtractedPost[] } {
  const lowerUrl = snapshot.url.toLowerCase();
  const lowerTitle = snapshot.title.toLowerCase();
  const bodyText = snapshot.bodyText || '';

  if (lowerUrl.includes('/login') || lowerTitle.startsWith('log in')) {
    throw new AuthWallError(requestedTarget, `Facebook required login to view "${requestedTarget}".`);
  }

  if (
    bodyText.includes("This content isn't available at the moment") ||
    bodyText.includes("This page isn't available")
  ) {
    throw new ProfileNotFoundError(requestedTarget, 404);
  }

  // Exact followers count from og:description ("2,087,793 followers · 16,517 talking about this.")
  const exactFollowersMatch = snapshot.ogDescription?.match(/([\d,]+)\s+followers?/i);
  const compactFollowersMatch = bodyText.match(/([\d.,]+\s*[KMB]?)\s+followers?/i);
  const followersCount =
    parseCompactCount(exactFollowersMatch?.[1]) ?? parseCompactCount(compactFollowersMatch?.[1]);

  const followingMatch = bodyText.match(/([\d.,]+\s*[KMB]?)\s+following\b/i);
  const followingCount = parseCompactCount(followingMatch?.[1]);

  const idMatch = snapshot.url.match(/profile\.php\?id=(\d+)/i)?.[1];
  const slugMatch = snapshot.url.match(/facebook\.com\/([^/?#]+)/i)?.[1];
  const canonicalHandle =
    idMatch ??
    (slugMatch && slugMatch.toLowerCase() !== 'profile.php' ? slugMatch.toLowerCase() : null) ??
    requestedTarget.replace(/^profile\.php\?id=/i, '').toLowerCase();

  const bioLinks: BioLink[] = [];
  const seenUrls = new Set<string>();
  for (const link of snapshot.introLinks) {
    const unwrapped = unwrapInstagramRedirect(link.href);
    if (!unwrapped || unwrapped.includes('facebook.com/') || seenUrls.has(unwrapped)) continue;
    seenUrls.add(unwrapped);
    bioLinks.push({
      title: link.text || unwrapped,
      url: unwrapped,
      linkType: 'external',
    });
  }

  const rawName = snapshot.h1 ?? (snapshot.title.replace(/\s*\|\s*Facebook.*$/i, '').trim() || canonicalHandle);
  const hasVerifiedLabel = /[\s\u00a0]*Verified account\s*$/i.test(rawName);
  const cleanFullName = rawName.replace(/[\s\u00a0]*Verified account\s*$/i, '').trim() || canonicalHandle;

  const profile: ProfileInfo = {
    platform: 'facebook',
    userId: null,
    username: canonicalHandle,
    fullName: cleanFullName,
    profileUrl: `https://www.facebook.com/${requestedTarget}`,
    biography: parseFacebookIntro(bodyText, snapshot.ogDescription),
    bioLinks,
    followersCount,
    followersDisplay: formatCompactCount(followersCount) ?? compactFollowersMatch?.[1] ?? null,
    followingCount,
    followingDisplay: formatCompactCount(followingCount) ?? followingMatch?.[1] ?? null,
    // Facebook Pages do not expose a total posts count in public headers.
    postsCount: null,
    postsDisplay: null,
    profilePicUrl: snapshot.avatarSrc ?? snapshot.ogImage ?? null,
    isPrivate: false,
    isVerified: snapshot.verified || hasVerifiedLabel || bodyText.includes('Accounts with a verified badge'),
  };

  const posts: ExtractedPost[] = [];
  const seenPostIds = new Set<string>();

  for (let i = 0; i < snapshot.rawPosts.length; i++) {
    const raw = snapshot.rawPosts[i];
    if (!raw) continue;
    const cleanUrl = cleanFacebookPermalink(raw.permalink);
    const id = extractPostIdFromFacebookUrl(cleanUrl, i);
    if (seenPostIds.has(id)) continue;
    seenPostIds.add(id);

    const entities = extractTextEntities(raw.text);
    const parsedTime = parseFacebookTimestamp(raw.timestampText);
    const mediaType: ExtractedPost['mediaType'] = cleanUrl?.includes('/videos/') || cleanUrl?.includes('/reel/')
      ? 'video'
      : 'unknown';

    posts.push({
      id,
      shortcode: id,
      url: cleanUrl ?? profile.profileUrl,
      mediaType,
      productType: mediaType === 'video' ? 'video' : 'feed',
      caption: raw.text,
      accessibilityCaption: null,
      timestamp: parsedTime.iso,
      timestampUnix: parsedTime.unix,
      likeCount: parseCompactCount(raw.reactionsText),
      commentCount: parseCompactCount(raw.commentsText),
      displayUrl: null,
      location: null,
      taggedUsers: [],
      coauthors: [],
      captionMentions: entities.mentions,
      hashtags: entities.hashtags,
    });
  }

  return { profile, posts };
}

/**
 * Extracts public Facebook Page information, feed posts, and public web mentions
 * via headless Chromium/Edge without requiring API keys.
 */
export async function extractFacebookProfile(
  options: ExtractOptions,
  cache: TtlCache<ProfileExtractionResult> = fbCache,
): Promise<ProfileExtractionResult> {
  const startTotal = performance.now();
  const target = normalizeFacebookTarget(options.username);
  const maxPosts = Math.max(1, options.maxPosts ?? 10);
  const discoverMentions = options.discoverMentions ?? true;
  const cacheTtlSeconds = options.cacheTtlSeconds ?? 300;
  const timeoutMs = options.timeoutMs ?? 15_000;

  const cacheKey = `fb:${target}:m${maxPosts}:w${discoverMentions ? 1 : 0}`;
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

  const startBrowser = performance.now();
  const ownsBrowser = !options.sharedBrowser;
  const browser: Browser =
    options.sharedBrowser ?? (await launchHeadlessBrowser(options.browserPath, target));
  let context: Awaited<ReturnType<Browser['newContext']>> | undefined;
  let blockedAssetsCount = 0;

  try {
    context = await browser.newContext({
      userAgent: DEFAULT_USER_AGENT,
      viewport: { width: 1280, height: 900 },
      locale: 'en-US',
    });

    if (options.cookies) {
      const cookies = options.cookies
        .split(';')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          const idx = p.indexOf('=');
          if (idx <= 0) return null;
          return {
            name: p.slice(0, idx).trim(),
            value: p.slice(idx + 1).trim(),
            domain: '.facebook.com',
            path: '/',
            expires: -1,
            httpOnly: false,
            secure: true,
            sameSite: 'Lax' as const,
          };
        })
        .filter((c): c is NonNullable<typeof c> => c !== null);
      if (cookies.length > 0) await context.addCookies(cookies);
    }

    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    await page.route('**/*', async (route) => {
      const rt = route.request().resourceType();
      if (rt === 'image' || rt === 'media' || rt === 'font' || rt === 'stylesheet') {
        blockedAssetsCount++;
        await route.abort();
        return;
      }
      await route.continue();
    });

    await page.goto(`https://www.facebook.com/${target}`, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    });
    await page.waitForTimeout(2500);

    // Dismiss blocking login/cookie dialog if closable.
    await page
      .evaluate(() => {
        const closeBtn = document.querySelector('[aria-label="Close"]')?.closest('[role="button"], button');
        if (closeBtn instanceof HTMLElement) closeBtn.click();
      })
      .catch(() => undefined);

    let lastArticleCount = 0;
    let stoppedReason: PaginationInfo['stoppedReason'] = 'end_of_feed';
    const maxScrolls = Math.min(8, Math.ceil(maxPosts / 3));

    for (let s = 0; s < maxScrolls; s++) {
      const count = await page.evaluate(() => document.querySelectorAll('[role="article"]').length).catch(() => 0);
      if (count >= maxPosts) {
        stoppedReason = 'max_posts_reached';
        break;
      }
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => undefined);
      await page.waitForTimeout(2000);
      const nextCount = await page.evaluate(() => document.querySelectorAll('[role="article"]').length).catch(() => 0);
      if (nextCount === lastArticleCount && s > 0) {
        const hasLoginPrompt = await page
          .evaluate(() => /see more from|create new account|forgotten password/i.test(document.body.innerText))
          .catch(() => false);
        stoppedReason = hasLoginPrompt ? 'login_wall_reached' : 'end_of_feed';
        break;
      }
      lastArticleCount = nextCount;
    }

    const snapshot: FacebookDomSnapshot = await page.evaluate(() => {
      const h1 = document.querySelector('h1')?.textContent?.trim() || null;
      const ogDescription =
        document.querySelector('meta[property="og:description"]')?.getAttribute('content') || null;
      const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || null;
      const profileImg = [...document.querySelectorAll('image, img')].find((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width >= 100 && rect.width <= 240 && rect.top < 520;
      });
      const avatarSrc = profileImg
        ? profileImg.getAttribute('xlink:href') || profileImg.getAttribute('src') || null
        : null;
      const verified = Boolean(document.querySelector('svg[aria-label*="Verified"], [aria-label*="Verified"]'));

      const introLinks = [...document.querySelectorAll('a[href]')]
        .map((a) => ({
          text: (a.textContent || '').trim(),
          href: (a as HTMLAnchorElement).href,
        }))
        .filter((l) => l.href && /^https?:\/\//i.test(l.href) && !l.href.includes('facebook.com/privacy'));

      const rawPosts = [...document.querySelectorAll('[role="article"]')].map((article) => {
        const permalinkEl = article.querySelector('a[href*="/posts/"], a[href*="/videos/"], a[href*="/reel/"], a[href*="story_fbid"]');
        const msgEl = article.querySelector('[data-ad-preview="message"], [dir="auto"]');
        const text = (msgEl?.textContent || article.textContent || '').trim();
        const timeEl = article.querySelector('a[aria-label*="at "], abbr, span[id]');
        const allText = (article as HTMLElement).innerText || text;
        const reactMatch = allText.match(/All reactions:\s*([\d.,KMB]+)/i);
        const commentMatch = allText.match(/([\d.,KMB]+)\s+comments?/i);
        return {
          text: text.slice(0, 1200),
          permalink: permalinkEl ? (permalinkEl as HTMLAnchorElement).href : null,
          timestampText: timeEl?.textContent?.trim() || allText.slice(0, 120),
          reactionsText: reactMatch?.[1] ?? null,
          commentsText: commentMatch?.[1] ?? null,
        };
      });

      return {
        url: window.location.href,
        title: document.title,
        h1,
        ogDescription,
        ogImage,
        avatarSrc,
        verified,
        bodyText: (document.body as HTMLElement).innerText || '',
        introLinks: introLinks.slice(0, 15),
        rawPosts,
      };
    });

    const scrollPaginationMs = Math.round(performance.now() - startBrowser);
    const parsed = parseFacebookPageSnapshot(snapshot, target);
    const posts = parsed.posts.slice(0, maxPosts);
    const locationHistory = buildLocationHistory(posts);

    const warnings: string[] = [
      'Facebook public Pages do not expose a total Posts Count in unauthenticated headers.',
    ];
    if (stoppedReason === 'login_wall_reached') {
      warnings.push('Facebook limited unauthenticated feed scrolling behind a login wall. Supply session cookies for deeper timelines.');
    }
    if (locationHistory.chronological.length === 0) {
      warnings.push('No post-level geotagged locations were exposed on this public Facebook Page.');
    }

    const startMentions = performance.now();
    const mentionsOutcome = await discoverAccountMentions(parsed.profile.username, posts, {
      platform: 'facebook',
      enableWebSearch: discoverMentions,
      timeoutMs,
    });
    warnings.push(...mentionsOutcome.warnings);
    const mentionsDiscoveryMs = Math.round(performance.now() - startMentions);

    const result: ProfileExtractionResult = {
      schemaVersion: '1.0.0',
      profile: parsed.profile,
      posts,
      locationHistory,
      mentions: mentionsOutcome.mentions,
      pagination: {
        requestedMaxPosts: maxPosts,
        collectedPosts: posts.length,
        usedBrowserScroll: true,
        hasMoreAvailable: stoppedReason === 'login_wall_reached',
        stoppedReason,
      },
      metrics: {
        extractedAt: new Date().toISOString(),
        totalDurationMs: Math.round(performance.now() - startTotal),
        profileFetchMs: scrollPaginationMs,
        scrollPaginationMs,
        postEnrichmentMs: 0,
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
  } finally {
    await context?.close().catch(() => undefined);
    if (ownsBrowser) {
      await browser.close().catch(() => undefined);
    }
  }
}
