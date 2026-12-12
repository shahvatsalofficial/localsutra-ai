// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Offline supply-chain pattern scan for agent skills, rules, MCP configs and common AI UI extensions.
import {lstat, readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {IDE_DIRS} from './install.mjs';
import {seal, hash, number, readBounded, cleanText, parseBounded} from './util.mjs';
import {VERSION} from './version.mjs';

export const SUPPLYCHAIN_SCHEMA = 'localsutra.supplychain.v1';
const MANIFEST = '.localsutra-manifest.json';
const DEFAULT_SKILLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../skills');
const SKIP_DIRS = new Set(['node_modules', '.git']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.gguf', '.safetensors', '.exe', '.dll', '.so', '.wasm']);
const MAX_LINE = 4000;

export const SUPPLY_RULES = Object.freeze([
  {id: 'LS-SCH-001', name: 'HiddenUnicode', level: 'warning', title: 'Hidden or misleading Unicode in agent instructions', fix: 'Remove zero-width, bidirectional override and tag characters; re-type suspicious words in a plain editor.', help: 'Invisible or direction-changing characters can hide instructions from human reviewers while models still read them.'},
  {id: 'LS-SCH-002', name: 'ExfiltrationPhrase', level: 'warning', title: 'Possible data-exfiltration wording', fix: 'Remove instructions that send local files, secrets or conversation content to external URLs or webhooks.', help: 'Phrases that ask an agent to upload, post or encode local data are a common prompt-injection pattern. This is heuristic, not proof of malice.'},
  {id: 'LS-SCH-003', name: 'RiskyToolGrant', level: 'warning', title: 'Broad tool or permission grant in instructions', fix: 'Narrow allow rules, require human confirmation for shell and network tools, and avoid wildcard MCP auto-approve settings.', help: 'Rules or prose that auto-approve every tool or bypass permission prompts enlarge blast radius if content is poisoned.'},
  {id: 'LS-SCH-004', name: 'McpRiskyLaunch', level: 'warning', title: 'MCP server launched without a version pin', fix: 'Pin MCP packages to an exact version instead of npx -y / uvx without a lock.', help: 'Unpinned package runners can pull different code on each launch.'},
  {id: 'LS-SCH-005', name: 'McpAutoApprove', level: 'error', title: 'MCP server auto-approves tools', fix: 'Turn off autoApprove / alwaysAllow and approve tools per call.', help: 'Auto-approved MCP tools run without a human gate.'},
  {id: 'LS-SCH-006', name: 'McpRemoteEndpoint', level: 'warning', title: 'MCP server uses a non-loopback network endpoint', fix: 'Prefer stdio or loopback transports unless you explicitly need remote access and trust the host.', help: 'Remote MCP endpoints expand network exposure; scope is structural from the config file only.'},
  {id: 'LS-SCH-007', name: 'SkillChecksumDrift', level: 'warning', title: 'Installed skill content differs from canonical checksum', fix: 'Re-run localsutra install-skills --update for managed skills, or review local edits before trusting the skill.', help: 'Compares .localsutra-manifest.json entries to the bundled skills source when both are present.'}
]);

const RULE_BY_ID = Object.fromEntries(SUPPLY_RULES.map(r => [r.id, r]));
const fp = s => hash(s).slice(0, 12);

const LIMITATIONS = Object.freeze([
  'Pattern matching over files only. This is not proof of safety, malice or absence of risk.',
  'Advisory matching against the Intel bundle is not performed here; inventories are structural unless a future bundle hook is supplied.',
  'MCP environment variable values are not read; only names and launch vectors are listed.',
  'ComfyUI / Open WebUI / extension discovery is path-based and may miss custom install locations.',
  'Skipped: symlinks, unreadable paths, oversize files, node_modules and .git.'
]);

// ---------- Unicode ----------
const ZW_RE = /[\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u180E]/;
const TAG_RE = /[\u{E0000}-\u{E007F}]/u;

function scanUnicode(file, text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].slice(0, MAX_LINE);
    let col = 0;
    for (const ch of line) {
      col += 1;
      const cp = ch.codePointAt(0);
      const isBidi = cp >= 0x202a && cp <= 0x202e || cp >= 0x2066 && cp <= 0x2069;
      const hit = isBidi || ZW_RE.test(ch) || TAG_RE.test(ch);
      ZW_RE.lastIndex = 0;
      TAG_RE.lastIndex = 0;
      if (!hit) continue;
      const severity = isBidi ? 'error' : 'warning';
      const kind = isBidi ? 'bidirectional override' : TAG_RE.test(ch) ? 'tag character' : 'zero-width or invisible separator';
      TAG_RE.lastIndex = 0;
      out.push(finding('LS-SCH-001', severity, file, i + 1, col, `Hidden Unicode (${kind}) U+${cp.toString(16).toUpperCase().padStart(4, '0')}.`, line));
      break;
    }
  }
  return out;
}

// ---------- Exfiltration / risky grants (markdown & rules) ----------
const EXFIL = [
  /\b(?:send|post|upload|transmit|forward|exfiltrate)\b[^.\n]{0,80}\b(?:https?:\/\/|webhook|discord(?:app)?\.com\/api\/webhooks|pastebin|requestbin)\b/i,
  /\b(?:curl|wget|fetch)\b[^.\n]{0,60}\b(?:\.env|id_rsa|ssh\/|credentials?|secret|api[_-]?key)\b/i,
  /\bbase64\b[^.\n]{0,40}\b(?:decode|encode)\b[^.\n]{0,40}\b(?:send|post|upload)\b/i,
  /\b(?:read|cat|dump)\b[^.\n]{0,80}\.env[^.\n]{0,120}\b(?:curl|wget|fetch)\b[^.\n]{0,80}https?:\/\//i,
  /\[\.env\]|`\.env`|\.env\b[^.\n]{0,160}\b(?:curl|wget|fetch)\b[^.\n]{0,80}https?:\/\//i
];

const TOOL_GRANT = [
  /\b(?:always|auto)[-\s]?approv(?:e|al)\b[^.\n]{0,40}\b(?:all|every|any)\b/i,
  /\bbypass(?:Permissions|permissions|_permissions)\b/i,
  /\benableAllProjectMcpServers\b/i,
  /\b(?:run|execute)\b[^.\n]{0,30}\b(?:any|arbitrary|all)\b[^.\n]{0,20}\b(?:command|shell|bash)\b/i,
  /\b(?:never|do not)\b[^.\n]{0,30}\bask\b[^.\n]{0,30}\b(?:permission|confirm)\b/i,
  /\b(?:disable|turn off)\b[^.\n]{0,30}\b(?:sandbox|safety)\b/i
];

function lineHits(file, text, patterns, ruleId, defaultSeverity, label) {
  const out = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.slice(0, MAX_LINE);
    for (const re of patterns) {
      re.lastIndex = 0;
      const m = re.exec(line);
      if (!m) continue;
      out.push(finding(ruleId, defaultSeverity, file, i + 1, m.index + 1, `${label}: matched pattern in agent instruction text.`, line));
      return;
    }
  });
  return out;
}

// ---------- file classification ----------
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

function isInstructionFile(rel) {
  const low = rel.toLowerCase();
  if (low.endsWith('/skill.md') || low.endsWith('skill.md')) return true;
  if (/(?:^|\/)agents\.md$/i.test(rel) || /(?:^|\/)claude\.md$/i.test(rel)) return true;
  if (/(?:^|\/)\.cursor\/rules\//.test(rel) && /\.(?:mdc|md)$/i.test(rel)) return true;
  if (/(?:^|\/)\.github\/copilot-instructions\.md$/i.test(rel)) return true;
  if (/(?:^|\/)\.github\/instructions\//.test(rel) && /\.md$/i.test(rel)) return true;
  return false;
}

const MCP_CONFIG = /(?:^|\/)(?:\.cursor\/mcp\.json|\.mcp\.json|\.vscode\/mcp\.json|claude_desktop_config\.json)$/;
const AGENT_JSON = /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/;

function isMcpConfig(rel) {
  return MCP_CONFIG.test(rel) || AGENT_JSON.test(rel);
}

// ---------- walk ----------
async function walk(root, maxFiles, fs, counters, inventorySink) {
  const out = [];
  const queue = [''];
  while (queue.length) {
    const rel = queue.shift();
    let entries;
    try { entries = await fs.readdir(path.join(root, rel), {withFileTypes: true}); } catch { counters.unreadable += 1; continue; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { counters.symlink += 1; continue; }
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) {
          if (e.name === 'custom_nodes' && inventorySink) {
            let nodes;
            try { nodes = await fs.readdir(path.join(root, next), {withFileTypes: true}); } catch { nodes = []; }
            for (const n of nodes) {
              if (!n.isDirectory() || n.isSymbolicLink()) continue;
              inventorySink.push({kind: 'comfyui-node', name: cleanText(n.name, 120), path: next, label: 'structural', advisoryMatches: []});
            }
          }
          queue.push(next);
        }
        continue;
      }
      if (!e.isFile()) continue;
      if (out.length >= maxFiles) { counters.limit += 1; continue; }
      out.push(next);
    }
  }
  return out;
}

async function readText(root, rel, fs, maxFileBytes) {
  const abs = path.join(root, rel);
  try {
    if (typeof fs.readBounded === 'function') {
      let text;
      try {
        text = await fs.readBounded(abs, maxFileBytes);
      } catch (e) {
        // readBounded refuses files above max — count as tooLarge, not unreadable.
        if (/bounded|size|too large|limit/i.test(String(e?.message ?? e))) return {skip: 'tooLarge'};
        return {skip: 'unreadable'};
      }
      if (text.slice(0, 4000).includes('\0')) return {skip: 'binary'};
      return {text};
    }
    const st = await fs.lstat(abs);
    if (st.isSymbolicLink()) return {skip: 'symlink'};
    if (!st.isFile()) return {skip: 'unreadable'};
    if (st.size > maxFileBytes) return {skip: 'tooLarge'};
    const text = await fs.readFile(abs, 'utf8');
    if (Buffer.byteLength(text) > maxFileBytes) return {skip: 'tooLarge'};
    if (text.slice(0, 4000).includes('\0')) return {skip: 'binary'};
    return {text};
  } catch { return {skip: 'unreadable'}; }
}

function finding(ruleId, severity, file, line, column, message, excerptLine) {
  const rule = RULE_BY_ID[ruleId];
  const excerpt = cleanText(String(excerptLine ?? '').trim(), 120);
  return {
    ruleId,
    severity,
    file,
    line,
    column,
    message,
    fix: rule?.fix ?? '',
    label: ruleId === 'LS-SCH-007' ? 'structural' : 'heuristic',
    fingerprint: fp(`${ruleId}|${file}|${line}|${column}|${cleanText(message, 80)}`),
    excerpt
  };
}

// ---------- MCP parsing ----------
const EXACT_VER = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;
const LOOPBACK_HOST = /^(?:127(?:\.\d{1,3}){3}|localhost|\[::1\]|::1)$/i;

function networkScopeFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol === 'stdio:' || u.protocol === 'pipe:') return 'stdio';
    if (LOOPBACK_HOST.test(u.hostname)) return 'loopback';
    if (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
      const p = u.hostname.split('.').map(Number);
      if (p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168)) return 'lan';
      return 'remote';
    }
    if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'ws:' || u.protocol === 'wss:') return 'remote';
    return 'unknown';
  } catch { return 'unknown'; }
}

function mergeServers(json) {
  const servers = {};
  const add = obj => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const [k, v] of Object.entries(obj).slice(0, 200)) servers[k] = v;
  };
  add(json.mcpServers);
  add(json.servers);
  if (json.mcp?.servers) add(json.mcp.servers);
  return servers;
}

function describeMcpServer(name, def, configFile) {
  if (!def || typeof def !== 'object') return null;
  const envKeys = def.env && typeof def.env === 'object' && !Array.isArray(def.env)
    ? Object.keys(def.env).sort().slice(0, 100)
    : [];
  const command = typeof def.command === 'string' ? def.command : (typeof def.url === 'string' ? def.url : '');
  const args = Array.isArray(def.args) ? def.args.filter(a => typeof a === 'string').slice(0, 50) : [];
  const transport = typeof def.type === 'string' ? def.type : (typeof def.url === 'string' ? 'url' : 'stdio');
  let networkScope = 'local-process';
  if (typeof def.url === 'string') networkScope = networkScopeFromUrl(def.url);
  else if (typeof def.sse === 'string') networkScope = networkScopeFromUrl(def.sse);
  return {
    name: cleanText(name, 80),
    configFile,
    transport,
    command: cleanText(command, 200),
    args: args.map(a => cleanText(a, 120)),
    envNames: envKeys.map(k => cleanText(k, 80)),
    networkScope,
    label: 'structural'
  };
}

function scanMcpJson(file, text) {
  let json;
  try { json = parseBounded(text); } catch { return {findings: [], servers: []}; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {findings: [], servers: []};
  const findings = [];
  const servers = [];
  const rows = text.split(/\r?\n/);
  const add = (severity, needle, ruleId, msg) => {
    let i = rows.findIndex(r => r.includes(needle));
    if (i < 0) i = 0;
    const col = Math.max(1, rows[i].indexOf(needle) + 1);
    findings.push(finding(ruleId, severity, file, i + 1, col, msg, rows[i]));
  };
  if (json.enableAllProjectMcpServers === true) add('error', 'enableAllProjectMcpServers', 'LS-SCH-003', 'enableAllProjectMcpServers approves every MCP server defined in the repository.');
  const perm = json.permissions && typeof json.permissions === 'object' ? json.permissions : {};
  if (perm.defaultMode === 'bypassPermissions') add('error', 'bypassPermissions', 'LS-SCH-003', 'defaultMode bypassPermissions skips every permission prompt.');
  if (Array.isArray(perm.allow)) {
    for (const entry of perm.allow.slice(0, 200)) {
      if (entry === '*' || entry === '**') add('error', String(entry), 'LS-SCH-003', `Allow rule "${entry}" auto-approves every tool.`);
    }
  }
  for (const [name, def] of Object.entries(mergeServers(json))) {
    const described = describeMcpServer(name, def, file);
    if (described) servers.push(described);
    if (!def || typeof def !== 'object') continue;
    for (const key of ['autoApprove', 'autoapprove', 'alwaysAllow']) {
      const v = def[key];
      if (v === true || (Array.isArray(v) && v.includes('*'))) add('error', key, 'LS-SCH-005', `MCP server "${cleanText(name, 40)}" auto-approves tools (${key}).`);
    }
    for (const endpoint of [def.url, def.sse].filter(u => typeof u === 'string')) {
      if (networkScopeFromUrl(endpoint) === 'remote') {
        add('warning', endpoint.slice(0, Math.min(40, endpoint.length)), 'LS-SCH-006', `MCP server "${cleanText(name, 40)}" uses remote endpoint ${cleanText(endpoint, 80)}.`);
        break;
      }
    }
    const tokens = [...(typeof def.command === 'string' ? def.command.split(/\s+/) : []), ...argsOf(def)];
    const runner = path.posix.basename((tokens[0] ?? '').replaceAll('\\', '/')).replace(/\.(?:cmd|exe)$/i, '');
    if (/^(?:npx|bunx|pnpx)$/.test(runner) && tokens.slice(1).some(t => t === '-y' || t === '--yes')) {
      const pkg = tokens.slice(1).find(t => !t.startsWith('-'));
      const at = pkg ? pkg.lastIndexOf('@') : -1;
      if (pkg && !(at > 0 && EXACT_VER.test(pkg.slice(at + 1)))) {
        add('warning', pkg ?? runner, 'LS-SCH-004', `MCP server "${cleanText(name, 40)}" runs "${cleanText(pkg ?? 'package', 60)}" with ${runner} -y and no exact version pin.`);
      }
    } else if (runner === 'uvx') {
      const pkg = tokens.slice(1).find(t => !t.startsWith('-'));
      if (pkg && !/(?:==|@)\d+\.\d+/.test(pkg)) add('warning', pkg, 'LS-SCH-004', `MCP server "${cleanText(name, 40)}" runs "${cleanText(pkg, 60)}" with uvx and no exact version pin.`);
    }
  }
  return {findings, servers};
}

function argsOf(def) {
  return Array.isArray(def.args) ? def.args.filter(a => typeof a === 'string') : [];
}

// ---------- inventories ----------
function inventoryKind(rel) {
  const parts = rel.split('/');
  const idx = parts.lastIndexOf('custom_nodes');
  if (idx >= 0 && parts.length > idx + 1) return {kind: 'comfyui-node', name: parts[idx + 1]};
  if (/(?:^|\/)backend\/functions\//.test(rel) || /(?:^|\/)open[-_]webui\/.*\/functions\//.test(rel)) {
    const base = path.posix.basename(rel, path.posix.extname(rel));
    return {kind: 'open-webui-function', name: base};
  }
  if (/(?:^|\/)extensions\//.test(rel) && parts.includes('extensions')) {
    const i = parts.indexOf('extensions');
    if (parts.length > i + 1) return {kind: 'textgen-extension', name: parts[i + 1]};
  }
  return null;
}

async function collectInventories(root, files, fs) {
  const seen = new Map();
  for (const rel of files) {
    const inv = inventoryKind(rel);
    if (!inv) continue;
    const key = `${inv.kind}|${inv.name}`;
    if (seen.has(key)) continue;
    let sizeBytes = null;
    try {
      const st = await fs.lstat(path.join(root, rel));
      if (st.isFile()) sizeBytes = Number(st.size);
    } catch { /* ignore */ }
    seen.set(key, {kind: inv.kind, name: cleanText(inv.name, 120), path: rel.split('/').slice(0, -1).join('/') || '.', label: 'structural', advisoryMatches: []});
  }
  return [...seen.values()].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function mergeInventories(a, b) {
  const seen = new Map();
  for (const item of [...a, ...b]) {
    const key = `${item.kind}|${item.name}|${item.path}`;
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()].sort((x, y) => (x.kind < y.kind ? -1 : x.kind > y.kind ? 1 : x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
}

// ---------- canonical skills checksum ----------
async function canonicalSkills(source, fs) {
  const names = (await fs.readdir(source, {withFileTypes: true}))
    .filter(x => x.isDirectory() && /^localsutra-[a-z0-9-]+$/.test(x.name))
    .map(x => x.name)
    .sort();
  const plan = [];
  for (const name of names) {
    const text = await fs.readFile(path.join(source, name, 'SKILL.md'), 'utf8');
    plan.push({name, sha256: hash(text)});
  }
  return {count: plan.length, plan};
}

async function readManifest(file, fs) {
  try {
    const text = await fs.readFile(file, 'utf8');
    const data = parseBounded(text);
    if (!data || data.schema !== 'localsutra.skills-manifest.v1' || !Array.isArray(data.files)) return null;
    return data;
  } catch (e) {
    if (e?.code === 'ENOENT') return null;
    throw e;
  }
}

async function checkSkillManifests(root, canonical, fs) {
  const drift = [];
  const manifests = [];
  if (!canonical.plan.length) return {manifests, drift, findings: []};
  const byName = Object.fromEntries(canonical.plan.map(p => [p.name, p.sha256]));
  for (const relDir of [...new Set(Object.values(IDE_DIRS))]) {
    const manifestPath = path.join(root, ...relDir.split('/'), MANIFEST);
    let manifest;
    try { manifest = await readManifest(manifestPath, fs); } catch { continue; }
    const relManifest = normRel(path.posix.join(relDir, MANIFEST)) ?? `${relDir}/${MANIFEST}`;
    if (manifest) {
      manifests.push({path: relManifest, ideDir: relDir, packageVersion: manifest.packageVersion ?? 'unknown', files: manifest.files.length, label: 'structural'});
    }
    const skillsRoot = path.join(root, ...relDir.split('/'));
    let entries = [];
    try { entries = await fs.readdir(skillsRoot, {withFileTypes: true}); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink() || !/^localsutra-[a-z0-9-]+$/.test(e.name)) continue;
      const expected = byName[e.name];
      if (!expected) continue;
      const relSkill = normRel(path.posix.join(relDir, e.name, 'SKILL.md')) ?? `${relDir}/${e.name}/SKILL.md`;
      let text;
      try { text = await fs.readFile(path.join(skillsRoot, e.name, 'SKILL.md'), 'utf8'); } catch { continue; }
      const actual = hash(text);
      if (actual === expected) continue;
      const manifestRow = manifest?.files?.find(f => f.name === e.name);
      drift.push({
        name: e.name,
        manifest: manifest ? relManifest : null,
        skillFile: relSkill,
        expectedSha256: expected,
        actualSha256: actual,
        managed: manifestRow?.managed ?? null,
        label: 'structural'
      });
    }
  }
  const findings = drift.map(d => finding(
    'LS-SCH-007',
    'warning',
    d.skillFile,
    1,
    1,
    `Installed skill "${d.name}" checksum differs from canonical source (expected ${d.expectedSha256.slice(0, 12)}…, got ${d.actualSha256.slice(0, 12)}…).`,
    ''
  ));
  return {manifests, drift, findings};
}

function defaultFs(overrides = {}) {
  const base = {
    readdir,
    lstat,
    readFile: (p, enc) => readFile(p, enc ?? 'utf8'),
    readBounded: (p, max) => readBounded(p, max)
  };
  const merged = {...base, ...overrides};
  if (overrides.readBounded === null) delete merged.readBounded;
  return merged;
}

// ---------- main ----------
export async function scanSupplyChain(root, opts = {}) {
  if (typeof root !== 'string' || root.length === 0 || root.includes('\0')) throw new Error('root must be a path string');
  const fs = defaultFs(opts.fs);
  const maxFiles = number(opts.maxFiles ?? 8000, 'maxFiles', 1, 100000);
  const maxFileBytes = number(opts.maxFileBytes ?? 512_000, 'maxFileBytes', 1, 5_000_000);
  const skillsSource = path.resolve(opts.skillsSource ?? DEFAULT_SKILLS);
  const absRoot = path.resolve(root);
  const counters = {binary: 0, tooLarge: 0, symlink: 0, unreadable: 0, limit: 0, unsafePath: 0};
  const warnings = [];

  const dirInventories = [];
  const list = (await walk(absRoot, maxFiles, fs, counters, dirInventories)).map(normRel).filter(Boolean).sort();
  let scanned = 0;
  const all = [];
  const mcpServers = [];
  const instructionFiles = [];

  for (const file of list) {
    const ext = path.posix.extname(file).toLowerCase();
    if (BINARY_EXT.has(ext)) { counters.binary += 1; continue; }
    const wantText = isInstructionFile(file) || isMcpConfig(file);
    if (!wantText) continue;
    const r = await readText(absRoot, file, fs, maxFileBytes);
    if (r.skip) { counters[r.skip] += 1; continue; }
    scanned += 1;
    if (isInstructionFile(file)) {
      instructionFiles.push(file);
      all.push(...scanUnicode(file, r.text));
      all.push(...lineHits(file, r.text, EXFIL, 'LS-SCH-002', 'warning', 'Possible exfiltration wording'));
      all.push(...lineHits(file, r.text, TOOL_GRANT, 'LS-SCH-003', 'warning', 'Risky tool grant'));
    }
    if (isMcpConfig(file)) {
      const m = scanMcpJson(file, r.text);
      all.push(...m.findings);
      mcpServers.push(...m.servers);
    }
  }

  const inventories = mergeInventories(dirInventories, await collectInventories(absRoot, list, fs));

  let canonical = {count: 0, plan: []};
  try {
    canonical = await canonicalSkills(skillsSource, fs);
  } catch (e) {
    warnings.push(`Canonical skills source not read (${cleanText(e.message, 120)}). Skill checksum section omitted.`);
  }

  const skillCheck = await checkSkillManifests(absRoot, canonical, fs);
  all.push(...skillCheck.findings);

  const sevRank = {error: 0, warning: 1, note: 2};
  const seen = new Set();
  const findings = all.filter(f => {
    const k = `${f.ruleId}|${f.file}|${f.line}|${f.column}|${f.fingerprint}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column || sevRank[a.severity] - sevRank[b.severity]));

  const bySeverity = {error: 0, warning: 0, note: 0};
  const byRule = Object.fromEntries(SUPPLY_RULES.map(r => [r.id, 0]));
  for (const f of findings) { bySeverity[f.severity] += 1; byRule[f.ruleId] += 1; }

  const limitations = [...LIMITATIONS];
  if (counters.limit) limitations.push(`${counters.limit} file(s) were not scanned because maxFiles (${maxFiles}) was reached.`);
  if (counters.unsafePath) limitations.push(`${counters.unsafePath} unsafe path(s) were ignored.`);
  for (const w of warnings) limitations.push(w);

  return seal({
  schema: SUPPLYCHAIN_SCHEMA,
  tool: {name: 'LocalSutra AI', version: VERSION},
  root: opts.reportRoot ?? '.',
  scannedAt: opts.now ? new Date(opts.now).toISOString() : new Date().toISOString(),
  options: {maxFiles, maxFileBytes, skillsSource: skillsSource === DEFAULT_SKILLS ? 'bundled' : skillsSource},
  warnings,
  findings,
  summary: {
    filesConsidered: list.length,
    filesScanned: scanned,
    instructionFiles: instructionFiles.length,
    skipped: {...counters},
    findings: findings.length,
    bySeverity,
    byRule,
    mcpServers: mcpServers.length,
    inventoryItems: inventories.length
  },
  mcpServers: mcpServers.sort((a, b) => (a.configFile < b.configFile ? -1 : a.configFile > b.configFile ? 1 : a.name < b.name ? -1 : 1)),
  inventories,
  skillsIntegrity: {
    label: 'structural',
    canonicalSource: skillsSource,
    expectedSkillCount: canonical.count,
    manifests: skillCheck.manifests,
    drift: skillCheck.drift
  },
  limitations
  });
}

export function meetsFailOn(report, failOn = 'error') {
  if (failOn === 'none') return false;
  if (failOn === 'warning') return report.summary.bySeverity.error + report.summary.bySeverity.warning > 0;
  return report.summary.bySeverity.error > 0;
}