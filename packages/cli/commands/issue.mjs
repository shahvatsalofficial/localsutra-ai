// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {VERSION} from '../../core/version.mjs';
import {GITHUB_ISSUE_PASTE, buildIssueMarkdown, githubIssueUrl, hostIdentity} from '../../trust/support.mjs';

const DOC = ['documents', 'md', '18-error-codes.md'];

async function loadErrorDoc(root) {
  const file = path.join(root, ...DOC);
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > 1_000_000) return null;
    return await readFile(file, 'utf8');
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    throw e;
  }
}

export default {
  name: 'issue',
  bool: ['github'],
  value: ['command', 'code', 'error'],
  help: '  issue  [--command NAME] [--code CODE] [--error TEXT] [--github]   print a redacted support note on this machine; --github prints a title-only URL and you paste the body',
  async run(o, h) {
    if (o.error != null && String(o.error).length > 16000) throw new h.UsageError('--error is too long');
    if (o.command != null && String(o.command).length > 200) throw new h.UsageError('--command is too long');
    if (o.code != null && String(o.code).length > 80) throw new h.UsageError('--code is too long');
    let docText = null;
    try { docText = await loadErrorDoc(h.root); }
    catch { throw new h.UnsafeError('Could not read error codes'); }
    const identity = h.identity ?? hostIdentity();
    const {markdown} = buildIssueMarkdown({
      version: VERSION,
      platform: process.platform,
      node: process.version,
      command: o.command ?? '',
      code: o.code ?? '',
      error: o.error ?? '',
      identity,
      docText
    });
    console.log(markdown);
    if (o.github) {
      console.log(GITHUB_ISSUE_PASTE);
      console.log(githubIssueUrl({command: o.command ?? '', code: o.code ?? '', identity}));
    }
  }
};
