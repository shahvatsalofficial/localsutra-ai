# Contributing

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/svg/logo-horizontal-dark.svg">
  <img src="brand/svg/logo-horizontal-light.svg" alt="" width="280">
</picture>

Start with `AGENTS.md` (rules shared by people and AI tools), `CONTEXT.md` (current state), `npm test` and `npm run demo`. Releases follow `docs/RELEASE_CHECKLIST.md`. Avoid nonconsensual telemetry, secrets collection, untrusted command execution and automatic model downloads. Include negative security tests with every new integration. Issues should include redacted reproducible fixtures, operating system and Node version, expected result, actual result, and the boundaries of claims. Maintainers decide acceptance.

## Brand and logo

Use the official mark and wordmark on contributor-facing surfaces (issues, pull requests, release notes, security policy). Full rules, downloads and colour tokens: [docs/brand.md](docs/brand.md). Source files also live under `brand/` and `docs/brand/`; the [Google Drive brand folder](https://drive.google.com/drive/folders/1f-10YEZ1noplwvFuRGreqOLo1AyV_Q4D) mirrors the kit.

- Prefer a `<picture>` block so light and dark themes get the right horizontal lockup (`brand/svg/logo-horizontal-light.svg` and `logo-horizontal-dark.svg`).
- Keep clear space (about one quarter of the mark height) and minimum sizes from the brand doc; do not stretch, recolour or alter the mark.
- Primary brand colour is **Local Indigo** `#2B3A9E`. The GitHub Action badge uses `branding.color: purple` because Actions only allows [named badge colours](https://docs.github.com/en/actions/creating-actions/metadata-syntax-for-github-actions#brandingcolor), not custom hex values.