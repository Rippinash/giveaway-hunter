// One real request against Whatnot's public GraphQL surface, so a broken
// network or an upstream schema change is visible immediately.
import { createWhatnotProvider } from './providers/whatnot.js';

const provider = createWhatnotProvider({ minGap: 200 });
try {
  const r = await provider.searchLiveShows({ query: 'giveaway', pages: 1 });
  console.log(`OK - live shows returned: ${r.shows.length} of ${r.total} matching`);
  for (const s of r.shows.slice(0, 3)) console.log(`  ${s.viewers} viewers · ${s.seller} · ${s.title.slice(0, 60)}`);
  if (r.shows[0]) {
    const d = await provider.getShow(r.shows[0].id);
    const { extractGiveaways } = await import('./providers/whatnot.js');
    const g = extractGiveaways(d.shop);
    console.log(`Shop feed for "${r.shows[0].title.slice(0, 40)}": ${d.shop?.totalCount ?? 0} objects, ${g.length} giveaways`);
  }
  console.log(`Requests used: ${provider.requests}`);
} catch (err) {
  console.error(`FAILED: ${err.code ?? ''} ${err.message}`);
  process.exit(1);
}
