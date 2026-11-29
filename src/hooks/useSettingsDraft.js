import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { CONFIG_MAPS, REPLACE_MAPS, SECRET_KEYS, configStorageKey, mergeConfig, withoutSecrets } from '@/lib/configPersistence';

// Credentials stay in this tab's memory only. A draft is written to localStorage, which any
// script in the page can read and which never expires, so secret fields are stripped there
// and restored from the synced account record instead. A draft saved by an older build is
// scrubbed on first read.
const readDraft = key => {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '{}') || {};
    if (!SECRET_KEYS.some(k => k in stored)) return stored;
    const scrubbed = withoutSecrets(stored);
    localStorage.setItem(key, JSON.stringify(scrubbed));
    return scrubbed;
  } catch { return {}; }
};

export default function useSettingsDraft(config, section) {
  const { user } = useAuth();
  const key = `${configStorageKey(user?.id || 'signed-out')}:draft:${section}`;
  const [draft, setDraft] = useState(() => readDraft(key));
  const current = useRef(draft);
  const [error, setError] = useState('');
  useEffect(() => { current.current = readDraft(key); setDraft(current.current); }, [key]);
  const local = mergeConfig(config, draft);
  const retain = next => {
    current.current = next;
    setDraft(next);
    try { localStorage.setItem(key, JSON.stringify(withoutSecrets(next))); setError(''); }
    catch { setError('Browser storage is unavailable; click Save settings to retain these inputs in your account.'); }
  };
  const setLocal = update => {
    const latest = mergeConfig(config, current.current);
    const next = typeof update === 'function' ? update(latest) : update;
    const changed = {};
    for (const [field, value] of Object.entries(next)) {
      if (JSON.stringify(value) === JSON.stringify(config?.[field])) continue;
      changed[field] = CONFIG_MAPS.includes(field) && value && typeof value === 'object'
        ? (REPLACE_MAPS.includes(field) ? value
          : Object.fromEntries(Object.entries(value).filter(([chain, entry]) => JSON.stringify(entry) !== JSON.stringify(config?.[field]?.[chain]))))
        : value;
    }
    retain(changed);
  };
  const clearDraft = fields => {
    const next = { ...current.current };
    // A completed save must not erase edits made while that save was in flight.
    for (const field of fields || Object.keys(draft)) if (JSON.stringify(next[field]) === JSON.stringify(draft[field])) delete next[field];
    retain(next);
  };
  return { local, setLocal, clearDraft, error };
}