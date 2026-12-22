import { chromium, type Browser, type Cookie } from 'playwright-core';
import { BrowserUnavailableError } from '../errors.js';
import type { ExtractedPost, PaginationInfo } from '../types.js';
import { findSystemBrowser } from '../utils/browser.js';
import { DEFAULT_USER_AGENT } from './httpClient.js';
import { findObjectsByKey, parseProfileHtml, parseTimelineConnection } from './relayParser.js';

export interface BrowserPaginationOptions {
  username: string;
  maxPosts: number;
  initialPosts?: ExtractedPost[];
  initialEndCursor?: string | null;
  initialHasNextPage?: boolean;
  browserPath?: string;
  sharedBrowser?: Browser;
  cookies?: string;
  timeoutMs?: number;
}

/**
 * Launches a reusable headless Chromium/Edge instance using system browser auto-discovery.
 */
export async function launchHeadlessBrowser(browserPath?: string, username?: string): Promise<Browser> {
  const executablePath = findSystemBrowser(browserPath);
  try {
    return await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
      ],
    });
  } catch (err) {
    throw new BrowserUnavailableError(
      `Could not launch headless browser (${executablePath ?? 'playwright-chromium'}): ${err instanceof Error ? err.message : String(err)}`,
      username,
    );
  }
}

export interface BrowserPaginationResult {
  posts: ExtractedPost[];
  hasMoreAvailable: boolean;
  stoppedReason: PaginationInfo['stoppedReason'];
  blockedAssetsCount: number;
  warnings: string[];
}

function parseCookieHeader(cookieHeader: string): Cookie[] {
  return cookieHeader
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part): Cookie | null => {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) return null;
      return {
        name: part.slice(0, eqIdx).trim(),
        value: part.slice(eqIdx + 1).trim(),
        domain: '.instagram.com',
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: true,
        sameSite: 'Lax',
      };
    })
    .filter((c): c is Cookie => c !== null);
}

/**
 * Drives Playwright (backed by system Chrome/Edge or Playwright Chromium) to handle
 * Instagram's "Show more posts" load-more button and infinite scroll while intercepting
 * GraphQL responses directly and blocking heavy media/font/CSS assets.
 */
export async function paginateProfileWithBrowser(
  options: BrowserPaginationOptions,
): Promise<BrowserPaginationResult> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const warnings: string[] = [];

  const postMap = new Map<string, ExtractedPost>();
  for (const post of options.initialPosts ?? []) {
    postMap.set(post.shortcode, post);
  }

  let hasMoreAvailable = options.initialHasNextPage ?? true;
  let blockedAssetsCount = 0;

  const ownsBrowser = !options.sharedBrowser;
  const browser = options.sharedBrowser ?? (await launchHeadlessBrowser(options.browserPath, options.username));
  let context: Awaited<ReturnType<Browser['newContext']>> | undefined;

  try {
    context = await browser.newContext({
      userAgent: DEFAULT_USER_AGENT,
      viewport: { width: 1280, height: 900 },
      locale: 'en-US',
    });

    if (options.cookies) {
      const parsedCookies = parseCookieHeader(options.cookies);
      if (parsedCookies.length > 0) {
        await context.addCookies(parsedCookies);
      }
    }

    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    // Block images, video, fonts, and stylesheets to cut bandwidth ~85% and accelerate scrolling.
    await page.route('**/*', async (route) => {
      const resourceType = route.request().resourceType();
      if (resourceType === 'image' || resourceType === 'media' || resourceType === 'font' || resourceType === 'stylesheet') {
        blockedAssetsCount++;
        await route.abort();
        return;
      }
      await route.continue();
    });

    let seenLoginWallInGraphql = false;
    let resolveNextBatch: (() => void) | null = null;

    const waitForBatchUpdate = (maxWaitMs: number): Promise<void> =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (): void => {
          if (settled) return;
          settled = true;
          resolveNextBatch = null;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, maxWaitMs);
        resolveNextBatch = finish;
      });

    page.on('response', async (response) => {
      const url = response.url();
      if (!url.includes('graphql')) return;

      // Skip non-timeline background queries (QuickPromotion, experiments, dialogs) before reading body.
      const postData = response.request().postData() ?? '';
      if (
        postData &&
        (postData.includes('QuickPromotion') ||
          postData.includes('ExperimentQuery') ||
          postData.includes('DynamicDialogQuery') ||
          postData.includes('AYMLQuery'))
      ) {
        return;
      }

      try {
        const text = await response.text();
        if (!text.startsWith('{')) return;
        const json = JSON.parse(text) as Record<string, unknown>;
        if (json['require_login'] === true) {
          seenLoginWallInGraphql = true;
          resolveNextBatch?.();
        }
        const connections = findObjectsByKey(json, 'polaris_ordered_timeline_connection');
        let added = false;
        for (const conn of connections) {
          const parsed = parseTimelineConnection(conn);
          if (parsed.posts.length > 0) {
            for (const p of parsed.posts) {
              if (!postMap.has(p.shortcode)) {
                postMap.set(p.shortcode, p);
                added = true;
              }
            }
            hasMoreAvailable = parsed.hasNextPage;
          }
        }
        if (added) {
          resolveNextBatch?.();
        }
      } catch {
        // Non-JSON or aborted GraphQL response
      }
    });

    await page.goto(`https://www.instagram.com/${options.username}/`, {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    });

    // Allow initial SSR/Relay hydration to settle.
    await page.waitForTimeout(1500);

    // Merge SSR posts from the live browser page in case initialPosts was empty.
    if (postMap.size === 0) {
      try {
        const html = await page.content();
        const ssr = parseProfileHtml(html, options.username);
        for (const p of ssr.posts) {
          postMap.set(p.shortcode, p);
        }
        hasMoreAvailable = ssr.hasNextPage;
      } catch (err) {
        warnings.push(`Browser SSR fallback note: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    let stoppedReason: PaginationInfo['stoppedReason'] =
      postMap.size >= options.maxPosts
        ? 'max_posts_reached'
        : !hasMoreAvailable
          ? 'end_of_feed'
          : 'max_posts_reached';

    const maxAttempts = Math.min(20, Math.ceil(options.maxPosts / 10) + 2);
    let stagnantRounds = 0;

    for (let round = 0; round < maxAttempts && postMap.size < options.maxPosts && hasMoreAvailable; round++) {
      const beforeCount = postMap.size;

      // Dismiss any non-blocking cookie/login modal close button if present.
      await page
        .evaluate(() => {
          const closeBtn = document.querySelector('[aria-label="Close"], svg[aria-label="Close"]')?.closest('button, [role="button"]');
          if (closeBtn instanceof HTMLElement) closeBtn.click();
        })
        .catch(() => undefined);

      // 1. Trigger Instagram's explicit "Show more posts" load-more control if visible.
      const clickedLoadMore = await page
        .evaluate(() => {
          const candidates = [...document.querySelectorAll('button, a, div[role="button"], span')];
          const target = candidates.find((el) => /show more posts/i.test(el.textContent ?? ''));
          if (target instanceof HTMLElement) {
            target.click();
            return true;
          }
          return false;
        })
        .catch(() => false);

      // 2. Scroll to bottom to trigger IntersectionObserver infinite scroll loaders.
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => undefined);

      // Event-driven wait: wakes immediately when GraphQL timeline payload arrives (or times out at 2.8s).
      if (postMap.size === beforeCount && !seenLoginWallInGraphql) {
        await waitForBatchUpdate(2800);
      }

      // Detect unauthenticated post-scroll login wall ("Sign up and never miss a post").
      const hitSignupBanner = await page
        .evaluate(() => /never miss a post|log in to continue|sign up to see/i.test(document.body.innerText))
        .catch(() => false);

      if (postMap.size === beforeCount) {
        stagnantRounds++;
        if (seenLoginWallInGraphql || (hitSignupBanner && !clickedLoadMore)) {
          stoppedReason = 'login_wall_reached';
          warnings.push(
            `Instagram paused unauthenticated pagination after ${postMap.size} posts (login wall reached). Supply session cookies for deeper feeds.`,
          );
          break;
        }
        if (stagnantRounds >= 2) {
          stoppedReason = hasMoreAvailable ? 'login_wall_reached' : 'end_of_feed';
          if (hasMoreAvailable) {
            warnings.push(`Pagination stopped after ${postMap.size} posts with no additional unauthenticated pages.`);
          }
          break;
        }
      } else {
        stagnantRounds = 0;
      }
    }

    if (postMap.size >= options.maxPosts) {
      stoppedReason = 'max_posts_reached';
    } else if (!hasMoreAvailable) {
      stoppedReason = 'end_of_feed';
    }

    return {
      posts: [...postMap.values()].slice(0, options.maxPosts),
      hasMoreAvailable,
      stoppedReason,
      blockedAssetsCount,
      warnings,
    };
  } finally {
    await context?.close().catch(() => undefined);
    if (ownsBrowser) {
      await browser.close().catch(() => undefined);
    }
  }
}
