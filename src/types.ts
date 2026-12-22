export type Platform = 'instagram' | 'facebook';

export type ExportFormat = 'json' | 'csv' | 'xlsx' | 'all';

export interface BioLink {
  title: string;
  url: string;
  linkType: string;
}

export interface ProfileInfo {
  platform: Platform;
  userId: string | null;
  username: string;
  fullName: string | null;
  profileUrl: string;
  biography: string;
  bioLinks: BioLink[];
  followersCount: number | null;
  followersDisplay: string | null;
  followingCount: number | null;
  followingDisplay: string | null;
  postsCount: number | null;
  postsDisplay: string | null;
  profilePicUrl: string | null;
  isPrivate: boolean;
  isVerified: boolean;
}

export interface PostLocation {
  id: string | null;
  name: string;
  latitude: number | null;
  longitude: number | null;
}

export interface ExtractedPost {
  id: string;
  shortcode: string;
  url: string;
  mediaType: 'image' | 'video' | 'carousel' | 'unknown';
  productType: string | null;
  caption: string;
  accessibilityCaption: string | null;
  timestamp: string | null;
  timestampUnix: number | null;
  likeCount: number | null;
  commentCount: number | null;
  displayUrl: string | null;
  location: PostLocation | null;
  taggedUsers: string[];
  coauthors: string[];
  captionMentions: string[];
  hashtags: string[];
}

export interface LocationHistoryEntry {
  locationId: string | null;
  name: string;
  latitude: number | null;
  longitude: number | null;
  postShortcode: string;
  postUrl: string;
  timestamp: string | null;
  source: 'geotag' | 'text_mention';
}

export interface LocationSummary {
  name: string;
  locationId: string | null;
  latitude: number | null;
  longitude: number | null;
  occurrences: number;
  latestTimestamp: string | null;
  samplePostUrl: string;
  source: 'geotag' | 'text_mention';
}

export type MentionSource =
  | 'instagram_coauthor'
  | 'instagram_usertag'
  | 'instagram_caption_mention'
  | 'web_search_instagram'
  | 'web_search_external';

export interface AccountMention {
  source: MentionSource;
  title: string;
  url: string;
  domain: string;
  context: string;
  authorHandle: string | null;
  timestamp: string | null;
}

export interface PaginationInfo {
  requestedMaxPosts: number;
  collectedPosts: number;
  usedBrowserScroll: boolean;
  hasMoreAvailable: boolean;
  stoppedReason:
    | 'max_posts_reached'
    | 'end_of_feed'
    | 'login_wall_reached'
    | 'browser_disabled'
    | 'private_account'
    | 'ssr_only';
}

export interface ExtractionMetrics {
  extractedAt: string;
  totalDurationMs: number;
  profileFetchMs: number;
  scrollPaginationMs: number;
  postEnrichmentMs: number;
  mentionsDiscoveryMs: number;
  cacheHit: boolean;
  browserBlockedAssetsCount: number;
}

export interface ProfileExtractionResult {
  schemaVersion: '1.0.0';
  profile: ProfileInfo;
  posts: ExtractedPost[];
  locationHistory: {
    chronological: LocationHistoryEntry[];
    summary: LocationSummary[];
  };
  mentions: AccountMention[];
  pagination: PaginationInfo;
  metrics: ExtractionMetrics;
  warnings: string[];
}

export interface ExtractOptions {
  /** Target platform: 'instagram' (default), 'facebook', or auto-detected from URL. */
  platform?: Platform;
  /** Target username, @handle, page slug, or full profile URL. */
  username: string;
  /** Maximum number of posts to collect (default: 24). */
  maxPosts?: number;
  /** Whether to enrich individual posts for geotags, timestamps, likes, and tags (default: true). */
  enrichPosts?: boolean;
  /** Maximum posts to enrich concurrently via post detail endpoints (default: 12). */
  maxEnrichPosts?: number;
  /** Bounded concurrency for post enrichment requests (default: 4). */
  concurrency?: number;
  /** Whether to discover external & cross-account mentions via public search (default: true). */
  discoverMentions?: boolean;
  /** Allow returning header info for private accounts instead of throwing PrivateAccountError (default: false). */
  allowPrivate?: boolean;
  /** Force Playwright browser mode even when maxPosts <= 12 (default: false). */
  forceBrowser?: boolean;
  /** Disable browser scroll pagination and stay strictly on fast HTTP SSR (default: false). */
  noBrowser?: boolean;
  /** Optional explicit Chrome/Edge/Chromium executable path. */
  browserPath?: string;
  /** Optional shared Playwright Browser instance for batch reuse across multiple profiles. */
  sharedBrowser?: import('playwright-core').Browser;
  /** Optional Cookie header string (no API key) for authenticated pagination/tagged tab access. */
  cookies?: string;
  /** Cache TTL in seconds; 0 disables cache (default: 300). */
  cacheTtlSeconds?: number;
  /** Per-request network timeout in milliseconds (default: 15000). */
  timeoutMs?: number;
}

export interface BatchScanErrorEntry {
  username: string;
  code: string;
  message: string;
  retryable: boolean;
  timestamp: string;
}

export interface BatchScanOptions {
  /** Target platform for the batch scan (default: 'instagram'). */
  platform?: Platform;
  /** Initial seed usernames, handles, or profile URLs. */
  seedUsernames: string[];
  /** Optional path to a .txt or .csv file containing usernames/URLs. */
  inputFile?: string;
  /** Output directory for master files, checkpoints, and optional per-profile folders. */
  outDir: string;
  /** Maximum number of accounts to scan across seeds + discovered accounts (default: 50). */
  maxAccounts?: number;
  /** Enable BFS auto-discovery of related handles from coauthors, tags, and mentions (default: false). */
  discoverRelated?: boolean;
  /** Maximum BFS discovery depth from seed accounts (default: 1). */
  discoveryDepth?: number;
  /** Bounded number of profiles extracted concurrently (default: 2). */
  profileConcurrency?: number;
  /** Delay with jitter (ms) between profile fetches per worker to reduce 429 rate-limit risk (default: 600). */
  delayMs?: number;
  /** High-throughput preset: disables browser scroll, post enrichment, and web search (default: false). */
  fastMode?: boolean;
  /** Skip accounts already recorded in checkpoint.json / results.ndjson (default: false). */
  resume?: boolean;
  /** Also export individual per-profile JSON/CSV/XLSX folders (default: false). */
  perAccountExports?: boolean;
  /** Per-account format when perAccountExports is enabled (default: 'json'). */
  perAccountFormat?: ExportFormat;
  /** Base extractor options applied to each profile. */
  extractorOptions?: Omit<ExtractOptions, 'username' | 'sharedBrowser'>;
}

export interface BatchScanReport {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  totalAttempted: number;
  succeededCount: number;
  failedCount: number;
  skippedFromCheckpoint: number;
  discoveredCount: number;
  outputFiles: {
    ndjsonPath: string;
    masterCsvPath: string;
    masterXlsxPath: string;
    reportJsonPath: string;
    checkpointPath: string;
  };
  errors: BatchScanErrorEntry[];
}
