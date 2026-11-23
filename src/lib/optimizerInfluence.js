// Measures what the optimization layer actually changes in a scan, so its influence is a
// number instead of an assumption. Every function is pure and reads only the scan's own
// data, which is why the system tests can assert on it.
//
// reversionInfluence — did the mean-reversion tilt reorder the verification queue, and did
//                      it change which route is ranked first?
// warmStartInfluence — how many sizes the remembered optimum added to a sweep, and how
//                      often the winning size still matched that remembered optimum.
// planeInfluence     — did the settlement-plane ranking change the top candidate?
import { planeRank } from './settlementPlane';

const tiltOf = (x) => 0.85 + 0.15 * (x?.reversion?.weight || 1);

export function reversionInfluence(items) {
  const rows = (items || []).filter(x => x && Number.isFinite(x.circ));
  if (rows.length < 2) {
    const w = rows.map(x => x?.reversion?.weight || 1);
    return { routes: rows.length, reordered: 0, topChanged: false, maxShift: 0, minWeight: w[0] ?? 1, maxWeight: w[0] ?? 1 };
  }
  const base = [...rows].sort((a, b) => b.circ - a.circ);
  const tilted = [...rows].sort((a, b) => b.circ * tiltOf(b) - a.circ * tiltOf(a));
  const pos = new Map(base.map((x, i) => [x, i]));
  let reordered = 0;
  let maxShift = 0;
  tilted.forEach((x, i) => {
    const d = Math.abs(pos.get(x) - i);
    if (d > 0) reordered++;
    if (d > maxShift) maxShift = d;
  });
  const weights = rows.map(x => x?.reversion?.weight || 1);
  return {
    routes: rows.length,
    reordered,
    topChanged: base[0] !== tilted[0],
    maxShift,
    minWeight: Math.min(...weights),
    maxWeight: Math.max(...weights),
  };
}

// plans: [{ warm, extraSizes, hintOptimalUsd, bestSizeUsd, bestNetUsd }]
export function warmStartInfluence(plans) {
  const rows = plans || [];
  const warm = rows.filter(p => p.warm);
  const confirmed = warm.filter(p => p.bestSizeUsd > 0 && p.hintOptimalUsd > 0
    && Math.abs(p.bestSizeUsd - p.hintOptimalUsd) <= p.hintOptimalUsd * 0.02);
  return {
    plans: rows.length,
    warmPlans: warm.length,
    extraSizes: warm.reduce((s, p) => s + (p.extraSizes || 0), 0),
    confirmed: confirmed.length,
  };
}

// candidates: sized results carrying netUsd and the plane's status/score.
export function planeInfluence(candidates) {
  const rows = (candidates || []).filter(c => c && Number.isFinite(c.netUsd));
  if (rows.length < 2) return { candidates: rows.length, reordered: 0, topChanged: false };
  const byNet = [...rows].sort((a, b) => b.netUsd - a.netUsd);
  const byPlane = [...rows].sort((a, b) => {
    const pa = planeRank({ armed: a.planeStatus === 'armed', score: a.persistenceScore || 0 });
    const pb = planeRank({ armed: b.planeStatus === 'armed', score: b.persistenceScore || 0 });
    if (pa !== pb) return pb - pa;
    return b.netUsd - a.netUsd;
  });
  const pos = new Map(byNet.map((x, i) => [x, i]));
  let reordered = 0;
  byPlane.forEach((x, i) => { if (pos.get(x) !== i) reordered++; });
  return { candidates: rows.length, reordered, topChanged: byNet[0] !== byPlane[0] };
}