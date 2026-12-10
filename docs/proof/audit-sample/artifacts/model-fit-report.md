# LocalSutra AI — Model Fit Catalog

**Schema:** localsutra.catalog.v1  
**Integrity:** SHA-256 seal verified (e4a7fdc6f30ecb1d…)  
**Trust boundary:** Loopback only. No cloud calls, no telemetry. Unknown and not-run values are not successes.  

**Models:** 3  
**Fits comfortably:** 1  
**Tight:** 0  
**Does not fit:** 0  
**Unknown (no KV or missing data):** 2  
**Hardware source:** supplied profile (unspecified)  

## Fit by model (heuristic)

| Model | Params | Bits | Weights GB | Required GB | Free RAM GB | RAM fit | VRAM |
|---|---|---|---|---|---|---|---|
| EXAMPLE-3B-Q4 | 3B | 4 | 1.50 | 3.66 | 8.00 | fits_comfortably | not_evaluated |
| EXAMPLE-7B-Q4 | 7B | 4 | 3.50 | 6.23 | 8.00 | unknown | not_evaluated |
| EXAMPLE-8B-Q8 | 8B | 8 | 8.00 | 12.80 | 8.00 | unknown | not_evaluated |

_fits_comfortably and tight are memory estimates, not a promise the model will run. unknown means the KV cache was not supplied. Speed and quality are unknown._

## Where the numbers come from

| Field | Source | Method | Meaning |
|---|---|---|---|
| summary.total | structural | structural.bookkeeping.v1 | number of models in the catalog |
| summary.* | estimated | fit.catalog.tally.v1 | number of models whose heuristic fit category is this one |
| results.*.model.parametersB | user-supplied | catalog.descriptor.v1 | parametersB in the model descriptor (catalog file) |
| results.*.model.bitsPerWeight | user-supplied | catalog.descriptor.v1 | bitsPerWeight in the model descriptor (catalog file) |
| results.*.model.contextTokens | user-supplied | catalog.descriptor.v1 | contextTokens in the model descriptor, default 4096 |
| results.*.estimate.weightsGB | estimated | fit.weights.v1 | parametersB x bitsPerWeight / 8 |
| results.*.estimate.kvCacheGB | estimated | fit.kv.v1 | kvBytesPerToken (from the descriptor) x contextTokens / 1e9 |
| results.*.estimate.overheadGB | estimated | fit.overhead.v1 | extraOverheadGB from the descriptor, or an assumed 1.0 GB |
| results.*.estimate.multiplier | estimated | fit.headroom.v1 | headroom factor for the likely case, default 1.35 (an assumption) |
| results.*.estimate.reserveGB | estimated | fit.reserve.v1 | 0.5 GB held back for the operating system (an assumption) |
| results.*.estimate.rangeGB.best | estimated | fit.heuristic.v1 | weights x 1.15 + overhead + KV cache |
| results.*.estimate.rangeGB.likely | estimated | fit.heuristic.v1 | weights x headroom (default 1.35) + overhead + KV cache |
| results.*.estimate.rangeGB.worst | estimated | fit.heuristic.v1 | weights x 1.5 + overhead + KV cache |
| results.*.estimate.estimatedRequiredGB | estimated | fit.heuristic.v1 | same as rangeGB.likely: weights x headroom + overhead + KV cache |
| results.*.hardware.freeRamGB | measured | fit.hardware.copy.v1 | freeRamBytes from the hardware profile (operating system) / 1e9 |
| results.*.hardware.usableRamGB | estimated | fit.usable.v1 | max(0, freeRamGB - 0.5 GB reserve) |
| **.canonicalVersion | structural | structural.bookkeeping.v1 | version number of the canonical JSON form used for the SHA-256 seal |

_measured = read on this machine; runtime-reported = given by the runtime; estimated = computed with a stated formula and assumptions; user-supplied = you or the catalog gave it; structural = bookkeeping, not a measurement. Run localsutra why for any field._

---
LocalSutra AI 0.3.0 · created by Vatsal Shah · Apache-2.0
