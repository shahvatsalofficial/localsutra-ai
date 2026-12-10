// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {loadCatalog, recommend, whatsNew, verifyModelFile, parseBudget, TASKS} from '../../core/recommend.mjs';
import {hash, canonical} from '../../core/util.mjs';

export default {
  name: 'recommend',
  bool: ['trust-unsealed'],
  value: ['task', 'budget', 'context', 'catalog', 'profile', 'limit', 'whatsnew', 'verify-file', 'sha256'],
  help: [
    '  recommend  --task chat|code|rag|vision [--budget 12GB] [--context N] [--limit N] [--catalog FILE] [--profile FILE] [--trust-unsealed]',
    '             [--verify-file PATH --sha256 HEX]   models from the bundled sealed catalog that fit this machine comfortably (estimates)',
    '  recommend  --whatsnew OLD_CATALOG [--catalog FILE]   added, removed and changed rows between two catalog bundles'
  ].join('\n'),
  async run(o, h) {
    const file = o.catalog ?? path.join(h.root, 'fixtures', 'intel', 'models-catalog.json');
    const trustUnsealed = Boolean(o['trust-unsealed']);
    const load = async f => {
      try { return await loadCatalog(f, {trustUnsealed}); }
      catch (e) {
        if (e.code === 'ENOENT') throw new h.UsageError(`Catalog not found: ${path.basename(f)}`);
        const err = new h.UnsafeError(e.message);
        if (e.code === 'SEAL') err.exitCode = 4;
        throw err;
      }
    };
    if (o.whatsnew) {
      if (o['verify-file'] || o.sha256 || o.task) throw new h.UsageError('--whatsnew cannot be combined with --task, --verify-file or --sha256');
      return whatsNew(await load(file), await load(o.whatsnew));
    }
    const task = h.required(o, 'task');
    if (!TASKS.includes(task)) throw new h.UsageError(`--task must be one of ${TASKS.join(', ')}`);
    if (Boolean(o['verify-file']) !== Boolean(o.sha256)) throw new h.UsageError('--verify-file and --sha256 must be given together');
    let budgetGB;
    try { budgetGB = parseBudget(o.budget); } catch (e) { throw new h.UsageError(e.message); }
    const contextTokens = h.int(o, 'context', 128, 262144, undefined);
    const limit = h.int(o, 'limit', 1, 50, 5);
    const catalog = await load(file);
    let hardware, hardwareMeta;
    if (o.profile) {
      let loaded;
      try { loaded = h.acceptHardwareProfile(await h.loadJSON(o.profile), {trustUnsealed, fileName: path.basename(o.profile)}); }
      catch (e) { throw new h.UnsafeError(e.message); }
      hardware = loaded.report;
      hardwareMeta = {profileSource: loaded.profileSource, profileSha256: loaded.profileSha256, trust: loaded.trust};
    } else {
      hardware = h.profileHost();
      const {evidence: _evidence, ...bare} = hardware;
      hardwareMeta = {profileSource: 'this host', profileSha256: hash(canonical(bare)), trust: 'sealed'};
    }
    let fileCheck = null;
    if (o['verify-file']) {
      let r;
      try { r = await verifyModelFile(o['verify-file'], o.sha256); }
      catch (e) { throw new h.UsageError(`Model file check failed: ${e.message}`); }
      fileCheck = {file: path.basename(o['verify-file']), ...r};
      if (!r.matches) process.exitCode = 1;
    }
    return recommend({catalog, hardware, task, budgetGB, contextTokens, limit, hardwareMeta, fileCheck});
  }
};
