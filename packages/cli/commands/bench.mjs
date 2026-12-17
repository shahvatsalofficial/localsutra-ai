// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {measureRuntime, simulateHardware} from '../../core/bench-runtime.mjs';
import {WhatIfInputError} from '../../core/whatif.mjs';
import {seal} from '../../core/util.mjs';

const PROMPT = 'LocalSutra bench: reply with one word.';

export default {
  name: 'bench',
  bool: ['allow-port'],
  value: ['runtime', 'model', 'endpoint', 'runs', 'timeout', 'simulate', 'prompt'],
  help: '  bench --runtime ollama|llama|mlx [--model NAME] [--endpoint URL] [--simulate ram=32GB,vram=16GB]\n         OPT-IN loopback measurement of tokens/sec and time-to-first-token. No runtime means no number. --simulate changes memory only.',
  async run(o, h) {
    const runtime = o.runtime;
    const simulate = o.simulate;
    if (!runtime && !simulate) throw new h.UsageError('Pass --runtime ollama|llama|mlx and/or --simulate ram=32GB,vram=16GB');
    if (runtime && !['ollama', 'llama', 'mlx'].includes(runtime)) throw new h.UsageError('--runtime must be ollama, llama, or mlx');
    let simulation = null;
    if (simulate) {
      try { simulation = simulateHardware(h.profileHost(), simulate); }
      catch (e) { if (e instanceof WhatIfInputError) throw new h.UsageError(e.message); throw e; }
    }
    let measurement = null;
    if (runtime) {
      const runs = h.int(o, 'runs', 1, 3, 1);
      const samples = [];
      for (let i = 0; i < runs; i++) {
        samples.push(await measureRuntime({
          runtime,
          model: o.model,
          prompt: o.prompt || PROMPT,
          endpoint: o.endpoint,
          allowPort: Boolean(o['allow-port']),
          fetchFn: fetch,
          timeoutMs: h.int(o, 'timeout', 200, 120000, 30000)
        }));
      }
      const withRate = samples.map(s => s.tokensPerSec).filter(n => n != null);
      measurement = {
        runtime,
        samples,
        tokensPerSec: withRate.length ? withRate[withRate.length - 1] : null,
        ttftMs: samples[0]?.ttftMs ?? null,
        tokenSource: samples[0]?.tokenSource ?? 'not-reported',
        ttftSource: samples[0]?.ttftSource ?? 'not-reported',
        replacesEstimate: withRate.length > 0
      };
    }
    return seal({
      schema: 'localsutra.bench.v1',
      mode: 'explicit_opt_in',
      network: runtime ? 'loopback_post_only' : 'none',
      measurement,
      simulation,
      limitations: [
        'Tokens per second are recorded only when the runtime reports a count and a duration',
        'Time-to-first-token is the wait until the first response chunk on this machine',
        'A memory simulation does not measure speed and does not replace a tokens-per-second estimate',
        'Prompt and output text are not stored',
        'MLX is a loopback client. This Windows CI does not run the MLX server'
      ]
    });
  }
};
