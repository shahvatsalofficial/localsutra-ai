// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {WEEKLY_MARKER, upsertWeeklyIssue, weeklyBody, weeklyPlan} from '../packages/core/weekly-issue.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('weekly issue updates one marker and stays off unless opted in', async () => {
  assert.deepEqual(weeklyPlan({enabled: false, issues: []}), {post: false, reason: 'opt-out'});
  const issues = [{number: 4, state: 'open', body: `old\n${WEEKLY_MARKER}`}, {number: 5, state: 'open', body: 'other'}];
  assert.deepEqual(weeklyPlan({enabled: 'true', issues}), {post: true, mode: 'update', number: 4});
  assert.equal(weeklyPlan({enabled: true, issues: []}).mode, 'create');
  const body = weeklyBody({findings: '3'});
  assert.ok(body.includes(WEEKLY_MARKER));
  assert.match(body, /Findings printed by the quiet scan line: 3/);
  const calls = [];
  const result = await upsertWeeklyIssue({
    request: async (url, options) => {
      calls.push({url, method: options.method});
      return {ok: true, json: {number: 4}};
    },
    repository: 'acme/app',
    token: 'ghp_abcdefghijklmnop',
    body,
    plan: {post: true, mode: 'update', number: 4}
  });
  assert.equal(result.mode, 'update');
  assert.match(calls[0].url, /\/issues\/4$/);
  assert.equal(JSON.stringify(calls).includes('ghp_abcdefghijklmnop'), false);
});

test('workflow files describe one reusable scan and an opt-in weekly example', () => {
  const reusable = fs.readFileSync(path.join(ROOT, '.github/workflows/reusable-localsutra.yml'), 'utf8');
  assert.match(reusable, /workflow_call:/);
  assert.match(reusable, /type: string/);
  assert.match(reusable, /findings:/);
  assert.match(reusable, /contents: read/);
  assert.match(reusable, /v0\.8\.0/);
  assert.equal(reusable.includes('npx'), false);
  const weekly = fs.readFileSync(path.join(ROOT, 'examples/ci/weekly.yml'), 'utf8');
  assert.match(weekly, /cron: '0 9 \* \* 1'/);
  assert.match(weekly, /LOCALSUTRA_WEEKLY/);
  assert.match(weekly, /issues: write/);
  assert.match(weekly, /reusable-localsutra.yml@TAG/);
  const owners = fs.readFileSync(path.join(ROOT, '.github/CODEOWNERS'), 'utf8');
  assert.match(owners, /@vatsalshah-ai/);
  const template = fs.readFileSync(path.join(ROOT, '.github/PULL_REQUEST_TEMPLATE.md'), 'utf8');
  assert.match(template, /vatsalshah-ai/);
});

test('weekly dry run does not post', () => {
  const run = spawnSync(process.execPath, ['scripts/weekly-issue.mjs', '--dry-run'], {encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^post false opt-out/);
});
