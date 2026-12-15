// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {formatResults, validatePublished} from '../../trust/results-db.mjs';

export default {
  name: 'results',
  bool: [],
  value: [],
  help: '  results\n         print the published community results table; every row is labelled user-submitted',
  async run(o, h) {
    void o;
    if (!h?.root || typeof h.root !== 'string') throw new h.UsageError('results needs a repository root');
    const file = path.join(h.root, 'data', 'results', 'published.json');
    let doc;
    try { doc = await h.loadJSON(file); }
    catch (e) {
      if (e instanceof h.UsageError || e instanceof h.UnsafeError) throw e;
      const message = String(e?.message ?? '');
      if (/not valid JSON|JSON nesting|JSON key|JSON string|JSON array|JSON has too many/i.test(message)) throw new h.UsageError(message);
      throw new h.UsageError('Could not read data/results/published.json');
    }
    const checked = validatePublished(doc);
    if (!checked.ok) throw new h.UnsafeError(`Results database rejected: ${checked.reasons.join(', ')}`);
    console.log(formatResults(doc));
  }
};
