# Report signatures

An Ed25519 signature can sit beside the SHA-256 seal on a report. The seal still answers "did this content change?". The signature records which local key produced that sealed report. `localsutra verify` still checks only the seal. The signature check is `verifySigned` in `packages/trust/sign.mjs`, and the `keys` command can call it today.

This page describes the behaviour in that file set. It is a description of the mechanism, with one captured command result below. It is not a certification.

## What gets written

`keys --action init --file PATH` generates an Ed25519 key with Node's `generateKeyPairSync` and writes a PKCS8 PEM. The command requests mode `0600` and calls `chmod` with the same mode. On POSIX that is the intended file mode. On the Windows host used while writing this page, a new key file was observed as mode `666`. The first line of that PEM is five dashes, the words BEGIN PRIVATE KEY, and five dashes. That line is not copied here.

`--pass PASSPHRASE` encrypts that PKCS8 PEM with AES-256-CBC. There is no interactive prompt. The passphrase is a command-line option, so a local process listing can show it. The key receipt does not include the passphrase or the private PEM. It does include the public key and the key id.

The key id is the first 16 hex characters of SHA-256 over the 32-byte raw Ed25519 public key (the key inside the SPKI encoding). It is not a hash of the PEM text.

`keys --action sign --report FILE --key PEM` adds these fields on `evidence` and leaves `algorithm`, `canonicalVersion`, and `sha256` in place:

| Field | Role |
|---|---|
| `signature` | Base64 Ed25519 signature |
| `keyId` | 16 hex characters, as above |
| `signedAt` | ISO-8601 UTC time from the signer clock |
| `nonce` | 16 random bytes, written as 32 hex characters |

Those fields live on `evidence` because the seal hash covers every field outside `evidence`. The signature bytes cover the canonical report with `evidence.signature` removed, so the seal, the key id, `signedAt`, and the nonce are inside the signed bytes. `verifySeal` still succeeds on a report that was only signed, and fails if the sealed body changes.

## Trust list

`keys --action trust --trust FILE --id HEX16 [--label TEXT] [--pub PEM]` adds that key id to a local trust-on-first-use list (`localsutra.key-trust.v1`). Seeing an unknown key during verify does not add it.

`keys --action revoke --trust FILE --id HEX16` adds that id to the revoked list. A later trust of a revoked id is refused. Revocation is this file on the verifier. It is not a network feed, and it has no expiry.

`verifySigned` returns `signer` (the label, or `unknown`), `keyId`, and `trust` as `known`, `unknown`, or `revoked`. `ok` is true only when the signature matches and the key id is known and not revoked. An unknown key is that result with `ok` false. It is not thrown. A revoked key returns `ok` false even when the signature bytes match. A body edited after signing returns `ok` false and a message that contains "signature".

## Captured verify

This result is stdout from `node packages/cli/index.mjs keys --action verify --report <signed.json> --trust <trust.json>` on 15 December 2026, after `keys --action init`, `keys --action trust --label desk`, and `keys --action sign` against a temporary key. Exit code was 0. The private key is not a project release key and is not reproduced here.

```json
{
  "schema": "localsutra.key-verify.v1",
  "ok": true,
  "signatureOk": true,
  "keyId": "5170e35dd1b7d080",
  "signer": "desk",
  "trust": "known",
  "signedAt": "2026-12-15T04:58:48.551Z",
  "nonce": "c12b524c2a0f2acd1dd73038ce19494b",
  "message": "Signature matches. Signer desk, key 5170e35dd1b7d080, trust known. signedAt is informational."
}
```

When `keys --action verify` returns `ok` false, it sets process exit code 4. The unit test observed that for a revoked key.

## Stolen key

A copy of the private PEM can produce new signatures that still match the public key. Those signatures stay acceptable until the verifier's trust file lists that key id under `revoked`. After `keys --action revoke`, `verifySigned` reports the signer label, the key id, and `revoked`, and `ok` is false for a matching signature as well as a bad one. Each verifier needs its own updated list. Nothing in this file set pushes that list to another machine.

## Replay

The nonce and `signedAt` are inside the signed bytes. Changing either value makes the signature check fail. A second presentation of the entire signed report still verifies, because these files do not store nonces they have already accepted. Replay detection needs a store kept by the consumer.

## Clock skew

`signedAt` is informational. `verifySigned` copies it into the result and does not compare it with the verifier's clock. A signer clock that is ahead or behind, and a verifier clock that is ahead or behind, neither accept nor reject the signature. The value is useful as a label of what the signer wrote. It is not a trusted time source.

## What this file set does not wire

npm releases already request Sigstore provenance. `.github/workflows/release.yml` runs `actions/attest-build-provenance` on the packed tarball and publishes with `npm publish --provenance`. This chapter does not add a Sigstore signer, a cosign key, or a new release-workflow step.

Intel bundles still verify with the fixture key `fixture-ed25519-1` in `packages/core/intel-bundle.mjs`. A project release key for those bundles is not connected in `packages/trust/sign.mjs`, `packages/cli/commands/keys.mjs`, or this chapter.

`verifySigned` is exported so the existing `verify` command can call it later. That command's seal check is unchanged.

## Commands

```text
localsutra keys --action init --file signing-key.pem [--pass PASSPHRASE]
localsutra keys --action trust --trust trust.json --id HEX16 [--label TEXT] [--pub public.pem]
localsutra keys --action revoke --trust trust.json --id HEX16
localsutra keys --action sign --report report.json --key signing-key.pem [--pass PASSPHRASE]
localsutra keys --action verify --report signed.json [--trust trust.json] [--pub public.pem]
localsutra verify --report report.json
```

The last command still checks the SHA-256 seal only.
