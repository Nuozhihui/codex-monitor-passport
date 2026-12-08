# Handheld compatibility extensions (firmware 1.3.0)

[简体中文](handheld-compatibility.zh_CN.md)

These are implemented optional extensions to `folotoy-codex-lan` wire v1. The
existing PC application continues working unchanged. Only this handheld checkout
and its tests were edited; PC capability-driven projection is a future integration.
The PC `HANDHELD_PROTOCOL.md` remains the base contract. Raw-byte HMAC, exact
request-target signatures, physical approval, nonce consumption and paired NVS
storage stay unchanged. The device does not download executable UI or code.

## Evolution rules

- Keep wire `version:1`. Absent `schema` means `{major:1,minor:0}`. An explicit
  schema requires major 1 and integer minor 0–65535. Higher minor revisions must
  contain only additive optional changes. Unknown fields are ignored within limits.
- A nonempty new task status of at most 64 UTF-8 bytes maps to `UNKNOWN`, preserves
  its value in the raw-status view, and increments ACK `unknownStatuses`. Missing,
  empty or incorrectly typed status remains invalid. No inferred approval or sound.
- Optional missing/null data keeps existing defaults. Identity and required fields
  remain mandatory. Wrong types, duplicate keys, invalid UTF-8 and excessive resource
  use remain errors. Counts/timestamps/TTL use bounded integers; fractional exit codes
  are not displayed as valid integers. `sourceSequence` may decrease after DB rebuild.
- Optional top-level `requiredFeatures` is an array of at most 16 nonempty strings,
  each at most 64 bytes. Unsupported requirements reject the packet. Supported names:
  `snapshot.v1`, `text.utf8`, `privacy.includeText`, `usage.v1`, `tool.v1`,
  `status.unknown`, `capabilities.v1`.
- An unknown wire version or schema major is rejected. A breaking rename, units or
  semantics change, delta mode or new encryption requires its own implemented
  protocol/adapter. The handheld cannot infer arbitrary future protocol semantics.

## Discovery selection

Legacy discovery remains v1. A newer client may send its highest integer wire
version plus `supportedVersions:[2,1]`. When present, the list must have 1–8 positive
integers in 1–65535 and contain 1. The response always selects actual wire version 1
and adds `supportedVersions:[1]`, `schema:{major:1,minor:0}` and
`capabilitiesPath:"/folo/v1/capabilities"`. Without a list only wire v1 is accepted.
Discovery is unauthenticated advice. Do not bypass identity, signed exchanges or
physical approval; do not treat the relative capability path as an arbitrary URL.

## Authenticated description

After pairing:

```text
GET /folo/v1/capabilities?pairingId=<UUID>&pcId=<UUID>&requestNonce=<32 lowercase hex>
```

Sign the exact `GET\n` plus request-target using the paired secret, as for challenge.
The signed JSON response has type `device.capabilities`, base v1 identity,
`pairingId`, echoed `requestNonce`, `firmware`, `supportedVersions`, `schema`,
`features`, `taskFields`, `limits`, `syncMode:"full-snapshot"`,
`unknownFields:"ignore"` and `unknownStatus:"UNKNOWN"`. Verify signature, identity
and this request's random requestNonce before trusting limits. This GET does not
mint, replace or consume sync nonces and does not write NVS.

The existing signed `sync.challenge` also carries the complete description under
`capabilities`. Old clients ignore that optional object; new clients can refresh
their cached projection limits on each authenticated challenge. Existing challenge
identity/requestNonce validation is still mandatory.

Current limits: 16384 body bytes; 8 tasks; JSON depth 12; 2048 reply bytes; copied
title/progress limits 400/2000 UTF-8 bytes; integer TTL 1000–180000 ms.
`maxStructuralTokens:512` bounds parse allocations before cJSON: count occurrences
of `{`, `[`, `:` and `,` outside strings, including ignored fields. Project selected
fields and trim text/tasks before encoding and signing; mark `snapshot.truncated`.

## Errors and recovery

A v1 sync may add `schema:{major:1,minor:2}` and
`requiredFeatures:["snapshot.v1","status.unknown"]`. Existing required identity,
TTL, nonce and snapshot fields remain necessary. ACK retains `accepted:true` and
identity, adding `unknownStatuses`.

After signature/identity verification and nonce consumption, unsupported wire,
schema major or required feature returns signed HTTP409 with type `protocol.error`,
`error` equal to `unsupported_version`, `unsupported_schema` or
`unsupported_feature`, device identity, supportedVersions/schema/capabilitiesPath,
`snapshotPreserved:true`, and `unsupportedFeature` for a missing requirement.
Old clients already treat this as failure. A newer client may reproject optional
data to v1 after checking the signed response. Never discard a truly required
semantic requirement silently; report incompatibility instead. Always get a new
challenge before retrying. Errors do not update received time or extend old TTL.
The home view warns, sync detail page 3 explains, and a valid snapshot clears it.

## PC integration checklist

1. Retain a v1 projector. Treat devices without optional descriptions as legacy v1.
2. Read capabilities from a validated challenge or signed GET after pairing.
3. Use the field intersection and smaller limits; new minor versions are additive.
4. Verify ACK, keep existing backoff and latest-only retry, and surface unsupported
   mandatory semantics without changing pairing data.

Tests cover unchanged production PC discovery/pair schemas and signing/request
functions, additive fields/status/minor, signed descriptions without nonce effects,
incompatible version/schema/features, atomic old-snapshot/TTL retention, structural
limits and eight-task regression. Physical UI and future PC implementation remain
separate from these host results.
