# Shipping flow

Infinitary crewmates ship Fitsy: one task per branch, one PR per task, merged only from the Infinitary merge card.
The rules live in [AGENTS.md](../../../AGENTS.md#shipping-as-an-infinitary-crewmate); this page keeps only the simulator and native-gate details.
Release steps are in [the iOS release runbook](ios-release-runbook.md) and the `fitsy-release` skill.

## Simulator and native gate

The Mac has 16 GB RAM and one Simulator/Maestro user at a time.
Wrap every simulator or Maestro command in `lockf -t 3600 ~/fitsy-refactor/loop/sim.lock <command>`; the lock is released when the command exits, so there is no stale-lock cleanup.

The one native gate launch is `node scripts/sim/publish-product-flow.mjs <PR> --standing` (add `--preflight` to check first).
`--standing` applies `scripts/sim/standing-gate.json`: the standing skip set, each entry tied to its open `test-skip` issue, and the default `FITSY_E2E_FIXTURES` path.
Any other skip still needs its own explicit flag and `--reason`; never print fixture values.

A change to `apps/mobile/e2e/flows/**` makes the required `product-flow/local` context need a native run on the shared simulator.
Right after opening a PR, check its required contexts and start that run in the same turn.

Dawit pre-approved native builds (EAS build + TestFlight upload) on November 2, 2026 when rollout requires one, including OTA fingerprint mismatch.
Run at most one native build/upload at a time, record it in the PR, then do the OTA; never submit to App Store review.
Hold the native-build lock as described in [AGENTS.md](../../../AGENTS.md#simulator-and-native-builds).

## Deprecated: old local loop

`scripts/delivery/loop/driver.py` and LaunchAgent `org.fitsy.loop-driver` are deprecated.
The LaunchAgent was confirmed unloaded on November 2, 2026; keep it unloaded.
Old loop files remain intact for reference; do not delete them or restart the old loop.
