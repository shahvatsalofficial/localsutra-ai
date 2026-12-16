// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {commentPlan, prepareComment, upsertPrComment, PR_COMMENT_MARKER, MAX_COMMENT_CHARS} from '../packages/core/pr-comment.mjs';

test('opt-out, fork, missing token and missing pull request never post', () => {
  assert.deepEqual(commentPlan({comment: false, token: 'ghp_abcdefghijklmnop', prNumber: 4}), {post: false, reason: 'opt-out'});
  assert.equal(commentPlan({comment: 'true', isFork: 'true', token: 'ghp_abcdefghijklmnop', prNumber: 4}).reason, 'fork');
  assert.equal(commentPlan({comment: 'true', token: 'short', prNumber: 4}).reason, 'no-token');
  assert.equal(commentPlan({comment: 'true', token: 'ghp_abcdefghijklmnop', prNumber: 0}).reason, 'no-pull-request');
  assert.equal(commentPlan({comment: 'true', token: 'ghp_abcdefghijklmnop', prNumber: '12'}).post, true);
});

test('comment text redacts secrets, keeps the marker, caps length and drops a bad report URL', () => {
  const token = 'ghp_abcdefghijklmnop';
  const body = prepareComment(`found ${token} and Bearer abcdefghijklmnop`, {reportUrl: 'http://evil.example/report', token, maxChars: 120});
  assert.ok(body.startsWith(PR_COMMENT_MARKER));
  assert.equal(body.includes(token), false);
  assert.equal(body.includes('Bearer abcdefghijklmnop'), false);
  assert.equal(body.includes('evil.example'), false);
  assert.ok(body.length <= 120);
  const linked = prepareComment('one finding', {reportUrl: 'https://github.com/shahvatsalofficial/localsutra-ai/actions/runs/1'});
  assert.match(linked, /Full report: https:\/\/github.com\/shahvatsalofficial\/localsutra-ai\/actions\/runs\/1/);
  const huge = prepareComment('x'.repeat(MAX_COMMENT_CHARS + 500));
  assert.ok(huge.length <= MAX_COMMENT_CHARS);
  assert.match(huge, /Comment truncated/);
});

test('an existing marker comment is edited and a missing one is created', async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push({url, method: options.method, body: options.body, auth: options.headers.authorization});
    if (options.method === 'GET') return {ok: true, json: [{id: 9, body: `old\n${PR_COMMENT_MARKER}`}, {id: 10, body: 'someone else'}]};
    return {ok: true, json: {id: 9}};
  };
  const updated = await upsertPrComment({request, repository: 'acme/app', prNumber: 3, token: 'ghp_abcdefghijklmnop', body: `${PR_COMMENT_MARKER}\nnew`});
  assert.deepEqual(updated, {posted: true, mode: 'updated', id: 9});
  assert.match(calls[1].url, /\/issues\/comments\/9$/);
  assert.equal(calls[1].method, 'PATCH');
  assert.equal(calls[1].body.includes('ghp_abcdefghijklmnop'), false);

  const createdCalls = [];
  const create = async (url, options) => {
    createdCalls.push(options.method);
    if (options.method === 'GET') return {ok: true, json: []};
    return {ok: true, json: {id: 15}};
  };
  const created = await upsertPrComment({request: create, repository: 'acme/app', prNumber: 3, token: 'ghp_abcdefghijklmnop', body: 'hello'});
  assert.equal(created.mode, 'created');
  assert.equal(created.id, 15);
  assert.deepEqual(createdCalls, ['GET', 'POST']);
});

test('a failed request does not echo the token', async () => {
  const token = 'ghp_abcdefghijklmnop';
  const result = await upsertPrComment({
    request: async () => { throw new Error(`denied ${token}`); },
    repository: 'acme/app',
    prNumber: 3,
    token,
    body: 'hello'
  });
  assert.deepEqual(result, {posted: false, reason: 'request-failed'});
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.deepEqual(await upsertPrComment({request: async () => ({ok: false, json: null}), repository: 'nope', prNumber: 1, token, body: 'x'}), {posted: false, reason: 'bad-repository'});
});

test('dry run prints opt-out and does not need a token', () => {
  const run = spawnSync(process.execPath, ['scripts/pr-comment.mjs', '--dry-run'], {encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^post false opt-out/);
});
