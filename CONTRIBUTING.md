# Contributing

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/svg/logo-horizontal-dark.svg">
  <img src="brand/svg/logo-horizontal-light.svg" alt="" width="280">
</picture>

Start with `AGENTS.md` (rules shared by people and AI tools), `CONTEXT.md` (current state), `npm test` and `npm run demo`. Releases follow `docs/RELEASE_CHECKLIST.md`. Avoid nonconsensual telemetry, secrets collection, untrusted command execution and automatic model downloads. Include negative security tests with every new integration. Issues should include redacted reproducible fixtures, operating system and Node version, expected result, actual result, and the boundaries of claims. Maintainers decide acceptance.

Maintainer: Vatsal Shah. There is no triage rota. Version rules: [docs/roadmap.md](docs/roadmap.md). Conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Set up in five minutes

You need Node.js 22 or newer. The repository has zero npm dependencies, so there is no `npm install`.

```bash
git clone https://github.com/shahvatsalofficial/localsutra-ai.git
cd localsutra-ai
npm test
npm run docs
```

`npm test` runs the suite. `npm run docs` rebuilds `documents/html` from `documents/md`. Do not edit `documents/html` by hand. A new chapter under `documents/md/` must also be named in the navigation list inside `documents/build.mjs`, or the docs build stops with `doc not in navigation`.

While you work, run the file you touched:

```bash
node --test tests/<your>.test.mjs
```

## Style

- New source files start with `SPDX-License-Identifier: Apache-2.0` and `Copyright (c) 2026 Vatsal Shah`.
- Stay at zero npm dependencies. Do not add a package unless the maintainer agrees.
- Tests use `node:test` and `node:assert/strict`.
- Do not put secrets, tokens, prompts, private keys, or hardware inventories in issues, pull requests, or commits. Secret fixtures stay under `fixtures/intel/secrets/` and the allow-list in `.gitleaks.toml`.

## Docs checklist

When a change affects what people or assistants read, update the surfaces that changed:

- [ ] `README.md` if a command, flag, or user-facing claim changed
- [ ] Pages under `documents/md/`, then `npm run docs` (do not hand-edit `documents/html`)
- [ ] `CHANGELOG.md`
- [ ] `llms.txt` if an assistant-facing fact changed

Behaviour claims belong in `docs/STATUS.md` only when a test or a proof file backs them. Do not claim “safe” or “secure”. A Lighthouse score belongs there only when a saved run records the tool version, URL, and category scores.

## Reporting

Bugs use the bug issue form. Feature ideas use the feature form. Vulnerabilities go to a private advisory: https://github.com/shahvatsalofficial/localsutra-ai/security/advisories/new . Do not open a public issue for a vulnerability, and do not paste secrets into either form.

Small tasks a new person could pick up are listed as proposals in [docs/good-first-issues.md](docs/good-first-issues.md). That list is not a set of open GitHub issues.

## Brand and logo

Use the official mark and wordmark on contributor-facing surfaces (issues, pull requests, release notes, security policy). Full rules, downloads and colour tokens: [docs/brand.md](docs/brand.md). Source files also live under `brand/` and `docs/brand/`; the [Google Drive brand folder](https://drive.google.com/drive/folders/1f-10YEZ1noplwvFuRGreqOLo1AyV_Q4D) mirrors the kit.

- Prefer a `<picture>` block so light and dark themes get the right horizontal lockup (`brand/svg/logo-horizontal-light.svg` and `logo-horizontal-dark.svg`).
- Keep clear space (about one quarter of the mark height) and minimum sizes from the brand doc; do not stretch, recolour or alter the mark.
- Primary brand colour is **Local Indigo** `#2B3A9E`. The GitHub Action badge uses `branding.color: purple` because Actions only allows [named badge colours](https://docs.github.com/en/actions/creating-actions/metadata-syntax-for-github-actions#brandingcolor), not custom hex values.
