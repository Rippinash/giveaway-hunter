import express from 'express';
import path from 'node:path';
import { CATEGORY_LABEL, CATEGORY_ORDER, CATEGORY_SHORT } from './classify.js';
import { sortGiveaways } from './rank.js';

function publicItem(record) {
  return {
    id: record.id,
    showId: record.showId,
    category: record.category,
    categoryLabel: CATEGORY_LABEL[record.category] ?? 'Other Giveaways',
    categoryShort: CATEGORY_SHORT[record.category] ?? 'Other',
    prize: record.prize ?? '',
    prizeDescription: record.prizeDescription ?? '',
    prizeItems: record.prizeItems ?? [],
    giveawayCount: record.giveawayCount ?? 0,
    entryCount: Number.isFinite(record.entryCount) ? record.entryCount : null,
    seller: record.seller ?? '',
    showTitle: record.showTitle ?? '',
    viewers: Number.isFinite(record.viewers) ? record.viewers : null,
    viewersUpdatedAt: record.viewersUpdatedAt ?? null,
    showStartTime: record.showStartTime ?? null,
    firstDiscoveredAt: record.firstDiscoveredAt ?? null,
    lastUpdatedAt: record.lastUpdatedAt ?? null,
    url: record.url ?? `https://www.whatnot.com/live/${record.showId}`,
    status: record.status ?? 'active',
    active: Boolean(record.active),
    entered: Boolean(record.entered),
    hidden: Boolean(record.hidden),
    buyerAppreciation: Boolean(record.buyerAppreciation),
    verification: record.verification ?? null,
  };
}

export function buildState(store, { discovery, extra = {} } = {}) {
  const all = store.all();
  const active = all.filter((r) => r.active && !r.hidden);
  const ranked = sortGiveaways(active.map(publicItem));

  const groups = CATEGORY_ORDER.map((category) => {
    const items = ranked.filter((i) => i.category === category);
    return {
      category,
      label: CATEGORY_LABEL[category],
      short: CATEGORY_SHORT[category],
      count: items.length,
      items,
    };
  });

  const meta = store.meta;
  return {
    generatedAt: new Date().toISOString(),
    brand: 'Giveaway Hunter',
    status: {
      scanning: Boolean(discovery?.stats?.running),
      provider: meta.provider ?? 'whatnot-graphql',
      lastScanAt: meta.lastScanAt ?? null,
      lastScanOkAt: meta.lastScanOkAt ?? null,
      lastScanError: meta.lastScanError ?? null,
      lastScanWarning: meta.lastScanWarning ?? null,
      scanCount: meta.scanCount ?? 0,
      lastRunRequests: meta.lastRunRequests ?? null,
      lastRunCandidates: meta.lastRunCandidates ?? null,
      lastRunDetailFetches: meta.lastRunDetailFetches ?? null,
      lastRunDetailFetchesByPriority: meta.lastRunDetailFetchesByPriority ?? null,
      lastRunSearchFailures: meta.lastRunSearchFailures ?? 0,
      lastRunDetailFailures: meta.lastRunDetailFailures ?? 0,
      intervalSeconds: null,
      staleAfterSeconds: extra.staleAfterSeconds ?? 900,
      isStale: meta.lastScanOkAt
        ? Date.now() - Date.parse(meta.lastScanOkAt) > (extra.staleAfterSeconds ?? 900) * 1000
        : true,
    },
    totals: {
      active: ranked.length,
      hidden: all.filter((r) => r.active && r.hidden).length,
      entered: ranked.filter((i) => i.entered).length,
      byCategory: Object.fromEntries(groups.map((g) => [g.category, g.count])),
    },
    groups,
  };
}

export function createApp({ store, discovery, adminToken = '', intervalSeconds = null, publicDir }) {
  const app = express();
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/state', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const state = buildState(store, { discovery, extra: { intervalSeconds } });
    const query = String(req.query.q ?? '').trim().toLowerCase();
    const onlyUnentered = req.query.unentered === '1';
    const includeHidden = req.query.hidden === '1';

    let groups = state.groups;
    if (query || onlyUnentered || includeHidden) {
      const all = store.all();
      let items = all.filter((r) => r.active && (includeHidden ? true : !r.hidden));
      if (onlyUnentered) items = items.filter((r) => !r.entered);
      let ranked = sortGiveaways(items.map(publicItem));
      if (query) {
        ranked = ranked.filter((i) =>
          [i.prize, i.prizeDescription, i.showTitle, i.seller, i.categoryLabel].join(' ').toLowerCase().includes(query));
      }
      groups = CATEGORY_ORDER.map((category) => {
        const cat = ranked.filter((i) => i.category === category);
        return {
          category,
          label: CATEGORY_LABEL[category],
          short: CATEGORY_SHORT[category],
          count: cat.length,
          items: cat,
        };
      });
      state.totals.active = ranked.length;
    }
    res.json({ ...state, groups });
  });

  app.post('/api/giveaways/:id', (req, res) => {
    const id = decodeURIComponent(req.params.id);
    const record = store.getGiveaway(id);
    if (!record) return res.status(404).json({ error: 'not found' });
    const patch = {};
    if (typeof req.body?.entered === 'boolean') patch.entered = req.body.entered;
    if (typeof req.body?.hidden === 'boolean') patch.hidden = req.body.hidden;
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: 'nothing to update' });
    const updated = store.putGiveaway({ ...record, ...patch, lastUpdatedAt: new Date().toISOString() });
    return res.json({ ok: true, item: publicItem(updated) });
  });

  app.post('/api/scan', async (req, res) => {
    if (adminToken && req.get('x-admin-token') !== adminToken) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    if (!discovery) return res.status(503).json({ error: 'discovery unavailable' });
    const result = await discovery.scan();
    return res.json(result);
  });

  app.get('/api/health', (req, res) => {
    const meta = store.meta;
    res.json({
      ok: true,
      lastScanOkAt: meta.lastScanOkAt ?? null,
      lastScanError: meta.lastScanError ?? null,
      scanning: Boolean(discovery?.stats?.running),
      active: store.all().filter((r) => r.active).length,
    });
  });

  app.use(express.static(publicDir, { extensions: ['html'], maxAge: '5m' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}
