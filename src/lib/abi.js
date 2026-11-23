import { keccak_256 } from 'js-sha3';

export const strip = (v) => (v == null ? '' : String(v).replace(/^0x/i, '')).toLowerCase();
export const hexBytes = (h) => {
  const s = strip(h);
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
};
export const kek = (h) => keccak_256(hexBytes(h));
export const selector = (sig) => keccak_256(sig).slice(0, 8);
export const addrWord = (a) => strip(a).padStart(64, '0');
export const word = (v) => BigInt(v).toString(16).padStart(64, '0');
export const toHex = (v) => '0x' + strip(v);
export const qty = (v) => '0x' + BigInt(v).toString(16);

export function requireAddress(value, label = 'Address', allowZero = false) {
  if (!/^0x[\da-f]{40}$/i.test(value || '') || (!allowZero && /^0x0{40}$/i.test(value))) throw new Error(`${label} must be a valid ${allowZero ? '' : 'nonzero '}address.`);
  return value.toLowerCase();
}
export function requireBytes(value, label = 'Call data') {
  if (typeof value !== 'string' || !/^0x(?:[\da-f]{2})*$/i.test(value)) throw new Error(`${label} must contain complete hexadecimal bytes.`);
  return value.toLowerCase();
}
export function requireUint(value, bits = 256, label = 'Integer') {
  if (value == null || value === '' || (typeof value === 'number' && !Number.isSafeInteger(value))) throw new Error(`${label} must be an exact unsigned integer.`);
  const n = BigInt(value);
  if (n < 0n || n >= (1n << BigInt(bits))) throw new Error(`${label} exceeds uint${bits}.`);
  return n;
}