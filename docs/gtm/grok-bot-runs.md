# Grok Bot runs: end signals and check-backs

> **Status:** living · **Last verified:** 2026-12-31

Dec 30 measurements (FIT-267) showed handoffs took about 1 minute after a Grok Bot Inbox report and a median 32 minutes without one.
Two hung runs cost over 3 hours.
Every Grok Bot request is therefore built with fixed run rules, and a watcher reads the run folder.

## Build the request

Write a job file with `taskKey`, `runFolder`, `steps`, `paths` (exact files) and `proofShots` (named screenshots), then print the request text:

```bash
node scripts/content/grok-job.mjs job.json
```

Send that text as the `ask_grok_bot` task.
The rules it adds: status file first, a heartbeat line after every step, a final status and Inbox report on every end, a 90-second limit per osascript or shell call, a stop after 3 failures of one step, no recursive search over the Infinitary app folder, typed dates and times, only the named downscaled proof screenshots, the Mac kept awake, and set answers for listed informational notices (Meta's default Post to selection notice: keep Instagram only).
Any other notice stops the run.

## Check back

```bash
node scripts/content/grok-watch.mjs <run folder>
```

It prints one of:

- `done` - the final status says done.
- `stopped: <reason>` - the final status says stopped.
- `running: last step: <line>, age <n> min` - the run wrote something in the last 10 minutes.
- `stalled: nothing written for <n> min` - nothing in the folder changed for 10 minutes or more.

Schedule the first check at the run's expected length plus 5 minutes, then every 10 minutes.
On `stalled`, send Grok Bot one short request: stop, write the stopped status with a reason, and send the Inbox report.
Do not start the next job on Chrome until the run reports stopped or done.

## One Chrome job at a time

Each built request makes the job take a lock before it touches Chrome (`node scripts/content/grok-lock.mjs acquire <task key> <run folder>`, lock file `~/grok-runs/chrome.lock`).
While another job's run is running, `acquire` prints `wait` and the job appends a waiting heartbeat line and retries every 60 seconds, so the watcher does not call it stalled.
The lock frees when its holder runs `release` at its end, or when the holder's run reads done, stopped or stalled, so a hung run blocks Chrome for 10 minutes at most.
