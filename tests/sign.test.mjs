// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, createPublicKey} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {seal, verifySeal} from '../packages/core/util.mjs';
import {initSigningKey, keyIdFromPublicKey, readTrustFile, signReport, verifySigned} from '../packages/trust/sign.mjs';
import keys from '../packages/cli/commands/keys.mjs';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-sign-'));

const helpers = {
  UsageError: class UsageError extends Error {},
  UnsafeError: class UnsafeError extends Error {},
  required(o, k) { if (!o[k]) throw new this.UsageError(`Missing --${k}`); return o[k]; },
  async loadJSON(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
};

function report() {
  return seal({schema: 'localsutra.demo.v1', note: 'sealed body'});
}

function knownTrust(id, label = 'lab', publicKey) {
  return {schema: 'localsutra.key-trust.v1', trusted: [{id, label, ...(publicKey ? {publicKey} : {})}], revoked: []};
}

test('key id is the first 16 hex chars of SHA-256 over the raw Ed25519 public key', async () => {
  const folder = dir();
  const made = await initSigningKey(path.join(folder, 'id.pem'));
  const der = createPublicKey(made.publicKey).export({type: 'spki', format: 'der'});
  const raw = der.subarray(12);
  const expected = createHash('sha256').update(raw).digest('hex').slice(0, 16);
  assert.equal(made.keyId, expected);
  assert.equal(keyIdFromPublicKey(made.publicKey), expected);
  assert.equal(made.keyId.length, 16);
  const pemHash = createHash('sha256').update(made.publicKey).digest('hex').slice(0, 16);
  assert.notEqual(made.keyId, pemHash);
});

test('init writes PKCS8 PEM and mode 0600 on POSIX', async () => {
  const folder = dir();
  const file = path.join(folder, 'signing.pem');
  const made = await initSigningKey(file);
  const pem = fs.readFileSync(file, 'utf8');
  assert.match(pem, /-----BEGIN PRIVATE KEY-----/);
  assert.match(made.publicKey, /-----BEGIN PUBLIC KEY-----/);
  if (process.platform === 'win32') return;
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('init --pass encrypts PKCS8 and the passphrase is not stored in the receipt', async () => {
  const folder = dir();
  const file = path.join(folder, 'signing.pem');
  const pass = 'local-test-passphrase';
  const receipt = await keys.run({action: 'init', file, pass}, helpers);
  const pem = fs.readFileSync(file, 'utf8');
  assert.match(pem, /-----BEGIN ENCRYPTED PRIVATE KEY-----/);
  assert.equal(JSON.stringify(receipt).includes(pass), false);
  assert.equal(receipt.encrypted, true);
  const body = report();
  const signed = signReport(body, {pem, passphrase: pass});
  assert.equal(signed.evidence.keyId, receipt.keyId);
  assert.throws(() => signReport(body, pem), /passphrase/);
});

test('signReport keeps seal fields and verifySigned accepts a known key', async () => {
  const folder = dir();
  const made = await initSigningKey(path.join(folder, 'k.pem'));
  const pem = fs.readFileSync(path.join(folder, 'k.pem'), 'utf8');
  const body = report();
  const signed = signReport(body, pem, {now: '1999-01-01T00:00:00.000Z'});
  assert.equal(signed.evidence.sha256, body.evidence.sha256);
  assert.equal(signed.evidence.algorithm, 'sha256');
  assert.equal(signed.evidence.canonicalVersion, 1);
  assert.equal(verifySeal(signed), true);
  assert.equal(signed.evidence.keyId, made.keyId);
  assert.equal(signed.evidence.signedAt, '1999-01-01T00:00:00.000Z');
  assert.match(signed.evidence.nonce, /^[0-9a-f]{32}$/);
  assert.equal(typeof signed.evidence.signature, 'string');
  assert.equal(body.evidence.signature, undefined);
  const result = await verifySigned(signed, {publicKey: made.publicKey, trust: knownTrust(made.keyId, 'lab')});
  assert.equal(result.ok, true);
  assert.equal(result.signatureOk, true);
  assert.equal(result.trust, 'known');
  assert.equal(result.signer, 'lab');
  assert.equal(result.keyId, made.keyId);
  assert.equal(result.signedAt, '1999-01-01T00:00:00.000Z');
});

test('an edit after sign fails and the message contains signature', async () => {
  const folder = dir();
  const made = await initSigningKey(path.join(folder, 'k.pem'));
  const pem = fs.readFileSync(path.join(folder, 'k.pem'), 'utf8');
  const signed = signReport(report(), pem);
  const edited = {...signed, note: 'changed after sign'};
  const result = await verifySigned(edited, {publicKey: made.publicKey, trust: knownTrust(made.keyId, 'lab')});
  assert.equal(result.ok, false);
  assert.equal(result.signatureOk, false);
  assert.match(result.message, /signature/);
  const movedNonce = {...signed, evidence: {...signed.evidence, nonce: 'ab'.repeat(16)}};
  const nonceResult = await verifySigned(movedNonce, {publicKey: made.publicKey, trust: knownTrust(made.keyId, 'lab')});
  assert.equal(nonceResult.signatureOk, false);
  assert.match(nonceResult.message, /signature/);
});

test('an unknown key is reported and is not a success', async () => {
  const folder = dir();
  const made = await initSigningKey(path.join(folder, 'k.pem'));
  const pem = fs.readFileSync(path.join(folder, 'k.pem'), 'utf8');
  const signed = signReport(report(), pem);
  let result;
  try {
    result = await verifySigned(signed, {publicKey: made.publicKey, trust: {schema: 'localsutra.key-trust.v1', trusted: [], revoked: []}});
  } catch (error) {
    assert.fail(`unknown key must be reported, not thrown: ${error.message}`);
  }
  assert.equal(result.ok, false);
  assert.equal(result.trust, 'unknown');
  assert.equal(result.signer, 'unknown');
  assert.equal(result.keyId, made.keyId);
  assert.equal(result.signatureOk, true);
});

test('a revoked key fails even when the signature matches', async () => {
  const folder = dir();
  const made = await initSigningKey(path.join(folder, 'k.pem'));
  const pem = fs.readFileSync(path.join(folder, 'k.pem'), 'utf8');
  const signed = signReport(report(), pem);
  const result = await verifySigned(signed, {
    publicKey: made.publicKey,
    trust: {schema: 'localsutra.key-trust.v1', trusted: [{id: made.keyId, label: 'lab'}], revoked: [made.keyId]}
  });
  assert.equal(result.ok, false);
  assert.equal(result.trust, 'revoked');
  assert.equal(result.signer, 'lab');
  assert.equal(result.signatureOk, true);
  assert.match(result.message, /revoked/);
});

test('keys trust adds a key id and keys revoke adds a revoked id', async () => {
  const folder = dir();
  const trustFile = path.join(folder, 'trust.json');
  const keyFile = path.join(folder, 'k.pem');
  const pubFile = path.join(folder, 'k.pub');
  const made = await keys.run({action: 'init', file: keyFile}, helpers);
  fs.writeFileSync(pubFile, made.publicKey);
  const trusted = await keys.run({action: 'trust', trust: trustFile, id: made.keyId, label: 'desk', pub: pubFile}, helpers);
  assert.equal(trusted.keyId, made.keyId);
  assert.equal(trusted.label, 'desk');
  const stored = await readTrustFile(trustFile);
  assert.deepEqual(stored.trusted.map(entry => entry.id), [made.keyId]);
  assert.equal(stored.revoked.length, 0);
  const body = report();
  const signed = await keys.run({action: 'sign', report: writeJson(folder, 'report.json', body), key: keyFile}, helpers);
  assert.equal(verifySeal(signed), true);
  const ok = await verifySigned(signed, {trustFile});
  assert.equal(ok.ok, true);
  assert.equal(ok.signer, 'desk');
  assert.equal(ok.trust, 'known');
  const prev = process.exitCode;
  try {
    const revoked = await keys.run({action: 'revoke', trust: trustFile, id: made.keyId}, helpers);
    assert.equal(revoked.revoked, true);
    const again = await readTrustFile(trustFile);
    assert.ok(again.revoked.includes(made.keyId));
    const checked = await keys.run({action: 'verify', report: writeJson(folder, 'signed.json', signed), trust: trustFile}, helpers);
    assert.equal(checked.ok, false);
    assert.equal(checked.trust, 'revoked');
    assert.equal(process.exitCode, 4);
  } finally {
    process.exitCode = prev;
  }
  await assert.rejects(() => keys.run({action: 'trust', trust: trustFile, id: made.keyId, label: 'desk'}, helpers), /revoked/);
});

function writeJson(folder, name, value) {
  const file = path.join(folder, name);
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
}
