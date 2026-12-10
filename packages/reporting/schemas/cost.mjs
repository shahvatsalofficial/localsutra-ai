// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

const NAMES = {
  tokensPerSecond: 'Generation speed', watts: 'Power draw', electricityPerKWh: 'Electricity price', apiPricePerMTokIn: 'Cloud price, prompt tokens',
  apiPricePerMTokOut: 'Cloud price, generated tokens', gridGCO2PerKWh: 'Grid carbon intensity', hoursPerDay: 'Hours per day', hardwareCost: 'Hardware cost', currency: 'Currency',
  energyPerMTokKWh: 'Energy per 1M tokens', localCostPerMTok: 'Local cost per 1M tokens', cloudCostPerMTokOut: 'Cloud cost per 1M generated tokens',
  cloudCostPerMTokIn: 'Cloud price per 1M prompt tokens', savingsPerMTok: 'Saving per 1M tokens', breakEvenTokens: 'Break-even tokens', breakEvenHours: 'Break-even hours',
  breakEvenDays: 'Break-even days', carbonGPerMTok: 'Carbon per 1M tokens', tokensPerDay: 'Tokens per day', localCostPerDay: 'Local cost per day', cloudCostPerDay: 'Cloud cost per day'
};

export const fmt = v => {
  if (typeof v !== 'number') return String(v);
  if (v === 0) return '0';
  const a = Math.abs(v);
  return a >= 1e6 || a < 0.001 ? v.toExponential(3) : Number(v.toPrecision(4)).toString();
};

const row = (key, x) => {
  const label = x?.label ?? 'unknown';
  if (x?.value === 'unknown') return [NAMES[key] ?? key, 'unknown', 'unknown', x.reason ?? ''];
  const range = x.range ? ` (range ${fmt(x.range.low)} to ${fmt(x.range.high)})` : '';
  return [NAMES[key] ?? key, `${fmt(x.value)}${range}`, label, [x.unit, x.source, x.reason].filter(Boolean).join('; ')];
};

export default {
  schema: 'localsutra.cost.v1',
  title: 'Cost and Energy',
  blocks(r) {
    const b = [{t: 'verdict', v: 'ESTIMATE_FROM_YOUR_INPUTS', note: 'Every figure is labelled measured, estimated or user-supplied. No prices, grid factors or hardware costs are built in. A missing input stays unknown.'}];
    b.push({t: 'h', x: 'Inputs'}, {t: 'table', head: ['Input', 'Value', 'Label', 'Unit / source'], rows: Object.entries(r.inputs).map(([k, v]) => row(k, v))});
    b.push({t: 'h', x: 'Results'}, {t: 'table', head: ['Result', 'Value', 'Label', 'Unit / note'], rows: Object.entries(r.results).map(([k, v]) => row(k, v))});
    if (r.power?.attempts?.length) b.push({t: 'h', x: 'Power measurement attempts'}, {t: 'table', head: ['Source', 'Status', 'Reason'], rows: r.power.attempts.map(a => [a.source, a.status, a.reason ?? ''])});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
