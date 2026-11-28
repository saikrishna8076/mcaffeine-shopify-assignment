const crypto = require('crypto');

function deriveKeyBuffer(hexOrStringKey) {
  if (typeof hexOrStringKey === 'string' && /^[0-9a-fA-F]{64}$/.test(hexOrStringKey)) {
    return Buffer.from(hexOrStringKey, 'hex');
  }
  return crypto.createHash('sha256').update(String(hexOrStringKey || 'dev-key')).digest();
}

/**
 * Encrypts sensitive store credentials using AES-256-GCM.
 * Returns a structured reference string (`enc:v1:<iv>:<tag>:<ciphertext>`)
 * so raw Shopify access tokens are never persisted in PostgreSQL.
 */
function encryptToken(plaintext, keyMaterial) {
  const key = deriveKeyBuffer(keyMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptToken(tokenReference, keyMaterial) {
  if (!tokenReference || !tokenReference.startsWith('enc:v1:')) {
    throw new Error('Unsupported or invalid token_reference format');
  }
  const parts = tokenReference.split(':');
  if (parts.length !== 5) {
    throw new Error('Malformed encrypted token_reference');
  }
  const [, , ivHex, tagHex, cipherHex] = parts;
  const key = deriveKeyBuffer(keyMaterial);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function computeShopifyHmac(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
}

function timingSafeVerifyHmac(rawBody, providedHmac, secret) {
  if (!Buffer.isBuffer(rawBody) || !providedHmac || !secret) return false;
  const expected = computeShopifyHmac(rawBody, secret);
  const a = Buffer.from(String(providedHmac).trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  encryptToken,
  decryptToken,
  computeShopifyHmac,
  timingSafeVerifyHmac,
};
