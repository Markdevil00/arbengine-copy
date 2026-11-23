import { base44 } from '@/api/base44Client';
import { appParams } from '@/lib/app-params';
import { DEFAULT_CONFIG, sanitizeConfig } from '@/lib/configLimits';
import { audit } from '@/lib/auditLog';

const memory = new Map();
const queues = new Map();
export const CONFIG_MAPS = ['rpc_urls', 'ws_rpc_urls', 'executor_contracts', 'executor_launch_registry', 'cdp_paymaster_urls', 'custom_tokens', 'cdp_allowlist_confirmations', 'chain_execution_modes', 'dexes_by_chain'];
export const configStorageKey = (userId) => `arb:settings:v2:${appParams.appId}:${userId}`;
export const mergeConfig = (base = {}, patch = {}) => {
  const merged = { ...base, ...patch };
  for (const key of CONFIG_MAPS) if (patch[key]) merged[key] = { ...(base[key] || {}), ...patch[key] };
  // These maps REPLACE, rather than merge, so removed chain settings stay removed.
  if ('cdp_paymaster_urls' in patch) {
    merged.cdp_paymaster_urls = { ...(base.cdp_paymaster_urls || {}), ...(patch.cdp_paymaster_urls || {}) };
    merged.cdp_paymaster_url = merged.cdp_paymaster_urls.base || merged.cdp_paymaster_url || '';
  } else if ('cdp_paymaster_url' in patch) {
    merged.cdp_paymaster_urls = { ...(base.cdp_paymaster_urls || {}), base: patch.cdp_paymaster_url || '' };
  }
  if ('cdp_allowlist_confirmations' in patch) merged.cdp_allowlist_confirmations = { ...(patch.cdp_allowlist_confirmations || {}) };
  return merged;
};
export function invalidateConfigCache(userId) { memory.delete(userId); }
export function readConfigCache(userId) {
  if (memory.has(userId)) return memory.get(userId);
  try {
    const cache = JSON.parse(localStorage.getItem(configStorageKey(userId)) || 'null');
    if (cache?.config) {
      cache.config = sanitizeConfig(mergeConfig(DEFAULT_CONFIG, cache.config));
      cache.pending = cache.pending || {};
      memory.set(userId, cache);
      return cache;
    }
  } catch { /* Unavailable storage is reported when the user saves. */ }
  return { config: sanitizeConfig({ ...DEFAULT_CONFIG }), pending: {} };
}
function writeCache(userId, cache) {
  memory.set(userId, cache);
  let storageError = '';
  try { localStorage.setItem(configStorageKey(userId), JSON.stringify(cache)); }
  catch { storageError = 'Browser storage is unavailable. Keep this tab open until account sync succeeds.'; }
  window.dispatchEvent(new CustomEvent('arb-config-change', { detail: userId }));
  return storageError;
}
async function ownedConfig(userId) {
  const page = await base44.entities.ArbitrageConfig.filter({ created_by_id: userId }, { sort: '-updated_date', limit: 1 });
  return page.items[0] || null;
}
export async function loadUserConfig(userId) {
  try {
    await queues.get(userId);
    const remote = await ownedConfig(userId);
    const latest = readConfigCache(userId);
    const base = !remote || (latest.config.updated_date || '') > (remote.updated_date || '') ? latest.config : remote;
    const config = sanitizeConfig(mergeConfig(mergeConfig(DEFAULT_CONFIG, base), latest.pending));
    const migrateCdp = remote && (Object.keys(remote.cdp_paymaster_urls || {}).some(chain => chain !== 'base') || Object.keys(remote.cdp_allowlist_confirmations || {}).some(chain => chain !== 'base'));
    const pending = migrateCdp ? mergeConfig(latest.pending, { cdp_paymaster_urls: config.cdp_paymaster_urls, cdp_allowlist_confirmations: config.cdp_allowlist_confirmations }) : latest.pending;
    writeCache(userId, { ...latest, config, pending });
    // Resume explicit saves interrupted by a refresh or a temporary connection loss.
    if (Object.keys(pending).length) return await persistUserConfig(userId, {});
    return { config, error: '' };
  } catch (error) {
    return { config: readConfigCache(userId).config, error: `Account settings could not load: ${error.message}. Browser settings are retained.` };
  }
}
export function persistUserConfig(userId, patch = {}) {
  const cached = readConfigCache(userId);
  const pending = mergeConfig(cached.pending, patch);
  const config = sanitizeConfig(mergeConfig(cached.config, pending));
  if (config.profit_destination_wallet && (!/^0x[\da-f]{40}$/i.test(config.profit_destination_wallet) || /^0x0{40}$/i.test(config.profit_destination_wallet))) return Promise.resolve({ ok: false, config: cached.config, error: 'Enter a valid, nonzero destination wallet address (0x followed by 40 hexadecimal characters).' });
  // Retain the input synchronously BEFORE waiting behind any network save.
  const storageError = writeCache(userId, { config, pending, revision: (cached.revision || 0) + 1 });
  const task = async () => {
    const snapshot = readConfigCache(userId);
    try {
      const current = await ownedConfig(userId);
      const merged = sanitizeConfig(mergeConfig(mergeConfig(DEFAULT_CONFIG, current || snapshot.config), snapshot.pending));
      const fields = [...new Set([...Object.keys(snapshot.pending), 'cdp_paymaster_url', 'cdp_paymaster_urls', 'cdp_allowlist_confirmations'])];
      const data = Object.fromEntries(fields.filter(k => !['id', 'created_date', 'updated_date', 'created_by_id', 'created_by'].includes(k) && merged[k] !== undefined).map(k => [k, merged[k]]));
      const { id, created_date, updated_date, created_by_id, created_by, ...initial } = merged;
      const saved = current ? await base44.entities.ArbitrageConfig.update(current.id, data) : await base44.entities.ArbitrageConfig.create(initial);
      const latest = readConfigCache(userId);
      const remaining = latest.revision === snapshot.revision ? {} : latest.pending;
      const clean = sanitizeConfig(mergeConfig(mergeConfig(DEFAULT_CONFIG, saved), remaining));
      writeCache(userId, { config: clean, pending: remaining, revision: latest.revision });
      audit('config_save', { result: 'success', message: 'User settings synced to account', details: { fields: Object.keys(data) } });
      return { ok: true, config: clean, error: storageError };
    } catch (error) {
      audit('config_save', { result: 'failure', message: 'Account settings sync failed; browser copy retained' });
      return { ok: false, config: readConfigCache(userId).config, error: `${storageError || 'Saved in this browser, but account sync failed.'} ${error.message}` };
    }
  };
  const next = (queues.get(userId) || Promise.resolve()).then(task, task);
  queues.set(userId, next);
  return next;
}