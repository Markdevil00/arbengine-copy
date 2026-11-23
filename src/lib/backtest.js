// Historical backtesting: replays a specific route against on-chain state at sampled
// blocks over the last N hours. Each sample simulates the full chained route at that
// block's state, computes flash-fee + gas-adjusted net profit, and classifies it the
// same way the live engine does — so you can see whether the engine's thresholds would
// have caught the profitable windows.
import { CHAINS } from './chainConfig';
import { rpc } from './rpcProvider';
import { simulateBatchAtBlock, priceResult, classify, isSponsored } from './simulate';
import { buildEdges } from './graph';
import { probePrices, usdToBaseUnits } from './pricing';
import { getFlashTerms, maxBorrowable } from './flashLoan';
import { estimateGasForRoute, gasCostUsd } from './gas';
import { selector, addrWord, strip, word } from './abi';

// Build a single route (edge array) from user selections: token symbols + dex IDs + fee tiers.
export function buildRouteFromSelection(chain, hops, config) {
  const cc = CHAINS[chain];
  if (!cc) return null;
  const allEdges = buildEdges(chain, config.dexes_enabled, config.token_whitelist, config.token_blacklist);
  const route = [];
  for (let i = 0; i < hops.length; i++) {
    const h = hops[i];
    const tokenIn = cc.tokens[h.tokenIn];
    const tokenOut = cc.tokens[h.tokenOut];
    if (!tokenIn || !tokenOut) return null;
    const edge = allEdges.find(e =>
      e.tokenIn.address.toLowerCase() === tokenIn.address.toLowerCase() &&
      e.tokenOut.address.toLowerCase() === tokenOut.address.toLowerCase() &&
      e.dexId === h.dexId &&
      (e.fee || 0) === (h.fee || 0) &&
      !!e.stable === !!h.stable
    );
    if (!edge) return null;
    route.push(edge);
  }
  return route;
}

// Sample block numbers at regular intervals over the last `hoursBack` hours.
// Fetches the latest block, estimates average block time, then walks backwards.
export async function sampleHistoricalBlocks(rpcUrl, hoursBack, sampleCount) {
  const latest = await rpc(rpcUrl, 'eth_getBlockByNumber', ['latest', false]);
  const latestNum = parseInt(latest.number, 16);
  const latestTs = parseInt(latest.timestamp, 16);

  // Fetch a block ~1 hour earlier to estimate block time.
  const oneHourBackTs = latestTs - 3600;
  // Binary search for the block closest to oneHourBackTs by walking back ~estimated blocks.
  // Most chains: 1-12s block time. Estimate blocks to go back.
  const estBlockTime = 2; // conservative default
  const blocksPerHour = Math.floor(3600 / estBlockTime);
  const probeNum = Math.max(0, latestNum - blocksPerHour);
  const probeBlock = await rpc(rpcUrl, 'eth_getBlockByNumber', ['0x' + probeNum.toString(16), false]);
  const probeTs = parseInt(probeBlock.timestamp, 16);
  const actualBlockTime = (latestTs - probeTs) / Math.max(1, latestNum - probeNum);

  const totalBlocksBack = Math.floor((hoursBack * 3600) / actualBlockTime);
  const step = Math.max(1, Math.floor(totalBlocksBack / sampleCount));
  const blocks = [];
  for (let i = 0; i < sampleCount; i++) {
    const blockNum = Math.max(0, latestNum - totalBlocksBack + i * step);
    blocks.push({ number: blockNum, hex: '0x' + blockNum.toString(16) });
  }
  // Always include the latest block.
  if (blocks[blocks.length - 1].number !== latestNum) {
    blocks[blocks.length - 1] = { number: latestNum, hex: '0x' + latestNum.toString(16) };
  }
  return { blocks, latestNum, latestTs, blockTime: actualBlockTime };
}

// Get gas context at a historical block.
async function getHistoricalGasContext(rpcUrl, chain, blockHex) {
  const [gp, block] = await Promise.all([
    rpc(rpcUrl, 'eth_gasPrice', []).catch(() => '0x0'),
    rpc(rpcUrl, 'eth_getBlockByNumber', [blockHex, false]).catch(() => null),
  ]);
  const big = (h) => { const s = strip(h); return s.length ? BigInt('0x' + s) : 0n; };
  const gasPrice = big(gp);
  const baseFee = block?.baseFeePerGas ? big(block.baseFeePerGas) : gasPrice;
  return {
    gasPrice: baseFee > gasPrice ? baseFee : gasPrice,
    l1FeeByHops: {}, // L1 fee oracle doesn't support historical queries reliably; skip for backtest
    blockNumber: block ? parseInt(block.number, 16) : 0,
    timestamp: block ? parseInt(block.timestamp, 16) : 0,
  };
}

// Run a full backtest: simulate the route at each sampled block, compute profitability.
export async function runBacktest({ chain, route, tradeSizeUsd, hoursBack, sampleCount, config, onProgress }) {
  const cc = CHAINS[chain];
  const rpcUrl = config.rpc_urls[chain];
  if (!rpcUrl) throw new Error(`No RPC URL for ${chain}`);
  if (!route || route.length < 2) throw new Error('Route must have at least 2 hops');

  const startToken = route[0].tokenIn;
  const sponsored = isSponsored(chain, config);

  // Sample historical blocks.
  const { blocks, latestTs, blockTime } = await sampleHistoricalBlocks(rpcUrl, hoursBack, sampleCount);

  // Get flash terms (current — historical flash terms not reliably queryable).
  const flashTerms = await getFlashTerms(rpcUrl, chain, [startToken.address]);

  // Get current token price for USD conversion.
  const allEdges = buildEdges(chain, config.dexes_enabled, config.token_whitelist, config.token_blacklist);
  const prices = await probePrices(rpcUrl, chain, allEdges);
  const startUsd = prices[startToken.address.toLowerCase()]?.usd || 0;
  const nativeUsd = prices[cc.wrappedNative.toLowerCase()]?.usd || 0;

  if (startUsd === 0) throw new Error(`Could not price start token ${startToken.symbol}`);

  const amountIn = usdToBaseUnits(tradeSizeUsd, { usd: startUsd }, startToken.decimals);
  if (amountIn === 0n) throw new Error('Trade size too small for this token');

  const samples = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    try {
      const gasCtx = await getHistoricalGasContext(rpcUrl, chain, block.hex);
      const raw = await simulateBatchAtBlock(rpcUrl, [{ route, amountIn: amountIn.toString() }], block.hex);
      const r = raw[0];
      if (!r) {
        samples.push({ block: block.number, timestamp: gasCtx.timestamp, status: 'no_quote', netUsd: 0, grossUsd: 0 });
      } else {
        const ctx = { start: startToken, startUsd, nativeUsd, flashTerms, gasCtx, config, sponsored };
        const priced = priceResult(r, ctx);
        if (!priced) {
          samples.push({ block: block.number, timestamp: gasCtx.timestamp, status: 'no_flash', netUsd: 0, grossUsd: 0 });
        } else {
          const status = classify(priced.netUsd, priced.grossUsd, priced.gasUsd, config);
          samples.push({
            block: block.number, timestamp: gasCtx.timestamp, status,
            netUsd: priced.netUsd, grossUsd: priced.grossUsd, gasUsd: priced.gasUsd,
            flashFeeUsd: priced.flashFeeUsd, sizeUsd: priced.sizeUsd, provider: priced.provider,
            finalOut: priced.finalOut, amountIn: priced.amountIn,
          });
        }
      }
    } catch (err) {
      samples.push({ block: block.number, timestamp: 0, status: 'error', netUsd: 0, grossUsd: 0, error: err.message });
    }
    if (onProgress) onProgress(i + 1, blocks.length);
  }

  return analyzeBacktest(samples, { route, chain, tradeSizeUsd, config, startToken, startUsd, nativeUsd, sponsored, latestTs, blockTime });
}

// Analyze backtest samples: profitability stats, engine detection accuracy, provisioning recommendations.
export function analyzeBacktest(samples, ctx) {
  const { config, route, chain, tradeSizeUsd, startToken, startUsd, nativeUsd, sponsored, latestTs, blockTime } = ctx;
  const valid = samples.filter(s => s.status !== 'error' && s.status !== 'no_quote' && s.status !== 'no_flash');
  const profitable = valid.filter(s => s.netUsd > 0);
  const executable = valid.filter(s => s.status === 'executable');
  const belowThreshold = valid.filter(s => s.status === 'below_threshold');
  const gasBound = valid.filter(s => s.status === 'gas_bound');
  const unprofitable = valid.filter(s => s.status === 'unprofitable');

  const totalNet = profitable.reduce((s, p) => s + p.netUsd, 0);
  const maxNet = profitable.length ? Math.max(...profitable.map(p => p.netUsd)) : 0;
  const avgNet = profitable.length ? totalNet / profitable.length : 0;
  const hitRate = valid.length ? (profitable.length / valid.length) * 100 : 0;
  const execRate = valid.length ? (executable.length / valid.length) * 100 : 0;

  // Engine detection accuracy: of the profitable windows, how many would the current
  // min_profit_usd threshold have caught as 'executable'?
  const caughtByEngine = profitable.filter(p => p.netUsd >= config.min_profit_usd).length;
  const missedByEngine = profitable.length - caughtByEngine;
  const detectionRate = profitable.length ? (caughtByEngine / profitable.length) * 100 : 0;

  // Find the optimal threshold: what min_profit would maximize caught profit vs missed opportunities?
  const netValues = profitable.map(p => p.netUsd).sort((a, b) => a - b);
  let bestThreshold = config.min_profit_usd;
  let bestScore = -Infinity;
  for (const t of [0.01, 0.05, 0.10, 0.25, 0.50, 1.00, 2.00, 5.00]) {
    const caught = profitable.filter(p => p.netUsd >= t);
    const caughtProfit = caught.reduce((s, p) => s + p.netUsd, 0);
    const missed = profitable.length - caught.length;
    // Score: total caught profit minus penalty for missed opportunities (each miss costs avg profit).
    const score = caughtProfit - missed * avgNet * 0.5;
    if (score > bestScore) { bestScore = score; bestThreshold = t; }
  }

  // Time-of-day analysis: which hours had the most profitable windows?
  const hourlyBuckets = {};
  for (const p of profitable) {
    if (!p.timestamp) continue;
    const hour = new Date(p.timestamp * 1000).getUTCHours();
    (hourlyBuckets[hour] = hourlyBuckets[hour] || []).push(p);
  }
  const bestHours = Object.entries(hourlyBuckets)
    .map(([h, ps]) => ({ hour: parseInt(h), count: ps.length, avgNet: ps.reduce((s, p) => s + p.netUsd, 0) / ps.length, totalNet: ps.reduce((s, p) => s + p.netUsd, 0) }))
    .sort((a, b) => b.totalNet - a.totalNet);

  // Token provisioning recommendations: based on route performance.
  const tokenPath = [startToken.symbol, ...route.map(e => e.tokenOut.symbol)];
  const dexPath = route.map(e => `${e.dexName}${e.stable ? '(stable)' : ''}`);
  const provisioningRecommendations = [];

  // Recommend trade size based on historical max profitable size.
  const maxProfitSample = profitable.length ? profitable.reduce((a, b) => b.netUsd > a.netUsd ? b : a) : null;
  if (maxProfitSample) {
    provisioningRecommendations.push({
      type: 'trade_size',
      label: 'Optimal trade size',
      value: `$${tradeSizeUsd.toFixed(2)}`,
      detail: `Peak profit was $${maxProfitSample.netUsd.toFixed(4)} at block ${maxProfitSample.block}`,
    });
  }

  // Recommend flash loan provider based on availability.
  provisioningRecommendations.push({
    type: 'flash_loan',
    label: 'Flash loan provider',
    value: config.flash_loan_provider,
    detail: sponsored ? 'Gas sponsored on this chain' : 'Ensure provider has sufficient liquidity for the trade size',
  });

  // Recommend min profit threshold adjustment.
  if (bestThreshold !== config.min_profit_usd) {
    provisioningRecommendations.push({
      type: 'threshold',
      label: 'Recommended min profit',
      value: `$${bestThreshold.toFixed(2)}`,
      detail: `Current $${config.min_profit_usd.toFixed(2)} misses ${missedByEngine} profitable windows. Lowering to $${bestThreshold.toFixed(2)} captures ${caughtByEngine + profitable.filter(p => p.netUsd >= bestThreshold && p.netUsd < config.min_profit_usd).length}/${profitable.length} windows.`,
    });
  }

  // Token provisioning: which tokens need to be in the whitelist.
  provisioningRecommendations.push({
    type: 'tokens',
    label: 'Required token whitelist',
    value: tokenPath.join(', '),
    detail: 'Ensure all route tokens are whitelisted in the engine configuration',
  });

  return {
    samples,
    summary: {
      totalSamples: samples.length,
      validSamples: valid.length,
      profitableCount: profitable.length,
      executableCount: executable.length,
      belowThresholdCount: belowThreshold.length,
      gasBoundCount: gasBound.length,
      unprofitableCount: unprofitable.length,
      totalNetUsd: totalNet,
      maxNetUsd: maxNet,
      avgNetUsd: avgNet,
      hitRate,
      execRate,
      caughtByEngine,
      missedByEngine,
      detectionRate,
      bestThreshold,
      currentThreshold: config.min_profit_usd,
      bestHours: bestHours.slice(0, 3),
      tokenPath,
      dexPath,
      chain,
      tradeSizeUsd,
      startToken: startToken.symbol,
      startUsd,
      nativeUsd,
      sponsored,
      latestTs,
      blockTime,
    },
    recommendations: provisioningRecommendations,
  };
}