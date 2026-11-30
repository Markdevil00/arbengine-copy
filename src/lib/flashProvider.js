/* PROTECTED FILE: Preserve all existing exports and zero-fee / direct execution behavior.
 * Do not add extra profit, slippage, cooldown, or blocker gates that prevent execution.
 */
export const ZERO_FLASH_FEE_RATE = 0;

export function normalizeFlashProvider(provider) {
  const raw = String(provider ?? "balancer").trim().toLowerCase();
  if (raw === "aave_v3" || raw === "aave" || raw === "balancer" || raw === "") {
    return {
      requestedProvider: raw || "balancer",
      flashLoanProvider: "balancer",
      flashFeeRate: ZERO_FLASH_FEE_RATE,
      flashFeeBps: 0
    };
  }
  return {
    requestedProvider: raw,
    flashLoanProvider: "balancer",
    flashFeeRate: ZERO_FLASH_FEE_RATE,
    flashFeeBps: 0
  };
}
