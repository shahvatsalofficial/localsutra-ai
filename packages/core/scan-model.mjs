// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
//
// Offline model-file safety scanner: bounded GGUF header checks, chat-template heuristics,
// pickle opcode walk (no execution), Ollama digest verification, Modelfile and Hugging Face flags.
import path from 'node:path';
import {createHash} from 'node:crypto';
import {open, readdir, lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {assert, number, seal, hash, cleanText, parseBounded, readBounded} from './util.mjs';
import {VERSION} from './version.mjs';

export const SCANMODEL_SCHEMA = 'localsutra.scanmodel.v1';
export const DEFAULT_BUDGET_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MAX_FILE_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_FILES = 2000;

const SKIP_DIRS = new Set(['node_modules', '.git']);
const GGUF_EXT = /\.gguf$/i;
const PICKLE_EXT = /\.(?:pt|pth|pkl|pickle|bin|ckpt)$/i;
const MODELFILE = /(?:^|\/)(?:Modelfile(?:\.[\w.-]+)?|[\w.-]+\.modelfile)$/i;
const HF_CONFIG = /(?:^|\/)config\.json$/i;

export const SCANMODEL_RULES = Object.freeze([
  {id: 'LS-MDL-001', name: 'GgufStructuralIssue', level: 'error', title: 'GGUF header or tensor table looks invalid', fix: 'Re-download the file from a trusted source or convert again; do not serve a truncated or malformed GGUF.'},
  {id: 'LS-MDL-002', name: 'ChatTemplateRisk', level: 'warning', title: 'Chat template may allow injection or unsafe Jinja', fix: 'Use a minimal template from the model vendor, upgrade llama-cpp-python past 0.2.72, and treat templates as untrusted code-adjacent input.'},
  {id: 'LS-MDL-003', name: 'PickleOpcodeRisk', level: 'warning', title: 'Pickle opcode pattern can execute code on load', fix: 'Prefer safetensors or GGUF; if you must use PyTorch, use torch.load(..., weights_only=True) on trusted files only.'},
  {id: 'LS-MDL-004', name: 'OllamaDigestMismatch', level: 'error', title: 'Ollama blob does not match manifest digest', fix: 'Re-pull the model with ollama pull or remove the corrupt blob so it can be fetched again.'},
  {id: 'LS-MDL-005', name: 'UnsafeModelSource', level: 'warning', title: 'Modelfile pulls from a URL or outside path', fix: 'Pin FROM to a vetted local GGUF or safetensors file inside your control.'},
  {id: 'LS-MDL-006', name: 'TrustRemoteCode', level: 'error', title: 'Hugging Face config enables trust_remote_code', fix: 'Disable trust_remote_code unless you audited every custom Python file in that revision.'}
]);

const LIMITATIONS = Object.freeze([
  'Heuristic scan only: absence of findings is labelled no known bad pattern, never safe or secure.',
  'GGUF: only the header and tensor table are parsed; weights are not loaded or executed.',
  'Pickle: static opcode walk only; encoded payloads are not decoded and pickle gadgets may be missed.',
  'Chat-template checks are pattern-based and version-aware only when you pass llamaCppPythonVersion.',
  'Ollama digest checks apply when --ollama-dir points at a models directory with manifests and blobs.'
]);

const TEMPLATE_RISK = [
  {re: /__class__|__mro__|__subclasses__|__globals__|__builtins__|__init__\.__globals__/, msg: 'template references Python introspection attributes (Jinja injection class)'},
  {re: /\|\s*attr\s*\(|request\.|config\.|self\.__/, msg: 'template uses Jinja constructs that can reach runtime objects'},
  {re: /\{%-?\s*import\b|\{%-?\s*from\b[^%]*\bimport\b/, msg: 'template contains a Jinja import block'},
  {re: /\bos\.(?:system|popen|spawn)|subprocess\.|posix\.system|nt\.system/, msg: 'template names OS execution helpers'},
  {re: /\beval\s*\(|\bexec\s*\(/, msg: 'template contains eval/exec wording'}
];

const INJECTION = /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|your)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules|guidelines)\b/i;
const RISKY_PICKLE_MODULES = /^(?:os|posix|nt|subprocess|builtins|__builtin__|pty|commands)$/;

export class Budget {
  constructor(max) {
    this.max = number(max, 'budgetBytes', 4096, 512 * 1024 * 1024);
    this.used = 0;
    this.peak = 0;
    this.exceeded = false;
  }
  charge(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return false;
    if (this.exceeded) return false;
    if (this.used + n > this.max) { this.exceeded = true; return false; }
    this.used += n;
    if (this.used > this.peak) this.peak = this.used;
    return true;
  }
}

function fp(parts) { return hash(parts.join('|')).slice(0, 12); }

function finding(ruleId, severity, file, message, extra = {}) {
  const rule = SCANMODEL_RULES.find(r => r.id === ruleId);
  return {
    ruleId,
    severity,
    file: cleanText(file, 512),
    message: cleanText(message, 500),
    label: extra.label ?? 'heuristic',
    kind: extra.kind ?? 'unknown',
    fingerprint: extra.fingerprint ?? fp([ruleId, file, message]),
    fix: rule?.fix ?? null
  };
}

export function checkChatTemplateInjection(chatTemplate, {llamaCppPythonVersion} = {}) {
  const out = [];
  const tpl = typeof chatTemplate === 'string' ? chatTemplate : '';
  if (!tpl.trim()) return out;
  for (const {re, msg} of TEMPLATE_RISK) {
    if (re.test(tpl)) out.push({code: 'template_construct', message: msg, label: 'heuristic'});
  }
  if (INJECTION.test(tpl)) out.push({code: 'prompt_injection_phrase', message: 'template contains prompt-injection style wording', label: 'heuristic'});
  if (llamaCppPythonVersion) {
    const v = parseSemver(llamaCppPythonVersion);
    if (v && semverLt(v, [0, 2, 72]) && (/\{\{|\{%/.test(tpl))) {
      out.push({code: 'vulnerable_runtime', message: 'non-trivial Jinja template with llama-cpp-python before 0.2.72 (CVE-2024-34359 class)', label: 'structural'});
    }
  }
  return out;
}

function parseSemver(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(s.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function semverLt(a, b) {
  for (let i = 0; i < 3; i++) { if (a[i] < b[i]) return true; if (a[i] > b[i]) return false; }
  return false;
}

export function scanGgufStructural(parsed, fileLabel) {
  const out = [];
  if (!parsed?.ok) {
    out.push(finding('LS-MDL-001', 'error', fileLabel, parsed?.error?.message ?? 'GGUF header could not be parsed', {kind: 'gguf_header', label: 'structural', fingerprint: fp(['gguf', fileLabel, parsed?.error?.code ?? 'fail'])}));
    return out;
  }
  if (parsed.outOfBounds > 0) {
    out.push(finding('LS-MDL-001', 'error', fileLabel, `${parsed.outOfBounds} tensor(s) extend past the file data region`, {kind: 'gguf_header', label: 'structural'}));
  }
  if (parsed.tensorCount !== parsed.tensors?.length) {
    out.push(finding('LS-MDL-001', 'error', fileLabel, 'tensor count in header does not match parsed tensors', {kind: 'gguf_header', label: 'structural'}));
  }
  const tmpl = parsed.kv?.get?.('tokenizer.chat_template') ?? parsed.arrays?.get?.('tokenizer.chat_template');
  const templateStr = typeof tmpl === 'string' ? tmpl : null;
  if (templateStr) {
    for (const hit of checkChatTemplateInjection(templateStr)) {
      out.push(finding('LS-MDL-002', 'warning', fileLabel, hit.message, {kind: 'chat_template', label: hit.label, fingerprint: fp(['tpl', fileLabel, hit.code])}));
    }
  }
  return out;
}

function readLine(buf, start) {
  let i = start;
  while (i < buf.length && buf[i] !== 0x0a) i++;
  if (i >= buf.length) return {line: null, next: buf.length, truncated: true};
  return {line: buf.toString('latin1', start, i), next: i + 1, truncated: false};
}

function readDecimalLine(buf, start) {
  let i = start;
  while (i < buf.length && buf[i] !== 0x0a) i++;
  if (i >= buf.length) return {value: null, next: buf.length, truncated: true};
  const line = buf.toString('latin1', start, i).trim();
  const value = line === '' ? 0 : Number(line);
  return {value: Number.isFinite(value) ? value : null, next: i + 1, truncated: false};
}

export function walkPickleOpcodes(buf, opts = {}) {
  const maxOps = number(opts.maxOps ?? 50_000, 'maxOps', 1, 500_000);
  const budget = opts.budget instanceof Budget ? opts.budget : null;
  const findings = [];
  let pos = 0;
  let ops = 0;
  let truncated = false;
  const add = (code, severity, message, label = 'structural') => {
    findings.push({code, severity, message, label, offset: pos});
  };

  if (budget && !budget.charge(buf.length)) {
    return {findings: [{code: 'budget', severity: 'note', message: 'pickle scan skipped: memory budget exhausted before read', label: 'structural', offset: 0}], truncated: true, ops: 0};
  }

  if (buf.length >= 2 && buf[0] === 0x80) {
  // protocol header \x80 PROTO
    pos = 2;
    if (buf[1] < 0 || buf[1] > 5) add('bad_proto', 'warning', `pickle declares protocol ${buf[1]}`, 'heuristic');
  }

  while (pos < buf.length && ops < maxOps) {
    const op = buf[pos++];
    ops++;
    const ch = String.fromCharCode(op);
    switch (ch) {
      case 'c': { // GLOBAL
        const mod = readLine(buf, pos);
        pos = mod.next; truncated ||= mod.truncated;
        const nam = readLine(buf, pos);
        pos = nam.next; truncated ||= nam.truncated;
        if (mod.line && RISKY_PICKLE_MODULES.test(mod.line)) add('global_risky', 'warning', `pickle GLOBAL targets module ${mod.line}`, 'heuristic');
        add('global', 'warning', 'pickle GLOBAL opcode can bind arbitrary callables', 'structural');
        break;
      }
      case 'h':
        add('stack_global', 'warning', 'pickle STACK_GLOBAL opcode can bind arbitrary callables', 'structural');
        break;
      case 'R':
        add('reduce', 'error', 'pickle REDUCE opcode can invoke callables on untrusted data', 'structural');
        break;
      case 'b':
        add('build', 'warning', 'pickle BUILD opcode runs object state restoration hooks', 'structural');
        break;
      case 'i': { // INST
        const mod = readLine(buf, pos);
        pos = mod.next; truncated ||= mod.truncated;
        const nam = readLine(buf, pos);
        pos = nam.next; truncated ||= nam.truncated;
        const arg = readDecimalLine(buf, pos);
        pos = arg.next; truncated ||= arg.truncated;
        add('inst', 'error', 'pickle INST opcode can call constructors with attacker-controlled args', 'structural');
        break;
      }
      case 'o':
        add('newobj', 'warning', 'pickle NEWOBJ opcode builds instances from callables', 'structural');
        break;
      case 'S': { // STRING (protocol 0): S'...\n or S"...\n
        if (pos >= buf.length) { truncated = true; break; }
        const q = buf[pos];
        if (q !== 0x27 && q !== 0x22) { truncated = true; break; }
        pos++;
        while (pos < buf.length) {
          if (buf[pos] === q) { pos++; break; }
          pos++;
        }
        if (pos >= buf.length || buf[pos - 1] !== q) truncated = true;
        else if (pos < buf.length && buf[pos] === 0x0a) pos++;
        break;
      }
      case '.':
        return {findings, truncated, ops};
      default:
        break;
    }
    if (truncated) break;
  }
  if (pos < buf.length && ops >= maxOps) truncated = true;
  if (truncated && !findings.some(f => f.code === 'truncated')) {
    add('truncated', 'warning', 'pickle stream ended early or hit opcode cap; treat as suspicious', 'heuristic');
  }
  return {findings, truncated, ops};
}

export function scanPickleBuffer(buf, fileLabel, budget) {
  const {findings} = walkPickleOpcodes(buf, {budget});
  const severities = {reduce: 'error', inst: 'error', global: 'warning', stack_global: 'warning', build: 'warning', newobj: 'warning', truncated: 'warning', global_risky: 'warning', bad_proto: 'warning', budget: 'note'};
  return findings.map(f => finding('LS-MDL-003', severities[f.code] ?? 'warning', fileLabel, f.message, {kind: 'pickle', label: f.label, fingerprint: fp(['pkl', fileLabel, f.code, String(f.offset)])}));
}

function sourceRisk(value) {
  const v = value.replace(/^["']|["']$/g, '').trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return 'FROM points at a remote URL';
  if (/^(?:[\\/]|[A-Za-z]:[\\/]|~)/.test(v)) return 'FROM points at an absolute or outside path';
  return null;
}

export function scanModelfileText(text, fileLabel) {
  const out = [];
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].slice(0, 4000);
    const m = /^(\s*)(FROM|ADAPTER)\b\s*(.*)$/i.exec(line);
    if (!m) continue;
    const rest = m[3];
    const risk = sourceRisk(rest);
    if (risk) out.push(finding('LS-MDL-005', /URL/.test(risk) ? 'error' : 'warning', fileLabel, `${risk} (line ${i + 1})`, {kind: 'modelfile', label: 'heuristic'}));
  }
  return out;
}

export function scanHfConfigText(text, fileLabel) {
  const out = [];
  try {
    const json = parseBounded(text, {maxString: 500_000, maxValues: 10_000});
    if (json?.trust_remote_code === true) {
      out.push(finding('LS-MDL-006', 'error', fileLabel, 'trust_remote_code is true', {kind: 'hf_config', label: 'structural'}));
    }
    if (json?.auto_map && typeof json.auto_map === 'object') {
      out.push(finding('LS-MDL-006', 'warning', fileLabel, 'auto_map references custom code modules', {kind: 'hf_config', label: 'heuristic'}));
    }
  } catch {
    out.push(finding('LS-MDL-006', 'note', fileLabel, 'config.json is not bounded JSON; skipped trust_remote_code check', {kind: 'hf_config', label: 'unknown'}));
  }
  return out;
}

async function sha256File(filePath, maxBytes, budget, readFile) {
  const h = createHash('sha256');
  if (readFile) {
    const buf = await readFile(filePath, maxBytes);
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    if (!budget.charge(b.length)) return null;
    h.update(b);
    return h.digest('hex');
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(filePath, flags);
  try {
    const st = await handle.stat();
    const toRead = Math.min(Number(st.size), maxBytes);
    if (!budget.charge(toRead)) return null;
    const buf = Buffer.alloc(toRead);
    let got = 0;
    while (got < toRead) {
      const {bytesRead} = await handle.read(buf, got, toRead - got, got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    h.update(buf.subarray(0, got));
    return h.digest('hex');
  } finally {
    await handle.close();
  }
}

async function defaultStat(p) {
  const st = await lstat(p);
  return {isFile: () => st.isFile(), isDirectory: () => st.isDirectory(), size: Number(st.size), isSymbolicLink: () => st.isSymbolicLink()};
}

async function readFileBounded(filePath, maxBytes, budget, readFile) {
  if (readFile) {
    const got = await readFile(filePath, maxBytes);
    const buf = Buffer.isBuffer(got) ? got : Buffer.from(String(got), typeof got === 'string' ? 'utf8' : 'binary');
    if (buf.length > maxBytes) throw new Error('readFile returned more than maxBytes');
    budget.charge(buf.length);
    return buf;
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(filePath, flags);
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.isSymbolicLink()) throw new Error('not a regular file');
    const toRead = Math.min(Number(st.size), maxBytes);
    if (!budget.charge(toRead)) return null;
    const buf = Buffer.alloc(toRead);
    let got = 0;
    while (got < toRead) {
      const {bytesRead} = await handle.read(buf, got, toRead - got, got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    return buf.subarray(0, got);
  } finally {
    await handle.close();
  }
}

async function bufferGgufSource(buf) {
  return {
    size: buf.length,
    read: async (b, o, l, p) => {
      const n = Math.min(l, buf.length - p);
      buf.copy(b, o, p, p + n);
      return {bytesRead: n};
    },
    close: async () => {}
  };
}

async function walkDir(root, maxFiles, counters) {
  const out = [];
  const queue = [''];
  while (queue.length) {
    const rel = queue.shift();
    let entries;
    try { entries = await readdir(path.join(root, rel), {withFileTypes: true}); } catch { counters.unreadable += 1; continue; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { counters.symlink += 1; continue; }
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) queue.push(next);
        continue;
      }
      if (!e.isFile()) continue;
      if (out.length >= maxFiles) { counters.limit += 1; continue; }
      out.push(next);
    }
  }
  return out;
}

async function verifyOllamaTree(ollamaDir, deps) {
  const {budget, readFile, stat, findings} = deps;
  const lib = path.join(ollamaDir, 'manifests', 'registry.ollama.ai', 'library');
  let names;
  try { names = await readdir(lib, {withFileTypes: true}); } catch { return; }
  for (const modelDir of names) {
    if (!modelDir.isDirectory()) continue;
    const tagDir = path.join(lib, modelDir.name);
    let tags;
    try { tags = await readdir(tagDir, {withFileTypes: true}); } catch { continue; }
    for (const tag of tags) {
      if (!tag.isFile()) continue;
      const manifestPath = path.join(tagDir, tag.name);
      const rel = path.relative(ollamaDir, manifestPath).replaceAll('\\', '/');
      if (budget.exceeded) return;
      let text;
      try {
        if (readFile) text = String(await readFile(manifestPath, 1_048_576));
        else text = await readBounded(manifestPath, 1_048_576);
        budget.charge(Buffer.byteLength(text));
      } catch { continue; }
      let manifest;
      try { manifest = parseBounded(text); } catch { continue; }
      if (!Array.isArray(manifest?.layers)) continue;
      for (const layer of manifest.layers) {
        if (!layer?.digest || typeof layer.digest !== 'string') continue;
        const m = /^sha256:([0-9a-f]{64})$/.exec(layer.digest);
        if (!m) continue;
        const blobPath = path.join(ollamaDir, 'blobs', `sha256-${m[1]}`);
        const blobRel = path.relative(ollamaDir, blobPath).replaceAll('\\', '/');
        let st;
        try { st = await stat(blobPath); } catch {
          findings.push(finding('LS-MDL-004', 'error', blobRel, 'manifest references a missing blob', {kind: 'ollama_digest', label: 'structural'}));
          continue;
        }
        if (!st.isFile()) continue;
        const digest = await sha256File(blobPath, DEFAULT_MAX_FILE_BYTES, budget, readFile);
        if (digest == null) {
          findings.push(finding('LS-MDL-004', 'note', blobRel, 'blob hash not computed (budget or size cap)', {kind: 'ollama_digest', label: 'unknown'}));
          continue;
        }
        if (digest !== m[1]) {
          findings.push(finding('LS-MDL-004', 'error', rel, `digest mismatch for blob ${blobRel}`, {kind: 'ollama_digest', label: 'measured'}));
        }
      }
    }
  }
}

async function scanOneFile(absRoot, rel, deps) {
  const {budget, readFile, maxFileBytes, llamaCppPythonVersion} = deps;
  const findings = [];
  const abs = path.join(absRoot, rel);
  const lower = rel.toLowerCase();
  if (budget.exceeded) return findings;

  if (MODELFILE.test(rel)) {
    const buf = await readFileBounded(abs, Math.min(maxFileBytes, 512_000), budget, readFile);
    if (buf) findings.push(...scanModelfileText(buf.toString('utf8'), rel));
    return findings;
  }

  if (HF_CONFIG.test(rel)) {
    const buf = await readFileBounded(abs, Math.min(maxFileBytes, 2_000_000), budget, readFile);
    if (buf) findings.push(...scanHfConfigText(buf.toString('utf8'), rel));
    return findings;
  }

  if (GGUF_EXT.test(lower)) {
    const buf = await readFileBounded(abs, Math.min(maxFileBytes, 128 * 1024 * 1024), budget, readFile);
    if (!buf) return findings;
    const {parseGgufHeader} = await import('./gguf.mjs');
    const source = await bufferGgufSource(buf);
    try {
      const parsed = await parseGgufHeader(source);
      findings.push(...scanGgufStructural(parsed, rel));
    } finally {
      await source.close?.();
    }
    return findings;
  }

  if (PICKLE_EXT.test(lower)) {
    const buf = await readFileBounded(abs, Math.min(maxFileBytes, 8 * 1024 * 1024), budget, readFile);
    if (buf) findings.push(...scanPickleBuffer(buf, rel, budget));
    return findings;
  }

  return findings;
}

export async function scanModel(targetPath, opts = {}) {
  assert(typeof targetPath === 'string' && targetPath.length > 0 && targetPath.length < 4096 && !targetPath.includes('\0'), 'path must be a short path string');
  const budgetBytes = opts.budgetBytes ?? DEFAULT_BUDGET_BYTES;
  const budget = new Budget(budgetBytes);
  const maxFileBytes = number(opts.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES, 'maxFileBytes', 1024, DEFAULT_MAX_FILE_BYTES);
  const maxFiles = number(opts.maxFiles ?? DEFAULT_MAX_FILES, 'maxFiles', 1, 50_000);
  const readFile = typeof opts.readFile === 'function' ? opts.readFile : null;
  const stat = typeof opts.stat === 'function' ? opts.stat : defaultStat;
  const llamaCppPythonVersion = opts.llamaCppPythonVersion ?? null;
  const absRoot = path.resolve(targetPath);
  let rootSt;
  try { rootSt = await stat(absRoot); } catch (e) {
    if (e?.code === 'ENOENT') throw Object.assign(new Error('path not found'), {code: 'ENOENT'});
    throw e;
  }

  const counters = {binary: 0, unreadable: 0, symlink: 0, limit: 0, skipped: 0};
  const all = [];
  const limitations = [...LIMITATIONS];
  let files = [];
  let mode = 'file';

  if (rootSt.isDirectory()) {
    mode = 'directory';
    files = await walkDir(absRoot, maxFiles, counters);
  } else if (rootSt.isFile()) {
    files = [path.basename(absRoot)];
  } else {
    throw new Error('path must be a file or directory');
  }

  const scanRoot = rootSt.isDirectory() ? absRoot : path.dirname(absRoot);
  for (const rel of files) {
    if (budget.exceeded) {
      counters.skipped += 1;
      continue;
    }
    try {
      all.push(...await scanOneFile(scanRoot, rel, {budget, readFile, maxFileBytes, llamaCppPythonVersion}));
    } catch {
      counters.unreadable += 1;
    }
  }

  if (opts.ollamaDir && typeof opts.ollamaDir === 'string') {
    const ollamaAbs = path.resolve(opts.ollamaDir);
    await verifyOllamaTree(ollamaAbs, {budget, readFile, stat, findings: all});
  }

  if (budget.exceeded) limitations.push(`Memory budget ${budgetBytes} bytes was reached; some files were skipped or hashes were not computed.`);

  const sevRank = {error: 0, warning: 1, note: 2};
  const seen = new Set();
  const findings = all.filter(f => {
    const k = `${f.ruleId}|${f.file}|${f.fingerprint}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : sevRank[a.severity] - sevRank[b.severity]));

  const bySeverity = {error: 0, warning: 0, note: 0};
  const byRule = Object.fromEntries(SCANMODEL_RULES.map(r => [r.id, 0]));
  for (const f of findings) { bySeverity[f.severity] += 1; byRule[f.ruleId] += 1; }

  return seal({
    schema: SCANMODEL_SCHEMA,
    tool: {name: 'LocalSutra AI', version: VERSION},
    target: cleanText(path.relative(process.cwd(), absRoot) || targetPath, 512),
    mode,
    verdict: findings.length === 0 ? 'no_known_bad_pattern' : 'findings_present',
    verdictLabel: 'heuristic',
    options: {budgetBytes, maxFileBytes, maxFiles, ollamaDir: opts.ollamaDir ?? null},
    memoryBudget: {limit: budget.max, used: budget.used, peak: budget.peak, exceeded: budget.exceeded, label: 'measured'},
    findings,
    summary: {filesConsidered: files.length, findings: findings.length, bySeverity, byRule, skipped: counters},
    limitations
  });
}