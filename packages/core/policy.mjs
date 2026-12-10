// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {assert, seal, hash, canonical, cleanText} from './util.mjs';

// localsutra-policy.json: a developer-machine gate for MDM and CI. Strict validation, no dependencies.
export const POLICY_SCHEMA = 'localsutra.policy.v1';
export const POLICYCHECK_SCHEMA = 'localsutra.policycheck.v1';

const KEYS = ['schema', 'name', 'allowedModels', 'minVersions', 'noExposedPorts', 'forbidAddresses', 'noSecrets', 'minRamGB', 'requireGpu', 'strictVersions'];
const isPlain = x => x !== null && typeof x === 'object' && !Array.isArray(x);

// ---------- versions ----------

const VERSION_RE = /^v?(\d{1,9})(?:\.(\d{1,9}))?(?:\.(\d{1,9}))?(?:\.(\d{1,9}))?(?:-([0-9A-Za-z.-]{1,32}))?(?:\+[0-9A-Za-z.-]{1,32})?$/;

export function parseVersion(text) {
  if (typeof text !== 'string' || text.length > 64) return null;
  const m = VERSION_RE.exec(text.trim());
  if (!m) return null;
  return {nums: [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0), Number(m[4] ?? 0)], pre: m[5] ?? null};
}

// -1, 0, 1, or 'unknown' when either side is not a numeric version. A pre-release sorts below its release.
export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return 'unknown';
  for (let i = 0; i < 4; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}

// ---------- globs ----------

// `*` and `?` only. Iterative matcher with a single backtrack point, so hostile patterns cannot blow up.
export function globMatch(pattern, text) {
  let p = 0, t = 0, star = -1, mark = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) { p++; t++; }
    else if (p < pattern.length && pattern[p] === '*') { star = p++; mark = t; }
    else if (star !== -1) { p = star + 1; t = ++mark; }
    else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

// ---------- validation ----------

const TOOL_ALIASES = {'llama.cpp': 'llama-server', llama: 'llama-server', llamacpp: 'llama-server', 'llama-server': 'llama-server', ollama: 'ollama'};
const canonicalTool = name => TOOL_ALIASES[name.toLowerCase()] ?? name.toLowerCase();

export function validatePolicy(input) {
  assert(isPlain(input), 'Policy must be a JSON object');
  const keys = Object.keys(input);
  assert(keys.length <= 20, 'Policy has too many keys');
  for (const k of keys) assert(KEYS.includes(k), `Unknown policy key: ${cleanText(k, 40)}`);
  assert(input.schema === POLICY_SCHEMA, `Policy schema must be ${POLICY_SCHEMA}`);
  const p = {schema: POLICY_SCHEMA};
  if (input.name !== undefined) { assert(typeof input.name === 'string' && input.name.length <= 80, 'name must be a string up to 80 characters'); p.name = cleanText(input.name, 80); }
  if (input.allowedModels !== undefined) {
    const a = input.allowedModels;
    assert(Array.isArray(a) && a.length >= 1 && a.length <= 200, 'allowedModels must be an array of 1..200 patterns');
    for (const g of a) assert(typeof g === 'string' && g.length >= 1 && g.length <= 200 && /^[A-Za-z0-9._:/@+*?-]+$/.test(g), 'allowedModels entries must be 1..200 characters of letters, digits and . _ : / @ + * ? -');
    p.allowedModels = [...a];
  }
  if (input.minVersions !== undefined) {
    const m = input.minVersions;
    assert(isPlain(m) && Object.keys(m).length >= 1 && Object.keys(m).length <= 50, 'minVersions must be an object of 1..50 tools');
    p.minVersions = {};
    for (const [tool, v] of Object.entries(m)) {
      assert(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(tool), `minVersions tool name is not valid: ${cleanText(tool, 40)}`);
      assert(parseVersion(v), `minVersions.${tool} must be a numeric version such as 0.17.1`);
      p.minVersions[tool] = v.trim();
    }
  }
  for (const flag of ['noExposedPorts', 'noSecrets', 'requireGpu', 'strictVersions']) {
    if (input[flag] !== undefined) { assert(typeof input[flag] === 'boolean', `${flag} must be true or false`); p[flag] = input[flag]; }
  }
  if (input.forbidAddresses !== undefined) {
    const a = input.forbidAddresses;
    assert(Array.isArray(a) && a.length >= 1 && a.length <= 50, 'forbidAddresses must be an array of 1..50 addresses');
    for (const x of a) assert(typeof x === 'string' && x.length >= 1 && x.length <= 64 && /^[0-9A-Fa-f:.[\]*]+$/.test(x), 'forbidAddresses entries must be IP address text such as 0.0.0.0 or ::');
    p.forbidAddresses = [...a];
  }
  if (input.minRamGB !== undefined) {
    assert(typeof input.minRamGB === 'number' && Number.isFinite(input.minRamGB) && input.minRamGB >= 0 && input.minRamGB <= 16384, 'minRamGB must be a number 0..16384');
    p.minRamGB = input.minRamGB;
  }
  return p;
}

// ---------- facts ----------

const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|\[::1\]|localhost)$/i;
const normAddr = a => {
  const s = String(a).trim().toLowerCase();
  const bare = s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1) : s;
  return bare === '0:0:0:0:0:0:0:0' ? '::' : bare;
};
const SECRET_RE = /secret|credential|token|api[-_ ]?key|password|private[-_ ]?key/i;

export function normalizeListeners(exposure) {
  let list = null;
  if (Array.isArray(exposure)) list = exposure;
  else if (isPlain(exposure)) list = [exposure.listeners, exposure.ports, exposure.sockets].find(Array.isArray) ?? null;
  if (!list) return null;
  return list.slice(0, 500).filter(isPlain).map(x => {
    const raw = x.address ?? x.host ?? x.bind ?? x.localAddress;
    const port = Number.isInteger(x.port) && x.port >= 0 && x.port <= 65535 ? x.port : null;
    return {address: typeof raw === 'string' && raw.trim() && raw.length <= 64 ? normAddr(raw) : null, port, service: cleanText(x.service ?? x.name ?? x.process ?? 'unknown', 40)};
  });
}

function secretFindings(scan) {
  const list = Array.isArray(scan?.findings) ? scan.findings.slice(0, 20000) : null;
  if (!list) return null;
  return list.filter(isPlain).filter(f => [f.category, f.kind, f.type, f.rule, f.ruleId, f.id, f.title].some(v => typeof v === 'string' && SECRET_RE.test(v)));
}

function presentTools(facts) {
  const t = facts.hardware?.profile?.tools ?? {};
  const set = new Map();
  if (t.ollama === true) set.set('ollama', true);
  if (t.llamaServer === true) set.set('llama-server', true);
  const runtimes = Array.isArray(facts.runtime) ? facts.runtime : facts.runtime ? [facts.runtime] : [];
  const versions = new Map();
  for (const r of runtimes) {
    if (!isPlain(r) || typeof r.runtime !== 'string') continue;
    const name = canonicalTool(r.runtime);
    if (r.status === 'responding') set.set(name, true);
    if (typeof r.version === 'string') versions.set(name, r.version);
  }
  for (const [k, v] of Object.entries(isPlain(facts.versions) ? facts.versions : {})) if (typeof v === 'string') versions.set(canonicalTool(k), v);
  return {present: set, versions, known: Boolean(facts.hardware || runtimes.length)};
}

// ---------- evaluation ----------

export function evaluatePolicyDetailed(policy, facts = {}) {
  const pol = validatePolicy(policy);
  const violations = [], evaluated = [], notEvaluated = [];
  const violate = (rule, evidence, fix) => violations.push({rule, evidence: cleanText(evidence, 300), fix: cleanText(fix, 300)});
  const skip = (rule, reason) => notEvaluated.push({rule, reason});
  const runtimes = Array.isArray(facts.runtime) ? facts.runtime : facts.runtime ? [facts.runtime] : [];

  if (pol.allowedModels) {
    const names = runtimes.flatMap(r => (Array.isArray(r?.models) ? r.models : []).map(m => (typeof m === 'string' ? m : m?.name))).filter(n => typeof n === 'string').slice(0, 500);
    if (!runtimes.length) skip('models.allowed', 'No runtime report was supplied, so installed models are unknown');
    else {
      evaluated.push('models.allowed');
      const ok = n => pol.allowedModels.some(g => globMatch(g, n) || globMatch(g, n.replace(/:[^:/]*$/, '')));
      for (const n of [...new Set(names)].filter(n => !ok(n)).slice(0, 50)) violate('models.allowed', `Installed model "${n}" matches none of the ${pol.allowedModels.length} allowed patterns`, 'Remove the model, or add a pattern for it to allowedModels after review');
    }
  }

  if (pol.minVersions) {
    const t = presentTools(facts);
    for (const [tool, min] of Object.entries(pol.minVersions)) {
      const rule = `versions.min.${tool}`, name = canonicalTool(tool);
      if (!t.known) { skip(rule, 'No hardware or runtime report was supplied, so the installed tools are unknown'); continue; }
      if (!t.present.get(name)) { evaluated.push(rule); continue; }
      const have = t.versions.get(name);
      const cmp = have === undefined ? 'unknown' : compareVersions(have, min);
      evaluated.push(rule);
      if (cmp === 'unknown') {
        if (pol.strictVersions) violate(rule, `${tool} is present but its version is unknown (required >= ${min}); strictVersions is on`, `Supply a runtime report that includes the version, or upgrade ${tool} to ${min} or newer`);
        else skip(rule, `${tool} is present but its version is unknown; strictVersions is off, so this is not a violation`);
      } else if (cmp < 0) violate(rule, `${tool} version ${have} is older than the required ${min}`, `Upgrade ${tool} to ${min} or newer`);
    }
  }

  const listeners = normalizeListeners(facts.exposure);
  const exposedOf = l => l.address !== null && !LOOPBACK.test(l.address);
  const describe = l => `${l.service} on ${l.address}${l.port === null ? '' : ':' + l.port}`;
  if (pol.noExposedPorts) {
    if (!listeners) skip('ports.no_exposed', 'No exposure information was supplied');
    else {
      evaluated.push('ports.no_exposed');
      for (const l of listeners.filter(exposedOf).slice(0, 50)) violate('ports.no_exposed', `Listener ${describe(l)} is reachable beyond loopback`, 'Bind the service to 127.0.0.1 (for Ollama set OLLAMA_HOST=127.0.0.1) and restart it');
      const blind = listeners.filter(l => l.address === null).length;
      if (blind) skip('ports.no_exposed', `${blind} listener entries had no address and were not judged`);
    }
  }
  if (pol.forbidAddresses) {
    if (!listeners) skip('addresses.forbidden', 'No exposure information was supplied');
    else {
      evaluated.push('addresses.forbidden');
      const bad = new Set(pol.forbidAddresses.map(normAddr));
      for (const l of listeners.filter(x => x.address !== null && bad.has(x.address)).slice(0, 50)) violate('addresses.forbidden', `Listener ${describe(l)} is bound to a forbidden address`, `Bind it to 127.0.0.1 or another address that is not in forbidAddresses`);
    }
  }

  if (pol.noSecrets) {
    const found = secretFindings(facts.scan);
    if (!found) skip('secrets.none', 'No scan report was supplied');
    else {
      evaluated.push('secrets.none');
      if (found.length) {
        const ex = found.slice(0, 5).map(f => `${cleanText(f.ruleId ?? f.rule ?? f.id ?? f.type ?? f.kind ?? 'finding', 40)} in ${cleanText(f.file ?? f.path ?? f.location ?? 'unknown file', 80)}`).join('; ');
        violate('secrets.none', `${found.length} secret finding${found.length === 1 ? '' : 's'} in the scan report (values are never copied here): ${ex}`, 'Remove the secret, rotate it (a committed secret counts as leaked), and load it from the environment or a secret store');
      }
    }
  }

  const p = facts.hardware?.profile;
  if (pol.minRamGB !== undefined) {
    if (!p || !Number.isFinite(p.ramBytes)) skip('hardware.min_ram', 'No hardware profile was supplied');
    else {
      evaluated.push('hardware.min_ram');
      const gb = p.ramBytes / 1e9;
      if (gb < pol.minRamGB) violate('hardware.min_ram', `Installed RAM is ${gb.toFixed(1)} GB (profile, measured by node:os), below the required ${pol.minRamGB} GB`, 'Use a machine with more memory or lower the policy minimum');
    }
  }
  if (pol.requireGpu) {
    if (!p) skip('hardware.require_gpu', 'No hardware profile was supplied');
    else {
      evaluated.push('hardware.require_gpu');
      const detected = p.gpu?.status === 'detected' || (Array.isArray(p.gpu?.devices) && p.gpu.devices.length > 0);
      if (!detected) violate('hardware.require_gpu', `No GPU was detected (status ${cleanText(p.gpu?.status ?? 'unknown', 20)}). Detection is not complete for every vendor, so "unknown" is treated as not proven`, 'Run the profile on a machine with a detectable GPU, or remove requireGpu');
    }
  }
  return {violations, evaluated, notEvaluated};
}

export function evaluatePolicy(policy, facts) { return evaluatePolicyDetailed(policy, facts).violations; }

export function policyCheckReport({policy, facts, inputs = {}}) {
  const pol = validatePolicy(policy);
  const {violations, evaluated, notEvaluated} = evaluatePolicyDetailed(pol, facts);
  const verdict = violations.length ? 'FAIL' : notEvaluated.length ? 'PASS_WITH_GAPS' : 'PASS';
  return seal({
    schema: POLICYCHECK_SCHEMA, verdict,
    policy: {name: pol.name ?? 'unnamed', sha256: hash(canonical(pol)), rules: pol},
    inputs, violations, evaluated, notEvaluated,
    exitCode: violations.length ? 1 : 0,
    limitations: [
      'A seal detects change after sealing. It does not prove who made a report or that the machine was honest.',
      'Only rules with matching facts are evaluated. Rules without facts are listed under notEvaluated, never passed silently.',
      'A version that cannot be read is "unknown". It fails only when the policy sets strictVersions.',
      'Exposure and scan facts come from separate reports. This check does not scan the network or the disk itself.',
      'Secret findings are counted and located. Secret values are never copied into this report.'
    ]
  });
}
