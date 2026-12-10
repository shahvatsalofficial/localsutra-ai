// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
//
// Model sanity check against a LOCAL runtime. Sanity, not a benchmark and not a quality score.
// Prompts and outputs are never stored: only hashes and pass/fail results. Output fingerprints used to compare two models live in memory only.
import {fileURLToPath} from 'node:url';
import {assert, seal, hash, number, cleanText, safeUrl, loadJSON} from './util.mjs';
import {classifyFailure} from './runtime.mjs';

export const SANITY_SCHEMA = 'localsutra.sanity.v1';
export const SANITY_NOTICE = 'Sanity check, not a benchmark and not a quality score. It only checks a few fixed expected properties on tiny prompts.';
export const DEFAULT_PROMPTS = fileURLToPath(new URL('../../fixtures/sanity/prompts.json', import.meta.url));
const PROPERTIES = new Set(['english', 'json_object', 'json_array', 'max_words', 'stops', 'no_repetition_loop', 'contains', 'stop_token']);
const NUM_PREDICT = 64, MAX_BODY = 300000;

// ------------------------------------------------------------ property checks (pure)

export function repeatedNgramRatio(text, n = 3) {
  const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < n + 3) return 0;
  const grams = [];
  for (let i = 0; i + n <= words.length; i++) grams.push(words.slice(i, i + n).join(' '));
  return 1 - new Set(grams).size / grams.length;
}

const words = t => String(t).trim().split(/\s+/).filter(Boolean);
const stripFence = t => String(t).trim().replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/, '').trim();

export function evaluateProperty(prompt, out) {
  const {text, evalCount, doneReason} = out, p = prompt.params ?? {};
  switch (prompt.property) {
    case 'english': {
      const letters = text.match(/\p{L}/gu) ?? [];
      const latin = letters.filter(c => /\p{Script=Latin}/u.test(c)).length;
      return letters.length >= 3 && latin / letters.length >= 0.9;
    }
    case 'json_object': {
      try { const j = JSON.parse(stripFence(text)); return Boolean(j) && typeof j === 'object' && !Array.isArray(j) && (!p.key || Object.hasOwn(j, p.key)); } catch { return false; }
    }
    case 'json_array': {
      try { const j = JSON.parse(stripFence(text)); return Array.isArray(j) && (p.length === undefined || j.length === p.length); } catch { return false; }
    }
    case 'max_words': return words(text).length >= 1 && words(text).length <= p.maxWords && (evalCount === null || evalCount <= p.maxTokens);
    case 'stops': return (doneReason === 'stop' || (doneReason === null && evalCount !== null && evalCount < NUM_PREDICT)) && text.trim().length > 0;
    case 'no_repetition_loop': return text.trim().length > 0 && repeatedNgramRatio(text) <= 0.5 && doneReason !== 'length';
    case 'contains': return text.includes(p.text) && (p.maxWords === undefined || words(text).length <= p.maxWords);
    default: return !text.includes(p.stop) && (p.absent ?? []).every(w => !text.includes(w));
  }
}

export const normalise = t => String(t).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
const wordSet = t => new Set(normalise(t).split(' ').filter(Boolean));
function jaccard(a, b) {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// ------------------------------------------------------------ chat template check (pure)

const FAMILIES = [
  {id: 'llama3', detect: '<|start_header_id|>', required: ['<|start_header_id|>', '<|end_header_id|>', '<|eot_id|>'], opener: '<|start_header_id|>assistant<|end_header_id|>', pairs: [['<|start_header_id|>', '<|end_header_id|>', 0]]},
  {id: 'gemma', detect: '<start_of_turn>', required: ['<start_of_turn>', '<end_of_turn>'], opener: '<start_of_turn>model', pairs: [['<start_of_turn>', '<end_of_turn>', 1]]},
  {id: 'chatml', detect: '<|im_start|>', required: ['<|im_start|>', '<|im_end|>'], opener: '<|im_start|>assistant', pairs: [['<|im_start|>', '<|im_end|>', 1]]},
  {id: 'mistral', detect: '[INST]', required: ['[INST]', '[/INST]'], opener: '[/INST]', pairs: [['[INST]', '[/INST]', 0]]}
];
const count = (s, needle) => (needle ? s.split(needle).length - 1 : 0);

export function checkTemplate({chatTemplate, tokenizer} = {}) {
  const checks = [];
  const add = (id, status, detail) => checks.push({id, status, detail});
  const tpl = typeof chatTemplate === 'string' ? chatTemplate.slice(0, 100000) : '';
  add('template_present', tpl.trim() ? 'pass' : 'fail', tpl.trim() ? 'A chat template string is present.' : 'No chat template string was found in the model information.');
  let family = null;
  if (tpl.trim()) {
    family = FAMILIES.find(f => tpl.includes(f.detect)) ?? null;
    if (!family) add('family_known', 'warn', 'No known role marker (chatml, llama3, gemma, mistral) found, so the markers cannot be checked.');
    else {
      add('family_known', 'pass', `Template looks like the ${family.id} family.`);
      const missing = family.required.filter(m => !tpl.includes(m));
      add('role_markers', missing.length ? 'fail' : 'pass', missing.length ? `Missing expected markers: ${missing.join(' ')}` : 'All expected role markers are present.');
      add('generation_prompt', tpl.includes(family.opener) ? 'pass' : 'fail', tpl.includes(family.opener) ? 'The assistant opener that starts the reply is present.' : `The assistant generation prompt (${family.opener}) is missing, so the model may not know it should answer.`);
      const bad = family.pairs.filter(([o, c, slack]) => { const d = count(tpl, o) - count(tpl, c); return d < 0 || d > slack; });
      add('markers_balanced', bad.length ? 'fail' : 'pass', bad.length ? `Start and end markers are unbalanced for ${bad.map(b => b[0]).join(' ')}.` : 'Start and end markers are balanced.');
    }
    const syntaxOk = count(tpl, '{{') === count(tpl, '}}') && count(tpl, '{%') === count(tpl, '%}');
    add('template_syntax_balanced', syntaxOk ? 'pass' : 'fail', syntaxOk ? 'Template tags are balanced.' : 'Template tags {{ }} or {% %} are unbalanced.');
  }
  if (!tokenizer || typeof tokenizer !== 'object') add('tokenizer_present', 'fail', 'No tokenizer information was found.');
  else {
    add('tokenizer_present', 'pass', 'Tokenizer information is present.');
    const size = Number.isSafeInteger(tokenizer.tokens) && tokenizer.tokens > 0 ? tokenizer.tokens : null;
    const valid = id => Number.isSafeInteger(id) && id >= 0 && (size === null || id < size);
    add('bos_id', valid(tokenizer.bos) ? 'pass' : 'warn', valid(tokenizer.bos) ? 'Beginning-of-sequence id is valid.' : 'No valid beginning-of-sequence id. Some model families do not use one.');
    add('eos_id', valid(tokenizer.eos) ? 'pass' : 'fail', valid(tokenizer.eos) ? 'End-of-sequence id is valid.' : 'End-of-sequence id is missing or outside the vocabulary, so generation may never stop.');
  }
  const status = checks.some(c => c.status === 'fail') ? 'fail' : checks.some(c => c.status === 'warn') ? 'warn' : 'pass';
  return {status, family: family?.id ?? 'unknown', checks};
}

// ------------------------------------------------------------ runtime

async function boundedText(res) {
  const declared = Number(res.headers?.get?.('content-length') || 0);
  assert(!declared || declared <= MAX_BODY, 'Runtime response too large');
  const reader = res.body?.getReader?.();
  if (!reader) return typeof res.text === 'function' ? (await res.text()).slice(0, MAX_BODY) : '';
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      assert(size <= MAX_BODY, 'Runtime response too large');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}

async function generate(url, model, prompt, {fetchFn, timeoutMs, seed}) {
  const options = {temperature: 0, seed, num_predict: NUM_PREDICT};
  if (prompt.property === 'stop_token') options.stop = [prompt.params.stop];
  const res = await fetchFn(url, {method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: {'content-type': 'application/json'}, body: JSON.stringify({model, prompt: prompt.prompt, stream: false, options})});
  const body = await boundedText(res);
  assert(res.ok, `Local runtime returned HTTP ${res.status}`);
  let j;
  try { j = JSON.parse(body); } catch { throw new Error('Local runtime returned a non-JSON response'); }
  assert(j && typeof j === 'object' && typeof j.response === 'string' && j.done === true, 'Invalid response payload from local runtime');
  return {text: j.response.slice(0, 20000), evalCount: Number.isSafeInteger(j.eval_count) ? j.eval_count : null, doneReason: typeof j.done_reason === 'string' ? cleanText(j.done_reason, 20) : null};
}

export async function loadPrompts(file = DEFAULT_PROMPTS) {
  const j = await loadJSON(file, 200000);
  assert(j?.schema === 'localsutra.sanityprompts.v1' && Array.isArray(j.prompts) && j.prompts.length >= 1 && j.prompts.length <= 50, 'Invalid sanity prompt set');
  const seen = new Set();
  for (const p of j.prompts) {
    assert(p && typeof p.id === 'string' && /^[a-z0-9-]{1,40}$/.test(p.id) && !seen.has(p.id) && typeof p.prompt === 'string' && p.prompt.length > 0 && p.prompt.length <= 500 && PROPERTIES.has(p.property), 'Invalid sanity prompt entry');
    if (p.property === 'stop_token') assert(typeof p.params?.stop === 'string' && p.params.stop.length > 0 && p.params.stop.length <= 40, 'Invalid stop token prompt');
    seen.add(p.id);
  }
  return j.prompts;
}

async function templateStatus({model, modelFile, inspectFn}) {
  let info;
  try {
    if (modelFile && modelFile.endsWith('.json')) {
      info = await loadJSON(modelFile, 200000);
      assert(info?.schema === 'localsutra.sanitytemplate.v1', 'JSON model file must be a localsutra.sanitytemplate.v1 sample');
    } else {
      const inspect = inspectFn ?? (async target => (await import('./gguf.mjs')).inspectModel(target));
      info = await inspect(modelFile ?? `ollama:${model}`);
    }
  } catch (e) {
    return {status: 'not_run', family: 'unknown', checks: [], reason: cleanText(e?.message ?? 'Model file could not be inspected', 200)};
  }
  return checkTemplate({chatTemplate: info?.chatTemplate, tokenizer: info?.tokenizer});
}

async function runModel({model, modelFile, url, prompts, fetchFn, timeoutMs, seed, inspectFn, skipRuntime}) {
  const template = await templateStatus({model, modelFile, inspectFn});
  const mem = new Map();
  const out = {model: cleanText(model ?? 'template-only', 120), modelFile: modelFile ? cleanText(modelFile.split(/[\\/]/).pop(), 80) : null, template};
  if (skipRuntime) return {report: {...out, generation: {status: 'not_run', reason: 'Template-only mode: no runtime was contacted'}, results: [], passRate: null, determinism: null}, mem};
  const results = [], second = [];
  let failure = null;
  for (const [pass, sink] of [[1, results], [2, second]]) {
    for (const p of prompts) {
      if (failure) { if (pass === 1) sink.push({id: p.id, property: p.property, promptSha256: hash(p.prompt), status: 'not_run'}); continue; }
      try {
        const g = await generate(url, model, p, {fetchFn, timeoutMs, seed});
        if (pass === 1) {
          const passed = evaluateProperty(p, g);
          sink.push({id: p.id, property: p.property, promptSha256: hash(p.prompt), status: 'ran', passed, outputSha256: hash(g.text), evalTokens: g.evalCount, doneReason: g.doneReason});
          mem.set(p.id, {fp: normalise(g.text), words: wordSet(g.text)});
        } else sink.push({id: p.id, outputSha256: hash(g.text)});
      } catch (e) {
        failure = classifyFailure(e);
        if (pass === 1) sink.push({id: p.id, property: p.property, promptSha256: hash(p.prompt), status: 'error', failureCode: failure});
      }
    }
  }
  const ran = results.filter(r => r.status === 'ran');
  const passed = ran.filter(r => r.passed).length;
  const differing = failure ? [] : results.filter((r, i) => r.outputSha256 !== second[i]?.outputSha256).map(r => r.id);
  return {
    report: {
      ...out, generation: failure ? {status: 'error', failureCode: failure} : {status: 'ran'}, results,
      passRate: ran.length ? {value: passed / ran.length, passed, total: ran.length, label: 'measured'} : null,
      determinism: failure ? null : {status: differing.length ? 'nondeterministic' : 'deterministic', temperature: 0, seed, differingPromptIds: differing, comparedBy: 'sha256 of the two outputs (outputs are not stored)', label: 'measured'}
    },
    mem
  };
}

function compareModels(a, b) {
  const ids = a.report.results.filter(r => r.status === 'ran').map(r => r.id).filter(id => b.report.results.find(r => r.id === id && r.status === 'ran'));
  if (!ids.length || !a.report.passRate || !b.report.passRate) return {status: 'not_run', note: 'No prompt ran on both models, so no comparison was made.'};
  const get = (m, id) => m.report.results.find(r => r.id === id);
  const propertyAgree = ids.filter(id => get(a, id).passed === get(b, id).passed).length;
  const fpAgree = ids.filter(id => a.mem.get(id).fp === b.mem.get(id).fp).length;
  const overlap = ids.reduce((s, id) => s + jaccard(a.mem.get(id).words, b.mem.get(id).words), 0) / ids.length;
  return {
    status: 'ran', comparedPrompts: ids.length,
    passRateA: a.report.passRate.value, passRateB: b.report.passRate.value,
    passRateGapPoints: Math.round((a.report.passRate.value - b.report.passRate.value) * 1000) / 10,
    propertyAgreement: propertyAgree / ids.length, outputFingerprintAgreement: fpAgree / ids.length, meanWordOverlap: Math.round(overlap * 1000) / 1000,
    label: 'measured', note: 'This is not a quality score. It shows how often two models pass the same tiny property checks and how similar their short outputs are. Fingerprints and word sets were kept in memory only and are not stored.'
  };
}

export async function runSanity({model, compare, modelFile, compareFile, endpoint, allowPort = false, timeoutMs = 60000, seed = 42, fetchFn = fetch, inspectFn, promptsFile, templateOnly = false} = {}) {
  const name = m => { assert(typeof m === 'string' && m.trim() && m.length <= 120 && !/[\r\n]/.test(m), 'Installed model name required'); return m; };
  number(timeoutMs, 'timeoutMs', 200, 120000);
  number(seed, 'seed', 0, 2 ** 31 - 1);
  if (compare !== undefined) name(compare);
  if (templateOnly) assert(modelFile, 'Template-only mode needs --model-file');
  else name(model);
  assert(modelFile === undefined || (typeof modelFile === 'string' && modelFile.length <= 1000 && !modelFile.includes('\0')), 'Invalid model file path');
  const prompts = await loadPrompts(promptsFile);
  let url = null;
  if (!templateOnly) url = new URL('/api/generate', safeUrl(endpoint ?? 'http://127.0.0.1:11434/', {allowPort})).href;
  const base = {url, prompts, fetchFn, timeoutMs, seed, inspectFn, skipRuntime: templateOnly};
  const first = await runModel({...base, model: templateOnly ? undefined : model, modelFile});
  const second = compare === undefined ? null : await runModel({...base, model: compare, modelFile: compareFile});
  const reports = [first.report, ...(second ? [second.report] : [])];
  const comparison = second ? compareModels(first, second) : null;
  const bad = reports.some(r => r.template.status === 'fail' || r.generation.status === 'error');
  const warn = reports.some(r => r.template.status === 'warn' || r.template.status === 'not_run' || r.determinism?.status === 'nondeterministic' || (r.passRate && r.passRate.passed < r.passRate.total));
  return seal({
    schema: SANITY_SCHEMA, label: 'sanity, not a benchmark', notice: SANITY_NOTICE, mode: 'explicit_opt_in', endpoint: url, templateOnly,
    promptSetSha256: hash(prompts.map(p => [p.id, p.prompt, p.property, p.params])), promptCount: prompts.length, options: {temperature: 0, seed, numPredict: NUM_PREDICT},
    models: reports, comparison, verdict: bad ? 'sanity_fail' : warn ? 'sanity_warn' : 'sanity_pass',
    limitations: [
      'Sanity, not a benchmark. Passing does not mean a model is good and failing does not mean it is bad.',
      'Only hashes of prompts and outputs are stored. Output text is not stored.',
      'Properties are simple heuristics on tiny prompts (language, format, stop behaviour, repeat loops).',
      'Determinism is checked at temperature 0 with a fixed seed. Some runtimes are not deterministic across hardware.',
      'The chat template check only knows the chatml, llama3, gemma and mistral families.',
      'A loopback destination does not prove the external runtime has no network egress.'
    ]
  });
}
