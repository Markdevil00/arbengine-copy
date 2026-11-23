// One selection sets a coherent bundle of ceilings: hop depth, slippage, gas headroom and
// max gas units. The engine prices every trade at or below them (dynamicParams) and never
// sends a route whose gas requirement does not fit under the max-gas ceiling. The label is
// derived from the values on save, so what is shown is always what is in force.
export const CEILING_PROFILES = {
  micro: {
    label: 'Micro', max_hops: 2, slippage_bps: 10, gas_multiplier: 1.05, max_gas_limit: 500000,
    blurb: 'Short 2-hop loops with the tightest guards: least slippage spent, least gas reserved.',
  },
  tight: {
    label: 'Tight', max_hops: 3, slippage_bps: 20, gas_multiplier: 1.1, max_gas_limit: 700000,
    blurb: 'Cautious guards on 3-hop routes; holds up in crowded blocks.',
  },
  balanced: {
    label: 'Balanced', max_hops: 4, slippage_bps: 30, gas_multiplier: 1.15, max_gas_limit: 1000000,
    blurb: 'Full 4-hop routes with normal gas headroom.',
  },
  aggressive: {
    label: 'Aggressive', max_hops: 4, slippage_bps: 60, gas_multiplier: 1.35, max_gas_limit: 1500000,
    blurb: 'Wider guards and more gas room for fast blocks.',
  },
  sniper: {
    label: 'Sniper', max_hops: 2, slippage_bps: 8, gas_multiplier: 1.4, max_gas_limit: 600000,
    blurb: 'Highest inclusion bid on the smallest guard: cheap loops only, fast blocks.',
  },
  whale: {
    label: 'Whale', max_hops: 4, slippage_bps: 45, gas_multiplier: 1.2, max_gas_limit: 2000000,
    blurb: 'Largest gas budget and roomier slippage for big notionals.',
  },
};

export const CEILING_PROFILE_IDS = ['micro', 'tight', 'balanced', 'aggressive', 'sniper', 'whale'];

export const CEILING_FIELDS = ['max_hops', 'slippage_tolerance_bps', 'gas_multiplier', 'max_gas_limit'];

export function profileSettings(id) {
  const p = CEILING_PROFILES[id];
  if (!p) return null;
  return {
    max_hops: p.max_hops,
    slippage_tolerance_bps: p.slippage_bps,
    gas_multiplier: p.gas_multiplier,
    max_gas_limit: p.max_gas_limit,
  };
}

// Which profile the current bundle is, or 'custom' when it matches none of them.
export function matchCeilingProfile(config = {}) {
  const hops = Number(config.max_hops);
  const slip = Number(config.slippage_tolerance_bps);
  const mult = Number(config.gas_multiplier);
  const gas = Number(config.max_gas_limit);
  const hit = CEILING_PROFILE_IDS.find(id => {
    const p = CEILING_PROFILES[id];
    return p.max_hops === hops && p.slippage_bps === slip
      && Math.abs(p.gas_multiplier - mult) < 1e-9 && p.max_gas_limit === gas;
  });
  return hit || 'custom';
}