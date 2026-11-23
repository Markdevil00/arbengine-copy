// AES-GCM encrypted keystore. The passphrase never leaves the browser; the on-disk
// blob is safe to sync to the config entity. The raw key is held in memory only
// while unlocked.
import { addressFromPriv, privToPubKey } from './secp256k1';
import { keccak_256 } from 'js-sha3';

const PBKDF2_ITERS = 200000;

async function deriveKey(passphrase, salt) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function createKeystore(passphrase) {
  const { randomPrivateKey } = await import('./secp256k1');
  const priv = randomPrivateKey();
  const address = addressFromPriv(priv);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const privHex = priv.toString(16).padStart(64, '0');
  const enc = new TextEncoder();
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(privHex));
  return {
    version: 1,
    address,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    cipher: bytesToB64(new Uint8Array(cipher)),
  };
}

export async function unlockKeystore(keystore, passphrase) {
  const salt = b64ToBytes(keystore.salt);
  const iv = b64ToBytes(keystore.iv);
  const cipher = b64ToBytes(keystore.cipher);
  const key = await deriveKey(passphrase, salt);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  } catch {
    throw new Error('Wrong passphrase');
  }
  const privHex = new TextDecoder().decode(plain);
  const priv = BigInt('0x' + privHex);
  const address = addressFromPriv(priv);
  if (address.toLowerCase() !== keystore.address.toLowerCase()) {
    // Accept the old ASCII-hashed metadata only after authenticated decryption.
    // The key is unchanged; use its actual Ethereum address for all new signing.
    const pub = privToPubKey(priv);
    const legacy = '0x' + keccak_256(pub.x.toString(16).padStart(64, '0') + pub.y.toString(16).padStart(64, '0')).slice(-40);
    if (legacy.toLowerCase() !== keystore.address.toLowerCase()) throw new Error('Keystore corrupted');
  }
  return { priv, address };
}

export async function importKeystoreFromKey(privHex, passphrase) {
  const priv = BigInt('0x' + privHex.replace(/^0x/, ''));
  const address = addressFromPriv(priv);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(priv.toString(16).padStart(64, '0')));
  return { version: 1, address, salt: bytesToB64(salt), iv: bytesToB64(iv), cipher: bytesToB64(new Uint8Array(cipher)) };
}

function bytesToB64(b) { return btoa(String.fromCharCode(...b)); }
function b64ToBytes(s) { return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }