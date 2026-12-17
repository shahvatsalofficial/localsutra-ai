// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {stat} from 'node:fs/promises';
import {scanRepo} from '../../core/scan.mjs';
import {compareBaseline, createBaseline} from '../../core/baseline.mjs';
import {seal} from '../../core/util.mjs';

export default {
  name: 'baseline',
  bool: [],
  value: ['action', 'path', 'baseline', 'fail-on'],
  help: '  baseline create  [--path DIR] [--out FILE]                 write the scan fingerprints\n  baseline compare [--path DIR] --baseline FILE [--fail-on error|warning|none]\n            exit 1 only when a new finding is at or above the threshold. Accepted fingerprints stay quiet.',
  async run(o, h) {
    const action = o.action;
    if (action !== 'create' && action !== 'compare') throw new h.UsageError('Use baseline create or baseline compare');
    const failOn = o['fail-on'] ?? 'error';
    if (!['error', 'warning', 'none'].includes(failOn)) throw new h.UsageError('--fail-on must be error, warning or none');
    const root = path.resolve(o.path ?? '.');
    let st;
    try { st = await stat(root); } catch { throw new h.UsageError('--path must be an existing directory'); }
    if (!st.isDirectory()) throw new h.UsageError('--path must be an existing directory');
    let scan;
    try { scan = await scanRepo({root}); }
    catch (e) { throw e; }
    if (action === 'create') {
      const baseline = createBaseline(scan);
      return seal({...baseline, summary: {findings: baseline.fingerprints.length}});
    }
    const file = h.required(o, 'baseline');
    const loaded = await h.loadJSON(file);
    let compared;
    try { compared = compareBaseline(scan, loaded, {failOn}); }
    catch (e) { throw new h.UsageError(e.message); }
    if (compared.exitNonZero) process.exitCode = 1;
    return seal(compared);
  }
};
