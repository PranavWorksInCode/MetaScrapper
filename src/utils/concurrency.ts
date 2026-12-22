import { ExtractorError, RateLimitError, ValidationError } from '../errors.js';

const IG_USERNAME_REGEX = /^[a-zA-Z0-9._]{1,30}$/;

/**
 * Normalizes a raw handle (`@nasa`, `nasa`, or `https://www.instagram.com/nasa/`)
 * into a validated lowercase Instagram username.
 */
export function normalizeUsername(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new ValidationError('Username cannot be empty.');
  }

  let candidate = trimmed;

  if (/^https?:\/\//i.test(candidate) || candidate.includes('instagram.com/')) {
    const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    let parsed: URL;
    try {
      parsed = new URL(withProtocol);
    } catch {
      throw new ValidationError(`Invalid Instagram URL: "${input}"`, input);
    }
    const segments = parsed.pathname.split('/').filter(Boolean);
    const first = segments[0];
    if (!first || ['p', 'reel', 'reels', 'stories', 'explore', 'accounts'].includes(first.toLowerCase())) {
      throw new ValidationError(`Could not extract a profile username from URL: "${input}"`, input);
    }
    candidate = first;
  }

  candidate = candidate.replace(/^@+/, '').replace(/\/+$/, '').toLowerCase();

  if (!IG_USERNAME_REGEX.test(candidate) || candidate.includes('..') || candidate.endsWith('.')) {
    throw new ValidationError(
      `Invalid Instagram username "${input}". Usernames must be 1-30 characters (letters, numbers, periods, underscores).`,
      input,
    );
  }

  return candidate;
}

/**
 * Normalizes a Facebook Page handle, numeric ID, or URL (`NASA`, `visitlondon`,
 * `https://www.facebook.com/NASA/`, or `profile.php?id=1000...`).
 */
export function normalizeFacebookTarget(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new ValidationError('Facebook page username or URL cannot be empty.');
  }

  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('facebook.com/') || trimmed.includes('fb.com/')) {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(withProtocol);
    } catch {
      throw new ValidationError(`Invalid Facebook URL: "${input}"`, input);
    }

    if (parsed.pathname.toLowerCase().includes('profile.php')) {
      const id = parsed.searchParams.get('id');
      if (id && /^\d+$/.test(id)) {
        return `profile.php?id=${id}`;
      }
      throw new ValidationError(`Could not extract profile ID from Facebook URL: "${input}"`, input);
    }

    const segments = parsed.pathname.split('/').filter(Boolean);
    const first = segments[0];
    if (!first || ['watch', 'reel', 'reels', 'groups', 'events', 'marketplace', 'share', 'login'].includes(first.toLowerCase())) {
      throw new ValidationError(`Could not extract a Facebook Page handle from URL: "${input}"`, input);
    }
    return first.replace(/^@+/, '');
  }

  const candidate = trimmed.replace(/^@+/, '').replace(/\/+$/, '');
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(candidate)) {
    throw new ValidationError(
      `Invalid Facebook Page handle "${input}". Use a Page handle (e.g. "nasa", "visitlondon") or full facebook.com URL.`,
      input,
    );
  }
  return candidate;
}

/**
 * Detects whether an input URL explicitly targets Facebook or Instagram.
 */
export function detectPlatformFromInput(input: string, fallback: 'instagram' | 'facebook' = 'instagram'): 'instagram' | 'facebook' {
  const lower = input.toLowerCase();
  if (lower.includes('facebook.com/') || lower.includes('fb.com/')) return 'facebook';
  if (lower.includes('instagram.com/')) return 'instagram';
  return fallback;
}

/**
 * Parses compact human-formatted numbers such as `"104M"`, `"32K"`, `"5,062"`, or `"1.2B"`.
 */
export function parseCompactCount(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;

  const cleaned = raw.replace(/,/g, '').trim().toUpperCase();
  const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*([KMB])?$/);
  if (!match) return null;

  const base = Number.parseFloat(match[1] ?? '');
  if (!Number.isFinite(base)) return null;

  const suffix = match[2];
  const multiplier = suffix === 'K' ? 1_000 : suffix === 'M' ? 1_000_000 : suffix === 'B' ? 1_000_000_000 : 1;
  return Math.round(base * multiplier);
}

/**
 * Formats an integer into a compact human-readable representation (e.g. `104338224` -> `"104.3M"`).
 */
export function formatCompactCount(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (value < 1_000) return String(value);
  if (value < 1_000_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
}

/**
 * Unwraps Meta redirect links (`https://l.instagram.com/?u=https%3A%2F%2F...`) to their clean destination URL.
 */
export function unwrapInstagramRedirect(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === 'l.instagram.com' || parsed.hostname === 'lm.facebook.com') {
      const target = parsed.searchParams.get('u');
      if (target) return target;
    }
  } catch {
    // Return original if URL is malformed
  }
  return rawUrl;
}

/**
 * Decodes common HTML entities found in meta tags and search snippets.
 */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&bull;/g, '•')
    .replace(/&nbsp;/g, ' ');
}

/**
 * Extracts unique `@mentions` and `#hashtags` from caption or bio text.
 */
export function extractTextEntities(text: string): { mentions: string[]; hashtags: string[] } {
  const mentions = new Set<string>();
  const hashtags = new Set<string>();

  for (const m of text.matchAll(/(?:^|[^a-zA-Z0-9._])@([a-zA-Z0-9._]{1,30})/g)) {
    const handle = m[1]?.replace(/\.+$/, '').toLowerCase();
    if (handle) mentions.add(handle);
  }
  for (const h of text.matchAll(/(?:^|[^a-zA-Z0-9_])#([a-zA-Z0-9_]{1,60})/g)) {
    const tag = h[1]?.toLowerCase();
    if (tag) hashtags.add(tag);
  }

  return {
    mentions: [...mentions],
    hashtags: [...hashtags],
  };
}

/**
 * Bounded concurrency worker pool. Preserves input ordering while limiting in-flight promises.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await worker(item, current);
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

/**
 * Retries transient / rate-limit operations with exponential backoff and full jitter.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, options?: RetryOptions): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 600;
  const maxDelayMs = options?.maxDelayMs ?? 8_000;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      const isRetryable = error instanceof ExtractorError ? error.retryable : false;
      if (!isRetryable || attempt >= maxAttempts) {
        throw error;
      }

      let delayMs = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      if (error instanceof RateLimitError && error.retryAfterSeconds) {
        delayMs = Math.min(maxDelayMs, error.retryAfterSeconds * 1000);
      }
      // Full jitter avoids synchronized retry bursts across concurrent callers.
      const jitteredMs = Math.round(delayMs * (0.5 + Math.random() * 0.5));
      await new Promise((resolve) => setTimeout(resolve, jitteredMs));
    }
  }

  throw lastError;
}
