import { AuthWallError, ParseError, ProfileNotFoundError } from '../errors.js';
import type { ExtractedPost, PostLocation, ProfileInfo } from '../types.js';
import {
  decodeHtmlEntities,
  extractTextEntities,
  formatCompactCount,
  parseCompactCount,
  unwrapInstagramRedirect,
} from '../utils/concurrency.js';

interface RawRecord {
  [key: string]: unknown;
}

export interface ParsedProfileSsr {
  profile: ProfileInfo;
  posts: ExtractedPost[];
  endCursor: string | null;
  hasNextPage: boolean;
}

export interface ParsedPostDetail {
  shortcode: string;
  timestampUnix: number | null;
  timestamp: string | null;
  likeCount: number | null;
  commentCount: number | null;
  location: PostLocation | null;
  taggedUsers: string[];
  coauthors: string[];
  caption: string | null;
}

/**
 * Extracts all `<script type="application/json">` blocks from Instagram SSR HTML
 * without constructing a full DOM tree (O(n) single-pass regex scan).
 */
export function extractJsonScriptPayloads(html: string): unknown[] {
  const payloads: unknown[] = [];
  const regex = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw || !raw.includes('RelayPrefetchedStreamCache')) continue;
    try {
      payloads.push(JSON.parse(raw));
    } catch {
      // Ignore malformed non-Relay script blocks
    }
  }
  return payloads;
}

/**
 * Single-pass depth-first lookup for multiple target property keys inside nested Relay JSON objects.
 */
export function findObjectsByKeys<const K extends readonly string[]>(
  root: unknown,
  targetKeys: K,
): Record<K[number], RawRecord[]> {
  const results = Object.fromEntries(targetKeys.map((k) => [k, [] as RawRecord[]])) as Record<K[number], RawRecord[]>;
  const keySet = new Set<string>(targetKeys);
  const stack: unknown[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;

    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i--) {
        stack.push(current[i]);
      }
      continue;
    }

    const record = current as RawRecord;
    for (const [key, value] of Object.entries(record)) {
      if (value && typeof value === 'object') {
        if (keySet.has(key) && !Array.isArray(value)) {
          results[key as K[number]].push(value as RawRecord);
        }
        stack.push(value);
      }
    }
  }

  return results;
}

/**
 * Depth-first lookup for all occurrences of a given property key inside nested Relay JSON objects.
 */
export function findObjectsByKey(root: unknown, targetKey: string): RawRecord[] {
  return findObjectsByKeys(root, [targetKey])[targetKey] ?? [];
}

function parsePostsCountFromMeta(html: string): { count: number | null; display: string | null } {
  const metaMatches = [
    ...html.matchAll(/<meta[^>]+(?:name="description"|property="og:description")[^>]+content="([^"]*)"/gi),
    ...html.matchAll(/<meta[^>]+content="([^"]*)"[^>]+(?:name="description"|property="og:description")/gi),
  ];

  for (const m of metaMatches) {
    const decoded = decodeHtmlEntities(m[1] ?? '');
    const postsMatch = decoded.match(/([\d.,]+(?:\s*[KMB])?)\s+Posts?/i);
    if (postsMatch?.[1]) {
      const display = postsMatch[1].trim();
      return { count: parseCompactCount(display), display };
    }
  }
  return { count: null, display: null };
}

function parseHtmlTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return decodeHtmlEntities((match?.[1] ?? '').trim());
}

function normalizeMediaType(node: RawRecord): ExtractedPost['mediaType'] {
  const typeName = String(node['__typename'] ?? '');
  const mediaTypeNum = node['media_type'];
  if (typeName.includes('Carousel') || mediaTypeNum === 8) return 'carousel';
  if (typeName.includes('Video') || mediaTypeNum === 2) return 'video';
  if (typeName.includes('Image') || mediaTypeNum === 1) return 'image';
  return 'unknown';
}

function parseAccessibilityDate(accessibilityCaption: string | null): { unix: number | null; iso: string | null } {
  if (!accessibilityCaption) return { unix: null, iso: null };
  const dateMatch = accessibilityCaption.match(/\bon\s+([A-Z][a-z]+\s+\d{1,2},\s+\d{4})/);
  if (!dateMatch?.[1]) return { unix: null, iso: null };
  const parsed = Date.parse(`${dateMatch[1]} UTC`);
  if (Number.isNaN(parsed)) return { unix: null, iso: null };
  return { unix: Math.floor(parsed / 1000), iso: new Date(parsed).toISOString() };
}

function parseLocation(rawLoc: unknown): PostLocation | null {
  if (!rawLoc || typeof rawLoc !== 'object') return null;
  const loc = rawLoc as RawRecord;
  const name = typeof loc['name'] === 'string' ? loc['name'].trim() : '';
  if (!name) return null;
  return {
    id: loc['pk'] !== undefined && loc['pk'] !== null ? String(loc['pk']) : null,
    name,
    latitude: typeof loc['lat'] === 'number' ? loc['lat'] : null,
    longitude: typeof loc['lng'] === 'number' ? loc['lng'] : null,
  };
}

function extractStringHandles(items: unknown, pathSelector: (item: RawRecord) => unknown): string[] {
  if (!Array.isArray(items)) return [];
  const handles = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const val = pathSelector(item as RawRecord);
    if (typeof val === 'string' && val.trim()) {
      handles.add(val.trim().toLowerCase());
    }
  }
  return [...handles];
}

/**
 * Converts a raw Relay timeline `node` into a normalized `ExtractedPost`.
 */
export function normalizeTimelineNode(node: RawRecord): ExtractedPost | null {
  const code = typeof node['code'] === 'string' ? node['code'] : null;
  if (!code) return null;

  const captionObj = node['caption'] as RawRecord | null | undefined;
  const captionText = typeof captionObj?.['text'] === 'string' ? captionObj['text'] : '';
  const accessibilityCaption =
    typeof node['accessibility_caption'] === 'string' ? node['accessibility_caption'] : null;

  const rawTakenAt = typeof node['taken_at'] === 'number' ? node['taken_at'] : null;
  const fallbackDate = rawTakenAt === null ? parseAccessibilityDate(accessibilityCaption) : null;
  const timestampUnix = rawTakenAt ?? fallbackDate?.unix ?? null;
  const timestamp =
    rawTakenAt !== null ? new Date(rawTakenAt * 1000).toISOString() : (fallbackDate?.iso ?? null);

  const entities = extractTextEntities(captionText);
  const productType = typeof node['product_type'] === 'string' ? node['product_type'] : null;
  const isReel = productType === 'clips';
  const url = `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${code}/`;

  const usertagsObj = node['usertags'] as RawRecord | undefined;
  const taggedUsers = extractStringHandles(usertagsObj?.['in'], (entry) => (entry['user'] as RawRecord | undefined)?.['username']);
  const coauthors = extractStringHandles(node['coauthor_producers'], (entry) => entry['username']);

  return {
    id: String(node['pk'] ?? node['id'] ?? code),
    shortcode: code,
    url,
    mediaType: normalizeMediaType(node),
    productType,
    caption: captionText,
    accessibilityCaption,
    timestamp,
    timestampUnix,
    likeCount: typeof node['like_count'] === 'number' ? node['like_count'] : null,
    commentCount: typeof node['comment_count'] === 'number' ? node['comment_count'] : null,
    displayUrl: typeof node['display_uri'] === 'string' ? node['display_uri'] : null,
    location: parseLocation(node['location']),
    taggedUsers,
    coauthors,
    captionMentions: entities.mentions,
    hashtags: entities.hashtags,
  };
}

/**
 * Extracts `ExtractedPost[]` and pagination cursor from any `polaris_ordered_timeline_connection` payload.
 */
export function parseTimelineConnection(connection: RawRecord): {
  posts: ExtractedPost[];
  endCursor: string | null;
  hasNextPage: boolean;
} {
  const edges = Array.isArray(connection['edges']) ? connection['edges'] : [];
  const posts: ExtractedPost[] = [];

  for (const edge of edges) {
    if (!edge || typeof edge !== 'object') continue;
    const node = (edge as RawRecord)['node'];
    if (node && typeof node === 'object') {
      const normalized = normalizeTimelineNode(node as RawRecord);
      if (normalized) posts.push(normalized);
    }
  }

  const pageInfo = (connection['page_info'] as RawRecord | undefined) ?? {};
  return {
    posts,
    endCursor: typeof pageInfo['end_cursor'] === 'string' ? pageInfo['end_cursor'] : null,
    hasNextPage: Boolean(pageInfo['has_next_page']),
  };
}

/**
 * Parses an Instagram profile SSR HTML document into structured profile + initial posts.
 */
export function parseProfileHtml(html: string, requestedUsername: string, httpStatus = 200): ParsedProfileSsr {
  const title = parseHtmlTitle(html);

  if (httpStatus === 404 || title.toLowerCase().includes('page not found')) {
    throw new ProfileNotFoundError(requestedUsername, 404);
  }
  if (title.toLowerCase().startsWith('login')) {
    throw new AuthWallError(requestedUsername);
  }

  const payloads = extractJsonScriptPayloads(html);
  const userNodes: RawRecord[] = [];
  const timelineNodes: RawRecord[] = [];

  for (const payload of payloads) {
    const found = findObjectsByKeys(payload, ['xig_user_by_username', 'polaris_ordered_timeline_connection']);
    userNodes.push(...found.xig_user_by_username);
    timelineNodes.push(...found.polaris_ordered_timeline_connection);
  }

  // Find the rich user node (contains biography or follower_count).
  const userNode =
    userNodes.find((u) => 'biography' in u || 'follower_count' in u) ?? userNodes[0];

  if (!userNode) {
    // When Instagram renders a generic shell `<title>Instagram</title>` with no xig_user_by_username,
    // the account either does not exist or is suspended.
    if (!html.includes('og:description') && title === 'Instagram') {
      throw new ProfileNotFoundError(requestedUsername, 404);
    }
    throw new ParseError(`Unable to locate structured profile payload for "@${requestedUsername}".`, requestedUsername);
  }

  const rawBioLinks = Array.isArray(userNode['bio_links']) ? userNode['bio_links'] : [];
  const bioLinks = rawBioLinks
    .filter((l): l is RawRecord => Boolean(l && typeof l === 'object'))
    .map((l) => {
      const rawUrl = typeof l['url'] === 'string' ? l['url'] : typeof l['lynx_url'] === 'string' ? l['lynx_url'] : '';
      return {
        title: typeof l['title'] === 'string' ? l['title'] : '',
        url: unwrapInstagramRedirect(rawUrl),
        linkType: typeof l['link_type'] === 'string' ? l['link_type'] : 'external',
      };
    })
    .filter((l) => Boolean(l.url));

  const followersCount = typeof userNode['follower_count'] === 'number' ? userNode['follower_count'] : null;
  const followingCount = typeof userNode['following_count'] === 'number' ? userNode['following_count'] : null;
  const metaPosts = parsePostsCountFromMeta(html);
  const rawAllMedia = typeof userNode['all_media_count'] === 'number' ? userNode['all_media_count'] : null;
  const postsCount = rawAllMedia ?? metaPosts.count;

  const profile: ProfileInfo = {
    platform: 'instagram',
    userId: userNode['pk'] !== undefined && userNode['pk'] !== null ? String(userNode['pk']) : null,
    username: typeof userNode['username'] === 'string' ? userNode['username'] : requestedUsername,
    fullName: typeof userNode['full_name'] === 'string' ? userNode['full_name'] : null,
    profileUrl: `https://www.instagram.com/${typeof userNode['username'] === 'string' ? userNode['username'] : requestedUsername}/`,
    biography: typeof userNode['biography'] === 'string' ? userNode['biography'] : '',
    bioLinks,
    followersCount,
    followersDisplay: formatCompactCount(followersCount),
    followingCount,
    followingDisplay: formatCompactCount(followingCount),
    postsCount,
    postsDisplay: metaPosts.display ?? formatCompactCount(postsCount),
    profilePicUrl: typeof userNode['profile_pic_url'] === 'string' ? userNode['profile_pic_url'] : null,
    isPrivate: Boolean(userNode['is_private']),
    isVerified: Boolean(userNode['is_verified']),
  };

  let posts: ExtractedPost[] = [];
  let endCursor: string | null = null;
  let hasNextPage = false;

  for (const conn of timelineNodes) {
    const parsed = parseTimelineConnection(conn);
    if (parsed.posts.length > posts.length) {
      posts = parsed.posts;
      endCursor = parsed.endCursor;
      hasNextPage = parsed.hasNextPage;
    }
  }

  return { profile, posts, endCursor, hasNextPage };
}

/**
 * Parses an individual post SSR HTML page (`/p/<code>/`) for full metadata
 * (`location`, `taken_at`, `like_count`, `comment_count`, `usertags`, `coauthor_producers`).
 */
export function parsePostDetailHtml(html: string, shortcode: string): ParsedPostDetail | null {
  const payloads = extractJsonScriptPayloads(html);
  for (const payload of payloads) {
    const mediaNodes = findObjectsByKey(payload, 'xig_polaris_media');
    for (const media of mediaNodes) {
      const target =
        (media['if_not_gated_logged_out'] as RawRecord | undefined) ?? media;
      if (!target || typeof target !== 'object') continue;

      const normalized = normalizeTimelineNode({
        ...target,
        code: typeof target['code'] === 'string' ? target['code'] : shortcode,
      });
      if (!normalized) continue;

      return {
        shortcode,
        timestampUnix: normalized.timestampUnix,
        timestamp: normalized.timestamp,
        likeCount: normalized.likeCount,
        commentCount: normalized.commentCount,
        location: normalized.location,
        taggedUsers: normalized.taggedUsers,
        coauthors: normalized.coauthors,
        caption: normalized.caption || null,
      };
    }
  }
  return null;
}
