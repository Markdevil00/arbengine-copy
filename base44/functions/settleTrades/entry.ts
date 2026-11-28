import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { keccak_256 } from 'npm:js-sha3@0.9.3';

// Settlement, not simulation: every trade that reached a transaction hash is re-read
// on chain and its real ArbExecuted profit is booked. A fill the browser could not
// confirm (receipt not back yet, tab closed) is recovered here instead of staying lost.
const EVENT_SIG = ('0x' + keccak_256('ArbExecuted(address,uint256,uint256,uint8)')).toLowerCase();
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

// The endpoint comes from a user-editable config record, so it is untrusted input to a
// server-side fetch: only a public https host may be called, never a loopback, private,
// link-local or cloud-metadata address (SSRF).
function publicHttpsUrl(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.')) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return null;
  if (/(^|\.)(local|localhost|internal|localdomain|home\.arpa)$/.test(host)) return null;
  return url.toString();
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

// ArbExecuted(address indexed asset, uint256 amount, uint256 profit, uint8 provider):
// profit is the second word of log data.
function settledProfit(receipt, executor) {
  for (const log of receipt?.logs || []) {
    if (executor && (log.address || '').toLowerCase() !== executor.toLowerCase()) continue;
    if ((log.topics?.[0] || '').toLowerCase() !== EVENT_SIG) continue;
    const data = (log.data || '').replace(/^0x/, '');
    if (data.length < 128) continue;
    return BigInt('0x' + data.slice(64, 128)).toString();
  }
  return null;
}

async function finalizeTrade(base44, trade, cfg, now) {
  const executor = (cfg?.executor_contracts || {})[trade.chain];
  const rpcUrl = publicHttpsUrl((cfg?.rpc_urls || {})[trade.chain]);
  if (!rpcUrl) return { id: trade.id, outcome: 'skipped', reason: `no public HTTPS RPC endpoint for ${trade.chain}` };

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
  const gasUsed = receipt.gasUsed ? parseInt(receipt.gasUsed, 16) : 0;
  const blockNumber = receipt.blockNumber ? parseInt(receipt.blockNumber, 16) : 0;

  if (!confirmed) {
    await base44.asServiceRole.entities.ArbitrageTrade.update(trade.id, {
      status: 'reverted', block_number: blockNumber, gas_used: gasUsed, gas_cost_usd: 0,
    });
    return { id: trade.id, outcome: 'reverted', tx: trade.tx_hash };
  }

  const profit = settledProfit(receipt, executor);
  const decimals = Number(trade.profit_token_decimals);
  const priceUnits = trade.price_units;
  const canBookUsd = profit !== null && Number.isFinite(decimals) && priceUnits != null && BigInt(priceUnits) > 0n;

  const patch = {
    status: 'success',
    block_number: blockNumber,
    gas_used: gasUsed,
    gas_cost_usd: 0,
    error_message: '',
  };

  if (profit !== null) patch.actual_output = profit;

  if (canBookUsd) {
    const profitUnits = baseToUsd(BigInt(profit), decimals, priceUnits);
    patch.profit_usd = Number(formatUsd(profitUnits, 12));
    patch.net_profit_usd = patch.profit_usd;
    patch.profit_usd_exact = formatUsd(profitUnits, 12);
    patch.net_profit_usd_exact = formatUsd(profitUnits, 12);
  }

  await base44.asServiceRole.entities.ArbitrageTrade.update(trade.id, patch);

  return {
    id: trade.id,
    chain: trade.chain,
    tx: trade.tx_hash,
    outcome: 'settled',
    recovered: trade.status !== 'success',
    profit_token_units: profit,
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
    const fallbackConfig = configs[0];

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
        const cfg = configByUser[t.created_by_id] || fallbackConfig;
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
        message: `${settledRows.length} settled (${recovered.length} recovered), ${results.filter((r) => r.outcome === 'reverted').length} reverted, ${results.filter((r) => r.outcome === 'awaiting').length} awaiting inclusion, $${bookedUsd.toFixed(6)} booked`,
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
      skipped: results.filter((r) => r.outcome === 'skipped').length,
      booked_usd: bookedUsd,
      results,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}