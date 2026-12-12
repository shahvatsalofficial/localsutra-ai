// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {lstat, readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {seal, hash, number, readBounded, cleanText, parseBounded} from './util.mjs';
import {VERSION} from './version.mjs';

export const SECRETS_SCHEMA = 'localsutra.secrets.v1';
export const PUBLISH_SCHEMA = 'localsutra.publishcheck.v1';

// Linear patterns only. Each replacement is a label, never a prefix or suffix of the secret.
// Provider-specific rows precede generic sk- / assignment rules.
const RULES = [
  ['pem', /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g],
  ['aws-access', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ['groq', /\bgsk_[A-Za-z0-9]{20,}\b/g],
  ['replicate', /\br8_[A-Za-z0-9]{20,}\b/g],
  ['perplexity', /\bpplx-[A-Za-z0-9]{20,}\b/g],
  ['huggingface', /\bhf_[A-Za-z0-9]{20,}\b/g],
  ['databricks', /\bdapi[0-9a-f]{32}\b/g],
  ['google', /\bAIza[0-9A-Za-z\-_]{35}\b/g],
  ['google-oauth', /\bGOCSPX-[A-Za-z0-9_-]{20,}/g],
  ['slack', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}\b/g],
  ['slack-webhook', /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{16,}/g],
  ['discord-webhook', /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,}\/[A-Za-z0-9_-]{20,}/g],
  ['telegram', /\b\d{8,10}:AA[A-Za-z0-9_-]{20,}/g],
  ['stripe', /\bsk_live_[A-Za-z0-9_]{8,}\b/g],
  ['stripe-test', /\bsk_test_localsutra_fake_[A-Za-z0-9_]+\b/g],
  ['stripe-webhook', /\bwhsec_[A-Za-z0-9]{20,}\b/g],
  ['gitlab', /\bgl(?:pat|dt|rt|ptt)-[A-Za-z0-9_-]{16,}/g],
  ['sendgrid', /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g],
  // Real Twilio keys are SK + 32 hex. Fixtures use SKlocalsutra… so GitHub push protection does not block them.
  ['twilio', /\bSK(?:[0-9a-f]{32}|localsutra[a-z0-9]{16,})\b/gi],
  ['npm', /\bnpm_[A-Za-z0-9]{20,}\b/g],
  ['pypi', /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{20,}/g],
  ['dockerhub', /\bdckr_pat_[A-Za-z0-9_-]{20,}/g],
  ['supabase', /\bsbp_(?:[a-f0-9]{40}|localsutra[a-z0-9]{20,})\b/gi],
  ['vault', /\bhv[sb]\.[A-Za-z0-9_-]{20,}/g],
  ['mapbox', /\bsk\.eyJ[A-Za-z0-9._-]{20,}/g],
  ['age', /\bAGE-SECRET-KEY-1[A-Z0-9]{20,}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['database-url', /\b(?:postgres|postgresql|mysql|mariadb|mongodb(?:\+srv)?|rediss?):\/\/[^:\s"']+:[^@\s"']+@\S+/gi],
  ['azure', /\bAccountKey=[A-Za-z0-9+/=]{20,}/g],
  ['aws-secret', /\b(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY)\s*[:=]\s*\S+/gi],
  ['openai', /\bsk-[A-Za-z0-9_-]{12,}\b/g],
  ['github', /\bgh[pousr]_[A-Za-z0-9]{12,}\b/g],
  ['github-pat', /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g],
  ['digitalocean', /\bdo[opr]_v1_[a-f0-9]{32,}\b/g],
  ['bearer', /\bBearer\s+[A-Za-z0-9_.\-]{12,}/g],
  ['assignment', /([A-Za-z0-9_]*(?:TOKEN|PASSWORD|SECRET|API_KEY|PASSWD)[A-Za-z0-9_]*\s*[:=]\s*)(\S+)/gi]
];

export const SECRET_RULE_COUNT = RULES.length;

const fp = s => hash(String(s)).slice(0, 12);
const EXCERPT_MAX = 120;

export function redact(text) {
  let s = String(text);
  for (const [name, re] of RULES) {
    re.lastIndex = 0;
    if (name === 'assignment') s = s.replace(re, `$1[REDACTED:${name}]`);
    else if (name === 'aws-secret') s = s.replace(re, `[REDACTED:${name}]`);
    else s = s.replace(re, `[REDACTED:${name}]`);
  }
  return s;
}

const PLACEHOLDER = /^(?:[$<{%]|process\.env|os\.(?:environ|getenv)|env\(|getenv|secrets\.|vault:|your|my[-_]|x{4,}|\*{4,}|changeme|change-me|example|placeholder|dummy|none$|null$|true$|false$|undefined$|todo|sk-your|hf_xxxx)/i;
const NON_SECRET_KEY = /(?:_FILE|_PATH|_DIR|_URL|_NAME|_ID|TOKENIZER|MAX_TOKENS|NUM_TOKENS|_TOKENS)\W*$/i;
const TOKENISH = /^[A-Za-z0-9_\-+/=.!@#%^&*~]{8,}$/;
const DUMMY_VALUE = /example|placeholder|changeme|your[_-]?key|dummy|^fake$/i;
const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.java', '.kt', '.c', '.cc', '.cpp', '.h', '.cs', '.rb', '.php', '.swift', '.ipynb', '.json', '.yaml', '.yml', '.toml', '.ini', '.env']);

function plausibleSecretValue(value) {
  const v = value.replace(/^["'`]+|["'`,;]+$/g, '');
  if (v.length < 8) return false;
  if (/[$%{}<>\\[\]]/.test(v)) return false;
  if (DUMMY_VALUE.test(v) || PLACEHOLDER.test(v)) return false;
  if (/^[a-z]+(\.[a-z]+)+$/i.test(v)) return false;
  let classes = 0;
  if (/[a-z]/.test(v)) classes++;
  if (/[A-Z]/.test(v)) classes++;
  if (/[0-9]/.test(v)) classes++;
  if (/[^A-Za-z0-9._-]/.test(v)) classes++;
  return classes >= 2 || v.length >= 12;
}

/** @returns {{name:string,column:number,fingerprint:string}[]} never includes the raw secret */
export function secretsInLine(line, codeFile = false) {
  if (line.includes('[REDACTED:')) return [];
  const red = redact(line);
  if (red === line) return [];
  const parts = red.split(/\[REDACTED:([a-z0-9-]+)\]/);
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
      const inner = /\[REDACTED:([a-z0-9-]+)\]/.exec(redact(secret));
      const key = line.slice(0, pos);
      if (inner && inner[1] !== 'assignment') name = inner[1];
      else keep = TOKENISH.test(v) && (!codeFile || /^["'`]/.test(secret)) && !PLACEHOLDER.test(v) && !/^[./~]/.test(v) && !NON_SECRET_KEY.test(key.trimEnd().replace(/[:=]\s*["']?$/, '')) && !/^(.)\1+$/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v) && plausibleSecretValue(v);
    } else if (keep && (name === 'database-url' || name === 'aws-secret')) {
      keep = plausibleSecretValue(secret.split(/[:=@]/).pop() ?? secret);
    } else if (keep && name !== 'pem') {
      keep = plausibleSecretValue(secret) && !PLACEHOLDER.test(secret);
    }
    if (keep) found.push({name, column: pos + 1, fingerprint: fp(secret)});
    pos = end + lit.length;
  }
  return found;
}

export function maskEnvValue(value) {
  if (value === undefined || value === null || value === '') return '[empty]';
  const s = String(value);
  if (s.length <= 4) return '[set]';
  return `${s.slice(0, 2)}…[${s.length}]`;
}

const RESPONSE_GUIDES = Object.freeze({
  openai: {provider: 'OpenAI', revoke: 'https://platform.openai.com/api-keys — revoke the key', rotate: 'Create a replacement key, update your env, then revoke the old one', check: 'Review usage/billing for the key id if shown in the vendor dashboard', label: 'structural'},
  anthropic: {provider: 'Anthropic', revoke: 'https://console.anthropic.com/settings/keys', rotate: 'Issue a new key and update ANTHROPIC_API_KEY', check: 'Review Claude console usage', label: 'structural'},
  huggingface: {provider: 'Hugging Face', revoke: 'https://huggingface.co/settings/tokens', rotate: 'Create a new token with minimum scope', check: 'Inspect repository access and gated model downloads', label: 'structural'},
  github: {provider: 'GitHub', revoke: 'https://github.com/settings/tokens', rotate: 'Issue a fine-grained PAT with least privilege', check: 'Security log → secret scanning alerts', label: 'structural'},
  stripe: {provider: 'Stripe', revoke: 'https://dashboard.stripe.com/apikeys', rotate: 'Roll keys in the dashboard; update webhooks', check: 'Events log for unexpected charges', label: 'structural'},
  aws_access: {provider: 'AWS', revoke: 'IAM → deactivate access key', rotate: 'Create second key, swap apps, deactivate old', check: 'CloudTrail for key use', label: 'structural'},
  default: {provider: 'Vendor', revoke: 'Revoke in the provider console', rotate: 'Rotate credentials and update deployment env', check: 'Review access logs if available', label: 'structural'}
});

export function responseGuide(kind) {
  return RESPONSE_GUIDES[kind] ?? RESPONSE_GUIDES.default;
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.gguf', '.safetensors', '.onnx', '.exe', '.dll', '.wasm', '.pt', '.pth', '.pkl', '.bin', '.ckpt']);
const ENV_FILE = /(?:^|\/)\.env(?:\.[A-Za-z0-9_.-]+)?$/;
const ENV_TEMPLATE = /\.(?:example|sample|template|dist|defaults?)$/i;
const LOCKFILE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;
const TARGET_HINT = /(?:^|\/)(?:\.env[^/]*|docker-compose[^/]*|compose\.ya?ml|Modelfile|[^/]*\.modelfile|mcp\.json|claude_desktop_config\.json|\.cursor\/mcp\.json|\.mcp\.json|[^/]*\.ipynb)$/i;
const MAX_LINE = 4000;
const MAX_IGNORE_BYTES = 65536;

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

async function walk(root, maxFiles, counters, listDir = readdir) {
  const out = [];
  const queue = [''];
  while (queue.length) {
    const rel = queue.shift();
    let entries;
    try { entries = await listDir(path.join(root, rel), {withFileTypes: true}); } catch { counters.unreadable += 1; continue; }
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

async function readText(root, rel, {readFile, maxFileBytes, lstatFn = lstat}) {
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
      const st = await lstatFn(cur);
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

function scanLines(file, text, codeFile) {
  if (LOCKFILE.test(file)) return [];
  const lines = text.split(/\r?\n/);
  const out = [];
  const isEnv = ENV_FILE.test(file) && !ENV_TEMPLATE.test(file);
  lines.forEach((raw, i) => {
    const line = raw.slice(0, MAX_LINE);
    for (const s of secretsInLine(line, codeFile)) {
      out.push({
        id: 'LS-INT-KEY-001',
        severity: 'error',
        kind: s.name,
        source: 'file',
        file,
        line: i + 1,
        column: s.column,
        fingerprint: s.fingerprint,
        excerpt: cleanText(redact(line), EXCERPT_MAX),
        message: `Pattern "${s.name}" matched in ${file}`,
        response: responseGuide(s.name.replace(/-/g, '_')),
        label: 'heuristic'
      });
    }
    if (isEnv && i === 0 && lines.length) {
      out.push({
        id: 'LS-INT-ENV-001',
        severity: 'warning',
        kind: 'dotenv-file',
        source: 'file',
        file,
        line: 1,
        column: 1,
        fingerprint: fp(`env|${file}`),
        excerpt: '',
        message: 'A .env file is present (often holds credentials).',
        response: responseGuide('default'),
        label: 'structural'
      });
    }
  });
  return out;
}

function scanEnv(envObj) {
  const findings = [];
  const rows = [];
  if (!envObj || typeof envObj !== 'object') return {findings, rows};
  const keys = Object.keys(envObj).sort();
  for (const key of keys) {
    const val = envObj[key];
    if (/(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE|CREDENTIAL)/i.test(key) && val !== undefined && val !== '') {
      rows.push({name: key, masked: maskEnvValue(val), label: 'runtime-reported'});
      for (const s of secretsInLine(`${key}=${val}`, false)) {
        findings.push({
          id: 'LS-INT-ENV-002',
          severity: 'error',
          kind: s.name,
          source: 'environment',
          file: `env:${key}`,
          line: 1,
          column: 1,
          fingerprint: s.fingerprint,
          excerpt: `${key}=[REDACTED:${s.name}]`,
          message: `Process environment name "${key}" appears to hold a ${s.name} credential.`,
          response: responseGuide(s.name.replace(/-/g, '_')),
          label: 'runtime-reported'
        });
      }
    }
  }
  return {findings, rows};
}

async function checkFileMode(filePath, {statFn = lstat}) {
  try {
    const st = await statFn(filePath);
    if (!st.isFile()) return null;
    const mode = st.mode & 0o777;
    if (mode & 0o077) return {mode: mode.toString(8), worldReadable: Boolean(mode & 0o004), groupReadable: Boolean(mode & 0o040)};
  } catch { /* missing */ }
  return null;
}

function gitHistoryScan(root, git, limits) {
  if (!git?.exec) return {findings: [], limitations: ['Git history scan was requested but no git.exec injector was supplied.']};
  const limitations = [];
  let patch = '';
  try {
    patch = git.exec(root, ['log', '-p', '--max-count', String(limits.gitMaxCommits), '--no-color', '--'], {
      encoding: 'utf8',
      timeout: limits.gitTimeoutMs,
      maxBuffer: limits.gitMaxBuffer,
      windowsHide: true
    });
  } catch (e) {
    limitations.push(`Git history scan skipped: ${e?.code === 'ENOENT' ? 'git not available' : 'git log failed'}.`);
    return {findings: [], limitations};
  }
  const findings = [];
  let file = 'unknown';
  let lineNum = 0;
  for (const raw of String(patch).split(/\r?\n/)) {
    if (raw.startsWith('+++ b/')) { file = normRel(raw.slice(6)) ?? file; lineNum = 0; continue; }
    if (raw.startsWith('@@')) { const m = /\+(\d+)/.exec(raw); lineNum = m ? Number(m[1]) - 1 : lineNum; continue; }
    if (!raw.startsWith('+') || raw.startsWith('+++')) continue;
    lineNum += 1;
    const line = raw.slice(1);
    const rel = normRel(file);
    if (!rel) continue;
    for (const s of secretsInLine(line, CODE_EXT.has(path.posix.extname(rel)))) {
      findings.push({
        id: 'LS-INT-GIT-001',
        severity: 'error',
        kind: s.name,
        source: 'git-history',
        file: rel,
        line: lineNum,
        column: s.column,
        fingerprint: s.fingerprint,
        excerpt: cleanText(redact(line), EXCERPT_MAX),
        message: `Historical git addition matched "${s.name}" (local history only).`,
        response: {...responseGuide(s.name.replace(/-/g, '_')), cleanHistory: 'Use git filter-repo or BFG after rotation; force-push only with team agreement'},
        label: 'heuristic'
      });
    }
  }
  return {findings, limitations};
}

const LIMITATIONS_BASE = Object.freeze([
  'Offline pattern scan only. No live leak databases, no upload of material, no proof a repository is safe.',
  'Findings are heuristics for human review; placeholders and fixtures may still need judgement.',
  'Secret values are never printed: only rule kind, location, masked env values and a short fingerprint.',
  'Skipped: symlinks, binaries, files over maxFileBytes, node_modules and .git directories.'
]);

function dedupeFindings(list) {
  const seen = new Set();
  return list.filter(f => {
    const k = `${f.id}|${f.source}|${f.file}|${f.line}|${f.column}|${f.fingerprint}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column));
}

/** @param {string} root project directory */
export async function scanSecrets(root, {fs: fsDep, env, git, opts} = {}) {
  if (typeof root !== 'string' || root.length === 0 || root.includes('\0')) throw new Error('root must be a path string');
  const o = opts ?? {};
  const absRoot = path.resolve(root);
  const maxFiles = number(o.maxFiles ?? 8000, 'maxFiles', 1, 100000);
  const maxFileBytes = number(o.maxFileBytes ?? 1_000_000, 'maxFileBytes', 1, 50_000_000);
  const readFile = fsDep?.readFile;
  const listDir = fsDep?.readdir ?? readdir;
  const lstatFn = fsDep?.lstat ?? lstat;
  const statFn = fsDep?.stat ?? lstat;
  const exec = git?.exec ?? null;
  const envObj = env ?? (typeof process !== 'undefined' ? process.env : {});
  const counters = {binary: 0, tooLarge: 0, symlink: 0, unreadable: 0, limit: 0, unsafePath: 0};
  const warnings = [];
  let files;
  if (Array.isArray(o.files)) {
    const seen = new Set();
    for (const f of o.files) { const n = normRel(f); if (n) seen.add(n); else counters.unsafePath += 1; }
    files = [...seen].sort();
  } else if (readFile) {
    throw new Error('files is required when fs.readFile is injected');
  } else {
    files = await walk(absRoot, maxFiles, counters, listDir);
  }
  if (files.length > maxFiles) { counters.limit += files.length - maxFiles; files = files.slice(0, maxFiles); }

  let gitignore = '';
  {
    const r = await readText(absRoot, '.gitignore', {readFile, maxFileBytes: MAX_IGNORE_BYTES, lstatFn});
    if (r.text !== undefined) gitignore = r.text;
  }
  const envIgnored = gitignore.split(/\r?\n/).some(l => ['.env', '/.env', '.env*'].includes(l.trim()));

  const findings = [];
  let scanned = 0;
  for (const file of files) {
    const ext = path.posix.extname(file).toLowerCase();
    if (BINARY_EXT.has(ext)) { counters.binary += 1; continue; }
    const isEnv = ENV_FILE.test(file) && !ENV_TEMPLATE.test(file);
    const isEnvTemplate = ENV_FILE.test(file) && ENV_TEMPLATE.test(file);
    if (isEnvTemplate) continue;
    if (isEnv && envIgnored && !file.includes('/')) continue;
    const r = await readText(absRoot, file, {readFile, maxFileBytes, lstatFn});
    if (r.skip) { counters[r.skip] = (counters[r.skip] ?? 0) + 1; continue; }
    scanned += 1;
    const codeFile = CODE_EXT.has(ext);
    findings.push(...scanLines(file, r.text, codeFile));
  }

  const envScan = o.scanEnv === false ? {findings: [], rows: []} : scanEnv(envObj);
  findings.push(...envScan.findings);

  const extraPaths = [];
  if (o.hfTokenPath) extraPaths.push({file: o.hfTokenPath, label: 'huggingface-token-file'});
  if (o.ollamaKeyPath) extraPaths.push({file: o.ollamaKeyPath, label: 'ollama-key-file'});
  for (const {file: extra, label} of extraPaths) {
    let r;
    if (fsDep?.readAbsolute) {
      try {
        const text = await fsDep.readAbsolute(extra);
        r = {text: String(text).slice(0, 4096)};
      } catch { r = {skip: 'unreadable'}; }
    } else {
      r = await readText(path.dirname(extra), path.basename(extra), {maxFileBytes: 4096, lstatFn: fsDep?.lstatAbsolute ?? lstatFn});
    }
    if (r.text !== undefined) {
      findings.push(...scanLines(label, r.text, false));
      const mode = await checkFileMode(extra, {statFn: fsDep?.statAbsolute ?? statFn});
      if (mode && (mode.worldReadable || mode.groupReadable)) {
        findings.push({
          id: 'LS-INT-FILE-001',
          severity: 'warning',
          kind: label,
          source: 'well-known-path',
          file: label,
          line: 1,
          column: 1,
          fingerprint: fp(`${label}|mode|${mode.mode}`),
          excerpt: `mode=${mode.mode}`,
          message: `${label} is group- or world-readable (mode ${mode.mode}).`,
          response: responseGuide('default'),
          label: 'measured'
        });
      }
    }
  }

  let gitFindings = [];
  const gitLimits = {gitMaxCommits: number(o.gitMaxCommits ?? 80, 'gitMaxCommits', 1, 500), gitTimeoutMs: number(o.gitTimeoutMs ?? 20000, 'gitTimeoutMs', 1000, 120000), gitMaxBuffer: number(o.gitMaxBuffer ?? 8 * 1024 * 1024, 'gitMaxBuffer', 65536, 32 * 1024 * 1024)};
  if (o.gitHistory) {
  const gh = gitHistoryScan(absRoot, git ?? {exec: (cwd, args, opts) => execFileSync('git', args, {...opts, cwd})}, gitLimits);
    gitFindings = gh.findings;
    warnings.push(...gh.limitations);
  }

  if (o.shellHistory && o.shellHistoryPath) {
    let r;
    if (fsDep?.readAbsolute) {
      try { r = {text: String(await fsDep.readAbsolute(o.shellHistoryPath)).slice(0, 512_000)}; } catch { r = {skip: 'unreadable'}; }
    } else {
      r = await readText(path.dirname(o.shellHistoryPath), path.basename(o.shellHistoryPath), {maxFileBytes: 512_000, lstatFn});
    }
    if (r.text !== undefined) findings.push(...scanLines('shell-history', r.text, false).map(f => ({...f, source: 'shell-history', id: 'LS-INT-SHELL-001'})));
  }

  const all = dedupeFindings([...findings, ...gitFindings]);
  const bySeverity = {error: 0, warning: 0};
  for (const f of all) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;

  const limitations = [...LIMITATIONS_BASE];
  if (counters.limit) limitations.push(`${counters.limit} file(s) were not scanned because maxFiles (${maxFiles}) was reached.`);
  for (const w of warnings) limitations.push(w);
  if (!o.gitHistory) limitations.push('Git history was not scanned (pass opts.gitHistory=true for local-only history).');

  return seal({
    schema: SECRETS_SCHEMA,
    version: VERSION,
    mode: 'secrets-scan',
    root: absRoot,
  scannedFiles: scanned,
    patternRules: SECRET_RULE_COUNT,
    summary: {findings: all.length, bySeverity, targetHints: files.filter(f => TARGET_HINT.test(f)).length},
    environment: envScan.rows,
    findings: all,
    counters,
    limitations
  });
}

const PUBLISH_DENY = [/\.env$/i, /\.pem$/i, /^id_rsa$/i, /\.p12$/i, /\.pfx$/i];
const PUBLISH_SENSITIVE = [/credentials\.json$/i, /\.netrc$/i, /\.pypirc$/i, /token\.json$/i];

export async function publishCheck(root, deps = {}) {
  const opts = {...(deps.opts ?? {}), scanEnv: deps.opts?.scanEnv !== false};
  const report = await scanSecrets(root, {...deps, opts});
  const findings = [...report.findings];
  const absRoot = path.resolve(root);
  const list = Array.isArray(opts.files) ? opts.files : null;
  const walkList = list ?? (await walk(absRoot, opts.maxFiles ?? 8000, {limit: 0, symlink: 0, unreadable: 0}, deps.fs?.readdir));

  for (const file of walkList) {
    const base = file.split('/').pop() ?? file;
    if (PUBLISH_DENY.some(re => re.test(base))) {
      findings.push({
        id: 'LS-INT-PUB-001',
        severity: 'error',
        kind: 'publish-blocked-filename',
        source: 'publish-check',
        file,
        line: 1,
        column: 1,
        fingerprint: fp(`pub|deny|${file}`),
        excerpt: base,
        message: `File "${base}" is commonly unsafe to publish (registry, GitHub, PyPI, Docker Hub, Hugging Face Space, or GitHub Pages).`,
        response: {...responseGuide('default'), publish: 'Remove the file from the publish tree and load secrets from CI/host secrets instead.'},
        label: 'structural'
      });
    } else if (PUBLISH_SENSITIVE.some(re => re.test(file))) {
      findings.push({
        id: 'LS-INT-PUB-002',
        severity: 'warning',
        kind: 'publish-sensitive-filename',
        source: 'publish-check',
        file,
        line: 1,
        column: 1,
        fingerprint: fp(`pub|warn|${file}`),
        excerpt: base,
        message: `Sensitive filename "${base}" — verify it contains no live credentials before publish.`,
        response: responseGuide('default'),
        label: 'structural'
      });
    }
  }

  const merged = dedupeFindings(findings);
  const bySeverity = {error: 0, warning: 0};
  for (const f of merged) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;

  return seal({
    schema: PUBLISH_SCHEMA,
    version: VERSION,
    mode: 'publish-check',
    root: absRoot,
    basedOn: report.schema,
    summary: {findings: merged.length, bySeverity, secretPatterns: report.patternRules},
    findings: merged,
    limitations: [...report.limitations, 'Publish check adds filename heuristics; it does not run npm publish, docker push, or any network call.'],
    publishTargets: ['GitHub', 'npm', 'PyPI', 'Docker Hub', 'Hugging Face Space', 'GitHub Pages']
  });
}

const HOME_PATH = /(?:[A-Za-z]:\\Users\\[^\\"'\s]+|\/Users\/[^/"'\s]+|\/home\/[^/"'\s]+)/;
const HOST_LIKE = /\b(?:[a-z0-9-]+\.)+(?:local|lan|internal|corp|home)\b/i;

export function shareSafeReportCheck(reportObj, {maxDepth = 24} = {}) {
  if (!reportObj || typeof reportObj !== 'object') throw new Error('reportObj must be an object');
  const issues = [];
  const visit = (v, trail, depth) => {
    if (depth > maxDepth) return;
    if (typeof v === 'string') {
      if (HOME_PATH.test(v)) issues.push({kind: 'path', trail, excerpt: cleanText(v, 80), label: 'heuristic'});
      if (HOST_LIKE.test(v)) issues.push({kind: 'hostname', trail, excerpt: cleanText(v, 80), label: 'heuristic'});
      if (redact(v) !== v) {
        const kinds = secretsInLine(v, false).map(s => s.name);
        issues.push({kind: kinds[0] ?? 'secret', trail, excerpt: cleanText(redact(v), 80), label: 'heuristic'});
      }
      return;
    }
    if (Array.isArray(v)) { v.forEach((item, i) => visit(item, `${trail}[${i}]`, depth + 1)); return; }
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (k === 'evidence' || k === 'canonicalVersion') continue;
        visit(v[k], trail ? `${trail}.${k}` : k, depth + 1);
      }
    }
  };
  visit(reportObj, '', 0);
  const safe = issues.length === 0;
  return seal({
    schema: 'localsutra.sharesafe.v1',
    safe,
    issueCount: issues.length,
    issues: issues.slice(0, 200),
    limitations: ['Structural string scan only. Hashes, sealed evidence fields and benign example.com URLs may still need human review.']
  });
}

export function containsRawSecret(text, knownSamples = []) {
  const s = String(text);
  if (secretsInLine(s, false).length) return true;
  for (const sample of knownSamples) {
    if (sample && s.includes(sample)) return true;
  }
  return false;
}