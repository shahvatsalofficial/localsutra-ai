// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Personal path: one machine, fit check. */
function svgPersonal() {
  return `<svg class="wp-ill" viewBox="0 0 320 200" role="img" aria-labelledby="wp-svg-personal-title" focusable="false">
<title id="wp-svg-personal-title">Personal path: one computer runs a local fit check</title>
<desc>Single laptop with RAM gauge and a checkmark; no other machines.</desc>
<rect width="320" height="200" rx="16" class="wp-bg"/>
<rect x="108" y="44" width="104" height="72" rx="8" class="wp-surface"/>
<rect x="116" y="52" width="88" height="48" rx="4" class="wp-screen"/>
<rect x="132" y="116" width="56" height="6" rx="3" class="wp-muted"/>
<rect x="40" y="136" width="140" height="44" rx="10" class="wp-surface"/>
<text x="52" y="156" class="wp-label">fit check</text>
<rect x="52" y="162" width="72" height="8" rx="4" class="wp-track"/>
<rect x="52" y="162" width="56" height="8" rx="4" class="wp-fill"/>
<circle cx="268" cy="156" r="28" class="wp-accent"/>
<path d="M256 156l8 8 18-20" fill="none" class="wp-check" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
}

/** Team path: shared checklist and sealed report. */
function svgTeam() {
  return `<svg class="wp-ill" viewBox="0 0 320 200" role="img" aria-labelledby="wp-svg-team-title" focusable="false">
<title id="wp-svg-team-title">Team path: shared checklist and sealed report</title>
<desc>Two people share one checklist; output is a stamped, sealed report.</desc>
<rect width="320" height="200" rx="16" class="wp-bg"/>
<circle cx="56" cy="72" r="14" class="wp-accent-soft"/>
<path d="M32 112a24 24 0 0 1 48 0" fill="none" class="wp-stroke" stroke-width="2.5"/>
<circle cx="104" cy="72" r="14" class="wp-accent-soft"/>
<path d="M80 112a24 24 0 0 1 48 0" fill="none" class="wp-stroke" stroke-width="2.5"/>
<rect x="168" y="36" width="76" height="96" rx="8" class="wp-surface"/>
<line x1="180" y1="56" x2="232" y2="56" class="wp-stroke" stroke-width="2"/>
<line x1="180" y1="72" x2="232" y2="72" class="wp-stroke" stroke-width="2"/>
<line x1="180" y1="88" x2="220" y2="88" class="wp-stroke" stroke-width="2"/>
<rect x="24" y="28" width="120" height="20" rx="10" class="wp-pill"/>
<text x="84" y="42" text-anchor="middle" class="wp-pill-text">checklist</text>
<rect x="188" y="148" width="108" height="40" rx="10" class="wp-surface"/>
<text x="200" y="168" class="wp-label sm">sealed report</text>
<circle cx="276" cy="168" r="12" class="wp-seal"/>
<text x="276" y="172" text-anchor="middle" class="wp-seal-text">✓</text>
<path d="M148 80h12M148 88h12" class="wp-stroke" stroke-width="2" stroke-linecap="round"/>
</svg>`;
}

/** Air-gap path: offline intel cache, no upload. */
function svgAirGap() {
  return `<svg class="wp-ill" viewBox="0 0 320 200" role="img" aria-labelledby="wp-svg-airgap-title" focusable="false">
<title id="wp-svg-airgap-title">Air-gap path: offline intel cache with no upload</title>
<desc>Local intel bundle on disk; outbound arrow is blocked and cloud is crossed out.</desc>
<rect width="320" height="200" rx="16" class="wp-bg"/>
<rect x="36" y="56" width="112" height="88" rx="10" class="wp-surface"/>
<text x="48" y="80" class="wp-label">intel cache</text>
<rect x="48" y="90" width="88" height="10" rx="3" class="wp-track"/>
<rect x="48" y="106" width="88" height="10" rx="3" class="wp-track"/>
<rect x="48" y="122" width="64" height="10" rx="3" class="wp-fill"/>
<ellipse cx="248" cy="64" rx="36" ry="22" class="wp-cloud"/>
<path d="M220 44l56 40" class="wp-noline" stroke-width="3" stroke-linecap="round"/>
<path d="M168 120h40l12-12" fill="none" class="wp-stroke" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="228" cy="108" r="18" class="wp-block"/>
<path d="M218 108h20M228 98v20" class="wp-block-x" stroke-width="3" stroke-linecap="round"/>
<text x="200" y="168" class="wp-label sm">no upload</text>
<rect x="28" y="28" width="92" height="22" rx="11" class="wp-offline"/>
<text x="74" y="43" text-anchor="middle" class="wp-offline-text">offline</text>
</svg>`;
}

const SCOPED_CSS = `
#which-path{--wp-indigo:#2B3A9E;--wp-violet:#4F55D6;--wp-sky:#C4D2FF;--wp-glow:#9DB0FF;--wp-ink:#14161F;--wp-paper:#F7F8FC;--wp-deep:#0E1120;margin:2rem 0;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,Helvetica,Arial,sans-serif;color:var(--wp-ink)}
#which-path :focus-visible{outline:3px solid var(--wp-violet);outline-offset:3px;border-radius:8px}
#which-path h2{font-size:clamp(1.35rem,4vw,1.75rem);line-height:1.2;margin:0 0 .35rem;letter-spacing:-.02em}
#which-path .wp-lede{color:var(--wp-indigo);margin:0 0 1.25rem;max-width:52ch;font-size:.98rem}
#which-path .wp-quiz{list-style:none;margin:0 0 1.5rem;padding:0;display:flex;flex-direction:column;gap:10px}
#which-path .wp-q{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;min-height:44px;border-radius:12px;border:1px solid var(--wp-sky);background:var(--wp-paper)}
#which-path .wp-q b{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;border-radius:10px;background:var(--wp-violet);color:var(--wp-paper);font-size:.85rem}
#which-path .wp-q span{flex:1;padding-top:10px}
#which-path .wp-q em{font-style:normal;color:var(--wp-indigo);font-weight:700}
#which-path .wp-grid{display:grid;gap:16px;grid-template-columns:1fr}
#which-path .wp-card{margin:0;padding:0;border:1px solid var(--wp-sky);border-radius:16px;background:var(--wp-paper);overflow:hidden}
#which-path .wp-card h3{margin:0;padding:14px 16px 0;font-size:1.05rem;color:var(--wp-indigo)}
#which-path .wp-card p{margin:0;padding:8px 16px 14px;font-size:.92rem;color:var(--wp-indigo)}
#which-path .wp-ill{display:block;width:100%;height:auto;vertical-align:top}
#which-path .wp-bg{fill:var(--wp-paper)}
#which-path .wp-surface{fill:#fff;stroke:var(--wp-sky);stroke-width:1.5}
#which-path .wp-screen{fill:var(--wp-deep)}
#which-path .wp-muted{fill:var(--wp-sky)}
#which-path .wp-label{fill:var(--wp-ink);font-size:11px;font-weight:700;font-family:inherit}
#which-path .wp-label.sm{font-size:10px}
#which-path .wp-track{fill:var(--wp-sky)}
#which-path .wp-fill{fill:var(--wp-violet)}
#which-path .wp-accent{fill:var(--wp-violet)}
#which-path .wp-check{stroke:var(--wp-paper)}
#which-path .wp-accent-soft{fill:var(--wp-sky)}
#which-path .wp-stroke{stroke:var(--wp-indigo)}
#which-path .wp-pill{fill:var(--wp-indigo)}
#which-path .wp-pill-text{fill:var(--wp-paper);font-size:9px;font-weight:700;font-family:inherit}
#which-path .wp-seal{fill:var(--wp-indigo)}
#which-path .wp-seal-text{fill:var(--wp-paper);font-size:11px;font-weight:800;font-family:inherit}
#which-path .wp-cloud{fill:none;stroke:var(--wp-indigo);stroke-width:2}
#which-path .wp-noline{stroke:var(--wp-violet)}
#which-path .wp-block{fill:none;stroke:var(--wp-violet);stroke-width:2}
#which-path .wp-block-x{stroke:var(--wp-paper)}
#which-path .wp-offline{fill:var(--wp-deep)}
#which-path .wp-offline-text{fill:var(--wp-glow);font-size:9px;font-weight:700;font-family:inherit}
#which-path .wp-textver{margin:1.25rem 0 0;padding:14px 16px;border-radius:12px;border:1px dashed var(--wp-sky);font-size:.88rem;color:var(--wp-indigo)}
#which-path .wp-textver ul{margin:.5rem 0 0;padding-left:1.2rem}
@media (min-width:768px){
#which-path .wp-grid{grid-template-columns:repeat(3,1fr);align-items:stretch}
#which-path .wp-quiz{flex-direction:row;flex-wrap:wrap}
#which-path .wp-q{flex:1 1 calc(33.333% - 8px);min-width:200px}
}
@media (prefers-color-scheme:dark){
#which-path{--wp-ink:#EDEFF9;color:var(--wp-ink)}
#which-path .wp-lede,#which-path .wp-card p,#which-path .wp-textver{color:var(--wp-glow)}
#which-path .wp-bg{fill:var(--wp-deep)}
#which-path .wp-card{border-color:#3A4278;background:#171B33}
#which-path .wp-q{border-color:#3A4278;background:#12162c}
#which-path .wp-q em{color:var(--wp-glow)}
#which-path .wp-card h3{color:var(--wp-glow)}
#which-path .wp-surface{fill:#171B33;stroke:#3A4278}
#which-path .wp-label{fill:var(--wp-glow)}
#which-path .wp-stroke{stroke:var(--wp-glow)}
#which-path .wp-pill{fill:var(--wp-violet)}
#which-path .wp-seal{fill:var(--wp-violet)}
#which-path .wp-cloud{stroke:var(--wp-glow)}
#which-path :focus-visible{outline-color:var(--wp-glow)}
}
`;

/**
 * Visual "which path?" guide: three inline pictures and three eye-match questions.
 * @returns {string} HTML fragment (no document wrapper)
 */
export function renderPathGuide() {
  const questions = [
    { q: 'Internet?', a: 'One computer — run a local fit check.', id: 'path-personal' },
    { q: 'Team?', a: 'Shared checklist and a sealed report.', id: 'path-team' },
    { q: 'Sealed report?', a: 'Offline intel cache — import only, no upload.', id: 'path-airgap' },
  ];

  const quiz = questions
    .map(
      (item) =>
        `<li class="wp-q" id="wp-q-${esc(item.id)}"><b aria-hidden="true">?</b><span><em>${esc(item.q)}</em> ${esc(item.a)}</span></li>`,
    )
    .join('');

  const cards = [
    {
      id: 'path-personal',
      title: 'Personal',
      blurb: 'Run fit and reports on your machine. Start with doctor and fit.',
      svg: svgPersonal(),
    },
    {
      id: 'path-team',
      title: 'Team',
      blurb: 'One shared checklist, identical commands, sealed reports you can verify.',
      svg: svgTeam(),
    },
    {
      id: 'path-airgap',
      title: 'Air-gap',
      blurb: 'Import an intel bundle on USB. Scan and brief stay on disk.',
      svg: svgAirGap(),
    },
  ]
    .map(
      (c) =>
        `<article class="wp-card" id="${esc(c.id)}" aria-labelledby="${esc(c.id)}-h"><h3 id="${esc(c.id)}-h">${esc(c.title)}</h3>${c.svg}<p>${esc(c.blurb)}</p></article>`,
    )
    .join('');

  const textVer = `<div class="wp-textver"><strong>Text version.</strong> Three paths: (1) Personal — one computer, local fit check. (2) Team — shared checklist, sealed report output. (3) Air-gap — offline intel cache, no upload. Match: Internet? → Personal; Team? → Team; Sealed report? (import-only) → Air-gap.</div>`;

  return `<section id="which-path" aria-labelledby="which-path-heading">
<style>${SCOPED_CSS}</style>
<h2 id="which-path-heading">Which path am I?</h2>
<p class="wp-lede">Three questions, three pictures: internet, team, sealed report — pick the row that sounds like you.</p>
<ol class="wp-quiz" aria-label="Path chooser questions">${quiz}</ol>
<div class="wp-grid">${cards}</div>
${textVer}
</section>`;
}