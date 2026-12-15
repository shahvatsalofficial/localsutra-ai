# Access

Offline help, plain text, and how reports stay readable when colour is not the only signal.

## Offline docs

`localsutra docs --search TEXT` reads `README.md` and `documents/md/*.md` on disk. It does not open a socket. `packages/cli/help-topics.mjs` exports `helpTopic(topic, root, options)` and `searchDocs(q, root)` for that. The `help` command stays special-cased in `packages/cli/index.mjs`. This chapter does not change that file. The lead calls these functions from there.

A slug is the chapter file name without `.md`, for example `01-executive-summary`. An unknown slug returns a short list of chapters and starts with `404`. The trust chapter slug is `19-trust`.

## Plain text

`helpTopic(slug, root, {plain: true})` turns headings, emphasis, links, and fenced code marks into text. If the source file has none of those marks, the same string is returned, newlines included.

`NO_COLOR` and `--plain` are lead wiring on the CLI entry point. When `NO_COLOR` is set, or the user passes `--plain` to `help`, the lead should call `helpTopic` with `{plain: true}`. This package does not read `NO_COLOR` itself. The `docs` command has its own `--plain` flag, which passes that same option for `docs --topic` and for the topic list.

## Status words, not colour alone

HTML reports tint some pills and verdict borders. The word is still in the cell or the verdict. `packages/reporting/index.mjs` wraps labels such as `pass`, `fail`, `unknown`, `not_run`, `measured`, and `estimated`; it does not replace the word with a colour. That is the report rule already in reporting. Colour is an extra. This chapter does not claim a WCAG conformance audit of the site.

## axe

axe was not run. The repository stays at zero npm dependencies, so this change does not add axe or any other package. No accessibility score is claimed.

## Quick starts

`docs/i18n/hi/quickstart.md`, `docs/i18n/es/quickstart.md`, `docs/i18n/de/quickstart.md`, `docs/i18n/ja/quickstart.md`, and `docs/i18n/pt/quickstart.md` are machine drafts. The first line of each file says native-speaker review has not been done. They are not reviewed translations.

## Manual

`man/localsutra.1` is the roff page. It names `doctor`, `fit`, and `probe`. See also the trust chapter, `documents/md/19-trust.md`.

*Created by Vatsal Shah. Apache-2.0.*
