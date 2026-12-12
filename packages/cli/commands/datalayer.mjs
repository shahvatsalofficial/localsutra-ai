// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {stat} from 'node:fs/promises';
import {scanDataLayer, meetsFailOn} from '../../core/datalayer.mjs';

export default {
  name: 'datalayer',
  bool: ['skip-listen'],
  value: ['path', 'fail-on'],
  help: '  datalayer [--path DIR] [--skip-listen] [--fail-on error|warning|note|none]\n            offline scan for vector/SQL/NoSQL/search/cache/graph/streaming stores: exposure, credentials, TLS, telemetry (exit 1 at/above --fail-on, default error)',
  async run(o, h) {
    const failOn = o['fail-on'] ?? 'error';
    if (!['error', 'warning', 'note', 'none'].includes(failOn)) throw new h.UsageError('--fail-on must be error, warning, note or none');
    const root = path.resolve(o.path ?? '.');
    let st;
    try { st = await stat(root); } catch { throw new h.UsageError('--path must be an existing directory'); }
    if (!st.isDirectory()) throw new h.UsageError('--path must be an existing directory');
    const report = await scanDataLayer(root, {skipListen: Boolean(o['skip-listen'])});
    if (meetsFailOn(report, failOn)) process.exitCode = 1;
    if (o.quiet) {
      console.log(`localsutra datalayer: ${report.summary.findings} finding(s) (${report.summary.bySeverity.error ?? 0} error, ${report.summary.bySeverity.warning ?? 0} warning) — ${report.stores.length} store(s) detected`);
      return undefined;
    }
    return report;
  }
};