// Minimal secp256k1 for in-browser signing. BigInt constant-time-ish math, RFC6979
// deterministic nonces via WebCrypto HMAC-SHA256. Not constant-time against a local
// timing attacker — acceptable for a personal trading tool, not for a shared host.
import { keccak_256 } from 'js-sha3';

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const Gx = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const Gy = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

function inv(a, m = P) {
  let [lm, hm] = [1n, 0n], [low, high] = [a % m, m];
  while (low > 1n) {
    const r = high / low;
    const nm = hm - lm * r;
    const newhm = high - low * r;
    hm = lm;
    lm = nm;
    high = low;
    low = newhm;
  }
  return lm < 0n ? lm + m : lm;
}

function jacDouble(x1, y1, z1) {
  if (y1 === 0n) return [0n, 0n, 0n];
  const a = (x1 * x1) % P;
  const b = (y1 * y1) % P;
  const c = (b * b) % P;
  const d = 2n * ((x1 + b) ** 2n - a - c) % P;
  const e = 3n * a % P;
  const f = e * e % P;
  const x3 = (f - 2n * d) % P;
  const y3 = (e * (d - x3) - 8n * c) % P;
  const z3 = 2n * y1 * z1 % P;
  return [(x3 + P) % P, (y3 + P) % P, (z3 + P) % P];
}

function jacAdd(x1, y1, z1, x2, y2, z2) {
  if (z1 === 0n) return [x2, y2, z2];
  if (z2 === 0n) return [x1, y1, z1];
  const z1z1 = z1 * z1 % P;
  const z2z2 = z2 * z2 % P;
  const u1 = x1 * z2z2 % P;
  const u2 = x2 * z1z1 % P;
  const s1 = y1 * z2 * z2z2 % P;
  const s2 = y2 * z1 * z1z1 % P;
  if (u1 === u2) {
    if (s1 !== s2) return [0n, 0n, 0n];
    return jacDouble(x1, y1, z1);
  }
  const h = (u2 - u1 + P) % P;
  const r = (s2 - s1 + P) % P;
  const h2 = h * h % P;
  const h3 = h2 * h % P;
  const u1h2 = u1 * h2 % P;
  const x3 = (r * r - h3 - 2n * u1h2 + P) % P;
  const y3 = (r * (u1h2 - x3 + P) - s1 * h3 + P) % P;
  const z3 = h * z1 * z2 % P;
  return [(x3 + P) % P, (y3 + P) % P, (z3 + P) % P];
}

function scalarMul(k, x = Gx, y = Gy) {
  let [rx, ry, rz] = [0n, 0n, 0n];
  let [px, py, pz] = [x, y, 1n];
  let n = k;
  while (n > 0n) {
    if (n & 1n) [rx, ry, rz] = jacAdd(rx, ry, rz, px, py, pz);
    [px, py, pz] = jacDouble(px, py, pz);
    n >>= 1n;
  }
  const zinv = inv(rz);
  const zinv2 = zinv * zinv % P;
  return [(rx * zinv2) % P, (ry * zinv * zinv2) % P];
}

export function privToPubKey(d) {
  if (d <= 0n || d >= N) throw new Error('Invalid secp256k1 private key.');
  const [x, y] = scalarMul(d);
  return { x, y };
}

export function pubKeyToAddress(pub) {
  const xHex = pub.x.toString(16).padStart(64, '0');
  const yHex = pub.y.toString(16).padStart(64, '0');
  const hash = keccak_256(hexToBytes(xHex + yHex));
  return '0x' + hash.slice(-40);
}

export function addressFromPriv(d) {
  return pubKeyToAddress(privToPubKey(d));
}

function bits2int(b) {
  const h = BigInt('0x' + bytesToHex(b));
  return b.length > 32 ? h >> BigInt(b.length * 8 - 256) : h;
}

function bits2octets(b) {
  const z1 = bits2int(b);
  return z1 % N;
}

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, data);
  return new Uint8Array(sig);
}

async function rfc6979(privKey, hash) {
  const x = privKey.toString(16).padStart(64, '0');
  const h = Array.from(hash).map(b => b.toString(16).padStart(2, '0')).join('');
  const hlen = 32;
  let V = new Uint8Array(hlen).fill(0x01);
  let K = new Uint8Array(hlen).fill(0x00);
  const xBytes = hexToBytes(x);
  K = await hmac(K, concat(V, new Uint8Array([0x00]), xBytes, hash));
  V = await hmac(K, concat(V));
  K = await hmac(K, concat(V, new Uint8Array([0x01]), xBytes, hash));
  V = await hmac(K, concat(V));
  while (true) {
    V = await hmac(K, concat(V));
    const k = bits2int(V);
    if (k > 0n && k < N) return k;
    K = await hmac(K, concat(V, new Uint8Array([0x00])));
    V = await hmac(K, concat(V));
  }
}

function hexToBytes(h) {
  const s = h.replace(/^0x/, '');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}
function concat(...arrs) {
  const total = arrs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
function bytesToHex(b) { return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join(''); }

// Sign a 32-byte hash. Returns { r, s, v } with v = recovery id (0/1).
export async function signHash(privKey, hashHex) {
  const hash = hexToBytes(hashHex);
  const z = bits2octets(hash);
  let k = await rfc6979(privKey, hash);
  let [x, y] = scalarMul(k);
  let r = x % N;
  if (r === 0n) { k = await rfc6979(privKey, hash); [x, y] = scalarMul(k); r = x % N; }
  let s = (inv(k, N) * (z + r * privKey)) % N;
  let recovery = (y & 1n) === 0n ? 0 : 1;
  if (x >= N) recovery ^= 2;
  if (s > N / 2n) { s = N - s; recovery ^= 1; }
  return {
    r: '0x' + r.toString(16).padStart(64, '0'),
    s: '0x' + s.toString(16).padStart(64, '0'),
    v: recovery,
  };
}

export function eip191Hash(messageHex) {
  const prefix = new TextEncoder().encode('\x19Ethereum Signed Message:\n32');
  return '0x' + keccak_256(concat(prefix, hexToBytes(messageHex)));
}

export function randomPrivateKey() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  let d = BigInt('0x' + bytesToHex(b)) % N;
  if (d === 0n) d = 1n;
  return d;
}