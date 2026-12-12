# Context

Shared memory between Claude Code, Cursor, Antigravity and people. Rules are in [`AGENTS.md`](AGENTS.md). Keep this file short: current facts, open items and a log. Check facts before relying on them. This file is public, so no secrets or personal data.

## State on 2026-12-12

| Thing | State | How to check |
|---|---|---|
| Version on `main` | 0.4.0 | preparing on `cursor/intel-0.4.0` until PR merges |
| npm `latest` | 0.3.0 | `npm view localsutra-ai version` (0.4.0 after tag publish) |
| GitHub Release | `v0.3.0` published | `gh release list` (add `v0.4.0` after merge) |
| CI on `main` | 0.3.0 green (macOS non-required) | `gh run list -w CI` |
| Pages | rebuilds `documents/html` then uploads | `gh run list -w Pages` |
| Branch protection on `main` | PR required, status checks required, admins enforced, no force-push/delete; 0 reviews (solo maintainer) | GitHub settings |
| Secret scanning, push protection, Dependabot | enabled | repository Settings, Code security |
| Docs site | https://shahvatsalofficial.github.io/localsutra-ai/ | open it |
| Intel epic | ClickUp `14yh2xk1ujh` (B1–B11) shipping in one release 0.4.0 | local steering only |

## Open items

1. After PR merge: tag `v0.4.0`, npm publish with provenance, ClickUp `merged` on epic `14yh2xk1ujh` + B1–B11.
2. Not proven: live inference; real multi-vendor GPUs beyond fixtures; macOS MemAvailable on a Mac; IDE skill activation; production Sigstore intel signing; OpenSSF Gold.
3. Intel honesty: never “safe/secure”; use “no known issue in bundle dated X”. No unsourced CVE-2026-* in shipping fixtures (`npm run intel:cve-verify`).
4. Branch coverage on several new Intel modules may sit near the 82% floor — document gaps; raise with more fixtures when practical.
5. Owner: keep macOS CI non-required until a runner exists.

## Log

Newest first. One line per work session: date, tool, what changed, what was not verified.

- 2026-12-12, Cursor: Intel epic 14yh2xk1ujh on `cursor/intel-0.4.0` for one release 0.4.0. B1–B11 packs, docs/brand, SPDX headers, CVE CI, FAQ/STATUS/AGENTS/llms, 685 tests 0 fail. Not merged/npm yet.
- 2026-12-12, Cursor: Intel packs landed; release:prep bump to 0.4.0.
- 2026-12-10, Cursor: 0.3.0 unique features (C1–C14) shipped — PR #6, tag `v0.3.0`, npm with provenance, ClickUp 14yh2xk1ujj merged.
- 2026-12-10, Cursor: 0.2.4 trust fixes shipped earlier the same day.
- 2026-12-04, Claude Code: prepared release 0.2.3 (owner approved).
- 2026-12-03, Claude Code: CodeQL/security/quality workflows; shared AGENTS/CONTEXT.
- 2026-11-26, Claude Code: 0.2.2 released (npm, GitHub).
