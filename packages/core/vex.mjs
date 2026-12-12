// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Minimal OpenVEX-shaped export from a localsutra.advisories.v1 report.

import {seal} from './util.mjs';
import {formatNoKnownIssue, assertIntelWording} from './intel-trust.mjs';

const ADVISORIES_SCHEMA = 'localsutra.advisories.v1';
const VEX_SCHEMA = 'localsutra.vex.v1';

function isoNow(clock = () => new Date()) {
  const d = clock();
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) throw new Error('clock must return a valid Date');
  return d.toISOString();
}

function vexStatus(finding) {
  const s = finding?.status ?? finding?.vexStatus;
  if (s === 'not_affected' || s === 'fixed' || s === 'unaffected') return 'not_affected';
  if (s === 'under_investigation') return 'under_investigation';
  return 'affected';
}

/**
 * @param {object} advisoriesReport sealed or plain localsutra.advisories.v1
 * @param {{clock?: () => Date, productId?: string}} [opts]
 * @returns {object} sealed localsutra.vex.v1 minimal document
 */
export function toVex(advisoriesReport, opts = {}) {
  if (!advisoriesReport || typeof advisoriesReport !== 'object') throw new Error('advisoriesReport is required');
  if (advisoriesReport.schema !== ADVISORIES_SCHEMA) throw new Error(`expected schema ${ADVISORIES_SCHEMA}`);
  const findings = Array.isArray(advisoriesReport.findings) ? advisoriesReport.findings : [];
  const bundleDate = advisoriesReport.bundleDate ?? advisoriesReport.bundle?.generatedAt ?? null;
  const limitations = [
    'VEX reflects advisory matches in the LocalSutra bundle only, not live NVD/OSV feeds.',
    bundleDate ? formatNoKnownIssue(bundleDate) : 'bundle date unknown; VEX may be stale',
    'Statuses are derived from LocalSutra findings, not a vendor attestation.'
  ];
  for (const lim of limitations) assertIntelWording(lim, 'limitations');

  const statements = findings.map(f => {
    const name = f.id ?? f.cve ?? f.advisoryId;
    if (!name) throw new Error('finding without id');
    const sources = Array.isArray(f.sources) ? f.sources : [];
    return {
      vulnerability: {name},
      timestamp: f.matchedAt ?? isoNow(opts.clock),
      status: vexStatus(f),
      statusNotes: f.summary ?? f.title ?? null,
      source: sources.map(s => (typeof s === 'string' ? {url: s} : s)).filter(s => s && typeof s.url === 'string')
    };
  });

  const product = opts.productId ?? advisoriesReport.productId ?? 'pkg:generic/localsutra-intel-stack';

  const doc = {
    schema: VEX_SCHEMA,
    specVersion: '0.2.0',
    metadata: {
      id: `localsutra-vex-${bundleDate ?? 'unknown'}`,
      author: 'LocalSutra Intel',
      timestamp: isoNow(opts.clock),
      tool: {name: 'localsutra-ai', version: advisoriesReport.toolVersion ?? 'unknown'}
    },
    product,
    bundleDate: bundleDate ?? 'unknown',
    statements,
    limitations
  };
  assertIntelWording(JSON.stringify(doc), 'vex document');
  return seal(doc);
}

export {VEX_SCHEMA, ADVISORIES_SCHEMA};