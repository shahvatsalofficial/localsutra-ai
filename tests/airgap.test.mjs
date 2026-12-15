// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {
  CARRY_TEXT,
  ChecksumError,
  parseFileList,
  writeSha256Lines,
} from '../packages/trust/airgap.mjs';
import airgap, {CARRY_STEPS} from '../packages/cli/commands/airgap.mjs';
import {buildSea, parseSeaArgs, SeaConfigError} from '../scripts/build-sea.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function helpers() {
  class UsageError extends Error {
    constructor(message) {
      super(message);
      this.exitCode = 2;
    }
  }
  return {
    UsageError,
    required(o, k) {
      if (!o[k]) throw new UsageError(`Missing --${k}`);
      return o[k];
    },
  };
}

test('sha256 lines match file bytes and use two spaces', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-airgap-'));
  try {
    const a = path.join(dir, 'a.txt');
    const b = path.join(dir, 'b.txt');
    await writeFile(a, 'alpha');
    await writeFile(b, '');
    const out = path.join(dir, 'SHA256SUMS.txt');
    const text = await writeSha256Lines([a, b], out);
    const written = await readFile(out, 'utf8');
    assert.equal(written, text);
    const lines = text.trim().split('\n');
    assert.equal(lines[0], '# sha256  path');
    assert.match(lines[1], /^[0-9a-f]{64}  .+$/);
    assert.equal(lines[1], `${createHash('sha256').update('alpha').digest('hex')}  ${a}`);
    assert.equal(lines[2], `${createHash('sha256').update('').digest('hex')}  ${b}`);
    assert.equal(await readFile(out, 'utf8'), text);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('checksum writer refuses a missing file, a bad list, and a directory', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-airgap-bad-'));
  try {
    await assert.rejects(writeSha256Lines([path.join(dir, 'nope.txt')], path.join(dir, 'out.txt')), ChecksumError);
    await assert.rejects(writeSha256Lines([dir], path.join(dir, 'out.txt')), /not a regular file/);
    assert.throws(() => parseFileList(''), /non-empty/);
    assert.throws(() => parseFileList('ok\nnope'), /newline/);
    const huge = 'a'.repeat(64_001);
    assert.throws(() => parseFileList(huge), /64000/);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('airgap command returns the carry flow and writes checksums', async () => {
  const h = helpers();
  const report = await airgap.run({}, h);
  assert.equal(report.schema, 'localsutra.airgap.v1');
  assert.equal(report.carry, CARRY_TEXT);
  assert.ok(report.steps.includes(CARRY_STEPS[0]));
  assert.match(report.carry, /connected machine/);
  assert.match(report.carry, /Copy the folder or the image/);
  assert.match(report.carry, /node packages\/cli\/index\.mjs doctor/);
  assert.match(report.carry, /docker run --rm --network none/);
  assert.match(report.carry, /intel --import FILE/);
  assert.match(report.carry, /does not reimplement intel/);
  assert.equal(report.checksums, undefined);

  await assert.rejects(airgap.run({files: 'a.txt'}, h), /--files and --checksum-out/);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-airgap-cmd-'));
  try {
    const file = path.join(dir, 'note.txt');
    await writeFile(file, 'carry');
    const out = path.join(dir, 'SHA256SUMS.txt');
    const withSums = await airgap.run({files: file, 'checksum-out': out}, h);
    assert.match(withSums.checksums.text, new RegExp(`${createHash('sha256').update('carry').digest('hex')}  ${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    await assert.rejects(airgap.run({files: path.join(dir, 'missing'), 'checksum-out': out}, h), h.UsageError);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('CLI airgap prints the carry flow', () => {
  const child = spawnSync(process.execPath, ['packages/cli/index.mjs', 'airgap'], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /connected machine/);
  assert.match(child.stdout, /node packages\/cli\/index\.mjs doctor/);
  assert.match(child.stdout, /intel --import FILE/);
  assert.match(child.stdout, /does not reimplement intel/);
});

test('Dockerfile and packaging readme describe an offline run without npm install', async () => {
  const docker = await readFile(path.join(ROOT, 'packaging/Dockerfile'), 'utf8');
  const readme = await readFile(path.join(ROOT, 'packaging/README.md'), 'utf8');
  assert.match(docker, /^# SPDX-License-Identifier: Apache-2\.0/m);
  assert.match(docker, /FROM node:22-bookworm-slim/);
  assert.match(docker, /COPY \. \./);
  assert.match(docker, /^USER node$/m);
  assert.doesNotMatch(docker, /^USER root$/m);
  assert.match(docker, /CMD \["node", "packages\/cli\/index\.mjs", "doctor"\]/);
  assert.doesNotMatch(docker, /^RUN /m);
  assert.match(docker, /docker run --rm --network none/);
  assert.match(readme, /docker run --network none/);
  assert.match(readme, /does not run `npm install`/);
  assert.match(readme, /They do not run `docker pull` or `docker build`/);
});

test('SEA builder accepts a missing main as exit 2 and does not claim three OS binaries', async () => {
  assert.throws(() => parseSeaArgs([]), SeaConfigError);
  const dir = path.join(os.tmpdir(), `ls-sea-miss-${process.pid}`);
  try {
    const child = spawnSync(process.execPath, ['scripts/build-sea.mjs', '--out', dir, '--main', path.join(dir, 'no-such-main.mjs')], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(child.status, 2, child.stderr);
    assert.match(child.stderr, /SEA config failed:/);
    assert.doesNotMatch(`${child.stdout}\n${child.stderr}`, /three OS binaries were built|binaries exist/i);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('SEA config on this machine writes one current-OS blob or exits 2', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-sea-'));
  try {
    const child = spawnSync(process.execPath, ['scripts/build-sea.mjs', '--out', dir], {
      cwd: ROOT,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60_000,
    });
    const combined = `${child.stdout}\n${child.stderr}`;
    assert.doesNotMatch(combined, /three OS binaries were built|built for linux, darwin, and win32/i);
    if (child.status === 0) {
      const manifest = JSON.parse(await readFile(path.join(dir, 'sea-build.json'), 'utf8'));
      assert.equal(manifest.built, true);
      assert.equal(manifest.threeOsBinaries, false);
      assert.equal(manifest.injectedExecutable, false);
      assert.deepEqual(manifest.osesBuilt, [process.platform]);
      assert.equal(manifest.platform, process.platform);
      assert.equal(manifest.arch, process.arch);
      assert.equal(manifest.node, process.version);
      const blob = await readFile(path.join(dir, manifest.blob));
      assert.equal(blob.length, manifest.blobBytes);
      assert.ok(blob.length > 0);
      const direct = await buildSea({outDir: path.join(dir, 'again')});
      assert.deepEqual(direct.osesBuilt, [process.platform]);
    } else {
      assert.equal(child.status, 2);
      assert.match(child.stderr, /SEA config failed:/);
    }
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('chapter 20 records this machine and does not claim an air-gapped laptop', async () => {
  const chapter = await readFile(path.join(ROOT, 'documents/md/20-airgap.md'), 'utf8');
  assert.match(chapter, /^# /);
  assert.match(chapter, /Node\.js v24\.15\.0/);
  assert.match(chapter, /win32/);
  assert.match(chapter, /343 bytes/);
  assert.match(chapter, /preparation blob/);
  assert.match(chapter, /A disconnected computer was not part of this session/);
  assert.doesNotMatch(chapter, /air-gapped laptop/i);
  assert.doesNotMatch(chapter, /three OS binaries were built/i);
  assert.match(chapter, /did not pull/i);
  assert.doesNotMatch(chapter, /Node(?:\.js)? 20\+/);
});
