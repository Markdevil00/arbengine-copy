import { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { createKeystore, unlockKeystore, importKeystoreFromKey } from '@/lib/keystore';
import { addressFromPriv } from '@/lib/secp256k1';
import { audit } from '@/lib/auditLog';
import { persistUserConfig } from '@/lib/configPersistence';

const SESSION_KEY = 'arb_signer_session';

function saveSession(unlocked) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({
      priv: unlocked.priv.toString(16).padStart(64, '0'),
      address: unlocked.address,
    }));
  } catch {}
}

function loadSession() {
  try {
    const s = sessionStorage.getItem(SESSION_KEY);
    if (!s) return null;
    const { priv, address } = JSON.parse(s);
    const bigPriv = BigInt('0x' + priv);
    return { priv: bigPriv, address: addressFromPriv(bigPriv) };
  } catch { return null; }
}

function clearSession() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch {}
}

let current = null; // { priv, address }
// Restore unlocked signer from sessionStorage on module load (survives page refresh
// within the same browser session; cleared when the tab/browser closes).
const restored = loadSession();
if (restored) current = restored;
const listeners = new Set();
const notify = () => listeners.forEach(fn => fn(current));

export function useSigner() {
  const [state, setState] = useState(current);
  useEffect(() => {
    const fn = (s) => setState(s);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);

  const create = useCallback(async (passphrase) => {
    const ks = await createKeystore(passphrase);
    const user = await base44.auth.me();
    const saved = await persistUserConfig(user.id, { signer_keystore: JSON.stringify(ks) });
    if (!saved.ok) throw new Error(saved.error);
    const unlocked = await unlockKeystore(ks, passphrase);
    current = unlocked;
    saveSession(unlocked);
    notify();
    audit('signer_create', { actor: unlocked.address, message: `Signer created: ${unlocked.address}`, result: 'success' });
    return { keystore: ks, address: unlocked.address };
  }, []);

  const unlock = useCallback(async (keystoreJson, passphrase) => {
    const ks = typeof keystoreJson === 'string' ? JSON.parse(keystoreJson) : keystoreJson;
    const unlocked = await unlockKeystore(ks, passphrase);
    current = unlocked;
    saveSession(unlocked);
    notify();
    audit('signer_unlock', { actor: unlocked.address, message: `Signer unlocked: ${unlocked.address}`, result: 'success' });
    return unlocked;
  }, []);

  const importKey = useCallback(async (privHex, passphrase) => {
    const ks = await importKeystoreFromKey(privHex, passphrase);
    const unlocked = await unlockKeystore(ks, passphrase);
    const user = await base44.auth.me();
    const saved = await persistUserConfig(user.id, { signer_keystore: JSON.stringify(ks) });
    if (!saved.ok) throw new Error(saved.error);
    current = unlocked;
    saveSession(unlocked);
    notify();
    audit('signer_import', { actor: unlocked.address, message: `Signer imported: ${unlocked.address}`, result: 'success' });
    return { keystore: ks, address: unlocked.address };
  }, []);

  const lock = useCallback(() => { audit('signer_lock', { message: 'Signer locked' }); current = null; clearSession(); notify(); }, []);

  const reveal = useCallback(() => current ? '0x' + current.priv.toString(16).padStart(64, '0') : null, []);

  return { signer: state, create, unlock, importKey, lock, reveal, isUnlocked: !!state };
}