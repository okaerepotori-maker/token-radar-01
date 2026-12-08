// Empirical Token Launch Radar model: calibrates category Mcap/TVL multiples from the
// snapshot's live-token peers, ranks all watchlist and clean pre-token protocols, and
// derives chain- and category-specific farm plans strictly from snapshot attributes.

export interface SnapshotProtocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  prior_weight: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_step: number;
  chain_max_extra: number;
  airdrop_share: number;
}

export const MODEL: ModelConstants = {
  prior_weight: 5,
  multiple_floor: 0.06,
  multiple_cap: 1.0,
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 150,
  maturity_floor: 0.65,
  maturity_range: 0.45,
  maturity_days: 1095,
  unknown_age_days: 365,
  chain_step: 0.04,
  chain_max_extra: 5,
  airdrop_share: 0.12,
};

export const MODEL_VERSION = 'empirical-v2';
export const EARLY_ROWS = 160;
export const MIN_BOARD_ROWS = 100;

export interface CategoryBenchmark {
  category: string;
  peer_count: number;
  raw_median: number;
  shrunk_multiple: number;
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  tier: 'watchlist' | 'early';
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
  airdrop_pool_usd: number;
  model: {
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  tier: 'watchlist' | 'early';
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl_ratio: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_median_multiple: number;
  live_peer_count: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  category_benchmarks: CategoryBenchmark[];
  category_multiples: Record<string, number>;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;
const EXCLUDE_EARLY_CATS = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Stablecoin Wrapper',
]);

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function median(values: number[]): number {
  if (values.length === 0) return 0.25;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isCleanEarly(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    (!p.category || !EXCLUDE_EARLY_CATS.has(p.category)) &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_OR_STAKED.test(p.name)
  );
}

export function isFallbackPreToken(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

export function calibrateMultiples(
  protocols: SnapshotProtocol[],
  model: ModelConstants,
): {
  globalMedian: number;
  livePeerCount: number;
  benchmarks: CategoryBenchmark[];
  byCategory: Record<string, number>;
} {
  const allRatios: number[] = [];
  const catRatios = new Map<string, number[]>();

  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0 || p.category === 'CEX') continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    allRatios.push(ratio);
    const cat = p.category ?? 'Other';
    const arr = catRatios.get(cat);
    if (arr) arr.push(ratio);
    else catRatios.set(cat, [ratio]);
  }

  const globalMedian = round4(clamp(median(allRatios), model.multiple_floor, model.multiple_cap));
  const benchmarks: CategoryBenchmark[] = [];
  const byCategory: Record<string, number> = {};

  for (const [category, ratios] of catRatios.entries()) {
    const raw = median(ratios);
    const clamped = clamp(raw, model.multiple_floor, model.multiple_cap);
    const shrunk = round4((ratios.length * clamped + model.prior_weight * globalMedian) / (ratios.length + model.prior_weight));
    benchmarks.push({
      category,
      peer_count: ratios.length,
      raw_median: round4(raw),
      shrunk_multiple: shrunk,
    });
    byCategory[category] = shrunk;
  }

  benchmarks.sort((a, b) => b.peer_count - a.peer_count || cmpStr(a.category, b.category));
  return { globalMedian, livePeerCount: allRatios.length, benchmarks, byCategory };
}

export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  catMultiple: number,
): {
  implied: number;
  catMult: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  chainMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), model.chain_max_extra);
  const chainMult = 1 + extraChains * model.chain_step;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * catMultiple * growthMult * maturityMult * chainMult));
  return { implied, catMult: catMultiple, growthPct, growthMult, maturityMult, chainMult, age };
}

// ---------------------------------------------------------------- farm plan derivation

interface GasProfile {
  txUsd: number;
  weeklyUsd: number;
  label: string;
}

function gasProfile(chain: string): GasProfile {
  const c = chain.toLowerCase();
  if (/solana|sui|aptos|ton|tron|stellar|near|sei|injective|algorand/.test(c)) {
    return { txUsd: 0.05, weeklyUsd: 0.15, label: 'under $0.25 total gas' };
  }
  if (/base|arbitrum|optimism|polygon|avalanche|binance|bsc|ink|plume|monad|hyperliquid|sonic|scroll|linea|zksync|mantle|blast|berachain|mode|starknet/.test(c)) {
    return { txUsd: 0.25, weeklyUsd: 0.5, label: 'about $0.50 in L2/alt-L1 gas' };
  }
  if (/ethereum|bitcoin/.test(c)) {
    return { txUsd: 6, weeklyUsd: 8, label: 'about $6-$12 in mainnet gas (batch below 15 gwei)' };
  }
  return { txUsd: 1, weeklyUsd: 2, label: 'about $1-$2 in network gas' };
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 500;
  if (p.tvl_usd >= 200_000_000) return 250;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null, change7d: number | null): number {
  if (change7d !== null && change7d >= 15) return 30;
  if (age !== null && age >= 365) return 30;
  if (age !== null && age < 180) return 60;
  return 45;
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position across snapshots.`;
  return s;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = p.chains[0] ?? 'its primary chain';
  const gas = gasProfile(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age, p.change_7d);
  const cat = (p.category ?? '').toLowerCase();

  let primary: FarmStep;
  let cadence: FarmStep;

  if (cat.includes('curator') || cat.includes('allocator') || cat.includes('aggregator')) {
    primary = {
      text: `Deposit $${capital} USDC or ETH into ${p.name}'s top-TVL curated vault on ${chain} and verify receipt share minting.`,
      cost: `$${capital} working deposit + ${gas.label}`,
      time: '15 minutes',
    };
    cadence = {
      text: `Rebalance once every 14 days between active ${p.name} vaults on ${chain} to qualify for epoch retention multipliers.`,
      cost: `$${(gas.weeklyUsd * 2).toFixed(2).replace(/\.00$/, '')} per rebalance`,
      time: '10 minutes every 2 weeks',
    };
  } else if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    primary = {
      text: `Supply $${capital} of blue-chip collateral to ${p.name} on ${chain} and borrow 35% LTV in stables to capture dual-side points.`,
      cost: `$${capital} collateral + ${gas.label}`,
      time: '20 minutes',
    };
    cadence = {
      text: `Check health factor weekly and repay/re-borrow 10% of debt once per epoch so active borrower flags stay green.`,
      cost: `$${gas.weeklyUsd} per week in gas plus net borrow spread (~1-3% APR)`,
      time: '10 minutes a week',
    };
  } else if (cat.includes('dex') || cat.includes('yield') || cat.includes('liquidity') || cat.includes('farm')) {
    primary = {
      text: `Seed $${capital} into ${p.name}'s deepest stable or major-pair pool on ${chain} to earn fee APR alongside LP points.`,
      cost: `$${capital} LP capital + ${gas.label}`,
      time: '15 minutes',
    };
    cadence = {
      text: `Execute 2 organic swaps ($25-$50 size) per week on ${p.name} (${chain}) so trader and LP tiers both register.`,
      cost: `$${(gas.txUsd * 2 + 0.15).toFixed(2)} in gas and swap fees weekly`,
      time: '10 minutes a week',
    };
  } else if (cat.includes('derivative') || cat.includes('perpetual') || cat.includes('basis')) {
    primary = {
      text: `Deposit $${capital} USDC margin into ${p.name} on ${chain} and hold a delta-neutral or low-leverage hedged position.`,
      cost: `$${capital} margin + ${gas.label}`,
      time: '20 minutes',
    };
    cadence = {
      text: `Generate $500+ weekly maker/taker volume on ${p.name} across separate UTC days while keeping open interest through funding.`,
      cost: `$${(gas.weeklyUsd + 0.5).toFixed(2)} in maker/taker fees and funding weekly`,
      time: '15 minutes a week',
    };
  } else if (cat.includes('rwa') || cat.includes('payment')) {
    primary = {
      text: `Mint or subscribe $${capital} into ${p.name}'s yield-bearing instrument on ${chain} and hold the position in your farming wallet.`,
      cost: `$${capital} principal (earns underlying yield) + ${gas.label}`,
      time: '20 minutes',
    };
    cadence = {
      text: `Claim or roll accrued yield distributions monthly on ${p.name} without exiting principal below $${capital}.`,
      cost: `$${gas.txUsd} per monthly claim`,
      time: '5 minutes a month',
    };
  } else if (cat.includes('prediction')) {
    primary = {
      text: `Fund $${capital} USDC on ${p.name} (${chain}) and place staggered limit orders across 3 high-liquidity markets.`,
      cost: `$${capital} active bankroll + ${gas.label}`,
      time: '20 minutes',
    };
    cadence = {
      text: `Trade and settle at least 2 resolved markets per week on ${p.name} to build realized volume and market-maker score.`,
      cost: `$${gas.weeklyUsd} in gas + ~1-2% bid-ask spread`,
      time: '15 minutes a week',
    };
  } else {
    primary = {
      text: `Deposit $${capital} USDC into ${p.name}'s core contract on ${chain} and record the receipt token in your farm log.`,
      cost: `$${capital} principal + ${gas.label}`,
      time: '15 minutes',
    };
    cadence = {
      text: `Perform one on-chain interaction (deposit top-up, claim, or governance action) every 7-10 days on ${chain}.`,
      cost: `$${gas.weeklyUsd} per interaction`,
      time: '10 minutes a week',
    };
  }

  const steps: FarmStep[] = [
    {
      text: `Initialize a dedicated wallet on ${chain} funded with $${capital} plus a gas buffer so airdrop history stays isolated.`,
      cost: `$${Math.max(1, Math.ceil(gas.txUsd * 4))} gas reserve`,
      time: '5 minutes',
    },
    primary,
    cadence,
  ];

  if (p.chains.length >= 2) {
    const second = p.chains[1]!;
    const gas2 = gasProfile(second);
    steps.push({
      text: `Mirror a secondary $${Math.max(25, Math.round(capital * 0.4))} position on ${second} so multi-chain snapshots count both networks.`,
      cost: `$${Math.max(25, Math.round(capital * 0.4))} capital + ${gas2.label}`,
      time: '15 minutes',
    });
  }

  steps.push(
    {
      text: `Maintain the position unbroken for ${hold} days across multiple snapshot windows before rotating capital elsewhere.`,
      cost: `$${capital} stays deployed (recoverable at exit)`,
      time: `${hold} days`,
    },
    {
      text: `Monitor ${p.name}'s official TGE/points dashboard at claim time and verify contract addresses before signing any claim.`,
      cost: '$0 verification; standard claim gas only',
      time: '10 minutes',
    },
  );

  return steps;
}

// ---------------------------------------------------------------- board + radar

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): {
  board: BoardRow[];
  calibration: ReturnType<typeof calibrateMultiples>;
} {
  const calibration = calibrateMultiples(snapshot.protocols, model);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistSet = new Set(snapshot.watchlist);
  const chosen = new Map<string, { p: SnapshotProtocol; tier: 'watchlist' | 'early' }>();

  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p) chosen.set(slug, { p, tier: 'watchlist' });
  }

  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isCleanEarly(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || cmpStr(a.slug, b.slug))
    .slice(0, EARLY_ROWS);

  for (const p of early) chosen.set(p.slug, { p, tier: 'early' });

  if (chosen.size < MIN_BOARD_ROWS) {
    const extra = snapshot.protocols
      .filter((p) => !chosen.has(p.slug) && isFallbackPreToken(p))
      .sort((a, b) => b.tvl_usd - a.tvl_usd || cmpStr(a.slug, b.slug))
      .slice(0, MIN_BOARD_ROWS - chosen.size);
    for (const p of extra) {
      chosen.set(p.slug, { p, tier: watchlistSet.has(p.slug) ? 'watchlist' : 'early' });
    }
  }

  const scored = [...chosen.values()].map(({ p, tier }) => {
    const cat = p.category ?? 'Other';
    const catMult = calibration.byCategory[cat] ?? calibration.globalMedian;
    const res = impliedValue(p, snapshot.as_of, model, catMult);
    return { p, tier, ...res };
  });

  scored.sort((a, b) => b.implied - a.implied || cmpStr(a.p.slug, b.p.slug));

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    tier: s.tier,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    airdrop_pool_usd: Math.max(1, Math.round(s.implied * model.airdrop_share)),
    model: {
      category_multiple: round4(s.catMult),
      growth_pct: round4(s.growthPct),
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      chain_multiplier: round4(s.chainMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));

  return { board, calibration };
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || cmpStr(a.slug, b.slug))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl_ratio: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
      change_7d: p.change_7d,
    }));
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, calibration } = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const earlyCount = board.filter((r) => r.tier === 'early').length;
  const totalImplied = board.reduce((sum, r) => sum + r.implied_value_usd, 0);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_median_multiple: calibration.globalMedian,
    live_peer_count: calibration.livePeerCount,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlyCount,
    live_size: live.length,
    total_implied_usd: totalImplied,
    category_benchmarks: calibration.benchmarks,
    category_multiples: calibration.byCategory,
    rows: board.map((row) => ({
      rank: row.rank,
      slug: row.slug,
      name: row.name,
      tier: row.tier,
      category: row.category,
      chains: row.chains,
      tvl_usd: row.tvl_usd,
      change_7d: row.change_7d,
      listed_at: row.listed_at,
      age_days: row.age_days,
      implied_value_usd: row.implied_value_usd,
      category_multiple: row.model.category_multiple,
      growth_multiplier: row.model.growth_multiplier,
      maturity_multiplier: row.model.maturity_multiplier,
      chain_multiplier: row.model.chain_multiplier,
    })),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks slug, name or tvl_usd`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `board length ${board.length} outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share the same implied value';
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has farm step length ${t.length}`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} invalid implied_value_usd`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
