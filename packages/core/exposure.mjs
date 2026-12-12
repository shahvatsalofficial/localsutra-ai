// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Read-only exposure check: listening sockets, published ports in config, env bind flags.
// No network except an optional local TCP probe to a user-named address on this machine.
import {createConnection} from 'node:net';
import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {parseProcNetTcp, parseNetstat} from './diagnose.mjs';
import {seal, cleanText, readBounded} from './util.mjs';
import {VERSION} from './version.mjs';

export const EXPOSURE_SCHEMA = 'localsutra.exposure.v1';

export const AI_PORTS = Object.freeze([11434, 8080, 1234, 8000, 8188, 7860, 3000, 6333, 6379, 5432, 19530, 8265]);
export const AI_PORT_SET = new Set(AI_PORTS);
const isAiPort = p => AI_PORT_SET.has(typeof p === 'number' ? p : Number(p));

export const EXEC_CMD = Object.freeze({
  linuxSs: ['ss', '-H', '-lntp'],
  linuxNetstat: ['netstat', '-lntp'],
  linuxLsof: ['lsof', '-nP', '-iTCP', '-sTCP:LISTEN'],
  winNetstat: ['netstat', '-ano', '-p', 'TCP'],
  winPs: ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', "Get-NetTCPConnection -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress"],
  macNetstat: ['netstat', '-anv', '-p', 'tcp']
});

const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|\[::1\]|localhost)$/i;
const ALL_IF = /^(0\.0\.0\.0|\*|::|\[::\])$/i;
const MAX_LISTENERS = 500;
const MAX_CONFIG_FILES = 400;
const MAX_FILE_BYTES = 512_000;
const MAX_PROBE_PORTS = 24;
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn']);
const CONFIG_NAMES = /(?:^|\/)(?:docker-compose[^/]*\.ya?ml|Dockerfile[^/]*|\.env(?:\.[^/]+)?|[^/]+\.(?:tf|ya?ml|conf|nginx|caddy|traefik\.ya?ml)|(?:nginx|caddy|traefik)[^/]*\.conf)$/i;
const SERVICE_SNIPPET = /(?:^|\/)(?:[^/]+\.(?:service|plist)|programdata[^/]+ollama[^/]*\.xml)$/i;

const LIMITATIONS_BASE = Object.freeze([
  'Listeners come from this host\'s socket table only. Containers, WSL2 guests and Docker Desktop port forwards may listen elsewhere; those cases are noted when detected, not fully mapped.',
  'Config findings are pattern matches over files read. They do not prove a process is running or reachable from another machine.',
  'No finding here means no exposure indicator was seen in the data collected. It is not proof that nothing is reachable on the network.',
  'Reverse-proxy auth (nginx, Caddy, Traefik) is inferred from common directives only; custom auth plugins are not verified.',
  'Cloud "internet" reachability is structural only (public bind on a cloud-shaped host), not a port scan of the public internet.'
]);

const normAddr = a => {
  if (typeof a !== 'string') return null;
  const s = a.trim().toLowerCase();
  if (!s || s.length > 64) return null;
  const bare = s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1) : s;
  if (bare === '0:0:0:0:0:0:0:0') return '::';
  return bare;
};

export function classifyBindScope(address, {cloudHint = false} = {}) {
  const a = normAddr(address);
  if (!a) return 'unknown';
  if (LOOPBACK.test(a)) return 'loopback';
  if (ALL_IF.test(a)) return cloudHint ? 'internet' : 'all';
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^fe80:/i.test(a) || /^169\.254\./.test(a)) return 'lan';
  if (/^[0-9a-f:]+$/i.test(a) && !/^fe80:/i.test(a)) return a.includes(':') ? (a === '::1' ? 'loopback' : 'lan') : 'unknown';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) return cloudHint ? 'internet' : 'lan';
  return 'unknown';
}

function parsePort(n) {
  const p = Number(n);
  return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : null;
}

function listenerRow({address, port, service = 'unknown', protocol = 'tcp', source = 'runtime', label = 'measured'}) {
  const p = parsePort(port);
  if (!p) return null;
  const addr = normAddr(address) ?? (typeof address === 'string' ? cleanText(address, 45) : null);
  const scope = classifyBindScope(addr ?? '');
  return {
    address: addr,
    port: p,
    service: cleanText(service, 40),
    protocol: protocol === 'udp' ? 'udp' : 'tcp',
    scope,
    aiPort: isAiPort(p),
    source,
    label,
    exposed: scope === 'all' || scope === 'internet' || (scope === 'lan' && isAiPort(p))
  };
}

export function parseSs(text) {
  if (typeof text !== 'string') return null;
  const out = [];
  for (const line of text.split(/\r?\n/).slice(0, 5000)) {
    if (!/\bLISTEN\b/i.test(line)) continue;
    const addrPort = /(\d+\.\d+\.\d+\.\d+|\[[0-9a-f:]+\]|:::?|\*):(\d+)/i.exec(line);
    if (!addrPort) continue;
    let address = addrPort[1].replace(/^\[|\]$/g, '');
    if (address === '*') address = '0.0.0.0';
    const proc = /users:\(\("([^"]+)"/.exec(line);
    out.push(listenerRow({address, port: addrPort[2], service: proc?.[1] ?? 'unknown'}));
  }
  return out.filter(Boolean);
}

export function parseLsof(text) {
  if (typeof text !== 'string') return null;
  const out = [];
  for (const line of text.split(/\r?\n/).slice(1, 5000)) {
    if (!/\(LISTEN\)/.test(line)) continue;
    const m = /((?:\d+\.\d+\.\d+\.\d+)|(?:\[?[0-9a-f:]+\]?)):(\d+)\s+\(LISTEN\)/i.exec(line);
    if (!m) continue;
    out.push(listenerRow({address: m[1].replace(/^\[|\]$/g, ''), port: m[2], service: line.trim().split(/\s+/)[0] ?? 'unknown'}));
  }
  return out.filter(Boolean);
}

export function parseGetNetTCPConnection(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const out = [];
  try {
    let parsed = JSON.parse(text.trim());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) parsed = [parsed];
    if (!Array.isArray(parsed)) return null;
    for (const row of parsed.slice(0, 5000)) {
      if (!row || typeof row !== 'object') continue;
      const address = row.LocalAddress ?? row.localAddress;
      const port = row.LocalPort ?? row.localPort;
      out.push(listenerRow({address: String(address ?? ''), port, service: String(row.OwningProcess ?? row.owningProcess ?? 'unknown')}));
    }
    return out.filter(Boolean);
  } catch {
    for (const line of text.split(/\r?\n/)) {
      const w = line.trim().split(/\s+/);
      if (w.length >= 2 && /^\d+\.\d+\.\d+\.\d+$/.test(w[0])) out.push(listenerRow({address: w[0], port: w[1]}));
    }
    return out.filter(Boolean);
  }
}

export function parseListeners(text, {platform = 'linux', kind = 'ss'} = {}) {
  if (kind === 'ss') return parseSs(text);
  if (kind === 'lsof') return parseLsof(text);
  if (kind === 'get-net-tcp') return parseGetNetTCPConnection(text);
  if (kind === 'proc-tcp') return (parseProcNetTcp(text) ?? []).map(p => listenerRow({...p, service: 'kernel'})).filter(Boolean);
  if (kind === 'proc-tcp6') return (parseProcNetTcp(text, true) ?? []).map(p => listenerRow({...p, service: 'kernel'})).filter(Boolean);
  const plat = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : platform;
  return (parseNetstat(text, plat) ?? []).map(p => listenerRow({...p, service: 'netstat'})).filter(Boolean);
}

function defaultExec(file, args) {
  return execFileSync(file, args, {timeout: 4000, encoding: 'utf8', windowsHide: true, maxBuffer: 262144, stdio: ['ignore', 'pipe', 'ignore']});
}

export function platformName(p) {
  if (p === 'win32') return 'windows';
  if (p === 'darwin') return 'macos';
  if (p === 'linux') return 'linux';
  return 'unknown';
}

function detectWsl(env, readText) {
  if (typeof env?.WSL_DISTRO_NAME === 'string' && env.WSL_DISTRO_NAME) return {wsl2: true, label: 'structural', note: 'WSL_DISTRO_NAME is set; mirrored networking can publish ports on the Windows host without appearing in this guest\'s listeners.'};
  try {
    const v = readText?.('/proc/version');
    if (typeof v === 'string' && /microsoft/i.test(v)) return {wsl2: true, label: 'structural', note: '/proc/version mentions Microsoft; listener tables inside WSL may not match what Windows forwards.'};
  } catch { /* ignore */ }
  return {wsl2: false};
}

function detectDockerDesktop(env) {
  if (env?.DOCKER_HOST || env?.DOCKER_DESKTOP) return {dockerDesktop: true, note: 'Docker Desktop environment hints present; published compose ports may be reachable on the host loopback or LAN even when this namespace shows loopback-only binds.'};
  return {dockerDesktop: false};
}

function cloudStructuralHint(env) {
  const keys = ['AWS_EXECUTION_ENV', 'ECS_CONTAINER_METADATA_URI', 'KUBERNETES_SERVICE_HOST', 'GOOGLE_CLOUD_PROJECT', 'AZURE_HTTP_USER_AGENT'];
  return keys.some(k => typeof env?.[k] === 'string' && env[k]);
}

const ANY0 = /(?<![\d.])0\.0\.0\.0(?![\d.])/;
const OLLAMA_HOST_BAD = /OLLAMA_HOST\s*[=:]\s*["']?(?:0\.0\.0\.0|\[?::\]?|:\/\/)/i;
const OLLAMA_ORIGINS_BAD = /OLLAMA_ORIGINS\s*[=:]\s*["']?\*/;
const COMPOSE_PORT = /(?:^|[\s,[])-?\s*["']?(?:(\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-fA-F:]+\]):)?(\d{2,5}):(\d{2,5})(?:\/(?:tcp|udp))?["']?(?=\s*(?:[,\]#]|$))/;
const EXPOSE_LINE = /^\s*EXPOSE\s+(\d{2,5})/im;
const TF_SG = /cidr_blocks\s*=\s*\[[^\]]*0\.0\.0\.0\/0[^\]]*\]/i;
const K8S_LB = /type:\s*LoadBalancer|hostNetwork:\s*true/i;
const PROXY_NO_AUTH = /proxy_pass\s+http/i;

function fixForPort(port, hostPart) {
  const p = String(port);
  if (hostPart && !/127\.0\.0\.1|localhost|\[::1\]/i.test(hostPart)) return `Bind to loopback only: use 127.0.0.1:${p}:${p} in compose, or set OLLAMA_HOST=127.0.0.1:${p} and restart the service.`;
  return `Bind to 127.0.0.1:${p} (for Ollama: OLLAMA_HOST=127.0.0.1:${p}). In docker-compose use "127.0.0.1:${p}:${p}". Add firewall deny rules for ${p}/tcp on public interfaces if the service must stay local.`;
}

function scanConfigLine(file, line, lineNo, aiContext = false) {
  const out = [];
  const push = (id, severity, message, fix) => out.push({id, severity, file, line: lineNo, message, fix: fix ?? fixForPort(11434), label: 'structural'});
  if (OLLAMA_HOST_BAD.test(line)) push('env-ollama-host', 'error', 'OLLAMA_HOST binds Ollama beyond loopback.', 'Set OLLAMA_HOST=127.0.0.1:11434 (or unset it) and restart Ollama.');
  if (OLLAMA_ORIGINS_BAD.test(line)) push('env-ollama-origins', 'warning', 'OLLAMA_ORIGINS=* allows any web origin to call the API.', 'Set OLLAMA_ORIGINS to explicit origins or leave unset for default local behaviour.');
  if (/ports\s*:|^\s*-\s/.test(line)) {
    const cp = COMPOSE_PORT.exec(line);
    if (cp) {
      const host = cp[1]?.replace(/^\[|\]$/g, '');
      const pub = cp[2];
      const inner = cp[3];
      if ((isAiPort(pub) || isAiPort(inner)) && !(host && LOOPBACK.test(normAddr(host) ?? ''))) {
        push('compose-port', 'error', `Compose publishes AI port ${pub}:${inner} on ${host ?? 'all interfaces'}.`, fixForPort(pub, host));
      }
    }
  }
  if (EXPOSE_LINE.test(line) && aiContext) {
    const m = EXPOSE_LINE.exec(line);
    if (m && isAiPort(m[1])) push('dockerfile-expose', 'warning', `Dockerfile EXPOSE ${m[1]} documents a published AI port.`, fixForPort(m[1]));
  }
  if (TF_SG.test(line) && AI_PORTS.some(p => line.includes(String(p)))) push('tf-sg', 'error', 'Terraform allows 0.0.0.0/0 to an AI port.', 'Restrict cidr_blocks to your admin CIDR or remove the ingress rule; bind the service to loopback behind a VPN.');
  if (K8S_LB.test(line) && aiContext) push('k8s-publish', 'warning', 'Kubernetes manifest publishes a service beyond a single pod loopback.', 'Use ClusterIP with port-forward, or an Ingress with authentication; avoid hostNetwork for model servers.');
  if (PROXY_NO_AUTH.test(line) && !/(auth|basic_auth|forward_auth|oauth)/i.test(line)) push('proxy-no-auth', 'warning', 'Reverse proxy forwards to upstream without an obvious auth directive.', 'Add authentication (basic_auth, forward_auth, oauth2_proxy) in front of the model server.');
  if (ANY0.test(line) && (aiContext || /\b(?:ollama|11434|vllm|llama|gradio|webui|comfy)\b/i.test(line))) push('bind-all', 'error', 'Configuration binds or listens on 0.0.0.0.', fixForPort(11434));
  return out;
}

export function scanConfigContent(file, content) {
  if (typeof content !== 'string') return [];
  const lines = content.split(/\r?\n/);
  const aiContext = AI_PORT_SET.size && (AI_PORTS.some(p => content.includes(String(p))) || /\b(?:ollama|llama|vllm|gradio|webui|comfy|qdrant|milvus)\b/i.test(content));
  const findings = [];
  lines.forEach((line, i) => findings.push(...scanConfigLine(file, line.slice(0, 4000), i + 1, aiContext)));
  return findings.slice(0, 200);
}

async function walkConfigFiles(root, fs) {
  const out = [];
  const queue = [{dir: root, depth: 0}];
  while (queue.length && out.length < MAX_CONFIG_FILES) {
    const {dir, depth} = queue.shift();
    if (depth > 8) continue;
    let names;
    try { names = await fs.readdir(dir); } catch { continue; }
    for (const name of names.slice(0, 500)) {
      if (typeof name !== 'string' || name.includes('\0') || name.length > 200) continue;
      if (SKIP_DIRS.has(name)) continue;
      const full = path.join(dir, name);
      const rel = path.relative(root, full).replaceAll('\\', '/');
      let st;
      try { st = await fs.stat(full); } catch { continue; }
      if (st.isDirectory()) queue.push({dir: full, depth: depth + 1});
      else if (st.isFile() && (CONFIG_NAMES.test(rel) || SERVICE_SNIPPET.test(rel))) out.push(rel);
    }
  }
  return out.slice(0, MAX_CONFIG_FILES);
}

function collectRuntimeListeners({exec, platform, readText}) {
  const listeners = [];
  const attempts = [];
  const add = rows => { if (Array.isArray(rows)) listeners.push(...rows); };
  const safe = (name, fn) => {
    try { attempts.push(name); return fn(); } catch { return null; }
  };
  const run = (cmd, args) => exec(cmd, args);
  if (platform === 'linux') {
    add(safe('ss', () => parseSs(run(EXEC_CMD.linuxSs[0], EXEC_CMD.linuxSs.slice(1)))));
    if (!listeners.length) add(safe('netstat', () => parseSs(run(EXEC_CMD.linuxNetstat[0], EXEC_CMD.linuxNetstat.slice(1)))));
    if (!listeners.length && readText) {
      add(safe('proc-tcp', () => parseListeners(readText('/proc/net/tcp'), {kind: 'proc-tcp'})));
      add(safe('proc-tcp6', () => parseListeners(readText('/proc/net/tcp6'), {kind: 'proc-tcp6'})));
    }
    if (!listeners.length) add(safe('lsof', () => parseLsof(run(EXEC_CMD.linuxLsof[0], EXEC_CMD.linuxLsof.slice(1)))));
  } else if (platform === 'windows') {
    add(safe('get-net-tcp', () => parseGetNetTCPConnection(run(EXEC_CMD.winPs[0], EXEC_CMD.winPs.slice(1)))));
    if (!listeners.length) add(safe('netstat', () => parseListeners(run(EXEC_CMD.winNetstat[0], EXEC_CMD.winNetstat.slice(1)), {platform: 'win32', kind: 'netstat'})));
  } else if (platform === 'macos') {
    add(safe('netstat', () => parseListeners(run(EXEC_CMD.macNetstat[0], EXEC_CMD.macNetstat.slice(1)), {platform: 'darwin', kind: 'netstat'})));
    add(safe('lsof', () => parseLsof(run(EXEC_CMD.linuxLsof[0], EXEC_CMD.linuxLsof.slice(1)))));
  }
  const seen = new Set();
  const deduped = [];
  for (const l of listeners) {
    const k = `${l.address}:${l.port}:${l.protocol}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(l);
  }
  return {listeners: deduped.slice(0, MAX_LISTENERS), listenerSources: attempts};
}

function envFindings(env) {
  const out = [];
  const host = typeof env?.OLLAMA_HOST === 'string' ? env.OLLAMA_HOST : '';
  const origins = typeof env?.OLLAMA_ORIGINS === 'string' ? env.OLLAMA_ORIGINS : '';
  if (host && OLLAMA_HOST_BAD.test(`OLLAMA_HOST=${host}`)) out.push({id: 'env-ollama-host', severity: 'error', file: 'environment:OLLAMA_HOST', line: 1, message: `OLLAMA_HOST=${cleanText(host, 60)} binds beyond loopback.`, fix: 'Set OLLAMA_HOST=127.0.0.1:11434 in the service environment and restart Ollama.', label: 'runtime-reported'});
  if (origins && OLLAMA_ORIGINS_BAD.test(`OLLAMA_ORIGINS=${origins}`)) out.push({id: 'env-ollama-origins', severity: 'warning', file: 'environment:OLLAMA_ORIGINS', line: 1, message: 'OLLAMA_ORIGINS=* is set in the process environment.', fix: 'Remove OLLAMA_ORIGINS=* or set explicit origins.', label: 'runtime-reported'});
  return out;
}

function isPublicUnicastIpv4(a) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) return false;
  const [o1, o2] = a.split('.').map(Number);
  if ([o1, o2].some(n => n > 255)) return true;
  if (o1 === 10 || o1 === 127) return false;
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return false;
  if (o1 === 192 && o2 === 168) return false;
  if (o1 === 169 && o2 === 254) return false;
  return o1 !== 0;
}

function validateProbeAddress(ip) {
  if (typeof ip !== 'string' || ip.length > 45) throw new Error('probe address must be a short IP string');
  const a = ip.trim();
  if (!a || a === '0.0.0.0' || a === '::') throw new Error('probe address must not be a wildcard');
  if (!/^[\da-f:.]+$/i.test(a)) throw new Error('probe address must be an IPv4 or IPv6 address');
  if (isPublicUnicastIpv4(a)) throw new Error('probe address must be a local or LAN address on this machine, not a public internet address');
  const scope = classifyBindScope(a);
  if (scope !== 'loopback' && scope !== 'lan') throw new Error('probe address must be a loopback or LAN address you expect on this machine');
  return a;
}

function probeLocalConnect(address, port, timeoutMs = 600) {
  return new Promise(resolve => {
    const started = Date.now();
    const socket = createConnection({host: address, port, timeout: timeoutMs});
    const finish = result => {
      try { socket.destroy(); } catch { /* ignore */ }
      resolve({...result, elapsedMs: Date.now() - started, label: 'measured'});
    };
    socket.once('connect', () => finish({status: 'open', reachable: true}));
    socket.once('timeout', () => finish({status: 'timeout', reachable: false}));
    socket.once('error', e => finish({status: cleanText(e.code ?? 'error', 20), reachable: false}));
  });
}

async function runProbes(address, listeners) {
  const ports = [...new Set(listeners.filter(l => l.exposed || l.aiPort).map(l => l.port))].slice(0, MAX_PROBE_PORTS);
  const probes = [];
  for (const port of ports) {
    probes.push({address, port, ...(await probeLocalConnect(address, port))});
  }
  return probes;
}

function buildVerdict(listeners, configFindings, envIssues) {
  const cfg = [...configFindings, ...envIssues];
  const exposedListeners = listeners.filter(l => l.exposed || l.scope === 'all' || l.scope === 'internet');
  const hasIssue = exposedListeners.length > 0 || cfg.some(f => f.severity === 'error');
  const hasWarn = cfg.some(f => f.severity === 'warning') || listeners.some(l => l.scope === 'lan' && l.aiPort);
  if (listeners.length === 0 && configFindings.length === 0 && envIssues.length === 0) return 'incomplete';
  if (!hasIssue && !hasWarn) return 'no_exposure_indicators';
  return 'exposure_indicators';
}

function defaultFs(root) {
  return {
    async readFile(file) {
      const text = await readBounded(path.resolve(root, file), MAX_FILE_BYTES);
      return text;
    },
    async readdir(dir) { return (await import('node:fs/promises')).readdir(dir); },
    async stat(file) { return (await import('node:fs/promises')).stat(file); }
  };
}

export async function checkExposure({
  exec = defaultExec,
  fs,
  env = process.env,
  files,
  now = () => Date.now(),
  platform = platformName(os.platform()),
  probeAddress,
  readText
} = {}) {
  const cloudHint = cloudStructuralHint(env);
  const limitations = [...LIMITATIONS_BASE];
  const wsl = detectWsl(env, readText);
  const docker = detectDockerDesktop(env);
  if (wsl.wsl2) limitations.push(wsl.note);
  if (docker.dockerDesktop) limitations.push(docker.note);

  let configFindings = [...envFindings(env)];
  let listeners = [];
  let listenerSources = [];
  let inputs = {collected: 'live', platform, toolVersion: VERSION, at: new Date(now()).toISOString(), label: 'measured'};

  if (files?.map && typeof files.map === 'object') {
    inputs.collected = 'fixture';
    inputs.files = Object.keys(files.map).slice(0, MAX_CONFIG_FILES);
    for (const [file, content] of Object.entries(files.map)) configFindings.push(...scanConfigContent(file, content));
  } else if (files?.root) {
    const root = path.resolve(String(files.root));
    const fsys = fs ?? defaultFs(root);
    const rels = await walkConfigFiles(root, fsys);
    inputs.root = path.basename(root);
    for (const rel of rels) {
      try {
        const text = await fsys.readFile(path.join(root, rel));
        configFindings.push(...scanConfigContent(rel, text));
      } catch { /* skip unreadable */ }
    }
  }

  if (files?.listeners) {
    listeners = files.listeners.slice(0, MAX_LISTENERS).map(l => listenerRow({...l, source: 'user-supplied', label: 'user-supplied'})).filter(Boolean);
    listenerSources = ['injected'];
  } else if (files?.liveListeners === false) {
    listenerSources = [];
  } else if (!files?.map || files?.includeLiveListeners) {
    const live = collectRuntimeListeners({exec, platform, readText});
    listeners = live.listeners;
    listenerSources = live.listenerSources;
    if (!listeners.length) limitations.push('No listening sockets were parsed from runtime tools; exposure from running processes may be unknown.');
  }

  for (const l of listeners) {
    if (l.address) l.scope = classifyBindScope(l.address, {cloudHint});
    l.exposed = l.scope === 'all' || l.scope === 'internet' || (l.scope === 'lan' && l.aiPort);
  }

  const aiListeners = listeners.filter(l => l.aiPort);
  let probes = [];
  let probeError = null;
  if (probeAddress) {
    try {
      const addr = validateProbeAddress(probeAddress);
      inputs.probeAddress = addr;
      probes = await runProbes(addr, listeners.length ? listeners : aiListeners.map(p => ({...p, exposed: true})));
    } catch (e) {
      probeError = cleanText(e.message, 200);
    }
  }

  const verdict = buildVerdict(listeners, configFindings, configFindings.filter(f => f.file.startsWith('environment:')));
  const summary = {
    listeners: listeners.length,
    aiListeners: aiListeners.length,
    exposedListeners: listeners.filter(l => l.exposed).length,
    configFindings: configFindings.length,
    errors: configFindings.filter(f => f.severity === 'error').length + listeners.filter(l => l.exposed).length,
    warnings: configFindings.filter(f => f.severity === 'warning').length,
    label: 'structural'
  };

  const notice = verdict === 'no_exposure_indicators'
    ? 'No exposure indicators were found in the listeners and configuration inspected. This is not proof that nothing is reachable on your network.'
    : verdict === 'incomplete'
      ? 'Exposure could not be fully assessed from the data collected. Missing listeners or config paths remain unknown.'
      : 'Exposure indicators were found (wide bind, published ports or permissive origin settings). Review fixes below; this is not a CVE or auth test.';

  const report = {
    schema: EXPOSURE_SCHEMA,
    verdict,
    notice,
    summary,
    listeners,
    configFindings: configFindings.slice(0, 300),
    environment: {
      OLLAMA_HOST: typeof env?.OLLAMA_HOST === 'string' ? cleanText(env.OLLAMA_HOST, 80) : null,
      OLLAMA_ORIGINS: typeof env?.OLLAMA_ORIGINS === 'string' ? cleanText(env.OLLAMA_ORIGINS, 80) : null,
      label: 'runtime-reported'
    },
    runtime: {listenerSources, wsl2: wsl.wsl2, dockerDesktop: docker.dockerDesktop, cloudHostHint: cloudHint, label: 'structural'},
    inputs,
    limitations
  };
  if (probes.length) report.probes = probes;
  if (probeError) report.probeError = probeError;
  return seal(report);
}

export function exposureFixStrings(report) {
  const fixes = new Set();
  for (const f of report?.configFindings ?? []) if (f.fix) fixes.add(f.fix);
  for (const l of report?.listeners ?? []) {
    if (l.exposed && l.port) fixes.add(fixForPort(l.port, l.address));
  }
  return [...fixes];
}