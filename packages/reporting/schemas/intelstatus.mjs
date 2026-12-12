// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.intelstatus.v1',
  title: 'Intel bundle status',
  blocks(r) {
    const b = [
      {t: 'verdict', v: r.status?.toUpperCase?.() ?? 'UNKNOWN', note: r.notice ?? 'Offline intel bundle age and integrity.'},
      {t: 'meta', rows: [
        ['Bundle path', r.bundlePath ?? 'n/a'],
        ['Version', r.bundleVersion ?? 'n/a'],
        ['Generated at', r.generatedAt ?? 'n/a'],
        ['Age (days)', r.ageDays ?? 'n/a'],
        ['Stale level', r.stale ?? 'unknown'],
        ['May claim "no known issue"', r.canClaimNoKnownIssue ? 'yes (within freshness window)' : 'no'],
        ['Verify OK', r.verify?.ok === true ? 'yes' : r.verify?.ok === false ? 'no' : 'not run'],
      ]},
    ];
    if (r.error) b.push({t: 'note', x: r.error});
    if (r.sources?.length) {
      b.push({t: 'h', x: 'Data sources (licences)'});
      b.push({t: 'table', head: ['Name', 'Licence', 'URL'], rows: r.sources.map(s => [s.name, s.licence, s.url])});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  },
};