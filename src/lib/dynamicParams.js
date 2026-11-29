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

export function dynamicGasMultiplier(config = {}, { hops = 4, congestion = 0.5, latencyMs = 0 } = {}) {
  const ceiling = clamp(Number(config.gas_multiplier) || 1.15, 1, 3);
  if (!dynamicEnabled(config)) return ceiling;
  const bid = clamp(Number(congestion) || 0, 0, 1);
  const overrun = clamp((Number(latencyMs) - 1500) / 4500, 0, 1);
  const hopTerm = 0.02 * Math.max(0, Number(hops) - 2);
  return round2(clamp(1 + 0.25 * bid + 0.12 * overrun + hopTerm, 1, ceiling));
}

// The application no longer imposes a max-gas ceiling. Gas headroom is calculated,
// while the RPC/bundler/chain remain the only validators of usable limits.
export function dynamicGasLimit(baseGas, config = {}, params = {}) {
  const multiplier = dynamicGasMultiplier(config, params);
  const safeBase = Number.isFinite(Number(baseGas)) ? Number(baseGas) : 0;
  const gasLimit = Math.ceil(safeBase * multiplier);
  return { multiplier, gasLimit, ceiling: 0, overCeiling: false };
}

export function gasCeilingError() {
  return null;
}
