// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {assert, seal, verifySeal, cleanText, median} from './util.mjs';
import {acceptHardwareProfile, fitModel} from './hardware.mjs';

// Fleet mode: merge sealed hardware reports carried by the user. No server, no network.
export const FLEET_SCHEMA = 'localsutra.fleet.v1';
export const MAX_REPORTS = 5000;
const MAX_LISTED = 200;
const isPlain = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const num = (v, max = 1e15) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);

function vendorOf(device, source) {
  const given = typeof device?.vendor === 'string' ? cleanText(device.vendor, 24).toLowerCase() : '';
  if (given) return given;
  const name = String(device?.name ?? '');
  if (/nvidia|geforce|rtx|quadro|tesla/i.test(name) || /nvidia-smi/i.test(String(source ?? ''))) return 'nvidia';
  if (/\bamd\b|radeon/i.test(name)) return 'amd';
  if (/\bintel\b|\barc\b/i.test(name)) return 'intel';
  if (/apple/i.test(name)) return 'apple';
  return 'unknown';
}

// One compact row per machine. Every figure here comes from a sealed profile (node:os / nvidia-smi), nothing is added.
export function machineFromProfile(accepted, name) {
  const p = accepted.report.profile;
  const gpu = isPlain(p.gpu) ? p.gpu : {};
  const devices = Array.isArray(gpu.devices) ? gpu.devices.filter(isPlain).slice(0, 16) : [];
  const top = devices.reduce((a, b) => ((num(b.vramBytes) ?? 0) > (num(a?.vramBytes) ?? 0) ? b : a), devices[0]);
  const status = typeof gpu.status === 'string' ? cleanText(gpu.status, 24) : 'unknown';
  const tools = isPlain(p.tools) ? p.tools : {};
  return {
    id: accepted.profileSha256.slice(0, 12), name: cleanText(name, 80), profileSha256: accepted.profileSha256, trust: accepted.trust,
    os: cleanText(p.os ?? 'unknown', 24), architecture: cleanText(p.architecture ?? 'unknown', 24), wsl: p.wsl === true,
    cpuLogical: num(p.cpuLogical, 100000), cpuModel: cleanText(p.cpuModel ?? 'unknown', 80),
    ramBytes: num(p.ramBytes), freeRamBytes: num(p.freeRamBytes),
    gpuStatus: status, gpuVendor: status === 'detected' || devices.length ? vendorOf(top, gpu.source) : 'none_or_unknown', gpuName: cleanText(top?.name ?? 'unknown', 80),
    vramBytes: num(gpu.vramBytes) ?? num(top?.vramBytes), freeVramBytes: num(gpu.freeVramBytes) ?? num(top?.freeVramBytes),
    tools: {ollama: tools.ollama === true, llamaServer: tools.llamaServer === true, nvidiaSmi: tools.nvidiaSmi === true}
  };
}

const tally = values => { const m = new Map(); for (const v of values) m.set(v, (m.get(v) ?? 0) + 1); return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))); };
const bucket = (gb, edges, labels) => labels[edges.findIndex(e => gb < e)] ?? labels.at(-1);

export function summarize(machines) {
  const ram = machines.map(m => m.ramBytes).filter(v => v !== null).map(v => v / 1e9);
  const vram = machines.map(m => (m.vramBytes ?? 0) / 1e9);
  const ramBuckets = ['<8 GB', '8-15 GB', '16-31 GB', '32-63 GB', '64+ GB'];
  const vramBuckets = ['none or unknown', '<8 GB', '8-15 GB', '16-23 GB', '24+ GB'];
  const count = (values, labels) => Object.fromEntries(labels.map(l => [l, values.filter(v => v === l).length]));
  return {
    machines: machines.length,
    ramGB: ram.length ? {min: Math.min(...ram), median: median(ram), max: Math.max(...ram), distribution: count(ram.map(g => bucket(g, [8, 16, 32, 64], ramBuckets)), ramBuckets), label: 'measured (node:os in each profile)'} : null,
    vramGB: {distribution: count(vram.map(g => (g <= 0 ? vramBuckets[0] : bucket(g, [8, 16, 24], vramBuckets.slice(1)))), vramBuckets), label: 'measured where nvidia-smi reported it; other vendors count as none or unknown'},
    osMix: tally(machines.map(m => `${m.os}/${m.architecture}`)),
    gpuVendors: tally(machines.map(m => m.gpuVendor)),
    toolsPresent: {ollama: machines.filter(m => m.tools.ollama).length, llamaServer: machines.filter(m => m.tools.llamaServer).length, nvidiaSmi: machines.filter(m => m.tools.nvidiaSmi).length, label: 'found on PATH, not proof they work'},
    trust: tally(machines.map(m => m.trust))
  };
}

const RANK = {fits_comfortably: 0, tight: 1, does_not_fit: 2, unknown: 3};

// "Which machines can run this model?" Uses fitModel per machine. Sorted best first.
export function whichCanRun(fleet, model, {headroom} = {}) {
  const machines = Array.isArray(fleet) ? fleet : fleet?.machines;
  assert(Array.isArray(machines), 'A fleet report or machine list is required');
  const probe = {profile: {os: 'linux', architecture: 'x64', ramBytes: 1e9, freeRamBytes: 1e9, gpu: {status: 'unknown'}}};
  const first = fitModel(model, probe, headroom ? {headroom} : {}); // validates the descriptor once, throws on nonsense
  const results = machines.map(m => {
    if (!Number.isFinite(m.ramBytes) || !Number.isFinite(m.freeRamBytes) || m.ramBytes < 1 || m.freeRamBytes > m.ramBytes) {
      return {id: m.id, name: m.name, category: 'unknown', vram: 'not_evaluated', usableRamGB: null, requiredGB: null, reason: 'RAM figures missing in the profile'};
    }
    const gpu = m.gpuStatus === 'detected' ? {status: 'detected', vramBytes: m.vramBytes ?? undefined, freeVramBytes: m.freeVramBytes ?? undefined} : {status: m.gpuStatus};
    const fit = fitModel(model, {profile: {os: m.os, architecture: m.architecture, ramBytes: m.ramBytes, freeRamBytes: m.freeRamBytes, gpu}}, headroom ? {headroom} : {});
    const e = fit.estimate;
    return {id: m.id, name: m.name, category: e.fitCategory, vram: e.vram.status === 'evaluated' ? e.vram.category : e.vram.status, usableRamGB: fit.hardware.usableRamGB, requiredGB: e.rangeGB.likely, reason: null};
  });
  results.sort((a, b) => RANK[a.category] - RANK[b.category] || (b.usableRamGB ?? -1) - (a.usableRamGB ?? -1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : 1));
  return {
    model: first.model, label: 'estimated (heuristic memory fit, not a load test)',
    counts: Object.fromEntries(Object.keys(RANK).map(k => [k, results.filter(r => r.category === k).length])),
    kvCacheKnown: first.estimate.kvCacheGB !== null,
    results
  };
}

// ---------- merge ----------

const ATTACHABLE = new Set(['localsutra.fit.v1', 'localsutra.exposure.v1']);

export function fleetMerge(reports, {trustUnsealed = false, model = null, maxReports = MAX_REPORTS, notRead = 0} = {}) {
  assert(Array.isArray(reports), 'reports must be an array');
  const cap = Math.min(Math.max(1, Math.trunc(maxReports)), MAX_REPORTS);
  const refused = [], duplicates = [], attachments = [];
  const seen = new Map(), rows = [];
  let overCap = Number.isInteger(notRead) && notRead > 0 ? notRead : 0;
  reports.forEach((item, index) => {
    if (index >= cap) { overCap += 1; return; }
    if (isPlain(item) && typeof item.name === 'string' && typeof item.readError === 'string') return void refused.push({name: cleanText(item.name, 80), reason: cleanText(item.readError, 200)});
    const wrapped = isPlain(item) && isPlain(item.report) && typeof item.name === 'string' && !item.schema;
    const report = wrapped ? item.report : item;
    const name = cleanText(wrapped ? item.name : `report-${index + 1}`, 80);
    const refuse = reason => refused.push({name, reason: cleanText(reason, 200)});
    if (!isPlain(report) || typeof report.schema !== 'string') return refuse('Not a LocalSutra report object');
    if (ATTACHABLE.has(report.schema)) {
      if (!trustUnsealed && !verifySeal(report)) return refuse(`Unsealed or edited ${report.schema} refused`);
      return void attachments.push({name, schema: report.schema, profileSha256: typeof report.inputs?.profileSha256 === 'string' ? report.inputs.profileSha256 : null, report});
    }
    if (report.schema !== 'localsutra.hardware.v1') return refuse(`Schema ${cleanText(report.schema, 40)} is not accepted (only localsutra.hardware.v1, optionally fit and exposure)`);
    let accepted;
    try { accepted = acceptHardwareProfile(report, {trustUnsealed, fileName: name}); }
    catch (e) { return refuse(e.message.startsWith('Edited or unsealed') ? 'Unsealed or edited hardware profile refused (the seal does not match)' : e.message); }
    if (seen.has(accepted.profileSha256)) return void duplicates.push({name, duplicateOf: seen.get(accepted.profileSha256)});
    seen.set(accepted.profileSha256, name);
    rows.push(machineFromProfile(accepted, name));
  });
  const machines = rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1));
  const byHash = new Map(machines.map(m => [m.profileSha256, m]));
  let attached = 0, unmatched = 0;
  for (const a of attachments) {
    const m = a.profileSha256 ? byHash.get(a.profileSha256) : null;
    if (!m) { unmatched += 1; continue; }
    attached += 1;
    if (a.schema === 'localsutra.fit.v1') m.fit = {model: cleanText(a.report.model?.id ?? 'unknown', 60), category: cleanText(a.report.estimate?.fitCategory ?? 'unknown', 24)};
    else m.exposure = {listeners: Array.isArray(a.report.listeners) ? a.report.listeners.length : null};
  }
  return seal({
    schema: FLEET_SCHEMA,
    inputs: {submitted: reports.length, accepted: machines.length, refused: refused.length, duplicates: duplicates.length, overCap, trustUnsealed, maxReports: cap, attachments: {attached, unmatched}},
    summary: summarize(machines),
    machines,
    canRun: model ? whichCanRun(machines, model) : null,
    refused: refused.slice(0, MAX_LISTED), refusedListTruncated: refused.length > MAX_LISTED,
    duplicates: duplicates.slice(0, MAX_LISTED),
    limitations: [
      'Only sealed localsutra.hardware.v1 reports are merged unless --trust-unsealed is set. A seal detects change, not who made the file, so a machine can still describe itself wrongly.',
      'Machines are deduplicated by the SHA-256 of the profile content. Two different snapshots of one machine count as two entries.',
      'Free RAM is the value at the time each profile was taken. It changes constantly.',
      'GPU detection covers NVIDIA via nvidia-smi only. Other GPUs and NPUs show as none or unknown, not absent.',
      'Which-machine-can-run answers are heuristic memory estimates. They need a KV cache figure (kvBytesPerToken) to be anything but unknown.',
      overCap ? `${overCap} submitted reports were over the ${cap} report cap and were not read.` : `At most ${MAX_REPORTS} reports are read per merge.`
    ]
  });
}

// ---------- exports ----------

// Spreadsheet formula injection: a cell that starts with = + - @ TAB or CR gets an apostrophe first. Then RFC 4180 quoting.
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replaceAll('"', '""')}"`;
  return s;
}

const gb = v => (v === null || v === undefined ? '' : (v / 1e9).toFixed(2));
export function fleetToCsv(fleet) {
  assert(fleet && Array.isArray(fleet.machines), 'A fleet report is required');
  const verdicts = new Map((fleet.canRun?.results ?? []).map(r => [r.id, r]));
  const head = ['id', 'name', 'os', 'architecture', 'cpu_logical', 'cpu_model', 'ram_gb', 'free_ram_gb', 'gpu_status', 'gpu_vendor', 'gpu_name', 'vram_gb', 'ollama', 'llama_server', 'nvidia_smi', 'trust', 'profile_sha256'];
  if (fleet.canRun) head.push('model_fit', 'model_vram');
  const rows = fleet.machines.map(m => {
    const row = [m.id, m.name, m.os, m.architecture, m.cpuLogical, m.cpuModel, gb(m.ramBytes), gb(m.freeRamBytes), m.gpuStatus, m.gpuVendor, m.gpuName, gb(m.vramBytes), m.tools.ollama, m.tools.llamaServer, m.tools.nvidiaSmi, m.trust, m.profileSha256];
    if (fleet.canRun) { const v = verdicts.get(m.id); row.push(v?.category ?? 'unknown', v?.vram ?? 'not_evaluated'); }
    return row;
  });
  return [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export const fleetToJson = fleet => JSON.stringify(fleet, null, 2) + '\n';
