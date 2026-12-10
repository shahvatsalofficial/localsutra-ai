// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {measureRuntime, confidenceInterval, placementOf, hardwareHasGpu, gpuFallbackFrom, parseMetrics, parseKeepAlive, fillerPrompt, streamLines, extractError, label, T95, METRIC_WHITELIST} from '../packages/core/measure.mjs';
import {verifySeal} from '../packages/core/util.mjs';
import {main} from '../packages/cli/index.mjs';
import plugin from '../packages/reporting/schemas/measure.mjs';
import {renderMarkdown, renderHtml} from '../packages/reporting/index.mjs';

const fx = name => fs.readFileSync(fileURLToPath(new URL(`../fixtures/runtime/${name}`, import.meta.url)), 'utf8');
const fxj = name => JSON.parse(fx(name));

// Streams text in small uneven chunks so line splitting across chunks is exercised.
const streamRes = (text, {status = 200, chunk = 37} = {}) => {
  const bytes = Buffer.from(text);
  return new Response(new ReadableStream({start(c) { for (let i = 0; i < bytes.length; i += chunk) c.enqueue(bytes.subarray(i, i + chunk)); c.close(); }}), {status});
};
const jres = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {'content-type': 'application/json'}});
const tick = (step = 10) => { let t = 0; return () => (t += step); };

// routes: {'GET /api/ps': (body)=>Response | fn}
function fakeFetch(routes, log = []) {
  return async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method ?? 'GET'} ${u.pathname}`;
    const body = init.body ? JSON.parse(init.body) : null;
    log.push({key, body, redirect: init.redirect, host: u.hostname});
    const r = routes[key];
    if (!r) return jres({error: 'not found'}, 404);
    return typeof r === 'function' ? r(body, log) : r;
  };
}
const ollamaRoutes = (ps, extra = {}) => ({
  'GET /api/version': () => jres(fxj('ollama-version.json')),
  'POST /api/show': () => jres(fxj('ollama-show.json')),
  'GET /api/ps': () => jres(ps),
  'POST /api/generate': body => (body.stream === false ? jres({done: true}) : streamRes(fx('ollama-generate.ndjson'))),
  ...extra
});
const base = {runtime: 'ollama', model: 'llama3.2:3b', clock: tick(), now: () => '2026-01-01T00:00:00Z'};

test('ollama gpu fixture: separates load, prefill, decode with labels', async () => {
  const log = [];
  const r = await measureRuntime({...base, runs: 3, fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json')), log)});
  assert.equal(r.schema, 'localsutra.measure.v1');
  assert.ok(verifySeal(r));
  assert.equal(r.placement, 'gpu');
  assert.equal(r.gpuFallback.detected, false);
  assert.equal(r.version.value, '0.5.7');
  assert.equal(r.version.label, 'runtime-reported');
  assert.equal(r.model.details.quantisation, 'Q4_K_M');
  assert.equal(r.model.details.trainedContextLength.value, 131072);
  const run = r.runs[0];
  assert.equal(run.loadMs.value, 1200);
  assert.equal(run.loadMs.label, 'runtime-reported');
  assert.equal(run.prefillMs.value, 150);
  assert.equal(run.promptTokens.value, 24);
  assert.equal(run.prefillTokensPerSecond.value, 160);
  assert.equal(run.decodeTokens.value, 40);
  assert.equal(run.decodeMs.value, 1000);
  assert.equal(run.decodeTokensPerSecond.value, 40);
  assert.equal(run.totalMs.value, 2500);
  assert.equal(run.firstTokenMs.label, 'measured');
  assert.ok(run.firstTokenMs.value > 0);
  assert.equal(r.phases.load.ms.mean, 1200);
  assert.equal(r.phases.prefill.tokensPerSecond.mean, 160);
  assert.equal(r.phases.decode.tokensPerSecond.mean, 40);
  assert.equal(r.phases.firstToken.ms.label, 'measured');
  assert.equal(r.ci.decodeTokensPerSecond.interval, 'ci95_t');
  assert.equal(r.ci.decodeTokensPerSecond.stdev, 0);
  assert.ok(log.every(l => l.redirect === 'error' && l.host === '127.0.0.1'));
  // No prompt/output text anywhere
  const s = JSON.stringify(r);
  assert.ok(!s.includes('count from one') && !s.includes(', two'));
  assert.match(r.promptHash, /^[0-9a-f]{64}$/);
});

test('ACCEPTANCE: size_vram 0 is detected as silent CPU fallback when a GPU is expected', async () => {
  const r = await measureRuntime({...base, runs: 1, expectGpu: true, fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-cpu.json')))});
  assert.equal(r.placement, 'cpu_only');
  assert.equal(r.gpuFallback.detected, true);
  assert.match(r.gpuFallback.reason, /CPU only/);
  assert.ok(r.warnings.some(w => /Silent CPU fallback/.test(w)));
});

test('cpu_only with a GPU in the hardware profile is flagged; without any expectation it is null; hardware without GPU is false', async () => {
  const f = fakeFetch(ollamaRoutes(fxj('ollama-ps-cpu.json')));
  const hw = {profile: {gpu: {status: 'detected', devices: [{name: 'x'}]}}};
  assert.equal((await measureRuntime({...base, runs: 1, hardware: hw, fetchFn: f})).gpuFallback.detected, true);
  const unknown = await measureRuntime({...base, runs: 1, fetchFn: f});
  assert.equal(unknown.gpuFallback.detected, null);
  assert.match(unknown.gpuFallback.reason, /--expect-gpu/);
  assert.equal((await measureRuntime({...base, runs: 1, hardware: {profile: {gpu: {status: 'none'}}}, fetchFn: f})).gpuFallback.detected, false);
});

test('partial offload is partial_cpu and flagged', async () => {
  const r = await measureRuntime({...base, runs: 1, expectGpu: true, fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-partial.json')))});
  assert.equal(r.placement, 'partial_cpu');
  assert.equal(r.gpuFallback.detected, true);
  assert.equal(r.model.placementDetail.sizeVramBytes.value, 1800000000);
});

test('placementOf boundaries and hostile entries', () => {
  assert.equal(placementOf({size: 100, size_vram: 99}), 'gpu');
  assert.equal(placementOf({size: 100, size_vram: 98}), 'partial_cpu');
  assert.equal(placementOf({size: 100, size_vram: 0}), 'cpu_only');
  for (const bad of [null, {}, {size: 0, size_vram: 0}, {size: 'x', size_vram: 1}, {size: 100}, {size: -1, size_vram: 1}, {size: 100, size_vram: NaN}]) assert.equal(placementOf(bad), 'unknown');
});

test('hardwareHasGpu variants', () => {
  assert.equal(hardwareHasGpu(null), null);
  assert.equal(hardwareHasGpu({gpu: {status: 'detected'}}), true);
  assert.equal(hardwareHasGpu({gpu: {devices: [{}]}}), true);
  assert.equal(hardwareHasGpu({gpu: {status: 'absent'}}), false);
  assert.equal(hardwareHasGpu({gpu: {status: 'unknown'}}), null);
});

test('sweep: sets num_ctx per point and catches fallback at larger context', async () => {
  const log = [];
  let n = 0;
  const routes = ollamaRoutes(null, {'GET /api/ps': () => jres(++n <= 1 ? fxj('ollama-ps-gpu.json') : fxj('ollama-ps-partial.json'))});
  const r = await measureRuntime({...base, runs: 1, sweep: true, fetchFn: fakeFetch(routes, log)});
  assert.deepEqual(r.sweep.map(s => s.numCtx), [1024, 4096, 8192, 16384]);
  const sent = log.filter(l => l.key === 'POST /api/generate').map(l => l.body.options.num_ctx);
  assert.deepEqual(sent, [undefined, 1024, 4096, 8192, 16384]);
  assert.ok(r.sweep.every(s => /^[0-9a-f]{64}$/.test(s.promptHash)));
  assert.equal(r.placement, 'gpu');
  assert.equal(r.gpuFallback.detected, null);
  n = 0;
  const f = await measureRuntime({...base, runs: 1, sweep: true, expectGpu: true, fetchFn: fakeFetch(routes, log)});
  assert.equal(f.gpuFallback.detected, true);
  assert.match(f.gpuFallback.reason, /num_ctx/);
});

test('cold runs unload with keep_alive 0 before every run; keep_alive passthrough', async () => {
  const log = [];
  await measureRuntime({...base, runs: 2, cold: true, fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json')), log)});
  const gens = log.filter(l => l.key === 'POST /api/generate').map(l => l.body);
  assert.deepEqual(gens.map(g => g.keep_alive), [0, '5m', 0, '5m']);
  assert.equal(gens[0].stream, false);
  assert.equal(gens[1].stream, true);
  const log2 = [];
  const r = await measureRuntime({...base, runs: 1, keepAlive: '10m', fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json')), log2)});
  assert.equal(log2.find(l => l.body?.stream === true).body.keep_alive, '10m');
  assert.equal(r.keepAlive, '10m');
  assert.equal(r.runs[0].loadState, 'unspecified');
  assert.equal(parseKeepAlive('0'), 0);
  assert.equal(parseKeepAlive('-1'), -1);
  assert.equal(parseKeepAlive(''), undefined);
  assert.throws(() => parseKeepAlive('forever'), /keepAlive/);
  assert.throws(() => parseKeepAlive('5m; rm'), /keepAlive/);
});

test('unload failure and model missing from /api/ps are warnings, not crashes', async () => {
  const routes = ollamaRoutes({models: []}, {'POST /api/generate': body => (body.stream === false ? jres({error: 'boom'}, 500) : streamRes(fx('ollama-generate.ndjson')))});
  const r = await measureRuntime({...base, runs: 1, cold: true, fetchFn: fakeFetch(routes)});
  assert.equal(r.placement, 'unknown');
  assert.equal(r.gpuFallback.detected, null);
  assert.ok(r.warnings.some(w => /unload before/.test(w) && /boom/.test(w)));
  assert.ok(r.warnings.some(w => /not listed in \/api\/ps/.test(w)));
});

test('errors from the body are recorded as cleaned text (http and mid-stream)', async () => {
  const routes = ollamaRoutes(fxj('ollama-ps-gpu.json'), {
    'GET /api/version': () => jres({error: 'x'}, 500),
    'POST /api/show': () => jres({error: "model 'nope' not found"}, 404),
    'POST /api/generate': () => jres({error: "model 'nope' not found\u0007\nsecond"}, 404)
  });
  const r = await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(routes)});
  assert.equal(r.runs[0].error.code, 'http_error');
  assert.match(r.runs[0].error.detail, /model 'nope' not found/);
  assert.ok(!/[\u0007\n]/.test(r.runs[0].error.detail));
  assert.ok(r.warnings.some(w => /api\/show failed/.test(w)) && r.warnings.some(w => /api\/version failed/.test(w)));
  assert.equal(r.version.value, null);
  assert.ok(r.warnings.some(w => /1 of 1 runs failed/.test(w)));
  const mid = ollamaRoutes(fxj('ollama-ps-gpu.json'), {'POST /api/generate': () => streamRes('{"response":"a","done":false}\n{"error":"out of memory"}\n')});
  const m = await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(mid)});
  assert.deepEqual(m.runs[0].error, {code: 'runtime_error', detail: 'out of memory'});
  assert.equal(m.ci.decodeTokensPerSecond.interval, 'no_samples');
});

test('garbage and truncated streams are total', async () => {
  const garbage = ollamaRoutes(fxj('ollama-ps-gpu.json'), {'POST /api/generate': () => streamRes('not json\n{{{\n\u0000\u0001\n[1,2]\n"str"\n')});
  const r = await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(garbage)});
  assert.equal(r.runs[0].error.code, 'invalid_payload');
  const noBody = ollamaRoutes(fxj('ollama-ps-gpu.json'), {'POST /api/generate': () => new Response(null, {status: 200})});
  assert.equal((await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(noBody)})).runs[0].error.code, 'invalid_payload');
  // hostile numbers never become measurements
  const hostile = ollamaRoutes(fxj('ollama-ps-gpu.json'), {'POST /api/generate': () => streamRes('{"response":"a","done":true,"eval_count":-5,"eval_duration":"x","load_duration":1e30,"prompt_eval_count":null}\n')});
  const h = await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(hostile)});
  assert.equal(h.runs[0].decodeTokensPerSecond.value, null);
  assert.equal(h.runs[0].decodeTokensPerSecond.label, 'unknown');
  assert.equal(h.runs[0].loadMs.value, null);
});

test('bounded: oversized line, stream, content-length and line count are refused', async () => {
  await assert.rejects(streamLines(streamRes('x'.repeat(5000)), () => {}, {maxLine: 1000}), /too large/);
  await assert.rejects(streamLines(streamRes('a\n'.repeat(5000)), () => {}, {maxBytes: 1000}), /too large/);
  await assert.rejects(streamLines(streamRes('a\n'.repeat(50)), () => {}, {maxLines: 10}), /too large/);
  await assert.rejects(streamLines(new Response('x', {headers: {'content-length': '99999999'}}), () => {}), /too large/);
  assert.equal(await streamLines(new Response(null), () => {}), 0);
  const seen = [];
  await streamLines(streamRes('a\r\n\r\nb'), l => seen.push(l));
  assert.deepEqual(seen, ['a', 'b']);
  const huge = ollamaRoutes(fxj('ollama-ps-gpu.json'), {'POST /api/generate': () => streamRes('x'.repeat(3000), {chunk: 2000})});
  const r = await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(huge)});
  assert.ok(r.runs[0].error);
  const big = ollamaRoutes(fxj('ollama-ps-gpu.json'), {'GET /api/ps': () => new Response('x', {headers: {'content-length': '99999999'}})});
  const b = await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(big)});
  assert.equal(b.placement, 'unknown');
});

test('network failure, timeout and redirect map to stable codes', async () => {
  const f = async () => { throw new TypeError('fetch failed', {cause: {code: 'ECONNREFUSED'}}); };
  const r = await measureRuntime({...base, runs: 1, fetchFn: f});
  assert.equal(r.runs[0].error.code, 'unreachable');
  const red = async () => { throw new TypeError('fetch failed', {cause: new Error('unexpected redirect')}); };
  assert.equal((await measureRuntime({...base, runs: 1, fetchFn: red})).runs[0].error.code, 'redirect_refused');
  const odd = async () => { throw new Error('weird failure sk-abcdefghijklmnopqrstuvwxyz123456'); };
  const o = await measureRuntime({...base, runs: 1, fetchFn: odd});
  assert.equal(o.runs[0].error.code, 'error');
  assert.ok(!o.runs[0].error.detail.includes('abcdefghijklmnopqrstuvwxyz123456'));
});

test('confidence interval: t-table, n<3 is not faked', () => {
  assert.equal(T95.length, 30);
  assert.equal(confidenceInterval([], 'measured').interval, 'no_samples');
  const one = confidenceInterval([5], 'measured');
  assert.equal(one.interval, 'interval_not_reliable');
  assert.equal(one.low, undefined);
  assert.equal(confidenceInterval([5, 7], 'measured').interval, 'interval_not_reliable');
  const c = confidenceInterval([10, 12, 14], 'runtime-reported');
  assert.equal(c.mean, 12);
  assert.equal(c.stdev, 2);
  assert.equal(c.tCritical, 4.303);
  assert.ok(Math.abs(c.low - (12 - 4.303 * 2 / Math.sqrt(3))) < 1e-9);
  assert.ok(Math.abs(c.high - (12 + 4.303 * 2 / Math.sqrt(3))) < 1e-9);
  const many = confidenceInterval(Array.from({length: 20}, (_, i) => i), 'measured');
  assert.equal(many.tCritical, 2.093);
  assert.equal(confidenceInterval([1, NaN, Infinity, -1, 'x', 4, 5, 6], 'measured').n, 4);
  assert.equal(confidenceInterval(undefined, 'measured').n, 0);
  const r = confidenceInterval(Array.from({length: 40}, (_, i) => i), 'measured');
  assert.equal(r.tCritical, 2.042);
});

test('two-run report warns interval_not_reliable', async () => {
  const r = await measureRuntime({...base, runs: 2, fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json')))});
  assert.equal(r.ci.decodeTokensPerSecond.interval, 'interval_not_reliable');
  assert.ok(r.warnings.some(w => /interval_not_reliable/.test(w)));
});

// ---------- llama.cpp ----------
const llamaRoutes = (extra = {}) => ({
  'GET /props': () => jres(fxj('llama-props.json')),
  'GET /slots': () => new Response(fx('llama-slots.json')),
  'GET /metrics': () => new Response(fx('llama-metrics.txt')),
  'POST /completion': () => streamRes(fx('llama-completion.sse')),
  ...extra
});
const llamaBase = {runtime: 'llama', model: 'sample', clock: tick(), now: () => 'x'};

test('llama.cpp: props, slots, whitelisted metrics and /completion timings', async () => {
  const r = await measureRuntime({...llamaBase, runs: 3, sweep: true, fetchFn: fakeFetch(llamaRoutes())});
  assert.equal(r.runtime, 'llama');
  assert.equal(r.version.value, 'b4000-sample');
  assert.equal(r.server.totalSlots.value, 1);
  assert.equal(r.server.slots.count, 1);
  assert.equal(r.server.nCtx.value, 8192);
  assert.equal(r.runs[0].prefillTokensPerSecond.value, 200);
  assert.equal(r.runs[0].decodeTokensPerSecond.value, 50);
  assert.equal(r.runs[0].decodeTokensPerSecond.label, 'runtime-reported');
  assert.equal(r.runs[0].loadMs.value, null);
  assert.equal(r.runs[0].totalMs.value, 920);
  assert.equal(r.placement, 'unknown');
  assert.equal(r.gpuFallback.detected, null);
  assert.deepEqual(Object.keys(r.server.metrics.whitelist).sort(), ['llamacpp:kv_cache_usage_ratio', 'llamacpp:predicted_tokens_seconds', 'llamacpp:prompt_tokens_total', 'llamacpp:tokens_predicted_total']);
  assert.ok(!JSON.stringify(r).includes('secret_metric'));
  assert.equal(r.sweep.find(s => s.numCtx === 16384).skipped.includes('n_ctx'), true);
  assert.equal(r.sweep.find(s => s.numCtx === 4096).decodeTokens.value, 40);
});

test('llama.cpp: disabled /metrics, bad props, derived rates, errors', async () => {
  const routes = llamaRoutes({
    'GET /props': () => jres({error: 'nope'}, 500), 'GET /slots': () => jres({error: 'slots disabled'}, 501), 'GET /metrics': () => jres({error: 'metrics disabled'}, 501),
    'POST /completion': () => streamRes('data: {"content":"a"}\n\ndata: {"stop":true,"timings":{"prompt_n":10,"prompt_ms":100,"predicted_n":20,"predicted_ms":400}}\n')
  });
  const r = await measureRuntime({...llamaBase, runs: 1, sweep: true, fetchFn: fakeFetch(routes)});
  assert.equal(r.runs[0].prefillTokensPerSecond.value, 100);
  assert.equal(r.runs[0].decodeTokensPerSecond.value, 50);
  assert.equal(r.version.value, null);
  assert.equal(r.server.slots.count, null);
  assert.equal(r.sweep.length, 4);
  assert.ok(r.warnings.some(w => /\/metrics unavailable/.test(w)) && r.warnings.some(w => /\/props failed/.test(w)));
  const bad = llamaRoutes({'GET /slots': () => new Response('[[['), 'POST /completion': () => jres({error: {message: 'slot busy'}}, 503)});
  const e = await measureRuntime({...llamaBase, runs: 1, sweep: true, fetchFn: fakeFetch(bad)});
  assert.equal(e.runs[0].error.detail, 'slot busy');
  assert.equal(e.server.slots.note, 'bad /slots payload');
  const sse = llamaRoutes({'POST /completion': () => streamRes('data: {"content":"a"}\ndata: {"error":"kv full"}\n')});
  assert.equal((await measureRuntime({...llamaBase, runs: 1, fetchFn: fakeFetch(sse)})).runs[0].error.code, 'runtime_error');
  const none = llamaRoutes({'POST /completion': () => streamRes('data: {"content":"a"}\n')});
  assert.equal((await measureRuntime({...llamaBase, runs: 1, fetchFn: fakeFetch(none)})).runs[0].error.code, 'invalid_payload');
});

test('parseMetrics whitelist only', () => {
  const m = parseMetrics('# HELP x\nllamacpp:n_decode_total 5\nllamacpp:kv_cache_tokens{a="b"} 7\nevil 1\nllamacpp:requests_deferred NaN\nllamacpp:requests_processing 1e99\n');
  assert.deepEqual(m, {'llamacpp:n_decode_total': 5, 'llamacpp:kv_cache_tokens': 7});
  assert.deepEqual(parseMetrics(null), {});
  assert.ok(METRIC_WHITELIST.length > 5);
});

// ---------- OpenAI-compatible ----------
const oaRoutes = (extra = {}) => ({'GET /v1/models': () => jres(fxj('openai-models.json')), 'POST /v1/completions': () => streamRes(fx('openai-completions.sse')), ...extra});
const oaBase = {runtime: 'openai', model: 'sample-model', clock: tick(), now: () => 'x'};

test('openai-compatible: TTFT measured, tokens from usage, no prefill/placement claims', async () => {
  const r = await measureRuntime({...oaBase, runs: 3, sweep: true, fetchFn: fakeFetch(oaRoutes())});
  const run = r.runs[0];
  assert.equal(run.decodeTokens.value, 30);
  assert.equal(run.decodeTokens.label, 'runtime-reported');
  assert.equal(run.promptTokens.value, 12);
  assert.equal(run.firstTokenMs.label, 'measured');
  assert.ok(run.decodeTokensPerSecond.value > 0);
  assert.equal(run.decodeTokensPerSecond.label, 'measured');
  assert.equal(run.prefillMs.value, null);
  assert.equal(r.placement, 'unknown');
  assert.equal(r.server.modelsListed, 1);
  assert.equal(r.warnings.filter(w => /not in \/v1\/models/.test(w)).length, 0);
  assert.equal(r.sweep.length, 4);
});

test('openai-compatible: without usage tokens are estimated chunk counts; unknown model warns; errors recorded', async () => {
  const noUsage = oaRoutes({'POST /v1/completions': () => streamRes('data: {"choices":[{"text":"a"}]}\n\ndata: {"choices":[{"delta":{"content":"b"}}]}\n\ndata: [DONE]\n')});
  const r = await measureRuntime({...oaBase, model: 'other', runs: 1, fetchFn: fakeFetch(noUsage)});
  assert.equal(r.runs[0].decodeTokens.label, 'estimated');
  assert.equal(r.runs[0].decodeTokens.value, 2);
  assert.ok(r.warnings.some(w => /not in \/v1\/models/.test(w)));
  const single = oaRoutes({'POST /v1/completions': () => streamRes('data: {"choices":[{"text":"a"}]}\n')});
  assert.equal((await measureRuntime({...oaBase, runs: 1, fetchFn: fakeFetch(single)})).runs[0].decodeTokensPerSecond.value, null);
  const err = oaRoutes({'GET /v1/models': () => jres({error: {message: 'no auth'}}, 401), 'POST /v1/completions': () => jres({error: {message: 'model missing'}}, 404)});
  const e = await measureRuntime({...oaBase, runs: 1, fetchFn: fakeFetch(err)});
  assert.equal(e.runs[0].error.detail, 'model missing');
  assert.ok(e.warnings.some(w => /v1\/models failed/.test(w)));
  const empty = oaRoutes({'POST /v1/completions': () => streamRes('data: [DONE]\n\ndata: garbage\n:comment\n'), 'GET /v1/models': () => jres({data: 'x'})});
  assert.equal((await measureRuntime({...oaBase, runs: 1, fetchFn: fakeFetch(empty)})).runs[0].error.code, 'invalid_payload');
  const mid = oaRoutes({'POST /v1/completions': () => streamRes('data: {"error":{"message":"overloaded"}}\n')});
  assert.equal((await measureRuntime({...oaBase, runs: 1, fetchFn: fakeFetch(mid)})).runs[0].error.detail, 'overloaded');
});

// ---------- validation ----------
test('input validation and loopback policy', async () => {
  const ff = fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json')));
  const bad = [
    [{runtime: 'x'}, /runtime must be/], [{model: ''}, /Model name required/], [{model: 'a\nb'}, /Model name/], [{model: 'm'.repeat(200)}, /Model name/], [{prompt: ''}, /Prompt/], [{prompt: 'x'.repeat(2001)}, /Prompt/],
    [{runs: 0}, /runs/], [{runs: 21}, /runs/], [{numPredict: 0}, /numPredict/], [{timeoutMs: 5}, /timeoutMs/], [{sweepSizes: []}, /sweepSizes/], [{sweepSizes: [10]}, /sweepSizes/], [{sweepSizes: [1.5]}, /sweepSizes/],
    [{fetchFn: 1}, /functions/], [{expectGpu: 'yes'}, /expectGpu/], [{keepAlive: 'x'}, /keepAlive/],
    [{endpoint: 'http://10.0.0.5:11434/'}, /Non-loopback/], [{endpoint: 'https://127.0.0.1:11434/'}, /http/], [{endpoint: 'http://127.0.0.1:9999/'}, /allow-list/], [{endpoint: 'http://127.0.0.1:11434/x?y=1'}, /bare loopback/], [{endpoint: 'nonsense'}, /Invalid runtime endpoint/]
  ];
  for (const [patch, re] of bad) await assert.rejects(measureRuntime({...base, fetchFn: ff, ...patch}), re, JSON.stringify(patch));
  await assert.rejects(measureRuntime({fetchFn: ff}), /runtime must be/);
  const ok = await measureRuntime({...base, runs: 1, endpoint: 'http://127.0.0.1:9999/', allowPort: true, fetchFn: ff});
  assert.equal(ok.endpoint, 'http://127.0.0.1:9999/');
});

test('helpers: filler prompt deterministic and sized, extractError, label, gpuFallbackFrom', () => {
  assert.equal(fillerPrompt(1024), fillerPrompt(1024));
  assert.notEqual(fillerPrompt(1024), fillerPrompt(4096));
  assert.ok(fillerPrompt(16384).length < 200000);
  assert.ok(fillerPrompt(0).length > 10);
  assert.equal(extractError('{"error":"a\\nb"}'), 'a b');
  assert.equal(extractError('{"message":"m"}'), 'm');
  assert.equal(extractError('<html>bad</html>'), '<html>bad</html>');
  assert.equal(extractError(''), 'no error text');
  assert.equal(extractError('[1]'), '[1]');
  assert.deepEqual(label(NaN, 'measured'), {value: null, label: 'unknown'});
  assert.equal(gpuFallbackFrom([], {}).detected, null);
  assert.equal(gpuFallbackFrom([{where: 'a', placement: 'cpu_only'}, {where: 'b', placement: 'partial_cpu'}], {expectGpu: true}).reason.includes('at a'), true);
});

// ---------- reporting + CLI ----------
test('report plugin renders every label and the verdict', async () => {
  const r = await measureRuntime({...base, runs: 3, sweep: true, expectGpu: true, fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-cpu.json')))});
  const md = renderMarkdown(r);
  assert.match(md, /Verdict: fail/);
  assert.match(md, /runtime-reported/);
  assert.match(md, /measured/);
  assert.match(md, /Context sweep/);
  assert.match(renderHtml(r), /Runtime Measurement/);
  const lr = await measureRuntime({...llamaBase, runs: 1, sweep: true, fetchFn: fakeFetch(llamaRoutes())});
  assert.match(renderMarkdown(lr), /llamacpp:prompt_tokens_total/);
  assert.match(renderMarkdown(lr), /skipped|n_ctx is 8192/);
  const one = await measureRuntime({...base, runs: 1, fetchFn: fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json'), {'POST /api/generate': () => jres({error: 'bad'}, 500)}))});
  assert.match(renderMarkdown(one), /http_error: bad/);
  assert.match(renderMarkdown(one), /unknown/);
  assert.equal(plugin.schema, 'localsutra.measure.v1');
  const blocks = plugin.blocks({runs: [], phases: {}, limitations: [], gpuFallback: {detected: false}});
  assert.equal(blocks[0].v, 'pass');
});

async function cli(args, fetchFn) {
  const logs = [];
  const orig = [console.log, globalThis.fetch, process.exitCode];
  console.log = (...a) => logs.push(a.join(' '));
  globalThis.fetch = fetchFn;
  process.exitCode = 0;
  let code;
  try { await main(args); } catch (e) { code = e; } finally { [console.log, globalThis.fetch] = orig; }
  const exit = process.exitCode;
  process.exitCode = orig[2];
  return {logs: logs.join('\n'), exit, err: code};
}

test('CLI: refuses without --model, rejects bad runtime, blocks non-loopback', async () => {
  const f = fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json')));
  for (const args of [['measure', '--runtime', 'ollama'], ['measure', '--runtime', 'bogus', '--model', 'm'], ['measure', '--model', 'm', '--runs', '99'], ['measure', '--model', 'm', '--endpoint', 'http://8.8.8.8:11434/']]) {
    const r = await cli(args, f);
    assert.ok(r.err || r.exit !== 0, args.join(' '));
  }
});

test('CLI: end to end json, fallback sets exit code 1', async () => {
  const f = fakeFetch(ollamaRoutes(fxj('ollama-ps-cpu.json')));
  const r = await cli(['measure', '--runtime', 'ollama', '--model', 'llama3.2:3b', '--runs', '1', '--expect-gpu', '--json', '--quiet'], f);
  assert.equal(r.err, undefined);
  assert.equal(r.exit, 1);
  const rep = JSON.parse(r.logs.slice(r.logs.indexOf('{')));
  assert.equal(rep.schema, 'localsutra.measure.v1');
  assert.equal(rep.gpuFallback.detected, true);
  assert.ok(verifySeal(rep));
  const ok = await cli(['measure', '--runtime', 'ollama', '--model', 'llama3.2:3b', '--runs', '1', '--expect-gpu', '--json'], fakeFetch(ollamaRoutes(fxj('ollama-ps-gpu.json'))));
  assert.equal(ok.exit, 0);
  const dead = await cli(['measure', '--runtime', 'ollama', '--model', 'm', '--runs', '1', '--expect-gpu', '--json'], async () => { throw new TypeError('fetch failed'); });
  assert.equal(dead.exit, 1);
});
