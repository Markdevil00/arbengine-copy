// RLP-encoded EIP-1559 transaction signing + broadcast, using the in-browser
// secp256k1 signer. Lets the engine submit raw transactions on chains where the
// signer EOA owns the executor and holds native gas.
import { rpc, getNonce, getTxReceipt } from './rpcProvider';
import { signHash } from './secp256k1';
import { strip } from './abi';

function encInt(n) {
  const v = BigInt(n);
  if (v === 0n) return '';
  const h = v.toString(16);
  return h.length % 2 ? '0' + h : h;
}
function encBytes(b) {
  const s = strip(b);
  if (s === '') return '';
  return s;
}
function encLen(n) {
  if (n < 56) return (0x80 + n).toString(16).padStart(2, '0');
  const h = n.toString(16);
  const lp = h.length % 2 ? '0' + h : h;
  return (0xb7 + lp.length / 2).toString(16).padStart(2, '0') + lp;
}
function rlp(item) {
  if (item === null || item === undefined) return '80';
  if (typeof item === 'string') {
    const s = strip(item);
    if (s.length === 0) return '80';
    if (s.length / 2 === 1 && parseInt(s, 16) < 0x80) return s;
    return encLen(s.length / 2) + s;
  }
  if (typeof item === 'bigint' || typeof item === 'number') {
    const v = BigInt(item);
    if (v === 0n) return '80';
    const h = v.toString(16);
    return encLen(h.length / 2) + h;
  }
  if (Array.isArray(item)) {
    let body = '';
    for (const i of item) body += rlp(i);
    return encLen(body.length / 2) + body;
  }
  throw new Error('rlp: bad item');
}

export async function signEIP1559(priv, tx, chainId) {
  const unsigned = [
    chainId,
    tx.nonce,
    tx.maxPriorityFeePerGas,
    tx.maxFeePerGas,
    tx.gasLimit,
    tx.to,
    tx.value || 0n,
    tx.data || '0x',
    [],
  ];
  const hash = '0x' + rlp(unsigned);
  const { keccak_256 } = await import('js-sha3');
  const digest = '0x' + keccak_256(strip(hash));
  const sig = await signHash(priv, digest);
  const v = sig.v + 35 + 2 * chainId;
  const signed = [
    tx.nonce,
    tx.maxPriorityFeePerGas,
    tx.maxFeePerGas,
    tx.gasLimit,
    tx.to,
    tx.value || 0n,
    tx.data || '0x',
    [],
    v,
    sig.r,
    sig.s,
  ];
  return '0x' + rlp(signed);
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