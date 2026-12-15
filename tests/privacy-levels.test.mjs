// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadJSON} from '../packages/core/util.mjs';
import redactCommand from '../packages/cli/commands/redact.mjs';
import {
  PRIVACY_LEVELS,
  applyPrivacyLevel,
  saltedPromptHash,
  scanForPersonal,
  warnSyncedPath,
  reportPromptHash
} from '../packages/trust/privacy-levels.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages', 'cli', 'index.mjs');

class UsageError extends Error {
  constructor(message) { super(message); this.exitCode = 2; }
}
class UnsafeError extends Error {
  constructor(message) { super(message); this.exitCode = 3; }
}
const helpers = {
  required: (o, k) => { if (!o[k]) throw new UsageError(`Missing --${k}`); return o[k]; },
  UsageError,
  UnsafeError,
  loadJSON
};

const synthetic = {user: 'ada', host: 'workstation', home: '/home/ada'};

function sampleReport() {
  return {
    schema: 'localsutra.hardware.v1',
    profile: {
      cpuModel: 'AMD Ryzen 7 7840HS',
      gpuName: 'NVIDIA GeForce RTX 4090',
      note: 'user ada on workstation',
      modelPath: '/home/ada/models/demo-model.Q4_K_M.gguf',
      otherDisk: 'D:\\models\\demo-model.Q4_K_M.gguf',
      ipv4: '10.1.2.3',
      ipv6: '2001:db8::1',
      loopback6: 'fe80::1'
    },
    ada: 'workstation'
  };
}

test('saltedPromptHash is sha256 of salt bytes plus prompt and refuses an empty salt', () => {
  const salt = 'ab'.repeat(16);
  assert.equal(salt.length, 32);
  const expected = createHash('sha256').update(Buffer.from(salt, 'hex')).update('ping', 'utf8').digest('hex');
  assert.equal(saltedPromptHash('ping', salt), expected);
  assert.equal(saltedPromptHash('ping', salt.toUpperCase()), expected);
  assert.notEqual(saltedPromptHash('pong', salt), expected);
  assert.notEqual(saltedPromptHash('ping', 'cd'.repeat(16)), expected);
  assert.equal(saltedPromptHash('', 'aa'.repeat(16)), createHash('sha256').update(Buffer.from('aa'.repeat(16), 'hex')).digest('hex'));
  assert.throws(() => saltedPromptHash('ping', ''), /salt is required/);
  assert.throws(() => saltedPromptHash('ping', undefined), /salt is required/);
  assert.throws(() => saltedPromptHash('ping', 'aa'), /16 bytes/);
  assert.throws(() => saltedPromptHash('ping', 'zz'.repeat(16)), /16 bytes/);
  assert.throws(() => saltedPromptHash(12, salt), /prompt must be a string/);
});

test('scanForPersonal returns hits for user, host, and home', () => {
  const text = 'ada @ workstation files /home/ada and C:/home/ada';
  const hits = scanForPersonal(text, {user: 'ada', host: 'workstation', home: '/home/ada'});
  assert.ok(hits.some(hit => hit.kind === 'username' && text.slice(hit.index, hit.index + hit.length) === 'ada'));
  assert.ok(hits.some(hit => hit.kind === 'hostname' && text.slice(hit.index, hit.index + hit.length) === 'workstation'));
  assert.ok(hits.some(hit => hit.kind === 'home'));
  const flipped = scanForPersonal('C:\\Users\\ada\\notes', {user: 'ada', host: 'box', home: 'C:/Users/ada'});
  assert.ok(flipped.some(hit => hit.kind === 'home'));
  assert.deepEqual(scanForPersonal('RTX 4090', synthetic), []);
  assert.deepEqual(scanForPersonal('ada', {}), []);
});

test('warnSyncedPath flags cloud segments and a .git ancestor without reading the disk', () => {
  assert.equal(warnSyncedPath('C:\\Users\\ada\\Dropbox\\notes.txt'), true);
  assert.equal(warnSyncedPath('/Users/ada/OneDrive/file.txt'), true);
  assert.equal(warnSyncedPath('/Users/ada/OneDrive - Personal/file.txt'), true);
  assert.equal(warnSyncedPath('/Users/ada/Library/iCloud/docs.txt'), true);
  assert.equal(warnSyncedPath('/Users/ada/iCloud Drive/docs.txt'), true);
  assert.equal(warnSyncedPath('/repo/.git/config'), true);
  assert.equal(warnSyncedPath('/repo/.git'), false);
  assert.equal(warnSyncedPath('/repo/.gitignore'), false);
  assert.equal(warnSyncedPath('/repo/src/app.mjs'), false);
  assert.equal(warnSyncedPath('not-dropbox/file.txt'), false);
  assert.equal(warnSyncedPath(''), false);
  assert.equal(warnSyncedPath(12), false);
});

test('standard redacts home prefixes and usernames and keeps hardware model numbers', () => {
  const input = sampleReport();
  const out = applyPrivacyLevel(input, 'standard', synthetic);
  const json = JSON.stringify(out);
  assert.equal(out.privacyLevel, 'standard');
  assert.equal(json.includes('ada'), false);
  assert.equal(json.includes('/home/ada'), false);
  assert.match(json, /7840HS/);
  assert.match(json, /4090/);
  assert.match(json, /demo-model\.Q4_K_M\.gguf/);
  assert.match(json, /10\.1\.2\.3/);
  assert.equal(input.profile.note, 'user ada on workstation');
});

test('minimal removes host, username, absolute paths, IP addresses, and model file base names', () => {
  const out = applyPrivacyLevel(sampleReport(), 'minimal', synthetic);
  const json = JSON.stringify(out);
  assert.equal(out.privacyLevel, 'minimal');
  assert.equal(json.includes('ada'), false);
  assert.equal(json.includes('workstation'), false);
  assert.equal(json.includes('demo-model.Q4_K_M.gguf'), false);
  assert.equal(json.includes('10.1.2.3'), false);
  assert.equal(json.includes('2001:db8::1'), false);
  assert.equal(json.includes('fe80::1'), false);
  assert.equal(json.includes('/home/ada'), false);
  assert.equal(json.includes('D:\\models'), false);
  assert.match(json, /7840HS/);
  assert.match(json, /4090/);
});

test('full keeps the object and sets privacyLevel', () => {
  const input = sampleReport();
  input.secret = 'sk-' + 'abcDEF123456';
  const out = applyPrivacyLevel(input, 'full', synthetic);
  const {privacyLevel, ...rest} = out;
  assert.equal(privacyLevel, 'full');
  assert.deepEqual(rest, input);
  assert.equal(JSON.stringify(out).includes(input.secret), true);
  const minimal = applyPrivacyLevel(input, 'minimal', synthetic);
  assert.equal(JSON.stringify(minimal).includes(input.secret), false);
  assert.match(minimal.secret, /\[REDACTED:openai\]/);
});

test('applyPrivacyLevel always sets privacyLevel and rejects a bad target', () => {
  assert.deepEqual(PRIVACY_LEVELS, ['minimal', 'standard', 'full']);
  assert.equal(applyPrivacyLevel({ok: true}).privacyLevel, 'standard');
  assert.throws(() => applyPrivacyLevel({ok: true}, 'strict'), /privacy level/);
  assert.throws(() => applyPrivacyLevel(['nope'], 'full'), /object/);
  assert.throws(() => applyPrivacyLevel(null, 'full'), /object/);
});

test('minimal doctor-like JSON does not contain os.userInfo username or os.hostname', () => {
  const info = os.userInfo();
  const host = os.hostname();
  assert.equal(typeof info.username, 'string');
  assert.ok(info.username.length > 0);
  assert.equal(typeof host, 'string');
  assert.ok(host.length > 0);
  const home = info.homedir || os.homedir();
  const doctor = {
    schema: 'localsutra.hardware.v1',
    source: 'node:os',
    startedWith: {username: info.username, hostname: host, homedir: home},
    profile: {
      cpuModel: 'AMD Ryzen 7 7840HS',
      gpuName: 'NVIDIA GeForce RTX 4090',
      modelPath: path.join(home, 'models', 'demo-model.Q4_K_M.gguf')
    },
    [info.username]: host
  };
  const out = applyPrivacyLevel(doctor, 'minimal');
  const json = JSON.stringify(out);
  assert.equal(out.privacyLevel, 'minimal');
  assert.equal(json.includes(info.username), false);
  assert.equal(json.includes(host), false);
  const hits = scanForPersonal(`${info.username} ${host} ${home}`, {user: info.username, host, home});
  assert.ok(hits.some(hit => hit.kind === 'username'));
  assert.ok(hits.some(hit => hit.kind === 'hostname'));
  assert.ok(hits.some(hit => hit.kind === 'home'));
});

test('redact command prints JSON and defaults to standard', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-redact-'));
  const file = path.join(dir, 'report.json');
  const report = sampleReport();
  fs.writeFileSync(file, JSON.stringify(report));
  try {
    await assert.rejects(() => redactCommand.run({}, helpers), UsageError);
    await assert.rejects(() => redactCommand.run({report: file, level: 'strict'}, helpers), /--level must be minimal, standard, or full/);
    const logs = [];
    const orig = console.log;
    console.log = (...args) => { logs.push(args.join(' ')); };
    let returned;
    try {
      returned = await redactCommand.run({report: file, level: 'minimal'}, helpers);
    } finally {
      console.log = orig;
    }
    assert.equal(returned, undefined);
    const printed = JSON.parse(logs.join('\n'));
    assert.equal(printed.privacyLevel, 'minimal');
    assert.equal(JSON.stringify(printed).includes('demo-model.Q4_K_M.gguf'), false);
    assert.equal(JSON.stringify(printed).includes('10.1.2.3'), false);
    assert.match(JSON.stringify(printed), /4090/);

    const info = os.userInfo();
    const host = os.hostname();
    const doctorFile = path.join(dir, 'doctor.json');
    fs.writeFileSync(doctorFile, JSON.stringify({
      schema: 'localsutra.hardware.v1',
      username: info.username,
      hostname: host,
      modelPath: path.join(info.homedir || os.homedir(), 'models', 'demo-model.Q4_K_M.gguf'),
      gpuName: 'NVIDIA GeForce RTX 4090'
    }));
    const doctor = spawnSync(process.execPath, [CLI, 'redact', '--report', doctorFile, '--level', 'minimal'], {encoding: 'utf8', cwd: ROOT, windowsHide: true});
    assert.equal(doctor.status, 0, doctor.stderr);
    assert.equal(doctor.stdout.includes(info.username), false);
    assert.equal(doctor.stdout.includes(host), false);

    const omitted = spawnSync(process.execPath, [CLI, 'redact', '--report', file], {encoding: 'utf8', cwd: ROOT, windowsHide: true});
    assert.equal(omitted.status, 0, omitted.stderr);
    const standard = JSON.parse(omitted.stdout);
    assert.equal(standard.privacyLevel, 'standard');
    assert.match(JSON.stringify(standard), /4090/);
    assert.match(JSON.stringify(standard), /7840HS/);
    assert.equal(JSON.stringify(standard).includes('/home/ada'), false);

    const bad = spawnSync(process.execPath, [CLI, 'redact', '--report', file, '--level', 'nope'], {encoding: 'utf8', cwd: ROOT, windowsHide: true});
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /--level/);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('report prompt hash is salted and the salt is not the hash of the prompt alone', () => {
  const prompt = 'hi';
  const salted = reportPromptHash(prompt);
  const bare = createHash('sha256').update(prompt).digest('hex');
  assert.match(salted, /^[0-9a-f]{64}$/);
  assert.notEqual(salted, bare);
  assert.equal(reportPromptHash(prompt), salted);
});
