# Native binary reuse cookbook

The simulator CLI uses a verified compatible `.app` by default.
Run `node --env-file=apps/mobile/.env.development.local scripts/sim/product-flow.mjs build <UDID> [--test-store]` before product flows.
`build` prints `action: reuse` and performs no Pod install or Xcode compile when the receipt is compatible.
With the shared cache enabled and no generated iOS project, it runs prebuild first, so the lookup uses the identity the cache was keyed on.
It checks local receipts first, then the optional shared immutable cache before requesting a native build.
`run` installs that verified artifact and starts a fresh owned Metro process for a Debug Test Store binary.
Every command uses an explicit booted simulator UDID and the existing simulator ownership claim.

```mermaid
flowchart TD
  C[Current resolved native inputs and required profile] --> D{Receipt and app tree intact?}
  D -- no --> C2{Verified shared Metro artifact?}
  C2 -- no --> B[Build with initial or artifact reason]
  C2 -- yes --> I[Import independent immutable app and original receipt]
  I --> R
  D -- yes --> M{Native input and profile digests match?}
  M -- no --> C2
  M -- yes --> R[Reuse app with zero native compiles]
  R --> J{Current JavaScript and public config compatible?}
  J -- owned Metro Debug --> S[Record fresh served bundle hash]
  J -- embedded Release matches --> E[Use recorded embedded bundle hash]
  J -- embedded Release stale --> P[Require compatible Metro profile or appropriate artifact]
  S --> A[Run affected scenarios and acceptance gate]
  E --> A
```

## Shared native cache

The normal `build` command publishes verified Debug Test Store artifacts under the common Git directory's `fitsy-native-binary-cache/`, shared across worktrees on this Mac.
Set `FITSY_NATIVE_CACHE_DIR` to an absolute directory for another local cache location, or `off` to disable lookup and publication.
Cache access is an optimization; compatible local receipts and real native builds remain supported without it.
Release artifacts retain their existing embedded JavaScript checks and do not enter this Metro cache.

The compatibility key covers resolved native configuration, native and codegen/config-plugin package versions and lockfile integrity, local native/plugin resources, build recipe, profile, Metro route/port, Xcode, selected developer directory, CocoaPods, Node, simulator SDK/version/build, OS, architecture and native build environment.
Runtime JavaScript, JavaScript-only dependency edits, markdown files under native folders and simulator UDIDs do not change that key.
A fresh checkout generates its iOS project before the shared lookup and records that tree's hash in `.evidence/product-build/imported-generated-tree.json`.
An artifact imported against that recorded tree may stand in for its own generated tree, which differs from the publisher's only by checkout path and generated build state.
A later edit to the recorded tree changes its hash, so it needs a real build; an existing changed generated tree without that record still requires an intact matching attestation or a real rebuild.

Each append-only artifact stores an independently copied `.app`, the exact original sealed receipt bytes, and a manifest binding their SHA-256 hashes and executable flags.
Imports copy all three into `.evidence/product-build/shared-native/` and write a separate sealed activation receipt; they never rewrite the original receipt's source or build time.
Cached and imported files are read-only, retain executable bits, and use independent copies rather than hardlinks or symbolic links.
Both original receipt bytes and app contents are checked during import and every subsequent local activation; corrupt entries remain untouched and cannot establish compatibility.
Concurrent publishers stage and verify a complete entry before an atomic rename, then verify the installed entry.
`run` still starts a fresh owned Metro process for the current checkout and public configuration, and records its served bundle hash.
Neither a cache hit nor its original build evidence satisfies current-candidate journey acceptance.

Run `node --test scripts/sim/shared-native-cache.test.mjs` for cross-worktree CLI, corruption, drift, concurrent publication and fresh Metro lifecycle regressions.
The scripts workspace includes the same suite through its Node test bridge, so the existing verifier, hook and main Verify test callers consume it without adding a native CI job.

## Checkout paths with spaces

A native compile needs a checkout path without whitespace.
The EXConstants and EXUpdates pods run their Xcode build phases as `bash -l -c "$PODS_TARGET_SRCROOT/..."`, which splits such a path, and React Native's pod helper runs an unquoted `find`.
`build` therefore stops before claiming the simulator or compiling when it would compile from such a checkout.
It still generates the iOS project for the shared lookup and imports a shared artifact there.
Reusing a local receipt or importing a shared artifact still works there.
To compile, commit the change and run `git worktree add --detach ~/fitsy-build-tmp/<name> HEAD`.
In that checkout, run `bash scripts/worktree-setup.sh`, copy the `.env*` files the build command loads, and run the same `build` command.
A `--test-store` build made there is published to the shared native cache, so the same command in the original checkout then imports it.
`build` also sets `LANG` and `LC_ALL` to `en_US.UTF-8` for the compile when the effective locale is not UTF-8, because `pod install` otherwise fails with `Unicode Normalization not appropriate for ASCII-8BIT`.

## Exact rebuild inputs

The receipt records `nativeIdentity.inputs`, `profileIdentity.inputs`, and `recipeIdentity.inputs` as well as their hashes, and seals its fields with `receiptHash`.
Generated iOS project and app source files are included even though Expo normally ignores them in Git.
The builder checks source and JavaScript before preparation, after Pod resolution, and after Xcode so edits during a build cannot receive a passing receipt.
The decision reports the changed input paths, such as `native input changed: files.apps/mobile/ios/Native.swift` or `binary profile changed: configuration`.
It never uses HEAD age or a general mobile-source hash as a rebuild reason.

| Change | Native action | JavaScript and acceptance action |
| --- | --- | --- |
| Swift/Obj-C source, generated iOS compile source, resolved Expo or React Native autolinking module, Pod graph, native plugin output or native build recipe | Rebuild with each changed file, graph field or recipe step named | Rerun affected scenarios. |
| Resolved entitlements, permissions, plist, URL scheme, bundle ID, native icon/splash/plugin resource or effective native build setting | Rebuild with changed config or resource field named | Rerun affected scenarios. |
| Simulator versus device, OS/architecture compatibility, Debug versus Release, Test Store capability, build flags or Xcode/SDK identity | Select an intact verified artifact for the required profile; rebuild only when none matches, naming each changed field | Use the profile that can serve or embed the required JavaScript. |
| Receipt absent, legacy or changed receipt, app absent or tree hash changed | Build with an initial, unverifiable provenance or artifact-integrity reason | Preserve the prior receipt in `.evidence/resume/` before replacement. |
| JavaScript/UI or JS-only package and lockfile change | Reuse the binary if resolved native graph and profile still match | Start fresh owned Metro and capture its served bundle/config hash; rerun affected scenarios. |
| Android-only native source change while testing iOS | Reuse the iOS binary | Keep the iOS acceptance decision tied to affected flows. |
| Unit test or reviewer-input change | Reuse the binary | Retain still-valid product-flow evidence; run the relevant unit or review gate. |
| E2E flow change | Reuse the binary | Rerun affected flow acceptance and retain old raw evidence. |
| Public environment change that changes only `extra` or inlined JavaScript | Reuse the binary | Refresh served bundle/config proof and affected scenarios. |
| Public environment change that changes a native scheme, plist, entitlement or plugin result | Rebuild with the changed resolved config path | Rerun affected scenarios. |

An embedded Release app is accepted only when its build-time JavaScript and public configuration identities still match the candidate.
If an older retained Release app has the current embedded JavaScript and config, the CLI selects that intact artifact before requesting a new embedded artifact.
Before a Release compile overwrites its output path, the CLI copies every intact sealed retained artifact still at that path and writes a new receipt for each copy.
The original retained receipts remain as raw evidence, even when their old output path later becomes stale.
The active receipt is archived byte for byte before a separate sealed receipt points to its preserved app copy.
For example, v1 -> v2 -> v1 -> v3 -> v2 reuses the preserved v2 app without another compile.
When switching Debug to Release and back, the CLI searches retained sealed receipts and reactivates an intact compatible Debug artifact without compiling.
The current generated iOS tree must be attested by an intact receipt before a different profile's generated tree can be ignored for this selection.
Manual changes to an unattested generated tree still require a build with the changed file named.
The run report binds the selected simulator UDID; a compatible artifact built on another UDID can be reused and the run-owned device can later be retired with its raw evidence.
Retirement accepts a reactivated profile only when another sealed, intact artifact attests the current generated iOS tree, including after an interrupted delete.
Submission-only `eas.json` fields are outside the local simulator build, served bundle and acceptance identities.
Retirement rechecks the current public configuration before archiving proof or deleting a task simulator.
Public configuration receipts retain hashes per key, so a changed RevenueCat key selects billing acceptance even when its ignored environment file is the only edit.
An accepted owned Metro report can clear those pending keys for its served config and matching app even when the native receipt records an older JavaScript config.
If an older receipt cannot identify changed public keys, the gate requires every product category before accepting new proof.
The flow report also carries changed public keys until final acceptance is checked, so a development run cannot erase the required billing or sign-in scenarios.
Refreshing an embedded Release artifact carries any pending changed public keys into the new build receipt, so a missing prior flow report cannot erase affected acceptance.
That refresh includes pending keys from both the selected retained artifact and the currently active receipt.
Reactivating a retained artifact also seals the pending public-key categories from the prior active receipt into the new active receipt.
If Release evidence is required and the embedded bundle is stale, the default `build` command returns an explicit artifact reason without compiling.
Run `build <UDID> --refresh-embedded-js` to request a new embedded Release artifact with that reason recorded; use an owned Metro Debug profile when it meets the acceptance need.
For Debug, the receipt also binds the Metro URL route and port embedded in the app to the owned server used for evidence.
For newer JavaScript, use an owned Metro Debug binary with the required native capability or build a new embedded Release artifact if that profile is required.
A Test Store key is a Debug capability and cannot be relabeled as Apple sandbox billing proof.

## Example receipts

Reuse decision:

```json
{"action":"reuse","appHash":"<sha256>","nativeIdentity":"<sha256>","profileIdentity":"<sha256>","reason":"verified compatible native artifact"}
```

Permission change:

```json
{"action":"rebuild","reasons":["native input changed: nativeConfig.mods.infoPlist.NSLocationWhenInUseUsageDescription"],"nativeIdentity":"<new-sha256>","profileIdentity":"<same-sha256>"}
```

No artifact:

```json
{"action":"rebuild","reasons":["initial build: no verified compatible native artifact receipt"]}
```

Use `--force-rebuild --reason='specific diagnostic purpose'` only for a deliberate diagnostic compile.
The CLI records that operator reason in the build decision and receipt.
The ordinary `build` command is already the reuse-first entrypoint.
`run` and `check` reject a changed installed app, stale embedded bundle, wrong owned Metro identity, changed acceptance inputs or tampered raw evidence.
Manual cleanup retains devices with required native, JavaScript or acceptance evidence dependencies; it does not archive proof or infer disposal from an old build receipt.
Failed and superseded flow reports remain under `.evidence/resume/`, while private publication continues to bind the actual candidate source SHA and artifact hashes.
