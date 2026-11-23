// ERC-4337 v0.7 SimpleAccount call encoding.
// v0.7 batches are executeBatch((address target, uint256 value, bytes data)[]) — a real
// Call[] tuple with per-call value, not the v0.6 parallel-array overload.
import { strip, word, addrWord, selector, requireAddress, requireBytes, requireUint } from '@/lib/abi';

const BATCH = selector('executeBatch((address,uint256,bytes)[])');
const SINGLE = selector('execute(address,uint256,bytes)');
const bytes = data => word(strip(data).length / 2) + strip(data).padEnd(Math.ceil(strip(data).length / 64) * 64, '0');

export function normalizeAccountCalls(calls) {
  if (!Array.isArray(calls) || !calls.length) throw new Error('At least one account call is required.');
  return calls.map(call => ({
    target: requireAddress(call.target, 'Call target'),
    data: requireBytes(call.data, 'Inner call data'),
    value: requireUint(call.value ?? 0n, 256, 'Call value'),
  }));
}

export function encodeAccountCalls(input) {
  const calls = normalizeAccountCalls(input);
  if (calls.length === 1 && calls[0].value !== 0n) {
    const call = calls[0];
    return '0x' + SINGLE + addrWord(call.target) + word(call.value) + word(96) + bytes(call.data);
  }
  const n = calls.length;
  const offsets = [];
  const tuples = [];
  let offset = n * 32; // offsets are relative to the tuple array data, after its length word
  for (const call of calls) {
    const dataBlob = bytes(call.data);
    offsets.push(word(offset));
    tuples.push(addrWord(call.target) + word(call.value) + word(96) + dataBlob);
    offset += 3 * 32 + dataBlob.length / 2;
  }
  const array = word(n) + offsets.join('') + tuples.join('');
  return '0x' + BATCH + word(32) + array;
}

export function decodeAccountCalls(callData) {
  const raw = strip(requireBytes(callData));
  const sig = raw.slice(0, 8), data = raw.slice(8), length = data.length / 2;
  const read = offset => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + 32 > length) throw new Error('Malformed account call offset.');
    return BigInt('0x' + data.slice(offset * 2, offset * 2 + 64));
  };
  const pointer = offset => {
    const n = read(offset);
    if (n > BigInt(length) || n % 32n !== 0n) throw new Error('Malformed account call pointer.');
    return Number(n);
  };
  const address = offset => {
    const n = read(offset);
    if (n >> 160n) throw new Error('Malformed address padding.');
    return requireAddress('0x' + n.toString(16).padStart(40, '0'));
  };
  const blob = offset => {
    const n = read(offset);
    if (n > BigInt(length - offset - 32)) throw new Error('Malformed inner call length.');
    return '0x' + data.slice((offset + 32) * 2, (offset + 32 + Number(n)) * 2);
  };
  let calls;
  if (sig === SINGLE) {
    calls = [{ target: address(0), value: read(32), data: blob(pointer(64)) }];
  } else if (sig === BATCH) {
    const arr = pointer(0);
    const count = read(arr);
    if (count === 0n || count > BigInt(Math.floor(length / 32))) throw new Error('Malformed batch call count.');
    calls = Array.from({ length: Number(count) }, (_, i) => {
      const tuple = arr + 32 + pointer(arr + 32 + i * 32);
      return { target: address(tuple), value: read(tuple + 32), data: blob(tuple + pointer(tuple + 64)) };
    });
  } else {
    throw new Error('Account call uses an unsupported function selector.');
  }
  if (encodeAccountCalls(calls) !== callData.toLowerCase()) throw new Error('Account batch has noncanonical offsets, padding or trailing parameters.');
  return calls;
}

export function verifyAccountCalls(callData, expected) {
  const actual = decodeAccountCalls(callData), calls = normalizeAccountCalls(expected);
  if (actual.length !== calls.length || actual.some((call, i) => call.target !== calls[i].target || call.data !== calls[i].data || call.value !== calls[i].value)) {
    throw new Error('Encoded account calls do not match the requested execution.');
  }
  return actual;
}