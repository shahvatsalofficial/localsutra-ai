# Intel bundle sources and licences

LocalSutra Intel reads a **signed offline bundle** (see B1). This document lists upstream feeds, licences, attribution, maturity labels, and wording rules. It does not claim live coverage.

## Upstream feeds (offline bundle contents)

| Feed | Use in bundle | Licence | Attribution required |
| --- | --- | --- | --- |
| [OSV](https://osv.dev/) | Vulnerability records (PyPI, npm, Go, crates, GitHub Actions, containers) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Yes — retain licence notice and source URL per record |
| [GitHub Security Advisories](https://github.com/advisories) | GHSA aliases, ecosystem advisories | [CC-BY 4.0](https://github.com/github/advisory-database/blob/main/LICENSE.md) | Yes — same as OSV export terms |
| [NVD](https://nvd.nist.gov/) | CVE metadata cross-check | US government work (see NVD terms) | Cite NVD detail URL + retrieval date |
| [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) | Known exploited flag | US government work | Cite catalog URL + retrieval date |
| [EPSS](https://www.first.org/epss/) | Exploit prediction scores | FIRST EPSS terms | Cite EPSS data URL + retrieval date |
| Vendor bulletins | Ollama, llama.cpp, GPU vendors, etc. | Per vendor | Cite vendor URL + retrieval date |

### CC-BY 4.0 (OSV / GHSA)

OSV and GitHub Advisory Database data are licensed under **Creative Commons Attribution 4.0 International**. When we ship or display derived records we:

1. Keep the `sources[]` URL(s) on every advisory row in the bundle.
2. State the bundle `generatedAt` date (freshness), not “current as of now”.
3. Do not strip copyright or licence notices from bundled JSON we redistribute in documentation examples.

Suggested attribution line in reports:

> Advisory data includes OSV and GitHub Security Advisory records © their respective owners, licensed under CC-BY 4.0. See `sources[]` on each finding and the bundle date.

## Wording rules (mandatory)

| Do | Do not |
| --- | --- |
| `no known issue in bundle dated <ISO date>` | `safe`, `secure`, `security guarantee` |
| `affected` / `not_affected` / `cannot tell` with evidence | Imply zero risk |
| Show `sources[]` + bundle date on every finding | Hand-type CVE scores or EPSS without a source row |

Maturity labels on rules and corpus cases:

- `experimental` — new matcher or thin fixtures; expect churn.
- `tested` — labelled corpus case exists; precision/recall tracked in `docs/intel-corpus.md`.
- `trusted` — corpus + runtime fixtures; used for release gates when B3 matcher agrees.

## CVE verification in CI

`node scripts/intel-cve-verify.mjs` scans `fixtures/intel/**` and `packages/**` for `CVE-YYYY-NNNN` identifiers. Any **advisory record** (JSON object carrying the id) must include `sources[]` with at least one `https://` URL. Bare `CVE-2026-*` placeholders without a source fail the check unless explicitly marked **unverified** in documentation.

## Gaps (honest)

- Full bundle reconciliation (NVD vs OSV vs vendor) is owned by the bundle build pipeline (B1); this task documents policy and CI guards only.
- Review-era `CVE-2026-*` incidents from public write-ups stay **out** of the signed sample bundle until sourced on NVD/OSV/GHSA/vendor pages.
- Precision/recall on the full production matcher ships when `packages/core/advisories.mjs` (B3) lands; until then the corpus uses a **reference matcher** in `scripts/intel-corpus-eval.mjs` (see `docs/intel-corpus.md`).