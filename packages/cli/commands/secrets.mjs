// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {stat} from 'node:fs/promises';
import {scanSecrets, publishCheck, shareSafeReportCheck} from '../../core/secrets.mjs';

export default {
  name: 'secrets',
  bool: ['git-history', 'shell-history', 'publish-check', 'share-safe', 'no-scan-env'],
  value: ['path', 'report', 'hf-token', 'ollama-key', 'shell-history-path'],
  help: '  secrets    [--path DIR] [--git-history] [--shell-history --shell-history-path FILE] [--hf-token FILE] [--ollama-key FILE]\n             [--publish-check] [--share-safe --report FILE] [--no-scan-env]\n             offline secret pattern scan (values never printed; env names only with masked values)',
  async run(o, h) {
    if (o['share-safe']) {
      if (!o.report) throw new h.UsageError('--share-safe requires --report FILE');
      let report;
      try { report = await h.loadJSON(o.report); } catch (e) { throw new h.UnsafeError(e.message); }
      return shareSafeReportCheck(report);
    }
    const root = path.resolve(o.path ?? '.');
    let st;
    try { st = await stat(root); } catch { throw new h.UsageError('--path must be an existing directory'); }
    if (!st.isDirectory()) throw new h.UsageError('--path must be an existing directory');
    const opts = {
      gitHistory: Boolean(o['git-history']),
      shellHistory: Boolean(o['shell-history']),
      shellHistoryPath: o['shell-history-path'],
      hfTokenPath: o['hf-token'],
      ollamaKeyPath: o['ollama-key'],
      scanEnv: !o['no-scan-env']
    };
    if (o['publish-check']) return publishCheck(root, {opts});
    return scanSecrets(root, {opts});
  }
};