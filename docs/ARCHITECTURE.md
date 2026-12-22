# Technical Architecture & Engineering Guide

This document explains how the **Meta Profile Data Extractor** works end-to-end—starting with a plain-English overview for non-technical readers, followed by the full engineering architecture, performance optimizations, and design trade-offs.

---

## 0. How It Works in Plain English (Non-Technical Overview)

Think of the extractor as an automated, ultra-fast browser assistant that visits a public Instagram page the same way a normal visitor does—**without needing an API key or password**—and neatly organizes what it finds into Excel, CSV, and JSON files:

1. **Step 1 — Quick Profile Check (< 1 second)**:
   - The tool loads the public Instagram profile page (`instagram.com/<username>/`) and reads the structured profile card (name, bio, website links, follower/following/post counts, profile photo, and the first 12 posts).
   - If the account does not exist or is private, it stops immediately with a clear message.
2. **Step 2 — Loading More Posts (Infinite Scroll / Load-More)**:
   - If more than 12 posts are requested, the tool silently opens your computer's Chrome or Edge browser in the background (hidden from view), blocks heavy images/videos/fonts so it runs 3–5× faster, clicks **"Show more posts"**, and scrolls down while capturing the incoming post list.
3. **Step 3 — Gathering Likes, Comments & Locations**:
   - Instagram's main profile grid does not show Likes, Comments, or GPS Locations. So the tool checks up to `--max-enrich` individual post pages (a few at a time so Instagram doesn't block you) to fill in those missing details.
4. **Step 4 — Finding Where the Account Was Mentioned & Saving Files**:
   - It collects co-authors, tagged accounts, and `@mentions` from the posts, runs a quick public web search (via DuckDuckGo, no API key needed) to find other pages mentioning the account, and exports everything into **`.xlsx` (Excel)**, **`.csv`**, and **`.json`** files.

---

## 1. High-Level Architecture (Technical Deep Dive)

The extractor uses a **hybrid two-tier pipeline** paired with a **bounded-concurrency enrichment pool** and **zero-API-key mention discovery**.

```mermaid
flowchart TD
    A["CLI / Library Input (@handle or URL)"] --> B["normalizeUsername() & Validation"]
    B --> C{"TTL Cache Hit?"}
    C -- Yes --> Z["Return Cached Result (~1ms)"]
    C -- No --> D["Phase 1: Fast HTTP SSR Fetch"]
    D --> E["parseProfileHtml(): RelayPrefetchedStreamCache + Meta Tags"]
    E --> F{"Private Account?"}
    F -- "Yes & !allowPrivate" --> ERR1["Throw PrivateAccountError"]
    F -- No --> G{"maxPosts > 12 & !noBrowser?"}
    G -- No --> H["Keep SSR Posts (Sub-second Fast Path)"]
    G -- Yes --> I["Phase 2: Playwright Browser Engine"]
    I --> I1["Block image/media/font/stylesheet (~85% bandwidth saved)"]
    I1 --> I2["Click 'Show more posts' + Scroll + Intercept /api/graphql"]
    I2 --> J["Phase 3: Bounded Concurrency Post Enrichment"]
    H --> J
    J --> K["mapWithConcurrency(): Fetch /p/<shortcode>/ SSR Details"]
    K --> L["Phase 4: Location History & Mentions Aggregation"]
    L --> M["Export JSON / CSV / Styled XLSX + Write TTL Cache"]
```

---

## 2. How Extraction Works Without API Keys

### 2.1 Phase 1 — Instagram SSR Relay Payload Extraction (`relayParser.ts`)

When a browser or HTTP client requests `https://www.instagram.com/<username>/` with standard navigation headers (`sec-fetch-mode: navigate`, `sec-fetch-site: none`, `sec-fetch-user: ?1`), Instagram serves Server-Side Rendered (SSR) HTML containing embedded `<script type="application/json">` blocks powered by Facebook's **Relay** preloader (`RelayPrefetchedStreamCache`).

Instead of booting a heavy DOM parser (`jsdom` or `cheerio`) on a ~480 KB HTML document, `extractJsonScriptPayloads()` performs a single-pass regex scan for `<script type="application/json">` blocks containing `RelayPrefetchedStreamCache` and runs `JSON.parse` only on those blocks.

A stack-based iterative depth-first search (`findObjectsByKey`) locates two critical Relay nodes:
1. **`xig_user_by_username`**:
   - `pk` (numeric string user ID)
   - `username`, `full_name`, `biography`
   - `bio_links` (redirect URLs like `https://l.instagram.com/?u=...` are unwrapped to clean destination URLs via `unwrapInstagramRedirect()`)
   - `follower_count`, `following_count` (exact integers!)
   - `profile_pic_url`, `is_private`, `is_verified`
2. **`polaris_ordered_timeline_connection`**:
   - `edges`: Initial 12 posts (`pk`, `code`, `media_type`, `product_type`, `caption.text`, `accessibility_caption`, `display_uri`)
   - `page_info`: `{ end_cursor, has_next_page }`

**Posts Count Fallback**: Because `all_media_count` in the logged-out Relay root payload is often `null`, `parsePostsCountFromMeta()` parses the `<meta name="description">` / `og:description` tag (e.g., `"104M Followers, 96 Following, 5,062 Posts"`), supporting both exact comma-separated counts (`5,062` -> `5062`) and compact suffixes (`32K` -> `32000`).

**Date Fallback**: Timeline nodes in profile SSR omit `taken_at` until enriched; when unenriched, `parseAccessibilityDate()` extracts the date embedded in Instagram's `accessibility_caption` (e.g., `"Photo by NASA on December 07, 2026"`).

---

### 2.2 Phase 2 — Infinite Scroll & Load-More Pagination (`scrollPaginator.ts`)

Instagram's web UI displays an initial 12 posts, followed by a `"Show more posts from <username>"` button and `IntersectionObserver`-driven infinite scrolling.

```mermaid
sequenceDiagram
    participant C as Extractor
    participant B as Headless Chromium/Edge
    participant IG as Instagram (/api/graphql)

    C->>B: Launch with asset blocking (image/media/font/css aborted)
    C->>B: Attach response listener for *graphql*
    B->>IG: GET /<username>/
    IG-->>B: Initial 12 posts (SSR)
    loop While posts < maxPosts && hasNextPage
        C->>B: Click "Show more posts" (if present) + window.scrollTo(bottom)
        B->>IG: POST /api/graphql (PolarisLoggedOutDesktopWWWProfilePostsTabContentQuery_connection)
        IG-->>B: JSON edges + page_info
        B-->>C: Intercepted JSON -> normalizeTimelineNode() -> deduplicate by shortcode
    end
```

**Why Network Interception Beats DOM Scraping**:
- Instagram obfuscates CSS class names (`x1lliihq`, `x193iq5w`, etc.) on every build.
- Intercepting the GraphQL JSON response (`PolarisLoggedOutDesktopWWWProfilePostsTabContentQuery_connection`) yields stable schema objects directly without querying fragile DOM selectors.
- If Instagram presents its unauthenticated login barrier after loading a page (e.g., `"Sign up and never miss a post"` or `"require_login": true`), the paginator gracefully terminates with `stoppedReason: "login_wall_reached"` and preserves all collected posts instead of hanging or crashing.

**Zero-Download Browser Auto-Discovery (`utils/browser.ts`)**:
`findSystemBrowser()` locates existing **Google Chrome**, **Microsoft Edge**, or **Chromium** executables across Windows, macOS, and Linux before falling back to Playwright's downloaded Chromium.

---

### 2.3 Phase 3 — Bounded-Concurrency Post Detail Enrichment (`instagramExtractor.ts`)

Profile timeline feeds omit several high-value fields (`location`, exact `taken_at` Unix timestamp, `like_count`, `comment_count`, `usertags`, `coauthor_producers`). However, individual post SSR pages (`https://www.instagram.com/p/<shortcode>/`) expose `xig_polaris_media` containing all of those fields without authentication.

To fetch these efficiently without triggering HTTP 429 rate limits:
- `mapWithConcurrency(targets, concurrency, worker)` maintains a fixed pool of `N` in-flight workers (default `4`), preserving original feed order while avoiding unbounded `Promise.all` bursts.
- Each request runs inside `withRetry()` and uses Node's `fetch` with HTTP keep-alive connection pooling and `AbortController` timeouts.

---

### 2.4 Phase 4 — Location History & Account Mentions (`locationAnalyzer.ts`, `mentionsDiscovery.ts`)

#### Location History (Strict Provenance)
`buildLocationHistory()` aggregates **only verified Instagram geotags** (`post.location` containing `pk`, `name`, `latitude`, `longitude`) into two complementary views:
1. **`chronological`**: Every geotagged post sorted newest-first, linked to `postShortcode` and `postUrl`.
2. **`summary`**: Deduplicated locations ranked by `occurrences` with `latestTimestamp` and coordinates.

If a profile does not attach Instagram location tags to its posts (common for institutional accounts like `@nasa`), `locationHistory` stays cleanly empty (`[]`) with an explicit informational warning rather than guessing or fabricating locations.

#### Where Account Was Mentioned
`discoverAccountMentions()` combines two zero-API-key channels in parallel:
1. **On-Platform Collaborations & Tags** (from scraped posts):
   - `instagram_coauthor`: Accounts listed in `coauthor_producers`
   - `instagram_usertag`: Accounts tagged inside post media (`usertags.in`)
   - `instagram_caption_mention`: `@mentions` inside captions
2. **Public Web & Cross-Profile Search** (via DuckDuckGo HTML):
   - Queries `"@<username>" site:instagram.com` to discover other Instagram accounts, posts, and reels mentioning the target handle.
   - Queries `"instagram.com/<username>"` to discover external websites, news articles, official directories, and cross-platform embeds referencing the profile.
   - Unwraps DuckDuckGo redirect links (`?uddg=...`), filters out the profile's own root/tab URLs, and deduplicates cleanly.

---

## 3. Performance & Optimization Engineering

| Optimization | Mechanism | Impact |
|---|---|---|
| **Two-tier fast path** | Skip Playwright completely when `maxPosts <= 12` or `--no-browser` | Cuts latency from ~9s to ~1–2s |
| **Asset route blocking** | `page.route()` aborts `image`, `media`, `font`, `stylesheet` | Blocks ~45+ requests per run (~85% bandwidth saved) |
| **Zero-DOM JSON extraction** | Single-pass `<script type="application/json">` regex + iterative DFS | Avoids parsing ~500 KB HTML into DOM nodes |
| **Bounded worker pool** | `mapWithConcurrency()` caps concurrent post fetches (default 4) | 4x faster enrichment without 429 bursts |
| **Two-layer TTL cache** | O(1) in-memory `Map` backed by `.cache/*.json` | Repeat runs return in ~1ms |
| **Full-jitter backoff** | `delay * (0.5 + Math.random() * 0.5)` on retryable errors | Prevents thundering-herd retries |

---

## 4. Error Handling & Resilience Taxonomy (`errors.ts`)

Every failure maps to a typed subclass of `ExtractorError` with `code`, `statusCode`, `retryable`, and `username`:

| Error Class | Code | Trigger Condition | Retryable? |
|---|---|---|---|
| `ValidationError` | `VALIDATION_ERROR` | Empty input, malformed URL, invalid handle characters/length | No |
| `ProfileNotFoundError` | `PROFILE_NOT_FOUND` | HTTP 404, `"Page Not Found"`, or missing `xig_user_by_username` | No |
| `PrivateAccountError` | `PRIVATE_ACCOUNT` | `is_private === true` (unless `--allow-private` is passed) | No |
| `RateLimitError` | `RATE_LIMITED` | HTTP 429 or `"Please wait a few minutes"` cooldown message | **Yes** (with `Retry-After` / jittered backoff) |
| `AuthWallError` | `AUTH_WALL` | HTTP redirect to `/accounts/login` or `"Login • Instagram"` page | No |
| `NetworkError` | `NETWORK_ERROR` | DNS/TLS failure, `AbortController` timeout, HTTP 5xx | **Yes** |
| `BrowserUnavailableError` | `BROWSER_UNAVAILABLE` | No Chromium/Edge executable available (falls back gracefully to SSR) | No |

---

## 5. Output Formats (`exporters/exportResults.ts`)

- **JSON (`<username>_profile.json`)**: Complete schema-versioned (`1.0.0`) payload including `profile`, `posts`, `locationHistory`, `mentions`, `pagination`, `metrics`, and `warnings`.
- **CSV (4 normalized RFC-4180 files)**:
  - `<username>_profile.csv`
  - `<username>_posts.csv`
  - `<username>_locations.csv`
  - `<username>_mentions.csv`
- **XLSX (`<username>_profile.xlsx`)**: Multi-sheet Excel workbook (`Profile Summary`, `Posts`, `Location History`, `Mentions`) with frozen header rows, navy header styling, and auto-fitted column widths via `exceljs`.

---

## 6. Bulk Scanning & BFS Auto-Discovery (`Expansion` Branch)

For scanning larger lists of public accounts (`--file`) or automatically snowballing connected accounts (`--discover`) without API keys, `batchScanner.ts` adds:

1. **Shared Browser Reuse (`launchHeadlessBrowser`)**: Launches a single headless Chromium/Edge process once for the entire batch and spawns isolated `BrowserContext` sessions per profile, avoiding repeated ~2–3s browser cold-starts.
2. **Input File Ingestion (`utils/fileLoader.ts`)**: Reads `.txt` (newline-delimited, `#` comments ignored) and `.csv` (auto-detects `username`/`handle`/`account`/`url` columns), normalizing and deduplicating handles.
3. **BFS Graph Auto-Discovery (`extractRelatedAccounts`)**: Extracts co-authors, tagged users, caption `@mentions`, and discovered Instagram handles from each profile and enqueues unvisited accounts up to `--depth` and `--max-accounts`.
4. **Streaming Checkpoints, Memory Bounds & Rate-Limit Protection**:
   - Bounded `--profile-concurrency` worker pool with jittered inter-profile delays (`--delay-ms`).
   - Shared cooldown barrier triggered automatically whenever any worker hits `RateLimitError` (`HTTP 429`).
   - Completed profiles stream immediately line-by-line to both `results.ndjson` and `master_summary.csv` while updating `checkpoint.json` (resumed via `readline` line streaming so memory stays compact and heavy `posts[]` arrays are dropped from RAM).
5. **Event-Driven Pagination & Single-Pass Parsing**:
   - `parseProfileHtml()` locates `xig_user_by_username` and `polaris_ordered_timeline_connection` in a single DFS traversal (`findObjectsByKeys`).
   - `scrollPaginator.ts` filters out non-timeline background GraphQL queries before reading response bodies and uses an event-driven wake-up instead of fixed-interval polling.
6. **Consolidated Master Reports (`exportBatchMasterReport`) & Data Modeling**:
   - **Single CSV (`master_summary.csv`)**: Flat 20-column schema (1 row per account). Parallel workers serialize appends through a sequential `writeChain` promise queue so concurrent finishes never interleave or corrupt CSV/NDJSON rows.
   - **Single Excel Workbook (`master_report.xlsx`)**: Normalized multi-sheet relational layout (like SQL tables) instead of stuffing nested arrays into a single cell: `Profiles Summary` (1 row/account), `Discovered Locations` (linked via `Account` column), `Discovered Mentions` (linked via `Target Account` column), and `Scan Errors`.
   - **Single JSON (`results.ndjson`)**: Newline-Delimited JSON (1 complete JSON object per line) instead of a monolithic `[ ... ]` array, enabling `O(1)` append-only writes, crash-safe partial recovery, and line-by-line `readline` streaming on `--resume`, alongside `scan_report.json`.

---

## 7. Known Limits & Design Trade-offs

| Constraint | Root Cause | Mitigation / How to Override |
|---|---|---|
| **Likes/Comments/Locations stop after 12 posts by default** | Profile grid JSON omits engagement counts, geotags, and tags; each post requires an individual `/p/<shortcode>/` fetch, so `--max-enrich` defaults to `12` to keep runs ~8s and avoid `429` rate limits | Pass `--max-enrich 24` (or equal to `--max-posts`) to enrich all collected posts |
| **Unauthenticated scroll stops around ~24 posts** | Instagram's web server allows 12 SSR posts + 12 via *"Show more posts"* when logged out, then enforces a server-side login wall (`stoppedReason: "login_wall_reached"`) | Supply an optional browser session `Cookie` header via `--cookies` or `IG_COOKIES` (no API key required) |
| **Empty Location History on some accounts** | Only verified `location` objects attached to posts are recorded (no speculative location guessing) | Increase `--max-enrich` or inspect location-heavy accounts (e.g., `@visitlondon`, `@starbucks`) |
| **External `/tagged/` tab gated when logged out** | Instagram redirects `/{username}/tagged/` to `/accounts/login/` without a session | Combine co-authors, post `usertags`, caption `@mentions`, and DuckDuckGo web search, or provide `--cookies` |

---

## 8. Local Web UI & Download Server (`Expansion` Branch)

To make extraction accessible without terminal commands, `src/ui/server.ts` provides a zero-dependency `node:http` server bound to `127.0.0.1` (`--ui` / `npm run ui` / `start-ui.bat`):

- **`GET /`**: Serves the self-contained dashboard (`src/ui/dashboardHtml.ts`) with **Single Profile** and **Bulk & Auto-Discovery** views, interactive preview tables, and 1-click file download buttons.
- **`POST /api/extract` & `POST /api/batch`**: Validate JSON inputs (1 MB cap), invoke `extractMetaProfile()` (routing Instagram or Facebook) or `runBatchScan()`, write `.xlsx`/`.csv`/`.json`/`.ndjson` files, and register allowlisted file keys in a bounded LRU-style job map (max 40 recent jobs).
- **`GET /api/download/:jobId/:fileKey`**: Serves generated files with `Content-Disposition: attachment` strictly via the allowlisted job map (preventing path traversal).

---

## 9. Facebook Public Page Support (`Expansion` Branch)

`src/extractors/facebookExtractor.ts` + `src/extractors/metaExtractor.ts` extend the tool to public Facebook Pages (`--platform facebook` or automatic detection for `facebook.com/` URLs):

- **Headless Browser Extraction**: Because Facebook returns `HTTP 400` to plain unauthenticated `fetch` requests, `extractFacebookProfile()` reuses `launchHeadlessBrowser()` with asset blocking (`image`, `media`, `font`, `stylesheet` aborted).
- **Structured DOM & Meta Parsing (`parseFacebookPageSnapshot`)**: Extracts exact follower counts from `meta[property="og:description"]`, following count and verified badge from header DOM, Intro bio & external links, profile picture URL (`avatarSrc` / `og:image`), and visible `[role="article"]` posts with timestamps, reactions, and comments.
- **Platform Differences**: Public Facebook Pages do not display a total `Posts Count` (`postsCount: null`), and unauthenticated timeline scrolling halts behind a login prompt after the initial visible posts (`stoppedReason: "login_wall_reached"`).
