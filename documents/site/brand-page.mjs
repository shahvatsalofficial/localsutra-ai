// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import { THEME_CHOICES } from './theme.mjs';

const esc = s =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const SWATCHES = [
  { name: 'Local Indigo', hex: '#2B3A9E', fg: '#fff', note: 'Primary, links on light' },
  { name: 'Thread Violet', hex: '#4F55D6', fg: '#fff', note: 'Gradient end' },
  { name: 'Sutra Sky', hex: '#C4D2FF', fg: '#14161F', note: 'Ring, accent on dark' },
  { name: 'Glow', hex: '#9DB0FF', fg: '#0E1120', note: 'Accent text on Deep' },
  { name: 'Ink', hex: '#14161F', fg: '#EDEFF9', note: 'Text on light' },
  { name: 'Paper', hex: '#F7F8FC', fg: '#14161F', note: 'Light background' },
  { name: 'Deep', hex: '#0E1120', fg: '#EDEFF9', note: 'Dark background' },
  { name: 'Fog', hex: '#EDEFF9', fg: '#14161F', note: 'Text on dark' },
];

const THEME_BLURBS = {
  auto: 'Follows your device. Light or dark from system settings until you pick another theme.',
  light: 'Paper background, Ink text, Indigo accents—best for bright rooms and print.',
  dark: 'Deep background, Fog text, Glow accents. Never put Indigo text on Deep.',
  mix: 'Dark header and panels, light reading column—like the docs site navigation bar.',
};

function themeButtons() {
  const labels = { auto: 'Auto', light: 'Light', dark: 'Dark', mix: 'Mix' };
  return THEME_CHOICES.map(
    t =>
      `<button type="button" data-theme="${esc(t)}" aria-pressed="${t === 'auto' ? 'true' : 'false'}">${esc(labels[t])}</button>`,
  ).join('');
}

function swatchHtml({ name, hex, fg, note }) {
  return `<div class="swatch" style="background:${hex};color:${fg}"><b>${esc(name)}</b><code>${esc(hex)}</code><small>${esc(note)}</small></div>`;
}

/**
 * Brand kit content section for the GitHub Pages /brand route (paths relative to documents/html/).
 */
export function renderBrandPage() {
  const themeCards = THEME_CHOICES.map(
    t => `<article class="theme-card"><h3>${esc(t === 'auto' ? 'Auto' : t.charAt(0).toUpperCase() + t.slice(1))}</h3><p>${esc(THEME_BLURBS[t])}</p></article>`,
  ).join('');

  return `<section class="brand-page" aria-labelledby="brand-page-title">
<header>
<p style="margin:0 0 8px;font-weight:600;color:var(--accent)">Brand kit v1.0</p>
<h1 id="brand-page-title"><span class="wordmark"><b>Local</b> Sutra</span> AI</h1>
<p>The mark is an <strong>L</strong> and a ring that never touch—the <strong>air gap</strong>: your data stays on your machine. A stitched seam links it to the other Sutra tools.</p>
<div class="theme-switch" role="group" aria-label="Theme preview">${themeButtons()}</div>
</header>

<h2>Wordmark</h2>
<p>Use <span class="wordmark"><b>Local</b> Sutra</span>: <strong>Local</strong> in bold weight, <strong>Sutra</strong> in regular. Not “Localsutra” or all caps.</p>

<h2>Logo versions</h2>
<div class="logo-grid">
<div class="logo-tile on-light">
<img src="../brand/svg/logo-horizontal-light.svg" width="260" height="67" alt="LocalSutra AI horizontal logo for light backgrounds" loading="lazy" decoding="async">
<small>Horizontal lockup on Paper or white</small>
</div>
<div class="logo-tile on-deep">
<img src="../brand/svg/logo-horizontal-dark.svg" width="260" height="67" alt="LocalSutra AI horizontal logo for dark backgrounds" loading="lazy" decoding="async">
<small>Horizontal lockup on Deep or Ink</small>
</div>
<div class="logo-tile on-light">
<img src="../brand/svg/logo-mark.svg" width="96" height="96" alt="LocalSutra AI mark" loading="lazy" decoding="async">
<small>Mark, full colour</small>
</div>
</div>

<h2>Colours</h2>
<div class="swatches">${SWATCHES.map(swatchHtml).join('')}</div>
<p class="contrast-note">Contrast: white on Indigo 9.54:1, Indigo on Paper 8.99:1, Glow on Deep 9.01:1, Fog on Deep 16.36:1. Never put Indigo (#2B3A9E) text on Deep (#0E1120)—it is about 1.97:1; use Glow instead.</p>

<h2>Air gap rule</h2>
<p>The <strong>L</strong> and the ring must <strong>never touch</strong>. Do not close the gap, outline through it, or join the shapes. The gap is the air gap between your data and the network.</p>

<h2>Themes</h2>
<div class="theme-cards">${themeCards}</div>
<div class="mix-strip" style="margin-top:16px">
<img src="../brand/svg/logo-horizontal-dark.svg" width="200" height="52" alt="" aria-hidden="true" loading="lazy" decoding="async">
<span>Mix theme: dark header bar, light reading area—switch with the buttons above.</span>
</div>
</section>`;
}