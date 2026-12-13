const state = {
  q: '',
  unentered: false,
  showHidden: false,
  data: null,
  raw: null, // full state when running from static hosting
  mode: 'server', // 'server' when a live API answers, 'static' otherwise
  scanning: false,
  loading: true,
  error: null,
  pendingScan: null,
};

// Marking giveaways is a personal, local convenience. When the app runs on a
// hosted server it is stored there; on static hosting it stays on the device.
const MARKS_KEY = 'giveaway-hunter-marks-v1';
const PENDING_SCAN_KEY = 'giveaway-hunter-pending-scan-v1';
try { state.pendingScan = JSON.parse(localStorage.getItem(PENDING_SCAN_KEY) || 'null'); } catch { state.pendingScan = null; }

function readMarks() {
  try {
    return JSON.parse(localStorage.getItem(MARKS_KEY)) || {};
  } catch {
    return {};
  }
}

function writeMark(id, patch) {
  const marks = readMarks();
  marks[id] = { ...(marks[id] || {}), ...patch };
  try {
    localStorage.setItem(MARKS_KEY, JSON.stringify(marks));
  } catch {
    /* storage unavailable: the toggle still applies for this view */
  }
}

function filterLocally(data) {
  const marks = readMarks();
  const q = state.q.trim().toLowerCase();
  let total = 0;
  const groups = (data.groups || []).map((group) => {
    const items = (group.items || [])
      .map((item) => ({ ...item, ...(marks[item.id] || {}) }))
      .filter((item) => (state.showHidden ? true : !item.hidden))
      .filter((item) => (state.unentered ? !item.entered : true))
      .filter(
        (item) =>
          !q ||
          [item.prize, item.prizeDescription, item.showTitle, item.seller, item.categoryLabel]
            .join(' ')
            .toLowerCase()
            .includes(q),
      );
    total += items.length;
    return { ...group, items, count: items.length };
  });
  return {
    ...data,
    groups,
    totals: { ...(data.totals || {}), active: total },
  };
}

const els = {
  main: document.getElementById('main'),
  search: document.getElementById('search'),
  chipUnentered: document.getElementById('chipUnentered'),
  chipHidden: document.getElementById('chipHidden'),
  scanBtn: document.getElementById('scanBtn'),
  scanBtnLabel: document.getElementById('scanBtnLabel'),
  keySheet: document.getElementById('keySheet'),
  keyInput: document.getElementById('keyInput'),
  keySave: document.getElementById('keySave'),
  keyCancel: document.getElementById('keyCancel'),
  keyError: document.getElementById('keyError'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  totalCount: document.getElementById('totalCount'),
  updatedAt: document.getElementById('updatedAt'),
  nextScan: document.getElementById('nextScan'),
  footStatus: document.getElementById('footStatus'),
  scanProgress: document.getElementById('scanProgress'),
  scanProgressTitle: document.getElementById('scanProgressTitle'),
  scanProgressDetail: document.getElementById('scanProgressDetail'),
  scanProgressFill: document.getElementById('scanProgressFill'),
  scanProgressBar: document.getElementById('scanProgressBar'),
  scanProgressPercent: document.getElementById('scanProgressPercent'),
};

const CAT_NOTES = {
  bag: 'Always first, regardless of viewer count',
  giftcard: 'Any value, ranked by lowest viewers',
  pokemon: 'Sealed, singles, slabs and graded cards',
  needoh: 'All NeeDoh varieties',
  other: 'Everything else, below the priority categories',
};

function timeAgo(isoString) {
  if (!isoString) return '—';
  const ms = Date.now() - Date.parse(isoString);
  if (!Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 45) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function clockTime(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function viewerClass(v) {
  if (!Number.isFinite(v)) return 'unknown';
  if (v <= 10) return 'low';
  if (v <= 50) return 'mid';
  return '';
}

function buildCard(item) {
  const tpl = document.getElementById('cardTpl');
  const node = tpl.content.firstElementChild.cloneNode(true);
  node.dataset.cat = item.category;
  node.dataset.id = item.id;
  if (item.entered) node.classList.add('is-entered');
  if (item.hidden) node.classList.add('is-hidden');

  const badge = node.querySelector('.badge');
  badge.textContent = item.categoryShort ?? item.categoryLabel;

  const viewers = node.querySelector('.viewers');
  const strong = viewers.querySelector('strong');
  viewers.classList.add(...[viewerClass(item.viewers)].filter(Boolean));
  if (Number.isFinite(item.viewers)) {
    strong.textContent = item.viewers.toLocaleString();
    viewers.querySelector('span').textContent = 'viewers';
    viewers.title = `Current viewers as shown by Whatnot${item.viewersUpdatedAt ? ` · ${timeAgo(item.viewersUpdatedAt)}` : ''}`;
  } else {
    strong.textContent = 'Unavailable';
    viewers.querySelector('span').textContent = '';
    viewers.title = 'Viewer count not published for this show';
  }

  node.querySelector('.prize').textContent = item.prize || 'Giveaway';
  node.querySelector('.prize').title = item.prize || 'Giveaway';
  const description = node.querySelector('.prize-description');
  const descriptionText = String(item.prizeDescription ?? '').replace(/\s+/g, ' ').trim();
  if (descriptionText && descriptionText.toLowerCase() !== String(item.prize ?? '').trim().toLowerCase()) {
    description.textContent = descriptionText;
    description.title = descriptionText;
  } else {
    description.hidden = true;
  }
  const detailChips = node.querySelector('.detail-chips');
  if (Number.isFinite(item.entryCount)) {
    const chip = document.createElement('span');
    chip.className = 'detail-chip';
    chip.textContent = String(item.entryCount.toLocaleString()) + ' entries';
    detailChips.appendChild(chip);
  } else {
    detailChips.hidden = true;
  }

  node.querySelector('.seller').textContent = item.seller ? `@${item.seller}` : 'Unknown seller';
  const show = node.querySelector('.show');
  show.textContent = item.showTitle || '';
  show.title = item.showTitle || '';

  node.querySelector('.discovered').textContent = item.firstDiscoveredAt
    ? `Found ${timeAgo(item.firstDiscoveredAt)}`
    : '';

  const enteredBtn = node.querySelector('.entered-btn');
  enteredBtn.setAttribute('aria-pressed', String(Boolean(item.entered)));
  enteredBtn.textContent = item.entered ? 'Entered ✓' : 'Mark entered';

  const open = node.querySelector('.open-btn');
  open.href = item.url;

  return node;
}

function buildSection(group) {
  const tpl = document.getElementById('sectionTpl');
  const node = tpl.content.firstElementChild.cloneNode(true);
  node.dataset.cat = group.category;
  node.querySelector('.cat-title').textContent = group.label;
  node.querySelector('.cat-count').textContent = String(group.count);
  node.querySelector('.cat-note').textContent = CAT_NOTES[group.category] ?? '';
  const grid = node.querySelector('.grid');
  if (group.items.length === 0) {
    const p = document.createElement('p');
    p.className = 'cat-note';
    p.style.margin = '0';
    p.textContent = state.q || state.unentered ? 'No matching giveaways.' : 'No active giveaways right now.';
    grid.appendChild(p);
  } else {
    for (const item of group.items) grid.appendChild(buildCard(item));
  }
  return node;
}

function render() {
  const { data } = state;
  if (state.error && !data) {
    els.main.innerHTML = `<div class="empty"><h2>Can't reach the scanner</h2><p>${state.error}</p></div>`;
    return;
  }
  if (!data) return;

  els.main.innerHTML = '';
  const status = data.status;
  if (status.isStale) {
    const warning = document.createElement('div');
    warning.className = 'empty stale-warning';
    warning.innerHTML = '<h2>Results may be out of date</h2><p>This is saved data from your last scan, not a live check. Press Scan now to search Whatnot again.</p>';
    els.main.appendChild(warning);
  }
  const total = data.groups.reduce((n, g) => n + g.items.length, 0);
  if (total === 0) {
    const div = document.createElement('div');
    div.className = 'empty';
    div.innerHTML = state.q || state.unentered || state.showHidden
      ? '<h2>No giveaways match those filters</h2><p>Clear the search or filters to see everything.</p>'
      : `<h2>No active giveaways in the last scan</h2><p>Press Scan now to search Whatnot again. Giveaway Hunter never scans in the background.</p>`;
    els.main.appendChild(div);
  } else {
    for (const group of data.groups) els.main.appendChild(buildSection(group));
  }

  els.totalCount.textContent = String(data.totals?.active ?? total);
  els.updatedAt.textContent = status.lastScanOkAt ? timeAgo(status.lastScanOkAt) : '—';
  els.updatedAt.title = status.lastScanOkAt ? new Date(status.lastScanOkAt).toLocaleString() : '';

  if (state.scanning || state.pendingScan) {
    els.statusDot.className = 'status-dot scanning';
    els.statusText.textContent = state.pendingScan && !state.scanning ? 'Scan still running on GitHub' : 'Scanning Whatnot…';
    els.scanBtn.classList.add('spinning');
  } else if (status.lastScanError) {
    els.statusDot.className = 'status-dot err';
    els.statusText.textContent = 'Scanner error';
    els.scanBtn.classList.remove('spinning');
  } else if (status.isStale) {
    els.statusDot.className = 'status-dot err';
    els.statusText.textContent = status.lastScanOkAt ? 'Scan needed' : 'Not scanned yet';
    els.scanBtn.classList.remove('spinning');
  } else if (status.lastScanOkAt) {
    els.statusDot.className = 'status-dot ok';
    els.statusText.textContent = 'Recently scanned';
    els.scanBtn.classList.remove('spinning');
  }

  els.nextScan.textContent = 'On demand';
  if (status.lastScanWarning) {
    const warning = document.createElement('div');
    warning.className = 'scan-warning';
    warning.textContent = `Partial scan: ${status.lastScanWarning} Existing results were kept to avoid removing giveaways based on incomplete data.`;
    els.main.prepend(warning);
  }
  els.footStatus.textContent = status.lastScanAt
    ? `Scanner last ran ${clockTime(status.lastScanAt)} · ${status.scanCount ?? 0} scans`
    : 'Waiting for first scan';
}

async function load() {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.unentered) params.set('unentered', '1');
  if (state.showHidden) params.set('hidden', '1');

  // Hosted server first: it filters and stores marks for us. On static hosting
  // there is no API, so the same state is read from a published JSON file and
  // filtered in the browser.
  try {
    const res = await fetch(`/api/state?${params.toString()}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    state.data = await res.json();
    state.raw = null;
    state.mode = 'server';
    state.error = null;
  } catch (apiError) {
    // GitHub commits scan data before GitHub Pages finishes deploying it.
    // Read both copies and use the newest successful scan so a slow Pages
    // deployment never leaves the iPhone showing yesterday's giveaway list.
    const stamp = Date.now();
    const urls = [
      `./data/state.json?ts=${stamp}`,
      `https://raw.githubusercontent.com/${REPO}/main/public/data/state.json?ts=${stamp}`,
    ];
    const results = await Promise.allSettled(urls.map(async (url) => {
      const res = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`Data source returned ${res.status}`);
      return res.json();
    }));
    const available = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
    if (available.length) {
      available.sort((left, right) => {
        const leftStamp = Date.parse(left?.status?.lastScanOkAt ?? left?.generatedAt ?? 0) || 0;
        const rightStamp = Date.parse(right?.status?.lastScanOkAt ?? right?.generatedAt ?? 0) || 0;
        return rightStamp - leftStamp;
      });
      state.raw = available[0];
      state.data = filterLocally(state.raw);
      state.mode = 'static';
      state.error = null;
    } else {
      state.error = apiError.message;
    }
  }

  state.loading = false;
  render();
}

let searchTimer = null;
els.search.addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value.trim();
    load();
  }, 220);
});

els.chipUnentered.addEventListener('click', () => {
  state.unentered = !state.unentered;
  els.chipUnentered.setAttribute('aria-pressed', String(state.unentered));
  load();
});

els.chipHidden.addEventListener('click', () => {
  state.showHidden = !state.showHidden;
  els.chipHidden.setAttribute('aria-pressed', String(state.showHidden));
  load();
});


els.main.addEventListener('click', async (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const id = card.dataset.id;

  if (e.target.closest('.entered-btn')) {
    const btn = e.target.closest('.entered-btn');
    const next = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(next));
    btn.textContent = next ? 'Entered \u2713' : 'Mark entered';
    card.classList.toggle('is-entered', next);
    await setMark(id, { entered: next });
    if (state.raw) {
      state.data = filterLocally(state.raw);
      render();
    } else if (state.unentered && next) load();
  }

  if (e.target.closest('.hide-btn')) {
    card.classList.add('is-hidden');
    await setMark(id, { hidden: true });
    if (state.raw) {
      state.data = filterLocally(state.raw);
      render();
    } else if (!state.showHidden) load();
  }
});

async function setMark(id, patch) {
  try {
    const res = await fetch(`/api/giveaways/${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    return;
  } catch {
    // No server (static hosting): keep the mark on this device.
    writeMark(id, patch);
  }
}

// --- Manual scanning -------------------------------------------------------
// The dashboard itself cannot query Whatnot from a browser: the endpoint sends
// no cross-origin permission. So a scan is started where it can run — the
// hosted server when there is one, or this project's own GitHub workflow, using
// a key the user creates once and which never leaves their device.
const SCAN_KEY_STORAGE = 'giveaway-hunter-scan-key';
const REPO = 'Rippinash/giveaway-hunter';
const WORKFLOW_FILE = 'scan.yml';
const SCAN_POLL_MS = 6000;
const SCAN_TIMEOUT_MS = 480000;

function getScanKey() {
  try {
    return localStorage.getItem(SCAN_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

function setScanKey(value) {
  try {
    if (value) localStorage.setItem(SCAN_KEY_STORAGE, value);
    else localStorage.removeItem(SCAN_KEY_STORAGE);
  } catch {
    /* storage blocked: the key lasts for this session only */
  }
}

function setProgress(percent, title, detail) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  els.scanProgress.hidden = false;
  els.scanProgressTitle.textContent = title;
  els.scanProgressDetail.textContent = detail;
  els.scanProgressPercent.textContent = String(value) + '%';
  els.scanProgressFill.style.width = String(value) + '%';
  els.scanProgressBar.setAttribute('aria-valuenow', String(value));
}
function hideProgress() { els.scanProgress.hidden = true; }
function savePendingScan() {
  try {
    if (state.pendingScan) localStorage.setItem(PENDING_SCAN_KEY, JSON.stringify(state.pendingScan));
    else localStorage.removeItem(PENDING_SCAN_KEY);
  } catch { /* in-memory monitoring still works */ }
}
function setScanning(on, message) {
  state.scanning = on;
  els.scanBtn.classList.toggle('spinning', on);
  els.scanBtn.disabled = on;
  els.scanBtnLabel.textContent = on ? 'Scanning' : state.pendingScan ? 'Check scan' : 'Scan now';
  if (on) {
    els.statusDot.className = 'status-dot scanning';
    els.statusText.textContent = message || 'Scanning Whatnot…';
  }
}

function showKeySheet(message) {
  els.keyError.hidden = !message;
  els.keyError.textContent = message || '';
  els.keySheet.hidden = false;
  els.keyInput.value = '';
  els.keyInput.focus();
}

function hideKeySheet() {
  els.keySheet.hidden = true;
  els.keyError.hidden = true;
}

function currentScanStamp() {
  return state.data?.status?.lastScanOkAt ?? null;
}

async function startServerScan() {
  const res = await fetch('/api/scan', { method: 'POST', headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Server returned ${res.status}`);
  const result = await res.json();
  if (result && result.ok === false) {
    throw new Error(result.message || 'The scan did not finish.');
  }
}

async function startGithubScan(key) {
  const res = await fetch(
    `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    },
  );
  if (res.status === 204) return;
  const problem = new Error(
    res.status === 401 || res.status === 400
      ? 'That key was not accepted. Copy the whole token and try again.'
      : res.status === 403 || res.status === 404
        ? 'That key cannot start scans. It needs Actions set to Read and write on this repository.'
        : `GitHub returned ${res.status}.`,
  );
  problem.keyProblem = res.status >= 400 && res.status < 500;
  throw problem;
}

async function githubJson(path, key) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/vnd.github+json' }, cache: 'no-store',
  });
  if (!res.ok) throw new Error(`GitHub status ${res.status}`);
  return res.json();
}
async function findDispatchedRun(key, since) {
  const data = await githubJson(`/actions/workflows/${WORKFLOW_FILE}/runs?branch=main&event=workflow_dispatch&per_page=10`, key);
  return (data.workflow_runs || []).find((run) => Date.parse(run.created_at) >= since - 60000) || null;
}
async function readFreshState(baseline) {
  const urls = [
    `./data/state.json?ts=${Date.now()}`,
    `https://raw.githubusercontent.com/${REPO}/main/public/data/state.json?ts=${Date.now()}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) continue;
      const data = await res.json();
      const stamp = data?.status?.lastScanOkAt ?? null;
      if (stamp && stamp !== baseline) return data;
    } catch { /* try the next published source */ }
  }
  return null;
}
function progressFromRun(run, jobs) {
  const scanJob = jobs.find((job) => job.name === 'scan');
  const deployJob = jobs.find((job) => job.name === 'deploy');
  const steps = scanJob?.steps || [];
  const step = (pattern) => steps.find((item) => pattern.test(item.name));
  const install = step(/Install/), tests = step(/Test/), scan = step(/Scan live giveaways/);
  const publish = step(/Publish dashboard state/), commit = step(/Commit state/);
  if (run.status === 'queued' || scanJob?.status === 'queued') return [8, 'Waiting for a scan runner', 'GitHub accepted the scan request. Waiting for a free runner.'];
  if (install?.status === 'in_progress') return [18, 'Preparing the scanner', 'Installing the scanner dependencies.'];
  if (tests?.status === 'in_progress') return [28, 'Checking the app', 'Running automated tests before scanning Whatnot.'];
  if (scan?.status === 'in_progress') return [48, 'Searching live Whatnot rooms', 'Checking live shows, giveaway rounds, prize details, and viewer counts.'];
  if (scan?.conclusion === 'success' && publish?.status === 'in_progress') return [72, 'Scan finished', 'Preparing the refreshed giveaway list.'];
  if (commit?.status === 'in_progress') return [80, 'Saving fresh results', 'Writing the new scan results to the app data.'];
  if (deployJob?.status === 'in_progress') return [90, 'Publishing the update', 'The scan is finished. GitHub is publishing the refreshed iPhone dashboard.'];
  if (scan?.conclusion === 'success') return [85, 'Scan finished', 'Waiting for the updated results to become available.'];
  return [12, 'Starting the scanner', 'GitHub Actions is preparing the Whatnot scan.'];
}
async function waitForFreshData(baseline, key, dispatchedAt) {
  const beganWaiting = Date.now();
  let runId = state.pendingScan?.runId ?? null;
  while (Date.now() - beganWaiting < SCAN_TIMEOUT_MS) {
    if (!runId) {
      try {
        const run = await findDispatchedRun(key, dispatchedAt);
        if (run) {
          runId = run.id;
          state.pendingScan = { baseline, startedAt: dispatchedAt, runId };
          savePendingScan();
        }
      } catch { /* published-state polling remains available */ }
    }
    let run = null, jobs = [];
    if (runId) {
      try {
        [run, jobs] = await Promise.all([
          githubJson(`/actions/runs/${runId}`, key),
          githubJson(`/actions/runs/${runId}/jobs?per_page=100`, key).then((data) => data.jobs || []),
        ]);
        const [percent, title, detail] = progressFromRun(run, jobs);
        setProgress(percent, title, detail);
        els.statusText.textContent = title;
        const scanJob = jobs.find((job) => job.name === 'scan');
        if (scanJob?.conclusion === 'failure') return { error: 'The scan job failed. Your previous results were kept.', run, jobs };
      } catch {
        setProgress(22, 'Waiting for scan updates', 'The scan is running. Checking GitHub for its latest status.');
      }
    } else {
      setProgress(12, 'Waiting for GitHub', 'The scan request was sent. Waiting for GitHub to create the run.');
    }
    const fresh = await readFreshState(baseline);
    if (fresh) {
      const deployJob = jobs.find((job) => job.name === 'deploy');
      return { data: fresh, publishWarning: deployJob?.conclusion === 'failure' };
    }
    if (run?.status === 'completed') {
      const scanJob = jobs.find((job) => job.name === 'scan');
      if (scanJob?.conclusion === 'success') return { error: 'Whatnot scan completed, but the updated results could not be published yet.', run, jobs };
      return { error: 'The GitHub scan did not complete successfully. Your previous results were kept.', run, jobs };
    }
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS));
  }
  return { timeout: true, runId };
}

async function runScan() {
  if (state.scanning) return;
  if (state.mode === 'server') {
    setScanning(true);
    setProgress(15, 'Starting scan', 'Connecting to the Whatnot scanner.');
    try {
      await startServerScan();
      await load();
      setScanning(false);
      hideProgress();
      els.statusDot.className = 'status-dot ok';
      els.statusText.textContent = 'Scan complete';
    } catch (err) {
      setScanning(false);
      setProgress(100, 'Scan failed', err.message);
      els.statusDot.className = 'status-dot err';
      els.statusText.textContent = err.message;
    }
    return;
  }
  const key = getScanKey();
  if (!key) { showKeySheet(''); return; }
  const baseline = state.pendingScan?.baseline ?? currentScanStamp();
  const startedAt = state.pendingScan?.startedAt ?? Date.now();
  setScanning(true, 'Scanning Whatnot…');
  setProgress(5, state.pendingScan ? 'Reconnecting to your scan' : 'Starting scan',
    state.pendingScan ? 'Checking the scan already running on GitHub. No duplicate scan will be started.' : 'Sending your scan request to GitHub Actions.');
  if (!state.pendingScan) {
    try {
      await startGithubScan(key);
      state.pendingScan = { baseline, startedAt, runId: null };
      savePendingScan();
    } catch (err) {
      setScanning(false);
      setProgress(100, 'Scan could not start', err.message);
      els.statusDot.className = 'status-dot err';
      els.statusText.textContent = 'Scan could not start';
      if (err.keyProblem) setScanKey('');
      showKeySheet(err.message);
      return;
    }
  }
  const result = await waitForFreshData(baseline, key, startedAt);
  if (result.data) {
    state.raw = result.data;
    state.data = filterLocally(result.data);
    state.error = null;
    state.pendingScan = null;
    savePendingScan();
    setScanning(false);
    render();
    setProgress(100, 'Scan complete', result.publishWarning
      ? 'Giveaways were refreshed. GitHub Pages is still catching up; the latest results are loaded here.'
      : 'Your active giveaways, prize descriptions, and viewer counts are up to date.');
    els.statusDot.className = 'status-dot ok';
    els.statusText.textContent = result.publishWarning ? 'Scan complete · publish delayed' : 'Scan complete';
    return;
  }
  setScanning(false);
  if (result.timeout) {
    state.pendingScan = { baseline, startedAt, runId: result.runId ?? state.pendingScan?.runId ?? null };
    savePendingScan();
    render();
    setProgress(92, 'Scan is taking longer than usual', 'The scan is still being monitored by GitHub. Tap “Check scan” to reconnect without starting another scan.');
    els.statusDot.className = 'status-dot scanning';
    els.statusText.textContent = 'Scan still running on GitHub';
    return;
  }
  state.pendingScan = null;
  savePendingScan();
  render();
  setProgress(100, 'Scan failed', result.error || 'The scan did not finish. Your previous results were kept.');
  els.statusDot.className = 'status-dot err';
  els.statusText.textContent = 'Scan failed';
}

els.scanBtn.addEventListener('click', runScan);
if (state.pendingScan) els.scanBtnLabel.textContent = 'Check scan';

els.keySave.addEventListener('click', async () => {
  const value = els.keyInput.value.trim();
  if (!value) {
    els.keyError.hidden = false;
    els.keyError.textContent = 'Paste the key you created first.';
    return;
  }
  setScanKey(value);
  hideKeySheet();
  await runScan();
});

els.keyCancel.addEventListener('click', hideKeySheet);
els.keyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    els.keySave.click();
  }
});
els.keySheet.addEventListener('click', (e) => {
  if (e.target === els.keySheet) hideKeySheet();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.keySheet.hidden) hideKeySheet();
});

load();
setInterval(load, 30000);
setInterval(() => {
  if (state.data) {
    els.updatedAt.textContent = state.data.status.lastScanOkAt ? timeAgo(state.data.status.lastScanOkAt) : '—';
  }
}, 15000);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
