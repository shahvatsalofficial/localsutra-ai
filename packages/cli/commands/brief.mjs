// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {brief} from '../../core/brief.mjs';
import {verifySeal} from '../../core/util.mjs';

export default {
  name: 'brief',
  bool: ['trust-unsealed'],
  value: ['previous', 'current'],
  help: '  brief  --previous FILE --current FILE [--trust-unsealed]\n         offline diff of intel stack snapshots: new advisories, newly KEV-listed, EOL reached, model hash changes',
  async run(o, h) {
    const trust = Boolean(o['trust-unsealed']);
    const loadSide = async (flag, value) => {
      let report;
      try { report = await h.loadJSON(value ?? h.required(o, flag)); }
      catch (e) { throw new h.UnsafeError(`Could not read --${flag}: ${e.message}`); }
      if (!trust && !verifySeal(report)) throw new h.UnsafeError('Report seal invalid. Pass --trust-unsealed to continue.');
      return report;
    };
    const previous = await loadSide('previous', o.previous);
    const current = await loadSide('current', o.current);
    try { return brief(previous, current); }
    catch (e) { throw new h.UsageError(e.message); }
  }
};