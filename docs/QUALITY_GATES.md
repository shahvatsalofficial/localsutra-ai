# Quality and security gates

| Workflow | Runs on | What it checks | Fails the run? |
|---|---|---|---|
| CI | push, pull request | tests on Linux, Windows and macOS; demo; audit; clean install of the packed tarball; committed-token scan | yes |
| CodeQL | push, pull request, weekly | JavaScript and workflow files, `security-extended` queries | alerts go to the Security tab |
| Security | push, pull request, weekly | dependency review on pull requests; zizmor workflow analysis | dependency review: yes; zizmor findings go to the Security tab |
| Quality | push, pull request, weekly | actionlint; every module parses; coverage floors; docs, tests, fuzz and audit regenerate; npm package contents and zero dependencies | yes |
| OpenSSF Scorecard | push to `main`, weekly | repository supply-chain practices | reports only |
| Release | version tag | tests, audit, tag matches version, publish with provenance | yes |
| Pages | changes under `documents/` | deploys the documentation site | yes |

## Rules the tests enforce (`tests/workflows.test.mjs`)
- Every action is pinned to a full commit SHA with a version comment. Dependabot proposes updates.
- Every workflow starts with `contents: read`; no `pull_request_target`, `write-all` or `contents: write`.
- Every checkout sets `persist-credentials: false`.
- The release workflow tests and audits before publishing and stores no npm token.

## Coverage floors
`npm run coverage`: lines 90%, branches 82%, functions 90%, tests excluded. Raise a floor when coverage rises; do not lower it to pass.

## Repository settings (owner)
These are GitHub settings, not files, so workflows cannot turn them on: secret scanning, push protection, Dependabot alerts and security updates, and branch protection on `main` with required checks. Check `CONTEXT.md` for their current state.

## Not covered
No independent security review, no runtime egress test, no signed release beyond npm provenance, no SBOM.
