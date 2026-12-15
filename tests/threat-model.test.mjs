// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {seal, verifySeal} from '../packages/core/util.mjs';
import {
  decryptReport,
  encryptReport,
  REPORT_FILE_MODE,
  WINDOWS_ACL_NOTE,
  writeReportFile
} from '../packages/trust/report-files.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = [
  'hostile model files',
  'hostile repositories',
  'poisoned bundle',
  'report sharing leaks',
  'local malware reading reports',
  'MCP misuse',
  'stolen signing key',
  'replay of an old signed report'
];

function rows(markdown) {
  return markdown.split(/\r?\n/).filter(line => /^\|\s*T\d+\s*\|/.test(line));
}

test('threat table keeps T1-T15 and names the v2 assets', () => {
  const markdown = fs.readFileSync(path.join(ROOT, 'docs', 'THREAT_MODEL.md'), 'utf8');
  const table = rows(markdown);
  for (let n = 1; n <= 15; n += 1) {
    assert.ok(table.some(line => new RegExp(`^\\|\\s*T${n}\\s*\\|`).test(line)), `missing T${n}`);
  }
  for (const asset of ASSETS) {
    assert.ok(table.some(line => line.includes(asset)), asset);
  }
  const stolen = table.find(line => line.includes('stolen signing key'));
  const replay = table.find(line => line.includes('replay of an old signed report'));
  assert.match(stolen, /planned/);
  assert.match(replay, /planned/);
  const cited = new Set();
  for (const line of table) {
    for (const match of line.matchAll(/tests\/[a-z0-9._-]+\.mjs/g)) cited.add(match[0]);
  }
  assert.ok(cited.has('tests/threat-model.test.mjs'));
  for (const rel of cited) assert.equal(fs.existsSync(path.join(ROOT, rel)), true, rel);
});

test('threat chapter states retention, Windows mode, and that no external review exists', () => {
  const chapter = fs.readFileSync(path.join(ROOT, 'documents', 'md', '21-threat-model.md'), 'utf8');
  assert.match(chapter, /^# Threat model/m);
  for (const asset of ASSETS) assert.ok(chapter.includes(asset), asset);
  assert.match(chapter, /No external review has been commissioned and none is published/);
  assert.match(chapter, /The owner deletes report files/);
  assert.match(chapter, /does not phone home/);
  assert.match(chapter, /POSIX 0600 is not the Windows ACL/);
  assert.equal(chapter.includes('reviewed by'), false);
});

test('report file mode is 0600 on POSIX and is not treated as a Windows ACL', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-report-'));
  try {
    const file = path.join(dir, 'report.json');
    const written = await writeReportFile(file, '{"schema":"localsutra.note.v1"}\n');
    const mode = (await stat(file)).mode & 0o777;
    assert.equal(written.mode, REPORT_FILE_MODE);
    assert.equal(fs.readFileSync(file, 'utf8').includes('localsutra.note.v1'), true);
    if (process.platform === 'win32') {
      assert.equal(written.note, WINDOWS_ACL_NOTE);
      assert.match(WINDOWS_ACL_NOTE, /POSIX 0600 is not the Windows ACL/);
      assert.equal(typeof mode, 'number');
    } else {
      assert.equal(mode, 0o600);
      assert.equal(written.note.includes('Windows ACL'), false);
    }
    await assert.rejects(() => writeReportFile(file, '{}'), /already exists/);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('encryptReport round-trips AES-256-GCM and rejects a password string', () => {
  const key = randomBytes(32);
  const blob = encryptReport('{"schema":"localsutra.note.v1"}', key);
  assert.equal(blob[0], 1);
  assert.equal(decryptReport(blob, key).toString('utf8'), '{"schema":"localsutra.note.v1"}');
  assert.equal(decryptReport(blob, Uint8Array.from(key)).toString('utf8'), '{"schema":"localsutra.note.v1"}');
  const flipped = Buffer.from(blob);
  flipped[flipped.length - 1] ^= 0xff;
  assert.throws(() => decryptReport(flipped, key), /authentication/);
  assert.throws(() => decryptReport(blob, randomBytes(32)), /authentication/);
  assert.throws(() => encryptReport('x', 'password'), /password/);
  assert.throws(() => encryptReport('x', randomBytes(16)), /32 bytes/);
});

test('an old unmodified sealed report still verifies; freshness rejection is planned', () => {
  const old = seal({schema: 'localsutra.note.v1', generatedAt: '2020-01-01T00:00:00.000Z', note: 'unmodified'});
  assert.equal(verifySeal(old), true);
  const edited = structuredClone(old);
  edited.note = 'changed';
  assert.equal(verifySeal(edited), false);
  const replay = rows(fs.readFileSync(path.join(ROOT, 'docs', 'THREAT_MODEL.md'), 'utf8'))
    .find(line => line.includes('replay of an old signed report'));
  assert.match(replay, /planned/);
});
