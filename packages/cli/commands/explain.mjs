// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';

const CODE = /^[a-z][a-z0-9-]{0,63}$/;

export const BUILTIN = Object.freeze({
  doctor: Object.freeze({
    summary: 'Writes a hardware profile for this computer: CPU, RAM, disk, and GPU when a vendor tool answers. No model is run and the network is not called.',
    example: 'localsutra doctor --out hardware'
  }),
  fit: Object.freeze({
    summary: 'Estimates whether models in a catalog file fit in free RAM or VRAM. This is a heuristic from the profile you pass in, not a timed run.',
    example: 'localsutra fit --catalog CATALOG.json --profile hardware.json'
  }),
  probe: Object.freeze({
    summary: 'Checks that Ollama or llama.cpp answers on a loopback URL. It does not send a prompt and it does not call the network.',
    example: 'localsutra probe --runtime ollama'
  }),
  'offline-check': Object.freeze({
    summary: 'Says whether this process opened a network handle during the check. It does not prove the whole machine is offline. intel --sync is a separate opt-in.',
    example: 'localsutra offline-check'
  })
});

function clip(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 400);
}

function fromRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const summary = clip(row.summary ?? row.plain ?? row.text);
  if (!summary) return null;
  const example = clip(row.example ?? row.usage);
  return {summary, example};
}

export function lookupContract(doc, code) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  const table = doc.commands ?? doc;
  if (Array.isArray(table)) {
    const row = table.find(item => item && (item.name === code || item.code === code));
    return fromRow(row);
  }
  if (table && typeof table === 'object' && !Array.isArray(table)) return fromRow(table[code]);
  return null;
}

export function formatExplain(code, entry, {json = false, source = 'builtin'} = {}) {
  const body = {
    schema: 'localsutra.explain.v1',
    code,
    source,
    summary: entry.summary,
    example: entry.example || null
  };
  if (json) return JSON.stringify(body, null, 2);
  const lines = [`${code}: ${entry.summary}`];
  if (entry.example) lines.push(`Example: ${entry.example}`);
  lines.push(source === 'docs/command-contracts.json'
    ? 'Source: docs/command-contracts.json'
    : 'Source: built-in map for doctor, fit, probe, and offline-check.');
  return lines.join('\n');
}

export default {
  name: 'explain',
  bool: [],
  value: ['code'],
  help: '  explain   NAME | --code NAME\n         plain meaning of a command; uses docs/command-contracts.json when that file exists, otherwise doctor, fit, probe, and offline-check',
  async run(o, h) {
    if (o.out || o.format) throw new h.UsageError('explain prints text to stdout and does not take --out or --format');
    const raw = h.required(o, 'code');
    if (typeof raw !== 'string' || raw.length > 64) throw new h.UsageError('code must be a short lowercase name such as doctor');
    const code = raw.trim().toLowerCase();
    if (!CODE.test(code)) throw new h.UsageError('code must be a short lowercase name such as doctor');
    if (typeof h.root !== 'string' || !h.root) throw new h.UsageError('explain needs the install root');
    const file = path.join(h.root, 'docs', 'command-contracts.json');
    let doc = null;
    try { doc = await h.loadJSON(file); }
    catch (e) {
      if (e.code !== 'ENOENT') throw new h.UsageError('Could not read docs/command-contracts.json');
    }
    const fromFile = doc ? lookupContract(doc, code) : null;
    const entry = fromFile ?? BUILTIN[code];
    if (!entry) throw new h.UsageError(`No explanation for ${code}. Built-in names: doctor, fit, probe, offline-check.`);
    console.log(formatExplain(code, entry, {json: Boolean(o.json), source: fromFile ? 'docs/command-contracts.json' : 'builtin'}));
  }
};
