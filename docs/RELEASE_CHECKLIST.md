# Release process

Same steps for Claude Code, Cursor, Antigravity and people. Steps marked **owner** need the owner's explicit go-ahead.

## 1. Prepare
1. `git status` clean, `git pull --ff-only`.
2. Branch: `<tool>/release-X.Y.Z`.
3. Write the `## X.Y.Z - YYYY-MM-DD` section in `CHANGELOG.md`.
4. Run:

```bash
npm run release:prep -- X.Y.Z
```

It updates `package.json`, `packages/core/version.mjs`, `.claude-plugin/plugin.json`, `CITATION.cff` and the version row in `CONTEXT.md`, then runs demo, audit, docs, proof, docs again and tests. It stops at the first failure. It never commits, tags or publishes. It takes several minutes.

## 2. Check
- `npm test` reports 0 failed; `docs/proof/fuzz-results.json` shows 0 unexpected crashes.
- `npm run intel:cve-verify` reports `ok: true` (no unsourced CVE-2026-* in shipping fixtures).
- The audit verdict is not `BLOCKED_UNSAFE`; explain any skipped check.
- `npm pack --dry-run` lists only intended files.
- README and Pages show brand assets from `brand/` / `docs/brand/` (synced from the owner brand kit).
- Read the diff. Look at the built site in a browser if documentation changed.
- One JIRA epic per release: do not split a planned epic across multiple npm versions.

## 3. Merge
5. Commit, push the branch, open a pull request.
6. Wait for CI. Every job should pass. If a hosted runner is never assigned (seen with macOS), re-run the failed job; if it still cannot run, say so in the release notes and `CONTEXT.md`.
7. **Owner:** merge.

## 4. Publish (**owner**)
8. On updated `main`:

```bash
git tag -a vX.Y.Z -m "LocalSutra AI X.Y.Z"
git push origin vX.Y.Z
gh release create vX.Y.Z --title "LocalSutra AI X.Y.Z" --notes-from-tag
```

Replace the notes with the changelog section. Push the tag from `main`. The Release workflow refuses `workflow_dispatch` and refuses a tag whose commit is not on `main`. It then runs tests, checks the tag matches `package.json`, writes `sbom.cdx.json`, attests the packed tarball, and publishes with npm trusted publishing when that version is not already on npm (repository `shahvatsalofficial/localsutra-ai`, workflow `release.yml`). No npm token is stored.

## 5. Verify
9. The Release run succeeded. npm may take a few minutes after that.

```bash
npm view localsutra-ai version
npx --yes localsutra-ai@X.Y.Z --version
```

10. Pages run succeeded if `documents/` changed, and the site loads.
11. Update `CONTEXT.md`: state table, open items, log line.

## Rollback
Publish a new patch version and `npm deprecate` the bad one. Do not unpublish a version others may use. Do not move a published tag.

## Sign-off
A human maintainer approves each release. No tool approves a release.

Track work in JIRA project `OSC` only. Comment the `OSC` issue after merge or release. Transition to Done only when acceptance is true. Do not use ClickUp.
