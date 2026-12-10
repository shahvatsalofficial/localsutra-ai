// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {validatePolicy, policyCheckReport} from '../../core/policy.mjs';
import {verifySeal} from '../../core/util.mjs';

// Test seam: tests supply a fixed host profile so no real command is run.
export const deps = {hostProfile: null};
const EXPECTED = {runtime: 'localsutra.runtime.v1', scan: 'localsutra.scan.v1', exposure: 'localsutra.exposure.v1'};

export default {
  name: 'check',
  bool: ['trust-unsealed'],
  value: ['policy', 'profile', 'runtime', 'scan', 'exposure'],
  help: '  check  --policy FILE [--profile FILE] [--runtime FILE] [--scan FILE] [--exposure FILE] [--trust-unsealed]\n         evaluate localsutra-policy.json against sealed reports. Exit 0 pass, 1 violation, 3 unsafe input (for MDM and CI)',
  async run(o, h) {
    const trust = Boolean(o['trust-unsealed']);
    const policyFile = h.required(o, 'policy');
    let policy;
    try { policy = validatePolicy(await h.loadJSON(policyFile)); }
    catch (e) { throw new h.UnsafeError(`Policy refused: ${e.message}`); }

    const inputs = {policy: {file: path.basename(policyFile)}};
    const facts = {};
    let accepted;
    try {
      if (o.profile) accepted = h.acceptHardwareProfile(await h.loadJSON(o.profile), {trustUnsealed: trust, fileName: path.basename(o.profile)});
      else {
        const host = (deps.hostProfile ?? h.profileHost)();
        accepted = h.acceptHardwareProfile(host, {trustUnsealed: true, fileName: 'this host'});
        accepted = {...accepted, trust: 'sealed', profileSource: 'this host'};
      }
    } catch (e) { throw new h.UnsafeError(e.message); }
    facts.hardware = accepted.report;
    inputs.profile = {source: accepted.profileSource, trust: accepted.trust, sha256: accepted.profileSha256};

    for (const kind of ['runtime', 'scan', 'exposure']) {
      if (!o[kind]) continue;
      let report;
      try { report = await h.loadJSON(o[kind], 5_000_000); }
      catch (e) { throw new h.UnsafeError(`--${kind} could not be read: ${e.message}`); }
      if (report?.schema !== EXPECTED[kind]) throw new h.UnsafeError(`--${kind} must be a ${EXPECTED[kind]} report`);
      const sealed = verifySeal(report);
      if (!sealed && !trust) throw new h.UnsafeError(`Unsealed or edited ${kind} report refused. Pass --trust-unsealed to continue; the check report will say unverified.`);
      facts[kind] = report;
      inputs[kind] = {file: path.basename(o[kind]), trust: sealed ? 'sealed' : 'unverified'};
    }

    const report = policyCheckReport({policy, facts, inputs});
    if (report.violations.length) process.exitCode = 1;
    return report;
  }
};
