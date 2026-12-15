// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {VERSION} from '../packages/core/version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PRIVATE_URL = 'https://github.com/shahvatsalofficial/localsutra-ai/security/advisories/new';
const CANONICAL = 'https://shahvatsalofficial.github.io/localsutra-ai/.well-known/security.txt';

test('SECURITY.md contains the private URL and the 3 day and 14 day targets', () => {
  const text = read('SECURITY.md');
  assert.ok(text.includes(PRIVATE_URL));
  assert.match(text, /acknowledge within 3 days/);
  assert.match(text, /fix plan within 14 days/);
  assert.match(text, /targets for a volunteer project, not a paid SLA/);
  assert.match(text, /latest 0\.x/);
  assert.match(text, /No PGP key is published/);
  assert.match(text, /Empty until a real report exists/);
});

test('docs/security.txt carries the RFC 9116 fields for the future Pages URL', () => {
  const text = read('docs/security.txt').replace(/\r\n/g, '\n');
  assert.match(text, new RegExp(`^Contact: ${PRIVATE_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.match(text, /^Expires: 2027-12-15T00:00:00\.000Z$/m);
  assert.match(text, /^Preferred-Languages: en$/m);
  assert.match(text, new RegExp(`^Canonical: ${CANONICAL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.equal(/^Encryption:/m.test(text), false);
});

test('VEX dry-run has an empty statement list and no CVE-2026 string', () => {
  const raw = read('advisories/localsutra.vex.json');
  assert.equal(raw.includes('CVE-2026'), false);
  const doc = JSON.parse(raw);
  assert.equal(doc['@context'], 'https://openvex.dev/ns/v0.2.0');
  assert.equal(Array.isArray(doc.statements), true);
  assert.equal(doc.statements.length, 0);
  assert.match(String(doc.note), /No advisory has been issued/);
  assert.match(String(doc.tooling), /not a published GitHub Security Advisory/);
});

test('security-info prints the core version and the advisories statement count', () => {
  const result = spawnSync(process.execPath, ['packages/cli/index.mjs', 'security-info'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout.replace(/\r\n/g, '\n');
  assert.equal(out, `LocalSutra AI ${VERSION}\nadvisories file has 0 statements\n`);
});
