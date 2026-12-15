# Library API

Programmatic entry for hardware, fit and privacy reports, plus the process exit codes scripts can rely on.

The module is `packages/api/index.mjs`. It re-exports `profileHost` and `fitCatalog` from `packages/core/hardware.mjs`, `privacyAudit` from `packages/core/privacy.mjs`, and `verifySeal` from `packages/core/util.mjs`. The re-exports are the same functions. `package.json` `exports` is updated separately; this chapter does not claim `import 'localsutra-ai'` already resolves to `packages/api/index.mjs`.

Hand-written TypeScript declarations live in `types/localsutra.d.ts`. They are not generated from the JSON Schemas or from the JavaScript sources.

## Report schemas

Draft 2020-12. Each document has a `schemaVersion` const. Sealed reports store that string in `schema`. They do not add a second property named `schemaVersion`.

| Report | Function | schemaVersion const | Schema |
|---|---|---|---|
| Hardware profile | `profileHost` | `localsutra.hardware.v1` | `schemas/v1/hardware.schema.json` |
| Fit catalog | `fitCatalog` | `localsutra.catalog.v1` | `schemas/v1/fit.schema.json` |
| Fit row inside the catalog | `fitCatalog` results | `localsutra.fit.v1` | same file, `$defs/fitResult` |
| Privacy audit | `privacyAudit` | `localsutra.privacy.v1` | `schemas/v1/privacy.schema.json` |

`tests/api-contract.test.mjs` loads those files and checks real return values. The checker is a subset of draft 2020-12, not a full validator and not an npm dependency:

- It applies `type`, `const`, `enum`, `required`, `properties`, `pattern`, `minimum`, `minItems`, `maxItems`, `items`, and local `$ref` values that start with `#/`.
- `additionalProperties: false` rejects unknown keys on that object. The catalog, the hardware profile, `profile.tools`, fit rows, claims, inventory rows and evidence seals use this.
- `additionalProperties: true` allows unknown keys. GPU, NPU, storage and VRAM objects use this because probe output adds vendor fields.
- Omitting `additionalProperties` also allows unknown keys. The checker does not apply `unevaluatedProperties`.
- A `$ref` object should not carry sibling keywords. The checker follows the reference and does not apply siblings.

Removing a required field, changing `schema` away from the `schemaVersion` const, or adding a key where `additionalProperties` is false fails that test.

## Exit codes

The numbers stay. The support promise and the platform list are in `docs/DEPRECATION.md`. What to do for each code is in [Error codes](18-error-codes.md).

| Exit | Meaning |
|---|---|
| 0 | ok |
| 1 | failed |
| 2 | usage |
| 3 | unsafe |
| 4 | seal mismatch |
