const state = {
  q: '',
  unentered: false,
  showHidden: false,
  data: null,
  raw: null, // full state when running from static hosting
  loading: true,
  error: null,
};

// Marking giveaways is a personal, local convenience. When the app runs on a
// hosted server it is stored there; on static hosting it stays on the device.
const MARKS_KEY = 'giveaway-hunter-marks-v1';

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
          [item.prize, item.showTitle, item.seller, item.categoryLabel]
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
  refreshBtn: document.getElementById('refreshBtn'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  totalCount: document.getElementById('totalCount'),
  updatedAt: document.getElementById('updatedAt'),
  nextScan: document.getElementById('nextScan'),
  footStatus: document.getElementById('footStatus'),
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

  const prizeText = item.giveawayCount > 1
    ? `${item.prize}${item.giveawayCount > 2 ? ` +${item.giveawayCount - 2} more` : ''}`
    : item.prize;
  node.querySelector('.prize').textContent = prizeText || 'Giveaway';
  node.querySelector('.prize').title = item.prizeItems?.length ? item.prizeItems.join(' · ') : item.prize;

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
  const total = data.groups.reduce((n, g) => n + g.items.length, 0);
  if (total === 0) {
    const div = document.createElement('div');
    div.className = 'empty';
    div.innerHTML = state.q || state.unentered || state.showHidden
      ? '<h2>No giveaways match those filters</h2><p>Clear the search or filters to see everything.</p>'
      : `<h2>Scanner is warming up</h2><p>The discovery engine is pulling live shows from Whatnot now. Giveaways appear here automatically as they are found — no refresh or setup needed.</p>`;
    els.main.appendChild(div);
  } else {
    for (const group of data.groups) els.main.appendChild(buildSection(group));
  }

  const status = data.status;
  els.totalCount.textContent = String(data.totals?.active ?? total);
  els.updatedAt.textContent = status.lastScanOkAt ? timeAgo(status.lastScanOkAt) : '—';
  els.updatedAt.title = status.lastScanOkAt ? new Date(status.lastScanOkAt).toLocaleString() : '';

  if (status.scanning) {
    els.statusDot.className = 'status-dot scanning';
    els.statusText.textContent = 'Scanning Whatnot…';
    els.refreshBtn.classList.add('spinning');
  } else if (status.lastScanError) {
    els.statusDot.className = 'status-dot err';
    els.statusText.textContent = 'Scanner error';
    els.refreshBtn.classList.remove('spinning');
  } else if (status.lastScanOkAt) {
    els.statusDot.className = 'status-dot ok';
    els.statusText.textContent = 'Live monitoring';
    els.refreshBtn.classList.remove('spinning');
  }

  els.nextScan.textContent = status.intervalSeconds
    ? `Every ${Math.round(status.intervalSeconds / 60)} min`
    : 'Active';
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
    state.error = null;
  } catch (apiError) {
    try {
      const res = await fetch('./data/state.json', { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`Data file returned ${res.status}`);
      state.raw = await res.json();
      state.data = filterLocally(state.raw);
      state.error = null;
    } catch {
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

els.refreshBtn.addEventListener('click', () => load());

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

load();
setInterval(load, 30000);
setInterval(() => {
  if (state.data) {
    els.updatedAt.textContent = state.data.status.lastScanOkAt ? timeAgo(state.data.status.lastScanOkAt) : '—';
  }
}, 15000);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
