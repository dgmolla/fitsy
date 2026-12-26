# AGENTS.md

Fitsy is an Expo iOS app with a Next.js API on Vercel and Supabase.
Read the applicable [API](apps/api/AGENTS.md), [mobile](apps/mobile/AGENTS.md), or [shared](packages/shared/AGENTS.md) instructions before changing that package.

## Working rules

- Read existing code before writing; plan first with a small, pass/fail "Done when".
- Climb the minimalism ladder: does it need to exist; reuse repo code, platform features, standard libraries, or installed dependencies; then write the minimum code.
- One task = one branch = one PR; keep tasks small and prefer app work over process work.
- Test scope comes from change-impact routing (#773); coupled tooling and product changes can ship together.
- The Infinitary task record holds task state, PR stories hold proof, and GitHub issues stay the outside record.
- Set up a new worktree with `bash scripts/worktree-setup.sh`, which clones one shared `node_modules` per lockfile instead of installing 1.4 GiB each.
- Reproduce bugs through the real user journey before fixing them.
- Add one small test where the risk is: branching logic, parsing, money, auth, or security; trivial changes stay trivial.
- Never skip, weaken, or bypass checks; no `--no-verify`, no admin merge, and never touch required-check configuration.
- A new fail-closed dependency needs a bounded health check and a failure test proving its rejected request emits an alert signal.
- Never print or commit secrets; use dev data only, with no production database writes or deletes.
- Use RevenueCat Test Store or sandbox only; the rate limiter must never fail open.
- TestFlight only, no App Store submission; native builds are pre-approved as described under Simulator and native builds.
- Never change PostHog production flags.
- Never manually edit changelogs or generated files.
- Put each full sentence on its own line in long Markdown; use plain dashes, never em dashes.
- PR stories must include Done-when, proof with commands and actual output, and what was skipped.
- Put new guides under the documentation domains in [docs/README.md](docs/README.md); validate their final tracked paths with the normal pre-push hook.

## Shipping as an Infinitary crewmate

Infinitary crewmates run one task per branch in an isolated working copy and own it until its PR merges.
Use Infinitary's own flows for planning, review, merge cards and PR stories; this repo adds only the checks and safety rules below.

- Read the task's goal and Done-when first; if Done-when is missing, derive a small pass/fail one and record it.
- Before every push, select tests for the changed files with `node scripts/verify/focused-tests.mjs --set <test paths>` and run `node scripts/verify/run.mjs --layer=0-1 --stage=cheap --scope=changed`.
  Push normally with hooks enabled; a local gate failure is not a repair attempt.
- Open the PR through Infinitary (`show_merge_card`/`open_change`), which writes the story; fill the repo PR template's Summary, Test plan and Local product-flow evidence sections, with Done-when, proof and skipped work in them.
- Never enable GitHub auto-merge or `gh pr merge`; merging happens only from the Infinitary merge card.
- Drive the PR to green: required checks are Verify, AI review and `product-flow/local`.
  Read failed logs, fix on the branch, push and recheck; if BEHIND, bring the branch up to date with main.
- A change to `apps/mobile/e2e/flows/**` makes `product-flow/local` need a native run, published inside its simulator session with `node scripts/sim/publish-product-flow.mjs <PR> --standing` (add `--preflight` to check first).
- Infrastructure failures (runner, simulator, network, GitHub outage) get one retry, then report the blocker with evidence.
  Do not loop identical failures or weaken checks.
- If the same failure happens twice anywhere, add a one-line entry to `docs/engineering/devops/shipping-lessons.md` in that PR with the lasting prevention.
- Releases follow the `fitsy-release` skill; behavior is proved with the `verify-fitsy` skill.

### Simulator and native builds

The Mac has 16 GB RAM and one Simulator/Maestro user at a time.
The one simulator lock is `~/fitsy-refactor/loop/sim.lock`, and a simulator may be booted only while a session holds it.
Run simulator and Maestro work as `node scripts/sim/session.mjs <UDID> -- <command>`: it waits for the lock, boots that simulator, runs the command, then shuts the simulator down before releasing the lock.
Never boot a simulator by hand; `sim boot`, `product-flow.mjs run`, `check`, walkthroughs and `ci.mjs` refuse a simulator no live session holds, so publish evidence inside the session too.
Inside a session, run commands directly: another `lockf` on the simulator lock would wait for the session itself.
Start any Metro of your own with `CHROME_PATH=/usr/bin/false`, as product-flow's owned Metro does, so React Native DevTools never opens in Dawit's Chrome; manual debugging leaves it unset.
Steps that need no booted simulator, such as `product-flow.mjs build` or creating a simulator, run as `lockf -t 3600 ~/fitsy-refactor/loop/sim.lock <command>`.
Create and delete simulators your task owns; never touch another task's or the retired lanes' simulators.
Native builds (EAS build + TestFlight upload) are pre-approved by Dawit on November 2, 2026 when required to roll out a change, including an OTA fingerprint mismatch.
Run at most one native build/upload at a time, note it in the PR, then do the OTA; never submit to App Store review.
Hold `~/fitsy-wt/native-build.lock` for the whole build: create it atomically with your task key before starting the build, and remove only your own when the build run (including upload) finishes.
Reclaim a stale lock only after confirming its owner has stopped.

### Hard rules

Never merge manually, admin-bypass, weaken or skip required checks, use `--no-verify`, or change repository settings.
Never print secrets or tokens, write production data, submit to the App Store (TestFlight only), use RevenueCat outside sandbox, make the rate limiter fail open, or run `git gc`.
Do not delete files outside the task's working copy, except the simulators, locks, temporary files and caches the task itself created.
See [shipping flow](docs/engineering/devops/shipping-flow.md) for the simulator and native-gate details.
