// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Builds the offline sample intel bundle under fixtures/intel/bundle/ (Ed25519 test key, seal, SHA256SUMS).
//   node scripts/intel-bundle-build.mjs [--check]
import {createPrivateKey, generateKeyPairSync, sign} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash, seal} from '../packages/core/util.mjs';
import {BUNDLE_FILE, SIG_FILE, SUMS_FILE, BUNDLE_SCHEMA, verifyBundle} from '../packages/core/intel-bundle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'fixtures', 'intel', 'bundle');
const SIGN_DIR = path.join(OUT, 'signing');
// Private fixture key lives under tests/ so npm pack never ships it. Public key stays in fixtures for verify.
const PRIV = path.join(ROOT, 'tests', 'fixtures', 'intel-signing', 'fixture-private.pem');
const PUB = path.join(SIGN_DIR, 'fixture-public.pem');

export function sampleBundleBody(generatedAt = '2026-12-01T00:00:00Z') {
  return {
    schema: BUNDLE_SCHEMA,
    bundleVersion: '2026.12.1-fixture',
    generatedAt,
    signingKeyId: 'fixture-ed25519-1',
    notice: 'format sample / labelled corpus fixture — not a live CVE feed',
    sources: [
      {name: 'OSV', licence: 'CC-BY-4.0', url: 'https://osv.dev/'},
      {name: 'CISA KEV catalog', licence: 'US Government work', url: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog'},
    ],
    data: {
      osv: {
        records: [
          {
            id: 'CVE-2024-34359',
            modified: '2024-04-16T00:00:00Z',
            summary: 'llama-cpp-python chat template injection (fixture row — verify OSV before production use)',
            affected: [{package: {ecosystem: 'PyPI', name: 'llama-cpp-python'}, ranges: [{type: 'ECOSYSTEM', events: [{introduced: '0'}, {fixed: '0.2.72'}]}]}],
            sources: [
              {url: 'https://osv.dev/vulnerability/PYSEC-2024-174', retrieved: '2026-12-01'},
              {url: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359', retrieved: '2026-12-01'},
            ],
          },
        ],
      },
      kev: {entries: []},
      epss: {scores: []},
      eol: {products: []},
      rules: {packs: [{id: 'localsutra.fixture', maturity: 'experimental', rules: []}]},
      modelHashes: {hashes: []},
    },
  };
}

async function ensureKeypair() {
  await mkdir(SIGN_DIR, {recursive: true});
  try {
    await readFile(PRIV, 'utf8');
    await readFile(PUB, 'utf8');
    return;
  } catch { /* generate */ }
  const pair = generateKeyPairSync('ed25519', {
    publicKeyEncoding: {type: 'spki', format: 'pem'},
    privateKeyEncoding: {type: 'pkcs8', format: 'pem'},
  });
  await writeFile(PRIV, pair.privateKey);
  await writeFile(PUB, pair.publicKey);
}

function signDigest(privatePem, digestHex) {
  return sign(null, Buffer.from(digestHex, 'utf8'), createPrivateKey(privatePem)).toString('base64');
}

export async function buildFixtureBundle({write = true, generatedAt} = {}) {
  await ensureKeypair();
  const body = sampleBundleBody(generatedAt);
  const sealed = seal(body);
  const privatePem = await readFile(PRIV, 'utf8');
  const sig = signDigest(privatePem, sealed.evidence.sha256);
  const json = JSON.stringify(sealed, null, 2) + '\n';
  const sigLine = `${sig}\n`;
  const sums = [
    `# integrity seal not identity — hash list for fixture bundle`,
    `${hash(json)}  ${BUNDLE_FILE}`,
    `${hash(sigLine)}  ${SIG_FILE}`,
    '',
  ].join('\n');
  const notice = [
    'LocalSutra intel bundle fixture',
    'CVE rows are format samples with public source URLs; empty sections are intentional.',
    'Signing uses committed Ed25519 TEST keys (fixture-ed25519-1) only.',
    '',
  ].join('\n');
  if (write) {
    await mkdir(OUT, {recursive: true});
    await writeFile(path.join(OUT, BUNDLE_FILE), json);
    await writeFile(path.join(OUT, SIG_FILE), sigLine);
    await writeFile(path.join(OUT, SUMS_FILE), sums);
    await writeFile(path.join(OUT, 'NOTICE.txt'), notice);
  }
  return {dir: OUT, sealSha256: sealed.evidence.sha256, sig};
}

export async function checkFixtureBundle() {
  const dir = OUT;
  const vr = await verifyBundle(path.join(dir, BUNDLE_FILE), {dir});
  return {ok: vr.ok, verify: vr};
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const check = process.argv.includes('--check');
  try {
    if (check) {
      const r = await checkFixtureBundle();
      console.log(JSON.stringify({ok: r.ok, sealOk: r.verify.sealOk, identityOk: r.verify.identityOk}));
      if (!r.ok) process.exitCode = 4;
    } else {
      const r = await buildFixtureBundle();
      console.log(`Wrote fixture bundle to ${r.dir}. seal ${r.sealSha256}. Test Ed25519 signature attached.`);
    }
  } catch (e) {
    console.error(`intel-bundle-build: ${e.message}`);
    process.exitCode = 1;
  }
}