# Intel labelled corpus

Labelled **installed-stack fixtures** live under `fixtures/intel/corpus/`. Each case includes:

- `case.json` — rule id, **maturity** (`experimental` | `tested` | `trusted`), notice
- `inventory.json` — synthetic inventory snapshot
- `bundle-slice.json` — advisory rows with `sources[]` (OSV/NVD/GHSA/vendor URLs)
- `expected-findings.json` — ground truth finding keys for precision/recall

**Notice:** unless a case says otherwise, files are `format sample / labelled corpus fixture` — not a live machine capture.

## Running evaluation

```bash
node scripts/intel-corpus-eval.mjs --json
node scripts/intel-corpus-eval.mjs --update-doc
node scripts/intel-cve-verify.mjs
```

`--update-doc` refreshes the metrics block below from the corpus (computed values only — never hand-typed).

## Metrics

<!-- INTEL_CORPUS_METRICS:START -->
Generated: 2026-12-17T19:12:10.674Z
Matcher: `reference`

| Rule | TP | FP | FN | Precision | Recall |
| --- | ---: | ---: | ---: | --- | --- |
| advisories.ollama.runtime | 0 | 0 | 0 | unknown | unknown |
| advisories.pypi.langflow | 1 | 0 | 0 | 100.0% | 100.0% |
| advisories.pypi.llama-cpp-python | 1 | 0 | 0 | 100.0% | 100.0% |

### Per case

- **llama-cpp-python-affected** (advisories.pypi.llama-cpp-python, tested): precision 100.0%, recall 100.0%
- **llama-cpp-python-fixed** (advisories.pypi.llama-cpp-python, tested): precision 100.0%, recall 100.0%
- **langflow-kev-affected** (advisories.pypi.langflow, trusted): precision 100.0%, recall 100.0%
- **ollama-current-no-match** (advisories.ollama.runtime, experimental): precision 100.0%, recall 100.0%

- Metrics use the corpus reference matcher (bundle-slice fixtures) in scripts/intel-corpus-eval.mjs. Production matching is packages/core/advisories.mjs against a full intel-advisories bundle.
- Corpus fixtures are labelled samples (notice on each case); they are not live machine captures unless stated.
<!-- INTEL_CORPUS_METRICS:END -->

## Rule maturity map

| Case | Rule | Maturity |
| --- | --- | --- |
| llama-cpp-python-affected | advisories.pypi.llama-cpp-python | tested |
| llama-cpp-python-fixed | advisories.pypi.llama-cpp-python | tested |
| langflow-kev-affected | advisories.pypi.langflow | trusted |
| ollama-current-no-match | advisories.ollama.runtime | experimental |