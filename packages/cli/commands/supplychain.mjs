// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {stat} from 'node:fs/promises';
import {scanSupplyChain, meetsFailOn} from '../../core/supplychain.mjs';

export default {
  name: 'supplychain',
  bool: [],
  value: ['path', 'skills-source', 'fail-on'],
  help: '  supplychain  [--path DIR] [--skills-source DIR] [--fail-on error|warning|none]\n               offline supply-chain scan: agent skills/rules, MCP configs, ComfyUI/WebUI inventories (pattern-only; not proof of safety)',
  async run(o, h) {
    const failOn = o['fail-on'] ?? 'error';
    if (!['error', 'warning', 'none'].includes(failOn)) throw new h.UsageError('--fail-on must be error, warning or none');
    const root = path.resolve(o.path ?? '.');
    let st;
    try { st = await stat(root); } catch { throw new h.UsageError('--path must be an existing directory'); }
    if (!st.isDirectory()) throw new h.UsageError('--path must be an existing directory');
    const report = await scanSupplyChain(root, {skillsSource: o['skills-source'], reportRoot: '.'});
    if (meetsFailOn(report, failOn)) process.exitCode = 1;
    if (o.quiet) {
      const s = report.summary;
      console.log(`localsutra supplychain: ${s.findings} finding(s) (${s.bySeverity.error} error, ${s.bySeverity.warning} warning) in ${s.filesScanned} scanned file(s); ${s.mcpServers} MCP server(s); ${s.inventoryItems} inventory item(s)`);
      return undefined;
    }
    return report;
  }
};