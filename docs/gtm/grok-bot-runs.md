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
The rules it adds: status file first, a heartbeat line after every step, a final status and Inbox report on every end, a 90-second limit per osascript or shell call, a stop after 3 failures of one step, no recursive search over the Infinitary app folder, typed dates and times, only the named downscaled proof screenshots, every other working file (such as working screenshots) in the run folder's `scratch` subfolder, the Mac kept awake, and set answers for listed informational notices (Meta's default Post to selection notice: keep Instagram only).
Any other notice stops the run.

## Check back

```bash
node scripts/content/grok-watch.mjs <run folder>
```

It prints one of:

- `done` - the final status says done.
- `stopped: <reason>` - the final status says stopped.
- `running: last step: <line>, age <n> min` - the run wrote a file somewhere in its folder, subfolders included, in the last 10 minutes.
- `stalled: nothing written for <n> min` - no file in the folder or its subfolders changed for 10 minutes or more.

Schedule the first check at the run's expected length plus 5 minutes, then every 10 minutes.
On `stalled`, send Grok Bot one short request: stop, write the stopped status with a reason, and send the Inbox report.
Do not start the next job on Chrome until the run reports stopped or done.

## One Chrome job at a time

Each built request makes the job take a lock before it touches Chrome (`node scripts/content/grok-lock.mjs acquire <task key> <run folder>`, lock file `~/grok-runs/chrome.lock`).
While another job's run is running, `acquire` prints `wait` and the job appends a waiting heartbeat line and retries every 60 seconds, so the watcher does not call it stalled.
The lock frees when its holder runs `release` at its end, or when the holder's run reads done, stopped or stalled, so a hung run blocks Chrome for 10 minutes at most.
A run that is busy inside one long step still holds the lock, because the working screenshots it saves in `scratch` count as writes.

## Several ready jobs: one ordered run

Put every ready job in one list and build one request:

```bash
node scripts/content/grok-job.mjs jobs.json
```

`jobs.json` is a list of job files' contents, each with an optional `due` ISO time.
The request runs the jobs in order, one at a time.
Each job writes its own status file and heartbeat, sends its own Inbox report when it ends, and the next job starts at once with no handoff back to the crew.
A stopped job does not cancel the ones after it.
Check only the first unfinished job's run folder with `grok-watch.mjs`; a job later in the order has not started and reads as stalled or has no folder yet.
`due` needs a Z or an offset, such as `2026-12-31T18:00:00Z`.

Order rules:

- Posts due soonest go first; jobs with no `due` follow in the order given.
- Only one run uses Chrome at a time.
  A job that becomes ready while a run is going goes in the next request, never a second request that waits inside Grok Bot.

## Retry rule

After two failed tries on the same edit path, the next job is a read-only diagnosis, before any third try.
It reads the dialog's rules and tooltips (for example date limits, allowed formats, disabled-button hints), posts, schedules and edits nothing, and reports what the dialog allows.
Dec 30's A2 swap spent 8 tries on one path; the diagnosis replaces tries 3 and later.

## Where logins live

Each place that signs in keeps its own store, and no store here holds a password in a file or a message.

- The Mac's Chrome Profile 2 fills from admin@fitsy.org's Google Password Manager.
  That store does not yet hold an accounts.google.com login for admin@fitsy.org, which is why a Google sign-in check on the Mac stopped.
- Grok Bot's cloud browser fills from the store Dawit chose, Grok Bot Vault, by reference.
  Its sessions are shared with every Bot on the account, and several Bots can browse there at once, each on its own screen.
- Infinitary task browsers fill no passwords and use sign-ins kept per computer.
- API tokens live in Infinitary Secrets.
  The metrics refresh is the one exception: it reads its local env files from `~/.config/fitsy/*.env` on the Mac.

A login Vault does not hold comes to Dawit as a Secure Form in Grok Bot's chat, which he fills from his phone with Securely save to Bot's vault checked.
A phone prompt, texted code, passkey or Apple device code comes to him once through Take over in the Grok Bot phone app.
Grok Bot reads an emailed code from its connected Gmail.
No crewmate reads, prints or moves a password or code.
