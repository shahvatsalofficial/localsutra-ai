// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {readdir, writeFile, mkdir} from 'node:fs/promises';
import {fleetMerge, fleetToCsv, fleetToJson, MAX_REPORTS} from '../../core/fleet.mjs';

const MAX_FILE_BYTES = 1_000_000;

async function readReports(files, h) {
  const items = [];
  for (const file of files) {
    const name = path.basename(file);
    try { items.push({name, report: await h.loadJSON(file, MAX_FILE_BYTES)}); }
    catch (e) { items.push({name, readError: `Could not read: ${String(e.message).slice(0, 120)}`}); }
  }
  return items;
}

async function writeNew(file, text, force) {
  const dest = path.resolve(file);
  await mkdir(path.dirname(dest), {recursive: true});
  try { await writeFile(dest, text, {flag: force ? 'w' : 'wx'}); }
  catch (e) { if (e.code === 'EEXIST') throw new Error(`Refusing to overwrite ${dest}. Pass --force.`); throw e; }
}

export default {
  name: 'fleet',
  bool: [],
  value: ['dir', 'reports', 'model-params', 'model-bits', 'model-kv-bytes', 'model-context', 'csv', 'json-export', 'trust-unsealed'],
  help: '  fleet  --dir DIR | --reports FILE,FILE [--model-params B --model-bits N [--model-kv-bytes N] [--model-context N]] [--csv FILE] [--json-export FILE] [--trust-unsealed false]\n         merge sealed hardware reports from many machines (max 5000 files, 1 MB each, top level of DIR only); "which machines can run this model"',
  async run(o, h) {
    if ((o.dir === undefined) === (o.reports === undefined)) throw new h.UsageError('Pass exactly one of --dir DIR or --reports FILE,FILE');
    if (!['true', 'false', undefined].includes(o['trust-unsealed'])) throw new h.UsageError('--trust-unsealed must be true or false');
    const trustUnsealed = o['trust-unsealed'] === 'true';
    let files;
    if (o.dir !== undefined) {
      const dir = path.resolve(o.dir);
      let entries;
      try { entries = await readdir(dir, {withFileTypes: true}); }
      catch { throw new h.UsageError('--dir could not be read as a directory'); }
      files = entries.filter(e => e.isFile() && e.name.toLowerCase().endsWith('.json')).map(e => e.name).sort().map(n => path.join(dir, n));
    } else {
      files = String(o.reports).split(',').map(s => s.trim()).filter(Boolean);
      if (!files.length) throw new h.UsageError('--reports needs at least one file');
    }
    const overCap = Math.max(0, files.length - MAX_REPORTS);
    const items = await readReports(files.slice(0, MAX_REPORTS), h);
    let model = null;
    if (o['model-params'] !== undefined || o['model-bits'] !== undefined) {
      if (o['model-params'] === undefined || o['model-bits'] === undefined) throw new h.UsageError('--model-params and --model-bits go together');
      model = {id: `${o['model-params']}B-${o['model-bits']}bit`, parametersB: h.int(o, 'model-params', 0.001, 1000), bitsPerWeight: h.int(o, 'model-bits', 1, 32), contextTokens: h.int(o, 'model-context', 128, 262144, 4096)};
      if (o['model-kv-bytes'] !== undefined) model.kvBytesPerToken = h.int(o, 'model-kv-bytes', 0, 1e9);
    } else if (o['model-kv-bytes'] !== undefined || o['model-context'] !== undefined) throw new h.UsageError('--model-kv-bytes and --model-context need --model-params and --model-bits');

    const report = fleetMerge(items, {trustUnsealed, model, notRead: overCap});
    if (overCap) process.stderr.write(`LocalSutra: ${overCap} files over the ${MAX_REPORTS} file cap were not read.\n`);
    if (o.csv) await writeNew(o.csv, fleetToCsv(report), Boolean(o.force));
    if (o['json-export']) await writeNew(o['json-export'], fleetToJson(report), Boolean(o.force));
    return report;
  }
};
