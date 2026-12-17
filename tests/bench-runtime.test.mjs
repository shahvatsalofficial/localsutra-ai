// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {benchRequest, interpretBench, measureRuntime, simulateHardware} from '../packages/core/bench-runtime.mjs';

function stream(chunks) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    }
  }), {status: 200, headers: {'content-type': 'application/x-ndjson'}});
}

test('loopback bench reads runtime counters and refuses other hosts', async () => {
  assert.throws(() => benchRequest('ollama', {model: 'demo', prompt: 'hi', endpoint: 'http://10.0.0.8:11434/'}), /Non-loopback/);
  const body = '{"eval_count":8,"eval_duration":2000000000,"done":true}\n';
  const measured = await measureRuntime({
    runtime: 'ollama',
    model: 'demo',
    prompt: 'hi',
    fetchFn: async () => stream([body])
  });
  assert.equal(measured.tokensPerSec, 4);
  assert.equal(measured.tokenSource, 'runtime-reported');
  assert.equal(measured.replacesEstimate, true);
  assert.equal(measured.ttftSource, 'chunk-timing');
  assert.equal(typeof measured.ttftMs, 'number');
  const again = interpretBench('ollama', body, 10);
  assert.equal(again.tokensPerSec, measured.tokensPerSec);
});

test('llama reports timings and mlx does not invent tokens per second', () => {
  const llama = interpretBench('llama', JSON.stringify({timings: {predicted_n: 10, predicted_ms: 500}}), null);
  assert.equal(llama.tokensPerSec, 20);
  assert.equal(llama.ttftMs, null);
  const mlx = interpretBench('mlx', 'data: {"choices":[{"delta":{"content":"ok"}}]}\ndata: {"usage":{"completion_tokens":3}}\n', 12);
  assert.equal(mlx.tokensPerSec, null);
  assert.equal(mlx.tokenSource, 'runtime-reported-count-only');
  assert.equal(mlx.ttftMs, 12);
});

test('32 GB RAM and a 16 GB GPU change memory only', () => {
  const hardware = {profile: {ramBytes: 8e9, freeRamBytes: 4e9, gpu: {status: 'unknown', reason: 'not probed'}}};
  const sim = simulateHardware(hardware, 'ram=32GB,vram=16GB');
  assert.equal(sim.label, 'estimated');
  assert.equal(sim.ramBytes, 32e9);
  assert.equal(sim.gpu.vramBytes, 16e9);
  assert.equal(sim.gpu.hypothetical, true);
  assert.equal(sim.tokensPerSec, null);
  assert.equal(hardware.profile.ramBytes, 8e9);
});
