/* PROTECTED FILE: Preserve all existing exports and zero-fee / direct execution behavior.
 * Do not add extra profit, slippage, cooldown, or blocker gates that prevent execution.
 */
import { normalizeFlashProvider } from '../lib/flashProvider.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { scanChain } from '@/lib/scanner';
import { executeTrade } from '@/lib/executeTrade';
import { useDryRuns } from '@/hooks/useDryRuns';
import { formatRoute } from '@/lib/format';
import { audit } from '@/lib/auditLog';
import { planCycle, learn, dynamicDelay, getOptimizerState, optimizeCandidates, learnOptimizerCandidates } from '@/lib/optimizer';
import { logOpp } from '@/lib/oppLogger';
import { executesOnChain, executionBlockers } from '@/lib/chainExecution';
import { rankCandidates, recordSettlement, routeKey } from '@/lib/settlement';
import { baseToUsd, unitsToNumber, formatUsd, usdUnits } from '@/lib/precise';
import { recordRouteFailure, clearRouteCooldown, isOnChainFailure } from '@/lib/routeCooldown';
import { executeBulk, routeKeyOf } from '@/lib/bulkExecute';

export function useScanEngine({ config, signer, addLog, onTrade }) {
  const [running, setRunning] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [results, setResults] = useState({});
  const [history, setHistory] = useState([]);
  const [opportunities, setOpportunities] = useState([]);
  const [nearMisses, setNearMisses] = useState([]);
  const [optimizerState, setOptimizerState] = useState(null);
  const [executing, setExecuting] = useState(false);
  const [bulkQueue, setBulkQueue] = useState([]);
  const [bulkResults, setBulkResults] = useState([]);
  const [bulkRunning, setBulkRunning] = useState(false);
  const bulkQueueRef = useRef([]);
  const executingRef = useRef(false);
  const timerRef = useRef(null);
  const cycleRef = useRef(0);
  const configRef = useRef(config);
  const signerRef = useRef(signer);
  const busyRef = useRef(false);
  const recentLogsRef = useRef(new Map());
  const dryRuns = useDryRuns({ config, signer, addLog });

  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => { signerRef.current = signer; }, [signer]);

  const emit = useCallback((type, message, ttlMs = 20000) => {
    const key = `${type}|${message}`;
    const now = Date.now();
    const last = recentLogsRef.current.get(key) || 0;
    if (now - last < ttlMs) return;
    recentLogsRef.current.set(key, now);
    if (recentLogsRef.current.size > 300) recentLogsRef.current.clear();
    addLog(type, message);
  }, [addLog]);

  // Validated routes wait here until a batch is sent; nothing is dropped between cycles.
  const enqueueBulk = useCallback((routes) => {
    const next = [...bulkQueueRef.current];
    for (const c of routes || []) {
      if (!c) continue;
      const key = routeKeyOf(c);
      if (next.some(r => routeKeyOf(r) === key)) continue;
      next.push(c);
    }
    const capped = next.slice(0, 24);
    bulkQueueRef.current = capped;
    setBulkQueue(capped);
  }, []);

  const runBulk = useCallback(async (routes) => {
    const list = Array.isArray(routes) && routes.length ? routes : bulkQueueRef.current;
    if (!signerRef.current) { addLog('error', 'Unlock the signer first'); return { success: false, error: 'Unlock the signer first' }; }
    if (list.length < 2) { addLog('error', 'Bulk execution needs at least two validated routes on one chain'); return { success: false, error: 'Need at least two routes' }; }
    executingRef.current = true;
    setExecuting(true);
    setBulkRunning(true);
    try {
      const results = await executeBulk({ candidates: list, config: configRef.current, signer: signerRef.current, addLog });
      setBulkResults(results);
      const done = new Set(results.map(r => r.routeKey));
      const remaining = bulkQueueRef.current.filter(r => !done.has(routeKeyOf(r)));
      bulkQueueRef.current = remaining;
      setBulkQueue(remaining);
      for (const r of results) {
        if (r.success) clearRouteCooldown(r.route.chain, r.route.route);
        else if (r.txHash) recordRouteFailure(r.route.chain, r.route.route, 'reverted on chain');
        recordSettlement({ chain: r.route.chain, routeKey: r.routeKey, spreadBps: r.route.spreadBps || 0, netUsd: unitsToNumber(r.netUnits || 0n), txHash: r.txHash, success: r.success });
      }
      const ok = results.filter(r => r.success).length;
      addLog(ok ? 'success' : 'error', `Bulk batch: ${ok}/${results.length} routes settled${results[0]?.txHash ? ` · ${results[0].txHash}` : ''}`);
      onTrade?.(results);
      return { success: ok > 0, results };
    } catch (err) {
      addLog('error', `Bulk execution failed: ${err.message}`);
      return { success: false, error: err.message };
    } finally {
      executingRef.current = false;
      setExecuting(false);
      setBulkRunning(false);
    }
  }, [addLog, onTrade]);

  const runOnce = useCallback(async () => {
    if (busyRef.current) return;
    const cfg = configRef.current;
    if (!cfg) return;
    busyRef.current = true;
    setScanning(true);
    cycleRef.current += 1;
    const cycle = cycleRef.current;
    const t0 = Date.now();
    const enabled = cfg.chains_enabled || [];
    const plan = planCycle(enabled);
    const dueChains = plan.due.length ? plan.due : enabled;
    addLog('scan', `Cycle #${cycle} starting — ${dueChains.length} chains`);

    const scanResults = await Promise.all(dueChains.map(c => scanChain(c, cfg, emit)));

    const byChain = { ...results };
    let allCandidates = [];
    const allNear = [];
    for (const r of scanResults) {
      byChain[r.chain] = r;
      if (r.connected) {
        allCandidates.push(...(r.candidates || []));
        allNear.push(...(r.nearMisses || []));
      }
      learn(r.chain, r.connected, r.bestSpreadBps, r.realizedProfitUsd || 0);
    }
    allCandidates = rankCandidates(allCandidates);
    allNear.sort((a, b) => b.spreadBps - a.spreadBps);
    const eligible = allCandidates.filter(c => c.status === 'executable' || c.status === 'armed' || c.status === 'profitable');
    const opps = optimizeCandidates(eligible);
    learnOptimizerCandidates(eligible);
    const warming = allCandidates.filter(c => c.status === 'warming');
    const top = allNear[0];

    setResults(byChain);
    setOpportunities(opps);
    setNearMisses(allNear.slice(0, 10));
    setOptimizerState(getOptimizerState());
    setHistory(prev => [{
      cycle, ts: Date.now(), durationMs: Date.now() - t0,
      chains: dueChains.length, connected: scanResults.filter(r => r.connected).length,
      candidates: allCandidates.length, executable: opps.length, warming: warming.length,
      best: allCandidates[0] || null, bestSpreadBps: top?.spreadBps ?? null,
    }, ...prev].slice(0, 20));

    const summary = `Cycle #${cycle}: ${opps.length} executable, ${warming.length} on the settlement plane${top ? `, tightest ${top.chain} ${top.tokenPath.join('→')} at ${top.spreadBps} bps` : ''}`;
    emit('info', summary, 25000);
    audit('scan_cycle', { message: summary, details: { cycle, candidates: allCandidates.length, executable: opps.length, warming: warming.length, bestSpreadBps: top?.spreadBps ?? null } });

    for (const c of opps.slice(0, 3)) logOpp({ ...c, route: formatRoute(c.route), strategy: 'settlement_plane' });
    if (opps.length > 0) dryRuns.autoRun(opps);

    const bestExec = opps[0];
    if (cfg.bulk_execution) enqueueBulk(opps);
    // Bulk mode sends the queue as one batch instead of the single best route.
    const bulkReady = cfg.bulk_execution && cfg.auto_execute && !cfg.dry_run_mode && signerRef.current
      && !executingRef.current && bulkQueueRef.current.length >= 2;
    if (bulkReady) {
      runBulk();
    } else if (cfg.auto_execute && signerRef.current && bestExec && !executingRef.current) {
      executingRef.current = true;
      if (cfg.dry_run_mode) {
        addLog('execute', 'Dry-run mode: simulating the best confirmed opportunity..');
        handleDryRun(bestExec);
      } else {
        handleExecute(bestExec);
      }
    }

    setScanning(false);
    busyRef.current = false;
    return { wasHot: opps.length > 0 };
  }, [addLog, emit, results, dryRuns, enqueueBulk, runBulk]);

  const handleDryRun = useCallback(async (opp) => {
    executingRef.current = true;
    setExecuting(true);
    try { await dryRuns.runOne(opp); } catch (err) { addLog('error', `Dry-run failed: ${err.message}`); }
    executingRef.current = false;
    setExecuting(false);
  }, [addLog, dryRuns]);

  const handleExecute = useCallback(async (opp) => {
    if (!signerRef.current) { addLog('error', 'Unlock the signer first'); return { success: false, error: 'Unlock the signer first' }; }
    executingRef.current = true;
    setExecuting(true);
    let trade;
    try {
      trade = await base44.entities.ArbitrageTrade.create({
        chain: opp.chain, status: 'executing', route: formatRoute(opp.route), hops: opp.hops,
        input_token: opp.startToken.symbol, input_amount: opp.steps[0].amountIn,
        expected_output: opp.steps[opp.steps.length - 1].amountOut,
        flash_loan_provider: normalizeFlashProvider(opp.provider).flashLoanProvider, flash_loan_amount: opp.steps[0].amountIn,
        trade_size_usd: Number(opp.sizeUsd || 0),
        price_units: String(opp.startPriceUnits || 0), profit_token_decimals: opp.startToken.decimals,
        dexes_used: opp.dexPath, route_details: JSON.stringify(opp.steps), wallet_address: signerRef.current.address,
      });
      const res = await executeTrade({ candidate: opp, config: configRef.current, signer: signerRef.current, addLog });
      if (res.success) clearRouteCooldown(opp.chain, opp.route);
      else if (res.txHash) recordRouteFailure(opp.chain, opp.route, 'reverted on chain');
      const priceUnits = BigInt(opp.startPriceUnits || 0);
      const profitUnits = res.success ? baseToUsd(BigInt(res.settledProfit || 0), opp.startToken.decimals, priceUnits) : 0n;
      // The gas the chain actually charged for this operation, converted at the trade's own
      // native price: the booked net is the real net, not the gas-free gross.
      const gasCostUnits = (BigInt(res.gasCostWei || 0) * usdUnits(opp.nativeUsd || 0)) / 10n ** 18n;
      const netUnits = profitUnits - gasCostUnits;
      await base44.entities.ArbitrageTrade.update(trade.id, {
        status: res.success ? 'success' : (res.txHash ? 'executing' : 'reverted'), tx_hash: res.txHash, block_number: res.blockNumber,
        gas_used: res.gasUsed, actual_output: res.settledProfit,
        gas_cost_usd: unitsToNumber(gasCostUnits), submission_mode: res.mode || 'cdp_paymaster',
        profit_usd: unitsToNumber(profitUnits), net_profit_usd: unitsToNumber(netUnits),
        profit_usd_exact: formatUsd(profitUnits, 12), net_profit_usd_exact: formatUsd(netUnits, 12),
      });
      recordSettlement({ chain: opp.chain, routeKey: routeKey(opp), spreadBps: opp.spreadBps || 0, netUsd: unitsToNumber(netUnits), txHash: res.txHash, success: res.success });
      addLog(res.success ? 'success' : 'error', `Trade ${res.success ? 'confirmed' : 'reverted'}: ${res.txHash} · net ${formatUsd(netUnits, 6)} USD`);
      onTrade?.(res);
      return { ...res, netUsd: unitsToNumber(netUnits), netUsdExact: formatUsd(netUnits, 12) };
    } catch (err) {
      addLog('error', `Execution failed: ${err.message}`);
      if (isOnChainFailure(err)) recordRouteFailure(opp.chain, opp.route, err.message);
      recordSettlement({ chain: opp.chain, routeKey: routeKey(opp), success: false });
      if (trade) await base44.entities.ArbitrageTrade.update(trade.id, { status: 'failed', error_message: err.message });
      return { success: false, error: err.message };
    } finally {
      executingRef.current = false;
      setExecuting(false);
    }
  }, [addLog, onTrade]);

  const runningRef = useRef(false);
  useEffect(() => { runningRef.current = running; }, [running]);

  const loop = useCallback(async () => {
    if (!runningRef.current) return;
    try {
      const res = await runOnce();
      if (!runningRef.current) return;
      const delay = dynamicDelay(configRef.current?.scan_interval_ms || 8000, res?.wasHot);
      timerRef.current = setTimeout(loop, delay);
    } catch (err) {
      addLog('error', `Scan cycle failed: ${err.message}`);
      busyRef.current = false;
      setScanning(false);
      if (runningRef.current) timerRef.current = setTimeout(loop, 5000);
    }
  }, [runOnce, addLog]);

  const start = useCallback(() => {
    if (running) return;
    setRunning(true);
    runOnce().then(res => { if (runningRef.current) timerRef.current = setTimeout(loop, dynamicDelay(configRef.current?.scan_interval_ms || 8000, res?.wasHot)); })
      .catch(err => { addLog('error', `Scan failed: ${err.message}`); busyRef.current = false; setScanning(false); });
  }, [running, runOnce, loop, addLog]);

  const stop = useCallback(() => {
    setRunning(false);
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
  }, []);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  return {
    running, scanning, executing, results, history, opportunities, nearMisses, optimizerState,
    dryRuns: dryRuns.recent, dryRunById: dryRuns.byId, dryRunRunning: dryRuns.running,
    bulkQueue, bulkResults, bulkRunning, runBulk,
    start, stop, scanNow: runOnce, dryRun: handleDryRun, execute: handleExecute,
  };
}