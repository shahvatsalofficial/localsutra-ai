// Supply-chain rules for GitHub Actions, checked locally so they cannot drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, '.github/workflows');
const flows = Object.fromEntries(fs.readdirSync(DIR).filter(f => f.endsWith('.yml')).map(f => [f, fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r/g, '')]));

test('the expected workflows exist', () => {
  for (const f of ['ci.yml', 'codeql.yml', 'evidence.yml', 'gitleaks.yml', 'pages.yml', 'quality.yml', 'release.yml', 'scorecard.yml', 'security.yml']) assert.ok(flows[f], f);
});

test('every action is pinned to a full commit SHA with a version comment', () => {
  for (const [file, text] of Object.entries(flows)) {
    for (const [line, ref] of text.matchAll(/uses:\s*(\S+).*$/gm)) {
      if (ref.startsWith('./.github/workflows/')) {
        assert.match(ref, /^\.\/\.github\/workflows\/[A-Za-z0-9._-]+\.yml$/, `${file}: ${ref}`);
        continue;
      }
      assert.match(ref, /@[0-9a-f]{40}$/, `${file}: ${ref}`);
      assert.match(line, /# v\d+\.\d+\.\d+/, `${file}: ${ref} has no version comment`);
    }
  }
});

test('every workflow sets top-level read-only contents and never uses risky triggers or write-all', () => {
  for (const [file, text] of Object.entries(flows)) {
    assert.match(text, /^permissions:\n  contents: read$/m, file);
    assert.ok(!/pull_request_target|write-all|contents: write/.test(text), file);
  }
});

test('every checkout drops its credentials', () => {
  for (const [file, text] of Object.entries(flows)) {
    const checkouts = (text.match(/uses: actions\/checkout@/g) ?? []).length;
    assert.equal((text.match(/persist-credentials: false/g) ?? []).length, checkouts, file);
  }
});

test('release workflow still verifies before publishing and stores no npm token', () => {
  const r = flows['release.yml'];
  assert.ok(r.indexOf('npm test') < r.indexOf('npm publish'));
  assert.ok(r.indexOf('audit') < r.indexOf('npm publish'));
  assert.ok(r.includes('GITHUB_REF_TYPE'));
  assert.ok(r.includes('merge-base --is-ancestor'));
  assert.ok(!/NPM_TOKEN|NODE_AUTH_TOKEN|secrets\./.test(r));
});
