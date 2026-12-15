// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Fifty seeded JSON values through parseBounded (packages/core/util.mjs).
// The limit constants in that file are not exported. This does not cover every parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseBounded, canonical} from '../packages/core/util.mjs';
import {oneCharacterMutation, showMutation} from '../scripts/mutation-seal.mjs';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function leaf(rand) {
  const n = Math.floor(rand() * 4);
  if (n === 0) return 'null';
  if (n === 1) return rand() < 0.5 ? 'true' : 'false';
  if (n === 2) return String(Math.floor(rand() * 100));
  return JSON.stringify('s' + Math.floor(rand() * 50));
}

function safeValue(rand, depth) {
  if (depth >= 3 || rand() < 0.5) return leaf(rand);
  const len = 1 + Math.floor(rand() * 3);
  if (rand() < 0.5) {
    const parts = [];
    for (let i = 0; i < len; i++) parts.push(safeValue(rand, depth + 1));
    return '[' + parts.join(',') + ']';
  }
  const parts = [];
  for (let i = 0; i < len; i++) parts.push(JSON.stringify('k' + i) + ':' + safeValue(rand, depth + 1));
  return '{' + parts.join(',') + '}';
}

function nest(levels) {
  let text = '0';
  for (let i = 0; i < levels; i++) text = '{"a":' + text + '}';
  return text;
}

function shuffle(items, rand) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const swap = items[i];
    items[i] = items[j];
    items[j] = swap;
  }
  return items;
}

function cases() {
  const rand = mulberry32(0xE12);
  const out = [];
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    for (let i = 0; i < 4; i++) out.push({text: `{${JSON.stringify(key)}:${leaf(rand)}}`, expect: 'key'});
  }
  for (let i = 0; i < 8; i++) out.push({text: nest(32 + i), expect: 'depth'});
  for (let i = 0; i < 30; i++) out.push({text: safeValue(rand, 0), expect: 'ok'});
  return shuffle(out, rand);
}

test('one-character canonical mutation changes the sealed form', () => {
  const source = canonical.toString();
  const mutated = oneCharacterMutation(source);
  assert.equal(mutated.length, source.length);
  let diffs = 0;
  for (let i = 0; i < source.length; i++) if (source[i] !== mutated[i]) diffs += 1;
  assert.equal(diffs, 1);
  assert.throws(() => oneCharacterMutation('function canonical(x) { return "0"; }'), /join comma/);
  const demo = showMutation([1, 2]);
  assert.equal(demo.original, '[1,2]');
  assert.equal(demo.mutated, '[1;2]');
  assert.equal(demo.differs, true);
  assert.match(demo.sealSha256, /^[0-9a-f]{64}$/);
});

test('fifty seeded JSON values hit parseBounded key and depth guards', () => {
  const sample = cases();
  assert.equal(sample.length, 50);
  const seen = {key: 0, depth: 0, ok: 0};
  for (const item of sample) {
    if (item.expect === 'ok') {
      parseBounded(item.text);
      seen.ok += 1;
      continue;
    }
    assert.throws(
      () => parseBounded(item.text),
      item.expect === 'key' ? /JSON key is not allowed/ : /JSON nesting is too deep/,
    );
    seen[item.expect] += 1;
  }
  assert.deepEqual(seen, {key: 12, depth: 8, ok: 30});
});
