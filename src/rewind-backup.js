'use strict';

const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('node:crypto');

const FORMAT = 'nexa.rewind.aes256gcm';
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function keyring() {
  const configured = (process.env.NEXA_REWIND_BACKUP_KEYS || '').trim();
  if (!configured) return new Map();
  return new Map(configured.split(',').map(value => {
    const encoded = value.trim();
    const key = Buffer.from(encoded, 'base64url');
    if (key.length !== 32 || key.toString('base64url') !== encoded) {
      fail(503, 'A Rewind mentési kulcs beállítása hibás.');
    }
    const id = createHash('sha256').update(key).digest('hex').slice(0, 24);
    return [id, key];
  }));
}

function enabled() {
  return keyring().size > 0;
}

function aad(guildId, keyId) {
  return Buffer.from(JSON.stringify([FORMAT, 1, guildId, keyId]));
}

function seal(guildId, state) {
  const active = keyring().entries().next().value;
  if (!active) fail(503, 'A titkosított Rewind mentéshez mentési kulcs szükséges.');
  const [keyId, key] = active;
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad(guildId, keyId));
  const data = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  return {
    format: FORMAT, version: 1, keyId, nonce: nonce.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'), data: data.toString('base64url')
  };
}

function isSealed(data) {
  return data?.format === FORMAT;
}

function decode(value, length) {
  if (typeof value !== 'string' || !value) throw new Error('Invalid encoding');
  const bytes = Buffer.from(value, 'base64url');
  if ((length && bytes.length !== length) || bytes.toString('base64url') !== value) {
    throw new Error('Invalid encoding');
  }
  return bytes;
}

function open(guildId, envelope) {
  if (!isSealed(envelope) || envelope.version !== 1) fail(400, 'A Rewind mentés formátuma nem támogatott.');
  const key = keyring().get(envelope.keyId);
  if (!key) fail(503, 'A mentéshez tartozó Rewind kulcs nem érhető el.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, decode(envelope.nonce, 12));
    decipher.setAAD(aad(guildId, envelope.keyId));
    decipher.setAuthTag(decode(envelope.tag, 16));
    const data = Buffer.concat([decipher.update(decode(envelope.data)), decipher.final()]);
    return JSON.parse(data.toString('utf8'));
  } catch {
    fail(400, 'A mentés nem hiteles ezen a Discord-szerveren.');
  }
}

module.exports = { enabled, seal, open, isSealed, MAX_FILE_BYTES };
