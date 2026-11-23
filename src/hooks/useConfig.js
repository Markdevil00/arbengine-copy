import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { loadUserConfig, persistUserConfig, resetUserConfig, readConfigCache, configStorageKey, invalidateConfigCache } from '@/lib/configPersistence';

export function useConfig() {
  const { user } = useAuth();
  const [config, setConfig] = useState(() => user ? readConfigCache(user.id).config : null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!user) { setLoading(false); return; }
    const result = await loadUserConfig(user.id);
    setConfig(result.config);
    setError(result.error);
    setLoading(false);
  }, [user?.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!user) return;
    const update = (event) => {
      if (event.detail === user.id) setConfig(readConfigCache(user.id).config);
    };
    const external = (event) => {
      if (event.key === configStorageKey(user.id)) { invalidateConfigCache(user.id); load(); }
    };
    window.addEventListener('arb-config-change', update);
    window.addEventListener('storage', external);
    return () => { window.removeEventListener('arb-config-change', update); window.removeEventListener('storage', external); };
  }, [user?.id, load]);
  const save = useCallback(async (patch) => {
    if (!user) { setError('Sign in to save settings.'); return false; }
    setSaving(true);
    try {
      const result = await persistUserConfig(user.id, patch);
      setConfig(result.config);
      setError(result.error);
      return result.ok;
    } finally { setSaving(false); }
  }, [user?.id]);
  const reset = useCallback(async () => {
    if (!user) { setError('Sign in to reset settings.'); return false; }
    setSaving(true);
    try {
      const result = await resetUserConfig(user.id);
      setConfig(result.config);
      setError(result.error);
      return result.ok;
    } finally { setSaving(false); }
  }, [user?.id]);
  return { config, setConfig, loading, saving, error, save, reset, reload: load };
}