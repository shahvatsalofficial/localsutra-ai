# LocalSutra AI — FAQ source

Canonical FAQ text for README, GitHub Pages, `localsutra help`, and `llms.txt`. Each item has a **Short** answer (one sentence, grade-8 reading level) and a **Long** answer (three to five sentences).

## What is LocalSutra AI, in one sentence?

**Short:** LocalSutra AI is a command-line tool on your computer that checks your hardware and estimates whether local AI models might fit in memory, without calling a model or uploading your files.

**Long:** It profiles this machine (CPU, RAM, disk, and GPUs when the OS reports them) and runs read-only checks against catalogs or model files you point at. It writes labeled reports so you can see what was measured, estimated, or left unknown. It does not download models, run chat inference by default, or send your data to a cloud service. Optional commands can time a model you already installed on loopback only when you turn them on.

## Is it safe to run? What does it read and what does it never do?

**Short:** There is no yes-or-no safety verdict here; it reads local system facts and files you choose, never uploads them, and never runs a model unless you opt into specific timing commands.

**Long:** It reads OS-reported hardware, free memory and disk, optional GPU fields from tools like `nvidia-smi`, and paths you pass (catalogs, GGUF headers, config files for scans). It does not upload those readings, store your chat text in reports (hashes only on opt-in timing), install drivers, open listen ports by default, or pull models from the internet. Default use stays on your machine; only `intel --sync` uses the network when you enable it. Treat output as guidance with stated limits, not a guarantee about your whole stack.

## Does it send my data anywhere? Do I need internet?

**Short:** By default it does not send your data anywhere, and you do not need the internet to run doctor, fit, audit, or most intel commands.

**Long:** Reports and profiles stay on disk where you write them unless you copy them yourself. Loopback probes talk only to `127.0.0.1` or `[::1]` on ports you allow. The one built-in outbound path is optional `intel --sync`, which fetches from allow-listed hosts when you run it. Installing the npm package the first time needs a network; day-to-day checks can run fully offline with a sealed intel bundle you import from USB.

## Does the docs site count visits?

**Short:** Only if you Accept on the Pages site. Decline keeps Google Tag Manager and Analytics off. The CLI still sends nothing.

**Long:** The GitHub Pages docs can load Google Tag Manager (`GTM-KRFCN2HG`) and Google Analytics 4 (`G-Y4PL5XP428`) after Accept. Consent Mode starts with analytics storage denied. Decline never loads those scripts. Ads storage stays denied. Change the choice later from Visit-count settings in the footer. More: security and privacy.

## What is a 'local AI model'? (picture and plain words)

**Short:** A local AI model is the weight file and runtime on your own computer that turns your text into answers without using a paid cloud API for every request.

**Long:** Think of it as a large pattern stored on disk (often many gigabytes) plus a program such as Ollama or llama.cpp that loads those weights into RAM or VRAM. Your prompts stay on the machine you control; speed depends on your chip, memory, and whether the GPU is used. LocalSutra does not host or train models—it only helps you see if a described model might fit this hardware. See the site figure `local-model-plain` when docs embed a diagram.

## Can my computer run a model? How do I find out in 1 minute?

**Short:** Run `npx localsutra-ai doctor` then `npx localsutra-ai fit --catalog YOUR-CATALOG.json` to get a labeled memory estimate for each catalog row.

**Long:** `doctor` records what this machine reports right now (RAM free, GPU status, OS). `fit` compares catalog entries against that profile using stated formulas; it does not load weights or run inference. Add `--model PATH` to read an exact GGUF or safetensors header from a file you already have. Read the `fitCategory` field and the assumptions block—`unknown` means key inputs such as KV bytes per token were missing. Loading the model in your runtime is still the real proof.

## What does 'fits comfortably', 'tight' and 'does not fit' mean?

**Short:** Those labels are memory guesses: `fits_comfortably`, `tight`, `does_not_fit`, or `unknown` when KV data is missing—they are not promises the model will run.

**Long:** With `kvBytesPerToken` supplied, usable RAM (free RAM minus a 0.5 GB reserve, swap not counted) is compared to best, likely, and worst case byte estimates including weights and KV at your context length. `fits_comfortably` means usable RAM reaches the worst-case estimate; `tight` means it reaches the likely estimate but not the worst; `does_not_fit` means it falls below the likely estimate. Without KV data the category stays `unknown`, never a positive fit. Speed and quality stay `unknown` until you measure separately.

## What is the KV cache, memory bandwidth and quantisation? (3-line answers with a picture)

**Short:** KV cache is extra memory that grows with longer chats; bandwidth is how fast RAM or VRAM can feed the chip; quantisation stores weights in fewer bits to use less space.

**Long:** **KV cache:** As context grows, the runtime keeps key/value tensors per token, so memory rises with chat length—not just model size. **Memory bandwidth:** Tokens per second often track how fast data moves from RAM or VRAM to the GPU or CPU, which is why a small fast GPU can beat a large slow one. **Quantisation:** Formats like Q4 or Q8 pack weights more tightly, trading some precision for fewer gigabytes. LocalSutra uses catalog `kvBytesPerToken` and `bitsPerWeight` when you supply them; it does not measure bandwidth unless you run separate speed or measure commands. See site figure `kv-bandwidth-quant` for a plain diagram.

## Why is my local AI slow, or running on the CPU?

**Short:** Slow usually means the model is too big for VRAM, the GPU driver is missing, or the runtime fell back to CPU math.

**Long:** Check `doctor` for GPU detection and free VRAM, then `fit` or `measure` labels for whether memory looked tight. Quantised smaller weights, shorter context, or a GPU-backed runtime often help, but LocalSutra does not change settings—it only reports what it sees. `diagnose` applies rule-based hints for common failures (OOM, wrong port, context limits). A `benchmark` run is synthetic CPU work, not AI inference, so do not confuse it with tokens per second from a model.

## Is my Ollama or AI server open to other people?

**Short:** Run `localsutra exposure` to list bind-address and LAN exposure indicators on common AI ports—it is a checklist, not proof nobody can reach you.

**Long:** The command inspects listeners and config patterns (compose, Kubernetes snippets, proxies) read-only on this host. Loopback binds on `127.0.0.1` are treated differently from `0.0.0.0` or LAN interfaces. Optional `--probe-address` can test a specific interface you name. A clean report means no indicator matched the rules bundled here, not a certificate that your network or firewall is correct. Combine it with your own firewall review and runtime documentation.

## How do I get new security news with no internet (Intel bundle, USB import)?

**Short:** Copy a signed intel bundle onto USB, then run `localsutra intel --import PATH` and `localsutra intel --verify` before `advisories` or `brief`.

**Long:** The bundle holds sourced advisory rows and metadata dated in the file; advisories answers say “no known issue in bundle dated X,” not that software is risk-free. `--import` loads the bundle for offline use; `--status` shows what is loaded. `--sync` is the only routine command that fetches updates, and only when you run it on a connected machine. Refresh bundles on a schedule you trust, the same way you would update offline virus definitions.

## What is a sealed or signed report, and can I share it safely?

**Short:** A sealed report has a SHA-256 digest recorded in the file so you can detect edits; you may share redacted copies, but the seal shows integrity, not who wrote it.

**Long:** `localsutra verify --report FILE` recomputes the hash and tells you if bytes changed since sealing. That helps spot tampering after export; it is not a digital signature from a third party. Intel bundles use their own seal rules—tampered inputs are refused unless you explicitly pass a trust-unsealed flag. Before sharing, remove hostnames, serial numbers, secret paths, and chat text; use GitHub private security reporting for vulnerabilities without attaching full inventories.

## Does it work on Windows, macOS, Linux and WSL? Which Node version?

**Short:** Yes on Windows, macOS, Linux, and WSL when you use Node.js 22 or newer.

**Long:** CI exercises these platforms on Node 22 and 24; Node 20 is not supported. WSL is flagged in the hardware profile when detected. GPU parsers vary by vendor—NVIDIA via `nvidia-smi` when present, other vendors use format fixtures until live hardware checks land. Install with `npx localsutra-ai` or `npm install -g localsutra-ai` after Node is in place.

## Is it free? What licence? Who makes it?

**Short:** It is free open-source software under the Apache License 2.0, created by Vatsal Shah.

**Long:** You may use, modify, and distribute under the Apache-2.0 terms in the `LICENSE` file. The npm package name is `localsutra-ai`. There is no paid tier or account required for the CLI. Commercial support, warranties, and liability limits follow the license text—read it before baking the tool into a product workflow.

## How do I report a bug or a security problem without leaking data?

**Short:** Use GitHub Issues for bugs with minimal repro steps, and GitHub private security advisories for vulnerabilities—never attach models, keys, or full hardware dumps.

**Long:** Strip prompts, API tokens, `.env` lines, and internal hostnames from logs and JSON reports. For security, follow `SECURITY.md`: private advisory form, small proof of concept, expect acknowledgement within about seven days with no SLA. Say which command and version you ran (`localsutra --version`). If you must share a report, run `verify` first and note whether the seal still matches.

## Can a pull request show one scan comment that updates in place?

**Short:** Yes, if you turn the comment input on: one comment is edited on the next push, and a fork pull request keeps the job summary instead of calling GitHub.

**Long:** Copy `examples/ci/github-pr.yml`. The scan stays on the runner and writes a short table. Set `comment` to true only for a pull request from the same repository, and pass the job token. The hidden marker `<!-- localsutra-pr-comment -->` finds the old comment so a new one is not added. A fork token cannot write comments, so the same text stays in the job summary. The comment is size-capped and secret text is replaced before anything is sent. Leave `comment` false and no network call is made.

## Can one workflow line run the scan each week?

**Short:** Yes. Call the reusable workflow, and turn on the weekly example only when you want one tracking issue.

**Long:** Copy the five-line example in the README. The reusable workflow takes a path and a fail level, and it returns the finding count. It reads the repository and does not call the network by itself. The weekly file in `examples/ci/weekly.yml` stays idle until you set the repository variable `LOCALSUTRA_WEEKLY` to true or start it by hand. It then keeps a single issue and edits that issue on the next run.

## Can CI fail only when a scan finds something new?

**Short:** Yes. `baseline create` saves fingerprints, and `baseline compare` fails only when a new one appears.

**Long:** Run `localsutra baseline create --path . --out scan-baseline`. Commit that file when you mean to accept the current findings. Later, `localsutra baseline compare --baseline scan-baseline.json` exits 0 while those fingerprints stay the same, and exits 1 when a new finding is at or above the fail level. The same tree produces the same fingerprints. Nothing is uploaded.

## Can I measure tokens per second on this computer?

**Short:** Yes, if you opt in. `bench` times a loopback runtime and leaves the number unknown when the runtime does not report one.

**Long:** `localsutra bench --runtime ollama --model NAME` talks only to `127.0.0.1`. It records tokens per second when the runtime reports a count and a duration, and it records time-to-first-token from the first response chunk. `localsutra bench --simulate ram=32GB,vram=16GB` changes the memory estimate only. That simulation does not invent a speed. Prompt text is not stored. A measured tokens-per-second value is the one to quote for that model on that machine.

## How is it different from other 'can I run this model' tools?

**Short:** It stays offline by default, labels every number as measured or estimated, bundles intel and exposure checks, and refuses to pretend a fit label means the model will load.

**Long:** Many web calculators guess from a GPU name alone; LocalSutra reads this host, supports exact file headers, and spells out reserve RAM, KV unknowns, and VRAM limits. It adds loopback server probes, sealed reports, supply-chain and secrets scans, and twenty optional agent skills—but it still does not run cloud inference or auto-download weights. Compare tools by whether they store your prompts, need sign-in, or certify outcomes; LocalSutra documents what it did not test in each audit.