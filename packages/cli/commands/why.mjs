// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {seal, verifySeal} from '../../core/util.mjs';
import {explain, numericPaths, labelFor, unlabelledNumbers, labelTable} from '../../core/evidence.mjs';

export default {
  name: 'why',
  bool: ['list', 'trust-unsealed'],
  value: ['report', 'field'],
  help: '  why       --report FILE --field PATH [--trust-unsealed]   where does this number come from: label, method, formula, inputs\n  why       --report FILE --list                            every number in the report with its label (exit 1 if any is unlabelled)',
  async run(o, h) {
    const file = h.required(o, 'report');
    const report = await h.loadJSON(file, 5_000_000);
    const sealed = verifySeal(report);
    if (!sealed && !o['trust-unsealed']) throw new h.UnsafeError('Unsealed or edited report refused. Pass --trust-unsealed to continue; the answer will say unverified.');
    const base = {schema: 'localsutra.why.v1', report: {file: path.basename(file), schema: report.schema ?? null, trust: sealed ? 'sealed' : 'unverified'}};
    if (o.list) {
      const missing = unlabelledNumbers(report);
      if (missing.length) process.exitCode = 1;
      return seal({...base, mode: 'list', table: labelTable(report).map(x => ({field: x.pattern, source: x.source, method: x.method, text: x.how})), unlabelled: missing.slice(0, 200), unlabelledCount: missing.length});
    }
    const field = h.required(o, 'field');
    if (!/^[A-Za-z0-9_.*-]{1,200}$/.test(field)) throw new h.UsageError('--field must be a dotted path such as estimate.rangeGB.likely or results.0.estimate.weightsGB');
    const answer = explain(report, field);
    if (!answer) throw new h.UsageError(`Field not found in the report: ${field}`);
    if (!answer.labelled) process.exitCode = 1;
    return seal({...base, mode: 'field', answer});
  }
};

export {numericPaths, labelFor};
