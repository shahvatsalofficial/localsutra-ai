// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {VERSION} from '../packages/core/version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages/cli/index.mjs');

const versionLine = new RegExp(`^LocalSutra AI ${VERSION.replaceAll('.', '\\.')}\\s*$`, 'm');

function runVersion(env = {}) {
  return spawnSync(process.execPath, [CLI, '--version'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {...process.env, ...env},
    timeout: 60_000
  });
}

function bannerPresent(stdout) {
  return /^L\r?\no\r?\n/.test(stdout);
}

test('--version on a pipe omits the ASCII banner but keeps the version line', () => {
  const ran = runVersion();
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(bannerPresent(ran.stdout), false);
  assert.match(ran.stdout, versionLine);
});

test('--version with NO_COLOR set omits the ASCII banner but keeps the version line', () => {
  const ran = runVersion({NO_COLOR: '1'});
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(bannerPresent(ran.stdout), false);
  assert.match(ran.stdout, versionLine);
});

test('--version --json omits the ASCII banner', () => {
  const ran = spawnSync(process.execPath, [CLI, '--version', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60_000
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(bannerPresent(ran.stdout), false);
  assert.match(ran.stdout, versionLine);
});