# Changelog

## 0.2.4 - 2026-12-10
- Trust fixes from the 0.2.2 review, shipped together: seal checks accept only 64 hex characters and return false instead of throwing; `canonical()` rejects NaN, Infinity and BigInt; hardware profiles from a file must match schema `localsutra.hardware.v1` and a valid seal unless `--trust-unsealed`; redaction covers Hugging Face, Google, Slack, Stripe, GitLab, JWT, database URLs and Azure account keys on every free-text field; the report server rejects the placeholder token, a foreign Host and repeated failures; report writes are atomic; runtime probes use an allow-list of ports and never copy response bytes into errors; `install-skills --update` and `uninstall-skills` follow a manifest and keep edited files; unknown flags fail with a suggestion; JSON imports reject prototype keys and extreme depth.
- Fit states are `fits_comfortably`, `tight`, `does_not_fit` and `unknown`. A missing KV cache is `unknown`. VRAM uses free memory from `nvidia-smi` when that field is present. Usable RAM subtracts a 0.5 GB reserve and does not count swap.
- Documentation facts (audit check count, fit labels, Node 22) are checked by `tests/docs-facts.test.mjs`. The 0.2.0 note below named `documents/LocalSutra-AI/`; the documentation sources live in `documents/md/`.
- Brand lockup from the project brand kit is on the README and the docs site.
- Supply chain: gitleaks workflow, CycloneDX SBOM with an empty component list, release refused unless the ref is a tag whose commit is on `main`, Pages rebuilds the site before upload. This release does not claim an OpenSSF Gold badge.

## 0.2.3 - 2026-12-04
- Fixed three CodeQL findings: `verify`, `fit`, `compare` and `serve` now open a file once and check and read through that handle (no check-then-read race); documentation anchor slugs no longer use partial tag stripping.
- New workflows: CodeQL, Security (dependency review, zizmor), Quality (actionlint, coverage floors, evidence regeneration, package contents), OpenSSF Scorecard.
- All actions pinned to commit SHAs; checkouts drop credentials; release runs the audit before publishing and no longer asks for `contents: write`; the publishing job uses the bundled npm (no extra install, no cache) and Pages write scopes sit only on the deploy job.
- Shared `AGENTS.md` and `CONTEXT.md` for Claude Code, Cursor and Antigravity, with short tool pointer files.
- `npm run release:prep -- X.Y.Z`; release checklist rewritten; drift tests in `tests/agents.test.mjs`.

## 0.2.2 - 2026-11-25
### Changed
- Documentation site rebuilt: landing page, light theme by default with a dark toggle, phone and desktop layouts, sidebar and on-page contents, sitemap, robots.txt and structured data.
### Added
- Visuals: pipeline, decision flowcharts, trust-boundary diagram, memory-fit chart, cold/warm timing chart, evidence ladder, architecture layers.
- New pages: Real-World Scenarios (nine situations with output produced by the real CLI at build time) and How It Works.
- `npm run docs`; `tests/docs.test.mjs` checks links, placeholders, theme default and version on the built site.

## 0.2.1 - 2026-11-17
### Changed
- Requires Node.js 22+ (Node 20 is end of life). CI matrix: Node 22 and 24 on Linux and Windows, Node 24 on macOS.
- GitHub Actions moved to current majors (`checkout@v7`, `setup-node@v7`, `upload-artifact@v7`); Dependabot keeps them current.
### Added
- Documentation site on GitHub Pages: https://shahvatsalofficial.github.io/localsutra-ai/ (built from `documents/html`, deployed by `pages.yml`).
- Issue and pull-request templates, Dependabot config, `CODEOWNERS`.
- Tests that keep `package.json`, the plugin manifest, `CITATION.cff` and `version.mjs` on one version, and validate every report against the envelope schema.
### Fixed
- `.claude-plugin/plugin.json` still said 0.1.0 and linked to a placeholder `OWNER/localsutra` URL.
- Schema `$id` pointed at `example.invalid`; it now points at the real raw file URL.

## 0.2.0 — 2026-11-16
### Added
- `audit` command: 37 adversarial assurance checks, sample outputs, evidence tiers and a not-tested list, written as **HTML, Markdown and JSON** (`audit-report.*` plus per-artifact reports). Verdicts: `APPROVED_WITH_EVIDENCE`, `REVIEW_REQUIRED`, `BLOCKED_UNSAFE`.
- Every report command now writes JSON + Markdown + HTML (`--out`) or prints any of them (`--format`). Accessible, responsive, light/dark, print-friendly HTML.
- Hardware: NVIDIA GPU name/VRAM/driver via `nvidia-smi` (fixed argv, strict parser), free disk space, WSL detection, single-GPU VRAM fit.
- Runtime probe failure codes (`timeout`, `redirect_refused`, `response_too_large`, `invalid_payload`, `unreachable`, `http_error`, `not_ready`), cold vs warm labelling for inference samples, benchmark warm-up and stdev.
- `--version`, `--force`, `--quiet`, `--dry-run`, `--format`; `privacy` now includes a data inventory.
- `scripts/proof.mjs` regenerates test logs, fuzz results, CLI transcripts and a real audit under `docs/proof/`.
- Documentation set under `documents/LocalSutra-AI/` (MD + HTML), `llms.txt`, `CITATION.cff`, `NOTICE`, `THIRD_PARTY_NOTICES.md`, `SUPPORT.md`.
- 122 tests (was 84), including seeded fuzzing and CLI end-to-end tests.
### Fixed
- Installer rejected valid project directories on Windows when the path used 8.3 short names (false "symlinked project" error). It now canonicalises the root and checks every deeper path segment with `lstat`.
- Windows CI: symlink tests now use junctions; no more `EPERM` failures; test runner no longer depends on shell globbing.
- `canonical()` serialised `undefined` members inconsistently, which could break a seal after a JSON round-trip.
- Report server now answers non-GET requests with 405 and no longer sends a permissive CORS header.
- Markdown reports now escape pipes and control characters; duplicate model ids and empty catalogs are rejected.
### Changed
- Published as `localsutra-ai` on npm (binary names `localsutra`, `localsutra-ai`).

## 0.1.0 — 2026-11-16
Working offline-first core, explicit loopback probe, benchmark/report APIs, initial specialist skills and workflow definitions.
