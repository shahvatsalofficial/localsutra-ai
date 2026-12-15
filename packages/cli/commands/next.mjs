// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {nextChoice} from '../first-run.mjs';

function asProfile(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return null;
  if (report.schema === 'localsutra.hardware.v1' && report.profile && typeof report.profile === 'object' && !Array.isArray(report.profile)) return report.profile;
  if (typeof report.ramBytes === 'number') return report;
  return null;
}

export function formatNext(choice, {json = false} = {}) {
  if (json) {
    return JSON.stringify({
      schema: 'localsutra.next.v1',
      command: choice.command,
      why: choice.why,
      network: false
    }, null, 2);
  }
  return `Next: ${choice.command}\n${choice.why}`;
}

export default {
  name: 'next',
  bool: [],
  value: ['profile'],
  help: '  next      [--profile FILE] [--json]\n         what to do now from a local profile, or doctor when none was given; no network',
  async run(o, h) {
    if (o.out || o.format) throw new h.UsageError('next prints text to stdout and does not take --out or --format');
    let profile = null;
    if (o.profile) {
      let report;
      try { report = await h.loadJSON(o.profile); }
      catch (e) { throw new h.UsageError(e.code === 'ENOENT' ? 'profile file not found' : 'profile file could not be read'); }
      profile = asProfile(report);
      if (!profile) throw new h.UsageError('profile must be a localsutra.hardware.v1 report or a profile object with ramBytes');
    }
    console.log(formatNext(nextChoice(profile), {json: Boolean(o.json)}));
  }
};
