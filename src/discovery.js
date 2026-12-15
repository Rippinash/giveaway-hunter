import { classifyGiveaway, CATEGORY } from './classify.js';
import { extractGiveaways } from './providers/whatnot.js';

const LIVE = new Set(['PLAYING', 'LIVE', 'ACTIVE', 'ON_AIR']);
const ENDED = new Set(['ENDED', 'COMPLETE', 'COMPLETED', 'OFFLINE', 'PAST', 'CANCELLED']);

export function isLiveStatus(status) {
  const value = String(status ?? '').trim().toUpperCase();
  if (!value) return null;
  if (LIVE.has(value)) return true;
  if (ENDED.has(value)) return false;
  return null;
}
const iso = (ms) => new Date(ms).toISOString();
const legacyKeyOf = (showId) => `show:${showId}`;
const giveawayKeyOf = (showId, giveawayId) => `giveaway:${showId}:${giveawayId}`;

export function createDiscovery({ provider, store, now = () => Date.now(), logger = console, config = {} } = {}) {
  const cfg = {
    queries: ['giveaway', 'buyer appreciation', 'gift card giveaway', 'pokemon giveaway', 'needoh giveaway'],
    pagesPerQuery: 4, maxRequestsPerScan: 90, maxDetailFetches: 35,
    discoveryShare: 0.45, endedGraceSeconds: 300,
    detailRefreshSeconds: 0, recheckNoGiveawaySeconds: 900, ...config,
  };
  const stats = {
    running: false, lastRunAt: null, lastRunMs: null, lastRunRequests: null,
    lastRunError: null, lastRunCandidates: 0, lastRunDetailFetches: 0,
    lastRunNewGiveaways: 0, lastRunEnded: 0,
    lastRunSearchFailures: 0, lastRunDetailFailures: 0, lastRunPartial: false,
  };

  async function collectCandidates(requestBudget) {
    const candidates = new Map();
    const failures = [];
    let successfulQueries = 0;
    const before = provider.requests ?? 0;
    const savedCursors = { ...(store.meta.searchCursors ?? {}) };
    const nextCursors = { ...savedCursors };
    const queryOffset = Number(store.meta.searchQueryOffset ?? 0) % Math.max(1, cfg.queries.length);
    const orderedQueries = cfg.queries.map((_, index) => cfg.queries[(index + queryOffset) % cfg.queries.length]);
    const add = (show) => {
      if (!show?.id || isLiveStatus(show.status) !== true) return;
      const prior = candidates.get(show.id);
      if (prior) {
        if (Number.isFinite(show.viewers)) prior.viewers = show.viewers;
      } else candidates.set(show.id, { ...show });
    };
    for (const query of orderedQueries) {
      if ((provider.requests ?? 0) - before >= requestBudget) break;
      try {
        const result = await provider.searchLiveShows({ query, pages: cfg.pagesPerQuery, after: savedCursors[query] ?? null });
        successfulQueries += 1;
        nextCursors[query] = result.hasNextPage && result.endCursor ? result.endCursor : null;
        for (const show of result.shows ?? []) add(show);
      } catch (err) {
        nextCursors[query] = null;
        failures.push({ query, message: err?.message ?? String(err) });
        logger.warn?.(`[discovery] search "${query}" failed: ${err.message}`);
      }
    }
    store.updateMeta?.({ searchCursors: nextCursors, searchQueryOffset: (queryOffset + 1) % Math.max(1, cfg.queries.length) });
    return { candidates, failures, successfulQueries };
  }

  const recordsForShow = (showId) => store.all().filter((record) => record.showId === showId);

  function upsertFromDetail({ showId, stream, shop, fallback, activeGiveaway }, at, scanId) {
    const show = stream ?? fallback ?? {};
    const legacy = store.getGiveaway(legacyKeyOf(showId));
    const previous = recordsForShow(showId);
    const showTitle = show.title ?? legacy?.showTitle ?? previous[0]?.showTitle ?? '';
    const tags = show.tags ?? legacy?.tags ?? previous[0]?.tags ?? [];
    // The shop feed contains all eligible listings; only the public auction feed identifies the running round.
    const giveaways = extractGiveaways(shop, showId, activeGiveaway);
    const live = isLiveStatus(show.status);
    const viewers = Number.isFinite(show.viewers) ? show.viewers : legacy?.viewers ?? previous[0]?.viewers ?? null;
    const common = {
      showId,
      url: show.url ?? legacy?.url ?? previous[0]?.url ?? `https://www.whatnot.com/live/${showId}`,
      seller: show.seller || legacy?.seller || previous[0]?.seller || '',
      showTitle,
      showStartTime: show.startTime ?? legacy?.showStartTime ?? previous[0]?.showStartTime ?? null,
      tags, viewers,
      viewersUpdatedAt: Number.isFinite(show.viewers)
        ? iso(at) : legacy?.viewersUpdatedAt ?? previous[0]?.viewersUpdatedAt ?? null,
      lastSeenAt: iso(at), lastUpdatedAt: iso(at), lastDetailCheckAt: iso(at), lastConfirmedScanId: scanId,
    };

    if (giveaways.length && live === true) {
      const activeIds = new Set();
      let created = 0;
      for (const giveaway of giveaways) {
        const id = giveawayKeyOf(showId, giveaway.id);
        activeIds.add(id);
        const existing = store.getGiveaway(id);
        const title = giveaway.title || 'Giveaway';
        const buyerAppreciation = Boolean(giveaway.buyerAppreciation);
        const category = buyerAppreciation ? CATEGORY.BAG : classifyGiveaway({ prize: title, description: giveaway.description });
        if (!existing?.active) created += 1;
        store.putGiveaway({
          ...(existing ?? {}),
          ...(legacy ? { entered: legacy.entered, hidden: legacy.hidden } : {}),
          ...common, id, giveawayId: giveaway.id,
          status: 'active', active: true, category, buyerAppreciation,
          prize: title.slice(0, 400), prizeDescription: String(giveaway.description ?? '').slice(0, 1200), prizeItems: [title], giveawayCount: 1,
          entryCount: Number.isFinite(activeGiveaway?.entryCount) ? activeGiveaway.entryCount : existing?.entryCount ?? null,
          verification: activeGiveaway?.source === 'active_listing_fallback' ? 'listing' : 'live-round',
          firstDiscoveredAt: existing?.firstDiscoveredAt ?? legacy?.firstDiscoveredAt ?? iso(at),
          endedAt: null,
        });
      }
      for (const old of previous) {
        if (!activeIds.has(old.id) && old.active) {
          store.putGiveaway({ ...old, ...common, active: false, status: 'ended', endedAt: iso(at) });
        }
      }
      if (legacy) store.deleteGiveaway(legacy.id);
      return { created };
    }

    for (const old of previous) {
      if (old.active) store.putGiveaway({ ...old, ...common, active: false, status: 'ended', endedAt: iso(at) });
    }
    if (legacy) store.deleteGiveaway(legacy.id);
    return { created: 0 };
  }

  function retireStale(at) {
    let retired = 0;
    const graceMs = cfg.endedGraceSeconds * 1000;
    for (const record of store.all()) {
      if (!record.active) continue;
      const lastConfirmed = Date.parse(record.lastDetailCheckAt ?? record.lastSeenAt ?? 0);
      if (!Number.isFinite(lastConfirmed) || at - lastConfirmed > graceMs) {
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
    const scanId = `${iso(startedAt)}:${(store.meta.scanCount ?? 0) + 1}`;
    const startRequests = provider.requests ?? 0;
    const meta = store.meta;
    try {
      const requestBudget = Math.max(2, cfg.maxRequestsPerScan);
      const collected = await collectCandidates(Math.max(1, Math.floor(requestBudget * cfg.discoveryShare)));
      const { candidates, failures: searchFailures, successfulQueries } = collected;
      if (successfulQueries === 0) {
        // Even if Whatnot search is temporarily unavailable, do not keep old
        // giveaway cards visible beyond their five-minute confirmation window.
        retireStale(now());
        const error = new Error('Whatnot discovery failed: every live-show search request failed.');
        error.code = 'DISCOVERY_UNAVAILABLE';
        throw error;
      }

      for (const show of candidates.values()) {
        for (const record of recordsForShow(show.id).filter((item) => item.active)) {
          const patch = {};
          if (Number.isFinite(show.viewers)) {
            patch.viewers = show.viewers;
            patch.viewersUpdatedAt = iso(now());
          }
          if (Object.keys(patch).length) store.putGiveaway({ ...record, ...patch });
        }
      }

      const records = store.all();
      const activeShows = new Set(records.filter((r) => r.active).map((r) => r.showId));
      const latestByShow = new Map();
      for (const record of records) {
        const current = latestByShow.get(record.showId);
        if (!current || Date.parse(record.lastDetailCheckAt ?? 0) < Date.parse(current.lastDetailCheckAt ?? 0)) {
          latestByShow.set(record.showId, record);
        }
      }
      const queueByShow = new Map();
      for (const show of candidates.values()) {
        if (!activeShows.has(show.id)) {
          const tracked = latestByShow.get(show.id);
          const age = (now() - Date.parse(tracked?.lastDetailCheckAt ?? 0)) / 1000;
          if (!tracked || age >= cfg.recheckNoGiveawaySeconds) {
            queueByShow.set(show.id, { showId: show.id, fallback: show, priority: tracked ? 2 : 1, lastDetailCheckAt: tracked?.lastDetailCheckAt ?? null });
          }
        }
      }
      const refreshByShow = new Map();
      for (const record of records.filter((r) => r.active)) {
        const age = (now() - Date.parse(record.lastDetailCheckAt ?? 0)) / 1000;
        if (age >= cfg.detailRefreshSeconds) {
          const current = refreshByShow.get(record.showId);
          if (!current || Date.parse(record.lastDetailCheckAt ?? 0) < Date.parse(current.lastDetailCheckAt ?? 0)) {
            refreshByShow.set(record.showId, record);
          }
        }
      }
      for (const showId of refreshByShow.keys()) {
        if (!queueByShow.has(showId)) {
          const record = refreshByShow.get(showId);
          // Migrate old combined show cards before spending the limited detail budget
          // on already-individual records.
          const priority = record?.id?.startsWith('show:') ? -1 : 0;
          queueByShow.set(showId, { showId, fallback: null, priority, lastDetailCheckAt: record?.lastDetailCheckAt ?? null });
        }
      }

      const queue = [...queueByShow.values()].sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return (Date.parse(a.lastDetailCheckAt ?? 0) || 0) - (Date.parse(b.lastDetailCheckAt ?? 0) || 0);
      });
      const used = (provider.requests ?? 0) - startRequests;
      const maxFetches = Math.min(cfg.maxDetailFetches, Math.floor(Math.max(0, requestBudget - used) / 2));
      // Bias the detail budget toward genuinely new rooms. Known active rooms
      // still get a rotating refresh allocation; older unconfirmed records are
      // expired by the five-minute rule instead of monopolizing every scan.
      const activeQueue = queue.filter((job) => job.priority <= 0);
      const discoveryQueue = queue.filter((job) => job.priority > 0);
      const activeSlots = Math.min(activeQueue.length, Math.ceil(maxFetches * 0.25));
      const jobs = [
        ...activeQueue.slice(0, activeSlots),
        ...discoveryQueue.slice(0, Math.max(0, maxFetches - activeSlots)),
      ];
      if (jobs.length < maxFetches) {
        jobs.push(...activeQueue.slice(activeSlots, activeSlots + maxFetches - jobs.length));
      }
      let newGiveaways = 0;
      let fetched = 0;
      let detailFailures = 0;
      for (const job of jobs) {
        try {
          const detail = await provider.getShow(job.showId);
          fetched += 1;
          const result = upsertFromDetail({
            showId: job.showId, stream: detail.stream, shop: detail.shop,
            activeGiveaway: detail.activeGiveaway, fallback: job.fallback,
          }, now(), scanId);
          newGiveaways += result?.created ?? 0;
        } catch (err) {
          detailFailures += 1;
          logger.warn?.(`[discovery] show ${job.showId} failed: ${err.message}`);
        }
      }

      // A scan may be partial, but each record has its own last successful
      // room-confirmation timestamp. Expire only records whose confirmation is
      // older than the grace period; a failed request does not refresh that
      // timestamp, and one unrelated failure must not keep stale cards forever.
      const partial = searchFailures.length > 0 || detailFailures > 0;
      const ended = retireStale(now());
      const warnings = [
        ...searchFailures.map((item) => `Search "${item.query}" failed: ${item.message}`),
        ...(detailFailures ? [`${detailFailures} live room detail request(s) failed.`] : []),
      ];
      const finishedAt = now();
      const totalRequests = (provider.requests ?? 0) - startRequests;
      Object.assign(stats, {
        lastRunAt: iso(finishedAt), lastRunMs: finishedAt - startedAt,
        lastRunRequests: totalRequests, lastRunError: null,
        lastRunCandidates: candidates.size, lastRunDetailFetches: fetched,
        lastRunNewGiveaways: newGiveaways, lastRunEnded: ended,
        lastRunSearchFailures: searchFailures.length, lastRunDetailFailures: detailFailures, lastRunPartial: partial,
      });
      store.updateMeta({
        lastScanAt: iso(finishedAt), lastScanOkAt: iso(finishedAt), lastScanError: null,
        scanCount: (meta.scanCount ?? 0) + 1, provider: provider.name ?? 'whatnot-graphql',
        lastRunRequests: totalRequests, lastRunCandidates: candidates.size,
        lastRunDetailFetches: fetched, lastRunSearchFailures: searchFailures.length,
        lastRunDetailFailures: detailFailures, lastScanWarning: warnings.length ? warnings.join(' ') : null,
      });
      return { ok: true, partial, warnings, requests: totalRequests, candidates: candidates.size, detailFetches: fetched, detailFailures, searchFailures: searchFailures.length, newGiveaways, ended, ms: stats.lastRunMs };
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