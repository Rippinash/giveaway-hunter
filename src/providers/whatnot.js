// Whatnot public GraphQL client.
//
// Whatnot's web app reads public browse data from
// https://www.whatnot.com/services/graphql/ with no login, no cookies and no
// API key. This client uses only that public, signed-out surface: live show
// listings with viewer counts and a show's public shop feed. It never sends a
// Whatnot password, session cookie or token, and it never performs any action
// on a Whatnot account (no entry, bid, purchase or message).
//
// Zero cost, no quotas: that is what makes fully free continuous monitoring
// possible without a paid data provider.

const ENDPOINT = 'https://www.whatnot.com/services/graphql/';
const ORIGIN = 'https://www.whatnot.com';

const HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json',
  Origin: ORIGIN,
  Referer: `${ORIGIN}/`,
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const LS = `
fragment LS on LiveStream {
  id title status startTime endTime activeViewers
  tags { label name }
  livestreamCategories { label name }
  user { username }
}`;

const SEARCH_LIVE = `
query SearchLive($query: String!, $first: Int, $after: String) {
  search(query: $query, vertical: LIVESTREAM) {
    id
    objects(first: $first, after: $after) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges { node { __typename ... on FeedEntity { object { __typename ... on LiveStream { ...LS } } } } }
    }
  }
}
${LS}`;

const FEED_LIVE = `
query FeedLive($id: ID!, $first: Int) {
  feed: getFeedFromOnboardingOption(id: $id) {
    id
    title
    objects(first: $first) {
      totalCount
      edges { node { __typename ... on FeedEntity { object { __typename ... on LiveStream { ...LS } } } ... on Section { contents { edges { node { __typename ... on LiveStream { ...LS } } } } } } }
    }
  }
}
${LS}`;

const GIVEAWAY_FIELDS = `
  ... on ListingNode {
    id
    title
    transactionType
    publicStatus
    activeLivestreamId
    transactionProps { giveaway { buyerAppreciation onlyFollowers onlyDomestic } }
    user { username }
  }
  ... on GiveawayNode {
    id
    eligibilityType
    credit { amount { amount currency } }
  }`;

const LIVE_SHOP = `
query LiveShop($liveId: ID!, $first: Int) {
  liveShop(liveId: $liveId) {
    feed {
      objects(first: $first) {
        totalCount
        pageInfo { hasNextPage endCursor }
        edges {
          node {
            __typename
            ... on Section {
              sectionType
              title
              contents {
                totalCount
                edges { node { __typename ${GIVEAWAY_FIELDS} } }
              }
            }
            ... on FeedEntity {
              object { __typename ${GIVEAWAY_FIELDS} }
            }
          }
        }
      }
    }
  }
}`;

const LIVE_SHOP_WITH_PRODUCT_ID = LIVE_SHOP.replace(
  '... on ListingNode {\n    id\n    title',
  '... on ListingNode {\n    id\n    productId\n    title',
);

// Some Whatnot listing schemas expose the listing lifecycle separately from
// publicStatus. RUNNING is the useful signal that the giveaway has actually
// started; ACTIVE alone only means the listing is published.
const LIVE_SHOP_WITH_STATUS = LIVE_SHOP_WITH_PRODUCT_ID.replace(
  '    title\n    transactionType',
  '    title\n    description\n    status\n    transactionType',
);

const LIVESTREAM_BY_ID = `
query LivestreamById($id: ID!) {
  liveStream(id: $id) {
    ...LS
    description
  }
}
${LS}`;


const PUBLIC_AUCTION_SOCKET = 'wss://www.whatnot.com/services/auction/socket/websocket?vsn=2.0.0&client_type=web&client_layer=nextjs&locale=en-US';

function comparableGlobalId(value) {
  const raw = String(value ?? '');
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    if (/^[A-Za-z]+:/.test(decoded)) return decoded.slice(decoded.indexOf(':') + 1);
  } catch {}
  return raw;
}

function sameWhatnotId(a, b) {
  if (a == null || b == null) return false;
  return String(a) === String(b) || comparableGlobalId(a) === comparableGlobalId(b);
}

// The shop feed describes listings, not the giveaway round currently running.
// Join Whatnot's public auction topic and read the live round from its snapshot
// (or from a giveaway_started event received immediately after joining).
export async function readActiveGiveaway(showId, {
  WebSocketImpl = globalThis.WebSocket,
  timeoutMs = 2200,
  logger = console,
} = {}) {
  if (!WebSocketImpl || !/^[a-f0-9-]{36}$/i.test(String(showId))) return null;
  return new Promise((resolve) => {
    const topic = `public_auction:${showId}`;
    const joinRef = '1';
    let socket;
    let timer;
    let finished = false;
    const finish = (value, reason = 'finished') => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      logger.info?.(`[auction-ws] ${showId}: ${reason}; active=${Boolean(value?.productId || value?.listingId)}`);
      try { socket?.close(); } catch {}
      resolve(value?.productId || value?.listingId ? value : null);
    };
    timer = setTimeout(() => finish(null, 'timeout'), timeoutMs);
    try {
      socket = new WebSocketImpl(PUBLIC_AUCTION_SOCKET);
      socket.onopen = () => {
        logger.info?.(`[auction-ws] ${showId}: socket opened; joining topic`);
        try { socket.send(JSON.stringify([joinRef, joinRef, topic, 'phx_join', {}])); }
        catch { finish(null, 'join_send_error'); }
      };
      socket.onmessage = (event) => {
        let frame;
        try {
          const raw = typeof event.data === 'string'
            ? event.data
            : Buffer.isBuffer(event.data) ? event.data.toString('utf8') : String(event.data);
          frame = JSON.parse(raw);
        } catch { return; }
        if (!Array.isArray(frame) || frame.length !== 5 || frame[2] !== topic) return;
        const type = frame[3];
        const payload = frame[4] ?? {};
        if (type === 'phx_reply' && frame[1] === joinRef) {
          const productId = payload.response?.livestream?.activeGiveawayLiveProductId;
          const replyDetail = JSON.stringify(payload.response ?? payload).slice(0, 1200);
          logger.info?.(`[auction-ws] ${showId}: join reply status=${payload.status ?? 'missing'} activeProductId=${Boolean(productId)} detail=${replyDetail}`);
          if (payload.status === 'ok' && productId) finish({ productId: String(productId), source: 'livestream_snapshot' }, 'snapshot');
          else if (payload.status !== 'ok') finish(null, 'join_rejected');
          return;
        }
        if (type === 'phx_error' || type === 'phx_close') {
          finish(null, type);
          return;
        }
        if (type === 'giveaway_started') {
          const product = payload.product ?? {};
          if (product.id || product.listingId) {
            finish({
              productId: product.id ? String(product.id) : null,
              listingId: product.listingId ? String(product.listingId) : null,
              source: 'giveaway_started',
            });
          }
          return;
        }
        if (type === 'giveaway_entry_count_updated') {
          // Whatnot sends the active giveaway's product ID with entry-count
          // updates. This can identify a giveaway that was already running
          // before this short-lived scan joined the room.
          const productId = payload.productId ?? payload.product?.id ?? payload.giveaway?.productId;
          if (productId != null && String(productId)) {
            finish({
              productId: String(productId),
              source: 'giveaway_entry_count_updated',
              entryCount: Number.isFinite(Number(payload.entryCount)) ? Number(payload.entryCount) : null,
            }, 'entry_count_update');
          }
          return;
        }
        if (type === 'giveaway_won') finish(null);
      };
      socket.onerror = () => finish(null, 'socket_error');
      socket.onclose = (event) => { if (!finished) finish(null, `socket_closed_${event?.code ?? 'unknown'}`); };
    } catch {
      finish(null, 'socket_constructor_error');
    }
  });
}

let lastRequestAt = 0;
let minGapMs = 120;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export class ProviderError extends Error {
  constructor(message, { status = 0, retryable = false, code = 'PROVIDER_ERROR' } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.retryable = retryable;
    this.code = code;
  }
}

async function throttle() {
  const wait = lastRequestAt + minGapMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

export function createWhatnotProvider({ fetchImpl = globalThis.fetch, endpoint = ENDPOINT, maxRetries = 3, logger = console, minGap = 120 } = {}) {
  minGapMs = minGap;
  let requests = 0;

  async function gql(query, variables = {}) {
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      await throttle();
      let res;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: HEADERS,
          body: JSON.stringify({ query, variables }),
        });
      } catch (err) {
        lastError = new ProviderError(`network error: ${err.message}`, { retryable: true, code: 'NETWORK' });
        if (attempt < maxRetries) { await sleep(600 * 2 ** attempt); continue; }
        throw lastError;
      }

      if (res.status === 429 || res.status >= 500) {
        lastError = new ProviderError(`Whatnot ${res.status}`, { status: res.status, retryable: true, code: 'UPSTREAM' });
        if (attempt < maxRetries) {
          const retryAfter = Number.parseInt(res.headers?.get?.('retry-after') ?? '', 10);
          await sleep(Number.isFinite(retryAfter) ? retryAfter * 1000 : 800 * 2 ** attempt);
          continue;
        }
        throw lastError;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ProviderError(`Whatnot ${res.status}: ${text.slice(0, 160)}`, { status: res.status, code: 'BAD_RESPONSE' });
      }

      const json = await res.json().catch(() => null);
      if (json?.errors?.length) {
        const message = json.errors.map((e) => e.message).join('; ').slice(0, 300);
        // A schema change surfaces here instead of turning into silent empty data.
        throw new ProviderError(`GraphQL error: ${message}`, { code: 'GRAPHQL', retryable: false });
      }
      requests += 1;
      return json?.data ?? {};
    }
    throw lastError;
  }

  function collectStreams(objects) {
    const out = [];
    const edges = objects?.edges ?? [];
    for (const edge of edges) {
      const node = edge?.node;
      if (!node) continue;
      if (node.__typename === 'LiveStream') out.push(normalizeLiveStream(node));
      else if (node.__typename === 'FeedEntity' && node.object?.__typename === 'LiveStream') out.push(normalizeLiveStream(node.object));
      else if (node.__typename === 'Section') {
        for (const inner of node?.contents?.edges ?? []) {
          const n = inner?.node;
          if (n?.__typename === 'LiveStream') out.push(normalizeLiveStream(n));
          else if (n?.__typename === 'FeedEntity' && n.object?.__typename === 'LiveStream') out.push(normalizeLiveStream(n.object));
        }
      }
    }
    return out.filter(Boolean);
  }

  async function searchPage(query, first, after) {
    const data = await gql(SEARCH_LIVE, { query, first, after: after ?? null });
    const objects = data?.search?.objects;
    return {
      shows: collectStreams(objects),
      total: objects?.totalCount ?? 0,
      endCursor: objects?.pageInfo?.endCursor ?? null,
      hasNextPage: Boolean(objects?.pageInfo?.hasNextPage),
    };
  }

  return {
    name: 'whatnot-graphql',
    get requests() { return requests; },
    /**
     * Live shows for a keyword. Whatnot returns 24 per page; paginate with the
     * cursor so coverage is not capped at one page.
     */
    async searchLiveShows({ query, first = 24, pages = 1, after = null }) {
      const all = [];
      let cursor = after;
      let total = 0;
      let pagesFetched = 0;
      let hasNextPage = false;
      for (let i = 0; i < Math.max(1, pages); i += 1) {
        const page = await searchPage(query, first, cursor);
        pagesFetched += 1;
        total = page.total || total;
        hasNextPage = page.hasNextPage;
        all.push(...page.shows);
        if (!page.hasNextPage || !page.endCursor) break;
        cursor = page.endCursor;
      }
      const seen = new Set();
      const shows = all.filter((s) => (seen.has(s.id) ? false : seen.add(s.id)));
      return { shows, total, pagesFetched, endCursor: cursor, hasNextPage };
    },
    async liveShowsForFeed({ id, first = 24 }) {
      const data = await gql(FEED_LIVE, { id, first });
      const objects = data?.feed?.objects;
      return { shows: collectStreams(objects), total: objects?.totalCount ?? 0, title: data?.feed?.title ?? null };
    },
    /**
     * One show: its public shop feed (giveaways included) plus its live status
     * and viewer count. Two cheap public reads, no account involved.
     */
    async getShow(id) {
      const [shop, meta] = await Promise.all([
        (async () => {
          try {
            return await gql(LIVE_SHOP_WITH_STATUS, { liveId: id, first: 24 });
          } catch (err) {
            if (err?.code !== 'GRAPHQL') throw err;
            logger.warn?.(`[whatnot] Listing status fields unavailable; retrying productId query: ${err.message}`);
            try {
              return await gql(LIVE_SHOP_WITH_PRODUCT_ID, { liveId: id, first: 24 });
            } catch (legacyErr) {
              if (legacyErr?.code !== 'GRAPHQL') throw legacyErr;
              logger.warn?.(`[whatnot] Listing productId unavailable; retrying base shop query: ${legacyErr.message}`);
              return gql(LIVE_SHOP, { liveId: id, first: 24 });
            }
          }
        })(),
        gql(LIVESTREAM_BY_ID, { id }).catch(() => ({})),
      ]);
      const stream = meta?.liveStream ? normalizeLiveStream(meta.liveStream) : null;
      const shopFeed = shop?.liveShop?.feed?.objects ?? null;
      const listedGiveaways = extractGiveaways(shopFeed, id);
      logger.info?.(`[whatnot] show ${id}: eligible shop giveaways=${listedGiveaways.length}; with productId=${listedGiveaways.filter((g) => g.productId).length}`);
      // Prefer an explicit RUNNING listing status. If the schema does not
      // expose it, accept only an exact product/listing ID from the live
      // auction feed. Never promote the first published listing to a live round.
      const runningListing = listedGiveaways.find((item) => item.status === 'RUNNING');
      let activeGiveaway = runningListing
        ? {
            productId: runningListing.productId || runningListing.id,
            listingId: runningListing.id,
            source: 'running_listing_status',
          }
        : null;
      if (!activeGiveaway && listedGiveaways.length) {
        activeGiveaway = await readActiveGiveaway(id, { logger });
      }
      return { stream, shop: shopFeed, activeGiveaway };
    },
  };
}

export function normalizeLiveStream(node) {
  if (!node?.id) return null;
  const tags = (node.tags ?? []).map((t) => t?.label ?? t?.name ?? '').filter(Boolean);
  const categories = (node.livestreamCategories ?? []).map((c) => c?.label ?? c?.name ?? '').filter(Boolean);
  return {
    id: String(node.id),
    url: `${ORIGIN}/live/${node.id}`,
    title: node.title ?? '',
    status: node.status ?? '',
    startTime: node.startTime ?? null,
    endTime: node.endTime ?? null,
    viewers: Number.isFinite(node.activeViewers) ? node.activeViewers : null,
    tags: [...new Set([...tags, ...categories])],
    seller: node.user?.username ?? '',
    categories,
  };
}

function giveawayFromListing(node, showId) {
  if (!node?.id) return null;
  const isGiveaway = String(node.transactionType ?? '').toUpperCase() === 'GIVEAWAY';
  if (!isGiveaway) return null;
  // Only accept a published, active giveaway listing explicitly attached to
  // this live show. The live shop can also expose seller-store inventory.
  if (String(node.publicStatus ?? '').toUpperCase() !== 'ACTIVE') return null;
  if (String(node.activeLivestreamId ?? '') !== String(showId)) return null;
  const props = node.transactionProps?.giveaway ?? {};
  return {
    id: String(node.id),
    productId: node.productId == null ? null : String(node.productId),
    title: String(node.title ?? '').trim(),
    description: String(node.description ?? '').trim(),
    status: String(node.status ?? '').trim().toUpperCase(),
    kind: 'listing',
    buyerAppreciation: Boolean(props.buyerAppreciation),
    onlyFollowers: Boolean(props.onlyFollowers),
    onlyDomestic: Boolean(props.onlyDomestic),
    credit: null,
  };
}

function giveawayFromNode(node) {
  if (!node?.id) return null;
  const amount = node.credit?.amount ?? null;
  const label = amount ? `${amount.amount} ${amount.currency} store credit` : 'Store credit giveaway';
  return {
    id: String(node.id),
    title: label,
    kind: 'credit',
    buyerAppreciation: false,
    onlyFollowers: false,
    onlyDomestic: false,
    eligibilityType: node.eligibilityType ?? null,
    credit: amount,
  };
}

/**
 * Extract every giveaway from a show's public shop feed. Whatnot publishes
 * giveaways either as listings with transactionType GIVEAWAY (the prize title
 * is the listing title) or as credit giveaways in a giveaways section.
 */
export function extractGiveaways(shopFeed, showId, activeGiveaway) {
  const found = [];
  const consider = (node, allowCredit = false) => {
    if (!node) return;
    if (node.__typename === 'ListingNode') {
      const g = giveawayFromListing(node, showId);
      if (g) found.push(g);
    } else if (node.__typename === 'GiveawayNode' && allowCredit) {
      const g = giveawayFromNode(node);
      if (g) found.push(g);
    }
  };

  for (const edge of shopFeed?.edges ?? []) {
    const node = edge?.node;
    if (!node) continue;
    if (node.__typename === 'Section') {
      const sectionLabel = `${node.sectionType ?? ''} ${node.title ?? ''}`.toUpperCase();
      const allowCredit = sectionLabel.includes('GIVEAWAY');
      for (const inner of node?.contents?.edges ?? []) consider(inner?.node, allowCredit);
    } else if (node.__typename === 'FeedEntity') {
      consider(node.object);
    } else {
      consider(node);
    }
  }

  const seen = new Set();
  const unique = found.filter((g) => {
    if (!g.id || seen.has(g.id)) return false;
    seen.add(g.id);
    return true;
  });
  // Without a third argument this function only inventories possible listings
  // for diagnostics. Discovery always supplies the public-feed active round.
  if (activeGiveaway === undefined) return unique;
  // Fail closed: a missing/unmatched live round means no active giveaway card.
  if (!activeGiveaway?.productId && !activeGiveaway?.listingId) return [];
  const activeIds = [activeGiveaway.productId, activeGiveaway.listingId].filter(Boolean);
  return unique.filter((g) => activeIds.some((activeId) =>
    sameWhatnotId(g.id, activeId) || sameWhatnotId(g.productId, activeId)
  ));
}

