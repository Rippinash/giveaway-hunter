import { classifyGiveaway, CATEGORY } from './classify.js';
import { extractGiveaways, normalizeLiveStream, ProviderError } from './providers/whatnot.js';

const LIVE = new Set(['PLAYING', 'LIVE', 'ACTIVE', 'ON_AIR']);
const ENDED = new Set(['ENDED', 'COMPLETE', 'COMPLETED', 'OFFLINE', 'PAST', 'CANCELLED']);

export function isLiveStatus(status) {
  const s = String(status ?? '').trim().toUpperCase();
  if (!s) return null;
  if (LIVE.has(s)) return true;
  if (ENDED.has(s)) return false;
  return null;
}

const iso = (ms) => new Date(ms).toISOString();
const keyOf = (showId) => `show:${showId}`;

/**
 * Automatic discovery engine.
 *
 * Data source: Whatnot's public, signed-out GraphQL surface - live show
 * listings with real viewer counts, and each show's public shop feed where
 * giveaways are published. No account, no key, no cost, no quota.
 *
 * One record is kept per live show running at least one giveaway. Records keep
 * the moment they were first discovered and are retired when the show ends,
 * stops running giveaways, or stops being observed live.
 */
export function createDiscovery({ provider, store, now = () => Date.now(), logger = console, config = {} } = {}) {
  const cfg = {
    queries: ['giveaway', 'buyer appreciation', 'gift card giveaway', 'pokemon giveaway', 'needoh giveaway'],
    pagesPerQuery: 2,
    maxRequestsPerScan: 90,
    maxDetailFetches: 35,
    discoveryShare: 0.45,
    endedGraceSeconds: 1200,
    detailRefreshSeconds: 240,
    recheckNoGiveawaySeconds: 900,
    ...config,
  };

  const stats = {
    running: false,
    lastRunAt: null,
    lastRunMs: null,
    lastRunRequests: null,
    lastRunError: null,
    lastRunCandidates: 0,
    lastRunDetailFetches: 0,
    lastRunNewGiveaways: 0,
    lastRunEnded: 0,
  };

  async function collectCandidates(requestBudget) {
    const candidates = new Map();
    const before = provider.requests ?? 0;

    const add = (show) => {
      if (!show) return;
      if (isLiveStatus(show.status) === false) return;
      const existing = candidates.get(show.id);
      if (existing) {
        if (show.viewers !== null) existing.viewers = show.viewers;
        return;
      }
      candidates.set(show.id, { ...show });
    };

    for (const query of cfg.queries) {
      if ((provider.requests ?? 0) - before >= requestBudget) break;
      try {
        const result = await provider.searchLiveShows({ query, pages: cfg.pagesPerQuery });
        for (const show of result.shows) add(show);
      } catch (err) {
        logger.warn?.(`[discovery] search "${query}" failed: ${err.message}`);
      }
    }
    return candidates;
  }

  function upsertFromDetail({ showId, stream, shop, fallback }, at) {
    const show = stream ?? fallback ?? {};
    const id = keyOf(showId);
    const existing = store.getGiveaway(id);
    const showTitle = show.title ?? existing?.showTitle ?? '';
    const tags = show.tags ?? existing?.tags ?? [];
    const giveaways = extractGiveaways(shop);
    const live = isLiveStatus(show.status);
    const viewers = Number.isFinite(show.viewers) ? show.viewers : existing?.viewers ?? null;

    const base = {
      ...(existing ?? {}),
      id,
      showId,
      url: show.url ?? existing?.url ?? `https://www.whatnot.com/live/${showId}`,
      seller: show.seller || existing?.seller || '',
      showTitle,
      showStartTime: show.startTime ?? existing?.showStartTime ?? null,
      tags,
      viewers,
      viewersUpdatedAt: Number.isFinite(show.viewers) ? iso(at) : existing?.viewersUpdatedAt ?? null,
      lastSeenAt: iso(at),
      lastUpdatedAt: iso(at),
      lastDetailCheckAt: iso(at),
      firstDiscoveredAt: existing?.firstDiscoveredAt ?? iso(at),
      entered: existing?.entered ?? false,
      hidden: existing?.hidden ?? false,
      active: false,
    };

    const stillLive = live !== false;
    if (giveaways.length > 0 && stillLive) {
      const prizes = giveaways.map((g) => g.title).filter(Boolean);
      const isBag = giveaways.some((g) => g.buyerAppreciation);
      const category = isBag
        ? CATEGORY.BAG
        : classifyGiveaway({ prize: prizes, showTitle, tags });
      return store.putGiveaway({
        ...base,
        status: 'active',
        active: true,
        category,
        buyerAppreciation: isBag,
        prize: prizes.join(' · ').slice(0, 400),
        prizeItems: prizes.slice(0, 25),
        giveawayCount: giveaways.length,
        endedAt: null,
      });
    }

    if (existing) {
      return store.putGiveaway({
        ...base,
        // No giveaways left on this show: it must leave the active list even
        // when the seller is still streaming.
        status: 'ended',
        active: false,
        prize: existing.prize ?? '',
        prizeItems: existing.prizeItems ?? [],
        giveawayCount: 0,
        endedAt: iso(at),
      });
    }
    return null;
  }

  function retireStale(at) {
    let retired = 0;
    const graceMs = cfg.endedGraceSeconds * 1000;
    for (const record of store.all()) {
      if (!record.active) continue;
      const lastSeen = Date.parse(record.lastSeenAt ?? 0);
      if (!Number.isFinite(lastSeen) || at - lastSeen > graceMs) {
        store.putGiveaway({ ...record, active: false, status: 'ended', endedAt: iso(at), lastUpdatedAt: iso(at) });
        retired += 1;
      }
    }
    return retired;
  }

  async function scan() {
    if (stats.running) return { ok: false, reason: 'ALREADY_RUNNING' };
    stats.running = true;
    const startedAt = now();
    const startRequests = provider.requests ?? 0;
    const meta = store.meta;

    try {
      const requestBudget = Math.max(2, cfg.maxRequestsPerScan);
      const discoveryBudget = Math.max(1, Math.floor(requestBudget * cfg.discoveryShare));
      const candidates = await collectCandidates(discoveryBudget);

      // Viewer counts arrive with the list rows, so tracked shows that are
      // still in the results stay current without extra requests.
      for (const show of candidates.values()) {
        const record = store.getGiveaway(keyOf(show.id));
        if (!record || record.status !== 'active') continue;
        const patch = { lastSeenAt: iso(now()) };
        if (Number.isFinite(show.viewers)) {
          patch.viewers = show.viewers;
          patch.viewersUpdatedAt = iso(now());
        }
        store.putGiveaway({ ...record, ...patch });
      }

      const records = store.all();
      const tracked = new Map(records.map((r) => [r.showId, r]));

      const queue = [];
      for (const show of candidates.values()) {
        const record = tracked.get(show.id);
        if (!record) queue.push({ showId: show.id, fallback: show, priority: 0 });
        else if (record.status !== 'active') {
          const age = (now() - Date.parse(record.lastDetailCheckAt ?? 0)) / 1000;
          if (age >= cfg.recheckNoGiveawaySeconds) queue.push({ showId: show.id, fallback: show, priority: 2 });
        }
      }

      // Refresh tracked giveaways even when they are not in this scan's search
      // results, so viewer counts stay fresh and ended shows get retired.
      const refresh = records
        .filter((r) => r.status === 'active')
        .filter((r) => (now() - Date.parse(r.lastDetailCheckAt ?? 0)) / 1000 >= cfg.detailRefreshSeconds)
        .sort((a, b) => Date.parse(a.lastDetailCheckAt ?? 0) - Date.parse(b.lastDetailCheckAt ?? 0));
      for (const record of refresh) queue.push({ showId: record.showId, fallback: null, priority: 1 });

      queue.sort((a, b) => a.priority - b.priority);

      const used = (provider.requests ?? 0) - startRequests;
      const remaining = Math.max(0, requestBudget - used);
      const maxFetches = Math.min(cfg.maxDetailFetches, Math.floor(remaining / 2));

      let newGiveaways = 0;
      let fetched = 0;
      for (const job of queue.slice(0, maxFetches)) {
        try {
          const detail = await provider.getShow(job.showId);
          fetched += 1;
          const before = store.getGiveaway(keyOf(job.showId));
          const record = upsertFromDetail({ showId: job.showId, stream: detail.stream, shop: detail.shop, fallback: job.fallback }, now());
          if (record?.active && !before?.active) newGiveaways += 1;
        } catch (err) {
          if (err instanceof ProviderError && err.code === 'GRAPHQL') {
            logger.warn?.(`[discovery] show ${job.showId}: ${err.message}`);
            continue;
          }
          logger.warn?.(`[discovery] show ${job.showId} failed: ${err.message}`);
        }
      }

      const ended = retireStale(now());
      const finishedAt = now();
      const totalRequests = (provider.requests ?? 0) - startRequests;

      Object.assign(stats, {
        lastRunAt: iso(finishedAt),
        lastRunMs: finishedAt - startedAt,
        lastRunRequests: totalRequests,
        lastRunError: null,
        lastRunCandidates: candidates.size,
        lastRunDetailFetches: fetched,
        lastRunNewGiveaways: newGiveaways,
        lastRunEnded: ended,
      });

      store.updateMeta({
        lastScanAt: iso(finishedAt),
        lastScanOkAt: iso(finishedAt),
        lastScanError: null,
        scanCount: (meta.scanCount ?? 0) + 1,
        provider: provider.name ?? 'whatnot-graphql',
        lastRunRequests: totalRequests,
        lastRunCandidates: candidates.size,
      });

      return { ok: true, requests: totalRequests, candidates: candidates.size, detailFetches: fetched, newGiveaways, ended, ms: stats.lastRunMs };
    } catch (err) {
      const message = err?.message ?? String(err);
      Object.assign(stats, { lastRunAt: iso(now()), lastRunError: message });
      store.updateMeta({ lastScanAt: iso(now()), lastScanError: message });
      logger.error?.(`[discovery] scan failed: ${message}`);
      return { ok: false, reason: err?.code ?? 'SCAN_FAILED', message };
    } finally {
      stats.running = false;
    }
  }

  return { scan, stats, config: cfg };
}
