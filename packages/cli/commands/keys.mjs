// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {readBounded} from '../../core/util.mjs';
import {initSigningKey, KEYS_SCHEMA, readTrustFile, revokeKey, signReport, trustKey, verifySigned, writeTrustFile} from '../../trust/sign.mjs';

const PEM_MAX = 16_384;

async function readPem(file, h, label) {
  let text;
  try { text = await readBounded(file, PEM_MAX, `${label} must be a bounded regular file`); }
  catch (e) { throw new h.UnsafeError(`${label} could not be read: ${e.message}`); }
  if (text.length < 1 || text.length > PEM_MAX) throw new h.UnsafeError(`${label} must be 1..${PEM_MAX} characters`);
  return text;
}

function usage(h, error) {
  if (error instanceof h.UsageError || error instanceof h.UnsafeError) throw error;
  if (/seal|signature|Private key|Public key|Trust file|Key file|bounded|could not be read/i.test(error.message || '')) throw new h.UnsafeError(error.message);
  throw new h.UsageError(error.message);
}

export default {
  name: 'keys',
  bool: [],
  value: ['action', 'file', 'pass', 'trust', 'id', 'label', 'pub', 'report', 'key'],
  help: [
    '  keys --action init --file PATH [--pass PASSPHRASE]',
    '          write a new Ed25519 PKCS8 PEM (mode 0600 on POSIX). --pass encrypts it; there is no prompt.',
    '  keys --action trust --trust FILE --id HEX16 [--label TEXT] [--pub PEM]',
    '          record a key id in the local trust-on-first-use list',
    '  keys --action revoke --trust FILE --id HEX16',
    '          record a revoked key id. A revoked id stays refused if trust is asked again.',
    '  keys --action sign --report FILE --key PEM [--pass PASSPHRASE]',
    '          add an Ed25519 signature beside the existing SHA-256 seal',
    '  keys --action verify --report FILE [--trust FILE] [--pub PEM]',
    '          check that signature. localsutra verify still checks only the seal.'
  ].join('\n'),
  async run(o, h) {
    const action = h.required(o, 'action');
    try {
      if (action === 'init') {
        const made = await initSigningKey(h.required(o, 'file'), {passphrase: o.pass});
        return {
          schema: KEYS_SCHEMA,
          action,
          keyId: made.keyId,
          privateKeyFile: made.path,
          publicKey: made.publicKey,
          encrypted: Boolean(o.pass),
          recordedAt: new Date().toISOString()
        };
      }
      if (action === 'trust') {
        const file = h.required(o, 'trust');
        const current = await readTrustFile(file, {allowMissing: true});
        let publicKey;
        if (o.pub) publicKey = await readPem(o.pub, h, 'Public key');
        const next = trustKey(current, {id: h.required(o, 'id'), label: o.label, publicKey});
        await writeTrustFile(file, next);
        const id = String(o.id).toLowerCase();
        const entry = next.trusted.find(row => row.id === id);
        return {schema: KEYS_SCHEMA, action, trustFile: file, keyId: entry.id, label: entry.label, recordedAt: new Date().toISOString()};
      }
      if (action === 'revoke') {
        const file = h.required(o, 'trust');
        const current = await readTrustFile(file, {allowMissing: true});
        const next = revokeKey(current, {id: h.required(o, 'id')});
        await writeTrustFile(file, next);
        return {schema: KEYS_SCHEMA, action, trustFile: file, keyId: String(o.id).toLowerCase(), revoked: true, recordedAt: new Date().toISOString()};
      }
      if (action === 'sign') {
        const report = await h.loadJSON(h.required(o, 'report'));
        const pem = await readPem(h.required(o, 'key'), h, 'Private key');
        return signReport(report, pem, {passphrase: o.pass});
      }
      if (action === 'verify') {
        const report = await h.loadJSON(h.required(o, 'report'));
        const trust = o.trust ? await readTrustFile(o.trust) : undefined;
        const publicKey = o.pub ? await readPem(o.pub, h, 'Public key') : undefined;
        const result = await verifySigned(report, {trust, publicKey});
        if (!result.ok) process.exitCode = 4;
        return {schema: 'localsutra.key-verify.v1', ...result};
      }
      throw new h.UsageError('--action must be init, trust, revoke, sign or verify');
    } catch (error) {
      usage(h, error);
    }
  }
};
