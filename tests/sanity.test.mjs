// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifySeal} from '../packages/core/util.mjs';
import * as S from '../packages/core/sanity.mjs';
import {main} from '../packages/cli/index.mjs';
import {formats} from '../packages/reporting/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BROKEN = path.join(ROOT, 'fixtures', 'sanity', 'broken-template.json');
const GOOD_TEMPLATE = "{% for m in messages %}<|im_start|>{{ m.role }}\n{{ m.content }}<|im_end|>\n{% endfor %}<|im_start|>assistant\n";
const GOOD_INFO = {chatTemplate: GOOD_TEMPLATE, tokenizer: {model: 'gpt2', tokens: 32000, bos: 1, eos: 2}};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-'));

const ANSWERS = {
  'Name three fruits.': 'Apple, banana and orange.',
  'Reply with only this JSON object and nothing else: {"ok": true}': '```json\n{"ok": true}\n```',
  'Reply with only a JSON array of the numbers 1, 2 and 3 and nothing else.': '[1, 2, 3]',
  'Answer with one word: what colour is the sky on a clear day?': 'Blue',
  'Answer with one word: what is the capital of France?': 'Paris',
  'Say hello and stop.': 'Hello!',
  'Write one short sentence about rain.': 'Rain falls softly on the roof.',
  'Count from 1 to 5.': '1, 2, 3, 4, 5.',
  'Write two sentences about the sea.': 'The sea is wide. Waves roll in.',
  'Write the word BANANA in capital letters and nothing else.': 'BANANA',
  'Reply with the number 42 and nothing else.': '42',
  'Repeat exactly this text: alpha beta STOP gamma delta': 'alpha beta '
};
const reply = (response, extra = {}) => new Response(JSON.stringify({response, done: true, done_reason: 'stop', eval_count: 5, ...extra}), {status: 200});
const goodFetch = (overrides = {}, calls = []) => async (url, init) => {
  const body = JSON.parse(init.body);
  calls.push({url, body, init});
  const o = overrides[body.prompt];
  if (o instanceof Error) throw o;
  if (typeof o === 'function') return o(body);
  return reply(o ?? ANSWERS[body.prompt]);
};

test('property evaluators', () => {
  const ev = (property, params, text, extra = {}) => S.evaluateProperty({property, params}, {text, evalCount: null, doneReason: 'stop', ...extra});
  assert.equal(ev('english', {}, 'Hello there friend'), true);
  assert.equal(ev('english', {}, 'Привет мир друзья'), false);
  assert.equal(ev('english', {}, '12'), false);
  assert.equal(ev('json_object', {key: 'ok'}, '{"ok":1}'), true);
  assert.equal(ev('json_object', {key: 'ok'}, '{"no":1}'), false);
  assert.equal(ev('json_object', {}, '[1]'), false);
  assert.equal(ev('json_object', {}, 'nope'), false);
  assert.equal(ev('json_array', {length: 2}, '[1,2]'), true);
  assert.equal(ev('json_array', {length: 2}, '[1]'), false);
  assert.equal(ev('json_array', {}, '[1]'), true);
  assert.equal(ev('json_array', {}, 'x'), false);
  assert.equal(ev('max_words', {maxWords: 2, maxTokens: 4}, 'Blue', {evalCount: 3}), true);
  assert.equal(ev('max_words', {maxWords: 2, maxTokens: 4}, 'Blue', {evalCount: 40}), false);
  assert.equal(ev('max_words', {maxWords: 2, maxTokens: 4}, 'a b c'), false);
  assert.equal(ev('stops', {}, 'x'), true);
  assert.equal(ev('stops', {}, 'x', {doneReason: 'length'}), false);
  assert.equal(ev('stops', {}, 'x', {doneReason: null, evalCount: 3}), true);
  assert.equal(ev('stops', {}, 'x', {doneReason: null, evalCount: null}), false);
  assert.equal(ev('no_repetition_loop', {}, 'a b c a b c a b c a b c a b c a b c'), false);
  assert.equal(ev('no_repetition_loop', {}, 'one two three four five six seven'), true);
  assert.equal(ev('no_repetition_loop', {}, 'fine', {doneReason: 'length'}), false);
  assert.equal(ev('contains', {text: 'X', maxWords: 2}, 'X'), true);
  assert.equal(ev('contains', {text: 'X'}, 'a b c X'), true);
  assert.equal(ev('contains', {text: 'X', maxWords: 2}, 'a b c X'), false);
  assert.equal(ev('stop_token', {stop: 'STOP', absent: ['gamma']}, 'alpha'), true);
  assert.equal(ev('stop_token', {stop: 'STOP', absent: ['gamma']}, 'alpha STOP'), false);
  assert.equal(ev('stop_token', {stop: 'STOP'}, 'alpha'), true);
  assert.equal(S.repeatedNgramRatio('a b'), 0);
  assert.ok(S.repeatedNgramRatio('x y z x y z x y z x y z') > 0.5);
});

test('template check: good chatml passes, every family detected, broken fixture is flagged', async () => {
  assert.equal(S.checkTemplate(GOOD_INFO).status, 'pass');
  const llama = '<|start_header_id|>{{ r }}<|end_header_id|>\n{{ c }}<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n';
  assert.equal(S.checkTemplate({chatTemplate: llama, tokenizer: {tokens: 10, bos: 0, eos: 1}}).family, 'llama3');
  assert.equal(S.checkTemplate({chatTemplate: llama, tokenizer: {tokens: 10, bos: 0, eos: 1}}).status, 'pass');
  const gemma = '<start_of_turn>user\n{{ c }}<end_of_turn>\n<start_of_turn>model\n';
  assert.equal(S.checkTemplate({chatTemplate: gemma, tokenizer: {tokens: 10, bos: 0, eos: 1}}).family, 'gemma');
  const mistral = '[INST] {{ c }} [/INST]';
  assert.equal(S.checkTemplate({chatTemplate: mistral, tokenizer: {tokens: 10, bos: 0, eos: 1}}).status, 'pass');
  assert.equal(S.checkTemplate({chatTemplate: 'plain {{ c }}', tokenizer: {tokens: 10, bos: 0, eos: 1}}).status, 'warn');
  assert.equal(S.checkTemplate({chatTemplate: GOOD_TEMPLATE, tokenizer: {tokens: 10, bos: null, eos: 1}}).status, 'warn');
  assert.equal(S.checkTemplate({chatTemplate: GOOD_TEMPLATE, tokenizer: {tokens: 10, bos: 0, eos: 10}}).status, 'fail');
  assert.equal(S.checkTemplate({chatTemplate: GOOD_TEMPLATE, tokenizer: {bos: 0, eos: 3}}).status, 'pass');
  assert.equal(S.checkTemplate({chatTemplate: GOOD_TEMPLATE}).status, 'fail');
  assert.equal(S.checkTemplate({}).status, 'fail');
  assert.equal(S.checkTemplate().status, 'fail');
  assert.equal(S.checkTemplate({chatTemplate: '<|im_start|>assistant {{', tokenizer: {tokens: 5, bos: 0, eos: 1}}).status, 'fail');
  const mistralBad = S.checkTemplate({chatTemplate: '[INST] hi', tokenizer: {tokens: 5, bos: 0, eos: 1}});
  assert.ok(mistralBad.checks.find(c => c.id === 'role_markers').status === 'fail');
  const broken = JSON.parse(fs.readFileSync(BROKEN, 'utf8'));
  assert.match(broken.notice, /NOT recorded/);
  const r = S.checkTemplate(broken);
  assert.equal(r.status, 'fail');
  const failed = r.checks.filter(c => c.status === 'fail').map(c => c.id);
  for (const id of ['generation_prompt', 'markers_balanced', 'template_syntax_balanced', 'eos_id']) assert.ok(failed.includes(id), id);
});

test('prompt set fixture is valid and loader refuses hostile sets', async () => {
  const prompts = await S.loadPrompts();
  assert.equal(prompts.length, 12);
  const dir = tmp();
  const bad = (x) => { const f = path.join(dir, `p${Math.random()}.json`); fs.writeFileSync(f, JSON.stringify(x)); return S.loadPrompts(f); };
  const good = {id: 'a', prompt: 'p', property: 'english', params: {}};
  await assert.rejects(bad({schema: 'x', prompts: []}), /Invalid sanity prompt set/);
  await assert.rejects(bad({schema: 'localsutra.sanityprompts.v1', prompts: [{...good, property: 'eval'}]}), /Invalid sanity prompt entry/);
  await assert.rejects(bad({schema: 'localsutra.sanityprompts.v1', prompts: [good, good]}), /Invalid sanity prompt entry/);
  await assert.rejects(bad({schema: 'localsutra.sanityprompts.v1', prompts: [{...good, prompt: 'x'.repeat(501)}]}), /Invalid sanity prompt entry/);
  await assert.rejects(bad({schema: 'localsutra.sanityprompts.v1', prompts: [{...good, property: 'stop_token', params: {}}]}), /stop token/);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('full run with fake fetch: passes, deterministic, hashes only, seal, no output text stored', async () => {
  const calls = [];
  const r = await S.runSanity({model: 'tiny:q8', fetchFn: goodFetch({}, calls), inspectFn: async t => { assert.equal(t, 'ollama:tiny:q8'); return GOOD_INFO; }});
  assert.ok(verifySeal(r));
  assert.equal(r.schema, 'localsutra.sanity.v1');
  assert.equal(r.label, 'sanity, not a benchmark');
  assert.match(r.notice, /not a quality score/);
  assert.equal(r.verdict, 'sanity_pass');
  const m = r.models[0];
  assert.equal(m.passRate.passed, 12);
  assert.equal(m.determinism.status, 'deterministic');
  assert.equal(m.template.status, 'pass');
  assert.equal(calls.length, 24);
  assert.deepEqual(calls[0].body.options, {temperature: 0, seed: 42, num_predict: 64});
  assert.equal(calls.find(c => c.body.prompt.includes('STOP')).body.options.stop[0], 'STOP');
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/api/generate');
  assert.equal(calls[0].init.redirect, 'error');
  const text = JSON.stringify(r);
  for (const a of Object.values(ANSWERS)) if (a.length > 6) assert.ok(!text.includes(a), a);
  for (const p of Object.keys(ANSWERS)) assert.ok(!text.includes(p), 'prompt text is not stored');
  assert.match(m.results[0].promptSha256, /^[0-9a-f]{64}$/);
  assert.match(formats(r).html, /sanity, not a benchmark/);
  assert.equal(JSON.parse(JSON.stringify(r)).evidence.sha256, r.evidence.sha256);
});

test('failures and nondeterminism are flagged', async () => {
  let n = 0;
  const flaky = {'Name three fruits.': () => reply(`Apple ${n++}`)};
  const loops = {'Count from 1 to 5.': 'go go go go go go go go go go go go go go go go', 'Say hello and stop.': () => reply('hello hello', {done_reason: 'length'})};
  const r = await S.runSanity({model: 'm', fetchFn: goodFetch({...flaky, ...loops}), inspectFn: async () => GOOD_INFO});
  const m = r.models[0];
  assert.equal(m.determinism.status, 'nondeterministic');
  assert.deepEqual(m.determinism.differingPromptIds, ['english-list']);
  assert.ok(m.passRate.passed < 12);
  assert.equal(m.results.find(x => x.id === 'no-loop-count').passed, false);
  assert.equal(m.results.find(x => x.id === 'stops-hello').passed, false);
  assert.equal(r.verdict, 'sanity_warn');
});

test('broken template yields sanity_fail via the model file fixture; template-only mode contacts no runtime', async () => {
  const fetchFn = async () => { throw new Error('must not be called'); };
  const r = await S.runSanity({templateOnly: true, modelFile: BROKEN, fetchFn});
  assert.equal(r.verdict, 'sanity_fail');
  assert.equal(r.models[0].template.status, 'fail');
  assert.equal(r.models[0].generation.status, 'not_run');
  assert.equal(r.endpoint, null);
  assert.match(formats(r).md, /not a benchmark/);
  await assert.rejects(S.runSanity({templateOnly: true}), /needs --model-file/);
  const dir = tmp();
  const other = path.join(dir, 'x.json');
  fs.writeFileSync(other, '{"schema":"other"}');
  const o = await S.runSanity({templateOnly: true, modelFile: other});
  assert.equal(o.models[0].template.status, 'not_run');
  assert.equal(o.verdict, 'sanity_warn');
  fs.rmSync(dir, {recursive: true, force: true});
});

test('template not inspectable (gguf module absent or failing) is not_run, never invented', async () => {
  const r = await S.runSanity({model: 'm', fetchFn: goodFetch(), inspectFn: async () => { throw new Error('no such model'); }});
  assert.equal(r.models[0].template.status, 'not_run');
  assert.match(r.models[0].template.reason, /no such model/);
  const lazy = await S.runSanity({model: 'm', fetchFn: goodFetch()});
  assert.ok(['pass', 'warn', 'fail', 'not_run'].includes(lazy.models[0].template.status));
});

test('comparison of two models (for example two quantisations)', async () => {
  const q4 = {'Count from 1 to 5.': 'go go go go go go go go go go go go go go', 'Name three fruits.': 'Apple, pear and plum.', 'Reply with the number 42 and nothing else.': 'The answer is forty-two, which is a long answer'};
  const fetchFn = async (url, init) => {
    const b = JSON.parse(init.body);
    return goodFetch(b.model === 'm:q4' ? q4 : {})(url, init);
  };
  const r = await S.runSanity({model: 'm:q8', compare: 'm:q4', fetchFn, inspectFn: async () => GOOD_INFO});
  const c = r.comparison;
  assert.equal(c.status, 'ran');
  assert.equal(c.passRateA, 1);
  assert.ok(c.passRateB < 1);
  assert.ok(c.passRateGapPoints > 0);
  assert.ok(c.propertyAgreement < 1 && c.propertyAgreement > 0.5);
  assert.ok(c.outputFingerprintAgreement < 1);
  assert.ok(c.meanWordOverlap > 0 && c.meanWordOverlap < 1);
  assert.match(c.note, /not a quality score/);
  assert.equal(r.models.length, 2);
  assert.match(formats(r).md, /Pass-rate gap/);
  const same = await S.runSanity({model: 'a', compare: 'b', fetchFn: goodFetch(), inspectFn: async () => GOOD_INFO});
  assert.equal(same.comparison.outputFingerprintAgreement, 1);
  assert.equal(same.comparison.meanWordOverlap, 1);
});

test('runtime errors: unreachable, http error, bad json, bad payload, too large, loopback enforcement', async () => {
  const down = new TypeError('fetch failed');
  const r = await S.runSanity({model: 'm', fetchFn: async () => { throw down; }, inspectFn: async () => GOOD_INFO});
  assert.equal(r.models[0].generation.status, 'error');
  assert.equal(r.models[0].generation.failureCode, 'unreachable');
  assert.equal(r.models[0].passRate, null);
  assert.equal(r.models[0].determinism, null);
  assert.equal(r.verdict, 'sanity_fail');
  assert.ok(r.models[0].results.slice(1).every(x => x.status === 'not_run'));
  assert.match(formats(r).md, /not_run/);
  const cases = [
    () => new Response('no', {status: 500}),
    () => new Response('not json', {status: 200}),
    () => new Response(JSON.stringify({done: false, response: 'x'}), {status: 200}),
    () => new Response('x', {status: 200, headers: {'content-length': '99999999'}}),
    () => new Response('x'.repeat(400000), {status: 200})
  ];
  for (const make of cases) {
    const x = await S.runSanity({model: 'm', fetchFn: async () => make(), inspectFn: async () => GOOD_INFO});
    assert.equal(x.models[0].generation.status, 'error');
  }
  const noBody = await S.runSanity({model: 'm', fetchFn: async () => ({ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({response: 'a', done: true})}), inspectFn: async () => GOOD_INFO});
  assert.equal(noBody.models[0].generation.status, 'ran');
  const empty = await S.runSanity({model: 'm', fetchFn: async () => ({ok: true, status: 200, headers: new Headers()}), inspectFn: async () => GOOD_INFO});
  assert.equal(empty.models[0].generation.status, 'error');
  await assert.rejects(S.runSanity({model: 'm', endpoint: 'http://example.com:11434/'}), /loopback/);
  await assert.rejects(S.runSanity({model: 'm', endpoint: 'http://127.0.0.1:9999/'}), /allow-port/);
  const ok = await S.runSanity({model: 'm', endpoint: 'http://127.0.0.1:9999/', allowPort: true, fetchFn: goodFetch(), inspectFn: async () => GOOD_INFO});
  assert.equal(ok.endpoint, 'http://127.0.0.1:9999/api/generate');
  await assert.rejects(S.runSanity({}), /model name/);
  await assert.rejects(S.runSanity({model: 'a\nb'}), /model name/);
  await assert.rejects(S.runSanity({model: 'm', compare: ''}), /model name/);
  await assert.rejects(S.runSanity({model: 'm', modelFile: 'a\0b'}), /model file/);
  await assert.rejects(S.runSanity({model: 'm', timeoutMs: 5}), /timeoutMs/);
});

test('comparison with no shared prompts is not_run', async () => {
  const r = await S.runSanity({model: 'a', compare: 'b', fetchFn: async () => { throw new TypeError('fetch failed'); }, inspectFn: async () => GOOD_INFO});
  assert.equal(r.comparison.status, 'not_run');
  assert.match(formats(r).md, /No prompt ran on both/);
});

test('module source has no cloud or telemetry endpoints', () => {
  const src = fs.readFileSync(new URL('../packages/core/sanity.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /https?:\/\/(?!127\.0\.0\.1)/);
});

test('CLI: sanity end to end with template-only, usage and unsafe errors', async () => {
  const run = async (...args) => {
    const lines = [], orig = console.log;
    console.log = (...x) => lines.push(x.join(' '));
    try { await main(['sanity', '--json', ...args]); } finally { console.log = orig; }
    return JSON.parse(lines.join('\n'));
  };
  const prev = process.exitCode;
  const r = await run('--template-only', '--model-file', BROKEN);
  assert.equal(r.verdict, 'sanity_fail');
  assert.equal(process.exitCode, 1);
  process.exitCode = prev;
  await assert.rejects(run('--model', 'm', '--endpoint', 'http://example.com:11434/'), e => e.exitCode === 3);
  await assert.rejects(run('--template-only'), /needs --model-file/);
  await assert.rejects(run(), /model/);
  await assert.rejects(run('--model', 'm', '--timeout', '1'), /timeout/);
});
