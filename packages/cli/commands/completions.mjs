// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {completionScript} from '../completions.mjs';

export default {
  name: 'completions',
  bool: [],
  value: ['shell'],
  help: '  completions --shell bash|zsh|fish|powershell\n         print a completion script to stdout',
  async run(o, h) {
    if (o.out || o.format || o.json) throw new h.UsageError('completions writes a shell script to stdout and does not take --out, --format or --json');
    const shell = h.required(o, 'shell');
    try { console.log(completionScript(shell)); }
    catch (e) { throw new h.UsageError(e.message); }
  }
};
