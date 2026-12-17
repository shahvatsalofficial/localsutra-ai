#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {upsertWeeklyIssue, weeklyBody, weeklyPlan} from '../packages/core/weekly-issue.mjs';

if (process.argv.includes('--dry-run')) {
  const plan = weeklyPlan({enabled: false});
  process.stdout.write(`post ${plan.post} ${plan.reason}\n`);
  process.exit(0);
}

const enabled = process.argv.includes('--post') && process.env.LS_WEEKLY === 'true';
if (!enabled) {
  process.stdout.write('post false opt-out\n');
  process.exit(0);
}
const token = process.env.GH_TOKEN || '';
if (token.length < 8) {
  process.stdout.write('post false no-token\n');
  process.exit(0);
}
const repository = process.env.GITHUB_REPOSITORY || '';
const body = weeklyBody({findings: process.env.LS_FINDINGS ?? '0'});
const listed = await fetch(`https://api.github.com/repos/${repository}/issues?state=open&per_page=100`, {
  headers: {accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'localsutra-weekly-issue'}
});
const issues = listed.ok ? await listed.json() : [];
const plan = weeklyPlan({enabled: true, issues: Array.isArray(issues) ? issues : []});
const result = await upsertWeeklyIssue({
  request: async (url, options) => {
    const response = await fetch(url, options);
    let json = null;
    try { json = await response.json(); } catch { json = null; }
    return {ok: response.ok, json};
  },
  repository,
  token,
  body,
  plan
});
process.stdout.write(`post ${result.posted} ${result.mode ?? result.reason}\n`);
process.exit(result.posted ? 0 : 1);
