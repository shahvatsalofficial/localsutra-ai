# Project

How this repository is maintained and versioned. Release 0.6.0 (trust / EE) is in progress. This page does not mark it shipped.

The maintainer is Vatsal Shah. There is no triage rota. Conduct is in `CODE_OF_CONDUCT.md`. Setup, style, and the docs checklist are in `CONTRIBUTING.md`.

## Five-minute setup

Node.js 22 or newer. Zero npm dependencies, so skip `npm install`.

```bash
git clone https://github.com/shahvatsalofficial/localsutra-ai.git
cd localsutra-ai
npm test
npm run docs
```

`npm test` runs the suite. `npm run docs` rebuilds the site from `documents/md`. New source files carry an SPDX Apache-2.0 header and a 2026 copyright line for Vatsal Shah. Tests use `node:test` and `node:assert/strict`.

## One epic, one version

| Version | What shipped or is in progress |
|---|---|
| 0.4.0 | Intel epic. Shipped. |
| 0.5.0 | Look epic. Shipped. |
| 0.6.0 | Trust epic (EE). In progress. Not released. |

Semantic versions are `MAJOR.MINOR.PATCH`. One ClickUp epic is one minor version. A deprecated command, flag, or field stays for one minor version after the changelog notice, then it may be removed. The record is `docs/adr/0001-one-epic-one-release.md`. The table with the deprecation example is `docs/roadmap.md`.

## Reporting

Bugs and feature ideas use the GitHub issue forms. Those forms ask you to confirm that secrets, tokens, prompts, and hardware inventories are not included. Vulnerabilities use a private advisory: https://github.com/shahvatsalofficial/localsutra-ai/security/advisories/new

`docs/good-first-issues.md` lists 20 small documentation proposals. They are not open issues, and the page does not claim that a volunteer has merged one.

## Docs checklist for a pull request

Update the surfaces the change actually affects: `README.md`, the pages under `documents/md/` (then `npm run docs`), `CHANGELOG.md`, and `llms.txt` when an assistant-facing fact changed.

## Site navigation

This chapter is a source file the site builder can read (the title is the first heading). The builder only publishes chapters listed in its navigation. Until `33-project` is on that list, `npm run docs` reports `doc not in navigation`. Adding the id is a one-line navigation change in `documents/build.mjs`, tracked as a proposal in `docs/good-first-issues.md`.
