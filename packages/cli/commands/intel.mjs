// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  bundleStatus,
  defaultIntelDir,
  importIntelBundle,
  resolveBundlePath,
  syncIntelBundle,
  verifyBundle,
} from '../../core/intel-bundle.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const FIXTURE_BUNDLE_DIR = path.join(ROOT, 'fixtures', 'intel', 'bundle');

export const deps = {fetch: null, now: null, intelDir: null};

function actions(o) {
  return [['sync', o.sync], ['status', o.status], ['verify', o.verify], ['import', o.import !== undefined]].filter(([, on]) => on);
}

export default {
  name: 'intel',
  bool: ['sync', 'status', 'verify'],
  value: ['import', 'bundle', 'url', 'dir'],
  help: [
    '  intel   [--status] [--verify] [--bundle PATH] [--dir DIR]',
    '          [--sync --url HTTPS_URL] [--import FILE] [--dir DIR]',
    '          offline intel bundle: status, verify seal+signature, air-gap import, or allow-listed sync only',
  ].join('\n'),
  async run(o, h) {
    const picked = actions(o);
    if (picked.length !== 1) throw new h.UsageError('Pass exactly one of --sync, --import FILE, --status, or --verify');

    const dir = o.dir ? path.resolve(o.dir) : (deps.intelDir ?? defaultIntelDir());
    const bundlePath = resolveBundlePath(o.bundle, dir);
  const now = deps.now ?? Date.now;
    const baseOpts = {dir, now: typeof now === 'function' ? now() : now, fs: undefined};

    if (o.status) return bundleStatus(bundlePath, baseOpts);

    if (o.verify) return verifyBundle(bundlePath, baseOpts);

    if (o.import) {
      try {
        const {verify} = await importIntelBundle(o.import, {dir, trustUnsealed: Boolean(o['trust-unsealed'])});
        return verify;
      } catch (e) {
        if (/UsageError|UnsafeError/.test(e.constructor?.name)) throw e;
        throw new h.UnsafeError(e.message);
      }
    }

    if (o.sync) {
      const url = h.required(o, 'url');
      const fetchFn = deps.fetch ?? globalThis.fetch;
      if (typeof fetchFn !== 'function') throw new h.UsageError('fetch is not available in this environment');
      return syncIntelBundle(url, {...baseOpts, fetch: fetchFn, dir});
    }

    throw new h.UsageError('No intel action selected');
  },
};