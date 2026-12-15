// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateMinisignKey, publicKeyFile, signFile, verifyFile} from '../packages/trust/minisign.mjs';

test('minisign round trip rejects a changed byte', () => {
  const key = generateMinisignKey();
  const pub = publicKeyFile(key);
  const message = Buffer.from('localsutra sums\n');
  const signed = signFile(message, key, {trustedComment: 'timestamp:1765756800\tfile:SHA256SUMS', fileName: 'SHA256SUMS'});
  assert.equal(verifyFile(message, signed.text, pub).trustedComment.includes('SHA256SUMS'), true);
  const flipped = Buffer.from(message);
  flipped[0] = flipped[0] ^ 1;
  assert.throws(() => verifyFile(flipped, signed.text, pub), /does not match the file/);
});
