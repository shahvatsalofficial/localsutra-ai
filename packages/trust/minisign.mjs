// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, randomBytes} from 'node:crypto';

const ED = Buffer.from('Ed');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function b64(buf) {
  return Buffer.from(buf).toString('base64');
}

function unb64(text) {
  return Buffer.from(String(text).trim(), 'base64');
}

export function generateMinisignKey() {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  const pubRaw = publicKey.export({format: 'der', type: 'spki'}).subarray(-32);
  const seed = privateKey.export({format: 'der', type: 'pkcs8'}).subarray(-32);
  const keyId = randomBytes(8);
  return {keyId, pubRaw, seed};
}

export function publicKeyFile({keyId, pubRaw}) {
  const id = Buffer.from(keyId).toString('hex').toUpperCase();
  const body = b64(Buffer.concat([ED, Buffer.from(keyId), Buffer.from(pubRaw)]));
  return `untrusted comment: minisign public key: ${id}\n${body}\n`;
}

export function parsePublicKeyFile(text) {
  const lines = String(text).split(/\r?\n/).filter(line => line && !line.startsWith('untrusted comment:'));
  const raw = unb64(lines[0] || '');
  if (raw.length !== 42 || raw.subarray(0, 2).toString() !== 'Ed') throw new Error('minisign public key is not Ed25519');
  return {keyId: raw.subarray(2, 10), pubRaw: raw.subarray(10)};
}

function privateKeyFromSeed(seed) {
  return createPrivateKey({key: Buffer.concat([PKCS8_PREFIX, Buffer.from(seed)]), format: 'der', type: 'pkcs8'});
}

function publicKeyFromRaw(pubRaw) {
  return createPublicKey({key: Buffer.concat([SPKI_PREFIX, Buffer.from(pubRaw)]), format: 'der', type: 'spki'});
}

export function signFile(message, {keyId, seed, pubRaw}, {trustedComment, fileName = 'file'} = {}) {
  const key = privateKeyFromSeed(seed);
  const sig = sign(null, message, key);
  if (sig.length !== 64) throw new Error('Ed25519 signature length is not 64');
  const comment = trustedComment || `timestamp:${Math.floor(Date.now() / 1000)}\tfile:${fileName}`;
  const trusted = sign(null, Buffer.concat([sig, Buffer.from(comment, 'utf8')]), key);
  const globalLine = b64(Buffer.concat([ED, Buffer.from(keyId), sig]));
  return {
    trustedComment: comment,
    text: `untrusted comment: signature from minisign secret key\n${globalLine}\ntrusted comment: ${comment}\n${b64(trusted)}\n`,
    pubRaw
  };
}

export function verifyFile(message, signatureText, publicText) {
  const {keyId, pubRaw} = parsePublicKeyFile(publicText);
  const lines = String(signatureText).split(/\r?\n/);
  const globalLine = lines.find((line, i) => i > 0 && line && !line.startsWith('untrusted comment:') && !line.startsWith('trusted comment:'));
  const trustedLine = lines.find(line => line.startsWith('trusted comment: '));
  if (!globalLine || !trustedLine) throw new Error('minisign signature is missing a line');
  const packed = unb64(globalLine);
  if (packed.length !== 74 || packed.subarray(0, 2).toString() !== 'Ed') throw new Error('minisign signature is not Ed25519');
  if (!packed.subarray(2, 10).equals(keyId)) throw new Error('minisign key id does not match the public key');
  const sig = packed.subarray(10);
  const pub = publicKeyFromRaw(pubRaw);
  if (!verify(null, message, pub, sig)) throw new Error('minisign signature does not match the file');
  const comment = trustedLine.slice('trusted comment: '.length);
  const trustedSigLine = lines[lines.indexOf(trustedLine) + 1];
  if (!trustedSigLine) throw new Error('minisign trusted comment is unsigned');
  const trustedSig = unb64(trustedSigLine);
  if (!verify(null, Buffer.concat([sig, Buffer.from(comment, 'utf8')]), pub, trustedSig)) {
    throw new Error('minisign trusted comment signature does not match');
  }
  return {keyId: keyId.toString('hex').toUpperCase(), trustedComment: comment};
}
