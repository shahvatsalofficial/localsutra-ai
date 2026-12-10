// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const pct = x => `${Math.round(x * 1000) / 10}%`;
export default {
  schema: 'localsutra.sanity.v1',
  title: 'LocalSutra model sanity check',
  blocks(r) {
    const b = [
      {t: 'verdict', v: r.verdict.toUpperCase().replace('_', ' '), note: r.notice},
      {t: 'meta', rows: [['Label', r.label], ['Prompts (count, measured)', r.promptCount], ['Temperature / seed (user-supplied defaults)', `${r.options.temperature} / ${r.options.seed}`], ['Endpoint', r.endpoint ?? 'not used']]}
    ];
    for (const m of r.models) {
      b.push({t: 'h', x: `Model: ${m.model}`});
      b.push({t: 'meta', rows: [['Chat template check', m.template.status], ['Template family', m.template.family], ['Generation', m.generation.status], ['Pass rate (measured)', m.passRate ? `${pct(m.passRate.value)} (${m.passRate.passed}/${m.passRate.total})` : 'unknown'], ['Determinism (measured)', m.determinism ? m.determinism.status : 'unknown']]});
      if (m.template.reason) b.push({t: 'note', x: `Template not checked: ${m.template.reason}`});
      if (m.template.checks.length) b.push({t: 'table', head: ['Template check', 'Status', 'Detail'], rows: m.template.checks.map(c => [c.id, c.status, c.detail])});
      if (m.results.length) b.push({t: 'table', head: ['Prompt id', 'Property', 'Result', 'Output tokens (runtime-reported)', 'Prompt sha256'], rows: m.results.map(x => [x.id, x.property, x.status === 'ran' ? (x.passed ? 'pass' : 'fail') : x.status, x.evalTokens ?? 'unknown', x.promptSha256.slice(0, 16)])});
    }
    if (r.comparison) {
      const c = r.comparison;
      b.push({t: 'h', x: 'Comparison (for example two quantisations)'});
      b.push(c.status === 'ran' ? {t: 'meta', rows: [['Pass-rate gap, A minus B, points (measured)', c.passRateGapPoints], ['Property agreement (measured)', pct(c.propertyAgreement)], ['Output fingerprint agreement (measured)', pct(c.outputFingerprintAgreement)], ['Mean word overlap (measured)', c.meanWordOverlap]]} : {t: 'note', x: c.note});
      if (c.status === 'ran') b.push({t: 'note', x: c.note});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
