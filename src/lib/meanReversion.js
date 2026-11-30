// Modified mean-reversion model, fitted on the settlement plane's own spread history.
//
// Textbook AR(1) is fitted on log spread, then discounted by a Hurst (R/S) proxy,
// half-life window, and current z-score stretch. The bounded weight orders scan work;
// exact net and settlement remain authoritative.
export const REVERSION_MIN_SAMPLES = 6;

const DEFAULT_FLASH_FEE_RATE = 0;
const MAX_SAMPLES = 32;
const MAX_UPSTREAM = 32;
const MIN_WEIGHT = 0.8;
const MAX_WEIGHT = 2.0;

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

function std(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

// Lag-1 OLS coefficient of the (log) spread on its own previous value.
export function fitAr1(series) {
  if (series.length < 3) return { phi: 1, sigma: 0 };
  const m = mean(series);
  let num = 0;
  let den = 0;
  for (let i = 1; i < series.length; i++) {
    num += (series[i] - m) * (series[i - 1] - m);
    den += (series[i - 1] - m) ** 2;
  }
  if (den <= 0) return { phi: 1, sigma: 0 };
  return { phi: Math.max(-1, Math.min(1, num / den)), sigma: std(series) };
}

// Polls for half the deviation to decay. phi >= 1 (random walk or trend) has none.
export function halfLifePolls(phi) {
  if (!(phi > 0) || phi >= 1) return Infinity;
  return Math.log(0.5) / Math.log(phi);
}

// Rescaled-range Hurst proxy: < 0.5 reverting, > 0.5 trending.
export function hurstProxy(series) {
  if (series.length < 8) return 0.5;
  const m = mean(series);
  let cum = 0;
  const dev = series.map(v => (cum += v - m));
  const R = Math.max(...dev) - Math.min(...dev);
  const S = std(series) || 1e-10;
  if (R === 0) return 0.5;
  return Math.log(R / S) / Math.log(series.length);
}

export function meanReversionPrior(observations, options = {}) {
  const minSamples = options.minSamples ?? REVERSION_MIN_SAMPLES;
  const spreads = (observations || [])
    .map(o => Number(o && typeof o === 'object' ? o.spreadBps : o))
    .filter(v => Number.isFinite(v) && v > 0);
  if (spreads.length < minSamples) {
    return { weight: 1, samples: spreads.length, phi: null, halfLifePolls: null, hurst: null, zScore: null, meanSpread: spreads.length ? mean(spreads) : 0, warming: true };
  }
  const logs = spreads.map(v => Math.log1p(v));
  const { phi } = fitAr1(logs);
  const halfLife = halfLifePolls(phi);
  const m = mean(logs);
  const s = std(logs);
  const zScore = s > 0 ? (logs[logs.length - 1] - m) / s : 0;
  const hurst = hurstProxy(logs);

  const phiScore = clamp01((1 - phi) / 0.7);
  const hurstScore = clamp01((0.5 - hurst) / 0.5);
  const stretch = clamp01(Math.abs(zScore) / 2);
  const halfLifeScore = Number.isFinite(halfLife)
    ? clamp01(1 - Math.abs(Math.log2(Math.max(halfLife, 0.5)) - 1) / 3)
    : 0;
  const composite = 0.45 * phiScore + 0.3 * hurstScore + 0.15 * stretch + 0.1 * halfLifeScore;

  return {
    weight: 0.8 + 0.5 * composite,
    samples: spreads.length,
    phi,
    halfLifePolls: Number.isFinite(halfLife) ? halfLife : null,
    hurst,
    zScore,
    meanSpread: mean(spreads),
    warming: false,
  };
}

// Bounded rolling prior used by the optimizer when it has its own route observations.
export class MeanReversionPrior {
  constructor(observations = []) {
    this.samples = (Array.isArray(observations) ? observations : [])
      .map(o => Number(o && typeof o === 'object' ? o.spreadBps : o))
      .filter(Number.isFinite)
      .slice(-MAX_SAMPLES);
    this.mean = 0;
    this.weight = 1;
    this.recompute();
  }

  record(spreadBps) {
    const value = Number(spreadBps);
    if (!Number.isFinite(value)) return this;
    this.samples.push(value);
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    this.recompute();
    return this;
  }

  recompute() {
    this.mean = mean(this.samples);
    const model = meanReversionPrior(this.samples);
    this.weight = Math.max(MIN_WEIGHT, Math.min(1.3, model.weight));
    this.model = model;
    return this;
  }
}

export function scoreMeanReversionRoute(opp, prior, flashFeeRate = DEFAULT_FLASH_FEE_RATE) {
  const gross = Number(opp?.spreadBps ?? opp?.grossSpreadBps ?? 0);
  const feeBps = Number.isFinite(Number(flashFeeRate)) ? Number(flashFeeRate) * 10000 : 0;
  const netSpreadBps = gross - feeBps;
  const weight = prior && Number.isFinite(Number(prior.weight)) ? Number(prior.weight) : 1;
  const tieBreakBonus = (weight - 1) * 0.15;
  return { netSpreadBps, priorWeight: weight, reversionScore: netSpreadBps + tieBreakBonus, meanReverting: weight > 1 };
}

export function selectReversionCandidates(candidates = [], priorsByKey = null, opts = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  const feeRate = Number.isFinite(Number(opts?.flashFeeRate)) ? Number(opts.flashFeeRate) : DEFAULT_FLASH_FEE_RATE;
  const feeBps = feeRate * 10000;
  const cap = Number.isFinite(Number(opts?.maxUpstream))
    ? Math.max(1, Math.min(MAX_UPSTREAM, Math.floor(Number(opts.maxUpstream))))
    : MAX_UPSTREAM;
  const minNetSpreadBps = Number.isFinite(Number(opts?.minNetSpreadBps)) ? Number(opts.minNetSpreadBps) : -Infinity;
  const picked = [];

  for (let i = 0; i < candidates.length; i++) {
    const opp = candidates[i];
    if (!opp) continue;
    const gross = Number(opp.spreadBps ?? opp.grossSpreadBps ?? 0);
    const netSpread = gross - feeBps;
    if (!Number.isFinite(netSpread) || netSpread < minNetSpreadBps) continue;
    const prior = priorsByKey && typeof opp._routeKey === 'string' ? priorsByKey.get(opp._routeKey) : null;
    const weight = prior && Number.isFinite(Number(prior.weight))
      ? Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, Number(prior.weight)))
      : 1;
    const preScore = netSpread + (weight - 1) * 0.25;
    picked.push({ idx: i, preScore, opp: { ...opp, reversionWeight: weight, reversionPreScore: preScore } });
  }

  picked.sort((a, b) => (b.preScore - a.preScore) || (a.idx - b.idx));
  return picked.slice(0, cap).map(item => item.opp);
}
