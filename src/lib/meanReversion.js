const DEFAULT_FLASH_FEE_RATE = 0;
const MAX_SAMPLES = 32;
const MAX_UPSTREAM = 32;
const MIN_WEIGHT = 0.8;
const MAX_WEIGHT = 2.0;

export class MeanReversionPrior {
  constructor(observations = []) {
    this.samples = Array.isArray(observations) ? observations.slice(-MAX_SAMPLES) : [];
    this.mean = 0;
    this.weight = 1;
    this.recompute();
  }

  record(spreadBps) {
    const v = Number(spreadBps);
    if (!Number.isFinite(v)) return this;
    this.samples.push(v);
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    this.recompute();
    return this;
  }

  recompute() {
    const n = this.samples.length;
    if (!n) {
      this.mean = 0;
      this.weight = 1;
      return;
    }
    let sum = 0;
    for (let i = 0; i < n; i++) sum += this.samples[i];
    this.mean = sum / n;
    const last = this.samples[n - 1];
    const delta = last - this.mean;
    const w = 1 + Math.max(-0.2, Math.min(1.0, delta / 50));
    this.weight = Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, w));
  }
}

export function scoreMeanReversionRoute(opp, prior, flashFeeRate = DEFAULT_FLASH_FEE_RATE) {
  const gross = Number(opp?.spreadBps ?? opp?.grossSpreadBps ?? 0);
  const feeBps = Number.isFinite(Number(flashFeeRate)) ? Number(flashFeeRate) * 10000 : 0;
  const netSpreadBps = gross - feeBps;
  const weight = prior && Number.isFinite(Number(prior.weight)) ? Number(prior.weight) : 1;
  const tieBreakBonus = (weight - 1) * 0.15;
  return {
    netSpreadBps,
    priorWeight: weight,
    reversionScore: netSpreadBps + tieBreakBonus,
    meanReverting: weight > 1
  };
}

export function selectReversionCandidates(candidates = [], priorsByKey = null, opts = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  if (candidates.length === 1) return candidates;

  const feeRate = Number.isFinite(Number(opts?.flashFeeRate))
    ? Number(opts.flashFeeRate)
    : DEFAULT_FLASH_FEE_RATE;
  const feeBps = feeRate * 10000;
  const cap = Number.isFinite(Number(opts?.maxUpstream))
    ? Math.max(1, Math.min(MAX_UPSTREAM, Number(opts.maxUpstream)))
    : MAX_UPSTREAM;
  const minNetSpreadBps = Number.isFinite(Number(opts?.minNetSpreadBps))
    ? Number(opts.minNetSpreadBps)
    : -Infinity;

  const picked = [];
  for (let i = 0; i < candidates.length; i++) {
    const opp = candidates[i];
    if (!opp) continue;
    const gross = Number(opp?.spreadBps ?? opp?.grossSpreadBps ?? 0);
    const netSpread = gross - feeBps;
    if (!Number.isFinite(netSpread) || netSpread < minNetSpreadBps) continue;

    let prior = null;
    if (priorsByKey && typeof opp?._routeKey === "string" && opp._routeKey.length > 0) {
      prior = priorsByKey.get(opp._routeKey) || null;
    }
    const weight = prior && Number.isFinite(Number(prior.weight))
      ? Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, Number(prior.weight)))
      : 1;
    const preScore = netSpread + (weight - 1) * 0.25;

    picked.push({
      idx: i,
      preScore,
      netSpread,
      opp: {
        ...opp,
        blockNumber: opp?.blockNumber ?? null,
        timestampMs: opp?.timestampMs ?? null,
        reversionWeight: weight,
        reversionPreScore: preScore
      }
    });
  }

  if (picked.length <= 1) {
    return picked.length === 1 ? [picked[0].opp] : [];
  }

  picked.sort((a, b) => (b.preScore - a.preScore) || (a.idx - b.idx));
  const limit = Math.min(picked.length, cap);
  const out = new Array(limit);
  for (let i = 0; i < limit; i++) {
    out[i] = picked[i].opp;
  }
  return out;
}
