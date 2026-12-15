# Security program

Private vulnerability reports, the RFC 9116 file the site lead will publish, and the VEX dry-run that currently lists no advisories.

## Private reporting

Send reports through GitHub private vulnerability reporting: https://github.com/shahvatsalofficial/localsutra-ai/security/advisories/new

Do not open a public issue for an unfixed report. Leave out model files, API keys, prompts, hardware inventories and system identifiers.

Targets: acknowledge within 3 days, and a fix plan within 14 days. These are targets for a volunteer project, not a paid SLA.

Supported versions: latest 0.x.

No PGP key is published.

## Hall of thanks

Empty until a real report exists.

## security.txt

`docs/security.txt` is the RFC 9116 source. The site lead copies it to https://shahvatsalofficial.github.io/localsutra-ai/.well-known/security.txt

| Field | Value |
|---|---|
| Contact | The private advisory URL above |
| Expires | 2027-12-15T00:00:00.000Z (one year after 2026-12-15) |
| Preferred-Languages | en |
| Canonical | The Pages URL above |

The Canonical field names where the file is intended to live. This chapter does not claim that URL is already serving the file.

## VEX dry-run

`advisories/localsutra.vex.json` is an OpenVEX-like document. `statements` is empty because no advisory has been issued. The dry-run is that file. It is not a published GitHub Security Advisory, and it contains no vulnerability ids.

## security-info

The command name is `security-info`. It prints the version from `packages/core/version.mjs` and the statement count in the VEX file.

Captured from `node packages/cli/index.mjs security-info` on 2026-12-15:

```text
LocalSutra AI 0.5.0
advisories file has 0 statements
```
