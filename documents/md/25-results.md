# Measured results

<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (c) 2026 Vatsal Shah -->

`localsutra results` prints the community table in `data/results/published.json`. Every row is labelled user-submitted. A row is accepted only after `packages/trust/results-db.mjs` checks it.

## Acceptance line

The acceptance line "ten seeds from three GPU families" is not met (0 published entries, 0 GPU families).

No local model run was measured for this table, so the published count is zero. The chapter does not add GPU timings, model tokens per second, or device names.

## What a row must contain

| Field | Rule |
| --- | --- |
| gpu | Device string from that machine's operating system or nvidia-smi. |
| model | Model id from the same run. |
| quant | Quantisation label from the same run. |
| context | Integer context length. |
| tokensPerSec | Tokens per second from the same run. Outside 0.01..5000 is rejected. |
| seal | SHA-256 of the row body. |
| shareSafe | `true`. |

`synthetic: true` is rejected. Personal fields are rejected: username, home path, IP address, email, and host-like names. `tests/fixtures/results/synthetic-rejected.json` is a fixture the validator rejects. It is not a measurement.

## Command output

This is the output of `localsutra results` with the published file in this tree:

```
label: user-submitted

| label | gpu | model | quant | context | tokensPerSec | seal |
| --- | --- | --- | --- | --- | --- | --- |

published entries: 0
gpu families: 0
acceptance: "ten seeds from three GPU families" is not met (0 published entries, 0 GPU families)
note: No community measurement has been accepted. Synthetic fixtures are rejected.
```
