// Empirical Two-Stage Token Launch Radar model (lib/model.ts)
// Stage A: Huber-weighted Ridge power-law size curve (log10 Mcap ~ TVL + validated covariates)
//          calibrated on all non-CEX priced live-token peers in snapshot.json, with 5-fold CV
//          and split-half holdout validation against the naive 0.25x TVL baseline.
// Stage B: IRLS L2 Logistic Token-Odds model predicting P(token) across the clean protocol universe,
//          likewise validated out-of-sample (5-fold AUC & Brier).
// Stage C: Pro-rata costed farm economics (capital, gas, opportunity cost, hours, net $/hr, verdict)
//          and concrete chain/category/TVL-specific farm steps.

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
  huber_lambda: number;
  cov_lambda: number;
  odds_lambda: number;
  cat_prior: number;
  airdrop_pool_pct: number;
  active_tvl_boost: number;
  opp_apr: number;
}

export const MODEL: ModelConstants = {
  huber_lambda: 1.0,
  cov_lambda: 25.0,
  odds_lambda: 3.0,
  cat_prior: 6.0,
  airdrop_pool_pct: 0.12,
  active_tvl_boost: 3.0,
  opp_apr: 0.04,
};

export const MODEL_VERSION = 'empirical-v3-2stage';
export const MIN_BOARD_ROWS = 100;

export interface UniverseAudit {
  total: number;
  ranked_pre_token: number;
  watchlist: number;
  parent_linked: number;
  early_below_floor: number;
  live_token_total: number;
  live_priced: number;
  live_unpriced: number;
  excluded_cex: number;
  excluded_infra_wrapped: number;
}

export interface ValidationMetrics {
  peer_count: number;
  universe_count: number;
  size_beta: number[];
  size_features: string[];
  oof_r2: number;
  oof_r2_baseline: number;
  oof_mdape: number;
  oof_mdape_baseline: number;
  holdout_r2_half1: number;
  holdout_r2_half2: number;
  q25_mult: number;
  q75_mult: number;
  odds_beta: number[];
  odds_base_rate: number;
  odds_oof_auc: number;
  odds_oof_brier: number;
  odds_holdout_auc_half1: number;
  odds_holdout_auc_half2: number;
}

export interface CategoryBenchmark {
  category: string;
  peer_count: number;
  pre_count: number;
  raw_median_ratio: number;
  token_rate: number;
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface FarmEcon {
  capital_usd: number;
  hold_days: number;
  gas_cost_usd: number;
  opp_cost_usd: number;
  total_cost_usd: number;
  total_hours: number;
  est_airdrop_usd: number;
  net_ev_usd: number;
  hourly_ev_usd: number;
  verdict: 'STRONG FARM' | 'SELECTIVE' | 'WHALE / DILUTED';
}

export interface BoardRow {
  rank: number;
  rank_low: number;
  rank_high: number;
  slug: string;
  name: string;
  tier: 'watchlist' | 'parent' | 'early';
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
  cond_mcap_usd: number;
  token_odds: number;
  implied_value_usd: number;
  low_usd: number;
  high_usd: number;
  farm_econ: FarmEcon;
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  rank_low: number;
  rank_high: number;
  slug: string;
  name: string;
  tier: 'watchlist' | 'parent' | 'early';
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  cond_mcap_usd: number;
  token_odds: number;
  implied_value_usd: number;
  low_usd: number;
  high_usd: number;
  farm_econ: FarmEcon;
}

export interface PeerPoint {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  age_days: number;
  chains_n: number;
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

export interface ExcludedRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  reason: string;
}

export interface UniversePoint {
  s: string; // slug
  c: string; // category
  ch: string[]; // chains
  t: number; // tvl_usd
  a: number; // age_days
  l: number; // listed_at ? 1 : 0
  n: number; // chains_n
  g: number | null; // change_7d
  y: number; // has_token (0 or 1)
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  audit: UniverseAudit;
  validation: ValidationMetrics;
  total_implied_usd: number;
  category_benchmarks: CategoryBenchmark[];
  cat_odds_map: Record<string, { pos: number; total: number }>;
  peers: PeerPoint[];
  universe: UniversePoint[];
  rows: RadarRow[];
  live: LiveRow[];
  excluded: ExcludedRow[];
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
const EXCLUDE_CATS = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const frac = pos - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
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

export function isCleanProtocol(p: SnapshotProtocol): boolean {
  return (!p.category || !EXCLUDE_CATS.has(p.category)) && !VERSIONED.test(p.name) && !WRAPPED_OR_STAKED.test(p.name);
}

// ---------------------------------------------------------------- numerical solvers

function solveLinear(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) {
    let maxR = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r]![i]!) > Math.abs(M[maxR]![i]!)) maxR = r;
    }
    const tmp = M[i]!;
    M[i] = M[maxR]!;
    M[maxR] = tmp;
    const piv = Math.abs(M[i]![i]!) > 1e-12 ? M[i]![i]! : 1e-12;
    for (let j = i; j <= n; j++) M[i]![j]! /= piv;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r]![i]!;
      for (let j = i; j <= n; j++) M[r]![j]! -= f * M[i]![j]!;
    }
  }
  return M.map((r) => r[n]!);
}

export function fitHuberRidge(X: number[][], y: number[], lambda = 1.0, iters = 15): number[] {
  const d = X[0]!.length;
  let w = new Array<number>(X.length).fill(1);
  let beta = new Array<number>(d).fill(0);
  for (let it = 0; it < iters; it++) {
    const H = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const g = new Array<number>(d).fill(0);
    for (let i = 0; i < X.length; i++) {
      const wi = w[i]!;
      const xi = X[i]!;
      const yi = y[i]!;
      for (let j = 0; j < d; j++) {
        g[j]! += wi * xi[j]! * yi;
        for (let k = 0; k < d; k++) H[j]![k]! += wi * xi[j]! * xi[k]!;
      }
    }
    for (let j = 1; j < d; j++) H[j]![j]! += lambda;
    beta = solveLinear(H, g);
    const res = X.map((xi, i) => Math.abs(y[i]! - xi.reduce((a, v, j) => a + v * beta[j]!, 0)));
    const mad = median(res) || 0.5;
    const thr = Math.max(0.25, mad * 1.4826);
    w = res.map((r) => (r <= thr ? 1 : thr / r));
  }
  return beta;
}

export function fitLogisticIRLS(X: number[][], y: number[], lambda = 2.0, iters = 20): number[] {
  const n = X.length;
  const d = X[0]!.length;
  const w = new Array<number>(d).fill(0);
  for (let it = 0; it < iters; it++) {
    const H = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const g = new Array<number>(d).fill(0);
    for (let i = 0; i < n; i++) {
      const xi = X[i]!;
      const z = xi.reduce((a, v, j) => a + v * w[j]!, 0);
      const p = 1 / (1 + Math.exp(-clamp(z, -20, 20)));
      const wi = Math.max(1e-4, p * (1 - p));
      const err = p - y[i]!;
      for (let j = 0; j < d; j++) {
        g[j]! += err * xi[j]!;
        for (let k = 0; k < d; k++) H[j]![k]! += wi * xi[j]! * xi[k]!;
      }
    }
    for (let j = 1; j < d; j++) {
      H[j]![j]! += lambda;
      g[j]! += lambda * w[j]!;
    }
    const step = solveLinear(H, g);
    for (let j = 0; j < d; j++) w[j]! -= step[j]!;
  }
  return w;
}

function r2Score(actual: number[], pred: number[]): number {
  const meanY = actual.reduce((a, b) => a + b, 0) / actual.length;
  const sst = actual.reduce((a, y) => a + (y - meanY) ** 2, 0);
  const sse = actual.reduce((a, y, i) => a + (y - pred[i]!) ** 2, 0);
  return sst > 0 ? 1 - sse / sst : 0;
}

function mdapeScore(actualLog: number[], predLog: number[]): number {
  const apes = actualLog.map((y, i) => Math.abs(10 ** predLog[i]! - 10 ** y) / 10 ** y);
  return median(apes);
}

function aucScore(yTrue: number[], yProb: number[]): number {
  const pos: number[] = [];
  const neg: number[] = [];
  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] === 1) pos.push(yProb[i]!);
    else neg.push(yProb[i]!);
  }
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  }
  return wins / (pos.length * neg.length);
}

// ---------------------------------------------------------------- stage fitting + double holdout

function fitModels(snapshot: Snapshot, model: ModelConstants) {
  const peers = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => cmpStr(a.slug, b.slug));

  const ageFor = (p: SnapshotProtocol): number => {
    const a = ageDays(snapshot.as_of, p.listed_at);
    return Math.max(7, a ?? 365);
  };

  // Candidate Stage A specs tested on 5-fold CV + split-half holdout
  const sizeOnlyX = (p: SnapshotProtocol): number[] => [1, Math.log10(p.tvl_usd)];
  const sizeChainX = (p: SnapshotProtocol): number[] => [
    1,
    Math.log10(p.tvl_usd),
    Math.log10(1 + Math.min(10, p.chains.length)),
  ];

  const evalStageA = (featFn: (p: SnapshotProtocol) => number[], lam: number) => {
    const oofPred: number[] = [];
    const oofAct: number[] = [];
    const oofBase: number[] = [];
    const residuals: number[] = [];
    for (let fold = 0; fold < 5; fold++) {
      const tr = peers.filter((_, i) => i % 5 !== fold);
      const te = peers.filter((_, i) => i % 5 === fold);
      const b = fitHuberRidge(tr.map(featFn), tr.map((p) => Math.log10(p.mcap_usd!)), lam);
      for (const p of te) {
        const yhat = featFn(p).reduce((a, v, j) => a + v * b[j]!, 0);
        const y = Math.log10(p.mcap_usd!);
        oofPred.push(yhat);
        oofAct.push(y);
        oofBase.push(Math.log10(0.25 * p.tvl_usd));
        residuals.push(y - yhat);
      }
    }
    // Split-half holdout validation
    const halfA = peers.filter((_, i) => i % 2 === 0);
    const halfB = peers.filter((_, i) => i % 2 === 1);
    const bA = fitHuberRidge(halfA.map(featFn), halfA.map((p) => Math.log10(p.mcap_usd!)), lam);
    const bB = fitHuberRidge(halfB.map(featFn), halfB.map((p) => Math.log10(p.mcap_usd!)), lam);
    const r2H1 = r2Score(
      halfB.map((p) => Math.log10(p.mcap_usd!)),
      halfB.map((p) => featFn(p).reduce((a, v, j) => a + v * bA[j]!, 0)),
    );
    const r2H2 = r2Score(
      halfA.map((p) => Math.log10(p.mcap_usd!)),
      halfA.map((p) => featFn(p).reduce((a, v, j) => a + v * bB[j]!, 0)),
    );
    return {
      r2: r2Score(oofAct, oofPred),
      r2Base: r2Score(oofAct, oofBase),
      mdape: mdapeScore(oofAct, oofPred),
      mdapeBase: mdapeScore(oofAct, oofBase),
      r2H1,
      r2H2,
      residuals,
    };
  };

  const cvBase = evalStageA(sizeOnlyX, model.huber_lambda);
  const cvChain = evalStageA(sizeChainX, model.cov_lambda);
  const useChainsInSize =
    cvChain.r2 > cvBase.r2 && cvChain.r2H1 > cvBase.r2H1 && cvChain.r2H2 > cvBase.r2H2;
  const chosenSizeFn = useChainsInSize ? sizeChainX : sizeOnlyX;
  const chosenCv = useChainsInSize ? cvChain : cvBase;
  const sizeFeatures = useChainsInSize ? ['intercept', 'log10_tvl', 'log10_chains'] : ['intercept', 'log10_tvl'];
  const sizeBeta = fitHuberRidge(
    peers.map(chosenSizeFn),
    peers.map((p) => Math.log10(p.mcap_usd!)),
    useChainsInSize ? model.cov_lambda : model.huber_lambda,
  ).map(round4);

  const sortedRes = [...chosenCv.residuals].sort((a, b) => a - b);
  const q25Mult = round4(10 ** clamp(quantile(sortedRes, 0.25), -0.9, -0.05));
  const q75Mult = round4(10 ** clamp(quantile(sortedRes, 0.75), 0.05, 1.1));

  // Stage B: Token Odds Logistic IRLS on clean non-infra universe
  const cleanUniverse = snapshot.protocols.filter(isCleanProtocol).sort((a, b) => cmpStr(a.slug, b.slug));
  const hasToken = (p: SnapshotProtocol): number => (isPreToken(p) ? 0 : 1);

  const buildOddsHelpers = (subset: SnapshotProtocol[]) => {
    const catStats: Record<string, { pos: number; total: number }> = {};
    const chStats: Record<string, { pos: number; total: number }> = {};
    let posSum = 0;
    for (const p of subset) {
      const y = hasToken(p);
      posSum += y;
      const c = p.category ?? 'Other';
      const st = catStats[c] ?? { pos: 0, total: 0 };
      st.pos += y;
      st.total += 1;
      catStats[c] = st;
      for (const ch of p.chains) {
        const cst = chStats[ch] ?? { pos: 0, total: 0 };
        cst.pos += y;
        cst.total += 1;
        chStats[ch] = cst;
      }
    }
    const baseRate = posSum / Math.max(1, subset.length);
    const baseLogit = Math.log(baseRate / Math.max(1e-6, 1 - baseRate));
    const featurize = (p: SnapshotProtocol): number[] => {
      const c = p.category ?? 'Other';
      const st = catStats[c] ?? { pos: 0, total: 0 };
      const sr = (st.pos + model.cat_prior * baseRate) / (st.total + model.cat_prior);
      const catLogit = Math.log(sr / Math.max(1e-6, 1 - sr)) - baseLogit;
      let chSum = 0;
      for (const ch of p.chains) {
        const cst = chStats[ch] ?? { pos: 0, total: 0 };
        const cr = (cst.pos + 10 * baseRate) / (cst.total + 10);
        chSum += Math.log(cr / Math.max(1e-6, 1 - cr)) - baseLogit;
      }
      const avgChLogit = p.chains.length > 0 ? chSum / p.chains.length : 0;
      const ltvl = Math.log10(Math.max(1, p.tvl_usd)) - 7.5;
      return [
        1,
        ltvl,
        ltvl * ltvl,
        Math.log10(ageFor(p)) - 2.5,
        p.listed_at ? 1 : 0,
        Math.log10(1 + Math.min(10, p.chains.length)) - 0.3,
        clamp((p.change_7d ?? 0) / 100, -0.5, 1.5),
        p.change_7d === null ? 1 : 0,
        catLogit,
        avgChLogit,
      ];
    };
    return { catStats, chStats, baseRate, featurize };
  };

  // 5-fold CV for Token Odds
  const yOddsAll: number[] = [];
  const pOddsAll: number[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const tr = cleanUniverse.filter((_, i) => i % 5 !== fold);
    const te = cleanUniverse.filter((_, i) => i % 5 === fold);
    const h = buildOddsHelpers(tr);
    const w = fitLogisticIRLS(tr.map(h.featurize), tr.map(hasToken), model.odds_lambda);
    for (const p of te) {
      const z = h.featurize(p).reduce((a, v, j) => a + v * w[j]!, 0);
      yOddsAll.push(hasToken(p));
      pOddsAll.push(1 / (1 + Math.exp(-clamp(z, -20, 20))));
    }
  }
  const oddsOOfAuc = aucScore(yOddsAll, pOddsAll);
  const oddsOOfBrier = yOddsAll.reduce((a, y, i) => a + (y - pOddsAll[i]!) ** 2, 0) / yOddsAll.length;

  // Split-half holdout for Token Odds
  const uA = cleanUniverse.filter((_, i) => i % 2 === 0);
  const uB = cleanUniverse.filter((_, i) => i % 2 === 1);
  const hA = buildOddsHelpers(uA);
  const hB = buildOddsHelpers(uB);
  const wA = fitLogisticIRLS(uA.map(hA.featurize), uA.map(hasToken), model.odds_lambda);
  const wB = fitLogisticIRLS(uB.map(hB.featurize), uB.map(hasToken), model.odds_lambda);
  const oddsAucH1 = aucScore(
    uB.map(hasToken),
    uB.map((p) => 1 / (1 + Math.exp(-clamp(hA.featurize(p).reduce((a, v, j) => a + v * wA[j]!, 0), -20, 20)))),
  );
  const oddsAucH2 = aucScore(
    uA.map(hasToken),
    uA.map((p) => 1 / (1 + Math.exp(-clamp(hB.featurize(p).reduce((a, v, j) => a + v * wB[j]!, 0), -20, 20)))),
  );

  // Full Stage B fit
  const fullOdds = buildOddsHelpers(cleanUniverse);
  const oddsBeta = fitLogisticIRLS(cleanUniverse.map(fullOdds.featurize), cleanUniverse.map(hasToken), model.odds_lambda).map(round4);

  const predictProtocol = (p: SnapshotProtocol) => {
    const logCond = chosenSizeFn(p).reduce((a, v, j) => a + v * sizeBeta[j]!, 0);
    const condMcap = Math.max(1, Math.round(10 ** logCond));
    const zOdds = fullOdds.featurize(p).reduce((a, v, j) => a + v * oddsBeta[j]!, 0);
    const tokenOdds = round4(clamp(1 / (1 + Math.exp(-clamp(zOdds, -20, 20))), 0.08, 0.96));
    const implied = Math.max(1, Math.round(condMcap * tokenOdds));
    return {
      condMcap,
      tokenOdds,
      implied,
      lowUsd: Math.max(1, Math.round(implied * q25Mult)),
      highUsd: Math.max(1, Math.round(implied * q75Mult)),
    };
  };

  const validation: ValidationMetrics = {
    peer_count: peers.length,
    universe_count: cleanUniverse.length,
    size_beta: sizeBeta,
    size_features: sizeFeatures,
    oof_r2: round4(chosenCv.r2),
    oof_r2_baseline: round4(chosenCv.r2Base),
    oof_mdape: round4(chosenCv.mdape),
    oof_mdape_baseline: round4(chosenCv.mdapeBase),
    holdout_r2_half1: round4(chosenCv.r2H1),
    holdout_r2_half2: round4(chosenCv.r2H2),
    q25_mult: q25Mult,
    q75_mult: q75Mult,
    odds_beta: oddsBeta,
    odds_base_rate: round4(fullOdds.baseRate),
    odds_oof_auc: round4(oddsOOfAuc),
    odds_oof_brier: round4(oddsOOfBrier),
    odds_holdout_auc_half1: round4(oddsAucH1),
    odds_holdout_auc_half2: round4(oddsAucH2),
  };

  const peerPoints: PeerPoint[] = peers.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category ?? 'Other',
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd!,
    change_7d: p.change_7d,
    age_days: ageFor(p),
    chains_n: p.chains.length,
  }));

  const universePoints: UniversePoint[] = cleanUniverse.map((p) => ({
    s: p.slug,
    c: p.category ?? 'Other',
    ch: p.chains,
    t: p.tvl_usd,
    a: ageFor(p),
    l: p.listed_at ? 1 : 0,
    n: p.chains.length,
    g: p.change_7d,
    y: hasToken(p),
  }));

  return {
    validation,
    catStats: fullOdds.catStats,
    peerPoints,
    universePoints,
    predictProtocol,
  };
}

// ---------------------------------------------------------------- farm economics + plans

interface GasProfile {
  txUsd: number;
  weeklyUsd: number;
  label: string;
}

function gasProfile(chain: string): GasProfile {
  const c = chain.toLowerCase();
  if (/solana|sui|aptos|ton|tron|stellar|near|sei|injective|algorand|canton/.test(c)) {
    return { txUsd: 0.05, weeklyUsd: 0.1, label: 'under $0.25 gas' };
  }
  if (/base|arbitrum|optimism|polygon|avalanche|binance|bsc|ink|plume|monad|hyperliquid|sonic|scroll|linea|zksync|mantle|blast|berachain|mode|starknet/.test(c)) {
    return { txUsd: 0.25, weeklyUsd: 0.4, label: '~$0.50 L2/alt-L1 gas' };
  }
  if (/ethereum|bitcoin/.test(c)) {
    return { txUsd: 5.5, weeklyUsd: 6.5, label: '~$6-$12 mainnet gas' };
  }
  return { txUsd: 1.0, weeklyUsd: 1.5, label: '~$1-$2 network gas' };
}

function farmCapital(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 5000;
  if (tvlUsd >= 250_000_000) return 2500;
  if (tvlUsd >= 50_000_000) return 1000;
  return 250;
}

function holdDaysFor(age: number | null, change7d: number | null): number {
  if (change7d !== null && change7d >= 15) return 30;
  if (age !== null && age >= 365) return 30;
  if (age !== null && age < 180) return 60;
  return 45;
}

export function computeFarmEcon(
  p: SnapshotProtocol,
  age: number | null,
  impliedValueUsd: number,
  model: ModelConstants,
): FarmEcon {
  const cap = farmCapital(p.tvl_usd);
  const hold = holdDaysFor(age, p.change_7d);
  const weeks = Math.max(4, Math.round(hold / 7));
  const gas = gasProfile(p.chains[0] ?? 'other');
  const gasCost = round2(gas.txUsd * 3 + gas.weeklyUsd * weeks);
  const oppCost = round2(cap * model.opp_apr * (hold / 365));
  const totalCost = round2(gasCost + oppCost);
  const totalHours = round2((20 + 10 * weeks + 15) / 60);
  const estAirdrop = round2(model.airdrop_pool_pct * impliedValueUsd * (cap / Math.max(1, p.tvl_usd)) * model.active_tvl_boost);
  const netEv = round2(estAirdrop - totalCost);
  const hourlyEv = round2(netEv / totalHours);
  const verdict: FarmEcon['verdict'] =
    netEv > 15 && hourlyEv >= 10 ? 'STRONG FARM' : netEv > 0 ? 'SELECTIVE' : 'WHALE / DILUTED';
  return {
    capital_usd: cap,
    hold_days: hold,
    gas_cost_usd: gasCost,
    opp_cost_usd: oppCost,
    total_cost_usd: totalCost,
    total_hours: totalHours,
    est_airdrop_usd: estAirdrop,
    net_ev_usd: netEv,
    hourly_ev_usd: hourlyEv,
    verdict,
  };
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position across snapshots.`;
  return s;
}

export function farmSteps(p: SnapshotProtocol, econ: FarmEcon): FarmStep[] {
  const chain = p.chains[0] ?? 'its primary chain';
  const gas = gasProfile(chain);
  const cap = econ.capital_usd;
  const cat = (p.category ?? '').toLowerCase();

  let primary: FarmStep;
  let cadence: FarmStep;

  if (cat.includes('curator') || cat.includes('allocator') || cat.includes('aggregator')) {
    primary = {
      text: `Deposit $${cap} USDC/ETH into ${p.name}'s deepest curated vault on ${chain} and verify receipt share accrual.`,
      cost: `$${cap} deposit + ${gas.label}`,
      time: '15 minutes',
    };
    cadence = {
      text: `Rebalance once every 14 days across ${p.name} vaults on ${chain} to preserve active-epoch multipliers.`,
      cost: `$${(gas.weeklyUsd * 2).toFixed(2)} per rebalance`,
      time: '10 minutes every 2 weeks',
    };
  } else if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    primary = {
      text: `Supply $${cap} blue-chip collateral on ${p.name} (${chain}) and borrow 35% LTV in stables to earn supply + borrow points.`,
      cost: `$${cap} collateral + ${gas.label}`,
      time: '20 minutes',
    };
    cadence = {
      text: `Verify health factor weekly and cycle 10% of borrow balance once per epoch so active-borrower snapshots stay green.`,
      cost: `$${gas.weeklyUsd.toFixed(2)}/wk gas + ~2% net borrow spread`,
      time: '10 minutes a week',
    };
  } else if (cat.includes('dex') || cat.includes('yield') || cat.includes('liquidity') || cat.includes('farm')) {
    primary = {
      text: `Provide $${cap} liquidity to ${p.name}'s core stable/major pair on ${chain} to combine swap fees with LP points.`,
      cost: `$${cap} LP capital + ${gas.label}`,
      time: '15 minutes',
    };
    cadence = {
      text: `Route 2 organic swaps ($30-$50 each) per week on ${p.name} (${chain}) so trader and LP tiers both qualify.`,
      cost: `$${(gas.txUsd * 2 + 0.15).toFixed(2)}/wk in gas and swap fees`,
      time: '10 minutes a week',
    };
  } else if (cat.includes('derivative') || cat.includes('perpetual') || cat.includes('basis')) {
    primary = {
      text: `Deposit $${cap} USDC margin on ${p.name} (${chain}) and open a hedged low-leverage position across funding epochs.`,
      cost: `$${cap} margin + ${gas.label}`,
      time: '20 minutes',
    };
    cadence = {
      text: `Maintain $500+ weekly maker/taker volume on ${p.name} over 2+ UTC days per week while holding open interest.`,
      cost: `$${(gas.weeklyUsd + 0.5).toFixed(2)}/wk maker/taker fees & funding`,
      time: '15 minutes a week',
    };
  } else if (cat.includes('rwa') || cat.includes('payment')) {
    primary = {
      text: `Mint or hold $${cap} of ${p.name}'s yield-bearing asset on ${chain} and complete any required on-chain attestation.`,
      cost: `$${cap} principal + ${gas.label}`,
      time: '20 minutes',
    };
    cadence = {
      text: `Roll accrued monthly yield on ${p.name} (${chain}) without dipping principal below $${cap}.`,
      cost: `$${gas.txUsd.toFixed(2)} monthly claim gas`,
      time: '5 minutes a month',
    };
  } else {
    primary = {
      text: `Deploy $${cap} USDC into ${p.name}'s core contract on ${chain} and log the position receipt token.`,
      cost: `$${cap} principal + ${gas.label}`,
      time: '15 minutes',
    };
    cadence = {
      text: `Execute one qualifying on-chain action (top-up, claim, or governance vote) weekly on ${chain}.`,
      cost: `$${gas.weeklyUsd.toFixed(2)}/wk gas`,
      time: '10 minutes a week',
    };
  }

  const steps: FarmStep[] = [
    {
      text: `Fund a dedicated ${chain} wallet with $${cap} plus gas reserve ($${econ.gas_cost_usd.toFixed(2)} budgeted across ${econ.hold_days}d).`,
      cost: `$${econ.gas_cost_usd.toFixed(2)} total budgeted gas`,
      time: '5 minutes',
    },
    primary,
    cadence,
  ];

  if (p.chains.length >= 2) {
    const second = p.chains[1]!;
    const g2 = gasProfile(second);
    steps.push({
      text: `Mirror a $${Math.round(cap * 0.35)} secondary position on ${second} to qualify if snapshots weight multi-chain activity.`,
      cost: `$${Math.round(cap * 0.35)} secondary deposit + ${g2.label}`,
      time: '15 minutes',
    });
  }

  steps.push(
    {
      text: `Hold uninterrupted for ${econ.hold_days} days (${econ.verdict}: est. $${econ.est_airdrop_usd.toFixed(0)} return vs $${econ.total_cost_usd.toFixed(2)} total cost = ${econ.hourly_ev_usd >= 0 ? '+$' : '-$'}${Math.abs(econ.hourly_ev_usd).toFixed(1)}/hr).`,
      cost: `$${econ.total_cost_usd.toFixed(2)} gas + 4% opportunity cost`,
      time: `${econ.hold_days} days (${econ.total_hours}h active)`,
    },
    {
      text: `At TGE, verify ${p.name}'s official claim contract from its protocol domain before claiming and unwinding the farming wallet.`,
      cost: `$${gas.txUsd.toFixed(2)} claim gas only`,
      time: '10 minutes',
    },
  );

  return steps;
}

// ---------------------------------------------------------------- board + full 758 audit

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL) {
  const fitted = fitModels(snapshot, model);
  const watchlistSet = new Set(snapshot.watchlist);

  const rankedList: Array<{ p: SnapshotProtocol; tier: 'watchlist' | 'parent' | 'early' }> = [];
  const liveList: SnapshotProtocol[] = [];
  const excludedList: ExcludedRow[] = [];

  let cexCount = 0;
  let infraCount = 0;
  let wlCount = 0;
  let parentCount = 0;
  let earlyCount = 0;
  let livePricedCount = 0;
  let liveUnpricedCount = 0;

  for (const p of snapshot.protocols) {
    if (p.category === 'CEX') {
      cexCount++;
      excludedList.push({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason: 'CEX (centralized exchange)' });
      continue;
    }
    if (!isPreToken(p)) {
      liveList.push(p);
      if (p.mcap_usd !== null && p.mcap_usd > 0) livePricedCount++;
      else liveUnpricedCount++;
      continue;
    }
    if (watchlistSet.has(p.slug)) {
      wlCount++;
      rankedList.push({ p, tier: 'watchlist' });
      continue;
    }
    if (!isCleanProtocol(p)) {
      infraCount++;
      const reason = p.category && EXCLUDE_CATS.has(p.category)
        ? `Excluded category (${p.category})`
        : VERSIONED.test(p.name)
          ? 'Versioned pool / fork'
          : 'Wrapped / staked derivative';
      excludedList.push({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason });
      continue;
    }
    if (p.tvl_usd >= snapshot.floor_usd) {
      parentCount++;
      rankedList.push({ p, tier: 'parent' });
    } else {
      earlyCount++;
      rankedList.push({ p, tier: 'early' });
    }
  }

  const scored = rankedList.map(({ p, tier }) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const pred = fitted.predictProtocol(p);
    const econ = computeFarmEcon(p, age, pred.implied, model);
    return { p, tier, age, pred, econ };
  });

  scored.sort((a, b) => b.pred.implied - a.pred.implied || cmpStr(a.p.slug, b.p.slug));
  const impliedArr = scored.map((s) => s.pred.implied);

  const board: BoardRow[] = scored.map((s, idx) => {
    // Deterministic rank interval: where [lowUsd, highUsd] lands on the sorted board
    let rankLow = 1;
    let rankHigh = scored.length;
    for (let k = 0; k < impliedArr.length; k++) {
      if (impliedArr[k]! > s.pred.highUsd) rankLow = k + 2;
      if (impliedArr[k]! >= s.pred.lowUsd) rankHigh = k + 1;
    }
    rankLow = Math.min(idx + 1, Math.max(1, rankLow));
    rankHigh = Math.max(idx + 1, Math.min(scored.length, rankHigh));
    return {
      rank: idx + 1,
      rank_low: rankLow,
      rank_high: rankHigh,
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
      cond_mcap_usd: s.pred.condMcap,
      token_odds: s.pred.tokenOdds,
      implied_value_usd: s.pred.implied,
      low_usd: s.pred.lowUsd,
      high_usd: s.pred.highUsd,
      farm_econ: s.econ,
      farm_steps: farmSteps(s.p, s.econ).map(stepText),
    };
  });

  const audit: UniverseAudit = {
    total: snapshot.protocols.length,
    ranked_pre_token: board.length,
    watchlist: wlCount,
    parent_linked: parentCount,
    early_below_floor: earlyCount,
    live_token_total: liveList.length,
    live_priced: livePricedCount,
    live_unpriced: liveUnpricedCount,
    excluded_cex: cexCount,
    excluded_infra_wrapped: infraCount,
  };

  return { board, liveList, excludedList, audit, fitted };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, liveList, excludedList, audit, fitted } = buildBoard(snapshot, model);

  const live: LiveRow[] = liveList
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

  const excluded = excludedList.sort((a, b) => b.tvl_usd - a.tvl_usd || cmpStr(a.slug, b.slug));

  const preCatCount = new Map<string, number>();
  for (const r of board) {
    const c = r.category ?? 'Other';
    preCatCount.set(c, (preCatCount.get(c) ?? 0) + 1);
  }
  const peerCatRatios = new Map<string, number[]>();
  for (const p of fitted.peerPoints) {
    const arr = peerCatRatios.get(p.category) ?? [];
    arr.push(p.mcap_usd / p.tvl_usd);
    peerCatRatios.set(p.category, arr);
  }
  const categoryBenchmarks: CategoryBenchmark[] = [];
  for (const [cat, st] of Object.entries(fitted.catStats)) {
    const preN = preCatCount.get(cat) ?? 0;
    const ratios = peerCatRatios.get(cat) ?? [];
    if (preN === 0 && ratios.length === 0) continue;
    categoryBenchmarks.push({
      category: cat,
      peer_count: ratios.length,
      pre_count: preN,
      raw_median_ratio: round4(ratios.length > 0 ? median(ratios) : 0),
      token_rate: round4(st.pos / Math.max(1, st.total)),
    });
  }
  categoryBenchmarks.sort((a, b) => b.pre_count - a.pre_count || b.peer_count - a.peer_count || cmpStr(a.category, b.category));

  const totalImplied = board.reduce((s, r) => s + r.implied_value_usd, 0);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    audit,
    validation: fitted.validation,
    total_implied_usd: totalImplied,
    category_benchmarks: categoryBenchmarks,
    cat_odds_map: fitted.catStats,
    peers: fitted.peerPoints,
    universe: fitted.universePoints,
    rows: board.map((r) => ({
      rank: r.rank,
      rank_low: r.rank_low,
      rank_high: r.rank_high,
      slug: r.slug,
      name: r.name,
      tier: r.tier,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      cond_mcap_usd: r.cond_mcap_usd,
      token_odds: r.token_odds,
      implied_value_usd: r.implied_value_usd,
      low_usd: r.low_usd,
      high_usd: r.high_usd,
      farm_econ: r.farm_econ,
    })),
    live,
    excluded,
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
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('missing as_of');
  if (typeof o.source !== 'string') throw new SnapshotError('missing source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('missing floor_usd');
  if (!Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) throw new SnapshotError('missing protocols or watchlist');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`protocol ${i} invalid`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} missing required fields`);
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
  if (missing.length > 0) return `misses ${missing.length} watchlist slugs`;
  if (board.length < 100 || board.length > 4000) return `board length ${board.length} outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share identical implied value';
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} invalid step count`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} invalid step length ${t.length}`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} invalid implied value`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
