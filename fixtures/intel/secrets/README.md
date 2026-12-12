# Intel secrets fixtures (B6)

**notice:** format sample / labelled corpus fixture — planted fake credentials for offline scanner tests only.

Lead: add `(^|/)fixtures/intel/secrets/` to `.gitleaks.toml` `allowlist.paths` (same pattern as `tests/`).

Every value uses a `localsutra_fake` or `localsutra-fake` marker. They are not real credentials.