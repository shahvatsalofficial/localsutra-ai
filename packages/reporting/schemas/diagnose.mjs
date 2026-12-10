// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

const list = a => (a && a.length ? a.join('; ') : 'none');

export default {
  schema: 'localsutra.diagnose.v1',
  title: 'Diagnose: why is my local AI slow or failing?',
  blocks(r) {
    const b = [];
    b.push({t: 'verdict', v: r.verdict, note: r.notice});
    b.push({t: 'meta', rows: [['Top cause', r.topCause ?? 'none found'], ['System changes made', r.systemChanges], ['Operating system', r.os], ['Rules checked', String(r.rulesChecked)], ['Facts SHA-256', r.inputs?.factsSha256 ?? 'n/a'], ['Not known', list(r.unknownFacts)]]});
    if (r.inputs && Object.keys(r.inputs).filter(k => k !== 'factsSha256').length) {
      b.push({t: 'h', x: 'Inputs'}, {t: 'table', head: ['Input', 'Trust', 'Source'], rows: Object.entries(r.inputs).filter(([k]) => k !== 'factsSha256').map(([k, v]) => [k, v.trust ?? 'unknown', v.source ?? v.file ?? v.sha256 ?? ''])});
    }
    if (r.causes.length) {
      b.push({t: 'h', x: 'Ranked causes (heuristic confidence, not proof)'});
      b.push({t: 'table', head: ['#', 'Cause', 'Severity', 'Confidence (heuristic)', 'Guide'], rows: r.causes.map(c => [c.rank, c.title, c.severity, c.confidence.toFixed(2), c.docs])});
      for (const c of r.causes) {
        b.push({t: 'h', x: `${c.rank}. ${c.title}`});
        b.push({t: 'list', items: c.evidence.map(e => `[${e.label}] ${e.text}`)});
        b.push({t: 'note', x: c.cause});
        b.push({t: 'note', x: c.fix.notice});
        b.push({t: 'code', x: c.fix.commands.join('\n')});
        b.push({t: 'note', x: `Expected result: ${c.expect}`});
      }
    } else b.push({t: 'note', x: 'No rule matched the facts supplied. Missing facts are listed under "Not known"; add them and run again.'});
    if (r.errorMatches.length) b.push({t: 'h', x: 'Error messages recognised'}, {t: 'table', head: ['Catalogue code', 'Text', 'Likely causes'], rows: r.errorMatches.map(e => [e.code, e.text, e.causes.join(', ')])});
    b.push({t: 'h', x: 'Rules that did not match'}, {t: 'list', items: [list(r.notMatched)]});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
