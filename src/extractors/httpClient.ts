import { AuthWallError, NetworkError, RateLimitError } from '../errors.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface HttpFetchOptions {
  username?: string;
  cookies?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/**
 * Fetches a text/HTML or JSON payload with browser-like navigation headers,
 * strict timeout via AbortController, and structured rate-limit / auth-wall classification.
 */
export async function fetchWithGuard(url: string, options: HttpFetchOptions = {}): Promise<{
  status: number;
  body: string;
  url: string;
}> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {
    'user-agent': DEFAULT_USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
    'upgrade-insecure-requests': '1',
    ...options.headers,
  };

  if (options.cookies) {
    headers['cookie'] = options.cookies;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    throw new NetworkError(
      isTimeout ? `Request timed out after ${timeoutMs}ms for ${url}` : `Network request failed for ${url}`,
      { username: options.username, retryable: true, cause: err },
    );
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 429) {
    const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
    throw new RateLimitError(`Instagram rate limit (HTTP 429) while requesting ${url}.`, {
      username: options.username,
      statusCode: 429,
      retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : undefined,
    });
  }

  if (response.status >= 500) {
    throw new NetworkError(`Upstream server error HTTP ${response.status} for ${url}`, {
      username: options.username,
      statusCode: response.status,
      retryable: true,
    });
  }

  const body = await response.text();

  if (response.url.includes('/accounts/login') && !options.cookies) {
    throw new AuthWallError(options.username ?? 'unknown');
  }

  if (body.includes('Please wait a few minutes before you try again')) {
    throw new RateLimitError('Instagram requested a cooldown ("Please wait a few minutes before you try again").', {
      username: options.username,
      statusCode: 429,
    });
  }

  return {
    status: response.status,
    body,
    url: response.url,
  };
}
