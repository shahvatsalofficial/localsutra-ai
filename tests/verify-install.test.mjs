// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadJSON} from '../packages/core/util.mjs';
import {verifyInstall} from '../packages/trust/verify-install.mjs';
import verifyInstallCommand from '../packages/cli/commands/verify-install.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages', 'cli', 'index.mjs');

class UsageError extends Error {
  constructor(message) { super(message); this.exitCode = 2; }
}
const helpers = {
  UsageError,
  loadJSON,
  required(options, key) {
    if (!options[key]) throw new UsageError(`Missing --${key}`);
    return options[key];
  }
};

const sha256 = text => createHash('sha256').update(text).digest('hex');

async function tree() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ls-verify-'));
  await fs.writeFile(path.join(dir, 'a.txt'), 'alpha\n');
  return dir;
}

function manifestFor(body) {
  return {schema: 'localsutra.install-manifest.v1', algorithm: 'sha256', files: {'a.txt': sha256(body)}};
}

test('matching install tree passes', async () => {
  const dir = await tree();
  try {
    const report = await verifyInstall(dir, manifestFor('alpha\n'));
    assert.equal(report.ok, true);
    assert.equal(report.matches, 1);
    assert.deepEqual(report.mismatches, []);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('a modified file sets ok false and throws', async () => {
  const dir = await tree();
  const manifestPath = path.join(dir, 'manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifestFor('alpha\n')));
  await fs.writeFile(path.join(dir, 'a.txt'), 'beta\n');
  try {
    await assert.rejects(() => verifyInstall(dir, manifestFor('alpha\n')), error => {
      assert.equal(error.result.ok, false);
      assert.equal(error.result.mismatches.length, 1);
      assert.equal(error.result.mismatches[0].path, 'a.txt');
      assert.equal(error.result.mismatches[0].actual, sha256('beta\n'));
      assert.match(error.message, /1 changed/);
      return true;
    });
    await assert.rejects(
      () => verifyInstallCommand.run({root: dir, manifest: manifestPath}, helpers),
      error => error.result && error.result.ok === false
    );
    const cli = spawnSync(process.execPath, [CLI, 'verify-install', `--root=${dir}`, `--manifest=${manifestPath}`], {encoding: 'utf8', cwd: ROOT});
    assert.equal(cli.status, 1, cli.stderr);
    assert.match(cli.stderr, /1 changed/);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('a missing listed file is not a match', async () => {
  const dir = await tree();
  try {
    await assert.rejects(
      () => verifyInstall(dir, {files: {'gone.txt': sha256('x')}}),
      error => error.result.ok === false && error.result.missing.includes('gone.txt')
    );
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('a directory is refused', async () => {
  const dir = await tree();
  try {
    await fs.mkdir(path.join(dir, 'sub'));
    await assert.rejects(
      () => verifyInstall(dir, {files: {sub: sha256('alpha\n')}}),
      error => error.result.ok === false && error.result.refused.some(item => item.reason === 'not a regular file')
    );
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('manifest paths cannot leave the root', async () => {
  const dir = await tree();
  try {
    await assert.rejects(
      () => verifyInstall(dir, {files: {'../outside.txt': 'ab'.repeat(32)}}),
      /inside the install root/
    );
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('a symlink is refused', async (t) => {
  const dir = await tree();
  const link = path.join(dir, 'link.txt');
  try {
    try { await fs.symlink(path.join(dir, 'a.txt'), link); }
    catch (error) {
      if (error.code === 'EPERM') {
        t.skip('this host refused to create a symlink');
        return;
      }
      throw error;
    }
    await assert.rejects(
      () => verifyInstall(dir, {files: {'link.txt': sha256('alpha\n')}}),
      error => error.result.ok === false && error.result.refused.some(item => item.reason === 'symlink')
    );
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
