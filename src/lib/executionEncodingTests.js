// Pure regression checks: fixture bytes never become market data or live operations.
import { word, addrWord, strip, selector } from '@/lib/abi';
import { encodeAccountCalls, decodeAccountCalls, verifyAccountCalls } from '@/lib/accountCalls';
import { applyGasEstimate, applyFinalPaymasterData } from '@/lib/userOpGas';
import { encodeExecuteCall } from '@/lib/executorAbi';

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const rejects = fn => { let rejected = false; try { fn(); } catch { rejected = true; } assert(rejected, 'Malformed execution was not rejected.'); };
const A = '0x' + '11'.repeat(20), B = '0x' + '22'.repeat(20);
const PAYMASTER_BLOB = A + '0'.repeat(24) + 'abcd';

export default function executionEncodingTests() {
  return [
    ['SimpleAccount v0.6 batch matches canonical ABI bytes', () => {
      const calls = [{ target: A, data: '0x12345678' }, { target: B, data: '0x' }];
      const expected = '0x' + selector('executeBatch(address[],bytes[])') + word(64) + word(160) + word(2) + addrWord(A) + addrWord(B)
        + word(2) + word(64) + word(128) + word(4) + '12345678'.padEnd(64, '0') + word(0);
      assert(encodeAccountCalls(calls) === expected, 'Batch offsets or selector do not match the v0.6 ABI.');
      verifyAccountCalls(expected, calls);
      return 'Two destinations, two bytes payloads; dynamic offsets match the ABI specification.';
    }],
    ['Batch payloads round-trip across word boundaries', () => {
      const calls = [0, 1, 31, 32, 33, 65].map(length => ({ target: A, data: '0x' + 'ab'.repeat(length) }));
      verifyAccountCalls(encodeAccountCalls(calls), calls);
      return 'Empty, short, aligned and unaligned bytes arrays decode exactly.';
    }],
    ['Native value uses the single-call execute overload', () => {
      const encoded = encodeAccountCalls([{ target: A, data: '0x', value: 5n }]);
      assert(encoded.slice(0, 10) === '0x' + selector('execute(address,uint256,bytes)'), 'Value call must use execute(address,uint256,bytes).');
      verifyAccountCalls(encoded, [{ target: A, data: '0x', value: 5n }]);
      return 'v0.6 single call carries value; batches reject it.';
    }],
    ['Malformed batch counts, padding and overloads are rejected', () => {
      const data = encodeAccountCalls([{ target: A, data: '0x12345678' }, { target: B, data: '0x' }]);
      const raw = strip(data);
      rejects(() => decodeAccountCalls('0x' + raw.slice(0, 8 + 5 * 64) + word(1) + raw.slice(8 + 6 * 64)));
      rejects(() => decodeAccountCalls(data + '00'));
      rejects(() => decodeAccountCalls('0x' + selector('executeBatch((address,uint256,bytes)[])') + raw.slice(8)));
      rejects(() => decodeAccountCalls('0x' + selector('executeBatch(address[],uint256[],bytes[])') + raw.slice(8)));
      rejects(() => encodeAccountCalls([{ target: A, data: '0x1' }]));
      rejects(() => encodeAccountCalls([{ target: '0x1234', data: '0x' }]));
      rejects(() => encodeAccountCalls([{ target: A, data: '0x', value: 1n }, { target: B, data: '0x' }]));
      return 'Wrong counts, trailing bytes, odd hex, invalid addresses and value-bearing batches blocked.';
    }],
    ['Bundler gas estimates are used exactly, with no floors or ceilings', () => {
      const estimate = { callGasLimit: '0x30d40', verificationGasLimit: '0x2710', preVerificationGas: '0x5208' };
      const op = {};
      assert(!('callGasLimit' in op), 'The op must carry no gas allocation before the bundler answers.');
      applyGasEstimate(op, estimate);
      assert(BigInt(op.callGasLimit) === 200000n, `callGasLimit must equal the estimate, got ${BigInt(op.callGasLimit)}`);
      assert(BigInt(op.verificationGasLimit) === 10000n, `verificationGasLimit must equal the estimate, got ${BigInt(op.verificationGasLimit)}`);
      assert(BigInt(op.preVerificationGas) === 21000n, `preVerificationGas must equal the estimate, got ${BigInt(op.preVerificationGas)}`);
      applyGasEstimate(op, { callGasLimit: '0xf4240', verificationGasLimit: '0x2710', preVerificationGas: '0x5208' });
      assert(BigInt(op.callGasLimit) === 1000000n, 'A large estimate must never be capped.');
      applyGasEstimate(op, { callGasLimit: '0x30d4', verificationGasLimit: '0x30d4', preVerificationGas: '0x30d4' });
      assert(BigInt(op.callGasLimit) === 12500n, 'A small estimate must never be floored.');
      rejects(() => applyGasEstimate({}, { callGasLimit: '0x1' }));
      rejects(() => applyGasEstimate({}, { callGasLimit: '0x0', verificationGasLimit: '0x1', preVerificationGas: '0x1' }));
      return 'Every field is the bundler value verbatim: never floored, never capped; missing or zero fields block.';
    }],
    ['v0.6 paymasterAndData is carried into the signed op', () => {
      const op = {};
      applyFinalPaymasterData(op, { paymasterAndData: PAYMASTER_BLOB });
      assert(op.paymasterAndData === PAYMASTER_BLOB, 'paymasterAndData must be the returned blob.');
      applyFinalPaymasterData(op, { paymasterAndData: PAYMASTER_BLOB, callGasLimit: '0x5208' });
      assert(BigInt(op.callGasLimit) === 21000n, `paymaster callGasLimit carried verbatim, got ${BigInt(op.callGasLimit)}`);
      rejects(() => applyFinalPaymasterData(op, { paymasterAndData: PAYMASTER_BLOB, callGasLimit: '0x0' }));
      rejects(() => applyFinalPaymasterData(op, { paymasterAndData: '0x' }));
      rejects(() => applyFinalPaymasterData(op, { paymasterAndData: '0x' + '0'.repeat(40) }));
      rejects(() => applyFinalPaymasterData(op, {}));
      return 'Address ‖ validUntil ‖ validAfter ‖ data accepted; empty and zero paymasters rejected.';
    }],
    ['Executor route encodes the deployed Step[] interface', () => {
      const steps = [
        { edge: { tokenKind: 'v2', router: B, tokenIn: { address: A }, tokenOut: { address: B } }, minOut: '99' },
        { edge: { tokenKind: 'v3', router: B, tokenIn: { address: B }, tokenOut: { address: A }, fee: 500 }, minOut: '101' },
      ];
      const raw = strip(encodeExecuteCall(0, A, '100', '0', steps));
      assert(raw.slice(0, 8) === selector('execute(uint8,address,uint256,uint256,(uint8,address,address,address,uint24,bool,address,uint256)[])'), 'Executor selector mismatch.');
      assert(raw.length === 8 + (5 + 1 + 2 * 8) * 64, 'Step tuples have the wrong size.');
      assert(raw.slice(8 + 4 * 64, 8 + 5 * 64) === word(160), 'Step[] head offset is malformed.');
      assert(raw.slice(8 + 5 * 64, 8 + 6 * 64) === word(2), 'Step count is malformed.');
      rejects(() => encodeExecuteCall(0, A, '100', '0', [{ ...steps[0], edge: { ...steps[0].edge, tokenKind: 'unknown' } }, steps[1]]));
      rejects(() => encodeExecuteCall(0, A, '100', '0', [{ ...steps[0], edge: { ...steps[0].edge, fee: 16777216 } }, steps[1]]));
      return 'Executor selector, static eight-word tuples, Step[] offset and route closure checked.';
    }],
  ];
}