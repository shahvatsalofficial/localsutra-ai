// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Intel trust: prohibited wording, maturity labels, bundle-dated negation phrasing.

export const MATURITY_LABELS = Object.freeze(['experimental', 'tested', 'trusted']);

const PROHIBITED = /\b(secure|safe|safely|security guarantee)\b/gi;
const CVE_RE = /CVE-\d{4}-\d{4,}/g;

/** User-facing negation when no advisory matched (never "safe" / "secure"). */
export function formatNoKnownIssue(bundleDate) {
  if (bundleDate == null || bundleDate === '') throw new Error('bundleDate is required for intel negation wording');
  const d = typeof bundleDate === 'string' ? bundleDate.trim() : String(bundleDate);
  if (!d) throw new Error('bundleDate is required for intel negation wording');
  return `no known issue in bundle dated ${d}`;
}

/** Returns prohibited terms found in text (empty array if clean). */
export function findProhibitedIntelWording(text) {
  if (typeof text !== 'string' || text === '') return [];
  const hits = [];
  for (const m of text.matchAll(PROHIBITED)) {
    hits.push({term: m[1], index: m.index});
  }
  return hits;
}

export function assertIntelWording(text, where = 'text') {
  const bad = findProhibitedIntelWording(text);
  if (bad.length) {
    const terms = [...new Set(bad.map(b => b.term.toLowerCase()))].join(', ');
    throw new Error(`Prohibited intel wording in ${where}: ${terms}`);
  }
}

export function assertMaturity(label) {
  if (!MATURITY_LABELS.includes(label)) throw new Error(`maturity must be one of: ${MATURITY_LABELS.join(', ')}`);
}

export function collectCveIds(text) {
  if (typeof text !== 'string') return [];
  return [...new Set((text.match(CVE_RE) ?? []).map(s => s.toUpperCase()))];
}