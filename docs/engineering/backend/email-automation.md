# Email automation

## Problem

Fitsy collects one launch email list from two surfaces (onboarding "Notify me at launch" and the fitsy.org waitlist form; see [launch-waitlist.md](launch-waitlist.md)).
Until now only app accounts received any recurring email, the launch blast was a manual operator call, and nothing was sent in response to what a person did or when they joined.
Every send path needs the same guarantees: one send per step per address, never two marketing emails too close together, and opt-out honoured by address.

## Solution

Two schedules feed one send ledger.

1. **Static (calendar) schedule.** The Tuesday weekly editorial (accounts and confirmed waitlist-only addresses), plus the launch-day blast, which fires from a daily cron from the date in `apps/api/lib/launch.ts` onward.
2. **Dynamic (lifecycle) schedule.**
   Step zero of the waitlist track is the double opt-in confirmation, sent from the signup request itself (deferred with `after()`); nothing else in the waitlist track reaches an unconfirmed address.
   Onboarding skips the confirmation request only when a matching Apple/Google provider identity proves email ownership; password accounts use the signed confirmation flow.
   Fetching the emailed link renders a form; only the recipient's token-verified POST records consent.
   The remaining steps (waitlist join +3d, +7d; account created +1d, +3d, +7d) are walked by a daily cron that ships in a follow-up PR.

The `MarketingSend` ledger records every marketing send by normalized address, campaign, and step.
It gives every campaign idempotency and the cross-campaign frequency cap.

## Edge Cases

1. The same person is both an account and a waitlist row: the audience helper collapses them to one recipient (the account), so one address is one history.
2. A lifecycle step and the weekly edition fall due on the same day: the frequency cap (48 hours between marketing emails to one address) makes the weekly skip that address; the next week's edition is different, so nothing is lost.
3. A send fails at the provider: it is not recorded, so the next run retries it. A launch-day blast that partially fails is safe to re-run; `notifiedAt` makes it idempotent per row.
> **Resumed (Dec 2026, #1009):** the launch-day cron entry is back in the root `vercel.json` and in `production-monitor.config.json`; the two entries stay together. Fitsy was released on December 16, 2026 (`LAUNCH_DATE_ISO`).

4. The launch-day cron runs every day: before the launch date it no-ops; on and after it, it runs the blast, which is idempotent per row, so later ticks resume a blast cut short by the time budget and pick up post-launch signups at near-zero cost. A stalled, failing, exhausted, or incomplete run is reported to Slack from the cron itself.
5. Provider rate limit: the send wrapper honours one 429 with its `Retry-After` (capped at 5 seconds) before reporting the send as failed; failed sends are retried by a later run (at most one attempt per row per 12 hours, so one outage cannot burn every attempt inside a single run), up to three attempts, after which the row leaves the blast (`exhausted`) and is re-armed by resetting `notifyAttempts`. Attempts recorded before `ATTEMPTS_COUNT_SINCE` (the September `domain_unverified` failures) count as zero, so those rows retry without a database write. Every send carries a provider idempotency key derived from the ledger key, so a retry of a send whose response was lost cannot deliver twice.
6. Legacy weekly history: the migration copies the old `_marketing_send` rows (edition per user) into the ledger by address so nobody receives an edition twice. The old table is left in place (expand step); a later migration drops it once the ledger-backed cron has run in production.

## Out of Scope

- Push notifications other than the launch push.
- Transactional email (receipts, security), which never goes through the ledger or the opt-out gate.
- Per-user send-time optimisation; the crons run around 16:00 UTC (09:00 Pacific), staggered so no two send campaigns share a minute (weekly 16:00, launch-day 16:30).

---

## Diagrams

```mermaid
flowchart TD
    subgraph Static schedule
        W[Vercel cron Tue 16:00 UTC] --> WR[/api/internal/marketing/weekly]
        L[Vercel cron daily 16:30 UTC] --> LD[/api/internal/waitlist/launch-day]
        LD -->|"today == LAUNCH_DATE_ISO"| LN[lib/launchNotify.notifyLaunch]
        OP[Operator POST /api/internal/waitlist/notify] --> LN
    end
    subgraph Dynamic schedule
        S[POST /api/waitlist/web] -->|"after()"| C0[step 0: confirmation email]
        C0 --> FORM[GET /waitlist/confirm renders form only]
        FORM --> CONF[Explicit POST verifies token and sets confirmedAt]
        D[Vercel cron daily 16:00 UTC - follow-up PR] --> LC[/api/internal/marketing/lifecycle]
        LC --> STEPS[steps: anchor + offset]
    end
    WR --> AUD[lib/marketingAudience]
    LC --> AUD
    AUD --> U[(User: not opted out)]
    AUD --> WL[(LaunchWaitlist: unlinked, not opted out)]
    WR --> LED[(MarketingSend ledger)]
    LC --> LED
    LN --> LED
    LED -->|"wasSent? sentWithin 48h?"| WR
    WR --> SEND[lib/marketingEmail compliance gates]
    WR --> DIAG[Fixed failure reason and HTTP status counts]
    DIAG --> SLACK[Existing weekly Slack alert]
    LC --> SEND
    LN --> SEND
    SEND -->|"isEmailOptedOut(address)"| SUP{opted out?}
    SUP -->|no| R[Resend]
    SUP -->|yes| X[skip]
```

---

## Approach

- `MarketingSend(email, campaign, step, sentAt)` with a unique key on the first three columns. Campaigns: `weekly`, `launch`, `lifecycle`.
- `lib/marketingLedger.ts`: `wasSent`, `recordSend` (idempotent upsert), `sentWithin` (frequency cap, default 48 hours).
- `lib/marketingAudience.ts`: accounts not opted out anywhere, optionally union waitlist-only rows not opted out anywhere (each branch mirrors the other table's opt-out for the address), one recipient per address, undeliverable seeds removed. Waitlist-only rows are further limited to `confirmedAt IS NOT NULL` (double opt-in); the weekly cron passes `includeWaitlistOnly: true`.
- `lib/launchNotify.ts`: the launch blast, shared by the operator route and the launch-day cron. Records successful emails under campaign `launch` with the city as the step.
- Weekly cron: audience from the helper, edition dedup and pacing from the ledger, recipient kind (`userId` or `waitlistId`) decides which unsubscribe link is minted.

## Interface

| Route | Trigger | Body / query | Response |
|-------|---------|--------------|----------|
| `GET /api/internal/marketing/weekly` | cron, Tuesday 16:00 UTC | `?dryRun=1` | `{ ok, edition, eligible, sent, paced, failed, unsent }`; `eligible` is the audience not yet sent this step; `unsent > 0` is alerted to Slack and a re-run resumes |
| `GET /api/internal/waitlist/launch-day` | cron, daily 16:30 UTC | `?dryRun=1` | `{ ok, skipped, today, launchDate }` before launch; from launch day on, the blast result summed over batches, drained until no unprocessed rows remain, a batch moves nothing, or another batch would not fit the budget (`stalled: true` on the second) |
| `POST /api/internal/waitlist/notify` | operator (matches confirmed rows and the `legacyConsent` cohort) | `{ lat, lng, radiusMiles?, city?, includeUnlocated?, dryRun? }` | `{ ok, matched, viaPush, viaEmail, notified, suppressed, failed, exhausted, remaining }`; dry run: `{ matched, wouldNotify, wouldSuppress }` |

All three require the `CRON_SECRET` bearer.

## Constraints

- Opt-out is address-keyed and enforced inside `sendMarketingEmail`; audience queries are a reporting pre-filter, not the gate.
- Weekly sends use `sendMarketingEmailResult` for sanitized failure counts in the existing Slack alert; launch and confirmation retain the boolean wrapper.
  See [failure diagnostics and safe recovery](marketing-emails.md#failure-diagnostics-and-safe-recovery).
- Every marketing email carries the CAN-SPAM footer and RFC 8058 one-click headers (see [marketing-emails.md](marketing-emails.md)).
- One send per (address, campaign, step), ever; the weekly step carries the week index so editions recur per rotation. The launch blast is additionally idempotent per row via `notifiedAt`.
- No marketing email to an address within 48 hours of another one, except the launch blast, which is the one email people explicitly asked for.
- Sends are sequential. The weekly run walks the whole not-yet-sent audience within a wall-time budget and a hard ceiling (500), reports and alerts on anything it did not reach, and a re-run resumes because sent addresses are excluded at query time. The launch blast is batched (400 per batch) and drained by the cron; `notifiedAt` makes later runs pick up the remainder. Every send route sets `maxDuration = 300`.
- The address-keyed opt-out lookup is served by a functional index on `lower("User"."email")`.
