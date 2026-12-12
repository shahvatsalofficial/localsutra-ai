// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Bumps the version everywhere and regenerates all evidence. Never commits, tags or publishes.
// Usage: npm run release:prep -- X.Y.Z   (write the CHANGELOG section first)
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const die = msg => { console.error('release:prep: ' + msg); process.exit(1); };

const next = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(next ?? '')) die('give a version like 1.2.3');
const current = JSON.parse(read('package.json')).version;
const key = v => v.split('.').map(n => n.padStart(6, '0')).join('.');
if (key(next) <= key(current)) die(`${next} is not newer than ${current}`);
const prefix = `## ${next} - `;
const date = read('CHANGELOG.md').split(/\r?\n/).find(l => l.startsWith(prefix))?.slice(prefix.length).trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) die(`add "## ${next} - YYYY-MM-DD" to CHANGELOG.md first`);

// Compute every edit before writing any, so a missing pattern changes nothing.
const edits = [
  ['package.json', /"version": "[^"]+"/, `"version": "${next}"`],
  ['packages/core/version.mjs', /VERSION = '[^']+'/, `VERSION = '${next}'`],
  ['.claude-plugin/plugin.json', /"version": "[^"]+"/, `"version": "${next}"`],
  ['CITATION.cff', /^version: .+$/m, `version: ${next}`],
  ['CITATION.cff', /^date-released: .+$/m, `date-released: ${date}`],
  ['CONTEXT.md', /^\| Version on `main` \| [^|]+\|/m, `| Version on \`main\` | ${next} |`]
];
const files = new Map();
for (const [file, pattern, value] of edits) {
  const text = files.get(file) ?? read(file);
  if (!pattern.test(text)) die(`pattern not found in ${file}`);
  files.set(file, text.replace(pattern, () => value));
}
for (const [file, text] of files) fs.writeFileSync(path.join(root, file), text);

// docs runs before proof because the tests inside proof check that the built site has the new version.
for (const args of [['scripts/sbom.mjs'], ['scripts/demo.mjs'], ['packages/cli/index.mjs', 'audit', '--out', 'examples/audit', '--force'], ['documents/build.mjs'], ['scripts/proof.mjs'], ['documents/build.mjs'], ['scripts/run-tests.mjs']]) {
  console.log(`> node ${args.join(' ')}`);
  const r = spawnSync(process.execPath, args, {cwd: root, stdio: 'inherit'});
  if (r.status !== 0) die(`step failed: ${args[0]}`);
}
console.log(`\nPrepared ${next}. Review the diff, then follow docs/RELEASE_CHECKLIST.md from step 5. Nothing was committed or published.`);
