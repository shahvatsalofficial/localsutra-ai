# Role guides

These guides say which **localsutra** commands each person usually runs first. They are starting points, not job descriptions. Every report states whether a number was measured, estimated, or not run.

## Developer

You wire LocalSutra into your machine and CI.

1. `npx localsutra-ai doctor` — see RAM, disk, and GPU status (GPU is `unknown` until the OS reports it).
2. `npx localsutra-ai fit --catalog fixtures/model-catalog.json` — memory estimates for catalog rows you maintain.
3. `npx localsutra-ai probe --runtime ollama` — check that loopback Ollama answers (inference is still not tested).
4. `npx localsutra-ai measure --runtime ollama --model YOUR-MODEL` — opt-in timing when you want cold/warm numbers (prompt text is hashed only).
5. `npx localsutra-ai scan` — static checks on your repo configs before you merge.
6. `npx localsutra-ai install-skills --project . --ide cursor --dry-run` — preview skill files before copying.

When something fails, run `localsutra diagnose` with your last error text and read [Troubleshooting](17-troubleshooting.html).

## Team lead

You compare machines and policy without running models for everyone.

1. `localsutra doctor --out team-pc` — sealed hardware profile per machine.
2. `localsutra fleet` — offline fit against a catalog across saved profiles.
3. `localsutra scan --format md` — exposure patterns (bind addresses, compose snippets) in shared configs.
4. `localsutra exposure` — listeners on common AI ports on each host you care about.
5. `localsutra audit --out team-audit` — reproducible safety self-check; share the HTML, not raw profiles in public tickets.
6. `localsutra history diff` — compare two sealed reports after an upgrade.

Verdicts like `APPROVED_WITH_EVIDENCE` or `REVIEW_REQUIRED` are for humans. They are not certificates.

## Security reviewer

You look for known issues in dated bundles and obvious misconfigurations. LocalSutra does **not** give a yes-or-no “all clear” for your whole stack.

1. `localsutra intel --status` — which offline intel bundle is loaded and how old it is.
2. `localsutra intel --verify` — seal and sums on that bundle before you trust it.
3. `localsutra advisories` — match installed versions to rows in the bundle (wording: “no known issue in bundle dated …”).
4. `localsutra secrets` / `localsutra publish-check` — pattern scan before release (values are never printed).
5. `localsutra scan-model --path PATH` — structural checks on a model file you were asked to review.
6. `localsutra supplychain` — skills, MCP, and rule patterns in the project tree.
7. `localsutra privacy` — what the CLI would send to a loopback endpoint you name.
8. `localsutra verify --report FILE` — detect edits after sealing (integrity, not who wrote the file).

Use `intel --import FILE` on air-gapped hosts. Only `intel --sync` uses the network, and only when someone runs it on purpose.

## Founder or executive sponsor

You need a short, honest picture for prioritisation and risk conversations.

1. `npx localsutra-ai doctor --format md` — one-page hardware snapshot for the laptop you are on.
2. `npx localsutra-ai fit --catalog catalog.json --format md` — which catalog sizes look plausible on that snapshot.
3. `npx localsutra-ai audit --out exec-audit` — open `exec-audit/audit-report.html`; read verdict, passed checks, and **Not tested**.
4. Sample evidence: [`docs/proof/audit-sample/`](https://github.com/shahvatsalofficial/localsutra-ai/tree/main/docs/proof/audit-sample) on GitHub.

Share redacted reports only. The seal proves the file was not changed since export; it does not prove identity.

## What nobody should expect

- LocalSutra does not download models, install Ollama, or open ports on the internet by default.
- Numbers in a fit report are estimates unless the label says measured.
- Agent Skills are instructions for your coding agent; they are not background services.