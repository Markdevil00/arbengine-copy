// Pure regression checks: fixture bytes never become market data or live operations.
import { word, addrWord, strip, selector } from '@/lib/abi';
import { encodeAccountCalls, decodeAccountCalls, verifyAccountCalls } from '@/lib/accountCalls';
import { applyGasEstimate, applyFinalPaymasterData, INITIAL_GAS, MIN_GAS, packPaymasterAndData } from '@/lib/userOpGas';
import { encodeExecuteCall } from '@/lib/executorAbi';

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const rejects = fn => { let rejected = false; try { fn(); } catch { rejected = true; } assert(rejected, 'Malformed execution was not rejected.'); };
const A = '0x' + '11'.repeat(20), B = '0x' + '22'.repeat(20);
const BATCH = selector('executeBatch((address,uint256,bytes)[])');

export default function executionEncodingTests() {
  return [
    ['SimpleAccount v0.7 batch matches canonical Call[] bytes', () => {
      const calls = [{ target: A, data: '0x12345678' }, { target: B, data: '0x' }];
      const tuple0 = addrWord(A) + word(0) + word(96) + word(4) + '12345678'.padEnd(64, '0');
      const tuple1 = addrWord(B) + word(0) + word(96) + word(0);
      const expected = '0x' + BATCH + word(32) + word(2) + word(64) + word(224) + tuple0 + tuple1;
      assert(encodeAccountCalls(calls) === expected, 'Batch offsets or selector do not match the v0.7 Call[] ABI.');
      verifyAccountCalls(expected, calls);
      return 'Two destination tuples with per-call value and bytes payloads; offsets match v0.7.';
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
      return 'v0.7 single call carries value without the batch tuple.';
    }],
    ['Malformed batches and overloads are rejected', () => {
      const data = encodeAccountCalls([{ target: A, data: '0x12345678' }, { target: B, data: '0x' }]);
      rejects(() => decodeAccountCalls(data + '00'));
      rejects(() => decodeAccountCalls('0x' + selector('executeBatch(address[],bytes[])') + strip(data).slice(8)));
      rejects(() => encodeAccountCalls([{ target: A, data: '0x1' }]));
      rejects(() => encodeAccountCalls([{ target: '0x1234', data: '0x' }]));
      return 'Trailing bytes, legacy selectors and odd hex are blocked.';
    }],
    ['v0.7 gas floors survive a low estimate without a cap', () => {
      const op = { ...INITIAL_GAS };
      const low = { callGasLimit: '0x30d4', verificationGasLimit: '0x30d4', preVerificationGas: '0x30d4', paymasterVerificationGasLimit: '0x30d4', paymasterPostOpGasLimit: '0x30d4' };
      applyGasEstimate(op, low, { gas_multiplier: 1 });
      for (const field of Object.keys(MIN_GAS)) assert(BigInt(op[field]) >= MIN_GAS[field], `${field} lost its minimum.`);
      const high = { verificationGasLimit: '0x1e8480' };
      applyGasEstimate(op, high, { gas_multiplier: 1.15 });
      assert(BigInt(op.verificationGasLimit) > 2000000n, 'A high estimate must not be capped.');
      rejects(() => applyFinalPaymasterData(op, { paymaster: '0x' + '0'.repeat(40) }));
      return 'Floors hold, high verification gas is honored, zero paymaster rejected.';
    }],
    ['v0.7 paymaster fields pack into paymasterAndData', () => {
      const op = { ...INITIAL_GAS };
      applyFinalPaymasterData(op, { paymaster: A, paymasterData: '0x1234', paymasterVerificationGasLimit: '0x20000', paymasterPostOpGasLimit: '0x10000' });
      const packed = packPaymasterAndData(op);
      assert(packed.startsWith(A), 'paymaster address must lead the packed blob.');
      assert(packed.length === 2 + 40 + 32 + 32 + 4, 'packed length must be address + two uint128 + data.');
      return 'paymaster ‖ verificationGas ‖ postOpGas ‖ data.';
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