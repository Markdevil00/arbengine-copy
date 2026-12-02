import test from 'node:test';
import assert from 'node:assert/strict';
import { readArbExecutions, ARB_EXECUTED_EVENT } from './arbEvents.js';

const address = '0x1234567890123456789012345678901234567890';
const word = (value) => BigInt(value).toString(16).padStart(64, '0');
const topicAddress = `0x${'0'.repeat(24)}${address.slice(2)}`;
const receipt = (data, addressOverride = address) => ({
  logs: [{ address: addressOverride, topics: [ARB_EXECUTED_EVENT, topicAddress], data: `0x${data}` }],
});

test('decodes ArbExecuted exactly as the compiled event ABI declares', () => {
  const decoded = readArbExecutions(receipt(word(123n) + word(456n) + word(1n)), address);
  assert.deepEqual(decoded, [{ asset: address, amount: '123', profit: '456', provider: 1 }]);
});

test('ignores malformed data and logs from another contract', () => {
  assert.deepEqual(readArbExecutions(receipt(word(1n) + word(2n)), address), []);
  assert.deepEqual(readArbExecutions(receipt(word(1n) + word(2n) + word(0n), '0x0000000000000000000000000000000000000001'), address), []);
});
