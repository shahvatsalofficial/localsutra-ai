# Roadmap

Maintainer: Vatsal Shah. One person maintains this repository. There is no triage rota and no named on-call rotation.

Versions follow semantic versioning (`MAJOR.MINOR.PATCH`). One ClickUp epic ships in one version. A patch release fixes that version. It does not start the next epic. The decision record is [adr/0001-one-epic-one-release.md](adr/0001-one-epic-one-release.md).

## Shipped

| Version | Epic | Status |
|---|---|---|
| 0.2.4 | Trust fixes | Shipped |
| 0.3.0 | Readiness commands (ClickUp `14yh2xk1ujj`, C1–C14) | Shipped |
| 0.4.0 | Intel (ClickUp `14yh2xk1ujh`, B1–B11): inventory, advisories, exposure, scan-model, secrets, cloud, datalayer, supplychain, brief | Shipped |
| 0.5.0 | Look and feel (ClickUp `14yh2xk1ujk`) | Shipped |

Published package on npm for the look release: `localsutra-ai@0.5.0`. This file does not restate provenance indexes.

## This release

| Version | Epic | Status |
|---|---|---|
| 0.6.0 | Trust (EE): contributor docs, issue forms, and the one-epic release rule | In progress. Not released. |

0.6.0 is the version under work on this branch. EE is not done. Do not treat a merged documentation pull request as a published release. Tagging and npm publish stay with the maintainer after the epic is actually finished.

## SemVer in this repository

- **Patch** (`0.5.1`): a fix that does not change a command, a report field, or a documented promise.
- **Minor** (`0.6.0`): one epic. New commands or report fields land here. Before 1.0, a breaking change is also a minor, and `CHANGELOG.md` must say what broke.
- **Major** (`1.0.0` and later): breaking changes after the deprecation window below. 1.0 is not scheduled on this page.

An independent security review is not claimed. A Lighthouse desktop run of the local docs home is recorded in `docs/lighthouse-desktop.json`.

## Deprecation

A deprecated command, flag, report field, or document stays for **one minor version** after the `CHANGELOG.md` notice.

Example: announced deprecated in 0.6.0, still present in 0.6.x, removable in 0.7.0. A patch must not remove it. Nothing in the shipped 0.5.0 line is marked deprecated by this page.

## What is not on this map

Live inference, real multi-vendor GPU proof, native IDE skill activation, and production Sigstore signing stay unverified until a recorded run says otherwise. See `docs/STATUS.md`.
