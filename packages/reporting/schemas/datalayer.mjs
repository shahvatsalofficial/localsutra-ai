// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.datalayer.v1',
  title: 'Data-layer intelligence (RAG stores)',
  blocks(r) {
    const s = r.summary;
    const b = [
      {t: 'verdict', v: s.findings === 0 ? 'NO_FINDINGS' : 'FINDINGS', note: 'Offline configuration scan. Version advisories need intel sync bundle. No findings is not proof of safety.'},
      {t: 'meta', rows: [['Stores detected (structural)', String(r.stores?.length ?? 0)], ['Findings (measured)', `${s.findings} (${s.bySeverity?.error ?? 0} error, ${s.bySeverity?.warning ?? 0} warning, ${s.bySeverity?.note ?? 0} note)`], ['Files considered', String(r.summaryFiles?.considered ?? 0)]]}
    ];
    if (r.stores?.length) {
      b.push({t: 'h', x: 'Detected stores'}, {t: 'table', head: ['Store', 'Version', 'Version label', 'Advisory check'], rows: r.stores.map(x => [x.title ?? x.store, x.version ?? 'unknown', x.versionLabel ?? 'unknown', x.advisoryCheck ?? 'not_run'])});
    }
    if (r.findings?.length) {
      b.push({t: 'h', x: 'Findings'}, {t: 'table', head: ['Severity', 'Store', 'Rule', 'Location', 'Setting', 'Fix'], rows: r.findings.map(f => [f.severity, f.store, f.ruleId, `${f.file}:${f.line}`, f.setting ?? '', f.fix])});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};