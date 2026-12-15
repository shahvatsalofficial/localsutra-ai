// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {mkdir, readFile, realpath, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {VERSION} from '../../core/version.mjs';
import {assertSafeInclude, assertSafeOutPath, buildSupportBundle, hostIdentity} from '../../trust/support.mjs';
import {assertSafeZipName, zipStore} from '../../trust/zip-store.mjs';

async function loadErrorDoc(root) {
  const file = path.join(root, 'documents', 'md', '18-error-codes.md');
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > 1_000_000) return null;
    return await readFile(file, 'utf8');
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    throw e;
  }
}

async function readInclude(filePath, cwd) {
  let abs;
  try { abs = assertSafeInclude(filePath, cwd); }
  catch (e) { throw Object.assign(new Error(e.message), {refuse: true}); }
  let rootReal;
  let real;
  try {
    rootReal = await realpath(path.resolve(cwd || '.'));
    real = await realpath(abs);
  } catch { throw Object.assign(new Error('Include file refused'), {refuse: true}); }
  const rel = path.relative(rootReal, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw Object.assign(new Error('Path traversal refused'), {refuse: true});
  const name = path.basename(real);
  try { assertSafeZipName(name); }
  catch { throw Object.assign(new Error('Include file refused'), {refuse: true}); }
  if (name === 'issue.md' || name === 'manifest.json') throw Object.assign(new Error('Include file refused'), {refuse: true});
  let info;
  try { info = await stat(real); }
  catch { throw Object.assign(new Error('Include file refused'), {refuse: true}); }
  if (!info.isFile() || info.size > 262144) throw Object.assign(new Error('Include file refused'), {refuse: true});
  const text = await readFile(real, 'utf8');
  return {name, text};
}

export default {
  name: 'support-bundle',
  bool: [],
  value: ['command', 'code', 'error', 'include'],
  help: '  support-bundle  --out FILE.zip [--command NAME] [--code CODE] [--error TEXT] [--include FILE]   write a STORE zip (no compression) with a redacted note and manifest; nothing is uploaded',
  async run(o, h) {
    const out = h.required(o, 'out');
    if (o.error != null && String(o.error).length > 16000) throw new h.UsageError('--error is too long');
    try { assertSafeOutPath(out); }
    catch (e) { throw new h.UnsafeError(e.message); }
    let docText = null;
    try { docText = await loadErrorDoc(h.root); }
    catch { throw new h.UnsafeError('Could not read error codes'); }
    const identity = h.identity ?? hostIdentity();
    const files = [];
    if (o.include) {
      try { files.push(await readInclude(o.include, h.cwd ?? process.cwd())); }
      catch (e) { throw new h.UnsafeError(e.refuse ? e.message : 'Include file refused'); }
    }
    let packed;
    try {
      const built = buildSupportBundle({
        version: VERSION,
        platform: process.platform,
        node: process.version,
        command: o.command ?? '',
        code: o.code ?? '',
        error: o.error ?? '',
        identity,
        docText,
        files
      });
      packed = zipStore(built.entries.map(entry => ({name: entry.name, data: Buffer.from(entry.data, 'utf8')})));
    } catch (e) {
      throw new h.UnsafeError(e.message || 'Support bundle refused');
    }
    try {
      await mkdir(path.dirname(path.resolve(out)), {recursive: true});
      await writeFile(out, packed, {flag: o.force ? 'w' : 'wx'});
    } catch (e) {
      if (e && e.code === 'EEXIST') throw new h.UsageError('Output file exists. Pass --force to overwrite.');
      throw new h.UnsafeError('Could not write the support bundle');
    }
    console.log(`Wrote support bundle with ${files.length + 2} files. Nothing was sent.`);
  }
};
