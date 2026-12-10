// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {verifySeal, hash, canonical} from '../../core/util.mjs';
import {diagnose, collectFacts} from '../../core/diagnose.mjs';

const REPORTS = {measure: 'localsutra.measure.v1', infer: 'localsutra.inference.v1', runtime: 'localsutra.runtime.v1', model: 'localsutra.model.v1', exactfit: 'localsutra.exactfit.v1'};
const KEY = {measure: 'measure', infer: 'inference', runtime: 'runtime', model: 'model', exactfit: 'exactfit'};

export default {
  name: 'diagnose',
  bool: ['trust-unsealed', 'live'],
  value: ['profile', 'measure', 'infer', 'runtime', 'model', 'exactfit', 'facts', 'error'],
  help: '  diagnose  [--profile FILE] [--measure FILE] [--infer FILE] [--runtime FILE] [--model FILE] [--exactfit FILE] [--facts FILE] [--error TEXT] [--live] [--trust-unsealed]   rank likely causes of slow or failing local AI; prints fix commands, never runs them',
  async run(o, h) {
    const trust = Boolean(o['trust-unsealed']);
    const inputs = {};
    let facts = {};
    const given = ['profile', 'measure', 'infer', 'runtime', 'model', 'exactfit', 'facts', 'error'].some(k => o[k]);
    if (o.facts) {
      let f;
      try { f = await h.loadJSON(o.facts); } catch (e) { throw new h.UnsafeError(e.message); }
      if (!f || typeof f !== 'object' || Array.isArray(f)) throw new h.UsageError('--facts must be a JSON object');
      facts = {...f};
      inputs.facts = {trust: 'user-supplied', file: path.basename(o.facts)};
    }
    if (o.profile) {
      let loaded;
      try { loaded = h.acceptHardwareProfile(await h.loadJSON(o.profile), {trustUnsealed: trust, fileName: path.basename(o.profile)}); }
      catch (e) { throw new h.UnsafeError(e.message); }
      facts.hardware = loaded.report;
      inputs.hardware = {trust: loaded.trust, sha256: loaded.profileSha256, source: loaded.profileSource};
    }
    for (const [opt, schema] of Object.entries(REPORTS)) {
      if (!o[opt]) continue;
      let r;
      try { r = await h.loadJSON(o[opt]); } catch (e) { throw new h.UnsafeError(e.message); }
      if (!r || r.schema !== schema) throw new h.UsageError(`--${opt} must be a ${schema} report`);
      const sealed = verifySeal(r);
      if (!sealed && !trust) throw new h.UnsafeError(`Edited or unsealed ${opt} report refused. Pass --trust-unsealed to continue; the diagnose report will say unverified.`);
      facts[KEY[opt]] = r;
      inputs[KEY[opt]] = {trust: sealed ? 'sealed' : 'unverified', sha256: sealed ? r.evidence.sha256 : hash(canonical(r))};
    }
    if (o.error) facts.errors = [...(Array.isArray(facts.errors) ? facts.errors : []), String(o.error).slice(0, 400)];
    if (!given || o.live) {
      const live = collectFacts();
      if (!facts.hardware) {
        const hw = h.profileHost();
        facts.hardware = hw;
        const {evidence: _e, ...bare} = hw;
        inputs.hardware = {trust: 'sealed', sha256: hash(canonical(bare)), source: 'this host'};
      }
      facts = {...live, ...facts, env: {...live.env, ...(facts.env ?? {})}, system: {...live.system, ...(facts.system ?? {})}, listeningPorts: facts.listeningPorts ?? live.listeningPorts, collected: 'live'};
      inputs.environment = {trust: 'measured', source: 'this host'};
    }
    return diagnose(facts, {inputs});
  }
};
