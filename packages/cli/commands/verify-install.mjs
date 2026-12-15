// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {stat} from 'node:fs/promises';
import {verifyInstall} from '../../trust/verify-install.mjs';

export default {
  name: 'verify-install',
  bool: [],
  value: ['root', 'manifest'],
  help: '  verify-install --manifest FILE [--root DIR]\n         compare files in an install tree to a sha256 manifest. Exit 1 when a listed file changed, is missing, or is refused',
  async run(o, h) {
    const root = path.resolve(o.root ?? '.');
    let info;
    try { info = await stat(root); }
    catch { throw new h.UsageError('--root must be an existing directory'); }
    if (!info.isDirectory()) throw new h.UsageError('--root must be an existing directory');
    const manifestPath = h.required(o, 'manifest');
    let manifest;
    try { manifest = await h.loadJSON(manifestPath); }
    catch (error) { throw new h.UsageError(`--manifest could not be read: ${error.message}`); }
    return verifyInstall(root, manifest);
  }
};
