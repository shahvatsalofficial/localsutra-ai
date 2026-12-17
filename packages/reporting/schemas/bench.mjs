// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.bench.v1',
  title: 'Local runtime bench',
  blocks(r) {
    const m = r.measurement;
    const s = r.simulation;
    const rows = [
      ['Network', r.network],
      ['Tokens per second', m?.tokensPerSec == null ? 'unknown' : String(m.tokensPerSec)],
      ['Token source', m?.tokenSource ?? 'not run'],
      ['Time to first token (ms)', m?.ttftMs == null ? 'unknown' : String(m.ttftMs)],
      ['Time source', m?.ttftSource ?? 'not run'],
      ['Replaces a speed estimate', m?.replacesEstimate === true ? 'yes, for this measured run' : 'no']
    ];
    const blocks = [
      {t: 'meta', rows},
      {t: 'note', x: 'A measured tokens-per-second value is the number to quote for this model on this machine. A memory simulation does not supply that number.'}
    ];
    if (s) blocks.push({t: 'h', x: 'Memory simulation (estimated)'}, {t: 'meta', rows: [['RAM bytes', String(s.ramBytes)], ['Free RAM bytes', String(s.freeRamBytes)], ['Tokens per second', 'unknown']]});
    blocks.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return blocks;
  }
};
