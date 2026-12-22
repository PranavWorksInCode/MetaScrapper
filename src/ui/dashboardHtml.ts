export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Meta Profile Data Extractor</title>
  <style>
    :root {
      --bg: #0b1120;
      --panel: #111827;
      --panel-alt: #1e293b;
      --border: #334155;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: #3b82f6;
      --accent-hover: #2563eb;
      --success: #10b981;
      --warning: #f59e0b;
      --danger: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container {
      max-width: 1180px;
      margin: 0 auto;
      padding: 28px 20px 64px;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      flex-wrap: wrap;
      gap: 16px;
      margin-bottom: 24px;
    }
    h1 {
      margin: 0;
      font-size: 1.65rem;
      letter-spacing: -0.02em;
    }
    .subtitle {
      color: var(--muted);
      font-size: 0.92rem;
      margin-top: 4px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 600;
      background: rgba(16, 185, 129, 0.14);
      color: #34d399;
      border: 1px solid rgba(16, 185, 129, 0.35);
    }
    .mode-tabs {
      display: inline-flex;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 4px;
      margin-bottom: 20px;
    }
    .mode-tab {
      background: transparent;
      border: none;
      color: var(--muted);
      padding: 9px 18px;
      border-radius: 7px;
      font-weight: 600;
      cursor: pointer;
      font-size: 0.9rem;
    }
    .mode-tab.active {
      background: var(--accent);
      color: #fff;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px;
      margin-bottom: 20px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 14px;
    }
    label {
      display: block;
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--muted);
      margin-bottom: 6px;
    }
    select {
      width: 100%;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font-size: 0.94rem;
      font-family: inherit;
    }
    input[type="text"], input[type="number"], textarea {
      width: 100%;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font-size: 0.94rem;
      font-family: inherit;
    }
    textarea { min-height: 92px; resize: vertical; }
    input:focus, textarea:focus {
      outline: none;
      border-color: var(--accent);
    }
    .checks {
      display: flex;
      flex-wrap: wrap;
      gap: 18px;
      margin-top: 14px;
      align-items: center;
    }
    .check-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 0.88rem;
      color: var(--text);
      cursor: pointer;
      margin: 0;
    }
    .actions {
      display: flex;
      align-items: center;
      gap: 14px;
      margin-top: 18px;
      flex-wrap: wrap;
    }
    .btn {
      background: var(--accent);
      color: #fff;
      border: none;
      border-radius: 8px;
      padding: 11px 20px;
      font-weight: 600;
      font-size: 0.94rem;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .btn:hover { background: var(--accent-hover); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-secondary {
      background: var(--panel-alt);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 8px 14px;
      font-size: 0.85rem;
    }
    .btn-secondary:hover { background: #293548; }
    .btn-green {
      background: #059669;
    }
    .btn-green:hover { background: #047857; }
    .status-line {
      font-size: 0.9rem;
      color: var(--muted);
    }
    .alert {
      padding: 12px 16px;
      border-radius: 8px;
      margin-bottom: 18px;
      font-size: 0.9rem;
    }
    .alert-error {
      background: rgba(239, 68, 68, 0.14);
      border: 1px solid rgba(239, 68, 68, 0.4);
      color: #fca5a5;
    }
    .alert-warn {
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.35);
      color: #fcd34d;
    }
    .profile-header {
      display: flex;
      gap: 18px;
      align-items: flex-start;
      flex-wrap: wrap;
    }
    .avatar {
      width: 78px;
      height: 78px;
      border-radius: 50%;
      object-fit: cover;
      border: 2px solid var(--border);
      background: var(--panel-alt);
    }
    .profile-meta { flex: 1; min-width: 240px; }
    .profile-name {
      font-size: 1.25rem;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pill {
      font-size: 0.72rem;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(59, 130, 246, 0.2);
      color: #93c5fd;
      border: 1px solid rgba(59, 130, 246, 0.35);
    }
    .bio {
      margin: 8px 0;
      white-space: pre-wrap;
      font-size: 0.92rem;
      color: #e2e8f0;
    }
    .links-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 6px;
    }
    .link-chip {
      color: #60a5fa;
      font-size: 0.82rem;
      text-decoration: none;
      background: var(--panel-alt);
      padding: 3px 9px;
      border-radius: 6px;
      border: 1px solid var(--border);
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
      gap: 12px;
      margin-top: 16px;
    }
    .stat-box {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
    }
    .stat-val { font-size: 1.2rem; font-weight: 700; }
    .stat-lbl { font-size: 0.78rem; color: var(--muted); }
    .download-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
    }
    .sub-tabs {
      display: flex;
      gap: 8px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 14px;
      flex-wrap: wrap;
    }
    .sub-tab {
      background: transparent;
      border: none;
      border-bottom: 2px solid transparent;
      color: var(--muted);
      padding: 8px 14px;
      cursor: pointer;
      font-weight: 600;
      font-size: 0.88rem;
    }
    .sub-tab.active {
      color: #fff;
      border-bottom-color: var(--accent);
    }
    .table-wrap { overflow-x: auto; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.86rem;
    }
    th, td {
      text-align: left;
      padding: 10px 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    th {
      color: var(--muted);
      font-weight: 600;
      white-space: nowrap;
    }
    td a { color: #60a5fa; text-decoration: none; }
    td a:hover { text-decoration: underline; }
    pre {
      background: var(--bg);
      padding: 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      overflow: auto;
      max-height: 440px;
      font-size: 0.8rem;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Meta Profile Data Extractor</h1>
        <div class="subtitle">Extract public Instagram &amp; Facebook Page profiles, posts, locations, and mentions into Excel, CSV &amp; JSON</div>
      </div>
      <span class="badge">Zero API Keys Required</span>
    </header>

    <div class="mode-tabs">
      <button class="mode-tab active" id="tabSingleBtn" type="button">Single Profile</button>
      <button class="mode-tab" id="tabBatchBtn" type="button">Bulk &amp; Auto-Discovery</button>
    </div>

    <div id="errorBanner" class="alert alert-error hidden"></div>

    <!-- SINGLE PROFILE PANEL -->
    <section id="singlePanel">
      <div class="card">
        <div class="grid">
          <div>
            <label for="platformSelect">Platform</label>
            <select id="platformSelect">
              <option value="instagram" selected>Instagram</option>
              <option value="facebook">Facebook (Public Page)</option>
            </select>
          </div>
          <div style="grid-column: span 2;">
            <label id="usernameLabel" for="usernameInput">Instagram Username, @handle, or Profile URL</label>
            <input id="usernameInput" type="text" placeholder="e.g. nasa, @visitlondon, or https://www.instagram.com/starbucks/" value="nasa" />
          </div>
          <div>
            <label for="maxPostsInput">Posts to Collect</label>
            <input id="maxPostsInput" type="number" min="1" max="200" value="24" />
          </div>
          <div>
            <label for="maxEnrichInput">Posts to Enrich (Likes/Loc)</label>
            <input id="maxEnrichInput" type="number" min="0" max="200" value="12" />
          </div>
        </div>
        <div id="platformHint" class="subtitle" style="margin-top:8px;"></div>

        <div class="checks">
          <label class="check-label"><input id="noBrowserCheck" type="checkbox" /> Fast Mode (No Browser, max 12 posts)</label>
          <label class="check-label"><input id="mentionsCheck" type="checkbox" checked /> Discover Mentions</label>
          <label class="check-label"><input id="allowPrivateCheck" type="checkbox" /> Allow Private Header Info</label>
        </div>

        <details style="margin-top:12px;">
          <summary style="cursor:pointer;color:var(--muted);font-size:0.84rem;">Optional: Session Cookies (only needed to scroll past ~24 posts)</summary>
          <div style="margin-top:8px;">
            <input id="cookiesInput" type="text" placeholder="Optional Cookie header (e.g. sessionid=...; csrftoken=...)" />
          </div>
        </details>

        <div class="actions">
          <button id="runSingleBtn" class="btn" type="button">Extract Profile</button>
          <span id="singleStatus" class="status-line"></span>
        </div>
      </div>

      <div id="singleResults" class="hidden">
        <div id="singleWarnings"></div>

        <div class="card">
          <div class="profile-header">
            <img id="resAvatar" class="avatar" referrerpolicy="no-referrer" alt="Profile avatar" />
            <div class="profile-meta">
              <div class="profile-name">
                <span id="resFullName"></span>
                <span id="resHandle" style="color:var(--muted);font-weight:500;font-size:1rem;"></span>
                <span id="resVerified" class="pill hidden">Verified</span>
                <span id="resPrivate" class="pill hidden" style="background:rgba(245,158,11,0.2);color:#fcd34d;">Private</span>
              </div>
              <div id="resBio" class="bio"></div>
              <div id="resBioLinks" class="links-row"></div>
            </div>
          </div>

          <div class="stats-grid">
            <div class="stat-box"><div class="stat-val" id="statFollowers">-</div><div class="stat-lbl">Followers</div></div>
            <div class="stat-box"><div class="stat-val" id="statFollowing">-</div><div class="stat-lbl">Following</div></div>
            <div class="stat-box"><div class="stat-val" id="statPostsTotal">-</div><div class="stat-lbl">Total Posts</div></div>
            <div class="stat-box"><div class="stat-val" id="statCollected">-</div><div class="stat-lbl">Posts Collected</div></div>
            <div class="stat-box"><div class="stat-val" id="statLocations">-</div><div class="stat-lbl">Geotags Found</div></div>
            <div class="stat-box"><div class="stat-val" id="statMentions">-</div><div class="stat-lbl">Mentions Found</div></div>
          </div>

          <div class="download-bar" id="singleDownloads"></div>
        </div>

        <div class="card">
          <div class="sub-tabs">
            <button class="sub-tab active" data-sub="posts">Posts</button>
            <button class="sub-tab" data-sub="locations">Location History</button>
            <button class="sub-tab" data-sub="mentions">Mentions</button>
            <button class="sub-tab" data-sub="json">Raw JSON</button>
          </div>
          <div id="subPosts" class="table-wrap"></div>
          <div id="subLocations" class="table-wrap hidden"></div>
          <div id="subMentions" class="table-wrap hidden"></div>
          <div id="subJson" class="hidden"><pre id="rawJsonPre"></pre></div>
        </div>
      </div>
    </section>

    <!-- BATCH & DISCOVERY PANEL -->
    <section id="batchPanel" class="hidden">
      <div class="card">
        <div style="max-width:260px;margin-bottom:14px;">
          <label for="batchPlatformSelect">Platform</label>
          <select id="batchPlatformSelect">
            <option value="instagram" selected>Instagram</option>
            <option value="facebook">Facebook (Public Pages)</option>
          </select>
        </div>
        <label id="batchLabel" for="batchInput">Enter Seed Usernames or Paste Multiple Accounts (one per line)</label>
        <textarea id="batchInput" placeholder="nasa&#10;visitlondon&#10;starbucks">visitlondon</textarea>

        <div class="grid" style="margin-top:14px;">
          <div>
            <label for="batchMaxAccounts">Max Total Accounts</label>
            <input id="batchMaxAccounts" type="number" min="1" max="500" value="8" />
          </div>
          <div>
            <label for="batchDepth">Auto-Discovery Depth</label>
            <input id="batchDepth" type="number" min="0" max="3" value="1" />
          </div>
          <div>
            <label for="batchConcurrency">Concurrent Workers</label>
            <input id="batchConcurrency" type="number" min="1" max="5" value="2" />
          </div>
        </div>

        <div class="checks">
          <label class="check-label"><input id="batchDiscoverCheck" type="checkbox" checked /> Auto-Discover Related Accounts</label>
          <label class="check-label"><input id="batchFastCheck" type="checkbox" checked /> Fast Mode (High Throughput)</label>
        </div>

        <div class="actions">
          <button id="runBatchBtn" class="btn" type="button">Run Batch Scan</button>
          <span id="batchStatus" class="status-line"></span>
        </div>
      </div>

      <div id="batchResults" class="hidden">
        <div class="card">
          <div class="stats-grid" id="batchStats"></div>
          <div class="download-bar" id="batchDownloads"></div>
        </div>
        <div class="card table-wrap" id="batchTable"></div>
      </div>
    </section>
  </div>

  <script>
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

    function showError(msg) {
      const el = $('errorBanner');
      if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
      el.textContent = msg;
      el.classList.remove('hidden');
    }

    $('tabSingleBtn').onclick = () => {
      $('tabSingleBtn').classList.add('active');
      $('tabBatchBtn').classList.remove('active');
      $('singlePanel').classList.remove('hidden');
      $('batchPanel').classList.add('hidden');
      showError('');
    };
    $('tabBatchBtn').onclick = () => {
      $('tabBatchBtn').classList.add('active');
      $('tabSingleBtn').classList.remove('active');
      $('batchPanel').classList.remove('hidden');
      $('singlePanel').classList.add('hidden');
      showError('');
    };

    document.querySelectorAll('.sub-tab').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.sub-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const target = btn.dataset.sub;
        $('subPosts').classList.toggle('hidden', target !== 'posts');
        $('subLocations').classList.toggle('hidden', target !== 'locations');
        $('subMentions').classList.toggle('hidden', target !== 'mentions');
        $('subJson').classList.toggle('hidden', target !== 'json');
      };
    });

    $('platformSelect').onchange = () => {
      const isFb = $('platformSelect').value === 'facebook';
      $('usernameLabel').textContent = isFb
        ? 'Facebook Page Handle, ID, or URL'
        : 'Instagram Username, @handle, or Profile URL';
      $('usernameInput').placeholder = isFb
        ? 'e.g. NASA, visitlondon, or https://www.facebook.com/NASA/'
        : 'e.g. nasa, @visitlondon, or https://www.instagram.com/starbucks/';
      $('platformHint').textContent = isFb
        ? 'Facebook mode extracts public Pages via headless browser (Total Posts Count is not exposed by Facebook).'
        : '';
      $('noBrowserCheck').disabled = isFb;
      $('maxEnrichInput').disabled = isFb;
    };

    $('batchPlatformSelect').onchange = () => {
      const isFb = $('batchPlatformSelect').value === 'facebook';
      $('batchLabel').textContent = isFb
        ? 'Enter Facebook Page Handles or URLs (one per line)'
        : 'Enter Seed Usernames or Paste Multiple Accounts (one per line)';
      $('batchInput').placeholder = isFb
        ? 'NASA\\nvisitlondon\\nhttps://www.facebook.com/Starbucks/'
        : 'nasa\\nvisitlondon\\nstarbucks';
    };

    $('runSingleBtn').onclick = async () => {
      showError('');
      const btn = $('runSingleBtn');
      const status = $('singleStatus');
      btn.disabled = true;
      const t0 = Date.now();
      const timer = setInterval(() => {
        status.textContent = 'Extracting... ' + ((Date.now() - t0) / 1000).toFixed(1) + 's';
      }, 200);

      try {
        const res = await fetch('/api/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: $('platformSelect').value,
            username: $('usernameInput').value,
            maxPosts: Number($('maxPostsInput').value) || 24,
            maxEnrichPosts: Number($('maxEnrichInput').value) || 0,
            noBrowser: $('noBrowserCheck').checked,
            discoverMentions: $('mentionsCheck').checked,
            allowPrivate: $('allowPrivateCheck').checked,
            cookies: $('cookiesInput').value.trim() || undefined
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error((data.code ? '[' + data.code + '] ' : '') + (data.message || 'Extraction failed'));
        renderSingle(data.result, data.downloads);
        status.textContent = 'Done in ' + (data.result.metrics.totalDurationMs / 1000).toFixed(2) + 's';
      } catch (err) {
        showError(err.message);
        status.textContent = 'Failed';
      } finally {
        clearInterval(timer);
        btn.disabled = false;
      }
    };

    function renderSingle(r, downloads) {
      $('singleResults').classList.remove('hidden');
      const p = r.profile;

      $('resAvatar').src = p.profilePicUrl || '';
      $('resFullName').textContent = p.fullName || p.username;
      $('resHandle').textContent = '@' + p.username;
      $('resVerified').classList.toggle('hidden', !p.isVerified);
      $('resPrivate').classList.toggle('hidden', !p.isPrivate);
      $('resBio').textContent = p.biography || '(no biography)';

      $('resBioLinks').innerHTML = (p.bioLinks || []).map((l) =>
        '<a class="link-chip" target="_blank" rel="noopener" href="' + esc(l.url) + '">' + esc(l.title || l.url) + '</a>'
      ).join('');

      $('statFollowers').textContent = p.followersDisplay || (p.followersCount ?? '-');
      $('statFollowing').textContent = p.followingDisplay || (p.followingCount ?? '-');
      $('statPostsTotal').textContent = p.postsDisplay || (p.postsCount ?? '-');
      $('statCollected').textContent = String(r.posts.length);
      $('statLocations').textContent = String(r.locationHistory.chronological.length);
      $('statMentions').textContent = String(r.mentions.length);

      $('singleWarnings').innerHTML = (r.warnings || []).map((w) =>
        '<div class="alert alert-warn">' + esc(w) + '</div>'
      ).join('');

      const dlButtons = [
        ['xlsx', 'Download Excel (.xlsx)', 'btn btn-green'],
        ['json', 'Download JSON (.json)', 'btn btn-secondary'],
        ['profileCsv', 'Profile CSV', 'btn btn-secondary'],
        ['postsCsv', 'Posts CSV', 'btn btn-secondary'],
        ['locationsCsv', 'Locations CSV', 'btn btn-secondary'],
        ['mentionsCsv', 'Mentions CSV', 'btn btn-secondary']
      ];
      $('singleDownloads').innerHTML = dlButtons
        .filter(([k]) => downloads[k])
        .map(([k, label, cls]) => '<a class="' + cls + '" href="' + esc(downloads[k]) + '">' + esc(label) + '</a>')
        .join('');

      $('subPosts').innerHTML = r.posts.length === 0
        ? '<p style="color:var(--muted)">No posts collected.</p>'
        : '<table><thead><tr><th>Post</th><th>Type</th><th>Date</th><th>Likes</th><th>Comments</th><th>Location</th><th>Caption</th></tr></thead><tbody>' +
          r.posts.map((post) =>
            '<tr>' +
              '<td><a target="_blank" rel="noopener" href="' + esc(post.url) + '">' + esc(post.shortcode) + '</a></td>' +
              '<td>' + esc(post.mediaType) + '</td>' +
              '<td>' + esc((post.timestamp || '').slice(0, 10)) + '</td>' +
              '<td>' + esc(post.likeCount ?? '-') + '</td>' +
              '<td>' + esc(post.commentCount ?? '-') + '</td>' +
              '<td>' + esc(post.location?.name || '-') + '</td>' +
              '<td>' + esc((post.caption || '').slice(0, 110)) + '</td>' +
            '</tr>'
          ).join('') + '</tbody></table>';

      $('subLocations').innerHTML = r.locationHistory.summary.length === 0
        ? '<p style="color:var(--muted)">No geotagged locations found in inspected posts.</p>'
        : '<table><thead><tr><th>Location</th><th>Visits</th><th>Coordinates</th><th>Latest Date</th><th>Sample Post</th></tr></thead><tbody>' +
          r.locationHistory.summary.map((loc) =>
            '<tr>' +
              '<td>' + esc(loc.name) + '</td>' +
              '<td>' + esc(loc.occurrences) + '</td>' +
              '<td>' + esc(loc.latitude != null ? loc.latitude.toFixed(4) + ', ' + loc.longitude.toFixed(4) : '-') + '</td>' +
              '<td>' + esc((loc.latestTimestamp || '').slice(0, 10)) + '</td>' +
              '<td><a target="_blank" rel="noopener" href="' + esc(loc.samplePostUrl) + '">View Post</a></td>' +
            '</tr>'
          ).join('') + '</tbody></table>';

      $('subMentions').innerHTML = r.mentions.length === 0
        ? '<p style="color:var(--muted)">No mentions found.</p>'
        : '<table><thead><tr><th>Source</th><th>Title / Context</th><th>Domain</th><th>Link</th></tr></thead><tbody>' +
          r.mentions.map((m) =>
            '<tr>' +
              '<td><span class="pill">' + esc(m.source) + '</span></td>' +
              '<td>' + esc(m.title) + '</td>' +
              '<td>' + esc(m.domain) + '</td>' +
              '<td><a target="_blank" rel="noopener" href="' + esc(m.url) + '">Open</a></td>' +
            '</tr>'
          ).join('') + '</tbody></table>';

      $('rawJsonPre').textContent = JSON.stringify(r, null, 2);
    }

    $('runBatchBtn').onclick = async () => {
      showError('');
      const btn = $('runBatchBtn');
      const status = $('batchStatus');
      btn.disabled = true;
      const t0 = Date.now();
      const timer = setInterval(() => {
        status.textContent = 'Scanning... ' + ((Date.now() - t0) / 1000).toFixed(1) + 's';
      }, 200);

      try {
        const res = await fetch('/api/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: $('batchPlatformSelect').value,
            rawListText: $('batchInput').value,
            maxAccounts: Number($('batchMaxAccounts').value) || 8,
            discoveryDepth: Number($('batchDepth').value) || 1,
            profileConcurrency: Number($('batchConcurrency').value) || 2,
            discoverRelated: $('batchDiscoverCheck').checked,
            fastMode: $('batchFastCheck').checked
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error((data.code ? '[' + data.code + '] ' : '') + (data.message || 'Batch scan failed'));
        renderBatch(data.report, data.summaries, data.downloads);
        status.textContent = 'Completed in ' + (data.report.durationMs / 1000).toFixed(2) + 's';
      } catch (err) {
        showError(err.message);
        status.textContent = 'Failed';
      } finally {
        clearInterval(timer);
        btn.disabled = false;
      }
    };

    function renderBatch(report, summaries, downloads) {
      $('batchResults').classList.remove('hidden');
      $('batchStats').innerHTML = [
        ['Attempted', report.totalAttempted],
        ['Succeeded', report.succeededCount],
        ['Failed', report.failedCount],
        ['Discovered', report.discoveredCount],
        ['Duration', (report.durationMs / 1000).toFixed(2) + 's']
      ].map(([lbl, val]) =>
        '<div class="stat-box"><div class="stat-val">' + esc(val) + '</div><div class="stat-lbl">' + esc(lbl) + '</div></div>'
      ).join('');

      const dlButtons = [
        ['masterXlsx', 'Download Master Excel (.xlsx)', 'btn btn-green'],
        ['masterCsv', 'Download Master CSV (.csv)', 'btn btn-secondary'],
        ['ndjson', 'Download NDJSON', 'btn btn-secondary'],
        ['reportJson', 'Scan Report JSON', 'btn btn-secondary']
      ];
      $('batchDownloads').innerHTML = dlButtons
        .filter(([k]) => downloads[k])
        .map(([k, label, cls]) => '<a class="' + cls + '" href="' + esc(downloads[k]) + '">' + esc(label) + '</a>')
        .join('');

      $('batchTable').innerHTML = !summaries || summaries.length === 0
        ? '<p style="color:var(--muted)">No accounts extracted.</p>'
        : '<table><thead><tr><th>Account</th><th>Name</th><th>Followers</th><th>Following</th><th>Posts</th><th>Locations</th><th>Mentions</th></tr></thead><tbody>' +
          summaries.map((s) =>
            '<tr>' +
              '<td><a target="_blank" rel="noopener" href="' + esc(s.profileUrl) + '">@' + esc(s.username) + '</a></td>' +
              '<td>' + esc(s.fullName || '-') + '</td>' +
              '<td>' + esc(s.followersDisplay || s.followersCount || '-') + '</td>' +
              '<td>' + esc(s.followingDisplay || s.followingCount || '-') + '</td>' +
              '<td>' + esc(s.postsDisplay || s.postsCount || '-') + '</td>' +
              '<td>' + esc(s.locationsCount) + '</td>' +
              '<td>' + esc(s.mentionsCount) + '</td>' +
            '</tr>'
          ).join('') + '</tbody></table>';
    }
  </script>
</body>
</html>`;
}
