// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Re-seals fixtures/intel/models-catalog.json and writes the detached SHA256SUMS.txt listing.
// "Signed" here means sealed + hash-listed. It is NOT a cryptographic signature.
//   node scripts/intel-bundle.mjs [--dir DIR] [--check] [--generated-at ISO]
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {seal, verifySeal, parseBounded} from '../packages/core/util.mjs';
import {validateCatalog} from '../packages/core/recommend.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CATALOG_FILE = 'models-catalog.json';
export const SUMS_FILE = 'SHA256SUMS.txt';

export async function buildBundle({dir = path.join(ROOT, 'fixtures', 'intel'), write = true, generatedAt} = {}) {
  const file = path.join(dir, CATALOG_FILE);
  const text = await readFile(file, 'utf8');
  if (text.length > 2_000_000) throw new Error('Catalog is larger than 2 MB');
  const parsed = parseBounded(text);
  const {evidence: _evidence, canonicalVersion: _version, ...body} = parsed;
  if (generatedAt !== undefined) {
    if (Number.isNaN(Date.parse(generatedAt))) throw new Error('--generated-at is not a date');
    body.generatedAt = generatedAt;
  }
  const sealed = seal(body);
  validateCatalog(sealed); // refuses a row without a source URL and date before anything is written
  const out = JSON.stringify(sealed, null, 2) + '\n';
  const sums = `${createHash('sha256').update(out).digest('hex')}  ${CATALOG_FILE}\n`;
  if (write) {
    await writeFile(file, out);
    await writeFile(path.join(dir, SUMS_FILE), sums);
  }
  return {file, sums, sealSha256: sealed.evidence.sha256, rows: sealed.rows.length};
}

// Verifies without writing: seal matches content and the listing matches the file bytes.
export async function checkBundle({dir = path.join(ROOT, 'fixtures', 'intel')} = {}) {
  const bytes = await readFile(path.join(dir, CATALOG_FILE));
  const listed = (await readFile(path.join(dir, SUMS_FILE), 'utf8')).trim().split(/\r?\n/);
  const actual = createHash('sha256').update(bytes).digest('hex');
  const sealOk = verifySeal(parseBounded(bytes.toString('utf8')));
  const sumsOk = listed.length === 1 && listed[0] === `${actual}  ${CATALOG_FILE}`;
  return {sealOk, sumsOk, ok: sealOk && sumsOk};
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const args = process.argv.slice(2);
  const val = name => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
  const dir = val('--dir') ? path.resolve(val('--dir')) : undefined;
  try {
    if (args.includes('--check')) {
      const r = await checkBundle({dir});
      console.log(JSON.stringify(r));
      if (!r.ok) process.exitCode = 4;
    } else {
      const r = await buildBundle({dir, generatedAt: val('--generated-at')});
      console.log(`Sealed ${r.rows} rows. seal ${r.sealSha256}. Wrote ${CATALOG_FILE} and ${SUMS_FILE}. Sealed + hash-listed, not a cryptographic signature.`);
    }
  } catch (e) { console.error(`intel-bundle: ${e.message}`); process.exitCode = 1; }
}
