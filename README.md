# Meta Profile Data Extractor

Extract public Instagram profile information—including **Username/Handle, Bio, Followers, Following, Posts Count, Profile Picture URL, Location History, and Account Mentions**—and save it as ready-to-open **Excel (`.xlsx`), CSV, and JSON** files.

**No API keys, paid accounts, or Instagram logins are required.**

---

## Easiest Way: Visual Web Window & Launcher (`Expansion` Branch)

If you don't want to type terminal commands, use the built-in launcher & browser dashboard (supports **both Instagram and Facebook Public Pages**):

- **On Windows (Zero manual setup beyond Node.js)**: Make sure **Node.js 20+** ([nodejs.org](https://nodejs.org/)) and **Edge or Chrome** are installed, then simply double-click **`start-ui.bat`** in the project folder:
  - On a fresh download, `start-ui.bat` automatically installs packages and builds the app on first launch (if you later update code via `git pull`, run `npm.cmd run build` once).
  - Choose **`[1]`** to open the **Visual Web Window** in your browser (with a Platform dropdown to pick **Instagram** or **Facebook**, preview tables, and 1-click downloads).
  - Or choose **`[2]` (Instagram)** or **`[3]` (Facebook)** right in the launcher to enter a username/page URL directly!
- **On Mac / Linux** (`.bat` is Windows-only; run once to set up and launch):
  ```bash
  npm install && npm run build && npm run ui
  ```
- **Or from Windows Command Prompt** (`cmd`):
  ```bash
  npm.cmd run ui
  ```
- Pick **Instagram** or **Facebook**, enter the username or Page URL, click **Extract Profile** (or switch to **Bulk & Auto-Discovery**), preview everything on screen, and click **Download Excel (.xlsx)**, **CSV**, or **JSON**.

---

## Step-by-Step Guide (Command-Line Mode)

Follow these 5 simple steps on **Windows, Mac, or Linux** to run the tool from scratch.

### Step 1: Install the Two Free Prerequisites (One-Time Setup)
1. **Node.js (version 20 or newer)**:
   - Go to [https://nodejs.org/](https://nodejs.org/), download the **LTS** installer, and click **Next** until it finishes.
2. **A Web Browser**:
   - Have **Google Chrome** or **Microsoft Edge** installed (Windows 10/11 already includes Microsoft Edge).

> **How to check if Node.js is installed:** Open a terminal/Command Prompt and type `node --version`. If you see a number like `v20.x.x` or `v24.x.x`, you're ready!

### Step 2: Download & Open the Project Folder
1. Download this repository (click **Code -> Download ZIP** and extract it, or run `git clone https://github.com/PranavWorksInCode/MetaScrapper.git`).
2. Open a command window inside the extracted folder:
   - **On Windows (Recommended — avoids PowerShell permission errors):**
     1. Open the project folder in File Explorer.
     2. Click the address bar at the top (where the folder path is shown), type **`cmd`**, and press **Enter**.
   - **On Mac:** Right-click the project folder -> **Services -> New Terminal at Folder** (or open Terminal and `cd` into the folder).
   - **On Linux:** Right-click inside the folder -> **Open in Terminal**.

### Step 3: Install Packages & Build (One-Time Setup)
Run these two commands in the window you just opened:

**Windows (`cmd` or PowerShell):**
```powershell
npm.cmd install
npm.cmd run build
```

**Mac / Linux:**
```bash
npm install
npm run build
```
*(Wait ~10–20 seconds for it to finish. You only need to do this once.)*

### Step 4: Run the Extractor on Any Public Instagram Username
Type `node dist/cli.js` followed by any public Instagram username, `@handle`, or profile link:

```bash
# Basic run (extracts profile + up to 24 posts + locations + mentions)
node dist/cli.js nasa

# Enrich all 24 posts with Likes, Comments, and Locations
node dist/cli.js visitlondon --max-posts 24 --max-enrich 24

# You can also paste a full Instagram profile link or @handle
node dist/cli.js https://www.instagram.com/starbucks/

# Extract multiple accounts in one command
node dist/cli.js --usernames nasa,visitlondon,starbucks --max-posts 24 --max-enrich 24
```

You will see a live summary printed in the terminal in ~8–12 seconds.

### Step 5: Open Your Results in Excel
1. Open the newly created **`output`** folder inside the project directory, then open the folder named after the account (for example, `output/nasa/`).
2. Double-click **`<username>_profile.xlsx`** (for example, `nasa_profile.xlsx`) to open it in **Microsoft Excel**, **LibreOffice Calc**, or **Google Sheets**.

Inside that single Excel workbook, you get 4 clean tabs:
- **`Profile Summary`**: Handle, Full Name, Bio, Website Links, Followers, Following, Total Posts, Profile Picture URL, Verified/Private status.
- **`Posts`**: Each collected post's URL, date, type (`image`/`video`/`carousel`), Likes, Comments, Location, Tagged Users, Co-authors, Hashtags, and Caption.
- **`Location History`**: Chronological list of geotagged places visited (with latitude & longitude).
- **`Mentions`**: Collaborations, tagged accounts, caption `@mentions`, and public web pages mentioning the account.

You will also find the exact same data in **JSON** (`<username>_profile.json`) and **4 CSV files** (`_profile.csv`, `_posts.csv`, `_locations.csv`, `_mentions.csv`).

---

## Troubleshooting (Common Issues & Fixes)

- **Windows PowerShell says `"npm.ps1 cannot be loaded because running scripts is disabled"`**:
  - Use **Command Prompt (`cmd`)** instead of PowerShell, **or** use `npm.cmd` and `node dist/cli.js ...` instead of `npm`.
- **"Could not launch headless browser" error**:
  - Install Google Chrome or Microsoft Edge, **or** run `npx playwright-core install chromium`, **or** run in fast no-browser mode: `node dist/cli.js nasa --no-browser --max-posts 12`.
- **`[ERROR PROFILE_NOT_FOUND]`**:
  - Check the spelling of the username (handles cannot contain spaces or exceed 30 characters).
- **`[ERROR PRIVATE_ACCOUNT]`**:
  - Instagram hides posts and locations on private accounts. To still save the public header info (bio, follower count, profile photo), add `--allow-private`.

---

## Features & Engineering Highlights (Technical Reference)

- **Zero API Keys Required**: Extracts structured `RelayPrefetchedStreamCache` SSR payloads and intercepts live GraphQL pagination directly.
- **Hybrid Two-Tier Architecture for Speed**:
  - **Fast Path (HTTP SSR)**: Fetches profile metadata and the initial 12 posts in `< 1s` without launching a browser (`--no-browser` or `--max-posts <= 12`).
  - **Infinite Scroll / Load-More Engine**: Engages headless Playwright (auto-detecting Chrome or Edge) when deeper posts are requested, blocking images/videos/fonts/CSS (`~85%` bandwidth reduction) and capturing `PolarisLoggedOutDesktopWWWProfilePostsTabContentQuery_connection` GraphQL responses.
- **Optimized Concurrency & Resilience**:
  - Bounded worker-pool post enrichment (`--concurrency`)
  - Two-layer TTL cache (in-memory + `.cache/`)
  - Exponential backoff with full jitter for transient network / `429` rate limits
  - Typed error taxonomy (`ProfileNotFoundError`, `PrivateAccountError`, `RateLimitError`, `AuthWallError`, `ValidationError`)

---

## All CLI Options

### Batch & Auto-Discovery (`Expansion` Branch)

```bash
# Scan a list of accounts from a .txt or .csv file into ONE combined CSV & Excel file
node dist/cli.js --file accounts.txt --fast --profile-concurrency 3 --out-dir ./output/batch

# Start from one seed account and auto-discover connected public accounts
node dist/cli.js visitlondon --discover --depth 1 --max-accounts 10 --fast --out-dir ./output/london-graph

# Resume an interrupted batch scan without re-scraping completed accounts
node dist/cli.js --file accounts.txt --resume --out-dir ./output/batch
```

| Flag | Plain-English Meaning | Default |
|---|---|---|
| `-p, --platform <name>` | Choose `instagram` or `facebook` (auto-detected if you paste a URL) (`Expansion`) | `instagram` |
| `-u, --username <handle>` | Target username, `@handle`, Facebook Page slug, or URL | — |
| `--usernames <a,b,c>` | Comma-separated list of usernames to run back-to-back | — |
| `--file <path>` | Load usernames/URLs from a `.txt` or `.csv` file (`Expansion`) | — |
| `--discover` | Auto-discover related accounts from coauthors, tags & mentions (`Expansion`) | `false` |
| `--max-accounts <num>` | Maximum accounts in batch / discovery scan (`Expansion`) | `50` |
| `--depth <num>` | Max discovery hops from seed accounts (`Expansion`) | `1` |
| `--profile-concurrency <num>` | How many profiles to scan at once in batch mode (`Expansion`) | `2` |
| `--delay-ms <num>` | Cooldown delay between profile scans in ms (`Expansion`) | `600` |
| `--fast` | High-throughput preset (`--no-browser --no-enrich --no-mentions`) (`Expansion`) | `false` |
| `--resume` | Resume batch scan from `checkpoint.json` & `results.ndjson` (`Expansion`) | `false` |
| `--per-account` | Also write individual profile folders in batch mode (`Expansion`) | `false` |
| `-n, --max-posts <num>` | Maximum posts to collect via SSR + scroll | `24` |
| `--max-enrich <num>` | How many posts to open individually for Likes, Comments & Locations | `12` |
| `-c, --concurrency <num>` | How many post pages to fetch in parallel | `4` |
| `-f, --format <fmt>` | Output format: `json`, `csv`, `xlsx`, or `all` | `all` |
| `-o, --out-dir <dir>` | Custom folder to save results into | `./output/<username>` |
| `--no-browser` | Fast mode (skip opening browser; collects up to 12 posts in ~1s) | `false` |
| `--force-browser` | Always use browser scroll even when `max-posts <= 12` | `false` |
| `--no-enrich` | Skip fetching Likes/Comments/Locations per post (faster) | `false` |
| `--no-mentions` | Skip searching the public web for external mentions | `false` |
| `--allow-private` | Save public bio & counts on private accounts instead of stopping | `false` |
| `--browser-path <path>` | Custom path to Chrome/Edge/Chromium executable | Auto-detected |
| `--cookies <header>` | Optional browser `Cookie` header (or `IG_COOKIES` env var) for deeper scroll | — |
| `--cache-ttl <seconds>` | How long to reuse recent results (`0` disables caching) | `300` |

---

## Known Limits & Design Trade-offs

- **Default Enrichment Cap (`--max-enrich 12`)**: Instagram's profile grid omits `like_count`, `comment_count`, `location`, `usertags`, and `coauthor_producers`. Fetching each post's `/p/<shortcode>/` page retrieves those fields, so `--max-enrich` defaults to `12` to keep runs fast (~8s) and avoid `429` rate limits. Pass `--max-enrich 24` (or match `--max-posts`) to enrich every collected post:
  ```bash
  node dist/cli.js nasa --max-posts 24 --max-enrich 24
  ```
- **Unauthenticated Pagination Ceiling (~24 Posts)**: Without logging in, Instagram serves 12 posts in SSR HTML and loads 12 more via *"Show more posts"* (`24` total) before gating further scrolling behind a server-side login wall (`stoppedReason: "login_wall_reached"`). To paginate deeper (100+ posts) without API keys, pass a browser session cookie via `--cookies` or `IG_COOKIES`.
- **Geotag Availability**: `Location History` only records verified Instagram geotags attached to posts; accounts that rarely geotag posts will return fewer or zero entries alongside a clear warning.

---

## Testing & Verification

```bash
# Windows (cmd)
npm.cmd test

# Mac / Linux
npm test
```

Runs `tsc` compilation and the full unit test suite covering username validation, Relay JSON parsing, error classification (`ProfileNotFoundError`, `AuthWallError`, `RateLimitError`), bounded concurrency, retry backoff, location aggregation, caching, and CSV/JSON/XLSX exporters.

---

## Pre-Generated Sample Outputs

Ready-to-open sample outputs for 3 public profiles (each with 24 enriched posts) are included in `samples/`:
- `samples/nasa/` (`nasa_profile.json`, `nasa_profile.xlsx`, and 4 CSV files)
- `samples/visitlondon/` (`visitlondon_profile.json`, `visitlondon_profile.xlsx`, and 4 CSV files)
- `samples/starbucks/` (`starbucks_profile.json`, `starbucks_profile.xlsx`, and 4 CSV files)

---

## User Guide & Architecture Deep Dive

- **Normal & Bulk Step-by-Step Guide**: See [docs/USER_GUIDE.md](docs/USER_GUIDE.md) for complete walkthroughs of single-profile extraction, file-based bulk scans, auto-discovery, resuming, and the Web UI.
- **Technical Architecture**: For architecture diagrams, Relay JSON structure, Playwright GraphQL interception, performance optimizations, and error handling, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
