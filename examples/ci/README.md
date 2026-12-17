<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (c) 2026 Vatsal Shah -->
# LocalSutra scan in CI

`localsutra scan` reads repository files only. It makes no network calls and needs no secrets.

| File | Use |
|---|---|
| `github-pr.yml` | GitHub pull request job: scan, upload SARIF for annotations, keep one updating PR comment when `comment` is true |
| `weekly.yml` | Weekly example. Idle until `LOCALSUTRA_WEEKLY` is true. One issue, edited in place |
| `../../.github/workflows/reusable-localsutra.yml` | Reusable `workflow_call` scan with a path, a fail level, and a finding count |
| `gitlab-ci.yml` | GitLab merge request job with JUnit and SARIF artifacts |
| `azure-pipelines.yml` | Azure Pipelines PR job with JUnit results |
| `../../.pre-commit-hooks.yaml` | `pre-commit` hook `localsutra-scan` |
| `../../action.yml` | Composite GitHub Action (`uses: shahvatsalofficial/localsutra-ai@<sha>` or `uses: ./`) |

## Pins to resolve before you copy

These examples use commit-pinned actions where this repository already verified a SHA (`actions/checkout`, `github/codeql-action/upload-sarif`).
Two references are marked `# TODO pin`: the LocalSutra action itself and `actions/github-script`. Resolve each tag yourself and replace `@TAG` with the 40-hex SHA and a `# vX.Y.Z` comment:

```
gh api repos/actions/github-script/git/ref/tags/TAG
gh api repos/shahvatsalofficial/localsutra-ai/git/ref/tags/TAG
```

If the tag is annotated, follow the returned tag object to its commit SHA. Do not guess a SHA.

## Command

```
localsutra scan [--path DIR] [--changed-since REF] [--sarif FILE] [--junit FILE] [--summary-md FILE] [--fail-on error|warning|none]
```

Exit code 1 when a finding is at or above `--fail-on` (default `error`). `--changed-since REF` runs `git diff --name-only REF...HEAD`; without git it falls back to a full scan and records a warning.

## Suppressions

Inline: `localsutra-ignore: LS-EXP-001 reason text` in a comment on the same line or the line above. A missing reason is itself a finding (`LS-SUP-001`).
File: `.localsutraignore`, one `RULE glob # reason` per line (at most 200 rules, 64 KB).

## Limits

A static scan finds patterns. It does not prove safety and can report false positives. Reports hold a 12-hex fingerprint of a secret, never the secret.
