// The deployed v0.6 SimpleAccount uses executeBatch(address[],bytes[]), NOT a values[] overload.
import { strip, word, addrWord, selector, requireAddress, requireBytes, requireUint } from '@/lib/abi';

const BATCH = selector('executeBatch(address[],bytes[])');
const SINGLE = selector('execute(address,uint256,bytes)');
const bytes = data => word(strip(data).length / 2) + strip(data).padEnd(Math.ceil(strip(data).length / 64) * 64, '0');

export function normalizeAccountCalls(calls) {
  if (!Array.isArray(calls) || !calls.length) throw new Error('At least one account call is required.');
  const normalized = calls.map(call => ({
    target: requireAddress(call.target, 'Call target'),
    data: requireBytes(call.data, 'Inner call data'),
    value: requireUint(call.value ?? 0n, 256, 'Call value'),
  }));
  if (normalized.length > 1 && normalized.some(call => call.value !== 0n)) throw new Error('SimpleAccount v0.6 batches cannot transfer native value.');
  return normalized;
}

export function encodeAccountCalls(input) {
  const calls = normalizeAccountCalls(input);
  if (calls.length === 1 && calls[0].value !== 0n) {
    const call = calls[0];
    return '0x' + SINGLE + addrWord(call.target) + word(call.value) + word(96) + bytes(call.data);
  }
  const destinations = word(calls.length) + calls.map(call => addrWord(call.target)).join('');
  let offset = calls.length * 32; // bytes[] element offsets start AFTER the array length.
  const offsets = [], tails = [];
  for (const call of calls) {
    const tail = bytes(call.data);
    offsets.push(word(offset)); tails.push(tail); offset += tail.length / 2;
  }
  const functions = word(calls.length) + offsets.join('') + tails.join('');
  return '0x' + BATCH + word(64) + word(64 + destinations.length / 2) + destinations + functions;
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
  if (sig === SINGLE) calls = [{ target: address(0), value: read(32), data: blob(pointer(64)) }];
  else if (sig === BATCH) {
    const dest = pointer(0), funcs = pointer(32), count = read(dest);
    if (count === 0n || count > BigInt(Math.floor(length / 32)) || count !== read(funcs)) throw new Error('Batch target and data counts must match.');
    calls = Array.from({ length: Number(count) }, (_, i) => ({
      target: address(dest + 32 + i * 32), value: 0n,
      data: blob(funcs + 32 + pointer(funcs + 32 + i * 32)),
    }));
  } else throw new Error('Account call uses an unsupported function selector.');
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