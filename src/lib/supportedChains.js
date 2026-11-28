// Mainnet chains with verified chain config, DEX routing, and supported flash-loan terms.
// Robinhood Chain is intentionally excluded until a production flash-loan venue and
// verified token/DEX deployments are available; do not infer support from EVM compatibility.
export const SUPPORTED_CHAIN_IDS = Object.freeze(['base', 'arbitrum', 'polygon', 'optimism']);
