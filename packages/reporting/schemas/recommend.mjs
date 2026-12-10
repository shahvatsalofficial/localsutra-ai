// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const row = x => [x.rank, x.id, `${x.parametersB}B ${x.quantisation} (~${x.bitsPerWeightEffective} bit)`, `${x.fit.likelyGB} GB likely, ${x.fit.worstGB} GB worst (estimated)`, x.fit.kvCacheGB == null ? 'unknown' : `${x.fit.kvCacheGB} GB (estimated)`, `${x.license.name}; commercial: ${x.license.commercialUse}; gated: ${x.license.gated ?? 'unknown'}`, x.source.url];
const head = ['#', 'Model', 'Size / quantisation', 'Memory needed', 'KV cache', 'Licence', 'Source'];

export default {
  schema: 'localsutra.recommend.v1',
  title: 'Model Recommendation (estimates)',
  blocks(r) {
    const b = [];
    const i = r.inputs;
    b.push({t: 'verdict', v: r.recommendations.length ? 'fits_comfortably' : 'not_evaluated', note: r.tradeoff});
    b.push({t: 'meta', rows: [
      ['Task', i.task], ['Budget', i.budgetGB ? `${i.budgetGB.value} GB (${i.budgetGB.label})` : 'none'], ['Context', `${i.contextTokens.value} tokens (${i.contextTokens.label})`],
      ['Catalog', `${i.catalog.bundleVersion}, ${i.catalog.generatedAt}, ${i.catalog.trust}`], ['Hardware source', `${i.profileSource} (${i.hardwareTrust})`],
      ['Rows', `${r.counts.catalogRows} in catalog, ${r.counts.taskMatches} for this task, ${r.counts.comfortable} comfortable, ${r.counts.tight} tight, ${r.counts.unknown} not evaluated`]
    ]});
    if (r.fileCheck) b.push({t: 'meta', rows: [['Model file', r.fileCheck.file], ['SHA-256 (measured)', r.fileCheck.sha256], ['Expected (user-supplied)', r.fileCheck.expectedSha256], ['Match', r.fileCheck.matches ? 'yes' : 'no']]});
    b.push({t: 'h', x: 'Fits comfortably'});
    b.push(r.recommendations.length ? {t: 'table', head, rows: r.recommendations.map(row)} : {t: 'note', x: 'None.'});
    if (r.recommendations.length) b.push({t: 'h', x: 'Why'}, {t: 'list', items: r.recommendations.map(x => `${x.id}: ${x.why}`)});
    const warn = [...r.recommendations, ...r.tight].flatMap(x => x.warnings.map(w => `${x.id}: ${w.text}`));
    if (warn.length) b.push({t: 'h', x: 'Licence and access warnings (check the original licence)'}, {t: 'list', items: warn});
    if (r.tight.length) b.push({t: 'h', x: 'Tight (may load, little headroom)'}, {t: 'table', head, rows: r.tight.map(row)});
    if (r.notEvaluated.length) b.push({t: 'h', x: 'Not evaluated (cannot be recommended)'}, {t: 'table', head: ['Model', 'Reason'], rows: r.notEvaluated.map(x => [x.id, x.reason])});
    if (r.excluded.length) b.push({t: 'h', x: 'Excluded'}, {t: 'table', head: ['Model', 'Reason'], rows: r.excluded.map(x => [x.id, x.reason])});
    b.push({t: 'note', x: r.licenceNote}, {t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
