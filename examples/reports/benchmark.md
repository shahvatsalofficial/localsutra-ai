# LocalSutra AI — Synthetic CPU Benchmark (not AI)

**Schema:** localsutra.benchmark.v1  
**Integrity:** SHA-256 seal verified (39e67baa6f6f8b23…)  
**Trust boundary:** Loopback only. No cloud calls, no telemetry. Unknown and not-run values are not successes.  

> **Verdict: NOT_AI_INFERENCE** — A synthetic CPU loop. It says nothing about model speed, tokens per second, GPU, power or quality.

**Runs / iterations:** 5 / 50000  
**Warm-up:** discarded  
**Environment:** Node v24.15.0 win32/x64  

## Statistics

| Metric | N | Median | p95 | Min | Max | Stdev |
|---|---|---|---|---|---|---|
| Wall time | 5 | 0.400 ms | 24.369 ms | 0.370 ms | 24.369 ms | 10.718 ms |
| CPU user | 5 | 0.000 ms | 15.000 ms | 0.000 ms | 15.000 ms | 6.708 ms |

## Limits

- Not an LLM or runtime benchmark
- Process RSS is not GPU VRAM
- Host load and thermal state affect results
- No power, energy or model quality measured
- Small sample counts give wide uncertainty; see stdev

## Where the numbers come from

| Field | Source | Method | Meaning |
|---|---|---|---|
| runs | structural | structural.bookkeeping.v1 | number of timed runs |
| iterations | user-supplied | benchmark.options.v1 | --iterations (default 100000) |
| samples.*.checksum | structural | structural.bookkeeping.v1 | result of the deterministic integer loop, used to check every run did the same work |
| samples.*.wallMs | measured | benchmark.wall.v1 | process.hrtime around the synthetic CPU loop (not AI inference) |
| samples.*.cpuUserMs | measured | benchmark.cpu.v1 | process.cpuUsage().user / 1000 |
| samples.*.cpuSystemMs | measured | benchmark.cpu.v1 | process.cpuUsage().system / 1000 |
| samples.*.processRssBytes | measured | benchmark.rss.v1 | process.memoryUsage().rss of this CLI |
| statistics.*.samples | structural | structural.bookkeeping.v1 | number of samples in the statistic |
| statistics.*.* | measured | benchmark.stats.v1 | summary statistic (mean, median, p95, min, max, stdev) of the measured samples |
| **.canonicalVersion | structural | structural.bookkeeping.v1 | version number of the canonical JSON form used for the SHA-256 seal |

_measured = read on this machine; runtime-reported = given by the runtime; estimated = computed with a stated formula and assumptions; user-supplied = you or the catalog gave it; structural = bookkeeping, not a measurement. Run localsutra why for any field._

---
LocalSutra AI 0.6.1 · created by Vatsal Shah · Apache-2.0
