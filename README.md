# Meta Profile Data Extractor

Extracts public Instagram profile data—**Username/Handle, Bio, Followers, Following, Posts Count, Profile Picture URL, Location History, and Account Mentions**—and exports clean **Excel (`.xlsx`), CSV, and JSON** files.

**No API keys or Instagram logins required.**

---

## 1. What You Need (One-Time Prerequisites)

1. **Node.js `>= 20.0.0`** — Download and install the **LTS** version from [https://nodejs.org/](https://nodejs.org/).
2. **Google Chrome or Microsoft Edge** — Pre-installed on Windows 10/11 (Edge); on Mac/Linux, install Chrome or run `npx playwright-core install chromium`.

---

## 2. How to Setup & Run

Download or clone this repository, open a terminal inside the project folder, and run the commands for your OS:

### On Windows (Use Command Prompt `cmd`)
> Open the project folder in File Explorer, click the top address bar, type **`cmd`**, and press **Enter** (avoids Windows PowerShell script-blocking errors).

```cmd
npm.cmd install
npm.cmd run build
node dist/cli.js nasa
```

### On Mac / Linux (Terminal)
```bash
npm install
npm run build
node dist/cli.js nasa
```

*(First-time `install` + `build` takes ~15 seconds and only needs to be run once.)*

---

## 3. Useful Run Commands

```bash
# Enrich all 24 posts with Likes, Comments, and Locations
node dist/cli.js visitlondon --max-posts 24 --max-enrich 24

# Works with @handles or full Instagram URLs
node dist/cli.js https://www.instagram.com/starbucks/

# Fast mode without launching a browser (~1 second, up to 12 posts)
node dist/cli.js nasa --no-browser --max-posts 12

# Run multiple profiles in one command
node dist/cli.js --usernames nasa,visitlondon,starbucks --max-posts 24 --max-enrich 24
```

### Where Your Files Are Saved
Results are saved to **`output/<username>/`**:
- `<username>_profile.xlsx` — **Excel workbook** with 4 tabs (`Profile Summary`, `Posts`, `Location History`, `Mentions`)
- `<username>_profile.json` — Structured JSON output
- `<username>_profile.csv`, `_posts.csv`, `_locations.csv`, `_mentions.csv` — Normalized CSV files

---

## 4. Common Options

| Flag | What It Does | Default |
|---|---|---|
| `-n, --max-posts <num>` | Maximum posts to collect | `24` |
| `--max-enrich <num>` | Posts to inspect individually for Likes, Comments & Locations | `12` |
| `-f, --format <fmt>` | Output format: `json`, `csv`, `xlsx`, or `all` | `all` |
| `-o, --out-dir <dir>` | Custom output directory | `./output/<username>` |
| `--no-browser` | Skip browser pagination (fast SSR only, max 12 posts) | `false` |
| `--allow-private` | Save public bio & counts for private accounts instead of failing | `false` |
| `--cookies <header>` | Optional browser `Cookie` header (or `IG_COOKIES` env var) for >24 posts | — |
| `--cache-ttl <seconds>` | Cache duration in seconds (`0` disables cache) | `300` |

Run `node dist/cli.js --help` for the complete list of flags.

---

## 5. Known Limits & Troubleshooting

- **Likes/Locations stop after 12 posts**: `--max-enrich` defaults to `12` for speed and rate-limit safety. Pass `--max-enrich 24` to enrich all 24 posts.
- **Logged-out scroll stops around ~24 posts**: Instagram limits unauthenticated browsing after 24 posts (`stoppedReason: "login_wall_reached"`). Supply `--cookies` (or `IG_COOKIES`) for deeper timelines.
- **PowerShell error (`npm.ps1 cannot be loaded`)**: Use **`cmd`** instead of PowerShell, or run `npm.cmd` and `node dist/cli.js ...`.

---

## 6. Testing, Samples & Technical Docs

- **Run unit tests**: `npm.cmd test` (Windows) or `npm test` (Mac/Linux).
- **Pre-generated sample outputs**: Included in `samples/` for `nasa`, `visitlondon`, and `starbucks` (all 24 posts enriched in JSON, XLSX, and CSV).
- **How everything works under the hood**: See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
