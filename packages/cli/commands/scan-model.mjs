// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {scanModel, DEFAULT_BUDGET_BYTES} from '../../core/scan-model.mjs';

export default {
  name: 'scan-model',
  bool: ['quiet'],
  value: ['path', 'ollama-dir', 'budget-bytes', 'llama-cpp-python'],
  help: '  scan-model [--path FILE|DIR] [--ollama-dir DIR] [--budget-bytes N] [--llama-cpp-python VERSION]\n            offline model-file scanner: GGUF bounds, chat templates, pickle opcodes, Ollama digests, Modelfiles, HF trust_remote_code',
  async run(o, h) {
    const target = path.resolve(o.path ?? '.');
    const budgetBytes = o['budget-bytes'] != null ? h.int(o, 'budget-bytes', 4096, 512 * 1024 * 1024, DEFAULT_BUDGET_BYTES) : DEFAULT_BUDGET_BYTES;
    const ollamaDir = o['ollama-dir'] ? path.resolve(o['ollama-dir']) : undefined;
    let report;
    try {
      report = await scanModel(target, {
        budgetBytes,
        ollamaDir,
        llamaCppPythonVersion: o['llama-cpp-python'] ?? null
      });
    } catch (e) {
      if (e?.code === 'ENOENT') throw new h.UsageError('path not found');
      if (/must be a file or directory/.test(e.message)) throw new h.UsageError(e.message);
      throw e;
    }
    if (o.quiet) {
      console.log(`localsutra scan-model: ${report.verdict} (${report.summary.findings} finding(s), budget peak ${report.memoryBudget.peak} B)`);
      return undefined;
    }
    return report;
  }
};