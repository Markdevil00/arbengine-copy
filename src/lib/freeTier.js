// Free-tier bridge.
//
// Builder+ features this engine would otherwise lean on, and the client-side
// equivalent that replaces each one with the same guarantee:
//
//   backend function holding app secrets  →  credentials stored on the RLS-locked
//                                            ArbitrageConfig record (owner-only).
//                                            App secrets are unreadable in a browser,
//                                            so they are never the right home for a
//                                            key the engine must sign with anyway.
//   scheduled workflow / cron             →  in-browser scan loop + auto-resume on load.
//   server-side execution queue           →  guarded submission inside the scan cycle.
//
// Nothing here needs a paid plan. Dependency-free on purpose: it is imported by the
// economics, the paymaster client and the deployer, so it must not pull in RPC code.

// Live CDP entity. Used as the project identifier when the browser has none,
// so a fresh install is already pointed at the correct CDP account.
export const CDP_ENTITY_ID_LIVE = 'entity_71974c1f-8534-592f-8352-a40ab34a5299';
export const CDP_ENTITY_ID_SANDBOX = 'entity_1d760365-a49f-40d0-bd24-080043a29760';

export const FREE_TIER_EQUIVALENTS = [
  { need: 'App secrets (CDP keys)', paid: 'Backend function + process.env', free: 'Stored on the config record, readable only by you' },
  { need: 'Scheduled scanning', paid: 'Scheduled workflow', free: 'In-browser loop that resumes on load' },
  { need: 'Execution queue', paid: 'Serverless function', free: 'Guarded submission inside the scan cycle' },
];

// The single paymaster/bundler endpoint for a chain. CDP serves pm_* and
// eth_sendUserOperation on the same URL, so there is nothing to derive.
export function cdpUrlFor(chain, config) {
  const per = config?.cdp_paymaster_urls?.[chain];
  if (per && per.trim()) return per.trim();
  const legacy = chain === 'base' ? config?.cdp_paymaster_url : '';
  return legacy && legacy.trim() ? legacy.trim() : '';
}

export function cdpProjectId(config) {
  const id = (config?.cdp_project_id || '').trim();
  return id || CDP_ENTITY_ID_LIVE;
}

// True when a paymaster covers this chain's gas. Sponsorship is per chain, so a
// chain with no URL configured is not silently treated as sponsored.
export function hasSponsor(chain, config) {
  if (config?.gas_sponsorship_mode !== 'cdp_paymaster') return false;
  if (config?.chain_execution_modes?.[chain] === 'scan_only') return false;
  return !!cdpUrlFor(chain, config);
}

const AUTO_KEY = 'arb_auto_resume';

export function autoResumeEnabled() {
  try { return localStorage.getItem(AUTO_KEY) === '1'; } catch { return false; }
}

export function setAutoResume(on) {
  try { on ? localStorage.setItem(AUTO_KEY, '1') : localStorage.removeItem(AUTO_KEY); } catch {}
}