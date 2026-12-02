// Per-trade parameters derived from live trade data.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round2 = v => Math.round(v * 100) / 100;
const toBig = v => { try { return BigInt(v ?? 0); } catch { return 0n; } };

export function dynamicEnabled(config = {}) {
  return config?.dynamic_params !== false;
}

export function congestionIndex({ baseFee, tip } = {}) {
  const base = Number(baseFee || 0);
  if (!(base > 0)) return 0.5;
  return clamp(Number(tip || 0) / base, 0, 2) / 2;
}

export function congestionFromFees({ maxFeePerGas, maxPriorityFeePerGas } = {}) {
  const tip = toBig(maxPriorityFeePerGas);
  const maxFee = toBig(maxFeePerGas);
  return congestionIndex({ baseFee: maxFee > tip ? maxFee - tip : 0n, tip });
}

export function dynamicSlippageBps(config = {}, { hops = 4, spreadBps = 0, congestion = 0.5 } = {}) {
  const ceiling = clamp(Math.floor(Number(config.slippage_tolerance_bps) || 30), 1, 150);
  if (!dynamicEnabled(config)) return ceiling;
  const coverage = clamp(Number(spreadBps || 0) / 120, 0, 1);
  const share = 0.6 + 0.25 * clamp(Number(congestion) || 0, 0, 1) + 0.15 * coverage;
  const floor = Math.max(1, Math.round(ceiling * 0.6));
  return clamp(Math.round(ceiling * share), Math.min(floor, ceiling), ceiling);
}

// Gas is never padded. No bid, no latency term, no configured multiplier: every caller receives
// the chain's or bundler's own measured figure, so the number sent is the number measured.
export function dynamicGasMultiplier() {
  return 1;
}

export function dynamicGasLimit(baseGas) {
  const safeBase = Number.isFinite(Number(baseGas)) ? Number(baseGas) : 0;
  return { multiplier: 1, gasLimit: Math.ceil(safeBase), ceiling: 0, overCeiling: false };
}

export function gasCeilingError() {
  return null;
}