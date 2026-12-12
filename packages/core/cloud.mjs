// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Offline cloud/GPU host detection and IaC risk patterns. No network unless opts.metadata is true
// (link-local instance metadata only).
import fsSync from 'node:fs';
import {lstat, readdir} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {seal, readBounded, cleanText, hash, markdownSafe} from './util.mjs';
import {VERSION} from './version.mjs';

export const CLOUD_SCHEMA = 'localsutra.cloud.v1';
const AI_PORTS = new Set(['11434', '8080', '1234', '8000', '7860', '8188', '3000', '6333', '5000']);
const SKIP_DIRS = new Set(['node_modules', '.git']);
const MAX_FILE = 512 * 1024;
const MAX_FILES = 4000;
const LINK_LOCAL = new Set(['169.254.169.254', 'fd00:ec2::254']);
const META_PATH = '/latest/meta-data/';
const META_TOKEN_PATH = '/latest/api/token';

export const CLOUD_RULES = Object.freeze([
  {id: 'LS-CLD-001', name: 'PublicLoadBalancerOnAiPort', level: 'error', title: 'Public load balancer on a common local-AI port', fix: 'Use an internal load balancer, bind services to loopback, or put an authenticated reverse proxy in front. Do not expose Ollama, vLLM or ComfyUI ports on the internet without login.'},
  {id: 'LS-CLD-002', name: 'MissingNetworkPolicy', level: 'warning', title: 'Kubernetes workload without a NetworkPolicy in the same tree', fix: 'Add a NetworkPolicy that restricts ingress to required pods only. GPU inference pods should not accept traffic from every namespace.'},
  {id: 'LS-CLD-003', name: 'PrivilegedGpuPod', level: 'error', title: 'Privileged container or broad GPU/device access', fix: 'Drop privileged: true, use GPU resource limits (nvidia.com/gpu), and avoid hostDevices unless strictly required.'},
  {id: 'LS-CLD-004', name: 'HostPathModelVolume', level: 'warning', title: 'hostPath volume for models or weights', fix: 'Use a read-only PVC, object storage mount, or initContainer copy instead of hostPath for model files on shared nodes.'},
  {id: 'LS-CLD-005', name: 'SecretInEnv', level: 'error', title: 'Secret or key passed via plain environment variable', fix: 'Mount Kubernetes secrets or use a secret store; never put API keys in env: blocks that appear in manifests or compose files.'},
  {id: 'LS-CLD-006', name: 'NoResourceLimits', level: 'warning', title: 'GPU or inference workload without CPU/memory limits', fix: 'Set resources.limits for CPU, memory and nvidia.com/gpu so a runaway model cannot take the whole node.'},
  {id: 'LS-CLD-007', name: 'DockerPrivileged', level: 'error', title: 'Docker --privileged or privileged: true', fix: 'Remove --privileged and privileged: true unless you accept full host compromise risk.'},
  {id: 'LS-CLD-008', name: 'DockerGpusAllHostNetwork', level: 'error', title: 'GPU container with host networking', fix: 'Use bridge networking and publish ports as 127.0.0.1:PORT:PORT instead of --network host with --gpus all.'},
  {id: 'LS-CLD-009', name: 'DockerPortNotLoopback', level: 'warning', title: 'Container port published on all interfaces', fix: 'Bind published ports to 127.0.0.1 (e.g. 127.0.0.1:11434:11434).'}
]);

const RULE_BY_ID = new Map(CLOUD_RULES.map(r => [r.id, r]));

// VRAM figures are vendor-catalog estimates, not measured on this host.
export const GPU_INSTANCE_VRAM = Object.freeze([
  {provider: 'aws', family: 'g4dn', match: /^g4dn\./, gpu: 'NVIDIA T4', vramGB: 16, label: 'estimated'},
  {provider: 'aws', family: 'g5', match: /^g5\./, gpu: 'NVIDIA A10G', vramGB: 24, label: 'estimated'},
  {provider: 'aws', family: 'g6', match: /^g6\./, gpu: 'NVIDIA L4', vramGB: 24, label: 'estimated'},
  {provider: 'aws', family: 'p4d', match: /^p4d\./, gpu: 'NVIDIA A100', vramGB: 40, label: 'estimated'},
  {provider: 'aws', family: 'p5', match: /^p5\./, gpu: 'NVIDIA H100', vramGB: 80, label: 'estimated'},
  {provider: 'azure', family: 'nc', match: /^standard_nc/i, gpu: 'NVIDIA T4/V100 class', vramGB: 16, label: 'estimated'},
  {provider: 'azure', family: 'nd', match: /^standard_nd/i, gpu: 'NVIDIA A100 class', vramGB: 80, label: 'estimated'},
  {provider: 'azure', family: 'nv', match: /^standard_nv/i, gpu: 'NVIDIA M/GPU class', vramGB: 16, label: 'estimated'},
  {provider: 'gcp', family: 'a2', match: /^a2-/, gpu: 'NVIDIA A100', vramGB: 40, label: 'estimated'},
  {provider: 'gcp', family: 'a3', match: /^a3-/, gpu: 'NVIDIA H100', vramGB: 80, label: 'estimated'},
  {provider: 'gcp', family: 'g2', match: /^g2-/, gpu: 'NVIDIA L4', vramGB: 24, label: 'estimated'},
  {provider: 'oci', family: 'gpu', match: /^vm\.gpu/i, gpu: 'NVIDIA datacenter GPU', vramGB: 16, label: 'estimated'},
  {provider: 'digitalocean', family: 'gpu', match: /gpu-/i, gpu: 'NVIDIA datacenter GPU', vramGB: 16, label: 'estimated'},
  {provider: 'hetzner', family: 'gpu', match: /^(ccx|g)[0-9]/i, gpu: 'NVIDIA datacenter GPU', vramGB: 24, label: 'estimated'},
  {provider: 'runpod', family: 'pod', match: /.*/, gpu: 'user-selected', vramGB: null, label: 'user-supplied'},
  {provider: 'vast', family: 'instance', match: /.*/, gpu: 'user-selected', vramGB: null, label: 'user-supplied'},
  {provider: 'modal', family: 'gpu', match: /.*/, gpu: 'user-selected', vramGB: null, label: 'user-supplied'},
  {provider: 'coreweave', family: 'gpu', match: /.*/, gpu: 'NVIDIA datacenter GPU', vramGB: 80, label: 'estimated'},
  {provider: 'lambda', family: 'gpu', match: /.*/, gpu: 'user-selected', vramGB: null, label: 'user-supplied'}
]);

const PROVIDER_HINTS = Object.freeze([
  {id: 'aws', label: 'structural', tests: [
    {kind: 'env', key: 'AWS_EXECUTION_ENV', re: /./},
    {kind: 'env', key: 'AWS_REGION', re: /^[a-z]{2}-[a-z]+-\d$/},
    {kind: 'env', key: 'AWS_LAMBDA_FUNCTION_NAME', re: /./},
    {kind: 'text', sources: ['dmi.sys_vendor', 'dmi.product_name', 'dmi.chassis_vendor'], re: /amazon|ec2/i},
    {kind: 'text', sources: ['cgroup'], re: /ec2|amazon/i}
  ]},
  {id: 'azure', label: 'structural', tests: [
    {kind: 'env', key: 'AZURE_HTTP_USER_AGENT', re: /./},
    {kind: 'env', key: 'WEBSITE_SITE_NAME', re: /./},
    {kind: 'text', sources: ['dmi.sys_vendor', 'dmi.product_name'], re: /microsoft|azure/i}
  ]},
  {id: 'gcp', label: 'structural', tests: [
    {kind: 'env', key: 'GOOGLE_CLOUD_PROJECT', re: /./},
    {kind: 'text', sources: ['dmi.sys_vendor', 'dmi.product_name'], re: /google/i},
    {kind: 'text', sources: ['cgroup'], re: /gce|google/i}
  ]},
  {id: 'oci', label: 'structural', tests: [
    {kind: 'env', key: 'OCI_RESOURCE_PRINCIPAL_VERSION', re: /./},
    {kind: 'text', sources: ['dmi.sys_vendor', 'dmi.product_name'], re: /oracle/i}
  ]},
  {id: 'digitalocean', label: 'structural', tests: [
    {kind: 'env', key: 'DO_REGION', re: /./},
    {kind: 'text', sources: ['dmi.sys_vendor', 'dmi.product_name'], re: /digitalocean/i}
  ]},
  {id: 'hetzner', label: 'structural', tests: [
    {kind: 'text', sources: ['dmi.sys_vendor', 'dmi.product_name', 'dmi.board_vendor'], re: /hetzner/i}
  ]},
  {id: 'lambda', label: 'structural', tests: [
    {kind: 'env', key: 'LAMBDA_GPU', re: /./},
    {kind: 'text', sources: ['env.LAMBDA_INSTANCE_TYPE', 'env.LAMBDA_GPU_NAME'], re: /./}
  ]},
  {id: 'runpod', label: 'structural', tests: [
    {kind: 'env', key: 'RUNPOD_POD_ID', re: /./},
    {kind: 'env', key: 'RUNPOD_GPU_COUNT', re: /./}
  ]},
  {id: 'vast', label: 'structural', tests: [
    {kind: 'env', key: 'VAST_CONTAINERLABEL', re: /./},
    {kind: 'env', key: 'VAST_DEVICE_IDX', re: /./}
  ]},
  {id: 'modal', label: 'structural', tests: [
    {kind: 'env', key: 'MODAL_TASK_ID', re: /./},
    {kind: 'env', key: 'MODAL_ENVIRONMENT', re: /./}
  ]},
  {id: 'coreweave', label: 'structural', tests: [
    {kind: 'env', key: 'CW_PROVIDER', re: /./},
    {kind: 'text', sources: ['dmi.product_name', 'env.HOSTNAME'], re: /coreweave/i}
  ]}
]);

const LIMITATIONS = Object.freeze([
  'Environment detection uses DMI, cgroup and environment hints only unless --metadata opts in to link-local instance metadata (169.254.169.254 or fd00:ec2::254). No other network calls are made.',
  'GPU VRAM for cloud instance families is estimated from vendor documentation labels, not measured on this machine. RunPod, Vast, Modal and Lambda GPU sizes are user-supplied or unknown unless metadata reports them.',
  'IaC scanning is static pattern matching over files. It cannot evaluate Terraform state, Helm release values at runtime, or cloud accounts.',
  'Absence of findings is not proof of safety. Provider security bulletins in the Intel bundle are not wired in this task (gap).',
  'IMDSv1 exposure is inferred from a link-local probe when --metadata is set; blocking at the account level may still allow v2-only access.'
]);

function normRel(p) {
  if (typeof p !== 'string' || !p || p.length > 1024 || p.includes('\0')) return null;
  let s = p.replaceAll('\\', '/');
  while (s.startsWith('./')) s = s.slice(2);
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
  const parts = s.split('/').filter(x => x && x !== '.');
  if (!parts.length || parts.includes('..')) return null;
  if (parts.some(x => SKIP_DIRS.has(x))) return null;
  return parts.join('/');
}

async function walkRoot(root, maxFiles, counters) {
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

function getEnv(env, key) {
  const v = env[key] ?? env[key.toLowerCase?.()] ?? null;
  return v == null ? '' : String(v);
}

function readDmiDefault(fs, key) {
  const map = {
    sys_vendor: '/sys/class/dmi/id/sys_vendor',
    product_name: '/sys/class/dmi/id/product_name',
    chassis_vendor: '/sys/class/dmi/id/chassis_vendor',
    board_vendor: '/sys/class/dmi/id/board_vendor'
  };
  const file = map[key];
  if (!file) return '';
  try {
    if (fs.readText) return cleanText(String(fs.readText(file) ?? ''), 200);
    if (fs.existsSync?.(file)) return cleanText(String(fs.readFileSync(file, 'utf8')), 200);
  } catch { /* optional */ }
  return '';
}

function readCgroupDefault(fs) {
  const files = ['/proc/1/cgroup', '/proc/self/cgroup'];
  for (const f of files) {
    try {
      if (fs.existsSync?.(f)) return String(fs.readFileSync(f, 'utf8')).slice(0, 8000);
      if (fs.readText) return String(fs.readText(f) ?? '').slice(0, 8000);
    } catch { /* continue */ }
  }
  return '';
}

function collectFacts({env = process.env, fs = null, dmi = null, cgroup = null} = {}) {
  const fileSystem = fs ?? {
    existsSync: p => { try { return fsSync.existsSync(p); } catch { return false; } },
    readFileSync: (p, enc) => fsSync.readFileSync(p, enc)
  };
  const dmiBag = dmi ?? {
    sys_vendor: readDmiDefault(fileSystem, 'sys_vendor'),
    product_name: readDmiDefault(fileSystem, 'product_name'),
    chassis_vendor: readDmiDefault(fileSystem, 'chassis_vendor'),
    board_vendor: readDmiDefault(fileSystem, 'board_vendor')
  };
  const cgroupText = cgroup ?? readCgroupDefault(fileSystem);
  const release = getEnv(env, 'LOCALSUTRA_OS_RELEASE') || (typeof process !== 'undefined' ? String(process.release ?? '') : '');
  const wsl = Boolean(getEnv(env, 'WSL_DISTRO_NAME') || /microsoft|wsl/i.test(release) || /microsoft/i.test(cgroupText));
  let container = false;
  try {
    container = Boolean(fileSystem.existsSync?.('/.dockerenv') || /docker|containerd|kubepods|libpod/i.test(cgroupText));
  } catch { container = /docker|containerd|kubepods/i.test(cgroupText); }
  const kubernetes = Boolean(getEnv(env, 'KUBERNETES_SERVICE_HOST') || /kubepods/i.test(cgroupText) || fileSystem.existsSync?.('/var/run/secrets/kubernetes.io'));
  return {env, dmi: dmiBag, cgroup: cgroupText, wsl, container, kubernetes};
}

function evidenceForProvider(facts, hint) {
  const hits = [];
  for (const t of hint.tests) {
    if (t.kind === 'env') {
      const v = getEnv(facts.env, t.key);
      if (v && t.re.test(v)) hits.push({source: `env:${t.key}`, excerpt: cleanText(v, 80), label: hint.label});
    } else if (t.kind === 'text') {
      for (const src of t.sources) {
        let text = '';
        if (src.startsWith('dmi.')) text = facts.dmi[src.slice(4)] ?? '';
        else if (src.startsWith('env.')) text = getEnv(facts.env, src.slice(4));
        else text = String(facts[src] ?? '');
        if (text && t.re.test(text)) hits.push({source: src, excerpt: cleanText(text, 80), label: hint.label});
      }
    }
  }
  return hits;
}

export function lookupGpuVram(instanceType, providerId) {
  if (!instanceType || typeof instanceType !== 'string') return null;
  const t = instanceType.trim();
  if (!t || t.length > 80) return null;
  const pid = providerId ? String(providerId).toLowerCase() : null;
  for (const row of GPU_INSTANCE_VRAM) {
    if (pid && row.provider !== pid) continue;
    if (row.match.test(t)) {
      return {provider: row.provider, family: row.family, instanceType: t, gpu: row.gpu, vramGB: row.vramGB, label: row.label};
    }
  }
  return null;
}

function parseRunpodVram(env) {
  const name = getEnv(env, 'RUNPOD_GPU_NAME');
  const m = /(\d+)\s*GB/i.exec(name);
  if (m) return {vramGB: Number(m[1]), label: 'runtime-reported', source: 'env:RUNPOD_GPU_NAME'};
  return null;
}

export function linkLocalAllowed(hostname) {
  return LINK_LOCAL.has(hostname.replace(/^\[|\]$/g, ''));
}

export function httpLinkLocalGet(hostname, pathName, {timeoutMs = 800, headers = {}} = {}) {
  if (!linkLocalAllowed(hostname)) return Promise.reject(new Error('Host is not an allowed link-local metadata address'));
  if (typeof pathName !== 'string' || !pathName.startsWith('/') || pathName.length > 256) return Promise.reject(new Error('Invalid metadata path'));
  const host = hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
  return new Promise((resolve, reject) => {
    const req = http.request({hostname: host.replace(/^\[|\]$/g, ''), port: 80, path: pathName, method: 'GET', timeout: timeoutMs, headers: {'User-Agent': 'localsutra-cloud/0.4', ...headers}}, res => {
      const chunks = [];
      let total = 0;
      res.on('data', c => { total += c.length; if (total > 65536) { req.destroy(); reject(new Error('Metadata response too large')); } else chunks.push(c); });
      res.on('end', () => resolve({status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers}));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Metadata request timed out')); });
    req.on('error', reject);
    req.end();
  });
}

export function httpLinkLocalPutToken(hostname, {timeoutMs = 800} = {}) {
  if (!linkLocalAllowed(hostname)) return Promise.reject(new Error('Host is not an allowed link-local metadata address'));
  const host = hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const req = http.request({hostname: host, port: 80, path: META_TOKEN_PATH, method: 'PUT', timeout: timeoutMs, headers: {'User-Agent': 'localsutra-cloud/0.4', 'X-aws-ec2-metadata-token-ttl-seconds': '60'}}, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Metadata token request timed out')); });
    req.on('error', reject);
    req.end();
  });
}

async function probeMetadata(fetchGet = httpLinkLocalGet, fetchPut = httpLinkLocalPutToken) {
  const hosts = ['169.254.169.254', 'fd00:ec2::254'];
  let imdsv1 = null;
  let roleHint = null;
  let instanceType = null;
  let zone = null;
  let errors = [];
  for (const host of hosts) {
    try {
      const v1 = await fetchGet(host, META_PATH);
      if (v1.status === 200 && v1.body) {
        imdsv1 = true;
        try {
          const typeRes = await fetchGet(host, `${META_PATH}instance-type`);
          if (typeRes.status === 200) instanceType = cleanText(typeRes.body, 80);
          const roleRes = await fetchGet(host, `${META_PATH}iam/info`);
          if (roleRes.status === 200 && /InstanceProfileArn|role/i.test(roleRes.body)) roleHint = 'instance-role-metadata-present';
        } catch (e) { errors.push(cleanText(e.message, 120)); }
        break;
      }
    } catch (e) { errors.push(cleanText(e.message, 120)); }
  }
  if (imdsv1 === null) {
    for (const host of hosts) {
      try {
        const tok = await fetchPut(host);
        if (tok.status === 200 && tok.body) {
          imdsv1 = false;
          const v2 = await fetchGet(host, META_PATH, {headers: {'X-aws-ec2-metadata-token': tok.body.trim()}});
          if (v2.status === 200) {
            const typeRes = await fetchGet(host, `${META_PATH}instance-type`, {headers: {'X-aws-ec2-metadata-token': tok.body.trim()}});
            if (typeRes.status === 200) instanceType = cleanText(typeRes.body, 80);
          }
          break;
        }
      } catch (e) { errors.push(cleanText(e.message, 120)); }
    }
  }
  return {
    checked: true,
    imdsv1Exposed: imdsv1,
    imdsv1Label: imdsv1 === null ? 'unknown' : imdsv1 ? 'runtime-reported' : 'structural',
    roleHint,
    instanceType,
    availabilityZone: zone,
    errors: errors.slice(0, 5),
    label: imdsv1 === true ? 'IMDSv1 responded without a session token (may allow SSRF metadata theft)' : imdsv1 === false ? 'Only IMDSv2 token path responded in this probe' : 'Metadata endpoint not reachable from this host'
  };
}

export async function detectCloud({env = process.env, fs = null, dmi = null, cgroup = null, metadata = false, fetchGet = httpLinkLocalGet, fetchPut = httpLinkLocalPutToken, now = () => new Date().toISOString()} = {}) {
  const facts = collectFacts({env, fs, dmi, cgroup});
  const providers = [];
  for (const hint of PROVIDER_HINTS) {
    const evidence = evidenceForProvider(facts, hint);
    if (evidence.length) providers.push({id: hint.id, confidence: hint.label, evidence: evidence.slice(0, 8)});
  }
  if (getEnv(env, 'AWS_LAMBDA_FUNCTION_NAME')) {
    if (!providers.some(p => p.id === 'aws')) providers.push({id: 'aws', confidence: 'structural', evidence: [{source: 'env:AWS_LAMBDA_FUNCTION_NAME', excerpt: cleanText(getEnv(env, 'AWS_LAMBDA_FUNCTION_NAME'), 60), label: 'structural'}]});
    if (!providers.some(p => p.id === 'lambda')) providers.push({id: 'lambda', confidence: 'structural', evidence: [{source: 'env:AWS_LAMBDA_FUNCTION_NAME', excerpt: 'lambda', label: 'structural'}]});
  }
  let instanceType = getEnv(env, 'AWS_INSTANCE_TYPE') || getEnv(env, 'RUNPOD_GPU_TYPE') || getEnv(env, 'LAMBDA_INSTANCE_TYPE') || null;
  if (instanceType) instanceType = cleanText(instanceType, 80);
  const primary = providers[0]?.id ?? null;
  let gpu = lookupGpuVram(instanceType, primary);
  const runpod = parseRunpodVram(env);
  if (!gpu && runpod) gpu = {provider: 'runpod', family: 'pod', instanceType: instanceType ?? 'unknown', gpu: getEnv(env, 'RUNPOD_GPU_NAME') || 'unknown', vramGB: runpod.vramGB, label: runpod.label};
  let meta = {checked: false, imdsv1Exposed: null, label: 'not_requested'};
  if (metadata) {
    meta = await probeMetadata(fetchGet, fetchPut);
    if (meta.instanceType && !instanceType) instanceType = meta.instanceType;
    // AWS IMDS instance-type strings (g5.xlarge, …) must look up AWS rows even when the
    // host also looks like Azure/GCP (common on hosted CI runners).
    const gpuMeta = lookupGpuVram(instanceType, 'aws')
      || lookupGpuVram(instanceType, providers.find(p => p.id === 'aws')?.id)
      || lookupGpuVram(instanceType, providers[0]?.id)
      || lookupGpuVram(instanceType, null);
    if (gpuMeta) gpu = gpuMeta;
  }
  return {
    detectedAt: now(),
    facts: {wsl: facts.wsl, container: facts.container, kubernetes: facts.kubernetes, label: 'structural'},
    providers,
    instance: {
      type: instanceType,
      gpu: gpu ? {family: gpu.family, gpu: gpu.gpu, vramGB: gpu.vramGB, vramLabel: gpu.label, provider: gpu.provider} : {family: null, gpu: null, vramGB: null, vramLabel: 'unknown', provider: primary}
    },
    metadata: meta
  };
}

const IAC_EXT = new Set(['.tf', '.yml', '.yaml', '.json', '.bicep', '.sh']);
const IAC_NAMES = /^(?:docker-compose[^/]*|compose[^/]*|Chart\.yaml|values\.yaml|Dockerfile)$/i;
const isIacFile = rel => {
  const base = rel.split('/').pop() ?? '';
  if (IAC_NAMES.test(base)) return true;
  const ext = path.posix.extname(base).toLowerCase();
  if (IAC_EXT.has(ext)) return true;
  if (base.endsWith('.tf.json')) return true;
  return false;
};

function fp(ruleId, file, line, text) {
  return hash(`${ruleId}|${file}|${line}|${cleanText(text, 80)}`).slice(0, 12);
}

function iacFinding(ruleId, file, line, message, extra = {}) {
  const rule = RULE_BY_ID.get(ruleId);
  return {
    ruleId,
    severity: extra.severity ?? rule?.level ?? 'warning',
    file,
    line,
    column: extra.column ?? 1,
    message,
    fix: extra.fix ?? rule?.fix ?? '',
    fingerprint: extra.fingerprint ?? fp(ruleId, file, line, message),
    excerpt: cleanText(extra.excerpt ?? message, 120),
    label: 'structural'
  };
}

const SECRET_ENV = /(?:OPENAI|HF_|HUGGING|AWS_SECRET|API_KEY|DATABASE_URL|Bearer\s+[A-Za-z0-9._-]{8,})/i;
const LOOPBACK = ip => !ip || ip === '127.0.0.1' || /^127\.\d+\.\d+\.\d+$/.test(ip) || ip === 'localhost' || ip === '[::1]' || ip === '::1';

function scanIacContent(file, text) {
  const lines = text.split(/\r?\n/);
  const ext = path.posix.extname(file).toLowerCase();
  const base = file.split('/').pop() ?? '';
  const isYaml = ext === '.yml' || ext === '.yaml' || /docker-compose|compose/i.test(base);
  const isK8s = isYaml && /(?:^|\n)kind:\s*(?:Deployment|Pod|StatefulSet|Service|Ingress)/m.test(text);
  const isTf = ext === '.tf' || base.endsWith('.tf.json');
  const isCompose = /docker-compose|compose/i.test(base) || (isYaml && /services\s*:/.test(text));
  const isDockerfile = /^dockerfile$/i.test(base);
  const findings = [];
  let hasNetworkPolicy = /kind:\s*NetworkPolicy/i.test(text);
  let hasWorkload = /kind:\s*(?:Deployment|Pod|StatefulSet|DaemonSet)/i.test(text);
  const push = (ruleId, line, msg, extra) => findings.push(iacFinding(ruleId, file, line, msg, extra));

  lines.forEach((raw, i) => {
    const line = raw.slice(0, 4000);
    const n = i + 1;
    if (!line.trim()) return;

    if (isTf && /resource\s+"aws_lb"/.test(text) && /internal\s*=\s*false/.test(text) && [...AI_PORTS].some(p => new RegExp(`port\\s*=\\s*${p}\\b`).test(text))) {
      if (/resource\s+"aws_lb"/.test(line) || /port\s*=/.test(line)) push('LS-CLD-001', n, 'Terraform aws_lb is internet-facing with a common local-AI listener port.', {excerpt: line.trim()});
    }
    if (isYaml && /type:\s*LoadBalancer/i.test(line) && [...AI_PORTS].some(p => text.includes(`:${p}`) || text.includes(`port: ${p}`) || text.includes(`port: "${p}"`))) {
      push('LS-CLD-001', n, 'Kubernetes Service type LoadBalancer exposes a common local-AI port.', {excerpt: line.trim()});
    }
    if (/AWS::ElasticLoadBalancingV2::LoadBalancer/i.test(line) || /AWS::EC2::Instance/i.test(line)) {
      if (/Scheme:\s*internet-facing/i.test(text) && [...AI_PORTS].some(p => new RegExp(`:?${p}\\b`).test(text))) push('LS-CLD-001', n, 'CloudFormation load balancer or instance may be internet-facing on an AI port.', {excerpt: line.trim()});
    }

    if (isK8s && /privileged\s*:\s*true/i.test(line)) push('LS-CLD-003', n, 'Kubernetes securityContext privileged: true.', {excerpt: line.trim()});
    if (isK8s && /hostPID\s*:\s*true|hostNetwork\s*:\s*true/i.test(line)) push('LS-CLD-003', n, 'Kubernetes pod uses host PID or host network with GPU-style workload.', {excerpt: line.trim()});
    if (/nvidia\.com\/gpu|limits\.nvidia\.com\/gpu|--gpus\s+all/i.test(line) && /privileged\s*:\s*true|--privileged/i.test(text)) {
      push('LS-CLD-003', n, 'GPU workload combined with privileged mode.', {excerpt: line.trim()});
    }

    if (/hostPath\s*:/i.test(line) && /(?:model|weights|gguf|ollama|\.cache|safetensors)/i.test(text)) {
      push('LS-CLD-004', n, 'hostPath volume near model/weights paths.', {excerpt: line.trim()});
    }

    if ((/^\s*-\s*name:\s*/.test(line) || /^\s*[A-Z0-9_]+\s*=\s*/.test(line)) && SECRET_ENV.test(line) && !/secretKeyRef|valueFrom|_FILE\b/i.test(line)) {
      push('LS-CLD-005', n, 'Possible secret or API key in a plain environment entry.', {excerpt: '[redacted line]'});
    }

    if (isK8s && /nvidia\.com\/gpu|--gpus/i.test(text)) {
      const slice = lines.slice(Math.max(0, i - 15), i + 20).join('\n');
      if (!/limits\s*:/i.test(slice) && !/resources\s*:/i.test(slice)) push('LS-CLD-006', n, 'GPU workload fragment without resource limits nearby.', {excerpt: line.trim()});
    }

    if (/--privileged\b|privileged:\s*true/i.test(line)) push('LS-CLD-007', n, 'Docker or compose privileged mode.', {excerpt: line.trim()});

    if (/--gpus\s+all|--gpus=all/i.test(line) && (/--network\s+host|--net\s+host|network_mode:\s*host|hostNetwork:\s*true/i.test(text))) {
      push('LS-CLD-008', n, 'GPU all devices with host networking.', {excerpt: line.trim()});
    }
    if (isCompose && /network_mode:\s*host/i.test(line) && /(?:gpu|nvidia\.com\/gpu|capabilities:\s*\[gpu\])/i.test(text)) {
      push('LS-CLD-008', n, 'Compose service uses host networking with GPU reservations.', {excerpt: line.trim()});
    }

    const portPub = /(?:^|\s)(?:-p|--publish)\s+(\S+):(\d+)/i.exec(line) || (isCompose && /^\s*-\s*["']?([^"'\s]+):(\d{2,5}):\d+/.exec(line));
    if (portPub) {
      const host = portPub[1];
      const port = portPub[2];
      if (AI_PORTS.has(String(port)) && !LOOPBACK(host)) push('LS-CLD-009', n, `Port ${port} published on ${host || 'all interfaces'}.`, {excerpt: line.trim()});
    }
    if (isDockerfile && /^EXPOSE\s+(\d+)/i.test(line)) {
      const p = /^EXPOSE\s+(\d+)/i.exec(line)?.[1];
      if (p && AI_PORTS.has(p)) push('LS-CLD-009', n, `Dockerfile EXPOSE ${p} (defaults to all interfaces when published).`, {excerpt: line.trim(), severity: 'note'});
    }
  });

  if (isK8s && hasWorkload && !hasNetworkPolicy && !file.includes('networkpolicy')) {
    push('LS-CLD-002', 1, 'Kubernetes manifests include workloads but no NetworkPolicy in this file.', {excerpt: base});
  }
  return findings;
}

export async function scanIaC(root, opts = {}) {
  const maxFiles = opts.maxFiles ?? 800;
  const maxFileBytes = opts.maxFileBytes ?? MAX_FILE;
  const readFile = opts.readFile;
  const counters = {symlink: 0, unreadable: 0, limit: 0, skipped: 0};
  let files;
  if (opts.files) {
    files = opts.files.filter(Boolean).map(normRel).filter(Boolean).filter(isIacFile);
  } else {
    const all = await walkRoot(root, maxFiles * 4, counters);
    files = all.map(normRel).filter(Boolean).filter(isIacFile).slice(0, maxFiles);
  }
  const findings = [];
  let scanned = 0;
  for (const rel of files) {
    let text;
    if (readFile) {
      try { text = await readFile(rel, path.join(root, rel)); } catch { counters.unreadable += 1; continue; }
      if (text == null) { counters.unreadable += 1; continue; }
      text = String(text);
    } else {
      const got = await readTextFile(path.join(root, rel), maxFileBytes);
      if (got.skip) { counters[got.skip === 'symlink' ? 'symlink' : got.skip === 'tooLarge' ? 'limit' : 'unreadable'] += 1; continue; }
      text = got.text;
    }
    if (Buffer.byteLength(text) > maxFileBytes) { counters.limit += 1; continue; }
    scanned += 1;
    findings.push(...scanIacContent(rel, text));
  }
  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  const bySeverity = {error: 0, warning: 0, note: 0};
  for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
  return {filesScanned: scanned, findings, summary: {findings: findings.length, bySeverity}, counters};
}

async function readTextFile(abs, maxFileBytes) {
  try {
    const st = await lstat(abs);
    if (st.isSymbolicLink()) return {skip: 'symlink'};
    if (!st.isFile() || st.size > maxFileBytes) return {skip: st.isFile() ? 'tooLarge' : 'unreadable'};
    const text = await readBounded(abs, maxFileBytes);
    return {text};
  } catch { return {skip: 'unreadable'}; }
}

export async function cloudReport({root = '.', metadata = false, env = process.env, fs = null, dmi = null, cgroup = null, fetchGet, fetchPut, iac = {}, now = () => new Date().toISOString()} = {}) {
  const detection = await detectCloud({env, fs, dmi, cgroup, metadata, fetchGet, fetchPut, now});
  const iacRoot = iac.root ?? root;
  const iacScan = await scanIaC(iacRoot, iac);
  return seal({
    schema: CLOUD_SCHEMA,
    version: VERSION,
    generatedAt: now(),
    inputs: {root: cleanText(String(root), 200), metadata: Boolean(metadata), iacRoot: cleanText(String(iacRoot), 200)},
    environment: detection.facts,
    providers: detection.providers,
    instance: detection.instance,
    metadata: detection.metadata,
    iac: iacScan,
    rules: CLOUD_RULES.map(({id, name, level, title}) => ({id, name, level, title})),
    limitations: [...LIMITATIONS]
  });
}

export function toMarkdownSummary(report) {
  const lines = [`# LocalSutra cloud / GPU host`, '', `Schema: ${report.schema}`, `Findings: ${report.iac?.summary?.findings ?? 0}`, ''];
  if (report.providers?.length) {
    lines.push('## Environment', report.providers.map(p => `- ${p.id} (${p.confidence})`).join('\n'), '');
  }
  if (report.instance?.gpu?.vramGB != null) lines.push(`GPU VRAM estimate: ${report.instance.gpu.vramGB} GB (${report.instance.gpu.vramLabel})`, '');
  if (report.metadata?.checked) lines.push(`Metadata: IMDSv1 exposed = ${report.metadata.imdsv1Exposed}`, report.metadata.label ?? '', '');
  for (const f of report.iac?.findings ?? []) lines.push(`- **${f.severity}** ${f.ruleId} ${f.file}:${f.line} — ${markdownSafe(f.message)}`);
  lines.push('', '_Static offline scan; not proof of safety._');
  return lines.join('\n');
}

export function meetsFailOn(report, level = 'error') {
  if (level === 'none') return false;
  const counts = report.iac?.summary?.bySeverity ?? {};
  if (level === 'warning') return (counts.error ?? 0) + (counts.warning ?? 0) > 0;
  return (counts.error ?? 0) > 0;
}