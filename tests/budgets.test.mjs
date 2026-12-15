// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELP_HARD_MS = 3000;

test('help stays under the 3000ms hard budget', () => {
  const started = performance.now();
  const result = spawnSync(process.execPath, ['packages/cli/index.mjs', 'help'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 10000,
  });
  const ms = performance.now() - started;
  assert.equal(result.error, undefined, result.error && result.error.message);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /LocalSutra AI/);
  console.log(`measured_help_ms=${Math.round(ms)} node=${process.version} platform=${process.platform}`);
  assert.ok(ms <= HELP_HARD_MS, `help took ${Math.round(ms)}ms; hard fail is ${HELP_HARD_MS}ms`);
});

test('package.json dependencies key names no package', () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const deps = pkg.dependencies;
  if (deps == null) return;
  assert.equal(typeof deps, 'object');
  assert.equal(Array.isArray(deps), false);
  assert.deepEqual(Object.keys(deps), []);
});
