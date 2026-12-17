// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {redact} from './secrets.mjs';

export const WEEKLY_MARKER = '<!-- localsutra-weekly -->';
const MAX_BODY = 4000;

export function weeklyPlan({enabled, issues} = {}) {
  const on = enabled === true || enabled === 'true';
  if (!on) return {post: false, reason: 'opt-out'};
  const list = Array.isArray(issues) ? issues : [];
  const mine = list.find(issue => issue && issue.state !== 'closed' && typeof issue.body === 'string' && issue.body.includes(WEEKLY_MARKER) && Number.isInteger(issue.number));
  if (mine) return {post: true, mode: 'update', number: mine.number};
  return {post: true, mode: 'create'};
}

export async function upsertWeeklyIssue({request, apiBase = 'https://api.github.com', repository, token, body, plan} = {}) {
  if (!plan?.post) return {posted: false, reason: plan?.reason ?? 'opt-out'};
  if (typeof request !== 'function') throw new TypeError('request is required');
  const parts = String(repository || '').split('/');
  if (parts.length !== 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+$/.test(parts[1])) return {posted: false, reason: 'bad-repository'};
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    'user-agent': 'localsutra-weekly-issue',
    'x-github-api-version': '2022-11-28'
  };
  const root = `${apiBase.replace(/\/$/, '')}/repos/${parts[0]}/${parts[1]}`;
  try {
    if (plan.mode === 'update') {
      const updated = await request(`${root}/issues/${plan.number}`, {method: 'PATCH', headers, body: JSON.stringify({body})});
      if (!updated || updated.ok !== true) return {posted: false, reason: 'request-failed'};
      return {posted: true, mode: 'update', number: plan.number};
    }
    const created = await request(`${root}/issues`, {method: 'POST', headers, body: JSON.stringify({title: 'LocalSutra weekly scan', body})});
    if (!created || created.ok !== true) return {posted: false, reason: 'request-failed'};
    return {posted: true, mode: 'create', number: created.json?.number ?? null};
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (token && message.includes(token)) return {posted: false, reason: 'request-failed'};
    return {posted: false, reason: 'request-failed'};
  }
}

export function weeklyBody({findings = '0'} = {}) {
  const count = String(findings ?? '0').replace(/[^\d]/g, '').slice(0, 8) || '0';
  let text = `${WEEKLY_MARKER}\nWeekly LocalSutra scan. Findings printed by the quiet scan line: ${count}.\nThis note stays on one issue and is edited in place.\n`;
  text = redact(text);
  if (text.length > MAX_BODY) text = `${text.slice(0, MAX_BODY - 20).trimEnd()}\n`;
  if (!text.includes(WEEKLY_MARKER)) text = `${WEEKLY_MARKER}\n${text}`;
  return text;
}
