// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {helpTopic, searchDocs, repoRoot} from '../help-topics.mjs';

// Offline chapter lookup. NO_COLOR and help's --plain are lead wiring in the
// CLI entry point, which should call helpTopic(..., {plain: true}). This
// command's own --plain flag does the same for `docs`. No network.

export default {
  name: 'docs',
  bool: ['plain'],
  value: ['search', 'topic'],
  help: '  docs      [--search TEXT] [--topic SLUG] [--plain]   offline titles and chapters from README.md and documents/md (no network)',
  async run(o, h) {
    const root = (o && o.root) || h?.root || repoRoot;
    if (o.search !== undefined) {
      const q = String(o.search);
      if (!q.trim() || q.length > 200 || /[\0\r\n]/.test(q)) {
        throw new h.UsageError('--search must be 1 to 200 characters on one line');
      }
      const titles = searchDocs(q, root);
      if (o.json) console.log(JSON.stringify({query: q, titles}, null, 2));
      else if (titles.length === 0) console.log(`No titles match "${q}".`);
      else console.log(titles.join('\n'));
      return;
    }
    const plain = Boolean(o.plain);
    const text = helpTopic(o.topic, root, {plain});
    if (typeof o.topic === 'string' && o.topic.trim() && text.startsWith('404 ')) process.exitCode = 1;
    console.log(text.endsWith('\n') ? text.slice(0, -1) : text);
  }
};
