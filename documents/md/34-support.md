# Support notes

`issue` and `support-bundle` build a support note on this machine. They do not open a browser, do not start `gh`, and do not upload the note.

## What issue prints

`localsutra issue --command NAME --code CODE --error TEXT` prints Markdown. The note includes the LocalSutra version, the operating system platform, the Node.js version, the command name, and the error code.

Text passed with `--error` is redacted locally before it is printed. Redaction removes the current user name, the host name, the home directory, other home-folder paths, IPv4 addresses, IPv6 addresses, and strings that look like keys (`AKIA…`, `sk-…`, `github_pat_…`, a PEM private key block, and a 64-digit hexadecimal private key). The note keeps a count of what was removed only inside a support bundle manifest, not the removed values.

## Filing a GitHub issue yourself

`localsutra issue --github` also prints one URL:

`https://github.com/shahvatsalofficial/localsutra-ai/issues/new`

The query string is a short title only. It does not include the note, a user name, or a filesystem path. Paste the Markdown into the issue body yourself. LocalSutra does not send it.

## Support bundle

`localsutra support-bundle --out FILE.zip` writes a zip file with compression method STORE (method 0, no compression). The archive contains `issue.md` and `manifest.json`. The manifest lists those file names and the fields that were removed. An optional `--include FILE` adds one more text file from the current directory. Names that contain `..`, a drive letter, or a backslash are refused.

The command prints a short confirmation. It does not print the output path, and it does not upload the zip.

## Error codes

When `documents/md/18-error-codes.md` is present, a known code is linked to an anchor in that chapter (for example the code catalogue or the exit-code table). Exit code 2 means usage, exit code 3 means unsafe input, and exit code 4 means a seal mismatch. If that chapter is missing, the note still uses those three meanings and omits the anchor.

## Limits

Read the note before you paste it anywhere. Redaction does not promise that every personal detail is gone. These commands never send the note for you.
