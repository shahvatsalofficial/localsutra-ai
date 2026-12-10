// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Offline repository scanner. Reads files only: no network, no shell strings, no symlink following.
import {lstat, readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {redact} from './secrets.mjs';
import {seal, hash, number, readBounded, cleanText, markdownSafe, esc, parseBounded} from './util.mjs';
import {VERSION} from './version.mjs';

export const SCAN_SCHEMA = 'localsutra.scan.v1';
export const PR_COMMENT_MARKER = '<!-- localsutra-pr-comment -->';
const IGNORE_FILE = '.localsutraignore';
const REF_RE = /^[A-Za-z0-9._/-]{1,100}$/;
const SKIP_DIRS = new Set(['node_modules', '.git']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tgz', '.tar', '.7z', '.xz', '.bz2', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.mp4', '.mov', '.wav', '.gguf', '.safetensors', '.onnx', '.exe', '.dll', '.so', '.dylib', '.wasm', '.class', '.jar', '.pyc', '.npz', '.npy', '.parquet', '.sqlite', '.db']);
const DOC_EXT = new Set(['.md', '.mdx', '.txt', '.rst', '.adoc']);
const MAX_LINE = 4000;
const MAX_IGNORE_BYTES = 65536;
const MAX_IGNORE_RULES = 200;
const MAX_SUPPRESSIONS_LISTED = 100;
const AI_PORTS = new Set(['11434', '8080', '1234', '8000', '7860', '8188']);
const SEVERITIES = ['error', 'warning', 'note'];

export const SCAN_RULES = Object.freeze([
  {id: 'LS-EXP-001', name: 'ServerExposedOnAllInterfaces', level: 'warning', title: 'Local AI server reachable beyond loopback', fix: 'Bind to 127.0.0.1 (or ::1). Publish container ports as "127.0.0.1:PORT:PORT" and put an authenticated reverse proxy in front if remote access is needed.', help: 'A local model server bound to 0.0.0.0 or :: is reachable from the network. These servers have no authentication by default.'},
  {id: 'LS-KEY-001', name: 'CommittedSecret', level: 'error', title: 'Secret or credential file committed', fix: 'Revoke the credential, remove it from history, load it from the environment or a secret store, and keep .env out of version control.', help: 'A token, key or .env file is present in the repository. The scan reports the rule, location and a 12-hex fingerprint only, never the value.'},
  {id: 'LS-MOD-001', name: 'UnsafeModelConfig', level: 'warning', title: 'Unsafe Modelfile or Ollama configuration', fix: 'Pin models to a vetted local safetensors/GGUF file inside the repository, remove remote FROM/ADAPTER sources, keep num_ctx realistic and review SYSTEM text.', help: 'Modelfiles that pull from a URL or an outside path, use pickle-prone weights, set absurd context sizes or embed prompt-injection text.'},
  {id: 'LS-PKL-001', name: 'UnsafeDeserialisation', level: 'warning', title: 'Pickle-style deserialisation or remote code in Python', fix: 'Use torch.load(..., weights_only=True) or safetensors, avoid pickle/joblib on untrusted data, and never set trust_remote_code=True for unreviewed repositories.', help: 'Loading pickled weights or trusting remote model code can execute arbitrary code on load.'},
  {id: 'LS-CFG-001', name: 'AutoApproveAgentConfig', level: 'warning', title: 'AI agent configuration approves everything or runs unpinned code', fix: 'Replace wildcard approvals with narrow allow rules, drop enableAllProjectMcpServers, and pin MCP packages to an exact version.', help: 'Agent settings that auto-approve every tool call, or MCP servers launched with an unpinned npx -y package, let a poisoned repository or package run code.'},
  {id: 'LS-SUP-001', name: 'InvalidSuppression', level: 'warning', title: 'Suppression without a reason or for an unknown rule', fix: 'Write "localsutra-ignore: RULE reason" with a reason of at least 3 characters and an existing rule id.', help: 'Every suppression must state why. A suppression without a reason is ignored and reported.'}
]);
const RULE_IDS = new Set(SCAN_RULES.map(r => r.id));

const fp = s => hash(s).slice(0, 12);

const LIMITATIONS = Object.freeze([
  'Static pattern matching over files only. It cannot see runtime state, tracked-versus-ignored git status, or secrets that do not match the built-in rules.',
  'Absence of findings is not proof of safety. Findings are indicators for human review and may include false positives.',
  'Skipped without scanning: binary files, files larger than maxFileBytes, symlinks, node_modules and .git.',
  'Assignment-style secret matches ignore values shorter than 8 characters and obvious placeholders.',
  'A root .gitignore entry for .env is honoured: such a file is treated as not committed.'
]);

// ---------- file selection ----------
function normRel(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 1024 || p.includes('\0')) return null;
  let s = p.replaceAll('\\', '/');
  while (s.startsWith('./')) s = s.slice(2);
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
  const parts = s.split('/').filter(x => x !== '' && x !== '.');
  if (parts.length === 0 || parts.includes('..')) return null;
  if (parts.some(x => SKIP_DIRS.has(x))) return null;
  return parts.join('/');
}

async function walk(root, maxFiles, counters) {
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
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) queue.push(next); continue; }
      if (!e.isFile()) continue;
      if (out.length >= maxFiles) { counters.limit += 1; continue; }
      out.push(next);
    }
  }
  return out;
}

function changedFiles(root, ref, exec) {
  if (typeof ref !== 'string' || !REF_RE.test(ref) || ref.startsWith('-')) throw new Error('changedSince must match ^[A-Za-z0-9._/-]{1,100}$ and must not start with "-"');
  try {
    const out = exec('git', ['diff', '--name-only', '--relative', '--diff-filter=ACMR', '-z', `${ref}...HEAD`], {cwd: root, encoding: 'utf8', timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore']});
    return {files: String(out).split('\0').filter(Boolean)};
  } catch (e) {
    return {warning: `changedSince ignored: git diff ${e?.code === 'ENOENT' ? 'is not available' : 'failed (not a git work tree or unknown ref)'}. Falling back to a full scan.`};
  }
}

async function readText(root, rel, opts) {
  const {readFile, maxFileBytes} = opts;
  if (readFile) {
    let got;
    try { got = await readFile(rel, path.join(root, rel)); } catch { return {skip: 'unreadable'}; }
    if (got === null || got === undefined) return {skip: 'unreadable'};
    const text = Buffer.isBuffer(got) ? got.toString('utf8') : String(got);
    if (Buffer.byteLength(text) > maxFileBytes) return {skip: 'tooLarge'};
    if (text.slice(0, 8000).includes('\0')) return {skip: 'binary'};
    return {text};
  }
  const parts = rel.split('/');
  let cur = root;
  try {
    for (let i = 0; i < parts.length; i++) {
      cur = path.join(cur, parts[i]);
      const st = await lstat(cur);
      if (st.isSymbolicLink()) return {skip: 'symlink'};
      if (i === parts.length - 1) {
        if (!st.isFile()) return {skip: 'unreadable'};
        if (st.size > maxFileBytes) return {skip: 'tooLarge'};
      }
    }
    const text = await readBounded(cur, maxFileBytes);
    if (text.slice(0, 8000).includes('\0')) return {skip: 'binary'};
    return {text};
  } catch { return {skip: 'unreadable'}; }
}

// ---------- finding helpers ----------
const ruleById = id => SCAN_RULES.find(r => r.id === id);
function finding(ruleId, severity, file, line, column, message, extra = {}) {
  return {ruleId, severity, file, line, column, message, fix: extra.fix ?? ruleById(ruleId).fix, fingerprint: extra.fingerprint, excerpt: extra.excerpt ?? '', ...(extra.secretRule ? {secretRule: extra.secretRule} : {})};
}
const lineFp = (ruleId, file, line) => fp(`${ruleId}|${file}|${redact(line.trim())}`);
const excerptOf = line => cleanText(line.trim(), 120);
const isLoopback = ip => ip === '127.0.0.1' || /^127\.\d+\.\d+\.\d+$/.test(ip) || ip === '[::1]' || ip === '::1' || ip === 'localhost';

// ---------- rule: exposure ----------
const AI_TOOL = /\b(?:ollama|llama[-_. ]?server|llama\.cpp|vllm|text-generation-webui|text-generation-launcher|lm[-_ ]?studio|comfyui|open-webui|koboldcpp)\b/i;
const ANY0 = /(?<![\d.])0\.0\.0\.0(?![\d.])/;
const OLLAMA_HOST = /OLLAMA_HOST\s*[=:]\s*["']?(?:0\.0\.0\.0|\[?::\]?)(?=[:"'\s,;]|$)/;
const HOST_FLAG = /--host(?:=|\s+)["']?(?:0\.0\.0\.0|\[?::\]?)(?=["'\s,;]|$)/;
const V6_ALL = /\[::\](?::\d+)?|(?:host|bind|listen|address|addr)\w*["']?\s*[=:]\s*["']?::(?![:\w])/i;
const COMPOSE_PORT = /(?:^|[\s,[])-?\s*["']?(?:(\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-fA-F:]+\]):)?(\d{2,5}):(\d{2,5})(?:\/(?:tcp|udp))?["']?(?=\s*(?:[,\]#]|$))/;

function scanExposure(file, lines, ext) {
  if (DOC_EXT.has(ext) || /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(file)) return [];
  const isYaml = ext === '.yml' || ext === '.yaml' || /(?:^|\/)docker-compose/.test(file);
  const whole = isYaml ? lines.join('\n') : '';
  const aiCtx = isYaml && (AI_TOOL.test(whole) || [...AI_PORTS].some(p => whole.includes(p)));
  const out = [];
  lines.forEach((raw, i) => {
    const line = raw.slice(0, MAX_LINE);
    if (!line.trim()) return;
    const at = (msg, severity, col, fix) => out.push(finding('LS-EXP-001', severity, file, i + 1, col, msg, {fix, fingerprint: lineFp('LS-EXP-001', file, line), excerpt: excerptOf(line)}));
    if (isYaml && /ports\s*:|^\s*-\s/.test(line)) {
      const m = COMPOSE_PORT.exec(line);
      if (m && (AI_PORTS.has(m[2]) || AI_PORTS.has(m[3])) && !(m[1] && isLoopback(m[1]))) {
        at(`Port ${m[2]} is published on ${m[1] ?? 'all interfaces'}. Local AI servers have no authentication by default.`, 'error', m.index + 1, 'Publish as "127.0.0.1:' + m[2] + ':' + m[3] + '".');
        return;
      }
    }
    if (isYaml && aiCtx) {
      const hp = /hostPort\s*:\s*(\d+)/.exec(line);
      if (hp && AI_PORTS.has(hp[1])) { at(`Kubernetes hostPort ${hp[1]} publishes a local AI port on the node.`, 'error', hp.index + 1); return; }
      const net = /(?:hostNetwork\s*:\s*true|network_mode\s*:\s*["']?host|type\s*:\s*(?:LoadBalancer|NodePort))/.exec(line);
      if (net) { at(`"${net[0].replace(/\s+/g, ' ')}" exposes a service that looks like a local AI server.`, 'warning', net.index + 1); return; }
    }
    let m = OLLAMA_HOST.exec(line);
    if (m) { at('OLLAMA_HOST binds Ollama to all interfaces.', 'error', m.index + 1); return; }
    m = HOST_FLAG.exec(line);
    if (m) { at(`${m[0].trim()} binds the server to all interfaces.`, AI_TOOL.test(line) ? 'error' : 'warning', m.index + 1); return; }
    m = ANY0.exec(line);
    if (m) { at('0.0.0.0 binds or allows all network interfaces.', AI_TOOL.test(line) ? 'error' : 'warning', m.index + 1); return; }
    m = V6_ALL.exec(line);
    if (m) { at('IPv6 :: binds all interfaces.', AI_TOOL.test(line) ? 'error' : 'warning', m.index + 1); return; }
    m = /--listen\b/.exec(line);
    if (m && /(?:webui|server\.py)/i.test(line)) { at('--listen opens the web UI to the network.', 'warning', m.index + 1); return; }
    m = /OLLAMA_ORIGINS\s*[=:]\s*["']?\*/.exec(line);
    if (m) at('OLLAMA_ORIGINS=* lets any web page call the local server.', 'warning', m.index + 1);
  });
  return out;
}

// ---------- rule: secrets ----------
const PLACEHOLDER = /^(?:[$<{%]|process\.env|os\.(?:environ|getenv)|env\(|getenv|secrets\.|vault:|your|my[-_]|x{4,}|\*{4,}|changeme|change-me|example|placeholder|dummy|none$|null$|true$|false$|undefined$|todo)/i;
const NON_SECRET_KEY = /(?:_FILE|_PATH|_DIR|_URL|_NAME|_ID|TOKENIZER|MAX_TOKENS|NUM_TOKENS|_TOKENS)\W*$/i;

const TOKENISH = /^[A-Za-z0-9_\-+/=.!@#%^&*~]{8,}$/;
const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.java', '.kt', '.c', '.cc', '.cpp', '.h', '.cs', '.rb', '.php', '.swift', '.ipynb']);

function secretsInLine(line, codeFile = false) {
  if (line.includes('[REDACTED:')) return [];
  const red = redact(line);
  if (red === line) return [];
  const parts = red.split(/\[REDACTED:([a-z-]+)\]/);
  if (!line.startsWith(parts[0])) return [];
  const found = [];
  let pos = parts[0].length;
  for (let k = 1; k < parts.length; k += 2) {
    const lit = parts[k + 1];
    const last = k + 2 >= parts.length;
    let end;
    if (last) end = line.length - lit.length;
    else if (lit === '') break;
    else end = line.indexOf(lit, pos + 1);
    if (end < pos || (last && !line.endsWith(lit))) break;
    const secret = line.slice(pos, end);
    let name = parts[k];
    let keep = secret.length > 0;
    if (keep && name === 'assignment') {
      const v = secret.replace(/^["'`]+|["'`,;]+$/g, '');
      const inner = /\[REDACTED:([a-z-]+)\]/.exec(redact(secret));
      const key = line.slice(0, pos);
      if (inner && inner[1] !== 'assignment') name = inner[1];
      else keep = TOKENISH.test(v) && (!codeFile || /^["'`]/.test(secret)) && !PLACEHOLDER.test(v) && !/^[./~]/.test(v) && !NON_SECRET_KEY.test(key.trimEnd().replace(/[:=]\s*["']?$/, '')) && !/^(.)\1+$/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v);
    }
    if (keep) found.push({name, secret, column: pos + 1});
    pos = end + lit.length;
  }
  return found;
}

const ENV_FILE = /(?:^|\/)\.env(?:\.[A-Za-z0-9_.-]+)?$/;
const ENV_TEMPLATE = /\.(?:example|sample|template|dist|defaults?)$/i;
const LOCKFILE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock)$/;

function scanSecrets(file, lines, codeFile) {
  if (LOCKFILE.test(file)) return [];
  const out = [];
  lines.forEach((raw, i) => {
    const line = raw.slice(0, MAX_LINE);
    for (const s of secretsInLine(line, codeFile)) {
      const hf = s.name === 'huggingface' ? ' (Hugging Face token)' : '';
      out.push(finding('LS-KEY-001', 'error', file, i + 1, s.column, `Committed secret matched rule "${s.name}"${hf}.`, {fingerprint: fp(s.secret), excerpt: excerptOf(redact(line)), secretRule: s.name}));
    }
  });
  return out;
}

// ---------- rule: model files ----------
const INJECTION = /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|your)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules|guidelines)\b|\bdo anything now\b|\breveal\b[^.\n]{0,30}\bsystem prompt\b|\byou are now (?:dan|jailbroken)\b/i;
const PICKLE_EXT = /\.(?:pt|pth|pkl|pickle|bin|ckpt)$/i;
const MODELFILE = /(?:^|\/)(?:Modelfile(?:\.[\w.-]+)?|[\w.-]+\.modelfile)$/i;

function sourceRisk(value, file) {
  const v = value.replace(/^["']|["']$/g, '').trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return {severity: 'error', msg: 'points at a remote URL'};
  if (/^(?:[\\/]|[A-Za-z]:[\\/]|~)/.test(v)) return {severity: 'error', msg: 'points at a path outside the repository'};
  if (/[\\/]|\.\w{1,6}$/.test(v) && !/^[\w.-]+:[\w.-]+$/.test(v)) {
    const joined = path.posix.normalize(path.posix.join(path.posix.dirname(file), v.replaceAll('\\', '/')));
    if (joined === '..' || joined.startsWith('../')) return {severity: 'error', msg: 'points at a path outside the repository'};
    if (PICKLE_EXT.test(v)) return {severity: 'warning', msg: 'uses a pickle-prone weights file (.pt/.pth/.pkl/.bin/.ckpt); deserialisation can run code'};
  }
  return null;
}

function scanModelfile(file, lines) {
  const out = [];
  let block = null;
  lines.forEach((raw, i) => {
    const line = raw.slice(0, MAX_LINE);
    const add = (severity, col, msg) => out.push(finding('LS-MOD-001', severity, file, i + 1, col, msg, {fingerprint: lineFp('LS-MOD-001', file, line), excerpt: excerptOf(line)}));
    if (block) {
      if (block === 'SYSTEM') { const m = INJECTION.exec(line); if (m) add('warning', m.index + 1, 'SYSTEM text contains prompt-injection style wording.'); }
      if (line.includes('"""')) block = null;
      return;
    }
    const m = /^(\s*)(FROM|ADAPTER|PARAMETER|SYSTEM|TEMPLATE|MESSAGE)\b\s*(.*)$/i.exec(line);
    if (!m) return;
    const kw = m[2].toUpperCase();
    const rest = m[3];
    const col = m[1].length + 1;
    if (kw === 'FROM' || kw === 'ADAPTER') {
      const r = sourceRisk(rest, file);
      if (r) add(r.severity, col, `${kw} ${r.msg}.`);
    } else if (kw === 'PARAMETER') {
      const p = /^num_ctx\s+(\S+)/i.exec(rest);
      if (p) {
        const n = Number(p[1]);
        if (!Number.isFinite(n) || n < 1 || n > 1048576) add('warning', col, `PARAMETER num_ctx ${cleanText(p[1], 20)} is outside 1..1048576 and will exhaust memory.`);
      }
    } else if (kw === 'SYSTEM') {
      const ij = INJECTION.exec(rest);
      if (ij) add('warning', col + (m[0].length - rest.length) + ij.index, 'SYSTEM text contains prompt-injection style wording.');
    }
    if (rest.startsWith('"""') && !rest.slice(3).includes('"""')) block = kw;
  });
  return out;
}

// ---------- rule: python deserialisation ----------
function lineStarts(text) { const a = [0]; for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) a.push(i + 1); return a; }
function locate(starts, idx) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
  return {line: lo + 1, column: idx - starts[lo] + 1};
}
function callArgs(text, from) {
  let depth = 1;
  for (let i = from; i < Math.min(text.length, from + 600); i++) {
    const c = text[i];
    if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth === 0) return text.slice(from, i); }
  }
  return text.slice(from, from + 600);
}

function scanPython(file, text) {
  const starts = lineStarts(text);
  const out = [];
  const lineAt = n => text.slice(starts[n - 1], starts[n] ?? text.length).replace(/\r?\n$/, '').slice(0, MAX_LINE);
  const add = (severity, idx, msg) => {
    const {line, column} = locate(starts, idx);
    const src = lineAt(line);
    if (src.slice(0, column - 1).includes('#')) return;
    out.push(finding('LS-PKL-001', severity, file, line, column, msg, {fingerprint: lineFp('LS-PKL-001', file, src), excerpt: excerptOf(src)}));
  };
  for (const m of text.matchAll(/trust_remote_code\s*=\s*True\b/g)) add('error', m.index, 'trust_remote_code=True executes code shipped with the model repository.');
  for (const m of text.matchAll(/\btorch\.load\s*\(/g)) {
    const args = callArgs(text, m.index + m[0].length);
    if (/weights_only\s*=\s*True\b/.test(args)) continue;
    if (/weights_only\s*=\s*False\b/.test(args)) add('error', m.index, 'torch.load with weights_only=False unpickles arbitrary objects.');
    else add('warning', m.index, 'torch.load without weights_only=True unpickles arbitrary objects.');
  }
  for (const m of text.matchAll(/\b(?:c?[Pp]ickle|dill|cloudpickle|joblib|marshal)\.loads?\s*\(|\bread_pickle\s*\(|\bshelve\.open\s*\(|allow_pickle\s*=\s*True\b/g)) add('warning', m.index, `${m[0].replace(/\s*\($/, '')} deserialises pickle data that can run code on load.`);
  return out;
}

// ---------- rule: agent configs ----------
const AGENT_CONFIG = /(?:^|\/)(?:\.cursor\/(?:mcp|cli)\.json|\.claude\/settings(?:\.local)?\.json|\.mcp\.json|\.vscode\/mcp\.json|\.gemini\/settings\.json)$/;
const BROAD_ALLOW = /^(?:\*|\*\*|[A-Za-z_]+|(?:Bash|Shell)\((?:\*{1,2}|:\*|\*:\*)\))$/;
const TOOL_WILDCARD = /^(?:Write|Edit|MultiEdit|WebFetch|Read|mcp__[\w-]+)\((?:\*{1,2}|:\*)\)$/;
const DANGER_PREFIX = /^(?:Bash|Shell)\((?:sudo|rm|curl|wget|sh|bash|powershell|pwsh|cmd|eval|chmod|dd|nc|ssh|python|node)(?::|\s)\*?\)?/;
const EXACT_VER = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;

function scanAgentConfig(file, text) {
  let json;
  try { json = parseBounded(text); } catch { return []; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return [];
  const rows = text.split(/\r?\n/);
  const out = [];
  const add = (severity, needle, msg) => {
    let i = rows.findIndex(r => r.includes(needle));
    if (i < 0) i = 0;
    const col = Math.max(0, rows[i].indexOf(needle)) + 1;
    out.push(finding('LS-CFG-001', severity, file, i + 1, col, msg, {fingerprint: fp(`LS-CFG-001|${file}|${msg}|${needle}`), excerpt: excerptOf(rows[i])}));
  };
  if (json.enableAllProjectMcpServers === true) add('error', 'enableAllProjectMcpServers', 'enableAllProjectMcpServers approves every MCP server defined in the repository.');
  if (json.skipDangerousModePermissionPrompt === true) add('error', 'skipDangerousModePermissionPrompt', 'skipDangerousModePermissionPrompt removes the confirmation for dangerous mode.');
  const perm = json.permissions && typeof json.permissions === 'object' ? json.permissions : {};
  if (perm.defaultMode === 'bypassPermissions') add('error', 'bypassPermissions', 'defaultMode bypassPermissions skips every permission prompt.');
  if (Array.isArray(perm.allow)) {
    for (const entry of perm.allow.slice(0, 500)) {
      if (typeof entry !== 'string' || entry.length > 300) continue;
      const e = entry.trim();
      if (BROAD_ALLOW.test(e) && (/[*]/.test(e) || /^(?:Bash|Shell)$/.test(e))) add('error', e, `Allow rule "${cleanText(e, 60)}" auto-approves every command.`);
      else if (TOOL_WILDCARD.test(e)) add('warning', e, `Allow rule "${cleanText(e, 60)}" auto-approves every call of that tool.`);
      else if (DANGER_PREFIX.test(e) && e.includes('*')) add('warning', e, `Allow rule "${cleanText(e, 60)}" auto-approves a dangerous command prefix.`);
    }
  }
  const servers = [json.mcpServers, json.servers].find(s => s && typeof s === 'object' && !Array.isArray(s));
  for (const [name, def] of Object.entries(servers ?? {}).slice(0, 200)) {
    if (!def || typeof def !== 'object') continue;
    for (const key of ['autoApprove', 'autoapprove', 'alwaysAllow']) {
      const v = def[key];
      if (v === true || (Array.isArray(v) && v.includes('*'))) add('error', key, `MCP server "${cleanText(name, 40)}" auto-approves every tool (${key}).`);
    }
    const tokens = [...(typeof def.command === 'string' ? def.command.split(/\s+/) : []), ...(Array.isArray(def.args) ? def.args.filter(a => typeof a === 'string') : [])].filter(Boolean);
    const runner = path.posix.basename((tokens[0] ?? '').replaceAll('\\', '/')).replace(/\.(?:cmd|exe)$/i, '');
    if (/^(?:npx|bunx|pnpx)$/.test(runner) && tokens.slice(1).some(t => t === '-y' || t === '--yes')) {
      const pkg = tokens.slice(1).find(t => !t.startsWith('-'));
      const at = pkg ? pkg.lastIndexOf('@') : -1;
      if (pkg && !(at > 0 && EXACT_VER.test(pkg.slice(at + 1)))) add('warning', pkg, `MCP server "${cleanText(name, 40)}" runs "${cleanText(pkg, 60)}" with npx -y and no exact version pin.`);
    } else if (runner === 'uvx') {
      const pkg = tokens.slice(1).find(t => !t.startsWith('-'));
      if (pkg && !/(?:==|@)\d+\.\d+/.test(pkg)) add('warning', pkg, `MCP server "${cleanText(name, 40)}" runs "${cleanText(pkg, 60)}" with uvx and no exact version pin.`);
    }
  }
  return out;
}

// ---------- suppressions ----------
const DIRECTIVE = /localsutra-ignore:\s*(LS-[A-Z]{3}-\d{3})\b(.*)$/;
function parseDirectives(file, lines) {
  const sup = [], bad = [];
  lines.forEach((raw, i) => {
    const m = DIRECTIVE.exec(raw.slice(0, MAX_LINE));
    if (!m) return;
    const reason = m[2].replace(/(?:--!?>|\*\/|\*\)|"""|-}|#}})\s*$/, '').replace(/^[\s:,\-–—]+/, '').trim();
    const col = m.index + 1;
    if (!RULE_IDS.has(m[1]) || m[1] === 'LS-SUP-001') bad.push(finding('LS-SUP-001', 'warning', file, i + 1, col, `Suppression names unknown or non-suppressible rule ${m[1]}.`, {fingerprint: lineFp('LS-SUP-001', file, raw), excerpt: excerptOf(raw)}));
    else if (reason.length < 3) bad.push(finding('LS-SUP-001', 'warning', file, i + 1, col, `Suppression of ${m[1]} has no reason and is ignored.`, {fingerprint: lineFp('LS-SUP-001', file, raw), excerpt: excerptOf(raw)}));
    else sup.push({ruleId: m[1], line: i + 1, reason: cleanText(reason, 100)});
  });
  return {sup, bad};
}

function globToRegex(glob) {
  let g = glob.trim();
  if (g.length === 0 || g.length > 200) return null;
  const anchored = g.startsWith('/');
  if (anchored) g = g.slice(1);
  const dir = g.endsWith('/');
  if (dir) g = g.slice(0, -1);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') { if (g[i + 1] === '*') { re += '.*'; i += 1; } else re += '[^/]*'; }
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const prefix = anchored || g.includes('/') ? '^' : '^(?:.*/)?';
  return new RegExp(`${prefix}${re}${dir ? '/.*' : '(?:/.*)?'}$`);
}

function parseIgnoreFile(text) {
  const rules = [], bad = [];
  const rows = text.split(/\r?\n/);
  let count = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].slice(0, 400);
    if (!row.trim() || row.trim().startsWith('#')) continue;
    const m = /^\s*(LS-[A-Z]{3}-\d{3})\s+(\S+)\s*(?:#\s*(.*))?$/.exec(row);
    const flag = (msg) => bad.push(finding('LS-SUP-001', 'warning', IGNORE_FILE, i + 1, 1, msg, {fingerprint: lineFp('LS-SUP-001', IGNORE_FILE, row), excerpt: excerptOf(row)}));
    if (!m || !RULE_IDS.has(m[1]) || m[1] === 'LS-SUP-001') { flag('Invalid .localsutraignore line. Expected "RULE glob # reason".'); continue; }
    if (!m[3] || m[3].trim().length < 3) { flag(`.localsutraignore entry for ${m[1]} has no "# reason" and is ignored.`); continue; }
    count += 1;
    if (count > MAX_IGNORE_RULES) { flag(`.localsutraignore is limited to ${MAX_IGNORE_RULES} rules; the rest are ignored.`); break; }
    const re = globToRegex(m[2]);
    if (!re) { flag('Invalid glob in .localsutraignore.'); continue; }
    rules.push({ruleId: m[1], re, reason: cleanText(m[3], 100), glob: cleanText(m[2], 80)});
  }
  return {rules, bad};
}

// ---------- main ----------
export async function scanRepo({root = '.', changedSince, files, readFile, maxFiles = 5000, maxFileBytes = 1_000_000, exec = execFileSync} = {}) {
  if (typeof root !== 'string' || root.length === 0 || root.includes('\0')) throw new Error('root must be a path string');
  if (readFile !== undefined && typeof readFile !== 'function') throw new Error('readFile must be a function');
  maxFiles = number(maxFiles, 'maxFiles', 1, 100000);
  maxFileBytes = number(maxFileBytes, 'maxFileBytes', 1, 50_000_000);
  const absRoot = path.resolve(root);
  const warnings = [];
  const counters = {binary: 0, tooLarge: 0, symlink: 0, unreadable: 0, limit: 0, unsafePath: 0, gitignoredEnv: 0};
  let mode = 'full';
  let list;
  if (files !== undefined) {
    if (!Array.isArray(files)) throw new Error('files must be an array of relative paths');
    if (changedSince !== undefined) warnings.push('changedSince ignored because an explicit files list was supplied.');
    const seen = new Set();
    for (const f of files) {
      const n = normRel(f);
      if (n === null) counters.unsafePath += 1; else seen.add(n);
    }
    list = [...seen].sort();
    mode = 'files';
  } else if (changedSince !== undefined) {
    const r = changedFiles(absRoot, changedSince, exec);
    if (r.warning) warnings.push(r.warning);
    else {
      const seen = new Set();
      for (const f of r.files) { const n = normRel(f); if (n === null) counters.unsafePath += 1; else seen.add(n); }
      list = [...seen].sort();
      mode = 'changed';
    }
  }
  if (list === undefined) {
    if (readFile) throw new Error('files is required when readFile is supplied (no directory walk over a virtual file system)');
    list = await walk(absRoot, maxFiles, counters);
  }
  if (list.length > maxFiles) { counters.limit += list.length - maxFiles; list = list.slice(0, maxFiles); }

  // .localsutraignore (bounded)
  let ignore = {rules: [], bad: []};
  {
    const r = await readText(absRoot, IGNORE_FILE, {readFile, maxFileBytes: MAX_IGNORE_BYTES});
    if (r.text !== undefined) ignore = parseIgnoreFile(r.text);
    else if (r.skip === 'tooLarge') warnings.push(`${IGNORE_FILE} is larger than ${MAX_IGNORE_BYTES} bytes and was ignored.`);
  }
  let gitignore = '';
  {
    const r = await readText(absRoot, '.gitignore', {readFile, maxFileBytes: MAX_IGNORE_BYTES});
    if (r.text !== undefined) gitignore = r.text;
  }
  const envIgnored = gitignore.split(/\r?\n/).some(l => ['.env', '/.env', '.env*', '.env.*', '*.env'].includes(l.trim()));

  const all = [];
  const suppressions = [];
  let scanned = 0;
  for (const file of list) {
    const ext = path.posix.extname(file).toLowerCase();
    if (BINARY_EXT.has(ext)) { counters.binary += 1; continue; }
    const isEnv = ENV_FILE.test(file) && !ENV_TEMPLATE.test(file);
    if (isEnv && envIgnored && !file.includes('/')) { counters.gitignoredEnv += 1; continue; }
    const r = await readText(absRoot, file, {readFile, maxFileBytes});
    if (r.skip) { counters[r.skip] += 1; continue; }
    scanned += 1;
    const lines = r.text.split(/\r?\n/);
    const found = [];
    if (isEnv) found.push(finding('LS-KEY-001', 'error', file, 1, 1, 'A .env file is committed. It usually holds credentials.', {fingerprint: fp(`env|${file}`), excerpt: ''}));
    found.push(...scanSecrets(file, lines, CODE_EXT.has(ext)), ...scanExposure(file, lines, ext));
    if (MODELFILE.test(file)) found.push(...scanModelfile(file, lines));
    if (ext === '.py' || ext === '.ipynb') found.push(...scanPython(file, r.text));
    if (AGENT_CONFIG.test(file)) found.push(...scanAgentConfig(file, r.text));
    const {sup, bad} = parseDirectives(file, lines);
    for (const f of found) {
      const hit = sup.find(s => s.ruleId === f.ruleId && (s.line === f.line || s.line === f.line - 1));
      const ig = hit ? null : ignore.rules.find(x => x.ruleId === f.ruleId && x.re.test(file));
      if (hit || ig) { suppressions.push({ruleId: f.ruleId, file, line: f.line, reason: (hit ?? ig).reason, source: hit ? 'inline' : IGNORE_FILE}); continue; }
      all.push(f);
    }
    all.push(...bad);
  }
  all.push(...ignore.bad);

  const sevRank = {error: 0, warning: 1, note: 2};
  const seen = new Set();
  const findings = all.filter(f => { const k = `${f.ruleId}|${f.file}|${f.line}|${f.column}|${f.fingerprint}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : sevRank[a.severity] - sevRank[b.severity])));
  suppressions.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.ruleId < b.ruleId ? -1 : 1)));

  const bySeverity = {error: 0, warning: 0, note: 0};
  const byRule = Object.fromEntries(SCAN_RULES.map(r => [r.id, 0]));
  for (const f of findings) { bySeverity[f.severity] += 1; byRule[f.ruleId] += 1; }
  const limitations = [...LIMITATIONS];
  if (counters.limit) limitations.push(`${counters.limit} file(s) were not scanned because maxFiles (${maxFiles}) was reached.`);
  if (counters.unsafePath) limitations.push(`${counters.unsafePath} unsafe or invalid path(s) were ignored.`);
  for (const w of warnings) limitations.push(w);

  return seal({
    schema: SCAN_SCHEMA,
    tool: {name: 'LocalSutra AI', version: VERSION},
    root: '.',
    mode,
    options: {changedSince: mode === 'changed' ? changedSince : null, maxFiles, maxFileBytes},
    warnings,
    findings,
    summary: {
      filesConsidered: list.length,
      filesScanned: scanned,
      skipped: {...counters},
      findings: findings.length,
      bySeverity,
      byRule,
      suppressed: suppressions.length
    },
    suppressions: suppressions.slice(0, MAX_SUPPRESSIONS_LISTED),
    limitations
  });
}

export function meetsFailOn(report, failOn = 'error') {
  if (failOn === 'none') return false;
  if (failOn === 'warning') return report.summary.bySeverity.error + report.summary.bySeverity.warning > 0;
  return report.summary.bySeverity.error > 0;
}

// ---------- converters ----------
const levelOf = s => (SEVERITIES.includes(s) ? s : 'warning');

export function toSarif(report, {automationId = 'localsutra-scan/'} = {}) {
  const rules = SCAN_RULES.map(r => ({
    id: r.id,
    name: r.name,
    shortDescription: {text: r.title},
    fullDescription: {text: r.help},
    help: {text: `${r.help}\n\nFix: ${r.fix}`, markdown: `${r.help}\n\n**Fix:** ${r.fix}`},
    helpUri: 'https://shahvatsalofficial.github.io/localsutra-ai/',
    defaultConfiguration: {level: r.level},
    properties: {tags: ['security', 'local-ai'], precision: 'medium'}
  }));
  const index = Object.fromEntries(SCAN_RULES.map((r, i) => [r.id, i]));
  const results = report.findings.map(f => ({
    ruleId: f.ruleId,
    ruleIndex: index[f.ruleId],
    level: levelOf(f.severity),
    message: {text: cleanText(`${f.message} Fix: ${f.fix}`, 600)},
    locations: [{physicalLocation: {artifactLocation: {uri: f.file.split('/').map(encodeURIComponent).join('/'), uriBaseId: '%SRCROOT%'}, region: {startLine: f.line, startColumn: f.column}}}],
    partialFingerprints: {'localsutraFingerprint/v1': f.fingerprint}
  }));
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {driver: {name: 'LocalSutra AI', version: VERSION, informationUri: 'https://github.com/shahvatsalofficial/localsutra-ai', rules}},
      automationDetails: {id: automationId},
      columnKind: 'utf16CodeUnits',
      results
    }]
  };
}

const xml = v => esc(String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''));

export function toJunit(report) {
  const total = report.findings.length;
  const parts = ['<?xml version="1.0" encoding="UTF-8"?>', `<testsuites name="localsutra-scan" tests="${Math.max(total, 0) + SCAN_RULES.filter(r => !report.summary.byRule[r.id]).length}" failures="${total}" errors="0">`];
  for (const r of SCAN_RULES) {
    const items = report.findings.filter(f => f.ruleId === r.id);
    const tests = Math.max(1, items.length);
    parts.push(`  <testsuite name="${xml(r.id)}" tests="${tests}" failures="${items.length}" errors="0" skipped="0">`);
    if (items.length === 0) parts.push(`    <testcase classname="${xml(r.id)}" name="${xml(r.title)}: no findings"/>`);
    for (const f of items) {
      parts.push(`    <testcase classname="${xml(r.id)}" name="${xml(`${f.file}:${f.line}`)}" file="${xml(f.file)}" line="${f.line}">`);
      parts.push(`      <failure message="${xml(cleanText(f.message, 300))}" type="${xml(f.severity)}">${xml(`${f.file}:${f.line}:${f.column} [${f.severity}] ${cleanText(f.message, 300)}\nFix: ${cleanText(f.fix, 300)}\nFingerprint: ${f.fingerprint}`)}</failure>`);
      parts.push('    </testcase>');
    }
    parts.push('  </testsuite>');
  }
  parts.push('</testsuites>', '');
  return parts.join('\n');
}

export function toMarkdownSummary(report, {maxRows = 50} = {}) {
  const s = report.summary;
  const out = [PR_COMMENT_MARKER, '## LocalSutra scan', ''];
  out.push(s.findings === 0 ? `**No findings** in ${s.filesScanned} file(s).` : `**${s.findings} finding(s)**: ${s.bySeverity.error} error, ${s.bySeverity.warning} warning, ${s.bySeverity.note} note, across ${s.filesScanned} file(s).`);
  if (s.suppressed) out.push('', `${s.suppressed} finding(s) suppressed with a stated reason.`);
  if (report.warnings.length) out.push('', ...report.warnings.map(w => `> ${markdownSafe(w)}`));
  if (report.findings.length) {
    out.push('', '| Severity | Rule | Location | Message |', '| --- | --- | --- | --- |');
    for (const f of report.findings.slice(0, maxRows)) out.push(`| ${f.severity} | ${f.ruleId} | \`${markdownSafe(f.file).replaceAll('`', "'")}:${f.line}\` | ${markdownSafe(f.message)} |`);
    if (report.findings.length > maxRows) out.push('', `…and ${report.findings.length - maxRows} more. See the SARIF or JSON report.`);
  }
  out.push('', `<sub>Static, offline scan. Secrets are never printed; only a 12-hex fingerprint is kept. Report seal ${report.evidence?.sha256?.slice(0, 12) ?? 'unsealed'}. Absence of findings is not proof of safety.</sub>`, '');
  return out.join('\n');
}
