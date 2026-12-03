---
name: fitsy-release
description: Cut a Fitsy TestFlight build or TestFlight-channel OTA from a green main commit, with the build-number check, eas-build.yml dispatch, post-submit baseline PR and rollback pointers. Use when a change needs a native build or an OTA rollout.
---

# Fitsy release

Releases are TestFlight only.
Only the captain presses App Store Release or submits a version for App Review; never do either.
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
4. Tag the build source and dispatch the build.
   From the exact build commit (the green commit, plus the local build-number commit if step 2 made one), run `node scripts/deploy/push-build-source.mjs`.
   It tags HEAD as `build/<version>-<buildNumber>`, pushes the tag and refuses unless the remote tag resolves to HEAD; do not build if it fails.
   Dispatch `eas-build.yml` on that pushed tag (`ref` is a branch or tag, never a commit id) through Infinitary's GitHub write, which watches the run; a `vX.Y.Z` tag also triggers it.
   The workflow builds with the `testflight` profile, submits to TestFlight, then runs `scripts/deploy/testflight-post-submit`.
   Locally, preflight with `node scripts/deploy/testflight-post-submit --preflight`.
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

- Press App Store Release, submit for App Review or change production flags.
- Run two native builds at once or reuse a build number.
- Print secrets such as `ASC_API_KEY_P8` or `EXPO_TOKEN`.
