import { useState, useCallback, useRef } from 'react';
import { dryRun } from '@/lib/dryRun';

// Auto-runs composite dry-runs on the top candidates each scan cycle and exposes
// per-candidate verification badges + a recent-activity feed. Works before any
// contract is deployed (atomic simulation is authoritative on its own).
export function useDryRuns({ config, signer, addLog }) {
  const [byId, setById] = useState({});
  const [recent, setRecent] = useState([]);
  const [running, setRunning] = useState(false);
  const cfgRef = useRef(config);
  const sigRef = useRef(signer);
  cfgRef.current = config;
  sigRef.current = signer;

  const runOne = useCallback(async (candidate) => {
    setRunning(true);
    try {
      const r = await dryRun({ candidate, config: cfgRef.current, signer: sigRef.current });
      setById(prev => ({ ...prev, [candidate.id]: r }));
      setRecent(prev => [{ ...r, ts: Date.now() }, ...prev].slice(0, 12));
      const tag = `${r.chain} ${r.tokenPath.join('→')}`;
      addLog(r.verified ? 'success' : 'info', `Dry-run ${tag}: ${r.verified ? `verified +$${r.netUsd.toFixed(4)}` : r.stages.find(s => !s.ok && !s.skipped)?.reason || 'not profitable'}`);
      return r;
    } catch (err) {
      addLog('error', `Dry-run failed: ${err.message}`);
      return { ok: false, reason: err.message };
    } finally {
      setRunning(false);
    }
  }, [addLog]);

  // Called by the scan engine after each cycle with the top candidates.
  const autoRun = useCallback(async (candidates) => {
    if (!candidates?.length) return;
    const cfg = cfgRef.current;
    if (!cfg) return;
    const picks = candidates.slice(0, 3);
    for (const c of picks) {
      await runOne(c);
    }
  }, [runOne]);

  return { byId, recent, running, runOne, autoRun };
}