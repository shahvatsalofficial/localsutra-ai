// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {observe, offlineReport, CAN_SEE, CANNOT_SEE} from '../packages/trust/offline.mjs';
import offlineCheck from '../packages/cli/commands/offline-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages', 'cli', 'index.mjs');

function refusedLoopback() {
  return new Promise(resolve => {
    const socket = net.connect({host: '127.0.0.1', port: 1});
    const finish = () => resolve(socket);
    socket.once('error', finish);
    socket.once('connect', finish);
  });
}

test('offline-check opens no network handle of its own', async () => {
  const report = await offlineCheck.run();
  assert.equal(report.ok, true);
  assert.deepEqual(report.openedDuringCheck, []);
  assert.equal(report.schema, 'localsutra.offline.v1');
  assert.ok(report.canSee.length >= 2);
  assert.ok(report.cannotSee.some(line => /other processes/i.test(line)));
  assert.ok(report.cannotSee.some(line => /future|added later|not executed/i.test(line)));
  assert.deepEqual(report.canSee, CAN_SEE);
  assert.deepEqual(report.cannotSee, CANNOT_SEE);
  assert.match(report.claim, /does not mean the machine has no network/);
});

test('a socket already open does not fail the check', async () => {
  const socket = await refusedLoopback();
  try {
    const report = await offlineReport();
    assert.equal(report.ok, true);
    assert.deepEqual(report.openedDuringCheck, []);
  } finally {
    socket.destroy();
  }
});

test('a real loopback connect during the window is recorded', async () => {
  const seen = await observe(async () => {
    const socket = await refusedLoopback();
    socket.destroy();
  });
  assert.ok(seen.events.some(event => event.type === 'TCPWRAP'));
});

test('offline-check CLI exits 0', () => {
  const result = spawnSync(process.execPath, [CLI, 'offline-check'], {encoding: 'utf8', cwd: ROOT});
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.ok(Array.isArray(report.canSee) && Array.isArray(report.cannotSee));
});
