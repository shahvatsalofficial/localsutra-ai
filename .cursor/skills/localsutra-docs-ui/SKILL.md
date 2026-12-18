---
name: localsutra-docs-ui
description: Use when changing LocalSutra docs Pages UI, FAQ help center, site.css/site.js, consent banner, mobile layout, motion, or design tokens; keeps evidence-bench direction and pixel-perfect mobile-first rules.
license: Apache-2.0
metadata:
  author: Vatsal Shah
  project: LocalSutra AI
---

# LocalSutra Docs UI

## Triggers
- docs site looks third-class / template / SaaS-card
- FAQ or help center redesign
- mobile layout broken / not pixel perfect
- add animation or transition on docs Pages
- theme contrast bug (ghost text, white nav pill)
- consent banner / GTM / visit-count UI (docs only; CLI sends nothing)

## Direction: evidence bench
- Product is offline local-AI readiness with proof. Visual language = terminal output, seals, loopback — not generic SaaS card grids.
- Brand indigo stays: light `--brand #2B3A9E`, dark `--brand #9DB0FF`. Fonts: IBM Plex Sans + JetBrains Mono.
- Memorable element = hero terminal. Keep surrounding chrome quiet.
- Avoid AI-slop defaults: cream+terracotta, acid-green on black, broadsheet hairlines, identical soft grey cards, ALL-CAPS tracked eyebrows, middle-dot meta rows, trailing `→` on every CTA.

## Where this skill lives
- Path: `.cursor/skills/localsutra-docs-ui/SKILL.md` (Cursor agent skill).
- Not under `skills/` — that folder is locked to the 20 CLI agent skills.

## Files
- `documents/site/site.css` — tokens, layout, motion, responsive
- `documents/site/site.js` — nav, copy, TOC, consent, scroll reveal
- `documents/site/help-center.mjs` — FAQ accordion CSS/JS (must follow `data-theme` via site tokens, not OS-only)
- `documents/build.mjs` — shell, landing HTML, consent boot, GTM IDs
- Rebuild: `npm run docs` from repo root. Pages CI rebuilds `documents/html`.

## Mobile-first rules
1. Base styles assume phone; enhance at `600` / `959` / `1180`.
2. Gutters ≥16px; respect `env(safe-area-inset-*)`.
3. Tap targets ≥44px (`--tap`).
4. Stats: 2-col mid, 1-col under ~380px. No horizontal page scroll (`overflow-x: clip`).
5. Tables wrap on small screens; terminal uses `pre-wrap`.

## Motion rules
1. One page-load hero stagger (`.hero-copy` + `.hero-term`). No fade-up on every card.
2. Scroll reveal only on `.section` / `.stats` / `.band` via `.ls-reveal` → `.is-in`.
3. FAQ: accordion open animation + chevron rotate; one open item at a time OK.
4. Always honor `prefers-reduced-motion: reduce` (kill animation/transition).

## Theme rules
1. Tokens live on `[data-theme=light|dark|auto|mix]`. Sync dark for `auto` under `prefers-color-scheme: dark`.
2. FAQ `#help-center` must use `var(--text)`, `var(--surface)`, `var(--font)`, etc. — never a second OS-only palette that fights `data-theme`.
3. Never claim OpenSSF Gold, five testers, or unsourced CVE in UI copy.

## Analytics (docs Pages only)
- GTM `GTM-KRFCN2HG`, GA4 `G-Y4PL5XP428`. Load GTM only after Accept. Consent Mode defaults denied. Key `ls-docs-analytics`.
- Decline keeps trackers off. CLI never loads this.

## Procedure
1. Read current `site.css` tokens and `help-center.mjs` before editing.
2. Change CSS/JS/source modules; run `npm run docs`.
3. Spot-check landing, a doc page, FAQ (`11-roadmap-and-faq.html`), dark + light + `auto`, 375px and 1280px.
4. Run focused tests: `node --test tests/docs-consent.test.mjs tests/faq-source.test.mjs` when those areas change.
5. Docs-only Pages PR: no new npm tag unless user asks. Update steering + canvas + `graphify update .` from workspace root after ship.

## Output
State what changed (files), viewport checks done, and whether Pages rebuild is required. Do not invent design tokens outside the indigo evidence-bench system.
