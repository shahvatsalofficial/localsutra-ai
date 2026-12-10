// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Sample reports of every schema for the evidence contract test. Built only from injected fakes and fixtures: no host probe, no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {seal, hash} from '../packages/core/util.mjs';
import {profileHost, fitModel, fitCatalog} from '../packages/core/hardware.mjs';
import {probeRuntime, inferOllama} from '../packages/core/runtime.mjs';
import {privacyAudit} from '../packages/core/privacy.mjs';
import {benchmark, compare} from '../packages/core/bench.mjs';
import {inspectModel, exactFit, GGML_TYPES} from '../packages/core/gguf.mjs';
import {predictSpeed, speedReport, applyCalibration, recordCalibration, predictedVsMeasured, gpuBandwidth} from '../packages/core/speed.mjs';
import {measureRuntime} from '../packages/core/measure.mjs';
import {diagnose} from '../packages/core/diagnose.mjs';
import {loadCatalog, recommend, whatsNew} from '../packages/core/recommend.mjs';
import {buildWhatIfReport} from '../packages/core/whatif.mjs';
import {costReport} from '../packages/core/cost.mjs';
import {fleetMerge} from '../packages/core/fleet.mjs';
import {policyCheckReport} from '../packages/core/policy.mjs';
import {scanRepo} from '../packages/core/scan.mjs';
import {recordReport, buildHistoryReport, compareReports, summariseReport, initHistory} from '../packages/core/history.mjs';
import {runSanity} from '../packages/core/sanity.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fxText = (...p) => fs.readFileSync(path.join(ROOT, 'fixtures', ...p), 'utf8');
const fxj = (...p) => JSON.parse(fxText(...p));

// ---- hardware ----
const sys = (ram, free, cpu = 'Example CPU', platform = 'linux', arch = 'x64') => ({platform: () => platform, arch: () => arch, totalmem: () => ram, freemem: () => free, cpus: () => [{model: cpu}, {}], release: () => '6.8.0'});
const disk = () => ({freeBytes: 100e9});
export const hardware = ({ram = 16e9, free = 8e9, gpu = null, tools = [], cpu} = {}) => profileHost({
  system: sys(ram, free, cpu), commands: n => tools.includes(n) || (gpu !== null && n === 'nvidia-smi'),
  exec: () => `${gpu?.name ?? 'RTX Test'}, ${gpu?.mb ?? 8192}, ${gpu?.freeMb ?? 7000}, 551.23\n`, disk
});
const unknownDisk = () => { throw new Error('no disk'); };

// ---- fake runtime transport ----
const jres = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {'content-type': 'application/json'}});
const streamRes = text => new Response(new ReadableStream({start(c) { c.enqueue(Buffer.from(text)); c.close(); }}), {status: 200});
const tick = (step = 10) => { let t = 0; return () => (t += step); };
function fakeFetch(routes) {
  return async (url, init = {}) => {
    const key = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
    const r = routes[key];
    if (!r) return jres({error: 'not found'}, 404);
    return typeof r === 'function' ? r(init.body ? JSON.parse(init.body) : null) : r;
  };
}
const ollamaRoutes = ps => ({
  'GET /api/version': () => jres(fxj('runtime', 'ollama-version.json')),
  'POST /api/show': () => jres(fxj('runtime', 'ollama-show.json')),
  'GET /api/ps': () => jres(ps),
  'POST /api/generate': body => (body.stream === false ? jres({done: true}) : streamRes(fxText('runtime', 'ollama-generate.ndjson')))
});
const llamaRoutes = () => ({
  'GET /props': () => jres(fxj('runtime', 'llama-props.json')), 'GET /slots': () => new Response(fxText('runtime', 'llama-slots.json')),
  'GET /metrics': () => new Response(fxText('runtime', 'llama-metrics.txt')), 'POST /completion': () => streamRes(fxText('runtime', 'llama-completion.sse'))
});

// ---- tiny GGUF writer (header only) ----
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const gstr = s => { const d = Buffer.from(s, 'utf8'); return Buffer.concat([u64(d.length), d]); };
function ggufFile(kv, tensors) {
  const parts = [Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(kv.length)];
  for (const [k, t, v] of kv) {
    parts.push(gstr(k));
    if (t === 'str') parts.push(u32(8), gstr(v));
    else if (t === 'arr:str') parts.push(u32(9), u32(8), u64(v.length), ...v.map(gstr));
    else parts.push(u32(4), u32(v));
  }
  let off = 0;
  for (const t of tensors) {
    parts.push(gstr(t.name), u32(t.dims.length), ...t.dims.map(u64), u32(t.type), u64(off));
    const spec = GGML_TYPES[t.type];
    off = Math.ceil((off + t.dims.reduce((a, d) => a * d, 1) / spec[1] * spec[2]) / 32) * 32;
  }
  return Buffer.concat(parts);
}
const GGUF_DENSE = {
  kv: [['general.architecture', 'str', 'llama'], ['general.name', 'str', 'sample'], ['general.file_type', 'u32', 15], ['llama.block_count', 'u32', 32], ['llama.embedding_length', 'u32', 4096], ['llama.attention.head_count', 'u32', 32], ['llama.attention.head_count_kv', 'u32', 8], ['llama.context_length', 'u32', 8192], ['llama.feed_forward_length', 'u32', 14336],
    ['tokenizer.ggml.model', 'str', 'gpt2'], ['tokenizer.ggml.tokens', 'arr:str', ['a', 'b', 'c']], ['tokenizer.ggml.bos_token_id', 'u32', 1], ['tokenizer.ggml.eos_token_id', 'u32', 2], ['tokenizer.chat_template', 'str', '{{ x }}']],
  tensors: [{name: 'token_embd.weight', dims: [4096, 1000], type: 8}, {name: 'blk.0.attn_q.weight', dims: [4096, 4096], type: 12}, {name: 'output.weight', dims: [4096, 1000], type: 1}]
};
const GGUF_MOE = {
  kv: [['general.architecture', 'str', 'mixtral'], ['mixtral.block_count', 'u32', 2], ['mixtral.embedding_length', 'u32', 256], ['mixtral.attention.head_count', 'u32', 4], ['mixtral.attention.head_count_kv', 'u32', 2], ['mixtral.expert_count', 'u32', 8], ['mixtral.expert_used_count', 'u32', 2], ['mixtral.context_length', 'u32', 32768]],
  tensors: [{name: 'blk.0.attn_q.weight', dims: [256, 256], type: 1}, {name: 'blk.0.ffn_gate_exps.weight', dims: [256, 512, 8], type: 8}, {name: 'blk.0.ffn_down_exps.weight', dims: [512, 256, 8], type: 2}]
};
const ANSWERS = {
  'Name three fruits.': 'Apple, banana and orange.', 'Reply with only this JSON object and nothing else: {"ok": true}': '```json\n{"ok": true}\n```',
  'Reply with only a JSON array of the numbers 1, 2 and 3 and nothing else.': '[1, 2, 3]', 'Answer with one word: what colour is the sky on a clear day?': 'Blue',
  'Answer with one word: what is the capital of France?': 'Paris', 'Say hello and stop.': 'Hello!', 'Write one short sentence about rain.': 'Rain falls softly on the roof.',
  'Count from 1 to 5.': '1, 2, 3, 4, 5.', 'Write two sentences about the sea.': 'The sea is wide. Waves roll in.', 'Write the word BANANA in capital letters and nothing else.': 'BANANA',
  'Reply with the number 42 and nothing else.': '42', 'Repeat exactly this text: alpha beta STOP gamma delta': 'alpha beta '
};
const GOOD_TEMPLATE = '{% for m in messages %}<|im_start|>{{ m.role }}\n{{ m.content }}<|im_end|>\n{% endfor %}<|im_start|>assistant\n';

// Returns {schema: [report, ...]} (minimal sample first, richer ones after).
export async function buildSamples() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-evid-'));
  const out = {};
  const add = (r, rich = false) => { (out[r.schema] ??= []).push(r); return r; };
  try {
    // hardware: minimal (no GPU), rich (NVIDIA extended), unknown disk
    const hwMin = add(hardware());
    const hwGpu = add(hardware({ram: 32e9, free: 20e9, gpu: {name: 'GeForce RTX 4090', mb: 24576, freeMb: 20000}, tools: ['ollama', 'llama-server']}));
    add(profileHost({system: sys(8e9, 2e9), commands: () => false, disk: unknownDisk}));
    add(profileHost({system: sys(16e9, 8e9), commands: n => n === 'nvidia-smi', exec: () => fxText('gpu', 'nvidia-smi-extended.txt'), disk}));

    // fit + catalog
    const model = {id: 'm-7b', parametersB: 7, bitsPerWeight: 4.85, contextTokens: 8192, kvBytesPerToken: 131072, license: 'MIT', source: 'sample'};
    add(fitModel({id: 'bare', parametersB: 3, bitsPerWeight: 4}, hwMin));
    const fitRich = add(fitModel(model, hwGpu, {profileSource: 'sealed file p.json', profileSha256: 'a'.repeat(64)}));
    add(fitModel(model, hwMin));
    add(fitCatalog([model, {id: 'c-3b', parametersB: 3, bitsPerWeight: 4, kvBytesPerToken: 65536}, {id: 'huge', parametersB: 70, bitsPerWeight: 8, kvBytesPerToken: 300000}], hwGpu, {profileSource: 'sealed file p.json', trust: 'sealed'}));

    // runtime + inference (injected transport)
    const jsonServer = fakeFetch({'GET /api/tags': () => jres({models: [{name: 'mock:3b', size: 1900000000}]})});
    add(await probeRuntime('ollama', {fetchFn: jsonServer}));
    add(await probeRuntime('ollama', {fetchFn: async () => { throw new Error('refused'); }, timeoutMs: 200}));
    const inferFetch = async () => new Response(JSON.stringify({done: true, eval_count: 8, eval_duration: 2e9, response: 'x'}));
    add(await inferOllama({model: 'm', runs: 2, fetchFn: inferFetch}));
    add(await inferOllama({model: 'm', runs: 1, fetchFn: async () => new Response(JSON.stringify({done: true}))}));

    // benchmark + compare + privacy
    const b1 = add(benchmark({runs: 2, iterations: 1000})), b2 = benchmark({runs: 2, iterations: 1000});
    add(compare(b1, b2));
    add(privacyAudit({}));
    add(privacyAudit({endpoint: 'http://example.com/'}));
    add(seal({
      schema: 'localsutra.audit.v1', toolVersion: '0.3.0', recordedAt: '2026-12-10T00:00:00.000Z', verdict: 'REVIEW_REQUIRED', verdictRule: 'rule',
      environment: {node: 'v22.0.0', platform: 'linux', arch: 'x64', cpuModel: 'Example CPU', wsl: false},
      assurance: {total: 2, passed: 1, failed: 0, skipped: 1, checks: [{id: 'A01', title: 't', expected: 'e', observed: 'o', result: 'pass'}, {id: 'A02', title: 't', expected: 'e', observed: 'o', result: 'skipped'}]},
      samples: [{capability: 'c', result: 'r'}], evidenceTiers: [{artifact: 'a.json', tier: 'HEURISTIC', proves: 'p', doesNotProve: 'd'}], notTested: ['x'], artifacts: {'artifacts/a.json': 'b'.repeat(64)}
    }));

    // model + exactfit (dense and MoE)
    const denseFile = path.join(tmp, 'dense.gguf'); fs.writeFileSync(denseFile, ggufFile(GGUF_DENSE.kv, GGUF_DENSE.tensors));
    const moeFile = path.join(tmp, 'moe.gguf'); fs.writeFileSync(moeFile, ggufFile(GGUF_MOE.kv, GGUF_MOE.tensors));
    const dense = add(await inspectModel(denseFile)), moe = add(await inspectModel(moeFile));
    add(exactFit(dense, hwGpu, {contextTokens: 4096}));
    add(exactFit(dense, hwMin, {contextTokens: 4096, kvQuant: 'q8_0', flashAttention: true}));
    add(exactFit(moe, hwMin, {contextTokens: 2048}));

    // speed (cpu, calibrated, with gpu table value and measured comparison, minimal)
    const bw = {label: 'measured', scope: 'cpu_system_ram', statement: 's', totalGBs: {samples: 3, min: 18, median: 20, max: 22, mean: 20, stdev: 1}};
    const cp = {label: 'measured', scope: 'cpu_single_thread_js', statement: 's', size: 64, rounds: 3, gflops: {samples: 3, min: 1, median: 2, max: 3, mean: 2, stdev: 0.1}, checksum: 1.5};
    const pred = predictSpeed({activeWeightBytes: 4e9, contextTokens: 4096, kvBytesPerToken: 131072, bandwidth: 20, computeGflops: 2, params: 7e9});
    add(speedReport({prediction: pred, inputs: {contextTokens: {value: 4096, label: 'user-supplied'}, bytesPerToken: {value: 4e9, label: 'user-supplied'}}, bandwidth: bw, compute: cp}));
    const id = 'c'.repeat(64);
    const calibrated = applyCalibration(pred, recordCalibration(recordCalibration({schema: 'localsutra.calibration.v1', machines: {}}, id, 0.8), id, 0.9), id);
    const gpuInfo = gpuBandwidth({gpu: {devices: [{name: 'RTX 4090', bandwidthGBs: 1008}]}});
    add(speedReport({
      prediction: calibrated, inputs: {contextTokens: {value: 4096, label: 'user-supplied'}, kvBytesPerToken: {value: 131072, label: 'estimated'}, params: {value: 7e9, label: 'estimated'}, profile: {trust: 'sealed', sha256: 'a'.repeat(64)}},
      measured: {...predictedVsMeasured(calibrated, 35), basis: 'median of warm samples', runtimeReportSamples: 1, model: 'm'}, calibration: calibrated.calibration, bandwidth: bw, compute: cp,
      gpu: {...gpuInfo, prediction: predictSpeed({activeWeightBytes: 4e9, contextTokens: 4096, kvBytesPerToken: 131072, bandwidth: 1008, device: 'gpu'})},
      model: {source: {fileName: 'dense.gguf'}, sha256: 'd'.repeat(64), activeWeightBytes: 4e9, quantisation: 'Q4_K_M', label: 'from model file header'}
    }));

    // measure (ollama gpu / cpu fallback / sweep; llama.cpp)
    const mbase = {runtime: 'ollama', model: 'llama3.2:3b', clock: tick(), now: () => '2026-01-01T00:00:00Z'};
    add(await measureRuntime({...mbase, runs: 1, fetchFn: fakeFetch(ollamaRoutes(fxj('runtime', 'ollama-ps-cpu.json')))}));
    add(await measureRuntime({...mbase, runs: 3, expectGpu: true, sweep: true, hardware: hwGpu, fetchFn: fakeFetch(ollamaRoutes(fxj('runtime', 'ollama-ps-partial.json')))}));
    add(await measureRuntime({...mbase, runs: 3, cold: true, fetchFn: fakeFetch(ollamaRoutes(fxj('runtime', 'ollama-ps-gpu.json')))}));
    add(await measureRuntime({runtime: 'llama', model: 'm', runs: 2, sweep: true, clock: tick(), now: () => '2026-01-01T00:00:00Z', fetchFn: fakeFetch(llamaRoutes())}));

    // diagnose
    const gpu = (vram, free) => ({status: 'detected', devices: [{name: 'Test GPU', vramBytes: vram, freeVramBytes: free, driver: '551.61'}], vramBytes: vram, freeVramBytes: free});
    add(await diagnose({}, {driverCompat: false}));
    for (const f of ['f16-on-8gb.json', 'gpu-thermal.json', 'error-no-cuda.json', 'spilled-partial.json']) add(await diagnose(fxj('diagnose', f).facts, {driverCompat: false, inputs: {file: f}}));
    add(await diagnose({hardware: {profile: {os: 'win32', ramBytes: 32e9, freeRamBytes: 24e9, gpu: gpu(8e9, 7e9)}}, model: {weightBytes: 4.7e9, layers: 32, embeddingLength: 4096, headCount: 32, headCountKv: 8, quantBitsPerWeightEffective: 4.9}, settings: {contextTokens: 65536}, placement: {kind: 'partial'}, env: {OLLAMA_NUM_PARALLEL: '4'}}, {driverCompat: false}));

    // recommend + whatsnew
    const cat = await loadCatalog(path.join(ROOT, 'fixtures', 'intel', 'models-catalog.json'));
    const hwAny = seal({schema: 'localsutra.hardware.v1', profile: {os: 'linux', architecture: 'x64', ramBytes: 19.2e9, freeRamBytes: 16e9, gpu: {status: 'unknown', reason: 't'}, storage: {status: 'unknown'}}});
    add(recommend({catalog: cat, hardware: hwAny, task: 'code', budgetGB: '12GB'}));
    add(recommend({catalog: cat, hardware: hwGpu, task: 'chat', contextTokens: 4096, limit: 50, hardwareMeta: {trust: 'sealed', profileSource: 'p', profileSha256: 'a'.repeat(64)}}));
    add(recommend({catalog: cat, hardware: hwMin, task: 'vision', limit: 5}));
    const older = {...cat, rows: cat.rows.slice(1).map((r, i) => (i === 0 ? {...r, parametersB: (r.parametersB ?? 1) + 1} : r)), bundleVersion: '2026.11.1'};
    add(whatsNew(cat, older));
    add(whatsNew(cat, cat));

    // whatif
    const table = fxj('intel', 'gpu-table.json');
    const models = [{id: 'a-7B-Q8', parametersB: 7, bitsPerWeight: 8.5, contextTokens: 8192, kvBytesPerToken: 131072}, {id: 'c-no-kv', parametersB: 7, bitsPerWeight: 4.85}];
    add(buildWhatIfReport({models, hardware: hwMin, change: {}}));
    add(buildWhatIfReport({models, hardware: hwMin, change: {ramAddGB: 8, vramGB: 24, gpuId: 'rtx-3090-24gb', quant: 'q4_k_m', context: 4096}, gpuTable: table, meta: {gpuTableSha256: 'f'.repeat(64), gpuTableTrust: 'sealed', trust: 'sealed'}}));
    add(buildWhatIfReport({models: [{id: 'tiny', parametersB: 1, bitsPerWeight: 4.85, kvBytesPerToken: 1000}], hardware: hwMin, change: {vramGB: 12, gpuBandwidthGBs: 360}}));

    // cost
    add(costReport({tokensPerSecond: 20, watts: 100}));
    add(costReport({tokensPerSecond: {value: 20, label: 'estimated', range: {low: 10, high: 30}}, watts: {value: 50, label: 'estimated', range: {low: 20, high: 100}}, electricityPerKWh: 0.2, gridGCO2PerKWh: 400, apiPricePerMTokOut: 5, apiPricePerMTokIn: 1, hardwareCost: 800, hoursPerDay: 4, currency: 'USD'}));
    add(costReport({tokensPerSecond: 1, watts: 1000, currency: 'USD', electricityPerKWh: 5, apiPricePerMTokOut: 0.1, hardwareCost: 500}));

    // fleet
    const p1 = hardware({ram: 8e9, free: 4e9, tools: ['ollama'], cpu: 'CPU 1'}), p2 = hwGpu;
    add(fleetMerge([{name: 'a.json', report: p1}, {name: 'b.json', report: p2}, {name: 'dup.json', report: structuredClone(p1)}, {name: 'r', readError: 'Could not read: x'}]));
    add(fleetMerge([{name: 'a.json', report: p1}, {name: 'fit.json', report: fitRich}, {name: 'b.json', report: p2}], {model: {id: 'm', parametersB: 7, bitsPerWeight: 4, kvBytesPerToken: 131072}}));
    add(fleetMerge([]));

    // policycheck
    add(policyCheckReport({policy: {schema: 'localsutra.policy.v1', minRamGB: 1}, facts: {hardware: hwMin}}));
    add(policyCheckReport({policy: {schema: 'localsutra.policy.v1', minRamGB: 999, noSecrets: true}, facts: {hardware: hwMin}, inputs: {profile: {trust: 'sealed'}}}));

    // scan
    add(await scanRepo({root: path.join(ROOT, 'fixtures', 'scan', 'positive')}));
    add(await scanRepo({root: path.join(ROOT, 'fixtures', 'scan', 'negative')}));

    // sanity
    const answerFetch = async (url, init) => { const b = JSON.parse(init.body); return new Response(JSON.stringify({response: ANSWERS[b.prompt] ?? 'x', done: true, done_reason: 'stop', eval_count: 5})); };
    add(await runSanity({model: 'm', fetchFn: answerFetch, inspectFn: async () => ({chatTemplate: GOOD_TEMPLATE, tokenizer: {model: 'gpt2', tokens: 32000, bos: 1, eos: 2}, quantisation: 'Q4_K_M', sha256: 'e'.repeat(64)})}));
    add(await runSanity({model: 'x', modelFile: path.join(ROOT, 'fixtures', 'sanity', 'broken-template.json'), templateOnly: true}));
    add(await runSanity({model: 'm', compare: 'm2', fetchFn: answerFetch, inspectFn: async () => ({chatTemplate: GOOD_TEMPLATE, tokenizer: {model: 'gpt2', tokens: 32000, bos: 1, eos: 2}})}));

    // history, historydiff, historysummary
    const hdir = path.join(tmp, 'history');
    await initHistory(hdir);
    let n = 0;
    const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++n));
    const s1 = measureReportLike(2, 40), s2 = measureReportLike(1, 30);
    await recordReport(hdir, s1, {now}); await recordReport(hdir, s2, {now});
    add(await buildHistoryReport(hdir, {action: 'list'}));
    add(await buildHistoryReport(null, {action: 'status'}));
    add(compareReports(s1, s2));
    add(compareReports(hwMin, hwGpu));
    add(summariseReport(hwGpu));
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  return out;
}

// A small speed-like sealed report with a numeric tokens-per-second field, for history trends/regressions.
function measureReportLike(i, tps) {
  return seal({schema: 'localsutra.inference.v1', runtime: 'ollama', model: 'm', samples: [{run: 1, phase: 'warm', wallMs: 100 * i, evalTokens: 8, reportedTokensPerSecond: tps}], hash: hash(String(i))});
}
