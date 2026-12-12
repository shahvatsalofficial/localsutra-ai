// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.vex.v1',
  title: 'VEX (vulnerability exploitability)',
  blocks(r) {
    const b = [
      {
        t: 'verdict',
        v: 'BUNDLE_DERIVED_VEX',
        note: r.bundleDate && r.bundleDate !== 'unknown'
          ? `no known issue in bundle dated ${r.bundleDate} applies only to components not listed below`
          : 'bundle date unknown; treat statements as stale'
      }
    ];
    b.push({t: 'h', x: 'Product'}, {t: 'p', x: r.product ?? 'unknown'});
  if (r.statements?.length) {
      b.push(
        {t: 'h', x: 'Statements'},
        {t: 'table', head: ['Vulnerability', 'Status', 'Notes'], rows: r.statements.map(s => [
          s.vulnerability?.name ?? 'unknown',
          s.status ?? 'unknown',
          s.statusNotes ?? ''
        ])}
      );
    } else b.push({t: 'p', x: 'No vulnerability statements in this VEX document.'});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};