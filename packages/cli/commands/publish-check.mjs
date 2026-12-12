// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {stat} from 'node:fs/promises';
import {publishCheck} from '../../core/secrets.mjs';

export default {
  name: 'publish-check',
  bool: ['git-history', 'no-scan-env'],
  value: ['path', 'hf-token', 'ollama-key'],
  help: '  publish-check [--path DIR] [--git-history] [--hf-token FILE] [--ollama-key FILE] [--no-scan-env]\n                pre-publish folder scan for keys and risky filenames (offline, no upload)',
  async run(o, h) {
    const root = path.resolve(o.path ?? '.');
    let st;
    try { st = await stat(root); } catch { throw new h.UsageError('--path must be an existing directory'); }
    if (!st.isDirectory()) throw new h.UsageError('--path must be an existing directory');
    const opts = {
      gitHistory: Boolean(o['git-history']),
      hfTokenPath: o['hf-token'],
      ollamaKeyPath: o['ollama-key'],
      scanEnv: !o['no-scan-env']
    };
    return publishCheck(root, {opts});
  }
};