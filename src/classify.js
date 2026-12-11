// Deterministic prize classification. No AI, no guessing: pattern rules over
// the giveaway prize text, show title and show tags as returned by Whatnot.

export const CATEGORY = {
  BAG: 'bag',
  GIFTCARD: 'giftcard',
  POKEMON: 'pokemon',
  NEEDOH: 'needoh',
  OTHER: 'other',
};

// Exact priority order required by the product spec.
export const CATEGORY_ORDER = [
  CATEGORY.BAG,
  CATEGORY.GIFTCARD,
  CATEGORY.POKEMON,
  CATEGORY.NEEDOH,
  CATEGORY.OTHER,
];

export const CATEGORY_LABEL = {
  [CATEGORY.BAG]: 'Buyer Appreciation',
  [CATEGORY.GIFTCARD]: 'Gift Cards',
  [CATEGORY.POKEMON]: 'Pokémon',
  [CATEGORY.NEEDOH]: 'NeeDoh',
  [CATEGORY.OTHER]: 'Other Giveaways',
};

export const CATEGORY_SHORT = {
  [CATEGORY.BAG]: 'BAG',
  [CATEGORY.GIFTCARD]: 'Gift Card',
  [CATEGORY.POKEMON]: 'Pokémon',
  [CATEGORY.NEEDOH]: 'NeeDoh',
  [CATEGORY.OTHER]: 'Other',
};

export function categoryRank(category) {
  const i = CATEGORY_ORDER.indexOf(category);
  return i === -1 ? CATEGORY_ORDER.length : i;
}

export function normalizeText(input) {
  return String(input ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // pokemon accents
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// Buyer appreciation / buyer giveaway. Deliberately phrase-based so a plain
// "bag" (e.g. "goodie bag") never matches.
const BAG_PATTERNS = [
  /\bbuyers?'?s?\s+appreciation\b/,
  /\bappreciation\s+giveaways?\b/,
  /\bbuyers?\s+giveaways?\b/,
  // Whatnot sellers spell these phonetically: givvy, givy, givey.
  /\b(?:z\s?)?buyers?\s+(?:givvy|givy|givey)\b/,
  /\bbuyer\s+app\b/,
  /\bbag\s+giveaways?\b/,
  /\bbag\s+prize\b/,
  /\bb\.\s?a\.\s?g\.?\b/,
];

const GIFTCARD_PATTERNS = [
  /\bgift\s?cards?\b/,
  /\bgiftcards?\b/,
  /\bgift\s+certificates?\b/,
  /\bgift\s+certs?\b/,
  /\bvisa\s+(?:gift\s?card|card)\b/,
  /\bmastercard\s+(?:gift\s?card|card)\b/,
  /\bamazon\s+(?:gift\s?card|card)\b/,
  /\bapple\s+(?:gift\s?card|card)\b/,
  /\btarget\s+(?:gift\s?card|card)\b/,
  /\bwalmart\s+(?:gift\s?card|card)\b/,
  /\bstarbucks\s+(?:gift\s?card|card)\b/,
];

// Pokemon covers sealed product, singles, slabs and graded cards.
const POKEMON_PATTERNS = [
  /\bpoke\s?mon\b/,
  /\btcg\b/,
  /\betbs?\b/,
  /\belite\s+trainer\s+box(?:es)?\b/,
  /\btrainer\s+box(?:es)?\b/,
  /\bbooster\s+box(?:es)?\b/,
  /\bbooster\s+bundle(?:s)?\b/,
  /\bbooster\s+pack(?:s)?\b/,
  /\bcollection\s+box(?:es)?\b/,
  /\bultra\s+premium\s+collection\b/,
  /\bpremium\s+collection\b/,
  /\btins?\b.*\bpoke\s?mon\b/,
  /\bpoke\s?mon\b.*\btins?\b/,
  /\bslabs?\b/,
  /\bpsa\s?\d*/,
  /\bcgc\s?\d*/,
  /\bbgs\s?\d*/,
  /\bgraded\s+(?:card|cards|poke)/,
  /\billustration\s+rare(?:s)?\b/,
  /\bspecial\s+illustration\s+rare(?:s)?\b/,
  /\balt(?:ernate)?\s+art(?:s)?\b/,
  /\bfull\s?art(?:s)?\b/,
  /\bcharizard\b/,
  /\bpikachu\b/,
  /\bumbreon\b/,
  /\beevee\b/,
  /\bmewtwo?\b/,
  /\brayquaza\b/,
  /\bgiratina\b/,
  /\blugia\b/,
  /\bgengar\b/,
  /\bblastoise\b/,
  /\bvenusaur\b/,
  /\bsnorlax\b/,
  /\bgyarados\b/,
  /\bmagikarp\b/,
  /\bpsyduck\b/,
  /\bdestined\s+rivals\b/,
  /\bsurging\s+sparks\b/,
  /\bprismatic\s+evolutions?\b/,
  /\bevolving\s+skies\b/,
  /\bcrown\s+zenith\b/,
  /\bhidden\s+fates\b/,
  /\bstellar\s+crown\b/,
  /\bjourney\s+together\b/,
  /\bpaldean\s+fates\b/,
  /\bobsidian\s+flames\b/,
  /\bpoke\s?mon\s+(?:card|cards|single|singles|product|products|prize)\b/,
];

const NEEDOH_PATTERNS = [
  /\bnee\s?-?\s?doh\b/,
  /\bneedoh\b/,
];

function matchesAny(text, patterns) {
  return patterns.some((re) => re.test(text));
}

export function detectFlags(text) {
  const t = normalizeText(text);
  return {
    bag: matchesAny(t, BAG_PATTERNS),
    giftcard: matchesAny(t, GIFTCARD_PATTERNS),
    pokemon: matchesAny(t, POKEMON_PATTERNS),
    needoh: matchesAny(t, NEEDOH_PATTERNS),
  };
}

/**
 * Classify a giveaway using its prize text plus show title and tags.
 * Returns one of the CATEGORY values, following the required priority order:
 * buyer appreciation > gift card > Pokemon > NeeDoh > other.
 */
export function classifyGiveaway({ prize, showTitle, tags } = {}) {
  const haystack = [
    ...(Array.isArray(prize) ? prize : [prize].filter(Boolean)),
    showTitle,
    ...(Array.isArray(tags) ? tags : []),
  ]
    .filter(Boolean)
    .join(' | ');

  const flags = detectFlags(haystack);
  if (flags.bag) return CATEGORY.BAG;
  if (flags.giftcard) return CATEGORY.GIFTCARD;
  if (flags.pokemon) return CATEGORY.POKEMON;
  if (flags.needoh) return CATEGORY.NEEDOH;
  return CATEGORY.OTHER;
}
