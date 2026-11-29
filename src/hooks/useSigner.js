import { useState, useEffect, useCallback } from 'react';
import { base44 } from '@/api/base44Client';
import { createKeystore, unlockKeystore, importKeystoreFromKey } from '@/lib/keystore';
import { audit } from '@/lib/auditLog';
import { persistUserConfig } from '@/lib/configPersistence';

const SESSION_SIGNER_KEY = 'arb:unlocked_signer:v1';

function readSessionSigner() {
  try {
    const raw = sessionStorage.getItem(SESSION_SIGNER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.address || !parsed?.privHex) return null;
    return {
      address: parsed.address,
      priv: BigInt(parsed.privHex),
    };
  } catch {
    return null;
  }
}

function writeSessionSigner(signer) {
  try {
    if (!signer) {
      sessionStorage.removeItem(SESSION_SIGNER_KEY);
      return;
    }
    const privHex = typeof signer.priv === 'bigint'
      ? '0x' + signer.priv.toString(16).padStart(64, '0')
      : String(signer.priv);
    sessionStorage.setItem(SESSION_SIGNER_KEY, JSON.stringify({ address: signer.address, privHex }));
  } catch {}
}

let current = readSessionSigner(); // { priv, address }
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
    writeSessionSigner(unlocked);
    notify();
    audit('signer_create', { actor: unlocked.address, message: `Signer created: ${unlocked.address}`, result: 'success' });
    return { keystore: ks, address: unlocked.address };
  }, []);

  const unlock = useCallback(async (keystoreJson, passphrase) => {
    const ks = typeof keystoreJson === 'string' ? JSON.parse(keystoreJson) : keystoreJson;
    const unlocked = await unlockKeystore(ks, passphrase);
    current = unlocked;
    writeSessionSigner(unlocked);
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
    writeSessionSigner(unlocked);
    notify();
    audit('signer_import', { actor: unlocked.address, message: `Signer imported: ${unlocked.address}`, result: 'success' });
    return { keystore: ks, address: unlocked.address };
  }, []);

  const lock = useCallback(() => {
    audit('signer_lock', { message: 'Signer locked' });
    current = null;
    writeSessionSigner(null);
    notify();
  }, []);

  const reveal = useCallback(() => current ? '0x' + current.priv.toString(16).padStart(64, '0') : null, []);

  return { signer: state, create, unlock, importKey, lock, reveal, isUnlocked: !!state };
}
