# Meta Profile Data Extractor

A high-efficiency, zero-API-key TypeScript CLI and library for extracting public Instagram profile metadata, paginated posts (via infinite scroll & load-more GraphQL interception), geotagged location history, and cross-platform account mentions into clean **JSON**, **CSV**, and **XLSX** outputs.

---

## Features

- **Zero API Keys Required**: Extracts structured `RelayPrefetchedStreamCache` SSR payloads and intercepts live GraphQL pagination directly.
- **Complete Required Data Fields**:
  - **Username / Handle**, Full Name, User ID, Verification & Privacy status
  - **Bio / Description** & unwrapped external `bio_links`
  - **Followers Count**, **Following Count**, **Posts Count** (both exact integers & compact display formats)
  - **Profile Picture URL**
  - **Location History** (chronological timeline + grouped frequency summary from geotagged posts with lat/lng coordinates)
  - **Where Account was Mentioned** (co-authored collaborations, tagged accounts, caption `@mentions`, plus public web/Instagram search discovery)
- **Hybrid Two-Tier Architecture for Speed**:
  - **Fast Path (HTTP SSR)**: Fetches profile metadata and the initial 12 posts in `< 1s` without spinning up a browser.
  - **Infinite Scroll / Load-More Engine**: Engages headless Playwright (using your system Chrome or Edge—no redundant browser download) when deeper posts are requested, blocking images/videos/fonts/CSS (`~85%` bandwidth reduction) and capturing `PolarisLoggedOutDesktopWWWProfilePostsTabContentQuery_connection` GraphQL responses.
- **Optimized Concurrency & Resilience**:
  - Bounded worker-pool post enrichment (`--concurrency`)
  - Two-layer TTL cache (in-memory + `.cache/`)
  - Exponential backoff with full jitter for transient network / `429` rate limits
  - Typed error taxonomy (`ProfileNotFoundError`, `PrivateAccountError`, `RateLimitError`, `AuthWallError`, `ValidationError`)
- **Multi-Format Exports**: Clean schema-versioned **JSON**, 4 normalized RFC-4180 **CSV** files, and a styled multi-sheet **XLSX** workbook.

---

## Prerequisites

- **Node.js** `>= 20.0.0` (tested on `v24.16.0`)
- **Google Chrome** or **Microsoft Edge** installed locally (auto-detected across Windows, macOS, and Linux). If neither is installed, run `npx playwright-core install chromium`.

---

## Setup

```bash
npm install
npm run build
```

---

## Usage

### Extract a Single Public Profile

```bash
# Default: extracts up to 24 posts (SSR + Load-More scroll), enriches 12 posts, discovers mentions, exports JSON + CSV + XLSX
npm start -- nasa

# Or specify handle/URL and custom options
npm start -- https://www.instagram.com/visitlondon/ --max-posts 24 --format all --out-dir ./output/visitlondon
```

### Fast SSR-Only Mode (Sub-second, No Browser)

```bash
npm start -- starbucks --no-browser --max-posts 12
```

### Batch Extraction & Auto-Discovery (`Expansion` Branch)

```bash
# Scan accounts from a .txt or .csv file in fast SSR mode
npm start -- --file accounts.txt --fast --profile-concurrency 3 --out-dir ./output/batch

# Start from a seed account and auto-discover related public accounts (BFS)
npm start -- visitlondon --discover --depth 1 --max-accounts 10 --fast --out-dir ./output/london-graph

# Resume an interrupted batch scan from checkpoint.json / results.ndjson
npm start -- --file accounts.txt --resume --out-dir ./output/batch
```

### CLI Options

| Flag | Description | Default |
|---|---|---|
| `-u, --username <handle>` | Target Instagram username, `@handle`, or URL | — |
| `--usernames <a,b,c>` | Comma-separated list of usernames | — |
| `--file <path>` | Load usernames/URLs from `.txt` or `.csv` file | — |
| `--discover` | Auto-discover related handles from coauthors, tags & mentions | `false` |
| `--max-accounts <num>` | Maximum accounts in batch / discovery scan | `50` |
| `--depth <num>` | Max BFS discovery depth from seed accounts | `1` |
| `--profile-concurrency <num>` | Concurrent profile workers in batch mode | `2` |
| `--delay-ms <num>` | Jittered cooldown between profile scans (ms) | `600` |
| `--fast` | High-throughput preset (`--no-browser --no-enrich --no-mentions`) | `false` |
| `--resume` | Resume batch scan using `checkpoint.json` & `results.ndjson` | `false` |
| `--per-account` | Also write individual profile folders in batch mode | `false` |
| `-n, --max-posts <num>` | Maximum posts to collect via SSR + scroll | `24` |
| `--max-enrich <num>` | Max posts to enrich for geotags, likes, and tags | `12` |
| `-c, --concurrency <num>` | Bounded concurrency for post enrichment | `4` |
| `-f, --format <fmt>` | Output format: `json`, `csv`, `xlsx`, `all` | `all` |
| `-o, --out-dir <dir>` | Destination directory | `./output/<username>` |
| `--no-browser` | Skip Playwright infinite scroll (fast SSR only) | `false` |
| `--force-browser` | Force Playwright even when `max-posts <= 12` | `false` |
| `--no-enrich` | Skip individual post detail enrichment | `false` |
| `--no-mentions` | Skip public web search mention discovery | `false` |
| `--allow-private` | Return public header fields for private accounts | `false` |
| `--browser-path <path>` | Explicit Chrome/Edge/Chromium binary path | Auto-detected |
| `--cookies <header>` | Optional `Cookie` header (or `IG_COOKIES` env var) | — |
| `--cache-ttl <seconds>` | Cache TTL (`0` disables caching) | `300` |

---

## Known Limits & Design Trade-offs

- **Default Enrichment Cap (`--max-enrich 12`)**: Instagram's profile feed grid omits `like_count`, `comment_count`, `location`, `usertags`, and `coauthor_producers`. Fetching each post's `/p/<shortcode>/` page retrieves those fields, so `--max-enrich` defaults to `12` to keep runs fast (~8s) and avoid `429` rate limits. Pass `--max-enrich 24` (or match `--max-posts`) to enrich every collected post:
  ```bash
  npm start -- nasa --max-posts 24 --max-enrich 24
  ```
- **Unauthenticated Pagination Ceiling (~24 Posts)**: Without login cookies, Instagram serves 12 posts in SSR HTML and loads 12 more via *"Show more posts"* (`24` total) before gating further scrolling behind a server-side login wall (`stoppedReason: "login_wall_reached"`). To paginate deeper (100+ posts) without API keys, pass a browser session cookie via `--cookies` or `IG_COOKIES`.
- **Geotag Availability**: `Location History` reflects verified Instagram geotags attached to posts; accounts that rarely geotag posts (e.g., institutional accounts) will return fewer or zero entries alongside a clear warning.

---

## Testing & Verification

```bash
npm test
```

Runs `tsc` compilation and the full unit test suite covering username validation, Relay JSON parsing, error classification (`ProfileNotFoundError`, `AuthWallError`, `RateLimitError`), bounded concurrency, retry backoff, location aggregation, caching, and CSV/JSON/XLSX exporters.

---

## Sample Outputs

Pre-generated sample outputs for 3 public profiles are included in `samples/`:
- `samples/nasa/` (`nasa_profile.json`, `nasa_profile.xlsx`, and 4 CSV files)
- `samples/visitlondon/` (`visitlondon_profile.json`, `visitlondon_profile.xlsx`, and 4 CSV files)
- `samples/starbucks/` (`starbucks_profile.json`, `starbucks_profile.xlsx`, and 4 CSV files)

---

## Documentation

For a deep dive into the system internals, Relay JSON extraction, Playwright GraphQL interception, performance optimizations, and error-handling design, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
