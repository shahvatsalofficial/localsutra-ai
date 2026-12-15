// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Real runtime measurement v2: GPU/CPU placement, load / prefill / decode split, first-token time, context sweep.
// Loopback only, explicit opt-in. Prompt and output text are never stored (prompt hash only).
import {assert, number, safeUrl, seal, cleanText, parseBounded} from './util.mjs';
import {reportPromptHash} from '../trust/privacy-levels.mjs';
import {classifyFailure} from './runtime.mjs';

export const SWEEP_SIZES = [1024, 4096, 8192, 16384];
const DEFAULT_PORTS = {ollama: 11434, llama: 8080, openai: 1234};
const MAX_BODY = 1_048_576;
const MAX_STREAM = 4_194_304;
const MAX_LINE = 65536;
const MAX_LINES = 50000;
const WORDS = ['alpha', 'bravo', 'cedar', 'delta', 'ember', 'fjord', 'gamma', 'harbor', 'iris', 'juniper', 'kelp', 'lumen', 'maple', 'nectar', 'onyx', 'pearl'];
// Two-sided 95% Student t critical values, df 1..30.
export const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
// llama.cpp /metrics: only these names are ever read.
export const METRIC_WHITELIST = ['llamacpp:prompt_tokens_total', 'llamacpp:prompt_seconds_total', 'llamacpp:tokens_predicted_total', 'llamacpp:tokens_predicted_seconds_total', 'llamacpp:prompt_tokens_seconds', 'llamacpp:predicted_tokens_seconds', 'llamacpp:kv_cache_usage_ratio', 'llamacpp:kv_cache_tokens', 'llamacpp:requests_processing', 'llamacpp:requests_deferred', 'llamacpp:n_decode_total', 'llamacpp:n_busy_slots_per_decode'];

const finite = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e15;
export const label = (value, lab) => (finite(value) ? {value, label: lab} : {value: null, label: 'unknown'});
const ms = ns => (finite(ns) ? ns / 1e6 : null);

// ---------- bounded IO (same policy as runtime.mjs, local copy) ----------
async function readBody(res, max = MAX_BODY) {
  const declared = Number(res.headers?.get?.('content-length') || 0);
  assert(!declared || declared <= max, 'Runtime response too large');
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      assert(size <= max, 'Runtime response too large');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}

// Bounded, total line splitter for NDJSON / SSE. onLine(line, clockValue) is called per non-empty line.
export async function streamLines(res, onLine, {clock = () => performance.now(), maxBytes = MAX_STREAM, maxLine = MAX_LINE, maxLines = MAX_LINES} = {}) {
  const declared = Number(res.headers?.get?.('content-length') || 0);
  assert(!declared || declared <= maxBytes, 'Runtime response too large');
  const reader = res.body?.getReader();
  if (!reader) return 0;
  const decoder = new TextDecoder('utf-8', {fatal: false});
  let buf = '', size = 0, lines = 0;
  const emit = (line, t) => {
    const s = line.replace(/\r$/, '');
    if (!s.trim()) return;
    lines += 1;
    assert(lines <= maxLines, 'Runtime response too large (too many lines)');
    onLine(s, t);
  };
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      const t = clock();
      size += value.byteLength;
      assert(size <= maxBytes, 'Runtime response too large');
      buf += decoder.decode(value, {stream: true});
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { emit(buf.slice(0, i), t); buf = buf.slice(i + 1); }
      assert(buf.length <= maxLine, 'Runtime response too large (line)');
    }
    buf += decoder.decode();
    emit(buf, clock());
  } finally { await reader.cancel().catch(() => {}); }
  return lines;
}

const tryJSON = text => { try { const v = parseBounded(text, {maxDepth: 16, maxValues: 20000}); return v && typeof v === 'object' ? v : null; } catch { return null; } };

export function extractError(text) {
  const j = tryJSON(String(text ?? ''));
  if (j) {
    const e = j.error;
    const msg = typeof e === 'string' ? e : (typeof e?.message === 'string' ? e.message : (typeof j.message === 'string' ? j.message : null));
    if (msg) return cleanText(msg, 300);
  }
  return cleanText(text, 300) || 'no error text';
}

// ---------- statistics ----------
export function confidenceInterval(values, lab) {
  const xs = (values ?? []).filter(finite);
  const n = xs.length;
  if (n === 0) return {n: 0, label: 'unknown', interval: 'no_samples'};
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const stdev = n > 1 ? Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0;
  const base = {n, label: lab, mean, stdev, min: Math.min(...xs), max: Math.max(...xs)};
  if (n < 3) return {...base, interval: 'interval_not_reliable', note: 'Fewer than 3 runs: no confidence interval is claimed'};
  const t = T95[Math.min(n - 1, T95.length) - 1];
  const half = t * stdev / Math.sqrt(n);
  return {...base, interval: 'ci95_t', level: 0.95, tCritical: t, low: mean - half, high: mean + half, method: 'Student t, df = n-1'};
}

// ---------- placement ----------
export function placementOf(entry) {
  const size = entry?.size, vram = entry?.size_vram;
  if (!finite(size) || size <= 0 || !finite(vram)) return 'unknown';
  if (vram === 0) return 'cpu_only';
  if (vram >= 0.99 * size) return 'gpu';
  return 'partial_cpu';
}

export function hardwareHasGpu(hw) {
  const g = hw?.profile?.gpu ?? hw?.gpu;
  if (!g || typeof g !== 'object') return null;
  if (g.status === 'detected' || (Array.isArray(g.devices) && g.devices.length > 0)) return true;
  if (g.status === 'none' || g.status === 'absent') return false;
  return null;
}

const SEVERITY = {cpu_only: 3, partial_cpu: 2, gpu: 1, unknown: 0};

export function gpuFallbackFrom(observations, {expectGpu = null, hardware = null} = {}) {
  const known = observations.filter(o => o.placement !== 'unknown');
  if (!known.length) return {detected: null, reason: 'Placement unknown: the runtime did not report where the model is loaded (not listed in /api/ps or no such endpoint)'};
  const worst = known.reduce((a, b) => (SEVERITY[b.placement] > SEVERITY[a.placement] ? b : a));
  if (worst.placement === 'gpu') return {detected: false, reason: 'Every observed placement reports the model fully in VRAM (size_vram >= 99% of size)'};
  const reported = hardwareHasGpu(hardware);
  const expected = expectGpu === true || reported === true;
  const why = expectGpu === true ? 'GPU expected (--expect-gpu)' : 'GPU reported in the hardware profile';
  const what = worst.placement === 'cpu_only' ? 'CPU only (size_vram is 0)' : 'partly on CPU (0 < size_vram < size)';
  if (expected) return {detected: true, reason: `Silent CPU fallback: ${what} at ${worst.where}; ${why}`};
  if (reported === false) return {detected: false, reason: `Placement is ${what} at ${worst.where} and the hardware profile reports no GPU`};
  return {detected: null, reason: `Placement is ${what} at ${worst.where}; no GPU was reported or expected, so fallback cannot be judged (pass --expect-gpu)`};
}

// ---------- prompt ----------
export function fillerPrompt(approxTokens) {
  const words = Math.max(1, Math.floor(approxTokens * 0.5));
  const out = new Array(words);
  for (let i = 0; i < words; i++) out[i] = WORDS[(i * 7 + (i >> 4)) % WORDS.length];
  return `Read the following list, then reply with one word. ${out.join(' ')}`;
}

// ---------- context ----------
function makeCtx(o) {
  const {runtime, endpoint, allowPort, timeoutMs, fetchFn, clock} = o;
  const base = safeUrl(endpoint ?? `http://127.0.0.1:${DEFAULT_PORTS[runtime]}/`, {allowPort});
  const send = (method, path, body) => fetchFn(new URL(path, base).href, {
    method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    headers: body === undefined ? {accept: 'application/json'} : {'content-type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  // Never throws: {ok, status, json|text|error}
  const json = async (method, path, body) => {
    try {
      const res = await send(method, path, body);
      const text = await readBody(res);
      if (!res.ok) return {ok: false, status: res.status, error: {code: 'http_error', detail: extractError(text)}};
      const j = tryJSON(text);
      return j ? {ok: true, status: res.status, json: j, text} : {ok: false, status: res.status, text, error: {code: 'invalid_payload', detail: 'response was not a JSON object'}};
    } catch (e) { const code = classifyFailure(e); return {ok: false, status: null, error: {code, detail: code === 'error' ? cleanText(e?.message, 200) : code}}; }
  };
  const text = async path => {
    try {
      const res = await send('GET', path);
      const t = await readBody(res);
      return res.ok ? {ok: true, status: res.status, text: t} : {ok: false, status: res.status, error: {code: 'http_error', detail: extractError(t)}};
    } catch (e) { return {ok: false, status: null, error: {code: classifyFailure(e), detail: classifyFailure(e)}}; }
  };
  return {base, send, json, text, clock, runtime};
}

const failure = e => { const code = classifyFailure(e); return {code, detail: code === 'error' ? cleanText(e?.message, 200) : code}; };

// ---------- Ollama ----------
const ollamaOptions = (numCtx, numPredict) => ({num_predict: numPredict, temperature: 0, seed: 1, ...(numCtx ? {num_ctx: numCtx} : {})});

async function ollamaStream(ctx, req) {
  const t0 = ctx.clock();
  let first = null, final = null, err = null;
  try {
    const res = await ctx.send('POST', '/api/generate', {...req, stream: true});
    if (!res.ok) return {error: {code: 'http_error', detail: extractError(await readBody(res))}, wallMs: ctx.clock() - t0};
    await streamLines(res, (line, t) => {
      const j = tryJSON(line);
      if (!j) return;
      if (j.error !== undefined) err = cleanText(typeof j.error === 'string' ? j.error : j.error?.message, 300) || 'error';
      if (first === null && ((typeof j.response === 'string' && j.response.length) || (typeof j.thinking === 'string' && j.thinking.length))) first = t - t0;
      if (j.done === true) final = j;
    }, {clock: ctx.clock});
  } catch (e) { return {error: failure(e), wallMs: ctx.clock() - t0}; }
  const wallMs = ctx.clock() - t0;
  if (err) return {error: {code: 'runtime_error', detail: err}, wallMs};
  if (!final) return {error: {code: 'invalid_payload', detail: 'stream ended without a done message'}, wallMs};
  return {final, firstMs: first, wallMs};
}

async function ollamaPlacement(ctx, model) {
  const r = await ctx.json('GET', '/api/ps');
  if (!r.ok || !Array.isArray(r.json.models)) return {placement: 'unknown', note: r.ok ? 'bad /api/ps payload' : `/api/ps failed (${r.error.code})`};
  const m = r.json.models.find(x => x && (x.name === model || x.model === model)) ?? r.json.models.find(x => x && typeof x.name === 'string' && (x.name.startsWith(`${model}:`) || model.startsWith(`${x.name}:`)));
  if (!m) return {placement: 'unknown', note: 'model not listed in /api/ps (unloaded already, or keep_alive 0)'};
  return {placement: placementOf(m), sizeBytes: label(m.size, 'runtime-reported'), sizeVramBytes: label(m.size_vram, 'runtime-reported'),
    vramFraction: finite(m.size) && m.size > 0 && finite(m.size_vram) ? label(m.size_vram / m.size, 'runtime-reported') : label(null)};
}

function ollamaRunRecord(i, s, place, loadState) {
  const f = s.final ?? {};
  const rate = (n, ns) => (finite(n) && finite(ns) && ns > 0 ? n / (ns / 1e9) : null);
  return {
    run: i, loadState, wallMs: label(s.wallMs, 'measured'), firstTokenMs: label(s.firstMs, 'measured'),
    loadMs: label(ms(f.load_duration), 'runtime-reported'),
    promptTokens: label(f.prompt_eval_count, 'runtime-reported'), prefillMs: label(ms(f.prompt_eval_duration), 'runtime-reported'),
    prefillTokensPerSecond: label(rate(f.prompt_eval_count, f.prompt_eval_duration), 'runtime-reported'),
    decodeTokens: label(f.eval_count, 'runtime-reported'), decodeMs: label(ms(f.eval_duration), 'runtime-reported'),
    decodeTokensPerSecond: label(rate(f.eval_count, f.eval_duration), 'runtime-reported'),
    totalMs: label(ms(f.total_duration), 'runtime-reported'), placement: place.placement,
    ...(place.sizeBytes ? {sizeBytes: place.sizeBytes, sizeVramBytes: place.sizeVramBytes, vramFraction: place.vramFraction} : {})
  };
}

async function measureOllama(ctx, o, out) {
  const ver = await ctx.json('GET', '/api/version');
  out.version = ver.ok && typeof ver.json.version === 'string' ? {value: cleanText(ver.json.version, 40), label: 'runtime-reported'} : {value: null, label: 'unknown'};
  if (!ver.ok) out.warnings.push(`/api/version failed: ${ver.error.code}: ${ver.error.detail}`);
  const show = await ctx.json('POST', '/api/show', {model: o.model});
  if (show.ok) {
    const d = show.json.details ?? {};
    const mi = show.json.model_info && typeof show.json.model_info === 'object' ? show.json.model_info : {};
    const ck = Object.keys(mi).find(k => k.endsWith('.context_length'));
    out.model.details = {family: cleanText(d.family, 40) || null, format: cleanText(d.format, 20) || null, parameterSize: cleanText(d.parameter_size, 20) || null, quantisation: cleanText(d.quantization_level, 20) || null, trainedContextLength: label(ck ? mi[ck] : null, 'runtime-reported')};
  } else { out.warnings.push(`/api/show failed: ${show.error.code}: ${show.error.detail}`); }
  const keep = o.keepAliveValue ?? (o.cold ? '5m' : undefined);
  const base = {model: o.model, keep_alive: keep};
  const one = async (where, prompt, numCtx, loadState, i) => {
    if (o.cold) {
      const u = await ctx.json('POST', '/api/generate', {model: o.model, keep_alive: 0, stream: false});
      if (!u.ok) out.warnings.push(`unload before ${where} failed: ${u.error.code}: ${u.error.detail}`);
    }
    const s = await ollamaStream(ctx, {...base, prompt, options: ollamaOptions(numCtx, o.numPredict)});
    if (s.error) return {run: i, where, loadState, wallMs: label(s.wallMs, 'measured'), error: s.error, placement: 'unknown'};
    const place = await ollamaPlacement(ctx, o.model);
    if (place.note) out.warnings.push(`placement ${where}: ${place.note}`);
    return {where, ...ollamaRunRecord(i, s, place, loadState)};
  };
  const state = o.cold ? 'cold' : 'unspecified';
  for (let i = 1; i <= o.runs; i++) {
    const r = await one(`run ${i}`, o.prompt, o.numCtx, state, i);
    out.runs.push(r);
    out.observations.push({where: `run ${i}`, placement: r.placement});
  }
  if (o.sweep) {
    for (const size of o.sweepSizes) {
      const text = fillerPrompt(size);
      const r = await one(`num_ctx ${size}`, text, size, state, 1);
      const {where: _w, run: _r, ...rest} = r;
      out.sweep.push({numCtx: size, promptHash: reportPromptHash(text), ...rest});
      out.observations.push({where: `num_ctx ${size}`, placement: r.placement});
    }
  }
  out.model.placementDetail = [...out.runs].reverse().find(r => r.sizeBytes) ?? null;
  if (out.model.placementDetail) out.model.placementDetail = {sizeBytes: out.model.placementDetail.sizeBytes, sizeVramBytes: out.model.placementDetail.sizeVramBytes, vramFraction: out.model.placementDetail.vramFraction};
}

// ---------- llama.cpp ----------
export function parseMetrics(text) {
  const out = {};
  if (typeof text !== 'string') return out;
  for (const line of text.slice(0, MAX_BODY).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{[^}]*\})?\s+(\S+)/.exec(line);
    if (!m || !METRIC_WHITELIST.includes(m[1])) continue;
    const v = Number(m[2]);
    if (Number.isFinite(v) && Math.abs(v) < 1e18) out[m[1]] = v;
  }
  return out;
}

function sseData(line) {
  if (!line.startsWith('data:')) return null;
  const d = line.slice(5).trim();
  if (d === '[DONE]') return {done: true};
  return tryJSON(d);
}

async function llamaStream(ctx, prompt, numPredict) {
  const t0 = ctx.clock();
  let first = null, final = null, err = null;
  try {
    const res = await ctx.send('POST', '/completion', {prompt, n_predict: numPredict, stream: true, cache_prompt: false, temperature: 0, seed: 1});
    if (!res.ok) return {error: {code: 'http_error', detail: extractError(await readBody(res))}, wallMs: ctx.clock() - t0};
    await streamLines(res, (line, t) => {
      const j = sseData(line) ?? (line.startsWith('{') ? tryJSON(line) : null);
      if (!j) return;
      if (j.error !== undefined) err = cleanText(typeof j.error === 'string' ? j.error : j.error?.message, 300) || 'error';
      if (first === null && typeof j.content === 'string' && j.content.length) first = t - t0;
      if (j.stop === true || j.timings) final = j;
    }, {clock: ctx.clock});
  } catch (e) { return {error: failure(e), wallMs: ctx.clock() - t0}; }
  const wallMs = ctx.clock() - t0;
  if (err) return {error: {code: 'runtime_error', detail: err}, wallMs};
  if (!final) return {error: {code: 'invalid_payload', detail: 'stream ended without a final message'}, wallMs};
  return {final, firstMs: first, wallMs};
}

function llamaRunRecord(i, s) {
  const t = s.final.timings && typeof s.final.timings === 'object' ? s.final.timings : {};
  const rate = (n, msec) => (finite(n) && finite(msec) && msec > 0 ? n / (msec / 1e3) : null);
  return {
    run: i, loadState: 'unspecified', wallMs: label(s.wallMs, 'measured'), firstTokenMs: label(s.firstMs, 'measured'),
    loadMs: label(null), promptTokens: label(t.prompt_n, 'runtime-reported'), prefillMs: label(t.prompt_ms, 'runtime-reported'),
    prefillTokensPerSecond: label(finite(t.prompt_per_second) ? t.prompt_per_second : rate(t.prompt_n, t.prompt_ms), 'runtime-reported'),
    decodeTokens: label(t.predicted_n, 'runtime-reported'), decodeMs: label(t.predicted_ms, 'runtime-reported'),
    decodeTokensPerSecond: label(finite(t.predicted_per_second) ? t.predicted_per_second : rate(t.predicted_n, t.predicted_ms), 'runtime-reported'),
    totalMs: label(finite(t.prompt_ms) && finite(t.predicted_ms) ? t.prompt_ms + t.predicted_ms : null, 'runtime-reported'), placement: 'unknown'
  };
}

async function measureLlama(ctx, o, out) {
  const props = await ctx.json('GET', '/props');
  let nCtx = null;
  if (props.ok) {
    const p = props.json, dg = p.default_generation_settings ?? {};
    nCtx = finite(dg.n_ctx) ? dg.n_ctx : null;
    out.version = {value: cleanText(p.build_info, 60) || null, label: 'runtime-reported'};
    out.server = {totalSlots: label(p.total_slots, 'runtime-reported'), nCtx: label(nCtx, 'runtime-reported'), modelAlias: cleanText(String(p.model_alias ?? p.model_path ?? '').split(/[\\/]/).pop(), 80) || null};
    if (!out.model.name) out.model.name = out.server.modelAlias;
  } else { out.version = {value: null, label: 'unknown'}; out.warnings.push(`/props failed: ${props.error.code}: ${props.error.detail}`); }
  const slots = await ctx.text('/slots');
  let slotCount = null;
  if (slots.ok) { try { const a = JSON.parse(slots.text); if (Array.isArray(a)) slotCount = a.length; } catch { slotCount = null; } }
  out.server = {...out.server, slots: slotCount === null ? {count: null, label: 'unknown', note: slots.ok ? 'bad /slots payload' : `/slots unavailable (${slots.error.code})`} : {count: slotCount, label: 'runtime-reported'}};
  const metrics0 = await ctx.text('/metrics');
  const metricsWarn = metrics0.ok ? null : `/metrics unavailable (${metrics0.error.code}); llama-server needs --metrics`;
  if (metricsWarn) out.warnings.push(metricsWarn);
  for (let i = 1; i <= o.runs; i++) {
    const s = await llamaStream(ctx, o.prompt, o.numPredict);
    out.runs.push(s.error ? {run: i, where: `run ${i}`, loadState: 'unspecified', wallMs: label(s.wallMs, 'measured'), error: s.error, placement: 'unknown'} : {where: `run ${i}`, ...llamaRunRecord(i, s)});
  }
  if (o.sweep) {
    for (const size of o.sweepSizes) {
      if (nCtx !== null && size > nCtx * 0.75) { out.sweep.push({numCtx: size, skipped: `server n_ctx is ${nCtx}; filler prompt would not fit`}); continue; }
      const text = fillerPrompt(size);
      const s = await llamaStream(ctx, text, Math.min(o.numPredict, 16));
      out.sweep.push({numCtx: size, promptHash: reportPromptHash(text), ...(s.error ? {error: s.error, placement: 'unknown'} : llamaRunRecord(1, s))});
    }
  }
  if (metrics0.ok) {
    const after = await ctx.text('/metrics');
    out.server.metrics = {label: 'runtime-reported', whitelist: parseMetrics(after.ok ? after.text : metrics0.text)};
  }
  out.warnings.push('llama.cpp does not report GPU/CPU placement over these endpoints; fallback is not judged');
}

// ---------- OpenAI-compatible ----------
async function openaiStream(ctx, model, prompt, numPredict) {
  const t0 = ctx.clock();
  let first = null, last = null, chunks = 0, usage = null, err = null;
  try {
    const res = await ctx.send('POST', '/v1/completions', {model, prompt, max_tokens: numPredict, stream: true, stream_options: {include_usage: true}, temperature: 0});
    if (!res.ok) return {error: {code: 'http_error', detail: extractError(await readBody(res))}, wallMs: ctx.clock() - t0};
    await streamLines(res, (line, t) => {
      const j = sseData(line);
      if (!j || j.done) return;
      if (j.error !== undefined) err = cleanText(typeof j.error === 'string' ? j.error : j.error?.message, 300) || 'error';
      const text = j.choices?.[0]?.text ?? j.choices?.[0]?.delta?.content;
      if (typeof text === 'string' && text.length) { chunks += 1; last = t; if (first === null) first = t - t0; }
      if (j.usage && typeof j.usage === 'object') usage = j.usage;
    }, {clock: ctx.clock});
  } catch (e) { return {error: failure(e), wallMs: ctx.clock() - t0}; }
  const wallMs = ctx.clock() - t0;
  if (err) return {error: {code: 'runtime_error', detail: err}, wallMs};
  if (first === null && !usage) return {error: {code: 'invalid_payload', detail: 'stream produced no tokens'}, wallMs};
  return {firstMs: first, lastAt: last === null ? null : last - t0, chunks, usage, wallMs};
}

function openaiRunRecord(i, s) {
  const u = s.usage ?? {};
  const tokens = finite(u.completion_tokens) ? label(u.completion_tokens, 'runtime-reported') : label(s.chunks, 'estimated');
  const span = s.firstMs !== null && s.lastAt !== null ? s.lastAt - s.firstMs : null;
  const decodeSpan = finite(span) && span > 0 && finite(tokens.value) && tokens.value > 1 ? span : null;
  return {
    run: i, loadState: 'unspecified', wallMs: label(s.wallMs, 'measured'), firstTokenMs: label(s.firstMs, 'measured'),
    loadMs: label(null), promptTokens: label(u.prompt_tokens, 'runtime-reported'), prefillMs: label(null), prefillTokensPerSecond: label(null),
    decodeTokens: tokens, decodeMs: label(decodeSpan, 'measured'),
    decodeTokensPerSecond: label(decodeSpan ? (tokens.value - 1) / (decodeSpan / 1e3) : null, 'measured'),
    totalMs: label(s.wallMs, 'measured'), placement: 'unknown'
  };
}

async function measureOpenai(ctx, o, out) {
  const models = await ctx.json('GET', '/v1/models');
  out.version = {value: null, label: 'unknown'};
  if (models.ok && Array.isArray(models.json.data)) {
    const ids = models.json.data.slice(0, 50).map(m => cleanText(m?.id, 120));
    out.server = {modelsListed: ids.length};
    if (!ids.includes(o.model)) out.warnings.push('requested model is not in /v1/models');
  } else { out.warnings.push(`/v1/models failed: ${models.error?.code ?? 'invalid_payload'}: ${models.error?.detail ?? ''}`.trim()); }
  const rec = async (where, prompt, i) => {
    const s = await openaiStream(ctx, o.model, prompt, o.numPredict);
    return s.error ? {run: i, where, loadState: 'unspecified', wallMs: label(s.wallMs, 'measured'), error: s.error, placement: 'unknown'} : {where, ...openaiRunRecord(i, s)};
  };
  for (let i = 1; i <= o.runs; i++) out.runs.push(await rec(`run ${i}`, o.prompt, i));
  if (o.sweep) {
    for (const size of o.sweepSizes) {
      const text = fillerPrompt(size);
      const {where: _w, run: _r, ...rest} = await rec(`prompt ~${size}`, text, 1);
      out.sweep.push({numCtx: size, promptHash: reportPromptHash(text), ...rest});
    }
  }
  out.warnings.push('OpenAI-compatible APIs do not report GPU/CPU placement, load time or prefill speed; only time to first token and decode rate (measured) are available');
}

// ---------- entry ----------
export function parseKeepAlive(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const s = String(v).trim();
  assert(/^(-1|0|\d{1,6}(\.\d{1,3})?(ms|s|m|h))$/.test(s), 'keepAlive must be -1, 0 or a duration like 30s, 5m, 1h');
  return s === '0' ? 0 : s === '-1' ? -1 : s;
}

export async function measureRuntime(opts = {}) {
  const {runtime, model, runs = 3, sweep = false, sweepSizes = SWEEP_SIZES, keepAlive, cold = false, endpoint, allowPort = false, timeoutMs = 120000,
    expectGpu = null, hardware = null, prompt = 'LocalSutra measurement: count from one to ten.', numPredict = 48, fetchFn = fetch, clock = () => performance.now(), now = () => new Date().toISOString()} = opts;
  assert(Object.hasOwn(DEFAULT_PORTS, runtime), 'runtime must be ollama, llama or openai');
  assert(typeof model === 'string' && model.trim() && model.length <= 120 && !/[\r\n]/.test(model), 'Model name required (--model) for generation');
  assert(typeof prompt === 'string' && prompt.length > 0 && prompt.length <= 2000, 'Prompt must be 1..2000 characters');
  number(runs, 'runs', 1, 20);
  number(numPredict, 'numPredict', 1, 512);
  number(timeoutMs, 'timeoutMs', 200, 600000);
  assert(Array.isArray(sweepSizes) && sweepSizes.length > 0 && sweepSizes.length <= 8 && sweepSizes.every(n => Number.isInteger(n) && n >= 256 && n <= 131072), 'sweepSizes must be 1..8 integers 256..131072');
  assert(typeof fetchFn === 'function' && typeof clock === 'function', 'fetchFn and clock must be functions');
  assert(expectGpu === null || typeof expectGpu === 'boolean', 'expectGpu must be boolean or null');
  const keepAliveValue = parseKeepAlive(keepAlive);
  const ctx = makeCtx({runtime, endpoint, allowPort, timeoutMs, fetchFn, clock});
  const out = {version: {value: null, label: 'unknown'}, model: {name: cleanText(model, 120), details: null}, runs: [], sweep: [], warnings: [], observations: []};
  const o = {model, runs, sweep, sweepSizes, keepAliveValue, cold, prompt, numPredict, numCtx: null};
  if (runtime === 'ollama') await measureOllama(ctx, o, out);
  else if (runtime === 'llama') await measureLlama(ctx, o, out);
  else await measureOpenai(ctx, o, out);
  const ok = out.runs.filter(r => !r.error);
  const ci = {
    firstTokenMs: confidenceInterval(ok.map(r => r.firstTokenMs.value), 'measured'),
    loadMs: confidenceInterval(ok.map(r => r.loadMs.value), 'runtime-reported'),
    prefillMs: confidenceInterval(ok.map(r => r.prefillMs.value), 'runtime-reported'),
    prefillTokensPerSecond: confidenceInterval(ok.map(r => r.prefillTokensPerSecond.value), 'runtime-reported'),
    decodeMs: confidenceInterval(ok.map(r => r.decodeMs.value), runtime === 'openai' ? 'measured' : 'runtime-reported'),
    decodeTokensPerSecond: confidenceInterval(ok.map(r => r.decodeTokensPerSecond.value), runtime === 'openai' ? 'measured' : 'runtime-reported'),
    totalMs: confidenceInterval(ok.map(r => r.totalMs.value), runtime === 'openai' ? 'measured' : 'runtime-reported'),
    wallMs: confidenceInterval(ok.map(r => r.wallMs.value), 'measured')
  };
  const lastKnown = [...out.observations].reverse().find(x => x.placement !== 'unknown');
  const baseline = [...out.runs].reverse().find(r => !r.error && r.placement !== 'unknown');
  const placement = baseline?.placement ?? lastKnown?.placement ?? 'unknown';
  const gpuFallback = gpuFallbackFrom(out.observations, {expectGpu, hardware});
  const warnings = [...out.warnings];
  if (gpuFallback.detected === true) warnings.push(gpuFallback.reason);
  const failed = out.runs.filter(r => r.error);
  if (failed.length) warnings.push(`${failed.length} of ${out.runs.length} runs failed; see runs[].error`);
  if (ok.length && ok.length < 3) warnings.push('interval_not_reliable: fewer than 3 successful runs');
  return seal({
    schema: 'localsutra.measure.v1', mode: 'explicit_opt_in', at: now(), runtime, endpoint: ctx.base.href, version: out.version,
    model: out.model, placement, gpuFallback, promptHash: reportPromptHash(prompt), numPredict, keepAlive: keepAliveValue ?? null, cold, runsRequested: runs,
    ...(out.server ? {server: out.server} : {}),
    phases: {load: {ms: ci.loadMs}, prefill: {ms: ci.prefillMs, tokensPerSecond: ci.prefillTokensPerSecond}, decode: {ms: ci.decodeMs, tokensPerSecond: ci.decodeTokensPerSecond}, firstToken: {ms: ci.firstTokenMs}},
    runs: out.runs, ci, sweep: out.sweep, warnings,
    limitations: [
      'Time to first token and wall time are measured on this client clock, including HTTP overhead; load, prefill and decode durations are the runtime\'s own counters (runtime-reported), not independently verified',
      'Prefill and load figures reflect the runtime prompt cache and keep_alive state; a warm model reports near-zero load',
      'Prompt and output text are not stored (prompt hash only); filler prompts are synthetic and built locally',
      'Fixtures and tests use format samples written from public API documentation, not recordings from a machine',
      'Placement comes from /api/ps (Ollama only); other runtimes report it as unknown, never guessed',
      'A loopback destination does not prove the runtime has no network egress'
    ]
  });
}
