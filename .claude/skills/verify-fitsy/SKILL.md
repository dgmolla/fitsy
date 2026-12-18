---
name: verify-fitsy
description: Reproduce and verify Fitsy behavior through its real mobile or API surface, using existing simulator, API and test commands and preserving source-bound evidence.
---

# Verify Fitsy behavior

Read the checkout's AGENTS.md, `docs/engineering/devops/shipping.md` and the affected feature's acceptance notes.
This skill makes application proof repeatable; it does not replace required repository tests, review or release gates.
Infinitary's own flows (task brief, review, merge card) control orchestration; this skill only plans and records product evidence.
Retain the real product, security, release and human-authorization contracts in AGENTS.md.

Own every resource you start: one simulator you create and delete, one lock hold, your own Metro and API ports and your own Docker containers.
Boot a simulator only through `node scripts/sim/session.mjs <UDID> -- <command>`, which holds the simulator lock from boot to shutdown; never run `xcrun simctl boot` yourself.
For several commands across turns, start `node scripts/sim/session.mjs <UDID> -- sleep 3600` in the background, wait for its boot with `node scripts/sim/session.mjs --wait <UDID>`, run the commands directly without `lockf`, and end it with `node scripts/sim/session.mjs --stop <UDID>`.
Run steps that need no booted simulator, such as the native build, as `lockf -t 3600 ~/fitsy-refactor/loop/sim.lock <command>`, and hold the native-build lock as described in AGENTS.md.
Check disk and memory before starting; stop and delete what the task created before it closes.

## Launch

Inspect the actual package scripts and simulator CLI help before selecting commands.
Use the repository's documented environment setup and owned checkout.
For the API, the existing entry points include `npm run dev:env` and `npm run dev:api` when supported by this checkout.
For native acceptance, the existing CLI is `scripts/sim/product-flow.mjs`; the runbook defines `build`, `run`, `finish` and teardown.
Use an explicitly owned simulator UDID and the appropriate backend.
Check installed simulator apps and registered worktree receipts, including Debug/Metro builds outside the active checkout, before concluding that a native rebuild is necessary.
Prefer a compatible existing app with Metro serving the selected JavaScript source; a missing receipt in the current checkout or stale JavaScript in a different Release artifact does not establish native incompatibility.
Verify original native provenance, dependencies, configuration and the actual served source through supported acceptance, preserving original receipts and billing-mode distinctions.
Record the source, build, configuration and backend identities; do not expose credentials in evidence.
If the supported builder rejects input drift during initial native preparation, preserve that failed attempt and distinguish generated preparation from tracked-source or configuration changes.
Use the existing canonical preparation function only with frozen source/configuration checks, then re-enter the unchanged guarded builder; never weaken the drift check or hand-stamp a native receipt.

## Doctor

Before driving, confirm the actual instance is ready and belongs to this task.
Check source/build identity, backend identity, authentication state and the ownership of simulator, Metro, ports and database.
If a required resource is busy, coordinate its owner rather than kill by name or silently use a different task's instance.
Classify setup or tool failure separately from application failure.
Verify the journey's documented app-data and keychain starting state when a fresh anonymous iOS flow follows sign-in.
For the first post-launch XCTest error, compare native bootstrap, liveness and termination evidence with the failed observation before classifying an app crash; keep bounded readiness retries before product interaction and retain every required assertion.
Inspect process ownership through PIDs, parent IDs and executable names; keep raw arguments private because Maestro fixture options can contain credentials.
For installed Maestro stdio MCP, distinguish optional cloud-documentation tools from local device capability; use returned schemas and the committed flow syntax when cloud documentation is unavailable.
Supply a complete appId/config header for run_flow when the actual installed parser requires it, even if its description advertises headerless commands.
Missing tools or an unavailable environment make the result blocked or inconclusive, never passed.

## Drive

Map the issue's changed behavior to the real user entry points, primary outcome, recovery path and connected callers.
Use `node scripts/verify/product-flow.mjs --plan` and existing `apps/mobile/e2e/flows/` where present to discover applicable categories.
Also check `node scripts/verify/media-integration.mjs --required` when that maintained entrypoint exists; no applicable simulator journey does not imply media integration is unnecessary.
Before publication, preflight required media tools through the actual sanitized test caller and run the canonical media check for its source-bound receipt, recovering an installed tool's missing sandbox access narrowly without treating ordinary CI tests as real-media proof.
Before costly media execution, check the actual receipt schema against every required publication and acceptance consumer; a product-flow publisher accepting that receipt does not establish that the protected acceptance helper can consume it.
When canonical test fixtures deliberately require operator-only capabilities, select an appropriate clean trusted test environment through the existing supported source-bound evidence path, proving relevant source equivalence and complete canonical coverage without widening candidate access.
Do not make a second feature registry that competes with that maintained map.
For a bug, capture the failure on the matching surface and verify the same scenario after repair.
For UI, use visible controls through supported mobile tools or Maestro and inspect required outcome screenshots for layout and visual defects.
For API behavior, run the real request and verify the response and relevant persisted state using the isolated test environment.
Mock only external boundaries allowed by the repository; do not replace the internal behavior being proved.
Test helpers and a successful build alone do not prove the user journey.

Before driving a complex journey, record the expected checkpoints and a bounded action/retry budget in task evidence.
After two attempts without a relevant state change, capture the screen/tree and diagnose before another action.
Use semantic controls and state-based waits where available; a sleep is not an assertion.
Retain both primary and recovery paths required by the issue.
Respect recorded human UI selections and approval boundaries without asking for the same approval again.

## Evidence

Keep the action and resulting observed state, source and environment identity, exact command, result, raw failures and relevant screenshots/traces.
For mobile, use the canonical product-flow artifact formats and publisher; hand-written prose is not a replacement for a required receipt.
A development walkthrough is distinct from final release acceptance.
Keep failed tool events in diagnostic evidence and describe any successful retry without rewriting the original failure.
Verify side effects as well as screen appearance.
State explicitly what billing environment was exercised; Test Store proof does not establish Apple store behavior.

For performance changes, compare equivalent before/after workloads and environments, retain repeated measurements and ranges, and include the end-to-end path the user waits for.
Synthetic orchestration counts do not establish production speed.

## Cleanup

Stop only the processes and resource claims this task owns, using existing lifecycle commands.
Preserve a server or device needed by a still-active validation/publication step.
Keep source and required raw failures, UI evidence, review history and release receipts available after teardown.
Delete unneeded captures once nothing depends on them.
Record what passed, what failed or could not run, and the exact next action in the task report.
