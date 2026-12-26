# Verified iOS OTA baseline

The OTA gate compares Expo's iOS native fingerprint with the actual verified binary for the selected channel.
Verified TestFlight build 8 uses fingerprint runtime `05a067de6cbc8fc428618da9634baae069eb745b` and the embedded `testflight` channel.
Its actual IPA, production source fingerprint, EAS build and processed Apple build agree.
Build 5 has no verified Expo fingerprint and remains blocked on its separate production channel.
An incomplete binary receipt, including a missing IPA hash or verification timestamp, still blocks OTA.
Issue #243 reproduced the false positive in main Deploy run [37685925003](https://github.com/dgmolla/fitsy/actions/runs/37685925003), at source `89c23ce6e5272f7fdc9a599131329e4034b23037`.
That tag predates the actual production binary and therefore cannot establish its native compatibility.

```mermaid
flowchart LR
  B[Verified EAS and Apple binary] --> R[Reviewed source baseline]
  R --> G[Expo iOS fingerprint and runtime comparison]
  G --> E[Production Google scheme and fingerprint environment comparison]
  E --> P[Channel policy and release approval]
  P --> O[iOS OTA on the selected channel]
  O --> V[Published runtime comparison]
  V -->|Different| K[Fail loudly and keep the release lease]
  G -->|Changed or unavailable| H[Hold for verified binary]
  E -->|Changed or unavailable| H
```

## Actual binary evidence

### Verified TestFlight build 8

Issue [#711](https://github.com/dgmolla/fitsy/issues/711#issuecomment-6598200471) contains Dawit's native build and TestFlight authorization.
The existing `testflight` profile built and uploaded this exact binary on November 3, 2026.
Apple processing is `VALID`, the build is unexpired, and its membership in the existing `Internal` group was confirmed by readback.

| Identity | Verified value |
| --- | --- |
| EAS build | [`838f650d-590b-4dda-8591-f93e72e29a5e`](https://expo.dev/accounts/dgmolla/projects/fitsy/builds/838f650d-590b-4dda-8591-f93e72e29a5e), FINISHED, iOS store, testflight profile/channel |
| Build source | `38f1e61b73d3dc279c2ea7facb13cc1766517ce8`, dirty checkout with the build-number increment and release-helper parser correction |
| App identity | `com.fitsy.mobile`, version `1.0.0`, build `8` |
| Runtime and fingerprint | `05a067de6cbc8fc428618da9634baae069eb745b`, fingerprint package `0.15.4` |
| IPA SHA-256 | `467796d6ff2613f0d6a4454abbd43305dcb49380b543588f211d11a64f38aef3` |
| EAS submission | [`286676e1-cd27-43c0-887b-cf6bb6ecd33d`](https://expo.dev/accounts/dgmolla/projects/fitsy/submissions/286676e1-cd27-43c0-887b-cf6bb6ecd33d), successful upload |
| Apple build | `36d656b3-0fb5-4e3e-8545-9a709a9975bc`, VALID, unexpired |
| Internal group | `f7232ff7-0937-4137-8ba1-2ca0cc78d6f8`, exact build membership confirmed |

The sole native source delta from the recorded base is `app.config.ts` build number `7` to `8`.
The uploaded release-helper correction is outside native and bundle inputs.
The complete uploaded tracked patch SHA-256 is `527ed2b3d93775dc885732727589acebc305956aee07841611c729054b01051b`.
The later npm lockfile repair removes the stale test renderer without changing this fingerprint.
This receipt establishes TestFlight distribution, not App Review submission, public release or device uptake of an OTA.

### Historical uploaded build 7

Read-only EAS build and submission pages on October 31, 2026 confirmed the completed build and upload.
The build's runtime-resolution log records the fingerprint below, and its Expo.plist configuration log explicitly records `expo-channel-name: production`.
The local iOS fingerprint matches that runtime with configured build number `7` and fingerprint package `0.15.4`.
EAS marks the source checkout dirty; the recorded Git commit alone does not identify every uploaded input.

| Identity | Verified value |
| --- | --- |
| EAS build | `b72f175d-07b8-4a8e-a894-2fe33fed7baa`, succeeded, iOS store, production profile/channel |
| Build source | `c28460d3f857ef113819fa81c08fcb77a18e4148`, dirty checkout |
| App identity | `com.fitsy.mobile`, version `1.0.0`, build `7` |
| Runtime and fingerprint | `58699659d0433dd381a23a994c7ee97f41a97902`, fingerprint package `0.15.4` |
| EAS submission | `4109aff6-e456-43b6-a30c-3a7fb9bb5923`, succeeded upload to App Store Connect |
| Apple build ID | Unknown; the EAS submission ID is not an Apple build ID |
| IPA SHA-256 | Unverified in the original build 7 receipt retained in Git history |

The prior artifact URL and incomplete build evidence remain in the Git history of `scripts/deploy/ios-binary-baseline.json`.
A completed EAS upload establishes upload evidence; it does not establish App Review acceptance or public release.
Read `eas build:view <id> --json` for the actual build identity, fingerprint and channel.
If shell networking is unavailable, read the authenticated EAS build/submission pages and runtime/configuration logs, and record that fallback in the task evidence.
Uploading to TestFlight does not imply the binary embeds the `testflight` OTA channel; retain the actual channel without changing release policy.

### Historical production build 5

Fresh read-only EAS and App Store Connect requests on October 7, 2026 confirmed the following identities.
The IPA was downloaded from the build's artifact URL and its actual embedded plists were inspected.

| Identity | Verified value |
| --- | --- |
| EAS build | `3391d4bf-905e-4c78-8ae3-4f88f7cbf51b`, FINISHED, IOS, STORE, production profile/channel |
| Build source | `2e515fdc339d27e33110e128379fb16bd3a2d3a5` |
| Apple build | `cc103859-443d-43d9-a165-da04534c952b`, VALID, unexpired, APP_STORE_ELIGIBLE |
| Info.plist | `com.fitsy.mobile`, version `1.0.0`, build `5` |
| Expo.plist | Runtime `1.0.0`, production channel, project `a204190c-0b71-4c31-b126-f3bc62d1c4ee`, updates enabled |
| IPA SHA-256 | `e31663a3f57f715a357ffbd487f4d912fe46ed9b5ac82543d3a87724ed506c56` |

The Google URL scheme compiled into Info.plist is `com.googleusercontent.apps.56878207179-voo8iloc0si51ae7n8illrsu3hapks4d`.
The helper loads the current production environment and rejects a different or missing corresponding client ID before publishing.
The app config's other environment variables affect JavaScript configuration rather than native configuration at this baseline.

## Fingerprint compatibility contract

`scripts/deploy/ios-binary-baseline.json` records verified TestFlight build 8, including its actual embedded channel.
Historical build 7's `production` channel cannot satisfy the automatic `testflight` target; its upload does not authorize changing channel policy or production's historical receipt.
`scripts/deploy/ios-production-binary-baseline.json` preserves the historical production binary without substituting TestFlight evidence.
`ota-target.mjs` selects the matching receipt for both the compatibility guard and publication helper.
Each receipt retains the source SHA, EAS build ID, IPA SHA-256, bundle/build/runtime/channel identities, Google client ID, verification timestamp and evidence.
Production requires its Apple build ID.
TestFlight may record `asc_build_id: null` with a valid EAS submission ID and `eas_submission_status: "FINISHED"`; missing upload evidence or a fabricated Apple ID fails closed.
It also requires `fingerprint: { "hash": "<40 hex characters>", "package_version": "<exact @expo/fingerprint version>" }` from that actual build's source and environment.
Never stamp the current checkout's hash onto a historical binary receipt.

`native-compatibility.mjs` uses the `@expo/fingerprint` version supplied by the installed Expo SDK through `expo/fingerprint`.
Both the gate and EAS runtime resolution use `apps/mobile/fingerprint.config.cjs` and the iOS platform.
Expo hashes evaluated native app configuration, autolinked native dependencies and native resources rather than raw root package/lockfile or app-config text.
The shared configuration explicitly includes native plugin payloads, patches and build hooks, including Swift files copied by the widget plugin.
Only the runtime `extra` section is skipped because EAS Update delivers it in the JavaScript manifest; schemes, permissions, native resources and updates URL remain covered.
API-only dependency edits, build-time guard changes with identical evaluated native config, JS, styles and arbitrary bundle-only assets do not require a binary.
Native modules, permissions, plugins, icon/splash, Expo SDK and widget/Swift changes do.
Missing ancestry, malformed or missing fingerprints, a different fingerprint package version, partial Expo collection and runtime/bundle mismatches fail closed.
Ignored local native inputs still block publication, including generated iOS directories.
The check repeats inside EAS's production environment and rejects a missing or changed Google URL scheme before export.
There it also rejects a missing or changed live value for any key in the receipt's `fingerprint_env`, because `eas update` computes the runtime from the live EAS values rather than the receipt's.

## TestFlight baseline and channel policy

The protected EAS Build workflow uses the `testflight` store profile, production environment and `testflight` channel.
`app.config.ts` selects build number `8` and `runtimeVersion.policy = fingerprint`.
Build 8 can receive compatible TestFlight updates; historical build 7 uses the production profile/channel and cannot receive them.
This cannot change build 5's embedded runtime `1.0.0` or add its missing widget.
No build, upload, channel/settings mutation, production OTA or Apple submission is authorized by this runbook.

During the next separately authorized build, retain the frozen source and installed lockfile, EAS build ID and output, actual IPA hash, embedded Expo.plist runtime/channel and Apple processing evidence.
On that exact clean source, evaluate `node scripts/deploy/native-fingerprint.mjs` inside the EAS production environment with `EXPO_NO_DOTENV=1` and without repository credentials.
Require its hash to equal the actual fingerprint runtime embedded in the IPA, then record that hash and package version in the channel's reviewed binary receipt.
Run `node scripts/deploy/native-compatibility.mjs --channel=testflight --production-env` with the same environment before adopting the new baseline.
Retain independent ci-impact review of the source-bound receipt.

`ota-policy.json` selects automatic `testflight` OTA after green main Verify, exact production deployment and production smoke.
The publication helper must still verify channel-to-branch isolation and the complete binary receipt before exporting or publishing.
Before any App Store launch, set `app_store_launched` to `true` in the same reviewed change; the policy refuses automatic `production` in that state.
Keep the production baseline bound to the actual App Store binary and the TestFlight baseline bound to its separate binary.
Production updates then require Dawit to dispatch Deploy from main with `approve_production_ota: true`, plus the existing `production-native` environment approval.
The manual path rechecks latest main push Verify, exact Vercel serving identity, production smoke and native compatibility before publication.
Both channels use the production EAS environment and publish iOS only.
Before and after publication, the helper verifies that the selected channel points only to its own named branch without a rollout; TestFlight publication also requires production to remain on its separate production branch.
Before publishing, the helper compares mobile inputs with the newest channel iOS update published under the verified build's runtime, because that build loads only updates on its own runtime.
When the channel has no update on that runtime, including a new channel or a build cut after the last OTA on an earlier runtime, it compares with the build's own source.

The existing `rollback.sh mobile` is production-only, and the bundle identity helper defaults to the historical production receipt.
For TestFlight recovery, the release owner must separately authorize a channel-specific recovery, retain the shared hold/lease protections and verify the TestFlight runtime and immutable manifest identity; do not run the production rollback against a TestFlight-only failure.

## Complete a TestFlight upload

The protected EAS Build workflow captures the exact finished build ID and production source fingerprint, submits that build, and invokes `scripts/deploy/testflight-post-submit`.
Its preflight checks `ASC_API_KEY_P8`, `TESTFLIGHT_GH_TOKEN` supplied as `GH_TOKEN`, the configured Apple key identity, GitHub write access, EAS CLI and Python before starting a build.
Use a GitHub credential that triggers normal PR workflows; the default Actions token suppresses those events.
Local execution can reuse the Apple API key path and identity in `apps/mobile/eas.json` and the existing `gh` login.

```sh
node scripts/deploy/testflight-post-submit --preflight
# Save native-fingerprint.mjs output under the exact build's production environment.
node scripts/deploy/testflight-post-submit --build=<EAS-BUILD-UUID> --fingerprint=<SOURCE-FINGERPRINT-JSON>
```

The helper downloads and hashes the EAS IPA, reads its actual bundle/build/version, runtime, update channel and Google URL scheme, and matches those identities to the source fingerprint and EAS record.
For `file:fingerprint`, it resolves the main app's `EXUpdates.bundle/fingerprint` and rejects missing or malformed hashes.
It polls the exact Apple app/build/marketing version until processing is `VALID`, adds it to the existing internal `Internal` group and confirms membership by reading it back.
It opens a baseline PR updating `ios-binary-baseline.json` and `app.config.ts` buildNumber, retaining a receipt under `.evidence/testflight/`.
Repeated execution reuses an identical existing branch or PR and refuses downgrades, conflicting branches and explicitly closed PRs.
Processing failure, timeout, identity mismatch or unconfirmed membership withholds the PR.
Native compatibility, independent review, Verify and product acceptance remain required before protected merge.
TestFlight distribution uses this exact build; App Review submission and public release retain their separate approvals, and real platform SDK keys continue to support production-mode RevenueCat sandbox entitlements.
The [Apple processing API](https://developer.apple.com/documentation/appstoreconnectapi/get-v1-builds) and [beta-group API](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-betagroups-_id_-relationships-builds) define the external operations.

## Publication and recovery protections

The canonical production helper requires a clean commit on main's first-parent history, verifies source and production environment, and exports iOS only.
The helper fetches main under the release lease and rejects older commits whose bundle inputs differ from current main.
An integrated mobile commit remains publishable when a subsequent API-only commit advances main before its queued Deploy publishes.
Unmerged feature-branch parents of a merge are excluded from that main-line history.
Every surviving main Deploy attempts guarded iOS publication, including API-only pushes.
GitHub concurrency can replace a pending run even with cancellation of active runs disabled, so a per-push mobile filter cannot establish delivery.
The surviving push publishes its current main-line source and includes any mobile changes from replaced pending pushes.
Every surviving push runs production API smoke, including docs-only pushes that may incorporate replaced API changes.
Successful migration and successful smoke remain prerequisites, followed by the native/source/environment gates.
Both local and CI publication share an atomic GitHub ref lease at `refs/tags/fitsy-ios-ota-lock` with rollback.
A unique commit identifies each owner; only that owner deletes the lease.
Rollback opens its hold, waits for an active publisher to finish, then republishes and verifies its recovery group is newest while still holding the lease.
A waiting publisher sees the durable hold after acquiring the lease and skips publication.
Interrupted or uncertain EAS mutations retain the lease and fail closed.
For an abandoned lease, first verify the owner process and EAS mutation are finished and reconcile the served production group, then delete that exact lease ref before retrying recovery.
The release job needs contents-write permission only to coordinate this trusted main release lease.
Checkout does not persist its credentials; dependency installation and EAS CLI preparation run without release secrets.
Only the release helper receives the GitHub write token, and its Git fetch uses an ephemeral GitHub credential helper.
EAS subprocesses do not inherit that repository write token.
Before republishing, the rollback helper creates or reuses an open `release: iOS OTA rollback hold` issue.
CI and local publication read all open release issues through the GitHub API and skip publication while a hold exists.
Failure to read or establish the hold fails closed.
Close the hold only after repaired mobile source passes required checks and independent review and receives explicit production approval.
Unrelated main pushes never clear the hold.
Right after `eas update`, the helper compares the runtime in its publish result with the receipt's `runtime_version`, because EAS resolves the runtime itself while exporting.
A different runtime stops the helper before the source-map upload with an `OTA runtime mismatch` error that names the group, both runtimes and the verified build, and the release lease stays held.
The verified build never loads that group, but an older build on the same runtime could.
Before deleting the lease, find why EAS resolved a different runtime, then delete the group or republish a verified earlier group over it.
The next publication ignores that group when deciding whether mobile inputs are already applied, but the older build could still load it.
Each publication retains an identity receipt derived from the immutable iOS manifest’s launch hash, asset hashes, runtime and configuration.
Group IDs, timestamps and download URLs are excluded so duplicate publications and republishing preserve bundle identity.
Default rollback scans the latest 20 groups under its lease, skips Android-only groups and identical iOS bundles, and chooses the first verified distinct earlier iOS bundle.
Missing or malformed manifest evidence and an exhausted duplicate history fail closed with the hold still open.
Supply an explicit known-good group when automatic selection cannot establish a distinct prior bundle.
The mobile rollback helper also republishes iOS only, including when the previous group contains both platforms.
There is no verified Android production binary, so this proof grants no Android publication authority.
Replacing the baseline requires actual EAS/Apple binary evidence and independent ci-impact review; a tag alone is insufficient.
Retain the prior baseline and release receipts in Git and on the owning issue.

Processing, OTA publication and observed device uptake are distinct outcomes.
This baseline does not submit to App Review, accept Apple agreements, release an App Store version or complete the human trial acceptance in #431.
The release packet and human approval requirements in #444 remain applicable.
