// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {checkExposure} from '../../core/exposure.mjs';

export default {
  name: 'exposure',
  bool: [],
  value: ['path', 'probe-address'],
  help: '  exposure  [--path DIR] [--probe-address IP]\n            read-only check: can anything beyond loopback reach your local AI ports? (listeners + config patterns; optional local TCP probe to your LAN IP)',
  async run(o, h) {
    let root;
    if (o.path) {
      try {
        const st = await (await import('node:fs/promises')).stat(path.resolve(o.path));
        if (!st.isDirectory()) throw new Error('not a directory');
        root = path.resolve(o.path);
      } catch {
        throw new h.UsageError('--path must be an existing directory');
      }
    }
    const probe = o['probe-address'];
    let report;
    try {
      report = await checkExposure({
        files: root ? {root} : undefined,
        probeAddress: probe,
        env: process.env
      });
    } catch (e) {
      throw new h.UsageError(e.message);
    }
    if (probe && report.probeError) throw new h.UsageError(report.probeError);
    if (report.verdict === 'exposure_indicators') process.exitCode = 1;
    if (o.quiet) {
      console.log(`localsutra exposure: ${report.verdict} (${report.summary.exposedListeners} exposed listener(s), ${report.summary.errors} error-class finding(s))`);
      return undefined;
    }
    return report;
  }
};