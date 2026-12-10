// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {measureRuntime, SWEEP_SIZES} from '../../core/measure.mjs';

export default {
  name: 'measure',
  bool: ['sweep', 'cold', 'allow-port', 'expect-gpu'],
  value: ['runtime', 'model', 'runs', 'keep-alive', 'endpoint', 'timeout'],
  help: [
    '  measure  --runtime ollama|llama|openai --model NAME [--runs N] [--sweep] [--keep-alive 5m] [--cold]',
    '           [--endpoint URL] [--allow-port] [--timeout MS] [--expect-gpu]',
    '           Explicit opt-in loopback generation: GPU/CPU placement, load/prefill/decode split, time to first token, 95% CI.'
  ].join('\n'),
  async run(o, h) {
    const runtime = o.runtime ?? 'ollama';
    if (!['ollama', 'llama', 'openai'].includes(runtime)) throw new h.UsageError('--runtime must be ollama, llama or openai');
    if (typeof o.model !== 'string' || !o.model.trim()) throw new h.UsageError('measure runs a real generation and needs --model NAME');
    const runs = h.int(o, 'runs', 1, 20, 3);
    const timeoutMs = h.int(o, 'timeout', 200, 600000, 120000);
    let hardware = null;
    if (o['expect-gpu'] !== true) { try { hardware = await h.profileHost(); } catch { hardware = null; } }
    let report;
    try {
      report = await measureRuntime({
        runtime, model: o.model, runs, sweep: o.sweep === true, sweepSizes: SWEEP_SIZES, keepAlive: o['keep-alive'], cold: o.cold === true,
        endpoint: o.endpoint, allowPort: o['allow-port'] === true, timeoutMs, expectGpu: o['expect-gpu'] === true ? true : null, hardware
      });
    } catch (e) {
      if (/loopback|allow-list|http loopback|Invalid runtime endpoint|bare loopback/i.test(e.message)) throw new h.UnsafeError(e.message);
      throw new h.UsageError(e.message);
    }
    if (report.runs.length && report.runs.every(r => r.error)) process.exitCode = 1;
    else if (report.gpuFallback.detected === true) process.exitCode = 1;
    return report;
  }
};
