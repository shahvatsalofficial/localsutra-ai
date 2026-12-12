// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {stat} from 'node:fs/promises';
import {cloudReport, meetsFailOn, toMarkdownSummary} from '../../core/cloud.mjs';
import {mkdir, writeFile} from 'node:fs/promises';

async function writeOut(file, body, force) {
  const dest = path.resolve(file);
  await mkdir(path.dirname(dest), {recursive: true});
  try { await writeFile(dest, body, {flag: force ? 'w' : 'wx'}); }
  catch (e) { if (e.code === 'EEXIST') throw new Error(`Refusing to overwrite ${dest}. Pass --force.`); throw e; }
}

export default {
  name: 'cloud',
  bool: ['metadata'],
  value: ['root', 'summary-md'],
  help: '  cloud     [--root DIR] [--metadata]\n            offline cloud/GPU host detection and IaC risk scan (link-local metadata only with --metadata)',
  async run(o, h) {
    const root = path.resolve(o.root ?? '.');
    let st;
    try { st = await stat(root); } catch { throw new h.UsageError('--root must be an existing directory'); }
    if (!st.isDirectory()) throw new h.UsageError('--root must be an existing directory');
    const report = await cloudReport({root, metadata: Boolean(o.metadata), iac: {root}});
    const force = Boolean(o.force);
    if (o['summary-md']) await writeOut(o['summary-md'], toMarkdownSummary(report), force);
    if (meetsFailOn(report, 'error')) process.exitCode = 1;
    if (o.quiet) {
      console.log(`localsutra cloud: ${report.iac.summary.findings} IaC finding(s); providers: ${report.providers.map(p => p.id).join(', ') || 'none detected'}`);
      return undefined;
    }
    return report;
  }
};