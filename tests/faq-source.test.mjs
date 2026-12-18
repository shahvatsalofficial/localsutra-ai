// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAQ_PATH = path.join(ROOT, 'docs', 'faq-source.md');

const REQUIRED_HEADINGS = [
  'What is LocalSutra AI, in one sentence?',
  'Is it safe to run? What does it read and what does it never do?',
  'Does it send my data anywhere? Do I need internet?',
  'Does the docs site count visits?',
  "What is a 'local AI model'? (picture and plain words)",
  'Can my computer run a model? How do I find out in 1 minute?',
  "What does 'fits comfortably', 'tight' and 'does not fit' mean?",
  'What is the KV cache, memory bandwidth and quantisation? (3-line answers with a picture)',
  'Why is my local AI slow, or running on the CPU?',
  'Is my Ollama or AI server open to other people?',
  'How do I get new security news with no internet (Intel bundle, USB import)?',
  'What is a sealed or signed report, and can I share it safely?',
  'Does it work on Windows, macOS, Linux and WSL? Which Node version?',
  'Is it free? What licence? Who makes it?',
  'How do I report a bug or a security problem without leaking data?',
  'Can a pull request show one scan comment that updates in place?',
  'Can one workflow line run the scan each week?',
  'Can CI fail only when a scan finds something new?',
  'Can I measure tokens per second on this computer?',
  "How is it different from other 'can I run this model' tools?",
];

/** @returns {Map<string, {short: string, long: string}>} */
function parseFaqSections(text) {
  const sections = new Map();
  const parts = text.split(/^## /m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const heading = part.slice(0, nl).trim();
    const body = part.slice(nl + 1);
    const shortMatch = body.match(/\*\*Short:\*\*\s*([\s\S]*?)(?=\n\n\*\*Long:\*\*|\n*$)/);
    const longMatch = body.match(/\*\*Long:\*\*\s*([\s\S]*?)(?=\n## |\n*$)/);
    sections.set(heading, {
      short: shortMatch ? shortMatch[1].trim() : '',
      long: longMatch ? longMatch[1].trim() : '',
    });
  }
  return sections;
}

/** Sentence-level check: refuse "safe" / "secure" as verdicts in Short/Long only. */
function assertNoSafeSecureVerdict(short, long, heading) {
  const blob = `${short}\n${long}`;
  const sentences = blob.split(/(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    if (/\bsafe\b/i.test(sentence)) {
      assert.fail(`FAQ answer uses "safe" as wording in: ${heading}\nSentence: ${sentence}`);
    }
    if (/\bsecure\b/i.test(sentence)) {
      assert.fail(`FAQ answer uses "secure" in: ${heading}\nSentence: ${sentence}`);
    }
  }
}

test('docs/faq-source.md exists with all 20 FAQ items', () => {
  assert.ok(fs.existsSync(FAQ_PATH), 'docs/faq-source.md is missing');
  const text = fs.readFileSync(FAQ_PATH, 'utf8');
  const sections = parseFaqSections(text);

  for (const heading of REQUIRED_HEADINGS) {
    assert.ok(sections.has(heading), `missing heading: ${heading}`);
    const {short, long} = sections.get(heading);
    assert.ok(short.length > 0, `missing Short for: ${heading}`);
    assert.ok(long.length > 0, `missing Long for: ${heading}`);
    assertNoSafeSecureVerdict(short, long, heading);
  }

  assert.equal(sections.size, REQUIRED_HEADINGS.length, 'extra or duplicate FAQ headings');
});