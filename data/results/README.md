<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (c) 2026 Vatsal Shah -->

# Community results

`published.json` is the accepted list. `localsutra results` prints that list and labels every row user-submitted. The validator is `packages/trust/results-db.mjs`.

An accepted entry has:

| Field | Rule |
| --- | --- |
| `gpu` | Device string taken from the operating system or `nvidia-smi` on the machine that ran the model. |
| `model` | Model id. |
| `quant` | Quantisation label reported with that run. |
| `context` | Integer context length from 1 to 1048576. |
| `tokensPerSec` | Tokens per second from that run. Values outside 0.01..5000 are rejected. |
| `seal` | Lowercase SHA-256 of the canonical JSON of `context`, `gpu`, `model`, `quant`, `shareSafe`, and `tokensPerSec`. |
| `shareSafe` | Must be `true`. |

The seal uses the same canonical JSON as the rest of LocalSutra (`packages/core/util.mjs`): sorted keys, undefined fields dropped.

Rejected entries include `synthetic: true`, a personal field (username, home path, IP address, email, or host-like name), a seal that does not match, and `shareSafe` other than `true`.

This file has **0** published entries and **0** GPU families. The acceptance line "ten seeds from three GPU families" is not met. No row was added, because no local model run was measured for this list.

`tests/fixtures/results/synthetic-rejected.json` is a fixture. The validator must reject it. The fields in that fixture are not measurements.
