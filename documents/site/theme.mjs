// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

/** @type {readonly ['auto', 'light', 'dark', 'mix']} */
export const THEME_CHOICES = ['auto', 'light', 'dark', 'mix'];

export const THEME_STORAGE_KEY = 'localsutra-theme';

const DEFAULT_DESCRIPTION =
  'Check whether a model fits your machine, estimate speed, and review exposure—all offline, with evidence you can verify.';

/**
 * Brand tokens, four themes (auto/light/dark/mix), focus ring, and 44px tap targets.
 * System UI stack only. Accent on Deep uses Glow, never Indigo body text.
 */
export function brandCss() {
  return `/* LocalSutra AI site theme — brand tokens v1.0 */
:root{
--ls-indigo:#2B3A9E;--ls-violet:#4F55D6;--ls-sky:#C4D2FF;--ls-glow:#9DB0FF;--ls-ink:#14161F;--ls-paper:#F7F8FC;--ls-deep:#0E1120;--ls-fog:#EDEFF9;
--bg:var(--ls-paper);--text:var(--ls-ink);--accent:var(--ls-indigo);--panel:#fff;--line:#DDE1F0;--mark-grad:linear-gradient(135deg,#2B3A9E,#4F55D6);
--hero-bg:var(--ls-paper);--hero-text:var(--ls-ink);--hero-accent:var(--ls-indigo);--on-accent:#fff;color-scheme:light}
:root[data-theme="light"]{--bg:var(--ls-paper);--text:var(--ls-ink);--accent:var(--ls-indigo);--panel:#fff;--line:#DDE1F0;--hero-bg:var(--ls-paper);--hero-text:var(--ls-ink);--hero-accent:var(--ls-indigo);color-scheme:light}
:root[data-theme="dark"]{--bg:var(--ls-deep);--text:var(--ls-fog);--accent:var(--ls-glow);--panel:#171B33;--line:#2A3060;--hero-bg:var(--ls-deep);--hero-text:var(--ls-fog);--hero-accent:var(--ls-glow);color-scheme:dark}
:root[data-theme="mix"]{--bg:var(--ls-paper);--text:var(--ls-ink);--accent:var(--ls-indigo);--panel:#fff;--line:#DDE1F0;--hero-bg:var(--ls-deep);--hero-text:var(--ls-fog);--hero-accent:var(--ls-glow);color-scheme:light}
@media (prefers-color-scheme:dark){
:root[data-theme="auto"]{--bg:var(--ls-deep);--text:var(--ls-fog);--accent:var(--ls-glow);--panel:#171B33;--line:#2A3060;--hero-bg:var(--ls-deep);--hero-text:var(--ls-fog);--hero-accent:var(--ls-glow);color-scheme:dark}
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-underline-offset:3px}
:root[data-theme="dark"] a,:root[data-theme="mix"] .site-header a{color:var(--ls-glow)}
@media (prefers-color-scheme:dark){:root[data-theme="auto"] a{color:var(--ls-glow)}}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,[tabindex]:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.theme-switch{display:flex;flex-wrap:wrap;gap:6px}
.theme-switch button{font:600 .85rem system-ui,-apple-system,"Segoe UI",sans-serif;border:1px solid var(--line);background:var(--panel);color:var(--text);border-radius:99px;padding:0 16px;min-height:44px;min-width:44px;cursor:pointer}
.theme-switch button[aria-pressed="true"]{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
:root[data-theme="dark"] .theme-switch button[aria-pressed="true"],:root[data-theme="mix"] .site-header .theme-switch button[aria-pressed="true"]{color:var(--ls-deep)}
@media (prefers-color-scheme:dark){:root[data-theme="auto"] .theme-switch button[aria-pressed="true"]{color:var(--ls-deep)}}
.wordmark{font-weight:400;letter-spacing:-.02em;color:inherit}
.wordmark b{font-weight:700}
.contrast-note{font-size:.92rem;color:color-mix(in srgb,var(--text) 82%,transparent)}
.brand-page{max-width:1040px;margin:0 auto}
.brand-page h2{font-size:clamp(1.3rem,3.5vw,1.7rem);margin:44px 0 10px;line-height:1.15}
.brand-page .logo-grid{display:grid;gap:12px;grid-template-columns:1fr}
.brand-page .logo-tile{border:1px solid var(--line);border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:10px;align-items:flex-start;background:var(--panel)}
.brand-page .logo-tile.on-light{background:#F7F8FC;color:#14161F}
.brand-page .logo-tile.on-deep{background:#0E1120;color:#EDEFF9}
.brand-page .logo-tile img{max-width:100%;height:auto}
.brand-page .swatches{display:grid;gap:10px;grid-template-columns:repeat(2,1fr)}
.brand-page .swatch{border-radius:12px;padding:14px;min-height:112px;display:flex;flex-direction:column;justify-content:flex-end;border:1px solid var(--line)}
.brand-page .swatch b{font-size:1rem}.brand-page .swatch code{font:600 .85rem ui-monospace,Menlo,Consolas,monospace}
.brand-page .swatch small{opacity:.85;font-size:.85rem}
.brand-page .theme-cards{display:grid;gap:12px;grid-template-columns:1fr}
.brand-page .theme-card{border:1px solid var(--line);border-radius:12px;padding:14px 16px;background:var(--panel)}
.brand-page .theme-card h3{margin:0 0 6px;font-size:1rem}
.brand-page .theme-card p{margin:0;font-size:.92rem;color:color-mix(in srgb,var(--text) 78%,transparent)}
.brand-page .mix-strip{background:var(--ls-deep);color:var(--ls-fog);border-radius:12px;padding:16px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}
@media (min-width:760px){
.brand-page .logo-grid{grid-template-columns:1fr 1fr}
.brand-page .swatches{grid-template-columns:repeat(4,1fr)}
.brand-page .theme-cards{grid-template-columns:repeat(2,1fr)}
}`;
}

/**
 * Inline boot script: read saved theme, set data-theme, wire theme-switch buttons to setTheme.
 */
export function themeBootScript() {
  return `(function(){
var KEY=${JSON.stringify(THEME_STORAGE_KEY)};
var VALID={auto:1,light:1,dark:1,mix:1};
function pressButtons(t){
document.querySelectorAll('.theme-switch button[data-theme]').forEach(function(b){
b.setAttribute('aria-pressed',String(b.getAttribute('data-theme')===t));
});
}
function apply(t){
var el=document.documentElement;
if(!VALID[t])t='auto';
el.setAttribute('data-theme',t);
pressButtons(t);
var tb=document.getElementById('theme-btn');
if(tb){
var dark=t==='dark';
tb.setAttribute('aria-pressed',String(dark));
tb.setAttribute('aria-label',dark?'Switch to light theme':'Switch to dark theme');
}
}
window.setTheme=function(t){
try{localStorage.setItem(KEY,t);}catch(e){}
apply(t);
};
var saved='auto';
try{
var s=localStorage.getItem(KEY);
if(s&&VALID[s])saved=s;
else{var old=localStorage.getItem('ls-theme');if(old==='dark'||old==='light')saved=old;}
}catch(e){}
apply(saved);
document.addEventListener('click',function(ev){
var b=ev.target.closest&&ev.target.closest('.theme-switch button[data-theme]');
if(b){window.setTheme(b.getAttribute('data-theme'));return;}
if(ev.target.closest&&ev.target.closest('#theme-btn')){
var cur=document.documentElement.getAttribute('data-theme');
window.setTheme(cur==='dark'?'light':'dark');
}
});
})();`;
}

/**
 * Favicon links and theme-color for pages under documents/html/.
 * @param {string} [description]
 */
export function headBrandTags(description = DEFAULT_DESCRIPTION) {
  const esc = s =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  return `<meta name="description" content="${esc(description)}">
<link rel="icon" type="image/svg+xml" href="../brand/favicon.svg">
<link rel="icon" href="../brand/favicon.ico" sizes="any">
<meta name="theme-color" content="#2B3A9E">`;
}