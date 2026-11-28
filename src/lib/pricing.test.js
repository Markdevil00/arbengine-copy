import test from 'node:test';
import assert from 'node:assert/strict';
import { priceCacheKey, usdToBaseUnits } from './pricing.js';

const edge = {
  tokenIn: { address: '0x0000000000000000000000000000000000000001', decimals: 18 },
  tokenOut: { address: '0x0000000000000000000000000000000000000002', decimals: 6 },
  dexId: 'dex', fee: 3000, stable: false, router: '0xrouter', quoter: '0xquoter', factory: '0xfactory',
};

test('price cache identities are scoped to RPC, chain, block, and pool inventory', () => {
  const base = priceCacheKey('https://rpc-a.invalid', 'base', '0x10', 'pool-set');
  assert.notEqual(base, priceCacheKey('https://rpc-b.invalid', 'base', '0x10', 'pool-set'));
  assert.notEqual(base, priceCacheKey('https://rpc-a.invalid', 'arbitrum', '0x10', 'pool-set'));
  assert.notEqual(base, priceCacheKey('https://rpc-a.invalid', 'base', '0x11', 'pool-set'));
  assert.notEqual(base, priceCacheKey('https://rpc-a.invalid', 'base', '0x10', 'different-pools'));
});

test('USD probe sizing converts to token base units without float multiplication', () => {
  assert.equal(usdToBaseUnits('1.25', { priceUnits: 2_500_000_000_000n }, 6), 500n);
  assert.equal(usdToBaseUnits('1.25', { priceUnits: 0n }, 6), 0n);
  assert.equal(edge.tokenOut.decimals, 6);
});
