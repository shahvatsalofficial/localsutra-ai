// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {watchSchedule} from '../../core/brief.mjs';

export default {
  name: 'watch',
  bool: ['install-schedule', 'write'],
  value: ['platform', 'command', 'out-file'],
  help: [
    '  watch  [--install-schedule] [--platform linux|darwin|windows] --command CMD [--out-file FILE] [--write]',
    '         print cron/systemd/launchd/Task Scheduler unit text for a scheduled intel re-check (does not install unless you apply it yourself; --write only saves the text locally)'
  ].join('\n'),
  async run(o, h) {
    if (!o['install-schedule'] && !o.command) throw new h.UsageError('Pass --install-schedule with --command to generate schedule text');
    const command = o.command ?? 'localsutra brief --previous previous.json --current current.json';
    const platform = o.platform ?? process.platform;
    const outFile = o['out-file'];
    try {
      return await watchSchedule({platform, command, outFile, write: Boolean(o.write)});
    } catch (e) {
      throw new h.UsageError(e.message);
    }
  }
};