// Deterministically apportion a batch's measured UserOperation gas/cost without floating-point ratios.
// Route weights are integers (for example, actual gas measurements for the route shape).
export function apportionInteger(total, weights) {
  const amount = BigInt(total);
  if (amount < 0n) throw new RangeError('Total must be non-negative.');
  if (!Array.isArray(weights) || weights.length === 0) return [];
  const normalized = weights.map((weight) => {
    const value = BigInt(weight);
    if (value < 0n) throw new RangeError('Weights must be non-negative.');
    return value;
  });
  const sum = normalized.reduce((acc, weight) => acc + weight, 0n);
  const effective = sum === 0n ? normalized.map(() => 1n) : normalized;
  const denominator = sum === 0n ? BigInt(weights.length) : sum;
  let assigned = 0n;
  const shares = effective.map((weight, index) => {
    // Put integer rounding remainder on the last route so shares always reconcile exactly.
    if (index === effective.length - 1) return amount - assigned;
    const share = (amount * weight) / denominator;
    assigned += share;
    return share;
  });
  return shares;
}
