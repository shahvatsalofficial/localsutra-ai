// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import fs from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname;
const FAQ_PATH = path.resolve(HERE, '../../docs/faq-source.md');

const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const safeJson = (v) =>
  JSON.stringify(v)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const TOPICS = [
  ['start', 'Start'],
  ['safety', 'Safety and privacy'],
  ['speed', 'Speed and fit'],
  ['security', 'Security and Intel'],
  ['reports', 'Reports and signing'],
  ['install', 'Install and platforms'],
  ['contribute', 'Contribute and support'],
];

/** @type {ReadonlyArray<{heading: string, topic: string, tryIt: string}>} */
const FAQ_LAYOUT = [
  {
    heading: 'What is LocalSutra AI, in one sentence?',
    topic: 'start',
    tryIt: 'npx localsutra-ai doctor',
  },
  {
    heading: 'Is it safe to run? What does it read and what does it never do?',
    topic: 'safety',
    tryIt: 'npx localsutra-ai doctor',
  },
  {
    heading: 'Does it send my data anywhere? Do I need internet?',
    topic: 'safety',
    tryIt: 'npx localsutra-ai privacy',
  },
  {
    heading: 'Does the docs site count visits?',
    topic: 'safety',
    tryIt: 'npx localsutra-ai privacy',
  },
  {
    heading: "What is a 'local AI model'? (picture and plain words)",
    topic: 'start',
    tryIt: 'npx localsutra-ai doctor',
  },
  {
    heading: 'Can my computer run a model? How do I find out in 1 minute?',
    topic: 'speed',
    tryIt: 'npx localsutra-ai fit --catalog catalog.json',
  },
  {
    heading: "What does 'fits comfortably', 'tight' and 'does not fit' mean?",
    topic: 'speed',
    tryIt: 'npx localsutra-ai fit --catalog catalog.json',
  },
  {
    heading:
      'What is the KV cache, memory bandwidth and quantisation? (3-line answers with a picture)',
    topic: 'speed',
    tryIt: 'npx localsutra-ai speed --catalog catalog.json',
  },
  {
    heading: 'Why is my local AI slow, or running on the CPU?',
    topic: 'speed',
    tryIt: 'npx localsutra-ai diagnose',
  },
  {
    heading: 'Is my Ollama or AI server open to other people?',
    topic: 'security',
    tryIt: 'npx localsutra-ai exposure',
  },
  {
    heading: 'How do I get new security news with no internet (Intel bundle, USB import)?',
    topic: 'security',
    tryIt: 'npx localsutra-ai intel --status',
  },
  {
    heading: 'What is a sealed or signed report, and can I share it safely?',
    topic: 'reports',
    tryIt: 'npx localsutra-ai verify --report audit-report.json',
  },
  {
    heading: 'Does it work on Windows, macOS, Linux and WSL? Which Node version?',
    topic: 'install',
    tryIt: 'npx localsutra-ai --version',
  },
  {
    heading: 'Is it free? What licence? Who makes it?',
    topic: 'contribute',
    tryIt: 'npx localsutra-ai --version',
  },
  {
    heading: 'How do I report a bug or a security problem without leaking data?',
    topic: 'contribute',
    tryIt: 'npx localsutra-ai --version',
  },
  {
    heading: 'Can a pull request show one scan comment that updates in place?',
    topic: 'contribute',
    tryIt: 'npx localsutra-ai scan --summary-md localsutra-summary.md',
  },
  {
    heading: 'Can one workflow line run the scan each week?',
    topic: 'contribute',
    tryIt: 'npx localsutra-ai scan --fail-on none --quiet',
  },
  {
    heading: 'Can CI fail only when a scan finds something new?',
    topic: 'contribute',
    tryIt: 'npx localsutra-ai baseline compare --baseline scan-baseline.json',
  },
  {
    heading: 'Can I measure tokens per second on this computer?',
    topic: 'speed',
    tryIt: 'npx localsutra-ai bench --simulate ram=32GB,vram=16GB',
  },
  {
    heading: "How is it different from other 'can I run this model' tools?",
    topic: 'start',
    tryIt: 'npx localsutra-ai audit --out my-audit',
  },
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

function inlineBody(text) {
  const lines = text.split(/\n\n+/).filter(Boolean);
  return lines
    .map((para) => {
      let p = esc(para);
      p = p.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      p = p.replace(/`([^`]+)`/g, '<code>$1</code>');
      return `<p>${p}</p>`;
    })
    .join('');
}

function plainText(text) {
  return text.replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' ').trim();
}

function loadFaqItems() {
  let fromFile = false;
  let sections = new Map();
  if (fs.existsSync(FAQ_PATH)) {
    const raw = fs.readFileSync(FAQ_PATH, 'utf8').trim();
    if (raw.length > 0) {
      sections = parseFaqSections(raw);
      if (sections.size > 0) fromFile = true;
    }
  }

  const items = FAQ_LAYOUT.map((row) => {
    const hit = sections.get(row.heading);
    const short = hit?.short?.length ? hit.short : 'Answer pending in docs/faq-source.md.';
    const long = hit?.long?.length ? hit.long : 'Check the user guide for steps that match your setup.';
    const id = slug(row.heading);
    return {
      id,
      heading: row.heading,
      topic: row.topic,
      short,
      long,
      tryIt: row.tryIt,
    };
  });

  return { items, fromFile };
}

const CSS = `
#help-center{
--hc-text:var(--text);--hc-muted:var(--muted);--hc-panel:var(--surface);--hc-line:var(--border);--hc-line-strong:var(--border-strong);
--hc-accent:var(--brand);--hc-soft:var(--soft);--hc-code:var(--code);--hc-on:var(--on-brand);
font:16px/1.65 var(--font);color:var(--hc-text);max-width:1100px;margin:0 auto;padding:0 0 8px}
#help-center :focus-visible{outline:3px solid var(--brand);outline-offset:3px;border-radius:10px}
#help-center .hc-hero{margin:0 0 22px;padding:24px 20px;border-radius:18px;background:#0a1020;color:#c6d1ea;border:1px solid #232f4d;box-shadow:0 20px 50px rgba(8,12,28,.28);position:relative;overflow:hidden}
#help-center .hc-hero::before{content:"";position:absolute;inset:auto -20% -40% 40%;height:180px;background:radial-gradient(circle,rgba(157,176,255,.28),transparent 70%);pointer-events:none}
#help-center .hc-hero h1{position:relative;margin:0 0 8px;font-size:clamp(1.55rem,4.8vw,2.05rem);line-height:1.15;letter-spacing:-.025em;font-weight:800;color:#edf0fa}
#help-center .hc-hero p{position:relative;margin:0;max-width:62ch;color:#9fb0cf;font-size:.98rem;line-height:1.55}
#help-center .hc-toolbar{display:flex;flex-direction:column;gap:12px;margin:0 0 20px}
#help-center .hc-search-wrap{position:relative;display:block}
#help-center #hc-search{width:100%;min-height:48px;padding:12px 14px 12px 46px;border-radius:14px;border:1px solid var(--hc-line-strong);background:var(--hc-panel);color:var(--hc-text);font:650 1rem/1.4 var(--font);box-shadow:var(--shadow);transition:border-color .18s,box-shadow .18s}
#help-center #hc-search::placeholder{color:var(--hc-muted);opacity:.85}
#help-center #hc-search:focus{border-color:var(--hc-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--brand) 22%,transparent)}
#help-center .hc-search-ico{position:absolute;left:16px;top:50%;transform:translateY(-50%);width:18px;height:18px;border:2px solid var(--hc-accent);border-radius:50%;pointer-events:none;opacity:.9}
#help-center .hc-search-ico::after{content:"";position:absolute;width:8px;height:2px;background:var(--hc-accent);right:-6px;bottom:-2px;transform:rotate(45deg);border-radius:1px}
#help-center .hc-related{display:flex;flex-wrap:wrap;gap:10px;font-size:.92rem}
#help-center .hc-related a{min-height:44px;display:inline-flex;align-items:center;padding:8px 14px;border-radius:12px;border:1px solid var(--hc-line);text-decoration:none;color:var(--hc-accent);font-weight:650;background:var(--hc-panel);transition:background .15s,border-color .15s,transform .15s}
#help-center .hc-related a:hover{background:var(--hc-soft);border-color:var(--hc-line-strong);transform:translateY(-1px)}
#help-center .hc-layout{display:grid;gap:22px;grid-template-columns:1fr}
#help-center .hc-topics{display:none;margin:0;padding:0;list-style:none}
#help-center .hc-topics a{display:flex;align-items:center;min-height:44px;padding:8px 12px;border-radius:10px;text-decoration:none;color:var(--hc-muted);font-weight:650;font-size:.92rem;transition:background .15s,color .15s}
#help-center .hc-topics a:hover,#help-center .hc-topics a:focus-visible{background:var(--brand-soft);color:var(--hc-text)}
#help-center .hc-group{margin:0 0 28px}
#help-center .hc-group h2{margin:0 0 12px;font-size:1.02rem;font-weight:750;letter-spacing:-.01em;color:var(--hc-text);display:flex;align-items:center;gap:10px}
#help-center .hc-group h2::before{content:"";width:8px;height:8px;border-radius:2px;background:linear-gradient(135deg,var(--brand),var(--brand-2));flex:none}
#help-center details.hc-item{border:1px solid var(--hc-line);border-radius:14px;background:var(--hc-panel);margin:0 0 10px;overflow:clip;box-shadow:0 1px 0 color-mix(in srgb,var(--border) 55%,transparent);transition:border-color .18s,box-shadow .18s}
#help-center details.hc-item[hidden]{display:none}
#help-center details.hc-item[open]{border-color:var(--hc-line-strong);box-shadow:var(--shadow)}
#help-center details.hc-item summary{cursor:pointer;list-style:none;padding:14px 14px 14px 16px;min-height:52px;display:flex;align-items:center;gap:12px;font-weight:700;font-size:.98rem;line-height:1.35;color:var(--hc-text);transition:background .15s}
#help-center details.hc-item summary::-webkit-details-marker{display:none}
#help-center details.hc-item summary:hover{background:var(--hc-soft)}
#help-center details.hc-item summary::after{content:"";margin-left:auto;flex:none;width:28px;height:28px;border-radius:8px;border:1px solid var(--hc-line);background:var(--hc-soft);background-image:linear-gradient(var(--hc-accent),var(--hc-accent)),linear-gradient(var(--hc-accent),var(--hc-accent));background-position:center;background-size:12px 2px,2px 12px;background-repeat:no-repeat;transition:transform .22s ease,background-color .15s,border-color .15s}
#help-center details.hc-item[open] summary::after{transform:rotate(45deg);background-color:var(--brand-soft);border-color:color-mix(in srgb,var(--brand) 35%,var(--hc-line))}
#help-center .hc-body{padding:0 16px 16px;border-top:1px solid color-mix(in srgb,var(--hc-line) 70%,transparent);animation:hc-open .28s ease}
#help-center .hc-short{margin:14px 0 8px;font-weight:650;color:var(--hc-text);font-size:1rem}
#help-center .hc-long{color:var(--hc-muted);font-size:.95rem;line-height:1.6}
#help-center .hc-long p{margin:8px 0}
#help-center .hc-long code{font-family:var(--mono);background:var(--hc-code);border:1px solid var(--hc-line);border-radius:6px;padding:1px 6px;font-size:.88em;color:var(--hc-text)}
#help-center .hc-try{margin:14px 0 0;padding:12px 14px;border-radius:12px;background:color-mix(in srgb,var(--brand) 8%,var(--hc-panel));border:1px solid color-mix(in srgb,var(--brand) 22%,var(--hc-line))}
#help-center .hc-try b{display:block;font-size:.8rem;font-weight:700;letter-spacing:-.01em;color:var(--hc-accent);margin-bottom:6px;font-family:var(--mono)}
#help-center .hc-try code{display:block;overflow-x:auto;white-space:pre-wrap;word-break:break-word;font:600 .88rem var(--mono);color:var(--hc-text)}
#help-center #hc-empty[hidden]{display:none}
#help-center #hc-empty{margin:18px 0;padding:16px;border-radius:14px;border:1px dashed var(--hc-line-strong);background:var(--hc-soft);color:var(--hc-muted);text-align:center}
@keyframes hc-open{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@media (min-width:900px){
#help-center .hc-layout{grid-template-columns:220px minmax(0,1fr);align-items:start;gap:28px}
#help-center .hc-topics{display:block;position:sticky;top:88px;border:1px solid var(--hc-line);border-radius:14px;padding:10px;background:var(--hc-panel);box-shadow:var(--shadow)}
#help-center .hc-toolbar{flex-direction:row;flex-wrap:wrap;align-items:center}
#help-center .hc-search-wrap{flex:1 1 280px}
}
@media (max-width:600px){
#help-center .hc-hero{padding:20px 16px;border-radius:16px}
#help-center details.hc-item summary{padding:14px 12px;font-size:.95rem}
#help-center .hc-body{padding:0 12px 14px}
#help-center .hc-related a{flex:1 1 auto;justify-content:center}
}
@media (prefers-reduced-motion:reduce){
#help-center *{transition:none!important;animation:none!important}
#help-center details.hc-item summary::after{transition:none}
}
`;

const SEARCH_JS = `(function(){
var root=document.getElementById('help-center');
if(!root)return;
var input=root.querySelector('#hc-search');
var items=root.querySelectorAll('details.hc-item');
var empty=root.querySelector('#hc-empty');
function run(){
var q=(input&&input.value||'').trim().toLowerCase();
var n=0;
items.forEach(function(el){
var hay=(el.getAttribute('data-hc-item')||'').toLowerCase();
var show=!q||hay.indexOf(q)!==-1;
el.hidden=!show;
if(show)n++;
});
if(empty)empty.hidden=n>0;
}
if(input)input.addEventListener('input',run);
root.querySelectorAll('details.hc-item').forEach(function(d){
d.addEventListener('toggle',function(){
if(!d.open)return;
root.querySelectorAll('details.hc-item[open]').forEach(function(o){if(o!==d)o.open=false;});
});
});
run();
})();`;

/**
 * Help center body: searchable FAQ accordions, topic groups, offline script, FAQPage JSON-LD.
 * @returns {string}
 */
export function renderHelpCenter() {
  const { items } = loadFaqItems();

  const topicNav = TOPICS.map(
    ([id, label]) =>
      `<li><a href="#hc-topic-${esc(id)}">${esc(label)}</a></li>`,
  ).join('');

  const byTopic = Object.fromEntries(TOPICS.map(([id]) => [id, []]));
  for (const item of items) byTopic[item.topic].push(item);

  const groups = TOPICS.map(([id, label]) => {
    const cards = byTopic[id]
      .map((item) => {
        const searchBlob = plainText(
          [item.heading, item.short, item.long, label, item.tryIt].join(' '),
        );
        return `<details class="hc-item" id="hc-faq-${esc(item.id)}" data-hc-item="${esc(searchBlob)}">
<summary>${esc(item.heading)}</summary>
<div class="hc-body">
<p class="hc-short">${esc(item.short)}</p>
<div class="hc-long">${inlineBody(item.long)}</div>
<div class="hc-try"><b>Try it</b><code>${esc(item.tryIt)}</code></div>
</div>
</details>`;
      })
      .join('');
    return `<section class="hc-group" id="hc-topic-${esc(id)}" aria-labelledby="hc-topic-${esc(id)}-h">
<h2 id="hc-topic-${esc(id)}-h">${esc(label)}</h2>
${cards}
</section>`;
  }).join('');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.heading,
      acceptedAnswer: {
        '@type': 'Answer',
        text: plainText(`${item.short} ${item.long}`),
      },
    })),
  };

  return `<section id="help-center" aria-labelledby="help-center-title">
<style>${CSS}</style>
<script type="application/ld+json">${safeJson(jsonLd)}</script>
<header class="hc-hero">
<h1 id="help-center-title">Help center</h1>
<p>Search twenty plain-language answers about fit, privacy, intel bundles, and reports. Everything on this page works offline—no network calls.</p>
</header>
<div class="hc-toolbar">
<label class="hc-search-wrap" for="hc-search"><span class="hc-search-ico" aria-hidden="true"></span>
<input id="hc-search" type="search" name="q" autocomplete="off" spellcheck="false" placeholder="Search questions (offline)" aria-label="Search FAQ" aria-controls="hc-faq-list"></label>
<div class="hc-related"><a href="17-troubleshooting.html">Troubleshooting guide</a><a href="18-error-codes.html">Error codes</a></div>
</div>
<div class="hc-layout">
<nav aria-label="FAQ topics"><ul class="hc-topics">${topicNav}</ul></nav>
<div id="hc-faq-list">${groups}<p id="hc-empty" hidden>No questions match your search. Try fewer words or browse a topic above.</p></div>
</div>
<script>${SEARCH_JS}</script>
</section>`;
}

/** Whether docs/faq-source.md was present and non-empty at last render (for smoke tests). */
export function faqSourcePresent() {
  if (!fs.existsSync(FAQ_PATH)) return false;
  const raw = fs.readFileSync(FAQ_PATH, 'utf8').trim();
  return raw.length > 0 && parseFaqSections(raw).size > 0;
}