// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const DOC_URL = new URL('../../docs/command-contracts.json', import.meta.url);
const NETWORKS = new Set(['none', 'loopback', 'named-hosts']);
const REL_MJS = /^packages\/[A-Za-z0-9._/-]+\.mjs$/;

function needStringList(value, label, {max = 80, itemMax = 500} = {}) {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${label} must be an array`);
  for (const item of value) {
    if (typeof item !== 'string' || item.length < 1 || item.length > itemMax) throw new Error(`${label} entries must be short non-empty strings`);
  }
  return value;
}

function checkNetwork(value, label) {
  if (!NETWORKS.has(value)) throw new Error(`${label} must be none, loopback, or named-hosts`);
}

function checkCommand(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('command row must be an object');
  if (typeof row.name !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(row.name)) throw new Error('command name must be a short lowercase token');
  needStringList(row.reads, `${row.name}.reads`);
  needStringList(row.writes, `${row.name}.writes`);
  needStringList(row.programs, `${row.name}.programs`);
  checkNetwork(row.network, `${row.name}.network`);
  needStringList(row.hosts, `${row.name}.hosts`, {max: 32, itemMax: 255});
  if (row.network === 'none' && row.hosts.length !== 0) throw new Error(`${row.name}: network none lists no hosts (put conditional hosts on networkWhen)`);
  if (row.network === 'loopback' && !row.hosts.includes('127.0.0.1')) throw new Error(`${row.name}: loopback must list 127.0.0.1`);
  if (row.network === 'named-hosts' && row.hosts.length === 0) throw new Error(`${row.name}: named-hosts needs at least one host`);
  if (row.networkWhen !== undefined) {
    if (!Array.isArray(row.networkWhen) || row.networkWhen.length > 8) throw new Error(`${row.name}.networkWhen must be a short array`);
    for (const clause of row.networkWhen) {
      if (!clause || typeof clause.when !== 'string' || !/^--[a-z0-9-]{1,40}$/.test(clause.when)) throw new Error(`${row.name}.networkWhen.when must be a flag`);
      if (clause.network !== undefined) checkNetwork(clause.network, `${row.name} ${clause.when}`);
      needStringList(clause.hosts ?? [], `${row.name} ${clause.when} hosts`, {max: 32, itemMax: 255});
    }
  }
  for (const key of ['summary', 'example', 'programsNote', 'networkNote']) {
    if (row[key] !== undefined && (typeof row[key] !== 'string' || row[key].length < 1 || row[key].length > 500)) throw new Error(`${row.name}.${key} must be a short string`);
  }
  if (row.name === 'intel') {
    if (row.network !== 'none') throw new Error('intel network is named-hosts only for --sync');
    const sync = (row.networkWhen ?? []).find(clause => clause.when === '--sync');
    if (!sync || sync.network !== 'named-hosts' || sync.hosts.length === 0) throw new Error('intel network is named-hosts only for --sync');
  }
}

export function loadContracts(raw = readFileSync(DOC_URL, 'utf8')) {
  let doc;
  try { doc = JSON.parse(raw); }
  catch { throw new Error('docs/command-contracts.json is not JSON'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('command contracts must be an object');
  if (doc.schema !== 'localsutra.command-contracts.v1') throw new Error('unexpected command contract schema');
  needStringList(doc.codeFiles, 'codeFiles', {max: 200, itemMax: 200});
  for (const file of doc.codeFiles) {
    if (!REL_MJS.test(file) || file.includes('..')) throw new Error(`codeFiles entry is not a package path: ${file}`);
  }
  if (!Array.isArray(doc.commands) || doc.commands.length < 1 || doc.commands.length > 200) throw new Error('commands must be a non-empty array');
  const names = new Set();
  for (const row of doc.commands) {
    checkCommand(row);
    if (names.has(row.name)) throw new Error(`duplicate command in contract: ${row.name}`);
    names.add(row.name);
  }
  return doc;
}

let cached;
export function contracts() {
  if (!cached) cached = loadContracts();
  return cached;
}

export function contractByName(name, doc = contracts()) {
  return doc.commands.find(row => row.name === name) ?? null;
}

export function assertContractCovers(commandNames, doc = contracts()) {
  if (!Array.isArray(commandNames) || commandNames.length < 1 || commandNames.length > 200) throw new TypeError('commandNames must be a list of command name strings');
  const wanted = new Set();
  for (const name of commandNames) {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new TypeError(`bad command name: ${name}`);
    if (wanted.has(name)) throw new Error(`duplicate command name: ${name}`);
    wanted.add(name);
  }
  const have = new Set(doc.commands.map(row => row.name));
  const missing = [...wanted].filter(name => !have.has(name)).sort();
  const extra = [...have].filter(name => !wanted.has(name)).sort();
  if (missing.length || extra.length) {
    throw new Error(`contract coverage: missing ${missing.join(', ') || 'none'}; extra ${extra.join(', ') || 'none'}`);
  }
  return doc;
}

function cell(value) {
  return String(value).replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
}

function listCell(items, note) {
  const body = items.length ? items.join('; ') : '(none)';
  return cell(note ? `${body}. ${note}` : body);
}

export function networkCell(row) {
  const parts = [row.network];
  for (const clause of row.networkWhen ?? []) {
    const hosts = (clause.hosts ?? []).join(', ');
    const label = clause.network ? `${clause.network} only with ${clause.when}` : `only with ${clause.when}`;
    parts.push(hosts ? `${label} (${hosts})` : label);
  }
  if (row.networkNote) parts.push(row.networkNote);
  return cell(parts.join('; '));
}

export function renderContractTable(doc = contracts()) {
  const lines = [
    '| Command | Reads | Writes | Programs | Network |',
    '|---|---|---|---|---|',
  ];
  for (const row of doc.commands) {
    lines.push(`| ${cell(row.name)} | ${listCell(row.reads)} | ${listCell(row.writes)} | ${listCell(row.programs, row.programsNote)} | ${networkCell(row)} |`);
  }
  return lines.join('\n');
}

export function renderChapter(doc = contracts()) {
  const table = renderContractTable(doc);
  return `# Command contracts

Every localsutra command has a row below: files it may read, files it may write, programs it may start, and its network class. The rows are generated from [\`docs/command-contracts.json\`](https://github.com/shahvatsalofficial/localsutra-ai/blob/main/docs/command-contracts.json).

The checker is an explicit trace. Calling code uses \`createTrace()\` and then \`record()\` for a file, a spawned program, or a socket. \`checkTrace(contract, trace)\` fails when that trace contains a network host or a file read that the contract does not list. A listed directory prefix ends with \`/\`. Nothing here attaches to the kernel. It is not a kernel ptrace, and it is not a syscall sandbox. A call that nobody recorded is invisible to \`checkTrace\`.

Network is \`none\`, \`loopback\`, or \`named-hosts\`. The default is \`none\`. \`doctor\` may run \`nvidia-smi\` and the other local tools named in its row; it does not open a socket. \`probe\` and \`infer\` use loopback HTTP to \`127.0.0.1\` or \`::1\`. \`intel\` stays \`none\` unless \`--sync\`, and \`--sync\` may contact only the named hosts in its row.

A static scan of \`packages/cli\` and \`packages/core\` looks for the text \`http.request\`, \`https.request\`, \`fetch(\` and \`net.connect\`. \`codeFiles\` lists each file that contains one of those calls. The test fails if a hit is missing, and it fails if a listed file has none of them. Several real network paths do not match that text: \`probe\`, \`infer\`, \`measure\`, and \`sanity\` pass \`fetch\` through a parameter; \`intel --sync\` calls \`globalThis.fetch\` the same way; \`exposure\` uses \`net.createConnection\`; \`serve\` and \`ui\` use \`http.createServer\` outside this scan (\`packages/server\` and \`packages/ui\`).

## Commands

${table}

## Limits

\`checkTrace\` judges the events that were recorded. It does not watch the process. Writes and spawned programs are stored on the trace so you can read them; the failure rule is an unlisted network host or an unlisted file read. \`exposure --probe-address\` connects to a local or LAN address you pass, and that address is not a fixed list, so a trace of that socket fails until the address is listed. \`cloud --metadata\` may HTTP to the link-local addresses in its row. Those addresses are not loopback and not a DNS name.

A passing check means the recorded events were on the list. It does not mean the operating system was confined.
`;
}

export const CONTRACTS_PATH = fileURLToPath(DOC_URL);
