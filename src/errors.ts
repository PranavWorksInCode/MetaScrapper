export type ExtractorErrorCode =
  | 'VALIDATION_ERROR'
  | 'PROFILE_NOT_FOUND'
  | 'PRIVATE_ACCOUNT'
  | 'RATE_LIMITED'
  | 'AUTH_WALL'
  | 'NETWORK_ERROR'
  | 'PARSE_ERROR'
  | 'BROWSER_UNAVAILABLE';

/**
 * Base error class for all structured failures in the Meta Profile Extractor.
 */
export class ExtractorError extends Error {
  public readonly code: ExtractorErrorCode;
  public readonly statusCode: number | undefined;
  public readonly retryable: boolean;
  public readonly username: string | undefined;

  constructor(
    message: string,
    code: ExtractorErrorCode,
    options?: {
      statusCode?: number;
      retryable?: boolean;
      username?: string;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = options?.statusCode;
    this.retryable = options?.retryable ?? false;
    this.username = options?.username;
  }

  toJSON(): Record<string, unknown> {
    return {
      error: this.name,
      code: this.code,
      message: this.message,
      statusCode: this.statusCode ?? null,
      retryable: this.retryable,
      username: this.username ?? null,
    };
  }
}

export class ValidationError extends ExtractorError {
  constructor(message: string, username?: string) {
    super(message, 'VALIDATION_ERROR', { retryable: false, username });
  }
}

export class ProfileNotFoundError extends ExtractorError {
  constructor(username: string, statusCode = 404) {
    super(`Public profile "@${username}" was not found on Instagram.`, 'PROFILE_NOT_FOUND', {
      statusCode,
      retryable: false,
      username,
    });
  }
}

export class PrivateAccountError extends ExtractorError {
  constructor(username: string) {
    super(
      `Account "@${username}" is private. Only public profiles can be fully extracted without authorized access.`,
      'PRIVATE_ACCOUNT',
      { statusCode: 403, retryable: false, username },
    );
  }
}

export class RateLimitError extends ExtractorError {
  public readonly retryAfterSeconds: number | undefined;

  constructor(message: string, options?: { username?: string; retryAfterSeconds?: number; statusCode?: number }) {
    super(message, 'RATE_LIMITED', {
      statusCode: options?.statusCode ?? 429,
      retryable: true,
      username: options?.username,
    });
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

export class AuthWallError extends ExtractorError {
  constructor(username: string, detail?: string) {
    super(
      detail ??
        `Instagram returned a login wall while requesting "@${username}". Try retrying later or supplying optional session cookies.`,
      'AUTH_WALL',
      { statusCode: 401, retryable: false, username },
    );
  }
}

export class NetworkError extends ExtractorError {
  constructor(message: string, options?: { username?: string; statusCode?: number; retryable?: boolean; cause?: unknown }) {
    super(message, 'NETWORK_ERROR', {
      statusCode: options?.statusCode,
      retryable: options?.retryable ?? true,
      username: options?.username,
      cause: options?.cause,
    });
  }
}

export class ParseError extends ExtractorError {
  constructor(message: string, username?: string) {
    super(message, 'PARSE_ERROR', { retryable: false, username });
  }
}

export class BrowserUnavailableError extends ExtractorError {
  constructor(message: string, username?: string) {
    super(message, 'BROWSER_UNAVAILABLE', { retryable: false, username });
  }
}
