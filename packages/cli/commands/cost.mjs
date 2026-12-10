// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {costReport, measurePower, estimatePower, deviceClassFromProfile, tokensPerSecondFromReport} from '../../core/cost.mjs';

// Test seam: tests replace these so no real hardware, command or sysfs file is touched.
export const deps = {measurePower, estimatePower, deviceClassFromProfile, hostProfile: null};

export default {
  name: 'cost',
  bool: ['measure-power'],
  value: ['infer', 'speed', 'tps', 'watts', 'electricity', 'currency', 'api-in', 'api-out', 'grid-co2', 'hours-per-day', 'hardware-cost'],
  help: '  cost   [--infer FILE|--speed FILE|--tps N] [--watts N|--measure-power] [--electricity N] [--currency EUR] [--api-in N --api-out N] [--grid-co2 N] [--hours-per-day N] [--hardware-cost N]\n         energy, electricity cost and carbon per million tokens; cloud break-even from YOUR prices (nothing is built in)',
  async run(o, h) {
    const sources = ['infer', 'speed', 'tps'].filter(k => o[k] !== undefined);
    if (sources.length !== 1) throw new h.UsageError('Pass exactly one of --infer FILE, --speed FILE or --tps N');
    if (o.watts !== undefined && o['measure-power']) throw new h.UsageError('Pass either --watts or --measure-power, not both');
    if ((o['api-in'] !== undefined || o['api-out'] !== undefined) && o.currency === undefined) throw new h.UsageError('Prices need --currency (for example --currency EUR)');
    if (o['api-in'] !== undefined && o['api-out'] === undefined) throw new h.UsageError('--api-in needs --api-out');

    let tokensPerSecond;
    if (o.tps !== undefined) tokensPerSecond = {value: h.int(o, 'tps', 1e-6, 1e7), label: 'user-supplied', source: '--tps'};
    else {
      const file = o.infer ?? o.speed;
      try { tokensPerSecond = tokensPerSecondFromReport(await h.loadJSON(file)); }
      catch (e) { throw /seal|schema|must be/i.test(e.message) ? new h.UnsafeError(e.message) : new h.UsageError(e.message); }
    }

    let watts, power = null;
    const notes = [];
    if (o.watts !== undefined) {
      watts = {value: h.int(o, 'watts', 0.1, 5000), label: 'user-supplied', source: '--watts'};
    } else {
      let measured = null;
      if (o['measure-power']) {
        measured = await deps.measurePower({});
        power = {requested: 'measure', status: measured.status, attempts: measured.attempts, components: measured.components};
        if (measured.status === 'measured') watts = {value: measured.watts, label: 'measured', source: measured.components.map(c => c.source).join(' + ')};
        else if (measured.status === 'needs_root_not_run') notes.push('Power was not measured: macOS powermetrics needs root and was not run. Pass --watts N.');
        else notes.push('Power could not be measured on this host.');
        notes.push(...measured.limitations);
      }
      if (!watts) {
        const cls = deps.deviceClassFromProfile((deps.hostProfile ?? h.profileHost)());
        const est = deps.estimatePower({deviceClass: cls});
        power = {...(power ?? {requested: 'estimate'}), estimate: est};
        if (est.status === 'estimated') {
          watts = {value: est.watts, label: 'estimated', range: est.range, source: `TDP-class table, class ${est.deviceClass}`};
          notes.push(`Power is a TDP-class estimate (${est.deviceClass}, ${est.range.low}..${est.range.high} W). Use --watts or --measure-power for a better figure.`);
        } else notes.push('No power figure: device class unknown. Pass --watts. Energy, cost and carbon stay unknown.');
      }
    }

    const money = (k, min, max) => (o[k] === undefined ? undefined : h.int(o, k, min, max));
    try {
      return costReport({
        tokensPerSecond, watts, currency: o.currency, power, notes,
        electricityPerKWh: money('electricity', 0, 1e6), apiPricePerMTokIn: money('api-in', 0, 1e9), apiPricePerMTokOut: money('api-out', 0, 1e9),
        gridGCO2PerKWh: money('grid-co2', 0, 5000), hoursPerDay: money('hours-per-day', 0.01, 24), hardwareCost: money('hardware-cost', 0, 1e9)
      });
    } catch (e) { throw e instanceof h.UsageError ? e : new h.UsageError(e.message); }
  }
};
