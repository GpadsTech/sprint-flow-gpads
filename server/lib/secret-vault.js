import config from '../config.js';
import { decryptSecret, encryptSecret } from './security.js';

// Persistent encrypted values use a dedicated key, never SESSION_SECRET. A previous
// encryption key may be configured temporarily to support a controlled rotation.
export function encryptStoredSecret(value, purpose) {
  return encryptSecret(value, config.encryptionKey, purpose);
}

export function decryptStoredSecret(value, purpose) {
  if (typeof value !== 'string' || !value) return null;
  for (const key of [config.encryptionKey, ...config.previousEncryptionKeys]) {
    const plaintext = decryptSecret(value, key, purpose);
    if (plaintext !== null) return plaintext;
  }
  return null;
}
