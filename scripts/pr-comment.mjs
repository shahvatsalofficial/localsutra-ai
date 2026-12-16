#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {appendFileSync, readFileSync} from 'node:fs';
import {commentPlan, prepareComment, upsertPrComment} from '../packages/core/pr-comment.mjs';

const dry = process.argv.includes('--dry-run');
const post = process.argv.includes('--post');
const fileFlag = process.argv.indexOf('--file');
const file = fileFlag >= 0 ? process.argv[fileFlag + 1] : '';

if (dry) {
  const plan = commentPlan({comment: false});
  process.stdout.write(`post ${plan.post} ${plan.reason}\n`);
  process.exit(0);
}

const plan = commentPlan({
  comment: post && process.env.LS_COMMENT !== 'false' ? 'true' : 'false',
  isFork: process.env.LS_FORK,
  token: process.env.LS_TOKEN,
  prNumber: process.env.LS_PR
});

const raw = file ? readFileSync(file, 'utf8') : `${process.env.LS_SUMMARY_TEXT ?? ''}`;
const body = prepareComment(raw, {reportUrl: process.env.LS_REPORT_URL ?? '', token: process.env.LS_TOKEN ?? ''});

if (!plan.post) {
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary && post) appendFileSync(summary, `\nPull request comment skipped (${plan.reason}). The job summary is the result.\n`);
  process.stdout.write(`post false ${plan.reason}\n`);
  process.exit(0);
}

const result = await upsertPrComment({
  request: async (url, options) => {
    const response = await fetch(url, options);
    let json = null;
    try { json = await response.json(); } catch { json = null; }
    return {ok: response.ok, status: response.status, json};
  },
  repository: process.env.LS_REPOSITORY || process.env.GITHUB_REPOSITORY,
  prNumber: plan.prNumber,
  token: process.env.LS_TOKEN,
  body
});
process.stdout.write(`post ${result.posted} ${result.mode ?? result.reason}\n`);
process.exit(result.posted ? 0 : 1);
