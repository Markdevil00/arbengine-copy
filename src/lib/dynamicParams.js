// Per-trade parameters derived from live trade data, always inside the user's own bounds.
// The configured slippage tolerance and gas multiplier are hard ceilings: a dynamic value
// can be tighter than the setting, never looser. With dynamic_params off the configured
// values are used verbatim, so a user who wants fixed numbers gets fixed numbers.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round2 = v => Math.round(v * 100) / 100;
const toBig = v => { try { return BigInt(v ?? 0); } catch { return 0n; } };

export function dynamicEnabled(config = {}) {
  return config?.dynamic_params !== false;
}

// How much of the fee is a priority bid rather than base fee: 0 calm, 1 bidding war.
export function congestionIndex({ baseFee, tip } = {}) {
  const base = Number(baseFee || 0);
  if (!(base > 0)) return 0.5;
  return clamp(Number(tip || 0) / base, 0, 2) / 2;
}

// Congestion from a fee quote (hex string or bigint), the shape both senders already hold.
export function congestionFromFees({ maxFeePerGas, maxPriorityFeePerGas } = {}) {
  const tip = toBig(maxPriorityFeePerGas);
  const maxFee = toBig(maxFeePerGas);
  return congestionIndex({ baseFee: maxFee > tip ? maxFee - tip : 0n, tip });
}

// The per-hop minOut guard. A fat edge and a busy block both justify spending more of the
// tolerance; a calm block on a thin edge tightens it so the profit is not handed to LPs.
export function dynamicSlippageBps(config = {}, { hops = 4, spreadBps = 0, congestion = 0.5 } = {}) {
  const ceiling = clamp(Math.floor(Number(config.slippage_tolerance_bps) || 30), 1, 150);
  if (!dynamicEnabled(config)) return ceiling;
  const coverage = clamp(Number(spreadBps || 0) / 120, 0, 1);
  const share = 0.6 + 0.25 * clamp(Number(congestion) || 0, 0, 1) + 0.15 * coverage;
  const floor = Math.max(1, Math.round(ceiling * 0.6));
  return clamp(Math.round(ceiling * share), Math.min(floor, ceiling), ceiling);
}

// Gas headroom: the configured multiplier is the ceiling, 1.00 the floor.
export function dynamicGasMultiplier(config = {}, { hops = 4, congestion = 0.5, latencyMs = 0 } = {}) {
  const ceiling = clamp(Number(config.gas_multiplier) || 1.15, 1, 3);
  if (!dynamicEnabled(config)) return ceiling;
  const bid = clamp(Number(congestion) || 0, 0, 1);
  const overrun = clamp((Number(latencyMs) - 1500) / 4500, 0, 1);
  const hopTerm = 0.02 * Math.max(0, Number(hops) - 2);
  return round2(clamp(1 + 0.25 * bid + 0.12 * overrun + hopTerm, 1, ceiling));
}

// The gas limit a trade reserves, priced with its own hops and block conditions, and
// measured against the user's max-gas ceiling. A route that needs more gas than the
// ceiling is reported (overCeiling) so the sender refuses it instead of sending a
// transaction that cannot fit.
export function dynamicGasLimit(baseGas, config = {}, params = {}) {
  const multiplier = dynamicGasMultiplier(config, params);
  const gasLimit = Math.ceil(Number(baseGas || 0) * multiplier);
  const ceiling = Math.max(0, Math.floor(Number(config?.max_gas_limit) || 0));
  return { multiplier, gasLimit, ceiling, overCeiling: ceiling > 0 && gasLimit > ceiling };
}

// Called with a BigInt from the sponsorship path and a number from the EOA path, so the
// value is narrowed before any Math call: Math on a BigInt throws a TypeError and would
// replace the real refusal with "Cannot convert a BigInt value to a number".
export function gasCeilingError(gasLimit, ceiling, chain) {
  const needed = Math.ceil(Number(gasLimit));
  return `Route needs ${needed.toLocaleString('en-US')} gas, above your ${Number(ceiling).toLocaleString('en-US')} max-gas ceiling${chain ? ` on ${chain}` : ''}. Raise the ceiling in Engine settings or use a shorter route.`;
}