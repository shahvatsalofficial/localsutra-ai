#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {readdirSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {lstat, mkdir, rename, rm, writeFile, realpath} from 'node:fs/promises';
import {profileHost, fitCatalog, acceptHardwareProfile} from '../core/hardware.mjs';
import {probeRuntime, inferOllama} from '../core/runtime.mjs';
import {benchmark, compare} from '../core/bench.mjs';
import {privacyAudit} from '../core/privacy.mjs';
import {assert, number, loadJSON, verifySeal, canonical, hash} from '../core/util.mjs';
import {formats, renderMarkdown, renderHtml} from '../reporting/index.mjs';
import {installSkills, uninstallSkills} from '../core/install.mjs';
import {runAudit} from '../core/audit.mjs';
import {startServer, writeTokenFile} from '../server/index.mjs';
import {VERSION} from '../core/version.mjs';
import {firstRunLines} from './first-run.mjs';
import {verifySigned} from '../trust/sign.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GLOBAL_BOOL = new Set(['force', 'quiet', 'dry-run', 'trust-unsealed', 'allow-port', 'update', 'json']);
const SPECS = {
  doctor: {bool: ['force', 'quiet', 'json'], value: ['out', 'format']},
  fit: {bool: ['force', 'quiet', 'json', 'trust-unsealed', 'flash-attention'], value: ['catalog', 'profile', 'out', 'format', 'model', 'ollama', 'context', 'kv', 'config', 'what-if']},
  probe: {bool: ['force', 'quiet', 'json', 'allow-port'], value: ['runtime', 'endpoint', 'timeout', 'out', 'format']},
  infer: {bool: ['force', 'quiet', 'json', 'allow-port'], value: ['model', 'runs', 'prompt', 'endpoint', 'timeout', 'out', 'format']},
  benchmark: {bool: ['force', 'quiet', 'json'], value: ['runs', 'iterations', 'out', 'format']},
  compare: {bool: ['force', 'quiet', 'json'], value: ['a', 'b', 'out', 'format']},
  privacy: {bool: ['force', 'quiet', 'json'], value: ['endpoint', 'out', 'format']},
  audit: {bool: ['force', 'quiet', 'json'], value: ['out']},
  verify: {bool: ['json'], value: ['report']},
  'install-skills': {bool: ['dry-run', 'update', 'json'], value: ['project', 'ide']},
  'uninstall-skills': {bool: ['json'], value: ['project', 'ide']},
  serve: {bool: ['json'], value: ['report', 'port', 'init-token']},
  demo: {bool: ['force', 'json'], value: ['out']}
};

export class UsageError extends Error { constructor(message) { super(message); this.exitCode = 2; } }
export class UnsafeError extends Error { constructor(message) { super(message); this.exitCode = 3; } }

// Command plugins. Each file in ./commands default-exports
// {name, bool: [...], value: [...], help: 'one or more help lines', async run(options, helpers)}.
// run returns a report (saved or printed like every other report) or undefined when it printed itself.
const PLUGINS = {};
{
  const dir = fileURLToPath(new URL('./commands/', import.meta.url));
  for (const file of readdirSync(dir).filter(f => f.endsWith('.mjs')).sort()) {
    const {default: plugin} = await import(pathToFileURL(path.join(dir, file)).href);
    PLUGINS[plugin.name] = plugin;
    SPECS[plugin.name] = {bool: ['force', 'quiet', 'json', ...(plugin.bool ?? [])], value: ['out', 'format', ...(plugin.value ?? [])]};
  }
}

function distance(a, b) {
  const row = Array.from({length: b.length + 1}, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = i;
    for (let j = 1; j <= b.length; j++) {
      const next = a[i - 1] === b[j - 1] ? row[j - 1] : 1 + Math.min(prev, row[j], row[j - 1]);
      row[j - 1] = prev;
      prev = next;
    }
    row[b.length] = prev;
  }
  return row[b.length];
}

function hint(name, allowed) {
  const near = allowed.filter(item => distance(name, item) <= 2).sort((a, b) => distance(name, a) - distance(name, b))[0];
  return near ? ` Unknown option --${name}. Did you mean --${near}?` : ` Unknown option --${name}.`;
}

export function parse(args, command) {
  const spec = command ? SPECS[command] : null;
  if (command && !spec) throw new UsageError(`Unknown command: ${command}. Run "localsutra help".`);
  const allowed = spec ? new Set([...spec.bool, ...spec.value]) : null;
  const booleans = spec ? new Set(spec.bool) : GLOBAL_BOOL;
  const opt = {};
  const input = [];
  let ended = false;
  for (const token of args) {
    if (!ended && token === '--') { ended = true; continue; }
    input.push(ended ? {value: token} : {flag: token});
  }
  for (let i = 0; i < input.length; i++) {
    const item = input[i];
    if (item.value !== undefined) throw new UsageError(`Unexpected argument: ${item.value}`);
    const raw = item.flag;
    if (!raw.startsWith('--') || raw.length < 3) throw new UsageError(`Invalid argument: ${raw}`);
    let name, inline;
    const eq = raw.indexOf('=');
    if (eq !== -1) { name = raw.slice(2, eq); inline = raw.slice(eq + 1); }
    else name = raw.slice(2);
    if (allowed && !allowed.has(name)) throw new UsageError(hint(name, [...allowed]));
    if (Object.hasOwn(opt, name)) throw new UsageError(`Duplicate option: --${name}`);
    if (booleans.has(name)) {
      if (inline !== undefined) throw new UsageError(`Option --${name} does not take a value`);
      opt[name] = true;
      continue;
    }
    let value = inline;
    if (value === undefined) {
      const next = input[i + 1];
      const nextIsFlag = next && next.flag && (booleans.has(next.flag.slice(2)) || (allowed && allowed.has(next.flag.slice(2).split('=')[0])));
      if (!next || nextIsFlag) throw new UsageError(`Missing value for --${name}`);
      value = next.flag ?? next.value;
      i += 1;
    }
    opt[name] = value;
  }
  return opt;
}
const required = (o, k) => { if (!o[k]) throw new UsageError(`Missing --${k}`); return o[k]; };
const int = (o, k, min, max, dflt) => {
  if (o[k] === undefined) return dflt;
  try { return number(o[k], k, min, max); }
  catch (e) { throw new UsageError(e.message); }
};

async function replaceFile(tmp, final) {
  const bak = `${final}.${process.pid}.bak`;
  let moved = false;
  try { await rename(final, bak); moved = true; }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  try { await rename(tmp, final); }
  catch (e) {
    if (moved) await rename(bak, final).catch(() => {});
    throw e;
  }
  if (moved) await rm(bak, {force: true});
}

// Writes <stem>.json/.md/.html. Existing files are never overwritten unless --force.
// Temps are renamed into place. A failure leaves no new file.
export async function save(file, report, {force = false, failAfter = Infinity} = {}) {
  const p = path.resolve(file);
  await mkdir(path.dirname(p), {recursive: true});
  const stem = p.replace(/\.(json|md|html)$/i, '');
  const bodies = formats(report);
  const targets = Object.keys(bodies).map(type => `${stem}.${type}`);
  if (!force) {
    for (const target of targets) {
      try { await lstat(target); }
      catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      throw new Error(`Refusing to overwrite ${target} because it already exists. Pass --force.`);
    }
  }
  const temps = [];
  const committed = [];
  try {
    for (const [type, body] of Object.entries(bodies)) {
      const tmp = `${stem}.${type}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, body, {flag: 'wx'});
      temps.push({tmp, final: `${stem}.${type}`});
    }
    for (const item of temps) {
      if (committed.length >= failAfter) throw new Error('injected write failure');
      await replaceFile(item.tmp, item.final);
      committed.push(item.final);
    }
  } catch (e) {
    for (const item of temps) await rm(item.tmp, {force: true});
    if (!force) for (const final of committed) await rm(final, {force: true});
    throw e;
  }
  return stem;
}

function emit(report, o) {
  const fmt = o.format ?? 'json';
  if (!['json', 'md', 'html'].includes(fmt)) throw new UsageError('--format must be json, md or html');
  if (fmt === 'md') console.log(renderMarkdown(report)); else if (fmt === 'html') console.log(renderHtml(report)); else console.log(JSON.stringify(report, null, 2));
}

/** Plain-text "L o" mark before --version / help when stdout is interactive. */
export function shouldShowCliBanner({json = false} = {}) {
  if (json) return false;
  if (process.env.NO_COLOR !== undefined) return false;
  if (!process.stdout.isTTY) return false;
  return true;
}

function printCliBanner(options) {
  if (!shouldShowCliBanner(options)) return;
  console.log('L');
  console.log('o');
}

const HELP = `LocalSutra AI ${VERSION}  (created by Vatsal Shah, Apache-2.0)
Know your hardware. Choose your model. Keep AI local. No API keys. No cloud. Loopback only.

Reports (JSON + Markdown + HTML when --out is given; otherwise printed. --format json|md|html):
  doctor    [--out FILE]                                      hardware profile (CPU/RAM/disk/GPU if nvidia-smi)
  fit       --catalog FILE [--profile FILE] [--out FILE]      approximate model-memory fit (heuristic)
  fit       --model FILE|--ollama NAME [--context N] [--kv f16|q8_0|q4_0]   exact fit read from the model file header
  fit       --catalog FILE --what-if "ram=+16GB,vram=24GB,quant=q4_k_m,context=32k"   before and after, no prices
  probe     --runtime ollama|llama [--endpoint URL] [--out]   loopback runtime health (not inference)
  infer     --model NAME [--runs 2] [--prompt TEXT] [--out]   OPT-IN real Ollama timing, prompt/output not stored
  benchmark [--runs 5] [--iterations 100000] [--out FILE]     synthetic CPU loop (NOT AI inference)
  compare   --a A.json --b B.json [--out FILE]                compare two benchmark reports
  privacy   [--endpoint URL] [--out FILE]                     endpoint rule check and data inventory
  audit     [--out DIR] [--quiet] [--force]                   independent audit of the safety rules -> audit-report.{json,md,html}
Tools:
  verify          --report FILE                               check a report's SHA-256 seal (exit 4 when it does not match)
  install-skills  --project DIR --ide NAME [--dry-run] [--update]
  uninstall-skills --project DIR --ide NAME                   remove skills that still match the manifest
  serve           --report FILE [--port N]                    read-only 127.0.0.1 API; needs a strong LOCALSUTRA_SERVER_TOKEN
  serve           --init-token FILE                           write a random token once (mode 0600) and print nothing
  demo            [--out DIR] [--force]                       write sample reports for every capability
  --version | help

Options: --key=value works. A value may start with -- when written as --key=--value. --force overwrites report files as one swap. --trust-unsealed marks a profile unverified. --allow-port opens a loopback port outside the runtime list. Exit codes: 0 ok, 1 failed, 2 usage, 3 unsafe input, 4 seal did not match. --json prints machine-readable errors.`;

export async function main(args = process.argv.slice(2)) {
  const command = args[0] ?? 'help';
  const bannerOpts = {json: args.includes('--json')};
  if (args.length === 0) {
    printCliBanner({...bannerOpts, plain: process.env.NO_COLOR !== undefined});
    console.log(firstRunLines(profileHost(), {plain: process.env.NO_COLOR !== undefined}).join('\n'));
    return;
  }
  if (command === '--version' || command === '-v' || command === 'version') {
    printCliBanner(bannerOpts);
    console.log(`LocalSutra AI ${VERSION}`);
    return;
  }
  if (command === 'help' || command === '--help' || command === '-h') {
    const extra = Object.values(PLUGINS).map(p => p.help).join('\n');
    printCliBanner(bannerOpts);
    console.log(extra ? HELP.replace('\nOptions: ', `\nMore commands:\n${extra}\n\nOptions: `) : HELP);
    return;
  }
  if (!SPECS[command]) throw new UsageError(`Unknown command: ${command}. Run "localsutra help".`);
  let tail = args.slice(1);
  if (command === 'explain' && tail[0] && !tail[0].startsWith('-')) tail = [`--code=${tail[0]}`, ...tail.slice(1)];
  if (command === 'baseline' && tail[0] && !tail[0].startsWith('-')) tail = [`--action=${tail[0]}`, ...tail.slice(1)];
  const o = parse(tail, command);
  let report;
  switch (command) {
    case 'doctor': report = profileHost(); break;
    case 'fit': {
      const helpers = {required, int, UsageError, UnsafeError, loadJSON, profileHost, acceptHardwareProfile, root: ROOT};
      if (o.model || o.ollama) {
        if (o.model && o.ollama) throw new UsageError('Use --model or --ollama, not both');
        if (o.catalog || o['what-if']) throw new UsageError('--model and --ollama cannot be combined with --catalog or --what-if');
        report = await PLUGINS.modelinfo.run({...o, model: o.model ?? `ollama:${o.ollama}`}, helpers);
        break;
      }
      if (o['what-if']) {
        const change = {};
        for (const part of String(o['what-if']).split(/[\s,]+/).filter(Boolean)) {
          const eq = part.indexOf('=');
          const key = part.slice(0, eq);
          if (eq < 1 || !['ram', 'vram', 'quant', 'context', 'gpu'].includes(key) || Object.hasOwn(change, key)) throw new UsageError('--what-if takes ram=, vram=, quant=, context=, gpu= pairs, for example "ram=+16GB,quant=q4_k_m"');
          change[key] = part.slice(eq + 1);
        }
        report = await PLUGINS.whatif.run({...o, ...change}, helpers);
        break;
      }
      const catalog = await loadJSON(required(o, 'catalog'));
      let hw, meta;
      if (o.profile) {
        let loaded;
        try { loaded = acceptHardwareProfile(await loadJSON(o.profile), {trustUnsealed: Boolean(o['trust-unsealed']), fileName: path.basename(o.profile)}); }
        catch (e) { throw new UnsafeError(e.message); }
        hw = loaded.report;
        meta = loaded;
      } else {
        hw = profileHost();
        const {evidence: _evidence, ...bare} = hw;
        meta = {profileSha256: hash(canonical(bare)), profileSource: 'this host', trust: 'sealed'};
      }
      report = fitCatalog(catalog.models ?? catalog, hw, meta);
      break;
    }
    case 'probe': report = await probeRuntime(required(o, 'runtime'), {endpoint: o.endpoint, timeoutMs: int(o, 'timeout', 100, 10000, 2500), allowPort: Boolean(o['allow-port'])}); break;
    case 'infer': report = await inferOllama({model: required(o, 'model'), prompt: o.prompt, endpoint: o.endpoint, runs: int(o, 'runs', 1, 5, 2), timeoutMs: int(o, 'timeout', 200, 120000, 30000), allowPort: Boolean(o['allow-port'])}); break;
    case 'benchmark': report = benchmark({runs: int(o, 'runs', 2, 30, 5), iterations: int(o, 'iterations', 1000, 2000000, 100000)}); break;
    case 'compare': {
      const a = await loadJSON(required(o, 'a')), b = await loadJSON(required(o, 'b'));
      assert(verifySeal(a) && verifySeal(b), 'Both inputs must have valid evidence seals');
      report = compare(a, b);
      break;
    }
    case 'privacy': report = privacyAudit({endpoint: o.endpoint}); break;
    case 'verify': {
      const x = await loadJSON(required(o, 'report'));
      const sealOk = verifySeal(x);
      const signed = x?.evidence && typeof x.evidence.signature === 'string' ? await verifySigned(x) : null;
      const signatureFailed = Boolean(signed && signed.signatureOk === false);
      const ok = sealOk && !signatureFailed;
      const note = !sealOk
        ? 'Seal missing or content changed.'
        : signatureFailed
          ? signed.message
          : signed
            ? signed.message
            : 'Seal matches content. This detects change, not who made the report.';
      console.log(JSON.stringify({verified: ok, schema: x.schema ?? null, signature: signed, note}, null, 2));
      if (!ok) process.exitCode = 4;
      return;
    }
    case 'install-skills': console.log(JSON.stringify(await installSkills(required(o, 'project'), required(o, 'ide'), {dryRun: Boolean(o['dry-run']), update: Boolean(o.update)}), null, 2)); return;
    case 'uninstall-skills': console.log(JSON.stringify(await uninstallSkills(required(o, 'project'), required(o, 'ide')), null, 2)); return;
    case 'serve': {
      if (o['init-token']) {
        await writeTokenFile(path.resolve(o['init-token']));
        console.log('Token written. It was not printed.');
        return;
      }
      const started = await startServer({reportFile: required(o, 'report'), token: process.env.LOCALSUTRA_SERVER_TOKEN, port: int(o, 'port', 0, 65535, 0)});
      console.log(`LocalSutra report API listening on 127.0.0.1:${started.address.port}. Token not printed. Ctrl+C to stop.`);
      return;
    }
    case 'demo': {
      const dir = path.resolve(o.out ?? 'localsutra-demo');
      const {artifacts} = await runAudit();
      const demo = {hardware: artifacts['hardware-profile'], fit: artifacts['model-fit-report'], runtime: artifacts['runtime-diagnostics'], benchmark: artifacts['benchmark-results'], privacy: artifacts['privacy-check']};
      for (const [name, r] of Object.entries(demo)) await save(path.join(dir, name), r, {force: Boolean(o.force)});
      console.log(`Demo complete: ${dir}${path.sep}{hardware,fit,runtime,benchmark,privacy}.{json,md,html}`);
      return;
    }
    case 'audit': {
      const outDir = path.resolve(o.out ?? 'localsutra-audit');
      const {summary, artifacts} = await runAudit();
      const hashes = {};
      const {sha256} = await import('../core/util.mjs');
      for (const [name, r] of Object.entries(artifacts)) {
        await save(path.join(outDir, 'artifacts', name), r, {force: Boolean(o.force)});
        hashes[`artifacts/${name}.json`] = sha256(formats(r).json);
      }
      const {seal} = await import('../core/util.mjs');
      const {evidence: _drop, ...bare} = summary;
      const final = seal({...bare, artifacts: hashes});
      await save(path.join(outDir, 'audit-report'), final, {force: Boolean(o.force)});
      if (!o.quiet) console.log(`Audit verdict: ${final.verdict} (${final.assurance.passed} passed, ${final.assurance.failed} failed, ${final.assurance.skipped} skipped of ${final.assurance.total})\nReports: ${path.join(outDir, 'audit-report.html')}  (.md, .json alongside)`);
      if (final.verdict === 'BLOCKED_UNSAFE') process.exitCode = 1;
      return;
    }
    default: {
      const plugin = PLUGINS[command];
      if (!plugin) throw new UsageError(`Unknown command: ${command}. Run "localsutra help".`);
      report = await plugin.run(o, {required, int, UsageError, UnsafeError, loadJSON, profileHost, acceptHardwareProfile, root: ROOT});
      if (report === undefined) return;
    }
  }
  if (o.out) console.log(`Report: ${await save(o.out, report, {force: Boolean(o.force)})}.{json,md,html}`); else emit(report, o);
}

const invoked = process.argv[1] && await Promise.all([
  realpath(process.argv[1]),
  realpath(fileURLToPath(import.meta.url))
]).then(([argvPath, modulePath]) => process.platform === 'win32'
  ? argvPath.toLowerCase() === modulePath.toLowerCase()
  : argvPath === modulePath, () => false);
if (invoked) main().catch(e => {
  const policy = /loopback|allow-port|Port \d+|unsealed hardware|Placeholder token|Token entropy|JSON nesting|JSON key|JSON string|JSON array|JSON has too many/;
  const code = e.exitCode || (policy.test(e.message || '') ? 3 : 1);
  if (process.argv.includes('--json')) console.error(JSON.stringify({error: e.message, exitCode: code}));
  else console.error('LocalSutra: ' + e.message);
  process.exitCode = code;
});
export {ROOT};
