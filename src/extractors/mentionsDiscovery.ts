import type { AccountMention } from '../types.js';
import { decodeHtmlEntities } from '../utils/concurrency.js';
import { fetchWithGuard } from './httpClient.js';
import type { ExtractedPost } from '../types.js';

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function unwrapDuckDuckGoRedirect(rawHref: string): string {
  const cleaned = decodeHtmlEntities(rawHref);
  try {
    const full = cleaned.startsWith('//') ? `https:${cleaned}` : cleaned;
    const parsed = new URL(full);
    const target = parsed.searchParams.get('uddg');
    if (target) return target;
    return full;
  } catch {
    return cleaned;
  }
}

async function queryDuckDuckGoHtml(
  query: string,
  timeoutMs: number,
  limit: number,
): Promise<Array<{ url: string; title: string; snippet: string }>> {
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const { body } = await fetchWithGuard(searchUrl, {
    timeoutMs,
    headers: {
      accept: 'text/html,application/xhtml+xml',
      referer: 'https://html.duckduckgo.com/',
    },
  });

  const results: Array<{ url: string; title: string; snippet: string }> = [];
  const blockRegex =
    /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/gi;

  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(body)) !== null && results.length < limit) {
    const url = unwrapDuckDuckGoRedirect(match[1] ?? '');
    const title = decodeHtmlEntities((match[2] ?? '').replace(/<[^>]+>/g, '').trim());
    const snippet = decodeHtmlEntities((match[3] ?? '').replace(/<[^>]+>/g, '').trim());
    if (url && title) {
      results.push({ url, title, snippet });
    }
  }

  return results;
}

/**
 * Discovers where the target account was mentioned without requiring any API keys:
 * 1. Cross-account collaborations, tagged users, and caption mentions from scraped posts.
 * 2. Public web search across Instagram and external websites via DuckDuckGo HTML.
 */
export async function discoverAccountMentions(
  username: string,
  posts: readonly ExtractedPost[],
  options?: { enableWebSearch?: boolean; timeoutMs?: number; platform?: 'instagram' | 'facebook' },
): Promise<{ mentions: AccountMention[]; warnings: string[] }> {
  const mentions: AccountMention[] = [];
  const warnings: string[] = [];
  const seenUrls = new Set<string>();
  const normalizedTarget = username.toLowerCase();
  const platform = options?.platform ?? 'instagram';
  const platformDomain = platform === 'facebook' ? 'facebook.com' : 'instagram.com';

  // 1. In-platform post collaborations, tagged accounts, and caption attributions.
  for (const post of posts) {
    for (const coauthor of post.coauthors) {
      if (coauthor === normalizedTarget) continue;
      const key = `coauthor:${post.shortcode}:${coauthor}`;
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      mentions.push({
        source: 'instagram_coauthor',
        title: `Co-authored post with @${coauthor}`,
        url: post.url,
        domain: platformDomain,
        context: post.caption.slice(0, 180) || `Collaborative post (${post.shortcode})`,
        authorHandle: coauthor,
        timestamp: post.timestamp,
      });
    }

    for (const tagged of post.taggedUsers) {
      if (tagged === normalizedTarget) continue;
      const key = `usertag:${post.shortcode}:${tagged}`;
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      mentions.push({
        source: 'instagram_usertag',
        title: `Tagged @${tagged} in post ${post.shortcode}`,
        url: post.url,
        domain: platformDomain,
        context: post.caption.slice(0, 180) || `User tag in ${post.shortcode}`,
        authorHandle: tagged,
        timestamp: post.timestamp,
      });
    }

    if (post.captionMentions.includes(normalizedTarget)) {
      const key = `caption:${post.shortcode}`;
      if (!seenUrls.has(key)) {
        seenUrls.add(key);
        mentions.push({
          source: 'instagram_caption_mention',
          title: `@${normalizedTarget} referenced in post caption (${post.shortcode})`,
          url: post.url,
          domain: platformDomain,
          context: post.caption.slice(0, 180),
          authorHandle: normalizedTarget,
          timestamp: post.timestamp,
        });
      }
    }
  }

  // 2. Public web search for external & cross-profile mentions (zero API keys).
  if (options?.enableWebSearch !== false) {
    const timeoutMs = options?.timeoutMs ?? 12_000;
    const queries =
      platform === 'facebook'
        ? [
            { q: `"facebook.com/${normalizedTarget}"`, source: 'web_search_external' as const },
            { q: `"@${normalizedTarget}" facebook`, source: 'web_search_external' as const },
          ]
        : [
            { q: `"@${normalizedTarget}" site:instagram.com`, source: 'web_search_instagram' as const },
            { q: `"instagram.com/${normalizedTarget}"`, source: 'web_search_external' as const },
          ];

    const searchResults = await Promise.allSettled(
      queries.map(async (item) => ({
        source: item.source,
        rows: await queryDuckDuckGoHtml(item.q, timeoutMs, 8),
      })),
    );

    for (const outcome of searchResults) {
      if (outcome.status === 'rejected') {
        warnings.push(
          `Web mention search partial failure: ${outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)}`,
        );
        continue;
      }
      for (const row of outcome.value.rows) {
        const cleanUrl = row.url.replace(/\/$/, '').toLowerCase();
        // Skip the target account's own profile root and sub-tabs (/reels, /tagged).
        if (
          cleanUrl === `https://www.${platformDomain}/${normalizedTarget}` ||
          cleanUrl === `https://www.${platformDomain}/${normalizedTarget}/reels` ||
          cleanUrl === `https://www.${platformDomain}/${normalizedTarget}/tagged` ||
          cleanUrl === `https://www.${platformDomain}/${normalizedTarget}/photos`
        ) {
          continue;
        }
        if (seenUrls.has(cleanUrl)) continue;
        seenUrls.add(cleanUrl);

        const domain = extractDomain(row.url);
        mentions.push({
          source: domain.includes('instagram.com') ? 'web_search_instagram' : outcome.value.source,
          title: row.title,
          url: row.url,
          domain,
          context: row.snippet || row.title,
          authorHandle: null,
          timestamp: null,
        });
      }
    }
  }

  return { mentions, warnings };
}
