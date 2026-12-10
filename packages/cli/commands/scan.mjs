// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {stat, mkdir, writeFile} from 'node:fs/promises';
import {scanRepo, toSarif, toJunit, toMarkdownSummary, meetsFailOn} from '../../core/scan.mjs';

async function writeOut(file, body, force) {
  const dest = path.resolve(file);
  await mkdir(path.dirname(dest), {recursive: true});
  try { await writeFile(dest, body, {flag: force ? 'w' : 'wx'}); }
  catch (e) { if (e.code === 'EEXIST') throw new Error(`Refusing to overwrite ${dest}. Pass --force.`); throw e; }
}

export default {
  name: 'scan',
  bool: [],
  value: ['path', 'changed-since', 'sarif', 'junit', 'summary-md', 'fail-on'],
  help: '  scan      [--path DIR] [--changed-since REF] [--sarif FILE] [--junit FILE] [--summary-md FILE] [--fail-on error|warning|none]\n            offline repository scan: exposed servers, committed secrets, unsafe Modelfiles, pickle loads, agent configs (exit 1 at/above --fail-on, default error)',
  async run(o, h) {
    const failOn = o['fail-on'] ?? 'error';
    if (!['error', 'warning', 'none'].includes(failOn)) throw new h.UsageError('--fail-on must be error, warning or none');
    const root = path.resolve(o.path ?? '.');
    let st;
    try { st = await stat(root); } catch { throw new h.UsageError('--path must be an existing directory'); }
    if (!st.isDirectory()) throw new h.UsageError('--path must be an existing directory');
    let report;
    try { report = await scanRepo({root, changedSince: o['changed-since']}); }
    catch (e) { if (/changedSince/.test(e.message)) throw new h.UsageError(e.message); throw e; }
    const force = Boolean(o.force);
    if (o.sarif) await writeOut(o.sarif, JSON.stringify(toSarif(report), null, 2) + '\n', force);
    if (o.junit) await writeOut(o.junit, toJunit(report), force);
    if (o['summary-md']) await writeOut(o['summary-md'], toMarkdownSummary(report), force);
    if (meetsFailOn(report, failOn)) process.exitCode = 1;
    if (o.quiet) {
      console.log(`localsutra scan: ${report.summary.findings} finding(s) (${report.summary.bySeverity.error} error, ${report.summary.bySeverity.warning} warning) in ${report.summary.filesScanned} file(s)`);
      return undefined;
    }
    return report;
  }
};
