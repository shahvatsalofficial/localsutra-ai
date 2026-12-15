# 1. One epic, one release

## Status

Accepted as the release rule for this repository. Release 0.6.0 (trust / EE) is in progress and is not shipped.

## Context

LocalSutra AI publishes one npm version per ClickUp epic. 0.4.0 shipped the intel epic. 0.5.0 shipped the look epic. Splitting an epic across versions, or folding two epics into one tag, makes the changelog and `docs/STATUS.md` disagree with what people can install.

The maintainer is Vatsal Shah. Releases are tagged from `main` and published by the release workflow. This record does not create a second approver.

## Decision

- One ClickUp epic is one semantic version.
- A patch repairs that version. It does not open the next epic.
- Deprecations last one minor version, as written in `docs/roadmap.md`.
- The maintainer decides when the epic is finished. A task inside the epic, including contributor docs, does not by itself mean the version is released.

## Consequences

- The changelog for a version should match one epic.
- Work for a later epic waits for the next minor.
- `npm run release:prep` and tagging stay on the release checklist. This ADR does not perform them.
- Contributors follow `CONTRIBUTING.md`. Security reports use GitHub private advisories, not a public issue.
