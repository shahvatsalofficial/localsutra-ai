// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compareBaseline, createBaseline} from '../packages/core/baseline.mjs';
import {scanRepo} from '../packages/core/scan.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'scan');

test('fingerprints stay the same across two scans and only new ones fail', async () => {
  const first = await scanRepo({root: path.join(FIX, 'positive')});
  const second = await scanRepo({root: path.join(FIX, 'positive')});
  assert.deepEqual(first.findings.map(f => f.fingerprint), second.findings.map(f => f.fingerprint));
  const baseline = createBaseline(first);
  const same = compareBaseline(second, baseline);
  assert.equal(same.exitNonZero, false);
  assert.equal(same.newCount, 0);
  const extra = {findings: [...second.findings, {fingerprint: 'abc123abc123', ruleId: 'LS-KEY-001', severity: 'error', file: 'new.env'}]};
  const changed = compareBaseline(extra, baseline);
  assert.equal(changed.exitNonZero, true);
  assert.equal(changed.newCount, 1);
  assert.equal(compareBaseline(extra, baseline, {failOn: 'none'}).exitNonZero, false);
  const warningOnly = {findings: [{fingerprint: 'abc123abc123', ruleId: 'LS-EXP-001', severity: 'warning', file: 'a.yml'}]};
  const accepted = createBaseline({findings: []});
  assert.equal(compareBaseline(warningOnly, accepted).exitNonZero, false);
  assert.equal(compareBaseline(warningOnly, accepted, {failOn: 'warning'}).exitNonZero, true);
});
