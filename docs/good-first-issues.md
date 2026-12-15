# Good first issues

These are **proposals** for a new contributor. They are not open GitHub issues. Filing one is optional. None of them has been assigned, and this page does not record a merged pull request.

Maintainer: Vatsal Shah. A proposal is not a promise that a change will be accepted.

Each item is small and should stay a docs-only pull request unless the line says otherwise. Do not add a dependency. Do not paste secrets. Do not mark release 0.6.0 or the EE epic done.

1. In `documents/md/12-glossary.md`, the terms table spells "Quantization" and the plain-words table spells "Quantisation". Propose one spelling and use it in both places.
2. Add glossary rows for "Intel bundle", "Exposure", and "Provenance" if those terms are still missing. Take the meanings from `docs/STATUS.md`. Do not define the product as "safe" or "secure".
3. The repository table in `documents/md/04-technical-reference.md` describes `tests/` as two files. Propose extra rows for test files that are actually in `tests/`, and do not claim the table lists the whole suite.
4. That same layout table omits `documents/build.mjs` and the intel scripts `scripts/intel-cve-verify.mjs` and `scripts/intel-corpus-eval.mjs`. Propose rows for those paths.
5. `documents/md/04-technical-reference.md` lists probe failure codes and stops before diagnose codes that are already in `docs/error-catalogue.json` (`cuda-oom`, `cuda-malloc`, `system-memory`, `addr-in-use`, `runner-terminated`, `no-cuda-device`, `conn-refused`, `load-failed`). Propose a row or a link to `documents/md/18-error-codes.md` for each code that is still missing. Do not invent a code.
6. If `documents/md/11-roadmap-and-faq.md` still marks 0.4.0 as "shipping" and 0.5 as "research", propose a table that matches `docs/roadmap.md`: 0.4.0 intel shipped, 0.5.0 look shipped, 0.6.0 trust in progress. Do not mark 0.6.0 or EE done.
7. The Docs list in `llms.txt` does not link `docs/roadmap.md`, `CONTRIBUTING.md`, or `CODE_OF_CONDUCT.md`. Propose adding those three links.
8. `documents/md/09-operations-and-release.md` already says one ClickUp epic ships in one version. Propose a link to `docs/adr/0001-one-epic-one-release.md`.
9. Proofread `documents/md/17-troubleshooting.md`. If you find a typo, propose a one-line fix. If you find none, say so in the pull request. Do not invent a typo to have something to change.
10. Proofread `documents/md/01-executive-summary.md` the same way: one real typo, or an explicit note that you found none.
11. Proofread `documents/md/05-user-guide.md` the same way.
12. Read `docs/faq-source.md` and propose one shorter sentence aimed at about a grade 8 reading level. Label it as your draft. Do not claim a native-speaker review.
13. If you read a language other than English, draft a translation of only this README promise: "Can your computer run local AI? Check fit, speed and exposure. Offline." Mark the draft unreviewed. Do not add a translations directory until the maintainer agrees.
14. Compare the colour names and hex values in `docs/brand.md` with `brand/brand-tokens.json`. Propose a correction only where a value disagrees. Do not redraw the logo.
15. `documents/md/06-security-and-privacy.md` points at `SECURITY.md` and does not include the advisory URL. Propose adding `https://github.com/shahvatsalofficial/localsutra-ai/security/advisories/new` and a reminder that public issues must not contain secrets.
16. Read `docs/security.txt` and propose a reminder when `Expires` is within 30 days of `2027-12-15`. Do not invent a PGP key.
17. Read `advisories/localsutra.vex.json`. Confirm `statements` is empty until a real advisory exists. Do not invent a CVE id.
18. `documents/build.mjs` rejects a `documents/md/*.md` file that is not in its navigation list. Propose adding `33-project` to the Project group so `npm run docs` can build `documents/md/33-project.md`. Do not rewrite the builder.
19. Add a short sample bug report to `CONTRIBUTING.md`: fake commands, no tokens, no real hostnames, and no hardware inventory.
20. `documents/md/10-legal-and-governance.md` names the maintainer and does not link `CODE_OF_CONDUCT.md`. Propose that link, plus a link to `docs/roadmap.md` for the one-minor deprecation rule.
