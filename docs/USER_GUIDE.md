# User Guide — Normal & Bulk Extraction (`Expansion` Branch)

This step-by-step guide explains how to use the **Meta Profile Data Extractor** for both:
1. **Normal Process** — Extracting 1 (or a few) Instagram or Facebook public profiles in detail.
2. **Bulk & Auto-Discovery Process** — Scanning dozens or hundreds of accounts from a file or automatically discovering connected accounts into a single master Excel/CSV/JSON report.

**No API keys or logins are required.**

---

## Before You Start (One-Time Prerequisites)

- **Node.js 20+** ([https://nodejs.org/](https://nodejs.org/) -> LTS installer)
- **Microsoft Edge or Google Chrome** (Edge is already built into Windows 10/11)

### First-Time Setup
- **Windows (Easiest):** Double-click **`start-ui.bat`**. On a fresh download, it automatically installs packages and builds the app.
- **Mac / Linux (or Manual Windows `cmd`):**
  ```bash
  # Mac / Linux
  npm install && npm run build

  # Windows Command Prompt (cmd)
  npm.cmd install && npm.cmd run build
  ```

---

## Part 1: Normal Process (Single Profile Extraction)

Use this when you want full details for one profile: bio, website links, followers/following/posts count, profile photo, posts (with Likes, Comments, GPS Locations), and where the account was mentioned.

### Way A — Visual Web Window (Recommended for Everyone)
1. **Start the app**:
   - **Windows**: Double-click **`start-ui.bat`** and press **`1`** (or just press **Enter**).
   - **Mac / Linux**: Run `npm run ui` in Terminal.
   - Your default web browser opens automatically (`http://127.0.0.1:3456`, or the next free port if busy).
2. **Stay on the `Single Profile` tab**.
3. **Select Platform**:
   - Choose **Instagram** or **Facebook (Public Page)**.
4. **Enter the Account**:
   - Instagram examples: `nasa`, `@visitlondon`, or `https://www.instagram.com/starbucks/`
   - Facebook examples: `NASA`, `visitlondon`, or `https://www.facebook.com/NASA/`
5. **Choose Options**:
   - **Posts to Collect** (`24` default): How many posts to pull via initial load + scroll.
   - **Posts to Enrich** (`12` default; set to `24` if you want Likes, Comments, and Locations on all 24 Instagram posts).
   - **Fast Mode (No Browser)**: Skips opening a hidden browser and returns up to 12 Instagram posts in ~1 second.
   - **Discover Mentions**: Searches co-authors, tagged accounts, and public web mentions.
6. **Click `Extract Profile`**:
   - Preview the profile card, **Posts**, **Location History**, **Mentions**, and **Raw JSON** right in the browser.
   - Click **Download Excel (.xlsx)**, **Download JSON (.json)**, or any of the **CSV** buttons to save them immediately.

### Way B — Quick Launcher Menu (`start-ui.bat` on Windows)
Double-click **`start-ui.bat`**:
- Choose **`[2]` Quick Extract: Instagram Account** -> type `nasa` -> Enter.
- Choose **`[3]` Quick Extract: Facebook Public Page** -> type `visitlondon` -> Enter.
- Files are saved directly inside `output/<username>/`.

### Way C — Command Line (`cmd` / Terminal)
```bash
# Instagram — default (24 posts, 12 enriched)
node dist/cli.js nasa

# Instagram — enrich all 24 posts with Likes, Comments & Locations
node dist/cli.js visitlondon --max-posts 24 --max-enrich 24

# Instagram — fast 1-second mode (no browser, up to 12 posts)
node dist/cli.js starbucks --no-browser --max-posts 12

# Facebook Public Page (auto-detected for facebook.com URLs or via --platform facebook)
node dist/cli.js visitlondon --platform facebook --max-posts 6
node dist/cli.js https://www.facebook.com/NASA --max-posts 6
```

### Where Normal Output Files Are Saved
Look inside **`output/<username>/`**:
- `<username>_profile.xlsx` — Styled Excel workbook with 4 tabs (`Profile Summary`, `Posts`, `Location History`, `Mentions`)
- `<username>_profile.json` — Complete structured JSON
- `<username>_profile.csv`, `_posts.csv`, `_locations.csv`, `_mentions.csv` — 4 CSV spreadsheets

---

## Part 2: Bulk & Auto-Discovery Process (Many Accounts)

Use this when you want to scan **10, 100, or 1,000+ accounts** and combine everything into **one master CSV, one master Excel workbook, and one streaming JSON file** (instead of thousands of separate files).

### Method 1 — Scan a List of Accounts from a File (`--file`)

1. Create a plain text file (`accounts.txt`) or spreadsheet (`accounts.csv`):

   **Example `accounts.txt`** (handles, `@handles`, full URLs, and `#` comments all work):
   ```text
   # Space & Science accounts
   nasa
   @nasajpl
   https://www.instagram.com/nasagoddard/
   visitlondon
   starbucks
   ```

   **Example `accounts.csv`** (automatically detects `username`, `handle`, `account`, or `url` column):
   ```csv
   id,username,category
   1,nasa,Space
   2,visitlondon,Travel
   3,starbucks,Brand
   ```

2. Run the bulk scanner:
   ```bash
   # Fast mode (~0.5–1s per account, ideal for large lists)
   node dist/cli.js --file accounts.txt --fast --profile-concurrency 3 --out-dir output/my-batch

   # Full mode (includes mentions & post enrichment, slower but richer)
   node dist/cli.js --file accounts.txt --no-browser --max-posts 12 --max-enrich 4 --profile-concurrency 2 --delay-ms 600 --out-dir output/my-batch

   # Bulk scan for Facebook Public Pages
   node dist/cli.js --file fb_pages.txt --platform facebook --fast --profile-concurrency 2 --out-dir output/fb-batch
   ```

### Method 2 — Auto-Discovery from Seed Accounts (`--discover`)

Start with 1 (or more) seed accounts and let the crawler automatically discover connected public accounts from **co-authors, tagged users, caption `@mentions`, and Instagram mentions**:

```bash
# Discover up to 15 related accounts starting from @nasa (1 hop deep, fast mode)
node dist/cli.js nasa --discover --depth 1 --max-accounts 15 --fast --out-dir output/nasa-graph

# Enriched auto-discovery (collects Locations & Mentions for each discovered account)
node dist/cli.js visitlondon --discover --depth 1 --max-accounts 8 --no-browser --max-posts 12 --max-enrich 4 --out-dir output/london-graph
```

- `--depth 1`: Scans the seed + accounts directly connected to the seed.
- `--depth 2`: Also scans accounts connected to those discovered accounts (grows quickly—use `--max-accounts` as a safety cap).

### Method 3 — Bulk & Auto-Discovery in the Visual Web Window
1. Open the Web UI (`start-ui.bat` -> **`[1]`**, or `npm.cmd run ui`).
2. Click the **`Bulk & Auto-Discovery`** tab at the top.
3. Select **Instagram** or **Facebook (Public Pages)**.
4. Paste your seed handle(s) or list of accounts (one per line).
5. Adjust **Max Total Accounts**, **Auto-Discovery Depth**, **Concurrent Workers**, and **Fast Mode**.
6. Click **`Run Batch Scan`**, preview all scanned accounts in the table, and click **Download Master Excel (.xlsx)** or **Download Master CSV (.csv)**.

### Method 4 — Choosing Fast Mode vs. Full Mode

| Setting | Speed per Account | What You Get | Best For |
|---|---|---|---|
| `--fast` | **~0.5–1.5s** (1 HTTP request) | Profile bio, links, followers, following, posts count, avatar, initial 12 posts | Scanning 100–1,000+ accounts quickly without triggering rate limits |
| `--no-browser --max-enrich 4` | **~2–3s** | Everything above + Likes, Comments, Locations (top 4 posts) + Web Mentions | Medium batches (10–50 accounts) needing Locations & Mentions |
| Default (Browser + Enrich) | **~8–12s** | Everything above + 24+ scrolled posts + 12+ enriched posts | 1–10 deep profile investigations |

### Method 5 — Resuming Interrupted Bulk Scans (`--resume`)

If a large scan stops early (internet drop, `Ctrl+C`, or rate-limit cooldown), **you do not lose your progress**. Completed profiles are saved after every single account in `checkpoint.json` and `results.ndjson`.

Simply re-run the **exact same command** with `--resume` added:
```bash
node dist/cli.js --file accounts.txt --fast --resume --out-dir output/my-batch
```
It automatically skips every completed account and picks up right where it stopped.

### Understanding Bulk Output Files

Inside your batch output folder (e.g., `output/my-batch/`), you get **one consolidated set of files** regardless of how many accounts you scanned:

| File | Contents |
|---|---|
| **`master_summary.csv`** | **1 single CSV** with one row per scanned account (streamed live as each account finishes) |
| **`master_report.xlsx`** | **1 Excel workbook** with 4 tabs: `Profiles Summary`, `Discovered Locations`, `Discovered Mentions`, `Scan Errors` |
| **`results.ndjson`** | Streaming JSON-lines file (1 full JSON record per line, including all collected posts) |
| **`checkpoint.json`** | Progress state used by `--resume` |
| **`scan_report.json`** | Summary counts (`attempted`, `succeeded`, `failed`, `discovered`, `durationMs`, error list) |

*(Need individual folders per account too? Add `--per-account` to also write `profiles/<username>/` JSON files.)*

---

## Troubleshooting & Best Practices

1. **Avoid HTTP `429` Rate Limits on Large Batches**:
   - Keep `--profile-concurrency` at `2` or `3` and `--delay-ms` at `600`–`1500` when scanning 50+ accounts.
   - Use `--fast` for large lists so each profile only makes 1 HTTP request.
2. **PowerShell `npm.ps1 cannot be loaded` on Windows**:
   - Use **Command Prompt (`cmd`)**, `npm.cmd`, or **`start-ui.bat`** instead of bare `npm` in PowerShell.
3. **Getting more than ~24 Instagram posts (or deeper Facebook feeds)**:
   - Unauthenticated web browsing stops around ~24 Instagram posts (`login_wall_reached`). Pass your browser session cookie with `--cookies "sessionid=...; csrftoken=..."` (or set `IG_COOKIES`), with **zero API keys required**.
4. **Facebook Differences**:
   - Facebook public Pages work cleanly via headless browser (`--platform facebook`), but Facebook does not display a total `Posts Count` (`N/A`) and personal profiles are usually login-gated.
