import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const KEY_PREFIX = 'magic-download-cookie-sync:';

export function deriveKey(token) {
  return createHash('sha256').update(KEY_PREFIX + String(token || ''), 'utf8').digest();
}

export function safeTokenEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function encryptCookiePayload(plainText, token, customIv = null) {
  const iv = customIv ? Buffer.from(customIv) : randomBytes(12);
  if (iv.length !== 12) throw new Error('IV must be 12 bytes');
  const key = deriveKey(token);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plainText || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    encrypted: true,
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    data: Buffer.concat([enc, tag]).toString('base64'),
  };
}

export function decryptCookiePayload(envelope, token) {
  if (!envelope || envelope.encrypted !== true || envelope.alg !== 'AES-256-GCM') {
    throw new Error('Unsupported cookie envelope format');
  }
  const iv = Buffer.from(String(envelope.iv || ''), 'base64');
  const packed = Buffer.from(String(envelope.data || ''), 'base64');
  if (iv.length !== 12 || packed.length < 17) {
    throw new Error('Malformed encrypted payload');
  }
  const ciphertext = packed.subarray(0, packed.length - 16);
  const tag = packed.subarray(packed.length - 16);
  const key = deriveKey(token);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
