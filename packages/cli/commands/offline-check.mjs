// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {offlineReport} from '../../trust/offline.mjs';

export default {
  name: 'offline-check',
  bool: [],
  value: [],
  help: '  offline-check\n         say whether this process opened a network handle during this check. This does not prove the machine is offline',
  async run() {
    const report = await offlineReport();
    if (!report.ok) {
      const error = new Error(report.summary);
      error.result = report;
      throw error;
    }
    return report;
  }
};
