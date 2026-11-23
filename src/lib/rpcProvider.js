// Direct JSON-RPC helpers (no ethers). Public-node friendly, Multicall3-batched reads.
import { strip, addrWord, word, selector } from './abi';

let idc = 1;

export async function rpc(rpcUrl, method, params, timeout = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: idc++, method, params }),
      signal: ctrl.signal,
    });
    const data = await res.json();
    if (data.error) {
      const e = new Error(`${method}: ${data.error.message || JSON.stringify(data.error)}`);
      e.data = typeof data.error.data === 'string' ? data.error.data : data.error.data?.data;
      throw e;
    }
    return data.result;
  } finally {
    clearTimeout(t);
  }
}

export function getRpcUrl(chain, config) {
  const c = config?.rpc_urls?.[chain];
  return c && c.trim() ? c : '';
}
export function resolveRpc(chain, config) {
  const u = getRpcUrl(chain, config);
  if (u) return u;
  const m = (config?.chains_enabled || []).includes(chain);
  if (!m) throw new Error(`Chain ${chain} not enabled`);
  throw new Error(`No RPC URL for ${chain}. Add one in Settings → Chains.`);
}

export async function getGasPrice(rpcUrl) {
  return parseInt(await rpc(rpcUrl, 'eth_gasPrice', []), 16);
}
export async function getBlockNumber(rpcUrl) {
  return parseInt(await rpc(rpcUrl, 'eth_blockNumber', []), 16);
}
export async function getNativeBalance(rpcUrl, address) {
  return BigInt(await rpc(rpcUrl, 'eth_getBalance', [address, 'latest']));
}
export async function getTokenBalance(rpcUrl, token, who) {
  const r = await rpc(rpcUrl, 'eth_call', [{ to: token, data: '0x' + selector('balanceOf(address)') + addrWord(who) }, 'latest']);
  return BigInt(r);
}
export async function getCode(rpcUrl, address) {
  return rpc(rpcUrl, 'eth_getCode', [address, 'latest']);
}
export async function isContract(rpcUrl, address) {
  const c = await getCode(rpcUrl, address);
  return c && c !== '0x';
}
export async function getNonce(rpcUrl, address) {
  return parseInt(await rpc(rpcUrl, 'eth_getTransactionCount', [address, 'latest']), 16);
}
export async function getLatestBlock(rpcUrl) {
  const b = await rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]);
  return {
    number: parseInt(b.number, 16),
    timestamp: parseInt(b.timestamp, 16),
    baseFee: b.baseFeePerGas ? parseInt(b.baseFeePerGas, 16) : null,
  };
}
export async function sendRawTx(rpcUrl, rawTx) {
  return rpc(rpcUrl, 'eth_sendRawTransaction', [rawTx]);
}
export async function getTxReceipt(rpcUrl, txHash) {
  return rpc(rpcUrl, 'eth_getTransactionReceipt', [txHash]);
}
export async function estimateGas(rpcUrl, txObj) {
  try { return parseInt(await rpc(rpcUrl, 'eth_estimateGas', [txObj]), 16); }
  catch { return 0; }
}
export async function chainId(rpcUrl) {
  return parseInt(await rpc(rpcUrl, 'eth_chainId', []), 16);
}

// Multicall3 aggregate3 — one eth_call batches many view calls.
const MC3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const AGG3 = selector('aggregate3((address,bool,bytes)[])');

function encodeAggregate3(calls) {
  const n = calls.length;
  const heads = [];
  const tails = [];
  let off = 32 * n;
  for (const c of calls) {
    const d = strip(c.data);
    const len = d.length / 2;
    const pad = (64 - (d.length % 64)) % 64;
    const body = d + '0'.repeat(pad);
    // allowFailure defaults to true: one reverting quote (nonexistent pool) must not sink the batch.
    const tail = addrWord(c.target) + word(c.allowFailure === false ? 0 : 1) + word(96) + word(len) + body;
    heads.push(word(off));
    tails.push(tail);
    off += tail.length / 2;
  }
  return '0x' + AGG3 + word(32) + word(n) + heads.join('') + tails.join('');
}

function decodeAggregate3(hex) {
  const s = strip(hex);
  const W = (i) => s.slice(i * 2, i * 2 + 64);
  const arrOff = parseInt(W(0), 16);
  const n = parseInt(W(arrOff), 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    const eo = arrOff + 32 + parseInt(W(arrOff + 32 + 32 * i), 16);
    const ok = parseInt(W(eo), 16) === 1;
    const bo = eo + parseInt(W(eo + 32), 16);
    const bl = parseInt(W(bo), 16);
    const data = s.slice((bo + 32) * 2, (bo + 32 + bl) * 2);
    out.push({ success: ok, data: '0x' + data });
  }
  return out;
}

async function runChunk(rpcUrl, sub, blockTag = 'latest', retried = false) {
  try {
    const hex = await rpc(rpcUrl, 'eth_call', [{ to: MC3, data: encodeAggregate3(sub) }, blockTag], 15000);
    return decodeAggregate3(hex);
  } catch (err) {
    // Transient node errors / rate limits: retry once after a short pause, then split the batch.
    if (!retried) {
      await new Promise(r => setTimeout(r, 400));
      return runChunk(rpcUrl, sub, blockTag, true);
    }
    if (sub.length > 8) {
      const half = Math.floor(sub.length / 2);
      return [...await runChunk(rpcUrl, sub.slice(0, half), blockTag, true), ...await runChunk(rpcUrl, sub.slice(half), blockTag, true)];
    }
    return sub.map(() => ({ success: false, data: '0x' }));
  }
}

// Run many eth_call-style reads in Multicall3 chunks with bounded concurrency (public-RPC friendly).
// Pass a blockTag (hex block number or 'latest') to read historical state.
export async function multicall(rpcUrl, calls, chunkSize = 60, concurrency = 6, blockTag = 'latest') {
  const out = new Array(calls.length);
  const chunks = [];
  for (let i = 0; i < calls.length; i += chunkSize) chunks.push(i);
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const start = chunks[next++];
      const res = await runChunk(rpcUrl, calls.slice(start, start + chunkSize), blockTag);
      res.forEach((r, j) => { out[start + j] = r; });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, worker));
  return out;
}