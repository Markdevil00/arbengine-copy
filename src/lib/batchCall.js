// Batched call execution: run many independent reads in as few RPC round trips as possible.
// Every call in a batch is isolated — one failing target returns { ok: false } instead of
// failing the batch — and the counters below report what batching actually saved, so the
// gain is a measurement rather than a claim.
import { multicall } from './rpcProvider';

const stats = { calls: 0, roundTrips: 0, batches: 0 };

// calls: [{ target, data, key? }] → [{ key, ok, data }] aligned with the input.
export async function batchCall(rpcUrl, calls, opts = {}) {
  const list = (calls || []).filter(c => c && c.target && c.data);
  if (!list.length) return [];
  const chunkSize = opts.chunkSize || 60;
  const concurrency = opts.concurrency || 6;
  const res = await multicall(
    rpcUrl,
    list.map(c => ({ target: c.target, data: c.data })),
    chunkSize,
    concurrency,
    opts.blockTag || 'latest',
  );
  const chunks = Math.ceil(list.length / chunkSize);
  stats.calls += list.length;
  stats.batches += 1;
  stats.roundTrips += Math.max(1, Math.ceil(chunks / concurrency));
  return list.map((c, i) => ({ key: c.key, ok: !!res[i]?.success, data: res[i]?.data || '0x' }));
}

export function batchCallStats() {
  return { ...stats, saved: Math.max(0, stats.calls - stats.roundTrips) };
}

export function resetBatchCallStats() {
  stats.calls = 0;
  stats.roundTrips = 0;
  stats.batches = 0;
}

// Read word `index` of a returned payload as an unsigned integer.
export function wordAt(hex, index = 0) {
  const s = (hex || '0x').replace(/^0x/, '');
  const w = s.slice(index * 64, (index + 1) * 64);
  return w ? BigInt('0x' + w) : 0n;
}

// An address is the low 20 bytes of a returned word; normalised to lowercase hex.
export function addressAt(hex, index = 0) {
  const n = wordAt(hex, index);
  if (n >> 160n) throw new Error('Malformed address padding in batch result.');
  return '0x' + n.toString(16).padStart(40, '0').slice(-40);
}