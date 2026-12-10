# LocalSutra AI — Runtime Diagnostics

**Schema:** localsutra.runtime.v1  
**Integrity:** SHA-256 seal verified (9a0e52449943c972…)  
**Trust boundary:** Loopback only. No cloud calls, no telemetry. Unknown and not-run values are not successes.  

> **Verdict: responding** — Ollama list endpoint responded; inference has not been tested

**Runtime:** ollama  
**Endpoint:** http://127.0.0.1:60019/api/tags  
**Scope:** loopback_get_only  
**Failure code:** none  
**HTTP status:** 200  

## Installed models (listing only)

| Name | Size |
|---|---|
| mock-model:3b | 1.90 GB |

## Not tested

- inference speed
- prompt privacy within runtime
- network egress by external runtime

## Where the numbers come from

| Field | Source | Method | Meaning |
|---|---|---|---|
| httpStatus | measured | runtime.probe.http.v1 | HTTP status code of the loopback GET (observed by this tool) |
| models.*.sizeBytes | runtime-reported | runtime.ollama.tags.v1 | size field of Ollama GET /api/tags |
| **.canonicalVersion | structural | structural.bookkeeping.v1 | version number of the canonical JSON form used for the SHA-256 seal |

_measured = read on this machine; runtime-reported = given by the runtime; estimated = computed with a stated formula and assumptions; user-supplied = you or the catalog gave it; structural = bookkeeping, not a measurement. Run localsutra why for any field._

---
LocalSutra AI 0.3.0 · created by Vatsal Shah · Apache-2.0
