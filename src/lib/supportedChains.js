// Mainnet chains with verified routing and flash-loan configuration. Robinhood Chain is
// deliberately not listed until this application has verified live DEX routes and a
// production flash-loan source there. EVM compatibility alone is not sufficient for execution.
export const SUPPORTED_CHAIN_IDS = Object.freeze(['base', 'arbitrum', 'polygon', 'optimism']);
