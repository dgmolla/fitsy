# Shipping flow

Infinitary crewmates ship Fitsy: one task per branch, one PR per task, merged only from the Infinitary merge card.
The rules live in [AGENTS.md](../../../AGENTS.md#shipping-as-an-infinitary-crewmate); this page keeps only the simulator and native-gate details.
Release steps are in [the iOS release runbook](ios-release-runbook.md) and the `fitsy-release` skill.

## Simulator and native gate

The Mac has 16 GB RAM and one Simulator/Maestro user at a time.
A simulator may be booted only while one session holds the simulator lock `~/fitsy-refactor/loop/sim.lock`.
`node scripts/sim/session.mjs <UDID> -- <command>` takes the lock, boots that simulator, runs the command and shuts the simulator down before it releases the lock.
A per-command `lockf` cannot cover a booted simulator, because the lock is released when `simctl boot` exits while the simulator keeps running.
The session first shuts down its own simulator if it was booted outside the lock, so nothing sits booted while it waits, and it refuses to boot while any other simulator is booted.
`sim boot`, `product-flow.mjs run`, `check`, walkthroughs and `ci.mjs` refuse a simulator that no live session holds; publishing evidence runs `check`, so it happens inside the session too.
The lock is held by an open file descriptor, so a killed session releases it and leaves no stale lock; its simulator may stay booted, and the next session for it shuts it down first.
Owned Metro for the Test Store build serves the port 8099 fixed in that build, so `product-flow.mjs` and `ci.mjs` start it only inside a session.
The session stops that Metro before it releases the lock, and the next session stops one a killed session left running before it boots.
Steps that need no booted simulator, such as `product-flow.mjs build`, still run as `lockf -t 3600 ~/fitsy-refactor/loop/sim.lock <command>`.
For interactive work across several commands, hold a bounded session in the background with `node scripts/sim/session.mjs <UDID> -- sleep 3600 &`, wait for its boot with `node scripts/sim/session.mjs --wait <UDID>`, run the commands directly, then end it with `node scripts/sim/session.mjs --stop <UDID>`.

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
Unloading it on November 2, 2026 left its plist in `~/Library/LaunchAgents`, so the next login started it again.
Its plist now sits in `~/Library/LaunchAgents/disabled/`, where launchd never loads it, and `~/fitsy-refactor/loop/STOP` stays in place so an accidental start dispatches nothing.
Keep both; `launchctl print "gui/$(id -u)/org.fitsy.loop-driver"` reports `Could not find service` while it stays retired.
Old loop files remain intact for reference; do not delete them or restart the old loop.
