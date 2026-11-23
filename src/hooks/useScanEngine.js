import { useState, useEffect, useRef, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { scanChain } from '@/lib/scanner';
import { executeTrade } from '@/lib/executeTrade';
import { useDryRuns } from '@/hooks/useDryRuns';
import { formatRoute } from '@/lib/format';
import { audit } from '@/lib/auditLog';
import { planCycle, learn, dynamicDelay, getOptimizerState } from '@/lib/optimizer';
import { logOpp } from '@/lib/oppLogger';
import { getBatchReadyChains, consumeMicro } from '@/components/arb/MicroProfitAccumulator';
import { policyConfirmed } from '@/lib/cdpPolicy';
import { executesOnChain, executionBlockers } from '@/lib/chainExecution';
import { rankCandidates, recordSettlement, routeKey } from '@/lib/settlement';

export function useScanEngine({ config, signer, addLog, onTrade }) {
  const [running, setRunning] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [results, setResults] = useState({});
  const [history, setHistory] = useState([]);
  const [opportunities, setOpportunities] = useState([]);
  const [nearMisses, setNearMisses] = useState([]);
  const [optimizerState, setOptimizerState] = useState(null);
  const [executing, setExecuting] = useState(false);
  const timerRef = useRef(null);
  const cycleRef = useRef(0);
  const configRef = useRef(config);
  const signerRef = useRef(signer);
  const busyRef = useRef(false);
  const dryRuns = useDryRuns({ config, signer, addLog });

  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => { signerRef.current = signer; }, [signer]);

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
    const plan = planCycle(enabled, cfg.scan_interval_ms);
    const dueChains = plan.due.length ? plan.due : enabled;
    addLog('scan', `Cycle #${cycle} starting — ${dueChains.length}/${enabled.length} chains due`);
    const chainCfg = (c) => ({ ...cfg, sim_candidates_per_chain: plan.chainBudgets[c] || cfg.sim_candidates_per_chain });

    const scanResults = await Promise.all(dueChains.map(c => scanChain(c, chainCfg(c), addLog)));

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
    // Routes that have actually settled keep a ranking bonus, so proven loops are
    // re-swept first instead of being crowded out by unproven higher quotes.
    allCandidates = rankCandidates(allCandidates);
    allNear.sort((a, b) => b.spreadBps - a.spreadBps);
    const opps = allCandidates.filter(c => c.status === 'executable');
    const top = allNear[0];

    setResults(byChain);
    setOpportunities(opps);
    setNearMisses(allNear.slice(0, 10));
    setOptimizerState(getOptimizerState());
    setHistory(prev => [{
      cycle, ts: Date.now(), durationMs: Date.now() - t0,
      chains: dueChains.length, connected: scanResults.filter(r => r.connected).length,
      candidates: allCandidates.length, executable: opps.length,
      best: allCandidates[0] || null, bestSpreadBps: top?.spreadBps ?? null,
    }, ...prev].slice(0, 20));

    const summary = `Cycle #${cycle}: ${allCandidates.length} loops above break-even (${opps.length} executable)${top ? `, tightest ${top.chain} ${top.tokenPath.join('→')} at ${top.spreadBps.toFixed(1)} bps` : ''}`;
    addLog('info', summary);
    audit('scan_cycle', { message: summary, details: { cycle, candidates: allCandidates.length, executable: opps.length, bestSpreadBps: top?.spreadBps ?? null } });

    for (const c of allCandidates.slice(0, 3)) logOpp({ ...c, route: formatRoute(c.route), strategy: 'atomic' });
    if (allCandidates.length > 0) dryRuns.autoRun(allCandidates);

    // Execution: above-threshold opps first, then batch-ready chains (micro-accumulator
    // says cumulative sub-threshold profit crossed the min — execute the best candidate
    // on that chain even if individually below threshold).
    const batchReady = getBatchReadyChains(cfg.min_profit_usd);
    const batchPicks = batchReady.length > 0
      ? allCandidates.filter(c => batchReady.includes(c.chain) && c.netUsd > 0 && c.status !== 'executable')
          .sort((a, b) => b.netUsd - a.netUsd)
      : [];
    const bestExec = [...opps, ...batchPicks].find(c => executesOnChain(cfg, c.chain) && policyConfirmed(cfg, c.chain, cfg.cdp_allowlist_confirmations?.[c.chain]?.sender, cfg.executor_contracts?.[c.chain]));
    if (cfg.auto_execute && signerRef.current && bestExec && !executing) {
      if (cfg.dry_run_mode) { addLog('execute', 'Dry-run mode: simulating best opportunity…'); handleDryRun(bestExec); }
      // Accumulation is consumed only by a settlement, never by an attempt.
      else handleExecute(bestExec);
    }

    setScanning(false);
    busyRef.current = false;
    return { wasHot: allCandidates.length > 0 };
  }, [addLog, executing, results, dryRuns]);

  const handleDryRun = useCallback(async (opp) => {
    setExecuting(true);
    try { await dryRuns.runOne(opp); } catch (err) { addLog('error', `Dry-run failed: ${err.message}`); }
    setExecuting(false);
  }, [addLog, dryRuns]);

  const handleExecute = useCallback(async (opp, { consume = false } = {}) => {
    if (!signerRef.current) { addLog('error', 'Unlock the signer first'); return { success: false, error: 'Unlock the signer first' }; }
    setExecuting(true);
    let trade;
    try {
      trade = await base44.entities.ArbitrageTrade.create({
        chain: opp.chain, status: 'executing', route: formatRoute(opp.route), hops: opp.hops,
        input_token: opp.startToken.symbol, input_amount: opp.steps[0].amountIn,
        expected_output: opp.steps[opp.steps.length - 1].amountOut,
        flash_loan_provider: opp.provider, flash_loan_amount: opp.steps[0].amountIn,
        dexes_used: opp.dexPath, route_details: JSON.stringify(opp.steps), wallet_address: signerRef.current.address,
      });
      const res = await executeTrade({ candidate: opp, config: configRef.current, signer: signerRef.current, addLog });
      const profitUsd = (Number(res.settledProfit) / 10 ** opp.startToken.decimals) * opp.startUsd;
      const gasCharged = res.sponsored ? 0 : opp.gasUsd;
      const netUsd = res.success ? profitUsd - gasCharged : -gasCharged;
      await base44.entities.ArbitrageTrade.update(trade.id, {
        status: res.success ? 'success' : 'reverted', tx_hash: res.txHash, block_number: res.blockNumber,
        gas_used: res.gasUsed, actual_output: res.settledProfit, gas_cost_usd: gasCharged, submission_mode: res.mode || 'cdp_paymaster',
        profit_usd: res.success ? profitUsd : 0, net_profit_usd: netUsd,
      });
      // Only a confirmed settlement feeds the route ranking and clears a batch.
      recordSettlement({
        chain: opp.chain, routeKey: routeKey(opp), spreadBps: opp.spreadBps || (opp.sizeUsd ? (opp.grossUsd / opp.sizeUsd) * 10000 : 0),
        netUsd, txHash: res.txHash, success: res.success,
      });
      if (res.success && consume) consumeMicro(opp.chain);
      addLog(res.success ? 'success' : 'error', `Trade ${res.success ? 'confirmed' : 'reverted'}: ${res.txHash}`);
      onTrade?.(res);
      return { ...res, netUsd };
    } catch (err) {
      addLog('error', `Execution failed: ${err.message}`);
      recordSettlement({ chain: opp.chain, routeKey: routeKey(opp), success: false });
      if (trade) await base44.entities.ArbitrageTrade.update(trade.id, { status: 'failed', error_message: err.message });
      return { success: false, error: err.message };
    } finally {
      setExecuting(false);
    }
  }, [addLog, onTrade]);

  // Execute an accumulated micro-fragment batch on one chain: re-quote on the current
  // block, pick the best positive loop, submit it through that chain's execution mode,
  // and clear the accumulator only once the settlement confirms.
  const executeBatch = useCallback(async (chain) => {
    const cfg = configRef.current;
    if (!signerRef.current) throw new Error('Unlock the signer first.');
    if (!executesOnChain(cfg, chain)) throw new Error(`${chain} is set to scan only. Pick an execution mode for it in Settings.`);
    const blockers = executionBlockers(cfg, chain);
    if (blockers.length) throw new Error(blockers[0]);
    addLog('execute', `Batch execution on ${chain}: re-quoting the current block…`);
    const fresh = await scanChain(chain, cfg, addLog);
    if (!fresh?.connected) throw new Error(`${chain} scan failed — the accumulation is kept.`);
    const pick = rankCandidates((fresh.candidates || []).filter(c => c.netUsd > 0))[0];
    if (!pick) throw new Error(`No profitable ${chain} loop on this block — the accumulation is kept.`);
    addLog('execute', `Batch pick on ${chain}: ${pick.tokenPath?.join('→')} (+$${pick.netUsd.toFixed(4)})`);
    setResults(prev => ({ ...prev, [chain]: fresh }));
    return handleExecute(pick, { consume: true });
  }, [addLog, handleExecute]);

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
  }, [runOnce]);

  const start = useCallback(() => {
    if (running) return;
    setRunning(true);
    runOnce().then(res => { if (runningRef.current) timerRef.current = setTimeout(loop, dynamicDelay(configRef.current?.scan_interval_ms || 8000, res?.wasHot)); })
      .catch(err => { addLog('error', `Scan failed: ${err.message}`); busyRef.current = false; setScanning(false); });
  }, [running, runOnce, loop]);

  const stop = useCallback(() => {
    setRunning(false);
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
  }, []);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  return {
    running, scanning, executing, results, history, opportunities, nearMisses, optimizerState,
    dryRuns: dryRuns.recent, dryRunById: dryRuns.byId, dryRunRunning: dryRuns.running,
    start, stop, scanNow: runOnce, dryRun: handleDryRun, execute: handleExecute, executeBatch,
  };
}