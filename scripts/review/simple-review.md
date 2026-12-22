# Simple review

`scripts/review/simple-review.mjs` is the supported review runner.
The `Simple review` workflow runs its dependency-free behavior tests for same-repository pull requests.
The owner's installed local reviewer supplies the `AI review` commit status using the owner's Claude Code subscription.
The `Local AI reviewer` workflow runs that installed reviewer on the owner's Mac through its registered self-hosted runner, on same-repository pull request events and every ten minutes.
The ten-minute schedule is only a fallback, because GitHub [delays or drops scheduled runs](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows) under load; the next push to a pull request is the dependable retry.
A same-repository pull request event that arrives during a review does not need the schedule: the repository's one self-hosted runner takes one job at a time, so that event's run waits for the review to end and then lists the open pull requests itself.
An event a bot sends skips the reviewer job, so a bot's new head still waits for the schedule or a later push.
The installed `run.sh` exits at once while another review holds its lock, so a second runner sharing that install, or a hand run of `run.sh` during a review, could leave a new head unreviewed until the next push.
Its GitHub access is the job's own `GITHUB_TOKEN`, so no stored GitHub CLI sign-in has to stay valid.
The workflow uses the plain `pull_request` trigger, because GitHub blocks `pull_request_target` in public repositories by default.
A same-repository pull request's job token keeps the workflow's write permissions, and a fork's stays read-only.
The pull request's own copy of the workflow starts the run, but the reviewer and its review rules are not in the pull request: the reviewer is installed on the Mac and loads `REVIEW.md` and the lenses from the base branch.
The workflow never checks out pull request code.
The workflow is the only thing that starts the installed reviewer.
The `com.dawit.fitsy-ai-review` and `com.fitsy.review-poller` LaunchAgents read the expired GitHub CLI sign-in, so they are retired and their plists kept in `~/Library/LaunchAgents/disabled/`, where launchd never loads them.
The installed `run.sh` takes a `zsystem flock` lock on `run.lock` and keeps it across `exec` into the reviewer, so one review runs at a time.
The kernel drops that lock when the review ends, even by `SIGKILL`, so a cancelled or timed-out job cannot leave a lock that stops later reviews.
Removing the retired repository poller does not change that status or GitHub merge requirements.

The runner imports only Node built-ins.
Its repository inputs are `scripts/route-reviewers.sh`, `REVIEW.md` and the selected `.claude/lenses/*.md` files.
Correctness always runs.
The router maps API/mobile roles to danger-zone, CTO to ci-impact, product-manager to spec-conformance, and design/GTM to docs-sanity.
There are no review caches, approval fingerprints, P2 disposition files or retained review ledgers in this runner.

The caller must load the runner, router and review guidance from the immutable trusted base and check out the exact PR head.
The runner verifies that checkout, reviews the merge-base diff and rechecks the live PR before publishing.
Forks and the `skip-review` label skip execution.
The CLI entrypoint consumes `GITHUB_EVENT_PATH`, `GITHUB_EVENT_NAME=pull_request` and `GITHUB_REPOSITORY`.
Its GitHub transport requires `GH_TOKEN`; its Codex API adapter requires `CODEX_API_KEY`.
The installed subscription caller uses the exported routing and validation functions with its local provider transport.

The current provider adapter supports Codex only and rejects unsupported providers without fallback.
It runs once in a temporary home with a read-only sandbox and receives no GitHub token or inherited agent session.
It defaults to `gpt-6-sol` with high reasoning effort; `FITSY_REVIEW_MODEL` can select another supported model.
The CLI uses the documented [non-interactive mode](https://developers.openai.com/codex/noninteractive/).

Each completed runner invocation creates or updates one marked GitHub Actions bot comment, retaining all findings, the raw verdict, and a short rationale for each passing domain (what it checked, why it's fine; a failing domain's findings already explain it).
Exit 1 means at least one CONFIRMED P0/P1 finding; all other confidence/priority combinations are advisory.
Exit 2 means execution, output validation, freshness or publication failed, so no passing review was established.
Malformed output, missing domains, provider failures and timeouts cannot be interpreted as approval.

Run the suite with `node --test scripts/review/simple-review.test.mjs`.
It exercises real temporary Git repositories and the actual runner, substituting only the external provider CLI and GitHub transport.
It covers severity, complete domain coverage, stale publication, one-comment updates, provider isolation and cleanup of the temporary home.
