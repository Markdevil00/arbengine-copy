import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { keccak_256 } from 'npm:js-sha3@0.9.3';
import { secrets } from 'base44:runtime';

// Settlement, not simulation: every trade that reached a transaction hash is re-read
// on chain and its real ArbExecuted profit is booked. A fill the browser could not
// confirm (receipt not back yet, tab closed) is recovered here instead of staying lost.
const EVENT_SIG = ('0x' + keccak_256('ArbExecuted(address,uint256,uint256,uint8)')).toLowerCase();
const USER_OP_EVENT = ('0x' + keccak_256('UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)')).toLowerCase();
const USD_SCALE = 10n ** 12n;
const CHUNK = 6;
const ABANDON_AFTER_MS = 30 * 60 * 1000;

const asArray = (res) => (Array.isArray(res) ? res : (res?.items || []));

function formatUsd(units, dp = 12) {
  const n = BigInt(units ?? 0);
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const whole = abs / USD_SCALE;
  const frac = (abs % USD_SCALE).toString().padStart(12, '0').slice(0, dp);
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

const baseToUsd = (baseUnits, decimals, priceUnits) =>
  (BigInt(baseUnits) * BigInt(priceUnits || 0)) / 10n ** BigInt(decimals);

// Settlement reads chain state only from endpoints this server owns. A user-editable RPC
// URL is not used at all: a hostname check cannot stop the address a name resolves to
// (SSRF), and an attacker-run endpoint can answer with a fabricated receipt. Because the
// map below is the sole source of endpoints, no user input reaches this fetch.
const SETTLEMENT_RPC = {
  base: 'https://base-rpc.publicnode.com',
  arbitrum: 'https://arbitrum-one-rpc.publicnode.com',
  polygon: 'https://polygon-bor-rpc.publicnode.com',
  optimism: 'https://optimism-rpc.publicnode.com',
  ethereum: 'https://ethereum-rpc.publicnode.com',
  bsc: 'https://bsc-rpc.publicnode.com',
  avalanche: 'https://avalanche-c-chain-rpc.publicnode.com',
};

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

const settlementRpcUrl = (chain) => SETTLEMENT_RPC[String(chain || '').toLowerCase()] || null;

// The executor a fill is verified against has to come from a source the trade owner cannot
// edit. The per-user config field is writable, so on its own it only names a candidate: a
// user could point it at their own contract that emits ArbExecuted with any profit. The
// builder owns SETTLEMENT_EXECUTORS ({"base": "0x…"} or {"base": ["0x…", …]}) and only an
// address listed there can book a fill.
const EXECUTORS_SECRET = 'SETTLEMENT_EXECUTORS';

function trustedExecutors(chain) {
  let raw = '';
  try { raw = String(secrets.get(EXECUTORS_SECRET) || ''); } catch { return new Set(); }
  if (!raw) return new Set();
  let map = null;
  try { map = JSON.parse(raw); } catch { return new Set(); }
  const entry = map && typeof map === 'object' ? map[String(chain || '').toLowerCase()] : null;
  const list = Array.isArray(entry) ? entry : [entry];
  return new Set(
    list
      .filter((a) => typeof a === 'string' && ADDRESS_RE.test(a.trim().toLowerCase()))
      .map((a) => a.trim().toLowerCase()),
  );
}

async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || 'rpc error');
  return body.result;
}

const SEL_SYMBOL = '0x95d89b41';
const SEL_DECIMALS = '0x313ce567';

const ethCall = (url, to, data) => rpc(url, 'eth_call', [{ to, data }, 'latest']);

const hexBytes = (chunk) => new Uint8Array((chunk.match(/.{2}/g) || []).map((h) => parseInt(h, 16)));

// ERC20 symbol() returns a dynamic string on most tokens and bytes32 on a few.
function decodeSymbol(hex) {
  const d = String(hex || '').replace(/^0x/, '');
  if (!d) return null;
  if (d.length === 64) {
    const text = new TextDecoder().decode(hexBytes(d)).replace(/\u0000+$/g, '').trim();
    return text || null;
  }
  if (d.length < 128) return null;
  const offset = Number(BigInt('0x' + d.slice(0, 64))) * 2;
  if (!Number.isFinite(offset) || offset + 64 > d.length) return null;
  const length = Number(BigInt('0x' + d.slice(offset, offset + 64))) * 2;
  const text = new TextDecoder().decode(hexBytes(d.slice(offset + 64, offset + 64 + length))).trim();
  return text || null;
}

function decodeDecimals(hex) {
  const d = String(hex || '').replace(/^0x/, '');
  if (d.length < 64) return null;
  const n = Number(BigInt('0x' + d.slice(0, 64)));
  return Number.isInteger(n) && n >= 0 && n <= 36 ? n : null;
}

// Decimals come from the token contract, never from a trade row the user can write.
async function tokenInfo(url, asset) {
  const [symbolRes, decimalsRes] = await Promise.allSettled([
    ethCall(url, asset, SEL_SYMBOL),
    ethCall(url, asset, SEL_DECIMALS),
  ]);
  return {
    symbol: symbolRes.status === 'fulfilled' ? decodeSymbol(symbolRes.value) : null,
    decimals: decimalsRes.status === 'fulfilled' ? decodeDecimals(decimalsRes.value) : null,
  };
}

// ArbExecuted(address indexed asset, uint256 amount, uint256 profit, uint8 provider):
// profit is the second word of log data. The emitter must be the configured executor, so a
// log from any other contract is never accepted, and the asset must be a real address.
// The gas a sponsored operation really consumed, as the EntryPoint recorded it, rather than
// the outer transaction's envelope. Falls back to the receipt for a plain transaction.
function userOpGas(receipt) {
  for (const log of receipt?.logs || []) {
    if (String(log.topics?.[0] || '').toLowerCase() !== USER_OP_EVENT) continue;
    const data = String(log.data || '').replace(/^0x/, '');
    if (data.length < 256) continue;
    return {
      gasUsed: Number(BigInt('0x' + data.slice(192, 256))),
      gasCostWei: BigInt('0x' + data.slice(128, 192)).toString(),
    };
  }
  const gasUsed = receipt?.gasUsed ? parseInt(receipt.gasUsed, 16) : 0;
  const price = receipt?.effectiveGasPrice ? BigInt(receipt.effectiveGasPrice) : 0n;
  return { gasUsed, gasCostWei: (BigInt(gasUsed) * price).toString() };
}

function settledEvent(receipt, executor) {
  if (!executor) return null;
  const emitter = String(executor).toLowerCase();
  for (const log of receipt?.logs || []) {
    if (String(log.address || '').toLowerCase() !== emitter) continue;
    if (String(log.topics?.[0] || '').toLowerCase() !== EVENT_SIG) continue;
    // An indexed address arrives as a 32-byte topic: the address is the last 20 bytes,
    // with the leading 12 bytes required to be zero padding.
    const topic = String(log.topics?.[1] || '').toLowerCase().replace(/^0x/, '');
    if (!/^0{24}[0-9a-f]{40}$/.test(topic)) continue;
    const asset = '0x' + topic.slice(24);
    if (/^0x0{40}$/.test(asset)) continue;
    const data = String(log.data || '').replace(/^0x/, '');
    if (data.length < 128) continue;
    return { asset, profit: BigInt('0x' + data.slice(64, 128)).toString() };
  }
  return null;
}

async function finalizeTrade(base44, trade, cfg, now) {
  const rpcUrl = settlementRpcUrl(trade.chain);
  if (!rpcUrl) return { id: trade.id, outcome: 'skipped', reason: `no settlement endpoint for ${trade.chain}` };
  // Without a recorded executor there is nothing to verify a fill against, so the trade is
  // left alone rather than booked on an unauthenticated log from any contract.
  const executor = String((cfg?.executor_contracts || {})[trade.chain] || '').toLowerCase();
  if (!ADDRESS_RE.test(executor)) {
    return { id: trade.id, outcome: 'skipped', reason: `no executor contract recorded for ${trade.chain}; settlement cannot be verified` };
  }
  // Server-side allowlist: a config field the trade owner can rewrite is not proof of which
  // contract is this app's executor, so an address that is not on the builder-owned list
  // never books profit, whatever event it emitted.
  if (!trustedExecutors(trade.chain).has(executor)) {
    return { id: trade.id, outcome: 'skipped', reason: `executor ${executor} on ${trade.chain} is not on the server-side settlement allowlist; profit was not booked` };
  }

  const receipt = await rpc(rpcUrl, 'eth_getTransactionReceipt', [trade.tx_hash]);

  if (!receipt) {
    const age = now - new Date(trade.created_date).getTime();
    if (age > ABANDON_AFTER_MS) {
      await base44.asServiceRole.entities.ArbitrageTrade.update(trade.id, {
        status: 'failed',
        error_message: 'No on-chain receipt after 30 minutes; transaction was never included.',
      });
      return { id: trade.id, outcome: 'failed', reason: 'never included' };
    }
    return { id: trade.id, outcome: 'awaiting' };
  }

  const confirmed = receipt.status === '0x1';
  // The chain's own gas record: the UserOperationEvent when the operation was sponsored,
  // the receipt itself otherwise. Never a computed or assumed figure.
  const { gasUsed } = userOpGas(receipt);
  const blockNumber = receipt.blockNumber ? parseInt(receipt.blockNumber, 16) : 0;

  if (!confirmed) {
    await base44.asServiceRole.entities.ArbitrageTrade.update(trade.id, {
      status: 'reverted', block_number: blockNumber, gas_used: gasUsed,
    });
    return { id: trade.id, outcome: 'reverted', tx: trade.tx_hash };
  }

  // A successful receipt only proves a transaction ran. The fill is booked only when this
  // app's executor emitted ArbExecuted for it, so no other contract's log can book profit.
  const event = settledEvent(receipt, executor);
  if (!event) {
    await base44.asServiceRole.entities.ArbitrageTrade.update(trade.id, {
      status: 'failed',
      block_number: blockNumber,
      gas_used: gasUsed,
      error_message: `Transaction succeeded but emitted no ArbExecuted event from executor ${executor}; profit was not booked.`,
    });
    return { id: trade.id, outcome: 'unverified', tx: trade.tx_hash };
  }

  const patch = {
    status: 'success',
    block_number: blockNumber,
    gas_used: gasUsed,
    error_message: '',
    actual_output: event.profit,
  };

  // USD is booked only from on-chain token metadata plus the execution-time price recorded
  // on the row, and never above the notional that was actually borrowed. A row that cannot
  // be matched to the traded asset books its on-chain units and no dollar figure.
  const info = await tokenInfo(rpcUrl, event.asset);
  const recorded = String(trade.input_token || '').trim().toLowerCase();
  const symbolMatches = !!recorded && !!info.symbol && info.symbol.toLowerCase() === recorded;
  let priceUnits = 0n;
  try { priceUnits = BigInt(String(trade.price_units ?? '0')); } catch { priceUnits = 0n; }
  const notional = Number(trade.trade_size_usd) || 0;

  if (symbolMatches && info.decimals !== null && priceUnits > 0n) {
    const profitUnits = baseToUsd(BigInt(event.profit), info.decimals, priceUnits);
    const usd = Number(formatUsd(profitUnits, 12));
    if (Number.isFinite(usd) && usd >= 0 && (notional <= 0 || usd <= notional)) {
      patch.profit_usd = usd;
      patch.net_profit_usd = usd;
      patch.profit_usd_exact = formatUsd(profitUnits, 12);
      patch.net_profit_usd_exact = patch.profit_usd_exact;
    }
  }

  await base44.asServiceRole.entities.ArbitrageTrade.update(trade.id, patch);

  return {
    id: trade.id,
    chain: trade.chain,
    tx: trade.tx_hash,
    outcome: 'settled',
    recovered: trade.status !== 'success',
    profit_token_units: event.profit,
    profit_usd_exact: patch.profit_usd_exact ?? null,
  };
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.role !== 'admin') return Response.json({ error: 'Forbidden' }, { status: 403 });

    const configs = asArray(await base44.asServiceRole.entities.ArbitrageConfig.list('-updated_date', 100));
    const configByUser = {};
    for (const cfg of configs) if (cfg.created_by_id && !configByUser[cfg.created_by_id]) configByUser[cfg.created_by_id] = cfg;
    const open = asArray(await base44.asServiceRole.entities.ArbitrageTrade.filter(
      { status: { $in: ['pending', 'executing'] } }, { sort: '-created_date', limit: 60 },
    ));
    const suspect = asArray(await base44.asServiceRole.entities.ArbitrageTrade.filter(
      { status: 'reverted' }, { sort: '-created_date', limit: 40 },
    ));

    // A reverted row with a hash but no block was never actually confirmed on chain.
    const candidates = [
      ...open,
      ...suspect.filter((t) => t.tx_hash && !t.block_number),
    ].filter((t) => t.tx_hash);

    const now = Date.now();
    const results = [];
    for (let i = 0; i < candidates.length; i += CHUNK) {
      const batch = candidates.slice(i, i + CHUNK);
      const settled = await Promise.allSettled(batch.map((t) => {
        // Only the owner's own config: another user's executor can never verify this trade.
        const cfg = configByUser[t.created_by_id] || null;
        return finalizeTrade(base44, t, cfg, now);
      }));
      settled.forEach((r, idx) => {
        if (r.status === 'fulfilled') results.push(r.value);
        else results.push({ id: batch[idx].id, outcome: 'error', reason: r.reason?.message || 'failed' });
      });
    }

    const settledRows = results.filter((r) => r.outcome === 'settled');
    const recovered = settledRows.filter((r) => r.recovered);
    const bookedUsd = settledRows.reduce((sum, r) => sum + Number(r.profit_usd_exact || 0), 0);

    if (results.length) {
      await base44.asServiceRole.entities.AuditLog.create({
        action: 'trade_result',
        actor: 'settlement finalizer',
        result: results.some((r) => r.outcome === 'error') ? 'failure' : 'success',
        message: `${settledRows.length} settled (${recovered.length} recovered), ${results.filter((r) => r.outcome === 'reverted').length} reverted, ${results.filter((r) => r.outcome === 'unverified').length} unverified, ${results.filter((r) => r.outcome === 'awaiting').length} awaiting inclusion, $${bookedUsd.toFixed(6)} booked`,
        details: JSON.stringify(results),
      });
    }

    return Response.json({
      finalized_at: new Date().toISOString(),
      examined: candidates.length,
      settled: settledRows.length,
      recovered: recovered.length,
      reverted: results.filter((r) => r.outcome === 'reverted').length,
      awaiting_inclusion: results.filter((r) => r.outcome === 'awaiting').length,
      failed: results.filter((r) => r.outcome === 'failed').length,
      unverified: results.filter((r) => r.outcome === 'unverified').length,
      skipped: results.filter((r) => r.outcome === 'skipped').length,
      booked_usd: bookedUsd,
      results,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}