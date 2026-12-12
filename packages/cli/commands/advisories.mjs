// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {matchAdvisories, resolveAdvisoryBundle, ADVISORIES_REPORT_SCHEMA} from '../../core/advisories.mjs';
import {verifySeal, seal} from '../../core/util.mjs';

export default {
  name: 'advisories',
  bool: ['trust-unsealed'],
  value: ['inventory', 'bundle', 'profile'],
  help: '  advisories  [--inventory FILE] [--bundle FILE] [--profile FILE] [--trust-unsealed]\n            match installed stack versions to the offline advisory bundle (KEV > EPSS > severity); unknown version is cannot tell',
  async run(o, h) {
    const trust = Boolean(o['trust-unsealed']);
    const bundlePath = o.bundle ?? path.join(h.root, 'fixtures', 'intel', 'advisories', 'advisories-bundle.json');
    let bundleRecord;
    try {
      bundleRecord = await resolveAdvisoryBundle(bundlePath, h, {trustUnsealed: trust});
    } catch (e) {
      if (e.code === 'ENOENT') throw new h.UsageError(`Advisory bundle not found: ${path.basename(bundlePath)}`);
      const err = e instanceof h.UnsafeError ? e : new h.UnsafeError(e.message);
      if (e.code === 'SEAL') err.exitCode = 4;
      throw err;
    }

    let inventory;
    if (o.inventory) {
      try { inventory = await h.loadJSON(o.inventory); }
      catch (e) { throw new h.UnsafeError(e.message); }
    } else {
      let inventoryHost;
      try {
        ({inventoryHost} = await import('../../core/inventory.mjs'));
      } catch (e) {
        if (e?.code === 'ERR_MODULE_NOT_FOUND') inventoryHost = undefined;
        else throw e;
      }
      if (typeof inventoryHost !== 'function') {
        throw new h.UsageError('--inventory FILE is required until live inventory (B2) is available');
      }
      const invOpts = {};
      if (o.profile) invOpts.profilePath = path.resolve(o.profile);
      inventory = await inventoryHost(invOpts);
    }

    if (inventory.schema === 'localsutra.inventory.v1' && !verifySeal(inventory) && !trust) {
      throw new h.UnsafeError('Edited or unsealed inventory refused. Pass --trust-unsealed to continue.');
    }

    let report = matchAdvisories(inventory, bundleRecord.bundle, {now: new Date()});
    if (report.schema !== ADVISORIES_REPORT_SCHEMA) throw new h.UnsafeError('Internal advisories schema mismatch');
    const {evidence: _evidence, ...bare} = report;
    const limitations = bundleRecord.notice ? [...bare.limitations, bundleRecord.notice] : bare.limitations;
    report = seal({
      ...bare,
      limitations,
      inputs: {
        bundle: {path: path.basename(bundlePath), trust: bundleRecord.trust, sha256: bundleRecord.sha256},
        inventory: {source: o.inventory ? path.basename(o.inventory) : 'live'}
      }
    });
    return report;
  }
};