// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {ask} from '../../core/brief.mjs';
import {verifySeal} from '../../core/util.mjs';

export default {
  name: 'ask',
  bool: ['trust-unsealed'],
  value: ['question', 'bundle', 'inventory'],
  help: '  ask  --question TEXT --bundle FILE [--inventory FILE] [--trust-unsealed]\n       answer from the offline intel bundle and optional inventory only (no network)',
  async run(o, h) {
    const trust = Boolean(o['trust-unsealed']);
    const question = h.required(o, 'question');
    let bundle;
    try { bundle = await h.loadJSON(h.required(o, 'bundle')); }
    catch (e) { throw new h.UnsafeError(`--bundle could not be read: ${e.message}`); }
    if (!trust && bundle.evidence && !verifySeal(bundle)) throw new h.UnsafeError('Bundle seal invalid. Pass --trust-unsealed to continue.');
    let inventory = null;
    if (o.inventory) {
      try { inventory = await h.loadJSON(o.inventory); }
      catch (e) { throw new h.UnsafeError(`--inventory could not be read: ${e.message}`); }
      if (!trust && inventory.evidence && !verifySeal(inventory)) throw new h.UnsafeError('Inventory seal invalid. Pass --trust-unsealed to continue.');
    }
    try { return ask(question, {bundle, inventory: inventory ?? {components: []}}); }
    catch (e) { throw new h.UsageError(e.message); }
  }
};