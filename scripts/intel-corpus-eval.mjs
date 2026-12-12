// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Precision / recall on fixtures/intel/corpus (reference matcher until advisories.mjs ships).
//   node scripts/intel-corpus-eval.mjs [--corpus DIR] [--update-doc] [--json]

import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseBounded} from '../packages/core/util.mjs';
import {assertMaturity} from '../packages/core/intel-trust.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS_DIR = path.join(ROOT, 'fixtures', 'intel', 'corpus');
const DOC_PATH = path.join(ROOT, 'docs', 'intel-corpus.md');
const METRICS_START = '<!-- INTEL_CORPUS_METRICS:START -->';
const METRICS_END = '<!-- INTEL_CORPUS_METRICS:END -->';

function cmpSemver(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.+_-]/).filter(Boolean);
  const pb = String(b).replace(/^v/, '').split(/[.+_-]/).filter(Boolean);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = Number(pa[i]), nb = Number(pb[i]);
    const va = Number.isFinite(na) ? na : pa[i] ?? '';
    const vb = Number.isFinite(nb) ? nb : pb[i] ?? '';
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export function versionInRange(version, range) {
  if (!range || version == null) return false;
  const v = String(version);
  const r = String(range).trim();
  if (r.startsWith('<=')) return cmpSemver(v, r.slice(2).trim()) <= 0;
  if (r.startsWith('<')) return cmpSemver(v, r.slice(1).trim()) < 0;
  if (r.startsWith('>=')) return cmpSemver(v, r.slice(2).trim()) >= 0;
  if (r.startsWith('>')) return cmpSemver(v, r.slice(1).trim()) > 0;
  if (r.startsWith('=')) return cmpSemver(v, r.slice(1).trim()) === 0;
  return cmpSemver(v, r) === 0;
}

/** Corpus-only reference matcher (same rules as bundle-slice fixtures). Not used in production CLI. */
export function referenceMatchAdvisories(inventory, bundleSlice) {
  const comps = Array.isArray(inventory?.components) ? inventory.components : [];
  const rules = Array.isArray(bundleSlice?.advisories) ? bundleSlice.advisories : [];
  const findings = [];
  for (const adv of rules) {
    const comp = comps.find(c => c.name === adv.package || c.purl === adv.package);
    if (!comp) continue;
    if (adv.affectedRange && versionInRange(comp.version, adv.affectedRange)) {
      findings.push({
        id: adv.id,
        rule: adv.rule,
        package: adv.package,
        version: comp.version,
        status: 'affected',
        sources: adv.sources ?? []
      });
    }
  }
  return {schema: 'localsutra.advisories.v1', bundleDate: bundleSlice?.generatedAt ?? 'unknown', findings};
}

function findingKey(f) {
  return `${f.rule ?? ''}:${f.id ?? f.cve ?? ''}:${f.package ?? ''}`;
}

export function scoreCase(expected, actual) {
  const exp = Array.isArray(expected) ? expected : [];
  const act = Array.isArray(actual) ? actual : [];
  const expSet = new Set(exp.map(findingKey));
  const actSet = new Set(act.map(findingKey));
  let tp = 0;
  for (const k of expSet) if (actSet.has(k)) tp += 1;
  const fp = [...actSet].filter(k => !expSet.has(k)).length;
  const fn = [...expSet].filter(k => !actSet.has(k)).length;
  const precision = tp + fp === 0 ? (exp.length === 0 ? 1 : null) : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  return {tp, fp, fn, precision, recall};
}

export async function loadCorpusCase(caseDir) {
  const casePath = path.join(caseDir, 'case.json');
  const expectedPath = path.join(caseDir, 'expected-findings.json');
  const text = await readFile(casePath, 'utf8');
  const manifest = parseBounded(text, {maxString: 500000});
  const expectedRaw = parseBounded(await readFile(expectedPath, 'utf8'), {maxString: 500000});
  assertMaturity(manifest.maturity);
  const bundleText = await readFile(path.join(caseDir, manifest.bundleFile ?? 'bundle-slice.json'), 'utf8');
  const inventoryText = await readFile(path.join(caseDir, manifest.inventoryFile ?? 'inventory.json'), 'utf8');
  const bundleSlice = parseBounded(bundleText, {maxString: 500000});
  const inventory = parseBounded(inventoryText, {maxString: 500000});
  return {
    id: manifest.id,
    rule: manifest.rule,
    maturity: manifest.maturity,
    notice: manifest.notice,
    inventory,
    bundleSlice,
    expected: expectedRaw.findings ?? expectedRaw
  };
}

export async function evaluateCorpus({corpusDir = CORPUS_DIR, match = referenceMatchAdvisories} = {}) {
  const manifestPath = path.join(corpusDir, 'manifest.json');
  const manifest = parseBounded(await readFile(manifestPath, 'utf8'));
  const cases = [];
  const byRule = new Map();

  for (const id of manifest.cases) {
    const caseDir = path.join(corpusDir, id);
    const loaded = await loadCorpusCase(caseDir);
    const report = match(loaded.inventory, loaded.bundleSlice);
    const metrics = scoreCase(loaded.expected, report.findings);
    const row = {id: loaded.id, rule: loaded.rule, maturity: loaded.maturity, ...metrics};
    cases.push(row);
    const agg = byRule.get(loaded.rule) ?? {tp: 0, fp: 0, fn: 0};
    agg.tp += metrics.tp;
    agg.fp += metrics.fp;
    agg.fn += metrics.fn;
    byRule.set(loaded.rule, agg);
  }

  const perRule = [];
  for (const [rule, agg] of byRule.entries()) {
    const precision = agg.tp + agg.fp === 0 ? null : agg.tp / (agg.tp + agg.fp);
    const recall = agg.tp + agg.fn === 0 ? null : agg.tp / (agg.tp + agg.fn);
    perRule.push({rule, tp: agg.tp, fp: agg.fp, fn: agg.fn, precision, recall});
  }

  return {
    matcher: match === referenceMatchAdvisories ? 'reference' : 'custom',
    evaluatedAt: new Date().toISOString(),
    notice: manifest.notice,
    cases,
    perRule,
    limitations: [
      match === referenceMatchAdvisories
        ? 'Metrics use the corpus reference matcher (bundle-slice fixtures) in scripts/intel-corpus-eval.mjs. Production matching is packages/core/advisories.mjs against a full intel-advisories bundle.'
        : 'Metrics use a custom matcher supplied to evaluateCorpus.',
      'Corpus fixtures are labelled samples (notice on each case); they are not live machine captures unless stated.'
    ]
  };
}

export async function resolveProductionMatcher() {
  try {
    const {matchAdvisories, ADVISORY_BUNDLE_SCHEMA} = await import('../packages/core/advisories.mjs');
    if (typeof matchAdvisories !== 'function') return referenceMatchAdvisories;
    return (inventory, bundleSlice) => {
      if (bundleSlice?.schema === ADVISORY_BUNDLE_SCHEMA) return matchAdvisories(inventory, bundleSlice);
      return referenceMatchAdvisories(inventory, bundleSlice);
    };
  } catch {
    return referenceMatchAdvisories;
  }
}

function fmtPct(n) {
  if (n === null || n === undefined) return 'unknown';
  return `${(n * 100).toFixed(1)}%`;
}

export function formatMetricsMarkdown(result) {
  const lines = [
    METRICS_START,
    `Generated: ${result.evaluatedAt}`,
    `Matcher: \`${result.matcher}\``,
    '',
    '| Rule | TP | FP | FN | Precision | Recall |',
    '| --- | ---: | ---: | ---: | --- | --- |'
  ];
  for (const r of result.perRule.sort((a, b) => (a.rule < b.rule ? -1 : 1))) {
    lines.push(`| ${r.rule} | ${r.tp} | ${r.fp} | ${r.fn} | ${fmtPct(r.precision)} | ${fmtPct(r.recall)} |`);
  }
  lines.push('', '### Per case', '');
  for (const c of result.cases) {
    lines.push(`- **${c.id}** (${c.rule}, ${c.maturity}): precision ${fmtPct(c.precision)}, recall ${fmtPct(c.recall)}`);
  }
  lines.push('', ...result.limitations.map(l => `- ${l}`), METRICS_END);
  return lines.join('\n');
}

export async function updateCorpusDoc(result) {
  const md = await readFile(DOC_PATH, 'utf8');
  const block = formatMetricsMarkdown(result);
  let next;
  if (md.includes(METRICS_START) && md.includes(METRICS_END)) {
    next = md.replace(new RegExp(`${METRICS_START}[\\s\\S]*?${METRICS_END}`), block);
  } else {
    next = `${md.trim()}\n\n## Metrics\n\n${block}\n`;
  }
  await writeFile(DOC_PATH, next);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const args = process.argv.slice(2);
  const val = name => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
  const corpusDir = val('--corpus') ? path.resolve(val('--corpus')) : CORPUS_DIR;
  try {
    const matchFn = args.includes('--production-matcher')
      ? await resolveProductionMatcher()
      : referenceMatchAdvisories;
    const result = await evaluateCorpus({corpusDir, match: matchFn});
    if (args.includes('--update-doc')) await updateCorpusDoc(result);
    if (args.includes('--json')) console.log(JSON.stringify(result, null, 2));
    else console.log(formatMetricsMarkdown(result));
  } catch (e) {
    console.error(`intel-corpus-eval: ${e.message}`);
    process.exitCode = 1;
  }
}