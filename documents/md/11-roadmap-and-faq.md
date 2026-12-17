# Roadmap and FAQ

## Roadmap
| Version | Status | Scope |
|---|---|---|
| 0.2.x | done | audit HTML/MD/JSON, NVIDIA GPU/VRAM, disk, WSL, failure codes, hardened installer, proof pipeline, docs, trust fixes |
| 0.3.0 | done | speed, exact fit, multi-vendor doctor parsers, measure, diagnose, recommend, cost, fleet, scan, skills trim+routing eval, history, evidence labels/`why`, sanity, what-if calculator |
| 0.4.0 | shipping | LocalSutra Intel (B1–B11): sealed offline intel bundle, inventory/SBOM, advisories, exposure, scan-model, secrets, cloud, datalayer, supplychain, brief/watch/ask/MCP, trust pack |
| 0.5 | research | live-runtime integration suite, egress-test harness, production Sigstore intel signing, local dashboard |
| 1.0 | planned | independent security review, per-IDE native activation matrix, externally reproduced demo, OpenSSF Gold only if earned |

## FAQ
**Can my computer run a 7B model?** Run `localsutra fit`. `fits_comfortably` and `tight` mean memory looks plausible. Without `kvBytesPerToken` the result is `unknown`. Load it in Ollama to find out for real. Use `fit --model FILE` for exact GGUF/safetensors header bytes.

**Why does GPU say unknown?** Multi-vendor parsers exist (NVIDIA, AMD, Intel, Apple, Vulkan, Windows). Unknown means not determined on this host, not “absent”. Non-NVIDIA paths are fixture-verified; real-hardware proof for every vendor is not claimed.

**Is my local AI private if the URL is 127.0.0.1?** Not necessarily. The runtime may still use the internet. Test with a firewall or network monitor. Use `exposure` and `privacy` for LocalSutra’s read-only view.

**Is my Ollama / model / key “safe”?** LocalSutra never says “safe”. Run `advisories`, `scan-model`, `secrets`, or `ask` against the sealed intel bundle and expect wording like “no known issue in bundle dated X”.

**Does `infer` send my prompt anywhere?** Only to your loopback Ollama. The report stores a SHA-256 of the prompt, not the text, and discards the output.

**Why will `compare` not compare my two models?** Different workloads or hardware are not comparable. The tool refuses instead of inventing a ranking.

**Do skills run by themselves?** No. They are instructions your coding agent may follow. The CLI works alone. Twenty skills ship; native IDE activation is not verified.

**Is the audit a certification?** No. It is a reproducible self-assessment with a not-tested list.

**Can I trust a report I received?** Run `localsutra verify`. A match proves the file is unchanged since sealing, not who made it.

**Does it work offline?** Yes by default. Loopback commands stay on `127.0.0.1`. The only intentional outbound path is opt-in `intel --sync` to allow-listed hosts. Use `intel --import FILE` for air-gapped machines. A pull request comment is also opt-in: leave `comment` false and the scan does not call GitHub. A fork pull request keeps the job summary.

**Can CI show one scan comment?** Copy `examples/ci/github-pr.yml`. One comment is edited in place. The text is plain, size-capped, and links to the Actions run. Secrets are not printed.

**Can one workflow line run the scan each week?** Use the reusable workflow in the README. The weekly example stays idle until `LOCALSUTRA_WEEKLY` is true.

**Can CI fail only on new findings?** `baseline create` stores fingerprints. `baseline compare` exits 1 only for a new fingerprint.

**Can I measure tokens per second here?** `bench --runtime ollama --model NAME` is opt-in and loopback only. `--simulate ram=32GB,vram=16GB` changes memory and does not invent a speed.

**How do I report a bug or vulnerability?** Bugs: GitHub issues. Vulnerabilities: private advisory (see `SECURITY.md`).
