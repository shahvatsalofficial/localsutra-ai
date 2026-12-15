// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {startDashboard} from '../../ui/dashboard.mjs';

export default {
  name: 'ui',
  bool: [],
  value: ['report', 'port'],
  help: '  ui          --report FILE [--port N]                    read-only HTML on 127.0.0.1 from one local report; needs LOCALSUTRA_SERVER_TOKEN (24+ characters). No network.',
  async run(o, h) {
    const reportFile = h.required(o, 'report');
    const port = h.int(o, 'port', 0, 65535, 0);
    try {
      const started = await startDashboard({reportFile, token: process.env.LOCALSUTRA_SERVER_TOKEN, port});
      console.log(`LocalSutra UI listening on 127.0.0.1:${started.address.port}. Token not printed. Ctrl+C to stop.`);
    } catch (e) {
      if (e instanceof h.UsageError || e instanceof h.UnsafeError) throw e;
      if (/token|loopback|Placeholder|entropy/i.test(e.message || '')) throw new h.UnsafeError(e.message);
      throw new h.UsageError(e.message);
    }
  }
};
