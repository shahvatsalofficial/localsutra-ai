// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {runSanity} from '../../core/sanity.mjs';

export default {
  name: 'sanity',
  bool: ['allow-port', 'template-only'],
  value: ['model', 'compare', 'model-file', 'compare-file', 'endpoint', 'timeout'],
  help: [
    '  sanity  --model NAME [--compare NAME2] [--model-file PATH] [--compare-file PATH] [--endpoint URL] [--allow-port] [--timeout MS]',
    '          sanity, not a benchmark: fixed tiny prompts, determinism, chat template check (opt-in, loopback Ollama only)',
    '  sanity  --template-only --model-file PATH   only check the chat template of a model file (no runtime contacted)'
  ].join('\n'),
  async run(o, h) {
    const templateOnly = Boolean(o['template-only']);
    try {
      const report = await runSanity({
        model: templateOnly ? undefined : h.required(o, 'model'), compare: o.compare, modelFile: o['model-file'], compareFile: o['compare-file'],
        endpoint: o.endpoint, allowPort: Boolean(o['allow-port']), timeoutMs: h.int(o, 'timeout', 200, 120000, 60000), templateOnly
      });
      if (report.verdict === 'sanity_fail') process.exitCode = 1;
      return report;
    } catch (e) {
      if (e instanceof h.UsageError || e instanceof h.UnsafeError) throw e;
      throw /loopback|allow-port|Port \d+/.test(e.message) ? new h.UnsafeError(e.message) : new h.UsageError(e.message);
    }
  }
};
