// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {applyPrivacyLevel, PRIVACY_LEVELS} from '../../trust/privacy-levels.mjs';

export default {
  name: 'redact',
  bool: [],
  value: ['report', 'level'],
  help: '  redact    --report FILE [--level minimal|standard|full]   print the report JSON with a privacy level (default standard)',
  async run(o, h) {
    const file = h.required(o, 'report');
    const level = o.level === undefined ? 'standard' : o.level;
    if (typeof level !== 'string' || !PRIVACY_LEVELS.includes(level)) {
      throw new h.UsageError('--level must be minimal, standard, or full');
    }
    let report;
    try { report = await h.loadJSON(file); }
    catch (e) { throw new h.UnsafeError(e.message); }
    const redacted = applyPrivacyLevel(report, level);
    console.log(JSON.stringify(redacted, null, 2));
  }
};
