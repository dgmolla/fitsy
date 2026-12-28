---
name: fitsy-release
description: Cut a Fitsy TestFlight build or TestFlight-channel OTA from a green main commit, with the build-number check, eas-build.yml dispatch, post-submit baseline PR and rollback pointers. Use when a change needs a native build or an OTA rollout.
---

# Fitsy release

Releases are TestFlight only.
The first mate releases each approved version; only the captain asks for a new App Store version to be submitted for App Review, so never submit one unasked.
Native EAS builds and TestFlight uploads are pre-approved by AGENTS.md when a change needs them, one at a time: hold `~/fitsy-wt/native-build.lock` for the whole build run, as described in AGENTS.md.
Read [the iOS release runbook](../../../docs/engineering/devops/ios-release-runbook.md) and [the OTA baseline](../../../docs/engineering/devops/ios-ota-baseline.md) for the full contracts.

## Steps

1. Pick a green main commit.
   Run `node scripts/deploy/green-main.mjs --latest`, or `--check <sha>` for a specific commit.
   Build from that commit; if none of the newest 30 is green, stop and report.
2. Check the build number.
   Compare `buildNumber` in `apps/mobile/app.config.ts` with the newest EAS and App Store Connect builds.
   Never submit a number that already exists in App Store Connect.
   If main is stale, set the next unused number in a local-only commit and regenerate the fingerprint from it.
3. Confirm a native build is needed.
   Run `node scripts/deploy/native-compatibility.mjs --channel=testflight --production-env`; a compatible binary means OTA instead (step 6).
4. Tag the build source, then build and upload.
   From the exact build commit (the green commit, plus the local build-number commit if step 2 made one), run `node scripts/deploy/push-build-source.mjs`.
   It tags HEAD as `build/<version>-<buildNumber>`, pushes the tag and refuses unless the remote tag resolves to HEAD; do not build if it fails.
   `eas-build.yml` cannot finish yet: its `production-native` environment allows only `main`, so a run on a `build/...` or `vX.Y.Z` tag is refused before any step, and the repository has no `ASC_API_KEY_P8` or `TESTFLIGHT_GH_TOKEN` secret, so a run on `main` stops at its preflight.
   Until both secrets exist, run the workflow's steps yourself from a clean checkout of that commit.
   Run `node scripts/deploy/testflight-post-submit --preflight`, and in `apps/mobile` run `eas env:exec production "mkdir -p ../../.evidence && node ../../scripts/deploy/native-fingerprint.mjs > ../../.evidence/testflight-fingerprint.json" --non-interactive`.
   Build with `eas build --platform ios --profile testflight --non-interactive --json`, upload with `eas submit --platform ios --profile testflight --id <build id> --non-interactive`, then run `node scripts/deploy/testflight-post-submit --build=<build id> --fingerprint=.evidence/testflight-fingerprint.json` from the checkout root.
   Once both secrets exist, dispatch `eas-build.yml` with `ref: main` through Infinitary's GitHub write, which runs the same steps on main's HEAD, so first confirm that HEAD is the tagged commit and green with `green-main.mjs --check`; a local build-number commit can only be built locally.
5. Post-submit.
   The helper waits for Apple processing to be `VALID`, adds the build to the `Internal` group and opens a baseline PR updating `ios-binary-baseline.json` and `buildNumber`.
   That PR needs normal checks and review; do not merge it outside the merge card.
   On `FORBIDDEN.REQUIRED_AGREEMENTS_MISSING_OR_EXPIRED`, stop unchanged retries and tell the captain.
6. TestFlight-channel OTA.
   After green main Verify and deployment, `scripts/deploy/ota-policy.json` selects an automatic `testflight` OTA through `scripts/deploy/ota.sh`.
   Production OTA stays off while a build is in App Review unless the captain says otherwise.

## Rollback

- API: `bash scripts/deploy/rollback.sh api <KNOWN_GOOD_URL> --dry-run`, then without `--dry-run`.
- Mobile OTA: `bash scripts/deploy/rollback.sh mobile <KNOWN_GOOD_GROUP> --dry-run`, then without it.
- A TestFlight-only failure needs a separate channel-specific recovery, not the production rollback.
- Flags and details: [rollback.md](../../../docs/engineering/devops/rollback.md).

## Never

- Submit a new version for App Review unless the captain asks, or change production flags.
- Run two native builds at once or reuse a build number.
- Print secrets such as `ASC_API_KEY_P8` or `EXPO_TOKEN`.
