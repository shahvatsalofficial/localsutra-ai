// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Deterministic offline lexical router for skill descriptions.
// It measures how distinguishable the skill texts are for a TF-IDF matcher.
// It is NOT a measurement of any language model or IDE.
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {assert} from './util.mjs';

const MAX_SKILL_BYTES = 65536;
const STOP = new Set(('a an and are as at be but by can could do does for from has have how i if in into is it its me my of on or our so than that the their then there these they this to up us was we what when where which who why will with would you your should about after again all also any been being both did get got just more most not now only other out over same some such too very localsutra skill command use used uses user users').split(' '));

export function stem(w) {
  let t = w;
  if (t.endsWith('isation')) t = t.slice(0, -7) + 'ization';
  else if (t.endsWith('ise') && t.length > 5) t = t.slice(0, -3) + 'ize';
  if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith('ed')) t = t.slice(0, -2);
  else if (t.length > 4 && t.endsWith('es') && /(ss|sh|ch|x)es$/.test(t)) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  return t;
}

export function tokenize(text) {
  return String(text ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w)).map(stem);
}

export const keywordSet = text => new Set(tokenize(text));
export const normalisePhrase = p => tokenize(p).join(' ');

export function jaccard(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function parseSkill(text, fallbackName = '') {
  assert(typeof text === 'string' && text.length <= MAX_SKILL_BYTES, 'Skill text must be a bounded string');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const front = fm ? fm[1] : '';
  const name = (/^name:\s*(\S+)\s*$/m.exec(front) ?? [])[1] ?? fallbackName;
  const description = (/^description:\s*(.+)$/m.exec(front) ?? [])[1]?.trim() ?? '';
  const section = title => {
    const m = new RegExp(`^## ${title}\\s*\\r?\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(text);
    return m ? m[1] : '';
  };
  const triggers = [...section('Triggers').matchAll(/^- (.+)$/gm)].map(m => m[1].trim());
  const commands = [...new Set([...section('Commands').matchAll(/^- `localsutra ([a-z][a-z-]*)/gm)].map(m => m[1]))];
  return {name, description, triggers, commands};
}

export function loadSkills(dir) {
  const names = readdirSync(dir, {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
  return names.map(n => parseSkill(readFileSync(path.join(dir, n, 'SKILL.md'), 'utf8'), n));
}

const INDEX = new WeakMap();

function buildIndex(skills) {
  const docs = skills.map(s => tokenize(`${s.name.replaceAll('-', ' ')} ${s.description} ${(s.triggers ?? []).join(' ')}`));
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const N = docs.length;
  const idf = t => Math.log((N + 1) / ((df.get(t) ?? 0) + 1)) + 1;
  const vectors = docs.map(d => {
    const tf = new Map();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    const v = new Map();
    let norm = 0;
    for (const [t, c] of tf) { const w = (1 + Math.log(c)) * idf(t); v.set(t, w); norm += w * w; }
    return {v, norm: Math.sqrt(norm)};
  });
  return {idf, vectors, df};
}

export function routeQuestion(question, skills) {
  assert(Array.isArray(skills) && skills.length > 0, 'skills must be a non-empty array');
  let idx = INDEX.get(skills);
  if (!idx) { idx = buildIndex(skills); INDEX.set(skills, idx); }
  const qtf = new Map();
  for (const t of tokenize(String(question ?? '').slice(0, 2000))) if (idx.df.has(t)) qtf.set(t, (qtf.get(t) ?? 0) + 1);
  const q = new Map();
  let qn = 0;
  for (const [t, c] of qtf) { const w = (1 + Math.log(c)) * idx.idf(t); q.set(t, w); qn += w * w; }
  qn = Math.sqrt(qn);
  const ranking = skills.map((s, i) => {
    const d = idx.vectors[i];
    let dot = 0;
    for (const [t, w] of q) dot += w * (d.v.get(t) ?? 0);
    const score = qn === 0 || d.norm === 0 ? 0 : dot / (qn * d.norm);
    return {skill: s.name, score: Math.round(score * 1e6) / 1e6};
  }).sort((a, b) => b.score - a.score || (a.skill < b.skill ? -1 : 1));
  return {skill: ranking[0].score > 0 ? ranking[0].skill : null, score: ranking[0].score, ranking: ranking.slice(0, 3)};
}

// `route(question, skills)` must return {skill}; the default is the lexical router.
export function evaluateRouting(skills, evalSet, route = routeQuestion) {
  assert(Array.isArray(evalSet), 'evalSet must be an array');
  const perSkill = Object.fromEntries(skills.map(s => [s.name, {total: 0, correct: 0, accuracy: null}]));
  const confusions = new Map();
  const misses = [];
  let correct = 0;
  for (const item of evalSet) {
    const got = route(item.question, skills).skill;
    const slot = perSkill[item.expectedSkill] ?? (perSkill[item.expectedSkill] = {total: 0, correct: 0, accuracy: null});
    slot.total++;
    if (got === item.expectedSkill) { slot.correct++; correct++; continue; }
    const key = `${item.expectedSkill} -> ${got ?? 'none'}`;
    confusions.set(key, (confusions.get(key) ?? 0) + 1);
    misses.push({question: item.question, expected: item.expectedSkill, got});
  }
  for (const s of Object.values(perSkill)) s.accuracy = s.total ? Math.round((s.correct / s.total) * 1000) / 10 : null;
  const total = evalSet.length;
  return {
    total, correct,
    accuracy: total ? Math.round((correct / total) * 1000) / 10 : 0,
    perSkill,
    confusions: [...confusions].map(([pair, count]) => { const [expected, got] = pair.split(' -> '); return {expected, got, count}; }).sort((a, b) => b.count - a.count || (a.expected + a.got < b.expected + b.got ? -1 : 1)),
    misses
  };
}
