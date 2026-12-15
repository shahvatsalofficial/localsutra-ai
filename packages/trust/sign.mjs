// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Ed25519 signatures sit beside the SHA-256 seal. The seal still detects change.
// The signature records which key produced that sealed report.
import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify} from 'node:crypto';
import {chmod, mkdir, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {canonical, parseBounded, readBounded, verifySeal} from '../core/util.mjs';

export const SIGNATURE_ALGORITHM = 'ed25519';
export const TRUST_SCHEMA = 'localsutra.key-trust.v1';
export const KEYS_SCHEMA = 'localsutra.keys.v1';

const KEY_ID = /^[0-9a-f]{16}$/;
const NONCE = /^[0-9a-f]{32}$/;
const SIGNED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_PEM = 16_384;
const MAX_TRUST = 262_144;
const MAX_TRUSTED = 500;
const MAX_LABEL = 80;
const MAX_SIGNED = 5_000_000;
const BAD_CHARS = /[\u0000-\u001f\u007f]/;

const SIGNATURE_MISMATCH = 'Ed25519 signature does not match the sealed report. The content changed after signing, or the signature bytes are not valid.';

function fail(message) { throw new Error(message); }

function pathString(file, name) {
  if (typeof file !== 'string' || file.length < 1 || file.length > 4096 || file.includes('\0')) fail(`${name} must be a path of 1..4096 characters`);
  return resolve(file);
}

function passphraseOf(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 1024) fail('Passphrase must be a string of 1..1024 characters');
  return value;
}

export function rawPublicKey(publicKey) {
  const key = toPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519') fail('Public key must be Ed25519');
  const der = key.export({type: 'spki', format: 'der'});
  const prefix = der.subarray(0, ED25519_SPKI_PREFIX.length);
  if (der.length !== ED25519_SPKI_PREFIX.length + 32 || !prefix.equals(ED25519_SPKI_PREFIX)) fail('Public key must be an Ed25519 SPKI key');
  return Buffer.from(der.subarray(ED25519_SPKI_PREFIX.length));
}

// Key id is SHA-256 of the 32-byte raw public key, first 16 hex characters. Not a hash of the PEM text.
export function keyIdFromPublicKey(publicKey) {
  return createHash('sha256').update(rawPublicKey(publicKey)).digest('hex').slice(0, 16);
}

export function normalizeKeyId(id) {
  if (typeof id !== 'string' || !KEY_ID.test(id.toLowerCase())) fail('Key id must be 16 hex characters');
  return id.toLowerCase();
}

function toPublicKey(value) {
  if (value && typeof value === 'object' && value.type === 'public') return value;
  if (value && typeof value === 'object' && value.type === 'private') return createPublicKey(value);
  if (typeof value === 'string' || Buffer.isBuffer(value)) {
    try { return createPublicKey(value); }
    catch { fail('Public key could not be read'); }
  }
  fail('Public key must be an SPKI PEM or a KeyObject');
}

function toPrivateKey(privateKey, passphrase) {
  const pass = passphraseOf(passphrase);
  if (privateKey && typeof privateKey === 'object' && !Buffer.isBuffer(privateKey) && privateKey.type === 'private') {
    if (pass) fail('Passphrase is only used when the private key is an encrypted PEM');
    if (privateKey.asymmetricKeyType !== 'ed25519') fail('Private key must be Ed25519');
    return privateKey;
  }
  let pem = privateKey;
  let embedded;
  if (privateKey && typeof privateKey === 'object' && !Buffer.isBuffer(privateKey)) {
    pem = privateKey.pem ?? privateKey.key;
    embedded = passphraseOf(privateKey.passphrase);
  }
  const chosen = pass ?? embedded;
  if (typeof pem !== 'string' && !Buffer.isBuffer(pem)) fail('Private key must be a PKCS8 PEM or a private KeyObject');
  if (typeof pem === 'string' && (pem.length < 1 || pem.length > MAX_PEM)) fail('Private key PEM must be 1..16384 characters');
  try {
    const key = chosen ? createPrivateKey({key: pem, passphrase: chosen}) : createPrivateKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') fail('Private key must be Ed25519');
    return key;
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Private key')) throw e;
    fail('Private key could not be read. If it is encrypted, pass the passphrase.');
  }
}

function isoInstant(now) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) fail('signedAt time is not valid');
  return date.toISOString();
}

function emptyTrust() {
  return {schema: TRUST_SCHEMA, trusted: [], revoked: []};
}

function labelOf(label, {allowEmpty = false} = {}) {
  if (label === undefined || label === null || label === '') {
    if (allowEmpty) return '';
    return '';
  }
  if (typeof label !== 'string' || label.length > MAX_LABEL || BAD_CHARS.test(label)) fail('Label must be 1..80 characters without control characters');
  return label;
}

function publicPemOf(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const key = toPublicKey(value);
  const pem = key.export({type: 'spki', format: 'pem'});
  if (typeof pem !== 'string' || pem.length > MAX_PEM) fail('Public key PEM is too large');
  return pem;
}

export function normalizeTrust(trust) {
  if (!trust || typeof trust !== 'object' || Array.isArray(trust)) fail('Trust list must be an object');
  if (trust.schema !== undefined && trust.schema !== TRUST_SCHEMA) fail(`Trust list schema must be ${TRUST_SCHEMA}`);
  if (!Array.isArray(trust.trusted) || trust.trusted.length > MAX_TRUSTED) fail('Trust list trusted keys must be an array of at most 500');
  if (!Array.isArray(trust.revoked) || trust.revoked.length > MAX_TRUSTED) fail('Trust list revoked keys must be an array of at most 500');
  const trusted = [];
  const seen = new Set();
  for (const entry of trust.trusted) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail('Trusted key entry must be an object');
    const id = normalizeKeyId(entry.id);
    if (seen.has(id)) fail(`Duplicate trusted key id ${id}`);
    seen.add(id);
    const row = {id, label: labelOf(entry.label, {allowEmpty: true})};
    if (entry.publicKey) {
      const pem = publicPemOf(entry.publicKey);
      if (keyIdFromPublicKey(pem) !== id) fail(`Trusted public key does not match key id ${id}`);
      row.publicKey = pem;
    }
    trusted.push(row);
  }
  const revoked = [];
  const revokedSeen = new Set();
  for (const id of trust.revoked) {
    const norm = normalizeKeyId(id);
    if (revokedSeen.has(norm)) continue;
    revokedSeen.add(norm);
    revoked.push(norm);
  }
  return {schema: TRUST_SCHEMA, trusted, revoked};
}

export async function readTrustFile(file, {allowMissing = false} = {}) {
  const dest = pathString(file, 'Trust file');
  let text;
  try { text = await readBounded(dest, MAX_TRUST, 'Trust file must be a bounded regular file'); }
  catch (e) {
    if (e.code === 'ENOENT' && allowMissing) return emptyTrust();
    if (e.code === 'ENOENT') fail('Trust file does not exist');
    throw e;
  }
  if (text.length > MAX_TRUST) fail('Trust file is too large');
  let parsed;
  try { parsed = parseBounded(text, {maxDepth: 8, maxArray: MAX_TRUSTED, maxString: MAX_PEM, maxValues: 5000}); }
  catch (e) { fail(`Trust file refused: ${e.message}`); }
  return normalizeTrust(parsed);
}

async function replaceFile(dest, text) {
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(dirname(dest), {recursive: true});
  await writeFile(tmp, text, {flag: 'wx', mode: 0o600});
  try { await chmod(tmp, 0o600); }
  catch (e) { if (process.platform !== 'win32') { await rm(tmp, {force: true}); throw e; } }
  const bak = `${dest}.${process.pid}.bak`;
  let moved = false;
  try { await rename(dest, bak); moved = true; }
  catch (e) {
    if (e.code !== 'ENOENT') { await rm(tmp, {force: true}); throw e; }
  }
  try { await rename(tmp, dest); }
  catch (e) {
    if (moved) await rename(bak, dest).catch(() => {});
    await rm(tmp, {force: true});
    throw e;
  }
  if (moved) await rm(bak, {force: true});
}

export async function writeTrustFile(file, trust) {
  const dest = pathString(file, 'Trust file');
  const body = normalizeTrust(trust);
  const text = `${JSON.stringify(body, null, 2)}\n`;
  await replaceFile(dest, text);
  return body;
}

export function trustKey(trust, {id, label, publicKey} = {}) {
  const current = normalizeTrust(trust ?? emptyTrust());
  const keyId = normalizeKeyId(id);
  if (current.revoked.includes(keyId)) fail(`Key id ${keyId} is revoked. Refusing to mark it trusted.`);
  const pem = publicPemOf(publicKey);
  if (pem && keyIdFromPublicKey(pem) !== keyId) fail(`Public key does not match key id ${keyId}`);
  const nextLabel = label === undefined ? undefined : labelOf(label, {allowEmpty: true});
  const existing = current.trusted.find(entry => entry.id === keyId);
  const trusted = existing
    ? current.trusted.map(entry => entry.id === keyId ? {id: keyId, label: nextLabel === undefined ? entry.label : nextLabel, ...(pem ? {publicKey: pem} : entry.publicKey ? {publicKey: entry.publicKey} : {})} : entry)
    : [...current.trusted, {id: keyId, label: nextLabel ?? '', ...(pem ? {publicKey: pem} : {})}];
  return {schema: TRUST_SCHEMA, trusted, revoked: current.revoked};
}

export function revokeKey(trust, {id} = {}) {
  const current = normalizeTrust(trust ?? emptyTrust());
  const keyId = normalizeKeyId(id);
  const revoked = current.revoked.includes(keyId) ? current.revoked : [...current.revoked, keyId];
  return {schema: TRUST_SCHEMA, trusted: current.trusted, revoked};
}

export async function initSigningKey(file, {passphrase} = {}) {
  const dest = pathString(file, 'Key file');
  const pass = passphraseOf(passphrase);
  const privateKeyEncoding = {type: 'pkcs8', format: 'pem'};
  if (pass) {
    privateKeyEncoding.cipher = 'aes-256-cbc';
    privateKeyEncoding.passphrase = pass;
  }
  const pair = generateKeyPairSync('ed25519', {
    publicKeyEncoding: {type: 'spki', format: 'pem'},
    privateKeyEncoding
  });
  await mkdir(dirname(dest), {recursive: true});
  try { await writeFile(dest, pair.privateKey, {flag: 'wx', mode: 0o600}); }
  catch (e) {
    if (e.code === 'EEXIST') fail('Refusing to overwrite an existing key file');
    throw e;
  }
  try { await chmod(dest, 0o600); }
  catch (e) { if (process.platform !== 'win32') throw e; }
  return {path: dest, keyId: keyIdFromPublicKey(pair.publicKey), publicKey: pair.publicKey};
}

function signedView(report, evidence) {
  return {...report, evidence};
}

export function signReport(report, privateKey, options = {}) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) fail('Report must be an object');
  if (!report.evidence || typeof report.evidence !== 'object' || Array.isArray(report.evidence)) fail('Report must already carry a SHA-256 seal');
  if (!verifySeal(report)) fail('Refusing to sign a report whose SHA-256 seal does not match');
  const keyObject = toPrivateKey(privateKey, options.passphrase);
  const keyId = keyIdFromPublicKey(keyObject);
  const signedAt = options.now === undefined ? new Date().toISOString() : isoInstant(options.now);
  const nonce = options.nonce === undefined ? randomBytes(16).toString('hex') : options.nonce;
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) fail('Nonce must be 32 hex characters (16 random bytes)');
  const evidence = {...report.evidence, signatureAlgorithm: SIGNATURE_ALGORITHM, keyId, signedAt, nonce};
  delete evidence.signature;
  const view = signedView(report, evidence);
  let payload;
  try { payload = Buffer.from(canonical(view), 'utf8'); }
  catch (e) { fail(`Report cannot be signed: ${e.message}`); }
  if (payload.length > MAX_SIGNED) fail('Report is too large to sign');
  const signature = sign(null, payload, keyObject).toString('base64');
  return {...view, evidence: {...evidence, signature}};
}

function outcome(fields) {
  return {
    ok: false,
    signatureOk: false,
    keyId: null,
    signer: 'unknown',
    trust: 'unknown',
    signedAt: null,
    nonce: null,
    message: SIGNATURE_MISMATCH,
    ...fields
  };
}

function classify(keyId, trust) {
  const revoked = trust.revoked.includes(keyId);
  const entry = trust.trusted.find(row => row.id === keyId) ?? null;
  if (revoked) return {trust: 'revoked', signer: entry?.label || 'revoked', entry};
  if (entry) return {trust: 'known', signer: entry.label || 'unlabeled', entry};
  return {trust: 'unknown', signer: 'unknown', entry: null};
}

function combine(signatureOk, status, keyId, signedAt, nonce) {
  if (!signatureOk) {
    return outcome({signatureOk: false, keyId, signer: status.signer, trust: status.trust, signedAt, nonce, message: SIGNATURE_MISMATCH});
  }
  if (status.trust === 'revoked') {
    return outcome({
      signatureOk: true,
      keyId,
      signer: status.signer,
      trust: 'revoked',
      signedAt,
      nonce,
      message: `Key ${keyId} is revoked. Signer ${status.signer}. A matching signature from a revoked key is not accepted.`
    });
  }
  if (status.trust === 'unknown') {
    return outcome({
      signatureOk: true,
      keyId,
      signer: 'unknown',
      trust: 'unknown',
      signedAt,
      nonce,
      message: `Key ${keyId} is unknown. The signature matches this public key, and the key id is not in the trust list.`
    });
  }
  return outcome({
    ok: true,
    signatureOk: true,
    keyId,
    signer: status.signer,
    trust: 'known',
    signedAt,
    nonce,
    message: `Signature matches. Signer ${status.signer}, key ${keyId}, trust known. signedAt is informational.`
  });
}

// Returns a result object. An unknown key is reported with ok false. It is not thrown.
// signedAt is copied through and is not compared with the local clock.
export async function verifySigned(report, options = {}) {
  const trust = normalizeTrust(options.trust ?? (options.trustFile ? await readTrustFile(options.trustFile) : emptyTrust()));
  if (!report || typeof report !== 'object' || Array.isArray(report) || !report.evidence || typeof report.evidence !== 'object') {
    return outcome({message: 'Report has no Ed25519 signature beside the SHA-256 seal.'});
  }
  const {signature, keyId, signedAt, nonce, signatureAlgorithm} = report.evidence;
  if (signatureAlgorithm !== undefined && signatureAlgorithm !== SIGNATURE_ALGORITHM) {
    return outcome({message: 'Report signature algorithm is not Ed25519.'});
  }
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) return outcome({message: 'Report signature is missing a key id.'});
  if (typeof signedAt !== 'string' || !SIGNED_AT.test(signedAt)) return outcome({keyId, message: 'Report signature is missing a signedAt instant.'});
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) return outcome({keyId, signedAt, message: 'Report signature is missing a nonce.'});
  if (typeof signature !== 'string' || signature.length < 80 || signature.length > 120) return outcome({keyId, signedAt, nonce, message: 'Report signature is missing or not a base64 Ed25519 signature.'});
  let signatureBytes;
  try { signatureBytes = Buffer.from(signature, 'base64'); }
  catch { return outcome({keyId, signedAt, nonce, message: SIGNATURE_MISMATCH}); }
  if (signatureBytes.length !== 64) return outcome({keyId, signedAt, nonce, message: SIGNATURE_MISMATCH});

  const status = classify(keyId, trust);
  let publicKey = options.publicKey;
  if ((publicKey === undefined || publicKey === null || publicKey === '') && status.entry?.publicKey) publicKey = status.entry.publicKey;
  if (publicKey === undefined || publicKey === null || publicKey === '') {
    const unread = status.trust === 'revoked'
      ? `Key ${keyId} is revoked. Signer ${status.signer}. The signature was not checked because no public key was available.`
      : `Key ${keyId} is ${status.trust}. Signer ${status.signer}. The signature was not checked because no public key was available.`;
    return outcome({keyId, signer: status.signer, trust: status.trust, signedAt, nonce, message: unread});
  }

  let keyObject;
  try { keyObject = toPublicKey(publicKey); }
  catch (e) { return outcome({keyId, signer: status.signer, trust: status.trust, signedAt, nonce, message: `${e.message}. The signature was not checked.`}); }

  let presentedId;
  try { presentedId = keyIdFromPublicKey(keyObject); }
  catch (e) { return outcome({keyId, signer: status.signer, trust: status.trust, signedAt, nonce, message: `${e.message}. The signature was not checked.`}); }
  if (presentedId !== keyId) {
    return outcome({keyId, signer: status.signer, trust: status.trust, signedAt, nonce, message: SIGNATURE_MISMATCH});
  }

  const evidence = {...report.evidence};
  delete evidence.signature;
  let payload;
  try { payload = Buffer.from(canonical(signedView(report, evidence)), 'utf8'); }
  catch { return outcome({keyId, signer: status.signer, trust: status.trust, signedAt, nonce, message: SIGNATURE_MISMATCH}); }
  if (payload.length > MAX_SIGNED) return outcome({keyId, signer: status.signer, trust: status.trust, signedAt, nonce, message: SIGNATURE_MISMATCH});

  let signatureOk = false;
  try { signatureOk = verify(null, payload, keyObject, signatureBytes); }
  catch { signatureOk = false; }
  return combine(signatureOk, status, keyId, signedAt, nonce);
}
