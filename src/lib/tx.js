// RLP-encoded EIP-1559 transaction signing + broadcast, using the in-browser
// secp256k1 signer. Lets the engine submit raw transactions on chains where the
// signer EOA owns the executor and holds native gas.
import { rpc, getNonce, getTxReceipt } from './rpcProvider';
import { signHash } from './secp256k1';
import { strip, kek } from './abi';

// Canonical RLP: a single byte below 0x80 encodes as itself, every other string is
// length-prefixed, and an integer is its minimal big-endian byte string. A non-canonical
// encoding (or an odd-length integer) is what a node reports as an invalid hex string.
function encLen(n) {
  if (n < 56) return (0x80 + n).toString(16).padStart(2, '0');
  const h = n.toString(16);
  const lp = h.length % 2 ? '0' + h : h;
  return (0xb7 + lp.length / 2).toString(16).padStart(2, '0') + lp;
}
function encBytes(hex) {
  const s = strip(hex);
  if (!s) return '80';
  if (s.length === 2 && parseInt(s, 16) < 0x80) return s;
  return encLen(s.length / 2) + s;
}
function encInt(v) {
  const n = BigInt(v);
  if (n === 0n) return '80';
  let h = n.toString(16);
  if (h.length % 2) h = '0' + h;
  return encBytes(h);
}
function rlp(item) {
  if (item === null || item === undefined) return '80';
  if (typeof item === 'bigint' || typeof item === 'number') return encInt(item);
  if (Array.isArray(item)) {
    const body = item.map(rlp).join('');
    return encLen(body.length / 2) + body;
  }
  return encBytes(item);
}

// EIP-1559 (type 0x02). The signing payload AND the broadcast envelope both carry the 0x02
// type byte, and yParity is 0/1 — never a legacy v (27/28 or 35 + 2·chainId). Without the
// type byte the node decodes the payload as a legacy transaction and rejects it outright.
export async function signEIP1559(priv, tx, chainId) {
  const body = [
    tx.nonce,
    tx.maxPriorityFeePerGas,
    tx.maxFeePerGas,
    tx.gasLimit,
    tx.to,
    tx.value || 0n,
    tx.data || '0x',
    [],
  ];
  const digest = '0x' + kek('02' + rlp([chainId, ...body]));
  const sig = await signHash(priv, digest);
  return '0x02' + rlp([...body, sig.v, sig.r, sig.s]);
}

export async function sendSignedTx(rpcUrl, priv, tx, chainId) {
  const raw = await signEIP1559(priv, tx, chainId);
  const hash = await rpc(rpcUrl, 'eth_sendRawTransaction', [raw]);
  return { hash, raw };
}

export async function sendAndWait(rpcUrl, priv, tx, chainId, timeoutMs = 120000) {
  const { hash } = await sendSignedTx(rpcUrl, priv, tx, chainId);
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await getTxReceipt(rpcUrl, hash);
    if (r) return { hash, receipt: r };
    await new Promise(res => setTimeout(res, 2000));
  }
  return { hash, receipt: null };
}