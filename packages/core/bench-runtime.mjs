// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {assert, safeUrl, cleanText} from './util.mjs';
import {applyWhatIf} from './whatif-calc.mjs';
import {parseWhatIf} from './whatif.mjs';
import {reportPromptHash} from '../trust/privacy-levels.mjs';

const RUNTIMES = {
  ollama: {port: 11434, path: '/api/generate'},
  llama: {port: 8080, path: '/completion'},
  mlx: {port: 8000, path: '/v1/chat/completions'}
};

const MAX_BODY = 300000;

export function benchRequest(runtime, {model, prompt, endpoint, allowPort = false} = {}) {
  const spec = RUNTIMES[runtime];
  assert(spec, 'Runtime must be ollama, llama, or mlx');
  assert(typeof prompt === 'string' && prompt.length > 0 && prompt.length <= 2000, 'Prompt too long');
  if (runtime !== 'llama') assert(typeof model === 'string' && model.trim() && model.length <= 120 && !/[\r\n]/.test(model), 'Installed model ID required');
  const origin = safeUrl(endpoint ?? `http://127.0.0.1:${spec.port}/`, {allowPort});
  const url = new URL(spec.path, origin).href;
  const body = runtime === 'ollama'
    ? {model, prompt, stream: true, options: {num_predict: 32}}
    : runtime === 'llama'
      ? {prompt, n_predict: 32, stream: false}
      : {model, messages: [{role: 'user', content: prompt}], max_tokens: 32, stream: true};
  return {url, body, origin: origin.href};
}

async function readBody(res, started) {
  const reader = res.body?.getReader?.();
  let ttftMs = null;
  let text = '';
  if (reader) {
    const dec = new TextDecoder();
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        if (ttftMs == null && value?.byteLength) ttftMs = Number(process.hrtime.bigint() - started) / 1e6;
        text += dec.decode(value, {stream: true});
        assert(text.length <= MAX_BODY, 'Runtime response too large');
      }
    } finally { await reader.cancel().catch(() => {}); }
    return {text, ttftMs};
  }
  if (typeof res.text === 'function') {
    text = await res.text();
    assert(text.length <= MAX_BODY, 'Runtime response too large');
    return {text, ttftMs: Number(process.hrtime.bigint() - started) / 1e6};
  }
  return {text: '', ttftMs: null};
}

export function interpretBench(runtime, text, ttftMs) {
  let tokensPerSec = null;
  let tokenSource = 'not-reported';
  const ttftSource = ttftMs == null ? 'not-reported' : 'chunk-timing';
  if (runtime === 'ollama') {
    let last = null;
    for (const line of String(text).split('\n')) {
      const row = line.trim();
      if (!row) continue;
      try { last = JSON.parse(row); } catch { /* a partial chunk is not a counter */ }
    }
    const tokens = Number(last?.eval_count);
    const ns = Number(last?.eval_duration);
    if (Number.isFinite(tokens) && tokens >= 0 && Number.isFinite(ns) && ns > 0) {
      tokensPerSec = tokens / (ns / 1e9);
      tokenSource = 'runtime-reported';
    }
  } else if (runtime === 'llama') {
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const tokens = Number(parsed?.timings?.predicted_n);
    const ms = Number(parsed?.timings?.predicted_ms);
    if (Number.isFinite(tokens) && tokens >= 0 && Number.isFinite(ms) && ms > 0) {
      tokensPerSec = tokens / (ms / 1000);
      tokenSource = 'runtime-reported';
    }
  } else if (runtime === 'mlx') {
    let usage = null;
    for (const line of String(text).split('\n')) {
      const row = line.trim();
      if (!row.startsWith('data:') || row.includes('[DONE]')) continue;
      try {
        const json = JSON.parse(row.slice(5).trim());
        if (json.usage) usage = json.usage;
      } catch { /* skip a non-JSON event */ }
    }
    const tokens = Number(usage?.completion_tokens);
    if (Number.isFinite(tokens) && tokens >= 0) tokenSource = 'runtime-reported-count-only';
  } else throw new TypeError('Runtime must be ollama, llama, or mlx');
  return {tokensPerSec, tokenSource, ttftMs, ttftSource};
}

export async function measureRuntime({runtime, model, prompt, endpoint, allowPort, fetchFn, timeoutMs = 30000} = {}) {
  assert(typeof fetchFn === 'function', 'fetchFn is required');
  assert(timeoutMs >= 200 && timeoutMs <= 120000, 'timeoutMs out of range');
  const req = benchRequest(runtime, {model, prompt, endpoint, allowPort});
  const started = process.hrtime.bigint();
  const res = await fetchFn(req.url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(req.body)
  });
  assert(res?.ok === true, `Local runtime returned HTTP ${res?.status ?? 'none'}`);
  const {text, ttftMs} = await readBody(res, started);
  const measured = interpretBench(runtime, text, ttftMs);
  return {
    runtime,
    model: model ? cleanText(model, 120) : null,
    endpoint: req.url,
    promptHash: reportPromptHash(prompt),
    ...measured,
    replacesEstimate: measured.tokensPerSec != null
  };
}

export function simulateHardware(hardware, spec) {
  const change = parseWhatIf(String(spec).split(/[\s,]+/).filter(Boolean));
  const next = applyWhatIf(hardware, change);
  const gpu = next.profile.gpu;
  return {
    label: 'estimated',
    ramBytes: next.profile.ramBytes,
    freeRamBytes: next.profile.freeRamBytes,
    gpu: gpu?.status === 'detected'
      ? {hypothetical: gpu.hypothetical === true, vramBytes: gpu.vramBytes ?? null}
      : {status: gpu?.status ?? 'unknown'},
    tokensPerSec: null,
    note: 'Memory change only. Tokens per second stay unknown until a runtime measurement on this machine.'
  };
}
