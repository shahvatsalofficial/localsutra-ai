// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp, readFile, rm, writeFile, stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {seal, verifySeal, canonical, redact, loadJSON, parseBounded, safeUrl} from '../packages/core/util.mjs';
import {profileHost, fitModel, acceptHardwareProfile, parseMemAvailable, parseVmStat} from '../packages/core/hardware.mjs';
import {installSkills, uninstallSkills} from '../packages/core/install.mjs';
import {startServer} from '../packages/server/index.mjs';
import {save, parse, main} from '../packages/cli/index.mjs';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'audit-probe-token-1234567890';
const sys = {platform: () => 'linux', arch: () => 'x64', totalmem: () => 16e9, freemem: () => 8e9, cpus: () => [{model: 'Fixture CPU'}], release: () => '6.0.0'};
const hw = () => profileHost({system: sys, commands: () => false, disk: () => ({freeBytes: 1})});

test('multi-byte seal returns false and never throws', () => {
  assert.equal(verifySeal({schema: 'x', evidence: {algorithm: 'sha256', sha256: 'é'.repeat(64)}}), false);
  assert.equal(verifySeal({schema: 'x', evidence: {algorithm: 'sha256', sha256: 'g'.repeat(64)}}), false);
});

test('NaN and Infinity cannot share a seal with null', () => {
  assert.throws(() => seal({v: NaN}), /Non-finite/);
  assert.throws(() => seal({v: Infinity}), /Non-finite/);
  assert.throws(() => canonical(1n), /BigInt/);
  const sealed = seal({v: null});
  sealed.v = NaN;
  assert.equal(verifySeal(sealed), false);
});

test('edited hardware profile is refused unless trust is explicit', () => {
  const sealed = hw();
  const edited = structuredClone(sealed);
  edited.profile.ramBytes = 32e9;
  assert.throws(() => acceptHardwareProfile(edited), /refused/);
  const trusted = acceptHardwareProfile(edited, {trustUnsealed: true, fileName: 'hw.json'});
  assert.equal(trusted.trust, 'unverified');
  assert.equal(trusted.profileSource.includes('unverified'), true);
});

test('secret labels cover the reviewed samples and leave ordinary prose', () => {
  const samples = [
    ['hf_' + 'a'.repeat(24), 'huggingface'],
    ['AIza' + 'b'.repeat(35), 'google'],
    ['xoxb-1234567890-abcdefghij', 'slack'],
    ['sk_live_' + 'c'.repeat(20), 'stripe'],
    ['glpat-' + 'd'.repeat(20), 'gitlab'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature12', 'jwt'],
    ['postgres://user:pass@localhost/db', 'database-url'],
    ['AccountKey=' + 'e'.repeat(24), 'azure'],
    ['aws_secret_access_key = wJalrXUtnFEMI/K7MDENG', 'aws-secret'],
    ['sk-' + 'f'.repeat(20), 'openai']
  ];
  for (const [sample, label] of samples) {
    const out = redact(`note ${sample} end`);
    assert.equal(out.includes(sample), false, sample);
    assert.match(out, new RegExp(`\\[REDACTED:${label}\\]`));
  }
  assert.equal(redact('token expires in 7 days'), 'token expires in 7 days');
});

test('placeholder and low-entropy tokens are refused', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-token-'));
  try {
    const file = path.join(dir, 'r.json');
    await writeFile(file, JSON.stringify(hw()));
    await assert.rejects(() => startServer({reportFile: file, token: 'replace-with-your-own-strong-random-24-plus-character-secret'}), /Placeholder/);
    await assert.rejects(() => startServer({reportFile: file, token: 'x'.repeat(32)}), /entropy/);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('foreign Host header is 421 and the token length does not change the status', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-host-'));
  let server;
  try {
    const file = path.join(dir, 'r.json');
    await writeFile(file, JSON.stringify(hw()));
    const started = await startServer({reportFile: file, token: TOKEN});
    server = started.server;
    const ask = host => new Promise((resolve, reject) => {
      const req = http.request({hostname: '127.0.0.1', port: started.address.port, path: '/report', headers: {host, authorization: 'Bearer nope'}}, res => { resolve(res.statusCode); res.resume(); });
      req.on('error', reject);
      req.end();
    });
    assert.equal(await ask('evil.example'), 421);
    assert.equal(await ask(`127.0.0.1:${started.address.port}`), 401);
  } finally {
    if (server) await new Promise(ok => server.close(ok));
    await rm(dir, {recursive: true, force: true});
  }
});

test('a failed report write leaves no new file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-save-'));
  try {
    const stem = path.join(dir, 'out');
    await assert.rejects(() => save(stem, hw(), {failAfter: 1}), /injected/);
    for (const ext of ['json', 'md', 'html']) await assert.rejects(() => stat(`${stem}.${ext}`), {code: 'ENOENT'});
    const written = await save(stem, hw());
    assert.equal(written, stem);
    await assert.rejects(() => save(stem, hw()), /already exists/);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('unknown ports need --allow-port and privileged ports are marked', () => {
  assert.throws(() => safeUrl('http://127.0.0.1:22/'), /allow-port/);
  assert.equal(safeUrl('http://127.0.0.1:22/', {allowPort: true}).privilegedPort, true);
  assert.equal(safeUrl('http://127.0.0.1:11434/').privilegedPort, false);
});

test('deep, huge and prototype JSON is refused', async () => {
  assert.throws(() => parseBounded('{"__proto__":{"admin":true}}'), /not allowed/);
  let deep = '0';
  for (let i = 0; i < 40; i++) deep = `{"a":${deep}}`;
  assert.throws(() => parseBounded(deep), /too deep/);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-json-'));
  try {
    const file = path.join(dir, 'big.json');
    await writeFile(file, '{"a":"' + 'x'.repeat(3000) + '"}');
    await assert.rejects(() => loadJSON(file, 100), /bounded/);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('memory parsers accept recorded Linux and macOS fixtures', () => {
  assert.equal(parseMemAvailable('MemTotal: 100 kB\nMemAvailable: 2048 kB\n'), 2048 * 1024);
  assert.equal(parseVmStat('Pages free: 10.\nPages inactive: 5.\nPages speculative: 1.\n', 4096), 16 * 4096);
  assert.equal(parseMemAvailable('nope'), null);
});

test('skill update replaces untouched files and uninstall removes only those', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-skill-'));
  try {
    const first = await installSkills(dir, 'cursor');
    assert.equal(first.written, 25);
    const skill = path.join(dir, '.cursor', 'skills', 'localsutra-prime', 'SKILL.md');
    const original = await readFile(skill, 'utf8');
    await writeFile(skill, original + '\n# local edit\n');
    const updated = await installSkills(dir, 'cursor', {update: true});
    assert.equal(updated.edited, 1);
    assert.match(await readFile(skill, 'utf8'), /local edit/);
    const removed = await uninstallSkills(dir, 'cursor');
    assert.equal(removed.kept, 1);
    assert.equal(removed.removed, 24);
    assert.match(await readFile(skill, 'utf8'), /local edit/);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('unknown options hint, equals form works, and --json errors are objects', () => {
  assert.throws(() => parse(['--runz', '3'], 'benchmark'), /Did you mean --runs/);
  assert.deepEqual(parse(['--runs=3', '--iterations=1000'], 'benchmark'), {runs: '3', iterations: '1000'});
  assert.equal(parse(['--prompt=--help me'], 'infer').prompt, '--help me');
  const ran = spawnSync(process.execPath, ['packages/cli/index.mjs', 'benchmark', '--runz', '3', '--json'], {cwd: ROOT, encoding: 'utf8'});
  assert.equal(ran.status, 2);
  assert.equal(JSON.parse(ran.stderr).exitCode, 2);
});

test('fit without KV is unknown and a sealed profile records its source', () => {
  const host = hw();
  const missing = fitModel({id: 'm', parametersB: 3, bitsPerWeight: 4}, host);
  assert.equal(missing.estimate.fitCategory, 'unknown');
  const known = fitModel({id: 'm', parametersB: 3, bitsPerWeight: 4, kvBytesPerToken: 512}, host, {profileSource: 'this host', profileSha256: host.evidence.sha256});
  assert.equal(known.estimate.fitCategory, 'fits_comfortably');
  assert.equal(known.inputs.profileSource, 'this host');
});

test('help no longer claims 40+ checks', () => {
  const ran = spawnSync(process.execPath, ['packages/cli/index.mjs', 'help'], {cwd: ROOT, encoding: 'utf8'});
  assert.equal(ran.status, 0);
  assert.equal(/40\+/.test(ran.stdout), false);
});

test('ten thousand hostile evidence blocks never throw', () => {
  const good = seal({schema: 'localsutra.fuzz.v1', n: 1});
  assert.equal(verifySeal(good), true);
  let seed = 0xC0FFEE;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  for (let i = 0; i < 10000; i++) {
    const hex = good.evidence.sha256.split('');
    hex[rnd() % 64] = 'gfedcba9876543210'[rnd() % 17];
    const block = {
      schema: i % 5 === 0 ? null : 'localsutra.fuzz.v1',
      n: i,
      evidence: {
        algorithm: i % 7 === 0 ? 'md5' : 'sha256',
        canonicalVersion: i % 11 === 0 ? 9 : 1,
        sha256: i % 4 === 0 ? 'é'.repeat(10 + (i % 70)) : hex.join('')
      }
    };
    if (i % 13 === 0) block.extra = Number.NaN;
    assert.equal(verifySeal(block), false);
  }
  assert.equal(verifySeal(null), false);
  assert.equal(verifySeal([]), false);
});

test('main is exported for library callers', async () => {
  let text = '';
  const original = console.log;
  console.log = line => { text += line; };
  try { await main(['--version']); }
  finally { console.log = original; }
  assert.match(text, /LocalSutra AI/);
});
