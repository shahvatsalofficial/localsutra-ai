// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const bundle = x => `${x.bundleVersion}, ${x.generatedAt}, ${x.trust}, sha256 ${x.sha256.slice(0, 16)}`;

export default {
  schema: 'localsutra.whatsnew.v1',
  title: 'Catalog Changes (what is new)',
  blocks(r) {
    const b = [
      {t: 'meta', rows: [['New bundle', bundle(r.inputs.newBundle)], ['Old bundle', bundle(r.inputs.oldBundle)], ['Added / removed / changed', `${r.summary.added} / ${r.summary.removed} / ${r.summary.changed}`]]},
      {t: 'h', x: 'Added'}
    ];
    b.push(r.added.length ? {t: 'table', head: ['Model', 'Family', 'Size', 'Quantisation', 'Source'], rows: r.added.map(x => [x.id, x.family, x.parametersB == null ? 'unknown' : `${x.parametersB}B`, x.quantisation, x.source.url])} : {t: 'note', x: 'None.'});
    b.push({t: 'h', x: 'Removed'}, r.removed.length ? {t: 'table', head: ['Model', 'Family'], rows: r.removed.map(x => [x.id, x.family])} : {t: 'note', x: 'None.'});
    b.push({t: 'h', x: 'Changed'}, r.changed.length ? {t: 'table', head: ['Model', 'Fields', 'Before', 'After'], rows: r.changed.map(x => [x.id, x.fields.join(', '), JSON.stringify(x.from), JSON.stringify(x.to)])} : {t: 'note', x: 'None.'});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
