import { categoryRank } from './classify.js';

/**
 * Ranking is category-first, always.
 *   1. Buyer appreciation
 *   2. Gift cards
 *   3. Pokemon
 *   4. NeeDoh
 *   5. Everything else
 * Inside a category: lowest current viewer count first.
 * Ties: newest discovery first. Missing viewer counts sort last inside their
 * category because an unknown count must never outrank a known low count.
 */
export function compareGiveaways(a, b) {
  const cat = categoryRank(a.category) - categoryRank(b.category);
  if (cat !== 0) return cat;

  const av = Number.isFinite(a.viewers) ? a.viewers : null;
  const bv = Number.isFinite(b.viewers) ? b.viewers : null;
  if (av === null && bv !== null) return 1;
  if (av !== null && bv === null) return -1;
  if (av !== null && bv !== null && av !== bv) return av - bv;

  const at = Date.parse(a.firstDiscoveredAt ?? 0);
  const bt = Date.parse(b.firstDiscoveredAt ?? 0);
  if (at !== bt) return bt - at;

  return String(a.id).localeCompare(String(b.id));
}

export function sortGiveaways(list) {
  return [...list].sort(compareGiveaways);
}

export function groupByCategory(list) {
  const groups = new Map();
  for (const item of sortGiveaways(list)) {
    if (!groups.has(item.category)) groups.set(item.category, []);
    groups.get(item.category).push(item);
  }
  return groups;
}
