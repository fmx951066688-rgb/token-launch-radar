// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// the rankable pre-token protocols the watchlist does not name: the early rows the radar exists
// to find. Rankable means no token on record and not a bridge, wrapped or staked product, an
// exchange, or a versioned pool; the watchlist itself is never filtered, so its coverage is
// unconditional. A protocol counts as pre-token when its index entry records no token (no market
// cap, no CoinGecko id, no symbol); the snapshot's live-token protocols are kept apart and shown
// as the market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures:
//
//   category_multiple = the median market-cap / TVL of the protocol's own category, taken over the
//                       snapshot's tokenized protocols; a category with fewer than 3 tokenized
//                       members falls back to the global median over all tokenized protocols.
//                       Either way the multiple is clamped to [0.05, 0.80].
//   base       = tvl_usd x category_multiple
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x (0.7 when growth is up, 0.4 when it is down)
//                A rising week is a stronger signal than a falling one, so the weight is asymmetric.
//   maturity   = 0.5 + min(age_days, 1460) / 1460 x 0.75   (age_days unknown: 365)
//                Four years without a token is the top of the scale; the range 0.5..1.25 lets the
//                time a protocol has run tokenless genuinely separate the rows.
//   breadth    = 1 + min(max(chains - 1, 0), 5) x 0.03    (multi-chain reach, from the snapshot's own chains list)
//   implied    = max(1, round(base x growthMult x maturity x breadth))
//
// radar-3 changes vs radar-2: the single 0.25 base multiple is replaced by the category multiples
// above (a flat multiple overvalued Liquid Staking and undervalued Dexs and RWA); growth is
// asymmetric (0.7 up, 0.4 down); maturity widens to 0.5..1.25 over 1460 days; breadth pays 0.03
// per extra chain up to 5; the early radar takes up to 300 rows of the rankable pre-token
// protocols the watchlist does not name, by TVL, and is no longer cut off at the watchlist
// floor, because 63 rankable pre-token protocols sit above that floor without being named on
// it. Rankable means no token on record and not a bridge, wrapped or staked product, an
// exchange, or a versioned pool, so the board never ranks a protocol that almost certainly
// cannot launch a token of its own. The model is checked against the market in `calibrate`, which
// scores the snapshot's tokenized protocols with this same model and compares the answers with
// their real market caps. No protocol name is ever special-cased: the same function scores every row.
//
// The constants are the house model's, stated in the dashboard and changeable in the model sandbox. No
// protocol name is ever special-cased: the same function scores every row.

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelParams {
  category_min_samples: number;
  category_multiple_floor: number;
  category_multiple_cap: number;
  growth_weight_up: number;
  growth_weight_down: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_cap_chains: number;
}

export const HOUSE_MODEL: ModelParams = {
  category_min_samples: 3,
  category_multiple_floor: 0.05,
  category_multiple_cap: 0.8,
  growth_weight_up: 0.7,
  growth_weight_down: 0.4,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.5,
  maturity_range: 0.75,
  maturity_days: 1460,
  unknown_age_days: 365,
  breadth_per_chain: 0.03,
  breadth_cap_chains: 5,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_LABEL = 'radar-3';

/** How many rankable pre-token protocols beyond the watchlist the early radar carries, by TVL. */
export const EARLY_LIMIT = 300;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_LIMIT = 32;

/** One millisecond in a day, for turning listed dates into an age in days. */
const MS_PER_DAY = 86_400_000;

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface ProtocolEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface SealedSnapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolEntry[];
  watchlist: string[];
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface PlanStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardEntry {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface DashboardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** The out-of-sample check: this same model scored the tokenized protocols it never ranks. */
export interface Calibration {
  sample_size: number;
  median_ratio: number;
  within_2x: number;
  within_2x_share: number;
}

/** Everything the dashboard needs: the board, the live set, the model it runs, and its check. */
export interface DashboardData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelParams;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  calibration: Calibration;
  multiples: CategoryMultiples;
  rows: DashboardRow[];
  live: LiveEntry[];
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardCounts {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotShapeError';
  }
}

/** Round to four decimals, for the multipliers the board carries. */
function roundTo4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** Order two slugs alphabetically, for the ties the ranking breaks by slug. */
function compareSlugs(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A finite number, else `fallback`. */
function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The middle value of a sorted list, or null when the list is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Keep a multiple inside the house band, so one wild category cannot set the board's scale. */
function clampMultiple(value: number, params: ModelParams): number {
  return Math.min(params.category_multiple_cap, Math.max(params.category_multiple_floor, value));
}

/** The category multiples the snapshot itself implies, and the global fallback behind them. */
export interface CategoryMultiples {
  global: number;
  by_category: Record<string, number>;
  samples: number;
  samples_by_category: Record<string, number>;
}

/**
 * Every tokenized protocol's market-cap / TVL, grouped by its own category. A category with at
 * least `category_min_samples` members keeps its own median; the rest fall back to the global
 * median over all tokenized protocols. Both are clamped to the house band. Nothing here names a
 * protocol: the table is a pure function of the snapshot's numbers.
 */
export function categoryMultiples(snapshot: SealedSnapshot, params: ModelParams = HOUSE_MODEL): CategoryMultiples {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const entry of snapshot.protocols) {
    if (entry.mcap_usd === null || entry.tvl_usd <= 0) continue;
    const ratio = entry.mcap_usd / entry.tvl_usd;
    all.push(ratio);
    const key = entry.category ?? '';
    const bucket = byCategory.get(key);
    if (bucket === undefined) byCategory.set(key, [ratio]);
    else bucket.push(ratio);
  }
  const globalMedian = median(all);
  const global = clampMultiple(globalMedian ?? 0.25, params);
  const table: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (const [category, ratios] of byCategory) {
    if (category === '') continue;
    counts[category] = ratios.length;
    if (ratios.length < params.category_min_samples) continue;
    const own = median(ratios);
    if (own !== null) table[category] = clampMultiple(own, params);
  }
  return { global, by_category: table, samples: all.length, samples_by_category: counts };
}

/** The multiple one category scores with: its own median, or the global median when it has too few samples. */
export function multipleFor(category: string | null, multiples: CategoryMultiples): number {
  if (category !== null && Object.prototype.hasOwnProperty.call(multiples.by_category, category)) {
    return multiples.by_category[category]!;
  }
  return multiples.global;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function daysListed(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${asOf}T00:00:00Z`);
  const end = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((start - end) / MS_PER_DAY));
}

/** The multipliers and the implied value one protocol gets under `params` and the snapshot's own multiples. */
export function scoreProtocol(
  entry: ProtocolEntry,
  asOf: string,
  params: ModelParams,
  multiples: CategoryMultiples,
): { implied: number; categoryMultiple: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = daysListed(asOf, entry.listed_at);
  const categoryMultiple = multipleFor(entry.category, multiples);
  const rawGrowth = asFiniteNumber(entry.change_7d, 0);
  const clampedGrowth = Math.min(params.growth_cap, Math.max(params.growth_floor, rawGrowth));
  const weight = clampedGrowth >= 0 ? params.growth_weight_up : params.growth_weight_down;
  const growthFactor = 1 + (clampedGrowth / 100) * weight;
  const ageUsed = age ?? params.unknown_age_days;
  const cappedAge = Math.min(Math.max(ageUsed, 0), params.maturity_days);
  const maturityFactor = params.maturity_floor + (cappedAge / params.maturity_days) * params.maturity_range;
  const extraChains = Math.min(Math.max(entry.chains.length - 1, 0), params.breadth_cap_chains);
  const breadthFactor = 1 + extraChains * params.breadth_per_chain;
  const baseValue = entry.tvl_usd * categoryMultiple;
  const implied = Math.max(1, Math.round(baseValue * growthFactor * maturityFactor * breadthFactor));
  return { implied, categoryMultiple, growthPct: clampedGrowth, growthMult: growthFactor, maturityMult: maturityFactor, breadthMult: breadthFactor, age };
}

/** Whether a protocol records no token at all. */
export function hasNoToken(entry: ProtocolEntry): boolean {
  return entry.mcap_usd === null && entry.gecko_id === null && entry.symbol === null;
}

/**
 * Categories the early radar never carries: bridges move value between chains instead of
 * holding a protocol of their own, and liquid staking, liquid restaking and restaked BTC are
 * wrapped or staked forms of an asset that already trades, so none of them can plausibly launch
 * a token of its own. This is the same exclusion the snapshot's watchlist applies, and it
 * touches only the early set: the watchlist rows are added without this filter.
 */
const EXCLUDED_EARLY_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** Whether a protocol is one the early radar may rank: pre-token, not an exchange, not a versioned pool, and not a bridge or a wrapped or staked product. */
export function canRank(entry: ProtocolEntry): boolean {
  return hasNoToken(entry) && entry.category !== 'CEX' && !VERSION_SUFFIX.test(entry.name) && (entry.category === null || !EXCLUDED_EARLY_CATEGORIES.has(entry.category));
}

/** The snapshot's protocol by slug. */
function indexBySlug(entries: ProtocolEntry[]): Map<string, ProtocolEntry> {
  const bySlug = new Map<string, ProtocolEntry>();
  for (const entry of entries) bySlug.set(entry.slug, entry);
  return bySlug;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function rankBoard(snapshot: SealedSnapshot, params: ModelParams = HOUSE_MODEL, multiples: CategoryMultiples = categoryMultiples(snapshot, params)): BoardEntry[] {
  const index = indexBySlug(snapshot.protocols);
  const chosen = new Map<string, ProtocolEntry>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const entry = index.get(slug);
    if (entry !== undefined) chosen.set(slug, entry);
  }
  // The early radar: every rankable pre-token protocol the watchlist does not name, by TVL, capped
  // at EARLY_LIMIT. Rankable means no token on record and not a bridge, wrapped or staked product,
  // an exchange, or a versioned pool; the old radar stopped at the watchlist floor, but 63 rankable
  // pre-token protocols sit above that floor without being named on it, so the floor alone would
  // leave a third of the universe unscored. Never a replacement for a watchlist row: a chosen
  // protocol stays chosen, and the watchlist itself is never filtered by this rule.
  const candidates = snapshot.protocols.filter((entry) => !chosen.has(entry.slug) && canRank(entry));
  candidates.sort((a, b) => b.tvl_usd - a.tvl_usd || compareSlugs(a.slug, b.slug));
  for (const entry of candidates.slice(0, EARLY_LIMIT)) chosen.set(entry.slug, entry);

  const scored = [...chosen.values()].map((entry) => {
    const scoredEntry = scoreProtocol(entry, snapshot.as_of, params, multiples);
    return { entry, ...scoredEntry };
  });
  scored.sort((a, b) => b.implied - a.implied || compareSlugs(a.entry.slug, b.entry.slug));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.entry.slug,
    name: s.entry.name,
    category: s.entry.category,
    chains: s.entry.chains,
    tvl_usd: s.entry.tvl_usd,
    change_7d: s.entry.change_7d,
    mcap_usd: s.entry.mcap_usd,
    listed_at: s.entry.listed_at,
    gecko_id: s.entry.gecko_id,
    symbol: s.entry.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      // Full precision, not rounded: the dashboard recomputes this row from the same number, and
      // even a four-decimal rounding would move a billion-dollar row by thousands of dollars.
      category_multiple: s.categoryMultiple,
      growth_pct: s.growthPct,
      growth_multiplier: roundTo4(s.growthMult),
      maturity_multiplier: roundTo4(s.maturityMult),
      breadth_multiplier: roundTo4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: buildFarmPlan(s.entry, s.age).map(renderStep),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function renderStep(step: PlanStep): string {
  let rendered = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (rendered.length > 600) rendered = `${rendered.slice(0, 596)}...`;
  if (rendered.length < 20) rendered = `${rendered} Hold the position and check the protocol's own page.`;
  return rendered;
}

/** The first chain a protocol names, or a neutral phrase. */
function primaryChain(entry: ProtocolEntry): string {
  return entry.chains.length > 0 ? entry.chains[0]! : 'its main chain';
}

/** TVL tiers and the stake each one calls for, richest first. */
const STAKE_TIERS: Array<[number, number]> = [
  [10_000_000_000, 400],
  [5_000_000_000, 250],
  [1_000_000_000, 150],
  [100_000_000, 100],
];

/** How much capital one farm position needs, from the protocol's own TVL. */
function stakeFor(entry: ProtocolEntry): number {
  for (const [floor, stake] of STAKE_TIERS) {
    if (entry.tvl_usd >= floor) return stake;
  }
  return 50;
}

/** Age bands and the hold each one calls for, youngest first. */
const HOLD_BANDS: Array<[number, number]> = [
  [180, 90],
  [365, 45],
];

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdWindow(age: number | null): number {
  if (age === null) return 30;
  for (const [under, days] of HOLD_BANDS) {
    if (age < under) return days;
  }
  return 30;
}

/** One category rule: the words it matches and the action it writes. */
interface ActionRule {
  needles: string[];
  write: (name: string, stake: number, chain: string) => string;
}

/** The category's one action, in the words a farmer can follow. */
function actionText(entry: ProtocolEntry, stake: number, chain: string): string {
  const category = (entry.category ?? '').toLowerCase();
  const name = entry.name;
  const rules: ActionRule[] = [
    { needles: ['lend', 'cdp', 'collateral'], write: (n, s, c) => `Supply $${s} of USDC to ${n} on ${c} and keep the position open.` },
    { needles: ['dex', 'yield', 'leveraged farm'], write: (n, s, c) => `Provide $${s} of liquidity to ${n}'s main pool on ${c} and keep the position open.` },
    { needles: ['bridge'], write: (n, s, c) => `Bridge $${s} of USDC to ${c} through ${n} and use the bridged funds in its app.` },
    { needles: ['basis'], write: (n, s, c) => `Deposit $${s} into ${n}'s basis position on ${c} and hold it through one funding cycle.` },
    { needles: ['chain'], write: (n, s, c) => `Bridge $${s} of USDC onto ${n} itself and make one swap in its own app, keeping a little back for gas.` },
    { needles: ['staking', 'restak'], write: (n, s) => `Stake $${s} of the chain's staking asset through ${n} and keep the receipt.` },
    { needles: ['perpetual', 'derivative'], write: (n, s) => `Deposit $${s} of USDC as margin on ${n} and open one small hedge.` },
    { needles: ['prediction'], write: (n, s) => `Fund $${s} and place one market position on ${n}.` },
    { needles: ['curator', 'allocator'], write: (n, s, c) => `Deposit $${s} into a ${n} vault on ${c} and keep the shares.` },
    { needles: ['stable'], write: (n, s, c) => `Mint or deposit $${s} of the stable asset through ${n} on ${c}.` },
    { needles: ['rwa'], write: (n, s, c) => `Mint $${s} of the protocol's yield asset on ${c} and hold it.` },
    { needles: ['insurance'], write: (n, s, c) => `Buy $${s} of cover from ${n} on ${c} and keep the policy.` },
  ];
  for (const rule of rules) {
    if (rule.needles.some((needle) => category.includes(needle))) return rule.write(name, stake, chain);
  }
  return `Deposit $${stake} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age, seven-day growth), never from a hand-written
 * list of names. A fast-rising protocol says so in step three: the week to act is this week.
 */
export function buildFarmPlan(entry: ProtocolEntry, age: number | null): PlanStep[] {
  const chain = primaryChain(entry);
  const stake = stakeFor(entry);
  const hold = holdWindow(age);
  const action = actionText(entry, stake, chain);
  const gas = stake >= 150 ? 8 : 4;
  const growth = asFiniteNumber(entry.change_7d, 0);
  const weekly = growth >= 20
    ? `Act this week: the protocol is up ${Math.round(growth)}% in seven days, so make the first qualifying action now, then one each week, such as a deposit, a borrow, a swap or a vote.`
    : `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`;
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${stake} of capital and about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weekly,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${stake} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check the protocol's own points or rewards page from its official site or docs, and never pay to claim an airdrop: a page that asks for a fee, a seed phrase or a signature to claim is a scam, and so is any direct message about it.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `When the token launches or the campaign ends, exit in stages over several days instead of all at once, and keep the farm log: a second snapshot can reward the positions that stay.`,
      cost: 'the gas of a few withdrawals',
      time: 'a few days, in stages',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveEntries(snapshot: SealedSnapshot): LiveEntry[] {
  const traded = snapshot.protocols.filter((entry) => !hasNoToken(entry) && entry.category !== 'CEX');
  traded.sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd);
  return traded.slice(0, LIVE_LIMIT).map((entry) => ({
    slug: entry.slug,
    name: entry.name,
    category: entry.category,
    chains: entry.chains,
    tvl_usd: entry.tvl_usd,
    mcap_usd: entry.mcap_usd,
    change_7d: entry.change_7d,
  }));
}

/**
 * The model's check against the market: score every tokenized protocol with this same model and
 * compare each answer with the market cap the snapshot records. The median ratio says whether the
 * model runs high or low on the whole; the within-2x share says how often it lands close. The
 * multiples behind the check come from the same tokenized set, so read it as a fit check on the
 * protocols the board never ranks, not as a fully held-out test.
 */
export function calibrate(snapshot: SealedSnapshot, params: ModelParams = HOUSE_MODEL, multiples: CategoryMultiples = categoryMultiples(snapshot, params)): Calibration {
  const ratios: number[] = [];
  let within = 0;
  for (const entry of snapshot.protocols) {
    if (entry.mcap_usd === null || entry.mcap_usd <= 0 || entry.tvl_usd <= 0) continue;
    const scored = scoreProtocol(entry, snapshot.as_of, params, multiples);
    const ratio = scored.implied / entry.mcap_usd;
    ratios.push(ratio);
    if (ratio >= 0.5 && ratio <= 2) within++;
  }
  const med = median(ratios);
  return {
    sample_size: ratios.length,
    median_ratio: roundTo4(med ?? 1),
    within_2x: within,
    within_2x_share: ratios.length === 0 ? 0 : roundTo4(within / ratios.length),
  };
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function toDashboardRow(row: BoardEntry): DashboardRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function scoreSnapshot(snapshot: SealedSnapshot, params: ModelParams = HOUSE_MODEL): { board: BoardEntry[]; radar: DashboardData } {
  const multiples = categoryMultiples(snapshot, params);
  const board = rankBoard(snapshot, params, multiples);
  const live = liveEntries(snapshot);
  const calibration = calibrate(snapshot, params, multiples);
  const watchlistSlugs = new Set(snapshot.watchlist);
  const early = board.filter((row) => !watchlistSlugs.has(row.slug)).length;
  const radar: DashboardData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: params,
    model_version: MODEL_LABEL,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    calibration,
    multiples,
    rows: board.map(toDashboardRow),
    live,
  };
  return { board, radar };
}

/** Refuse with a message when a shape check fails. */
function refuse(message: string): never {
  throw new SnapshotShapeError(message);
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function readSnapshot(text: string): SealedSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    refuse('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) refuse('snapshot.json is not a JSON object');
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) refuse('snapshot.json has no as_of date');
  if (typeof doc.source !== 'string') refuse('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) refuse('snapshot.json has no floor_usd');
  if (!Array.isArray(doc.protocols)) refuse('snapshot.json has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) refuse('snapshot.json has no watchlist of slugs');
  const protocols = doc.protocols.map((value, i) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) refuse(`snapshot.json's protocol ${i} is not an object`);
    const item = value as Record<string, unknown>;
    const hasIdentity = typeof item.slug === 'string' && typeof item.name === 'string';
    const hasTvl = typeof item.tvl_usd === 'number' && Number.isFinite(item.tvl_usd);
    if (!hasIdentity || !hasTvl) refuse(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    const asNumber = (field: unknown): number | null => (typeof field === 'number' && Number.isFinite(field) ? field : null);
    const slug = item.slug as string;
    const name = item.name as string;
    const tvl = item.tvl_usd as number;
    return {
      slug,
      name,
      category: typeof item.category === 'string' ? item.category : null,
      chains: Array.isArray(item.chains) ? item.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: tvl,
      change_7d: asNumber(item.change_7d),
      mcap_usd: asNumber(item.mcap_usd),
      listed_at: typeof item.listed_at === 'string' ? item.listed_at : null,
      gecko_id: typeof item.gecko_id === 'string' ? item.gecko_id : null,
      symbol: typeof item.symbol === 'string' ? item.symbol : null,
    };
  });
  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function validateBoard(board: BoardEntry[], snapshot: SealedSnapshot): string | null {
  const slugs = new Set(board.map((row) => row.slug));
  const missing = snapshot.watchlist.filter((slug) => !slugs.has(slug));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((row) => row.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  const first = board[0]!;
  const last = board[board.length - 1]!;
  if (board.length >= 2 && first.implied_value_usd === last.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${first.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const row of board) {
    const steps = row.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${row.slug} has ${steps.length} farm steps`;
    for (const step of steps) {
      if (step.length < 20 || step.length > 600) return `${row.slug} has a farm step of ${step.length} characters`;
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has implied value ${row.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function radarScript(radar: DashboardData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
