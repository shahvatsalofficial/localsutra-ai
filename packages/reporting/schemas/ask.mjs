// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.ask.v1',
  title: 'Intel ask (offline bundle)',
  blocks(r) {
    const b = [
      {t: 'meta', rows: [['Question', r.question], ['Bundle date', r.bundleDate ?? 'unknown'], ['Bundle source', r.bundleSource ?? 'unknown']]}
    ];
    if (r.matches?.length) {
      b.push({t: 'h', x: 'Answers (from bundle only)'}, {t: 'table', head: ['Product', 'Installed version', 'Answer', 'Advisories', 'KEV listed', 'Bundle date'], rows: r.matches.map(m => [m.product, m.installedVersion, m.answer, String(m.matchedAdvisories ?? 0), String(m.kevListed ?? false), m.bundleDate])});
    } else b.push({t: 'note', x: 'No product match in the question.'});
    if (r.unknown?.length) b.push({t: 'h', x: 'Unknown / cannot tell'}, {t: 'list', items: r.unknown});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};