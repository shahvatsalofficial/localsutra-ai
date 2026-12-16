// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {verifyFile} from '../packages/trust/minisign.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FILES = [
  'packaging/homebrew/localsutra.rb',
  'packaging/winget/VatsalShah.LocalSutra.yaml',
  'packaging/scoop/localsutra.json',
  'packaging/debian/DEBIAN/control',
  'scripts/install.sh',
  'scripts/install.ps1',
  'scripts/install.cmd',
  'documents/md/31-install.md',
  '.github/workflows/install-channels.yml',
];

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const VERSION = JSON.parse(read('package.json')).version;
const versionRe = ver => new RegExp(ver.replace(/[.]/g, '\\.'));

function runInstaller(kind, args) {
  if (kind === 'sh') {
    return spawnSync('sh', [path.join(ROOT, 'scripts', 'install.sh'), ...args], {encoding: 'utf8', cwd: ROOT});
  }
  if (kind === 'ps1') {
    return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scripts', 'install.ps1'), ...args], {encoding: 'utf8', cwd: ROOT});
  }
  return spawnSync('cmd.exe', ['/d', '/c', path.join(ROOT, 'scripts', 'install.cmd'), ...args], {encoding: 'utf8', cwd: ROOT});
}

const kind = process.platform === 'win32' ? 'ps1' : 'sh';

test('packaging channel files exist and name localsutra', () => {
  for (const rel of FILES) assert.match(read(rel), /localsutra/, rel);
});

test('curl is not aimed at an unexpected host', () => {
  const download = /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod)\b/i;
  for (const rel of FILES) {
    const text = read(rel);
    if (rel.startsWith('scripts/')) {
      assert.equal(download.test(text), false, rel);
      assert.equal(/https?:\/\//i.test(text), false, rel);
    }
    for (const line of text.split('\n')) {
      if (!/\bcurl\b/i.test(line)) continue;
      const hosts = [...line.matchAll(/https?:\/\/([^/\s"'`]+)/gi)].map(m => m[1].toLowerCase());
      assert.ok(hosts.length > 0, `${rel} has curl without a URL`);
      for (const host of hosts) assert.equal(host, 'github.com', `${rel} curls ${host}`);
    }
  }
});

test('version check prints localsutra and does not copy', () => {
  const ghost = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-ver-'));
  fs.rmSync(ghost, {recursive: true, force: true});
  const r = runInstaller(kind, ['--version-check', '--prefix', ghost]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, new RegExp(`localsutra ${versionRe(VERSION).source}`));
  assert.match(r.stdout, /node v\d+\.\d+\.\d+/);
  assert.equal(fs.existsSync(ghost), false);
});

test('install copies packages and the shim runs', () => {
  const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-prefix-'));
  try {
    const r = runInstaller(kind, ['--prefix', prefix]);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, new RegExp(`localsutra ${versionRe(VERSION).source}`));
    assert.equal(fs.existsSync(path.join(prefix, 'packages', 'cli', 'index.mjs')), true);
    const shim = process.platform === 'win32'
      ? path.join(prefix, 'bin', 'localsutra.cmd')
      : path.join(prefix, 'bin', 'localsutra');
    assert.match(fs.readFileSync(shim, 'utf8'), /packages[/\\]cli[/\\]index\.mjs/);
    const ran = process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/c', shim, '--version'], {encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
      : spawnSync(shim, ['--version'], {encoding: 'utf8'});
    assert.equal(ran.status, 0, ran.stderr || ran.stdout);
    assert.match(ran.stdout, new RegExp(`LocalSutra AI ${versionRe(VERSION).source}`));
  } finally {
    fs.rmSync(prefix, {recursive: true, force: true});
  }
});

test('a prefix inside the repository is refused', () => {
  const inside = path.join(ROOT, 'packaging', 'homebrew');
  const r = runInstaller(kind, ['--prefix', inside]);
  assert.equal(r.status, 3, r.stderr || r.stdout);
  assert.equal(fs.existsSync(path.join(inside, 'packages')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'packages', 'cli', 'index.mjs')), true);
});

test('an unknown argument is refused', () => {
  const r = runInstaller(kind, ['--nope']);
  assert.equal(r.status, 2, r.stderr || r.stdout);
});

test('windows cmd installer copies a shim', {skip: process.platform !== 'win32'}, () => {
  const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-cmd-'));
  try {
    const r = runInstaller('cmd', ['--prefix', prefix, '--version-check']);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, new RegExp(`localsutra ${versionRe(VERSION).source}`));
    assert.equal(fs.existsSync(path.join(prefix, 'packages')), false);
    const installed = runInstaller('cmd', ['--prefix', prefix]);
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    const shim = path.join(prefix, 'bin', 'localsutra.cmd');
    assert.match(fs.readFileSync(shim, 'utf8'), /packages\\cli\\index\.mjs/);
    const ran = spawnSync('cmd.exe', ['/d', '/c', shim, '--version'], {encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    assert.equal(ran.status, 0, ran.stderr || ran.stdout);
    assert.match(ran.stdout, new RegExp(`LocalSutra AI ${versionRe(VERSION).source}`));
  } finally {
    fs.rmSync(prefix, {recursive: true, force: true});
  }
});

test('channel digests match the signed tag-archive sums', () => {
  const sums = read('packaging/SHA256SUMS');
  const tar = '97fadca0089f38b261ad86dcfee10f39a3c072ad409928f96f205428ddd3255c';
  const zip = 'd04470f0ff446ea0eb471497b6d98de658cc82788160b443dea781178cd52a64';
  assert.match(sums, new RegExp(`${tar}  v0\\.6\\.1\\.tar\\.gz`));
  assert.match(sums, new RegExp(`${zip}  v0\\.6\\.1\\.zip`));
  assert.match(read('packaging/homebrew/localsutra.rb'), new RegExp(tar));
  assert.match(read('packaging/debian/DEBIAN/control'), new RegExp(tar));
  assert.match(read('packaging/scoop/localsutra.json'), new RegExp(zip));
  assert.match(read('packaging/winget/VatsalShah.LocalSutra.yaml'), new RegExp(zip, 'i'));
  for (const rel of FILES) assert.equal(/0{64}/.test(read(rel)), false, rel);
  const checked = verifyFile(fs.readFileSync(path.join(ROOT, 'packaging', 'SHA256SUMS')), read('packaging/SHA256SUMS.minisig'), read('packaging/minisign.pub'));
  assert.equal(checked.keyId, '31CE738463D899B5');
});
