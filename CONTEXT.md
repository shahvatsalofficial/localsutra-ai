# Context

Shared memory between Claude Code, Cursor, Antigravity and people. Rules are in [`AGENTS.md`](AGENTS.md). Keep this file short: current facts, open items and a log. Check facts before relying on them. This file is public, so no secrets or personal data.

## State on 2026-12-16

| Thing | State | How to check |
|---|---|---|
| Version on `main` | 0.6.0 | `node -e "console.log(require('./package.json').version)"` |
| npm `latest` | 0.5.0 published until tag `v0.6.0`; `npm view` can lag | `npm view localsutra-ai version` |
| GitHub Release | `v0.5.0` published; `v0.6.0` follows the merge | `gh release list` |
| CI on `main` | 0.5.0 until this pull request merges (macOS is not a required check) | `gh run list -w CI` |
| Pages | rebuilds `documents/html` then uploads | `gh run list -w Pages` |
| Branch protection on `main` | PR required, status checks required, admins enforced, no force-push/delete; 0 reviews (solo maintainer) | GitHub settings |
| Secret scanning, push protection, Dependabot | enabled | repository Settings, Code security |
| Docs site | https://shahvatsalofficial.github.io/localsutra-ai/ | open it |
| Intel epic | ClickUp `14yh2xk1ujh` (B1–B11) merged in 0.4.0 | local steering |

## Open items

1. Not proven: live inference; real multi-vendor GPUs beyond fixtures; macOS MemAvailable on a Mac; IDE skill activation; production Sigstore intel signing; OpenSSF Gold.
2. Intel honesty: never “safe/secure”; use “no known issue in bundle dated X”. No unsourced CVE-2026-* in shipping fixtures (`npm run intel:cve-verify`).
3. Owner: keep macOS CI non-required until a runner exists.
4. Trust epic `14yh2xk1ujm` is this 0.6.0 release (E1–E16, one version). npm `latest` stays 0.5.0 until the Release workflow publishes. Channel manifests still hash the `v0.5.0` tag archives. winget-pkgs and Ubuntu apt were not submitted. Published GPU rows: 0. Lighthouse not measured. `packages/core/errors.mjs` is absent, so the error catalogue has no `LS-E` rows. GitHub Settings social-preview upload is an owner step.

## Log

Newest first. One line per work session: date, tool, what changed, what was not verified.

- 2026-12-16, Cursor: 0.6.0 trust epic (E1–E16, one release) is this version. npm publish follows tag `v0.6.0`. OpenSSF Gold not claimed. Community GPU measurements: 0. winget-pkgs and Ubuntu apt not submitted. Homebrew tap and Scoop bucket still point at `v0.5.0` archives until those formulas are updated after the tag.
- 2026-12-13, Cursor: 0.5.0 look-and-feel shipped — PR #9 merged (`cef29dd`), tag `v0.5.0`, npm `localsutra-ai@0.5.0` provenance logIndex 4381011059. Epic 14yh2xk1ujk merged. macOS CI passed after bandwidth skip. OpenSSF Gold not claimed. Lighthouse not measured.
- 2026-12-12, Cursor: 0.4.0 Intel shipped — PR #7 merged (`615aa55`), tag `v0.4.0`, npm `localsutra-ai@0.4.0` with provenance (logIndex 4371973721), Pages/Quality green. Epic 14yh2xk1ujh one release. OpenSSF Gold not claimed.
- 2026-12-12, Cursor: Intel packs + docs/brand/CVE CI on `cursor/intel-0.4.0`.
- 2026-12-10, Cursor: 0.3.0 unique features (C1–C14) shipped — PR #6, tag `v0.3.0`, npm with provenance, ClickUp 14yh2xk1ujj merged.
- 2026-12-10, Cursor: 0.2.4 trust fixes shipped earlier the same day.
- 2026-12-04, Claude Code: prepared release 0.2.3 (owner approved).
- 2026-12-03, Claude Code: CodeQL/security/quality workflows; shared AGENTS/CONTEXT.
- 2026-11-26, Claude Code: 0.2.2 released (npm, GitHub).
