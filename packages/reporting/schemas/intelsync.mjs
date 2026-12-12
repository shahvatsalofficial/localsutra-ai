// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.intelsync.v1',
  title: 'Intel bundle sync',
  blocks(r) {
    const b = [
      {t: 'verdict', v: r.ok ? 'SYNCED' : 'FAILED', note: 'Network use was limited to an allow-listed https host.'},
      {t: 'meta', rows: [
        ['URL', r.url ?? 'n/a'],
        ['Host', r.host ?? 'n/a'],
        ['Directory', r.dir ?? 'n/a'],
        ['Bytes', r.bytes ?? 'n/a'],
        ['Bundle version', r.bundleVersion ?? 'n/a'],
        ['Generated at', r.generatedAt ?? 'n/a'],
      ]},
    ];
    if (r.error) b.push({t: 'note', x: r.error});
    if (r.verify) {
      b.push({t: 'h', x: 'Verify after download'});
      b.push({t: 'meta', rows: [['Seal', r.verify.sealOk ? 'pass' : 'fail'], ['Identity', r.verify.identityOk ? 'pass' : 'fail']]});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  },
};