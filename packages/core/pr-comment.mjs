// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {redact} from './secrets.mjs';
import {PR_COMMENT_MARKER} from './scan.mjs';

export {PR_COMMENT_MARKER};
export const MAX_COMMENT_CHARS = 6000;

const NAME = /^[A-Za-z0-9_.-]+$/;

export function commentPlan({comment, isFork, token, prNumber} = {}) {
  const opted = comment === true || comment === 'true';
  if (!opted) return {post: false, reason: 'opt-out'};
  if (isFork === true || isFork === 'true') return {post: false, reason: 'fork'};
  const number = Number(prNumber);
  if (!Number.isInteger(number) || number < 1) return {post: false, reason: 'no-pull-request'};
  if (typeof token !== 'string' || token.length < 8) return {post: false, reason: 'no-token'};
  return {post: true, prNumber: number};
}

function reportLink(reportUrl) {
  if (typeof reportUrl !== 'string' || reportUrl.length === 0) return '';
  let url;
  try { url = new URL(reportUrl); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 300) return '';
  if (url.hostname !== 'github.com' && !url.hostname.endsWith('.github.com')) return '';
  return url.href;
}

export function prepareComment(markdown, {reportUrl = '', maxChars = MAX_COMMENT_CHARS, token = ''} = {}) {
  let text = redact(String(markdown ?? ''));
  if (token && text.includes(token)) text = text.split(token).join('[REDACTED:token]');
  if (!text.includes(PR_COMMENT_MARKER)) text = `${PR_COMMENT_MARKER}\n${text}`;
  const link = reportLink(reportUrl);
  if (link && !text.includes(link)) text += `\nFull report: ${link}\n`;
  if (text.length > maxChars) {
    const cap = Math.max(0, maxChars - 48);
    text = `${text.slice(0, cap).trimEnd()}\n\n_Comment truncated._\n`;
    if (!text.includes(PR_COMMENT_MARKER)) text = `${PR_COMMENT_MARKER}\n${text}`;
  }
  return text;
}

function repositoryParts(repository) {
  const parts = String(repository || '').split('/');
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!NAME.test(owner) || !NAME.test(repo)) return null;
  return {owner, repo};
}

function failed(token, error) {
  const message = error instanceof Error ? error.message : '';
  if (token && message.includes(token)) return {posted: false, reason: 'request-failed'};
  return {posted: false, reason: 'request-failed'};
}

export async function upsertPrComment({request, apiBase = 'https://api.github.com', repository, prNumber, token, body, marker = PR_COMMENT_MARKER} = {}) {
  if (typeof request !== 'function') throw new TypeError('request is required');
  const names = repositoryParts(repository);
  if (!names) return {posted: false, reason: 'bad-repository'};
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    'user-agent': 'localsutra-pr-comment',
    'x-github-api-version': '2022-11-28'
  };
  const root = `${apiBase.replace(/\/$/, '')}/repos/${names.owner}/${names.repo}`;
  try {
    const listed = await request(`${root}/issues/${prNumber}/comments?per_page=100`, {method: 'GET', headers});
    if (!listed || listed.ok !== true || !Array.isArray(listed.json)) return {posted: false, reason: 'request-failed'};
    const mine = listed.json.find(comment => comment && typeof comment.body === 'string' && comment.body.includes(marker) && Number.isInteger(comment.id));
    const payload = JSON.stringify({body});
    if (mine) {
      const updated = await request(`${root}/issues/comments/${mine.id}`, {method: 'PATCH', headers, body: payload});
      if (!updated || updated.ok !== true) return {posted: false, reason: 'request-failed'};
      return {posted: true, mode: 'updated', id: mine.id};
    }
    const created = await request(`${root}/issues/${prNumber}/comments`, {method: 'POST', headers, body: payload});
    if (!created || created.ok !== true) return {posted: false, reason: 'request-failed'};
    return {posted: true, mode: 'created', id: created.json?.id ?? null};
  } catch (error) {
    return failed(token, error);
  }
}
