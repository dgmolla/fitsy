# Metrics dashboard

> **Status:** living · **Last verified:** 2026-12-29

**TL;DR:** A read-only script writes a snapshot of Fitsy's numbers, a private claude.ai artifact draws it, and the metrics widget reads its net profit from a feed cut from the same snapshot.

```mermaid
flowchart LR
  K["~/.config/fitsy/*.env"] --> R["scripts/metrics/refresh.mjs"]
  P["provider APIs, read only"] --> R
  R --> S["~/.config/fitsy/metrics/snapshot.json"]
  S --> A["private claude.ai artifact: dashboard.html + snapshot.json"]
  R --> D["~/.config/fitsy/metrics/data.json"]
  D --> W["private metrics widget"]
```

Keys stay on the Mac.
The snapshot is built field by field from each response.
The script writes no snapshot, widget feed or page if any key it read appears in them, the cost collector's keys included, since cost figures reach the snapshot through `cost-snapshot.json`.

## Open it

- Open the artifact link in any browser signed in to claude.ai, phone included.
  The link is private and is kept in `~/.config/fitsy/metrics/artifact-url`, not in this repository.
- Without claude.ai, open `~/.config/fitsy/metrics/fitsy-metrics.html`, which carries the latest snapshot inside it.
  It loads React from cdnjs, so it needs a network connection.
- If the page finds no snapshot, choose `snapshot.json` with its file button.

The top of the page shows headline numbers for six categories: product, profit and revenue, Meta ads, social, backend with health and costs, and feature flags.
Net profit for the month so far leads the profit and revenue headlines.
Below them each category has a fold with its full metrics; a fold stays closed until opened, and the browser remembers which ones you opened.

The header shows when the snapshot was made and warns once it is more than 26 hours old.
The 7, 28 and 90 day ranges cover complete Los Angeles days, so today is not included.
"Include test users" changes the PostHog numbers only.

## Refresh it

Run this every morning at 7 AM Pacific, from an up-to-date `main`:

1. Run the refresh with the kept `axiom` secret, from one fixed checkout of `main` that the scheduled run owns and updates first, never a task worktree:
   From that checkout's root, run `infinitary-secrets-axi inject --env '{"AXIOM_TOKEN":"axiom","REVENUECAT_CHARTS_KEY":"revenuecat-charts-read-key","OPENROUTER_API_KEY":"openrouter"}' --reason 'Daily read-only Fitsy metrics refresh: queries Axiom for request volume and error rates, RevenueCat for new trials and OpenRouter for credit use this month, no cost' --id fitsy-metrics-refresh -- bash scripts/secrets/metrics-refresh.sh`.
   Inject refuses the whole run when it names a reference that is not kept.
   So add `"META_ADS_TOKEN":"meta-ads-read"` and `"POSTHOG_FLAGS_KEY":"posthog-flags-read-key"` to `--env` only once each is kept in Secrets.
   The wrapper is the fixed file the Always allow covers, so keep the checkout path and the id the same for every run.
   Without `posthog-flags-read-key` (a PostHog personal key with `feature_flag:read` only) the Feature flags section reads Not connected; the query key is refused by the flags endpoint (HTTP 403).
   Without the `axiom` secret the Backend panel reads Not connected, and without `revenuecat-charts-read-key` new trials and cost per trial show a dash.
   Without `openrouter` the cost collector has no OpenRouter read, so OpenRouter's cost reads unknown and net profit lists it as missing.
   Always allowed is set only in Infinitary's own window on the Mac, never from the phone, which offers Only this time and Allow for this task.
   Set each secret the command names to Always allowed there, or each daily refresh asks again.
   It runs the [cost collector](costs.md) first, then writes `snapshot.json`, `data.json`, `history.jsonl` and `fitsy-metrics.html` under `~/.config/fitsy/metrics/`.
   It prints each source's status, the net profit status with its number of gaps, and the cost collector's `ALERT` lines, which name a service and a percentage, and never a key.
   Before the run, refresh the Meta export while there is no `meta-ads-read` token: ask Grok Bot (`ask_grok_bot`) to export Ads Manager in the signed-in Fitsy Chrome profile (Profile 2) to `~/.config/fitsy/meta-ads-export.csv`, then check the file's modified time.
   The export is the ad-level table broken down by day for the last 90 days, with columns Day, Campaign name, Ad name, Delivery, Amount spent, Impressions and Link clicks, plus Campaign delivery when shown.
   It needs no Facebook sign-in, password or passkey, and the reader marks the data older than 36 hours.
   After a subscription renews, or Upstash's monthly invoice arrives, ask Grok Bot to read the new charge from its billing page and update `~/.config/fitsy/cost-billed.json`, described under [Saved charges](#saved-charges).
2. Publish the new snapshot to the same link.
   Copy `snapshot.json` to the session's scratch folder, read the artifact at the saved link, then publish `scripts/metrics/dashboard.html` to that `url` with `files: {"snapshot.json": <the copy>}`.
   For the first publish, omit `url` and save the returned link to `artifact-url`.
3. Publish the new `data.json` to the metrics widget, from the same run, so both show the same period and refresh time.
   The widget's private link is kept in `~/.config/fitsy/metrics/widget-url`; while that file does not exist, skip this step.
   Publish it the way the dashboard is published: copy `data.json` to the session's scratch folder and publish the widget to its saved link with `files: {"data.json": <the copy>}`.
   Never publish `data.json` anywhere public, since it holds Fitsy's revenue and costs.

Point-in-time numbers (MRR, trials, YouTube views, projected cost) have no history at the provider.
Their trends grow from `history.jsonl`, one line for each day the script ran.

## Sources

| Source | Status | How it connects |
|--------|--------|-----------------|
| PostHog | connected | `posthog-query.env`: `POSTHOG_QUERY_KEY`, `POSTHOG_PROJECT_ID`, `POSTHOG_HOST` |
| Feature flags | needs the flags key | PostHog runtime flags (status, rollout) through `POSTHOG_FLAGS_KEY` and the project in `posthog-query.env`; Vercel `FLAG_*` variables through `vercel api` from the checkout's linked project (a plain `true` or `false` shows, anything else reads set); `EXPO_PUBLIC_FLAG_*` defaults from `apps/mobile/eas.json`. Read only, see [rollback](rollback.md) |
| Axiom | needs a query token | `axiom.env`: `AXIOM_READ_TOKEN`, `AXIOM_ORG`; an `AXIOM_TOKEN` environment variable replaces both. The key file's token is refused for queries (HTTP 403) |
| RevenueCat | connected with the charts key, partial without it | `revenuecat.env`: `REVENUECAT_METRICS_READ_KEY`, `REVENUECAT_PROJECT_ID` read the overview and gross revenue for 7, 28 and 90 complete days. New trials need a second key with Charts & metrics read only, the kept `revenuecat-charts-read-key` secret injected as `REVENUECAT_CHARTS_KEY`; the metrics key is refused by charts (HTTP 403). RevenueCat dates revenue and trials by UTC day |
| Sentry | connected | `sentry.env`: `SENTRY_READ_TOKEN`, `SENTRY_ORG` |
| Supabase | connected | `supabase.env`: `SUPABASE_ACCESS_TOKEN`, Management API only, no database query |
| Cost summary | connected | `cost-snapshot.json` from the cost collector. Each service's figure is labelled measured (a provider usage read), billed (a saved charge, with its charge date), estimated (a list price, a pricing rule, free-tier status or a hand-entered figure from `cost-manual.json`) or unknown. Expo EAS is read with `eas account:usage` for the account `eas whoami` names, through the eas CLI's own sign-in; Resend from `resend.env`: `RESEND_USAGE_KEY`, a full-access key, since a sending-only key cannot read usage; Slack from `slack-billing.env`: `SLACK_BILLING_TOKEN`, a token with `team.billing:read` only. Upstash Redis takes its saved charge, because Upstash's billing API does not serve accounts made through Vercel. These four services take no hand-entered figure, so without their read or a saved charge they read unknown. OpenRouter is measured from `GET /api/v1/key` with the kept `openrouter` secret, injected as `OPENROUTER_API_KEY`, the key that reel narration and the model evals spend from. Its figure is that key's credit use this UTC month |
| YouTube @fitsylyfe | partial | The public channel feed, latest 15 uploads with views. Likes, comments and subscribers need a YouTube Data API key |
| Meta ads | partial from a browser export, connected with the API token | Either route fills the same section: spend, impressions, link clicks, CTR, cost per link click and status for 7, 28 and 90 complete Los Angeles days. Clicks are link clicks, and ad spend stays out of the cost summary. **API route:** the kept `meta-ads-read` secret, injected as `META_ADS_TOKEN`, a never-expiring `ads_read` system-user token; Meta's HTTP 400 with code 190 reads as a refused key. **Browser route:** `~/.config/fitsy/meta-ads-export.csv`, an Ads Manager export described below; it shows partial because budgets are not in it. The token wins when both exist |
| Instagram @fitsy.lyfe | not connected | Needs a Meta app token with Instagram insights scopes |
| TikTok @fitsy.lyfe | not connected | Needs a TikTok developer app with `user.info.stats` and `video.list` |
| X @fitsy_lyfe | not connected | Needs an X developer app, which charges per read |
| App Store installs and proceeds | connected with the Sales key | First-time downloads from every source, and Apple proceeds, from the daily Sales summary report, by Pacific Time day. Proceeds are Developer Proceeds times Units for rows of the app or its in-app purchases (Parent Identifier `fitsy-ios-001`), kept per currency; a refund has negative Units and subtracts. `appstoreconnect.env`: `ASC_VENDOR_NUMBER`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, with the key at `~/.appstoreconnect/AuthKey_<ASC_KEY_ID>.p8`. It is a team key with the Sales role only; the release key in `apps/mobile/eas.json` is refused by Sales and Analytics reports (HTTP 403). A day with no sales reads as zero. A day whose report Apple has not made yet (reports for the Americas come by 5 AM Pacific Time) reads as unknown and marks the source partial |

## Net profit

Net profit is what Apple pays out minus every cost, for the month so far: its complete Los Angeles days, from the 1st through yesterday.
The dashboard's Profit and revenue fold and the widget's `data.json` show the same figure, built once in `scripts/metrics/profit.mjs`.
MRR is a run rate, so nothing is subtracted from it.

- Revenue is Apple proceeds, which are after Apple's commission and refunds, from the Sales reports above.
  Proceeds in another currency are listed but not converted, so they leave the figure incomplete.
- Costs are the cost summary's services plus Meta ad spend, which is not in the cost summary, so it counts once.
- Measured usage counts as the provider reports it for the month so far.
- Billed charges, plan prices, list-price estimates and hand-entered figures are monthly amounts and count for the share of the month's days the period covers.
- An annual fee or charge counts as a twelfth a month.
- A service with no read path, a failed read, usage measured before this month, or a charge older than its billing cycle is listed as missing and never counted as zero.
- When a failed cost run leaves a cost file read before yesterday, its measured usage counts as read and the later days are listed as missing.

The status is measured when every part was read from a provider or a saved charge, estimated when a cost is an estimate, and incomplete while anything is missing.
There is no figure on the 1st, before the month has a complete day, or when the proceeds or the cost summary were not read at all.

`data.json` has `version`, `refreshedAt`, `currency` (always `USD`), `period`, then `netProfit` (`usd`, `status`, `gaps`), `revenue` (`usd`, `status`, `source`, `gaps`) and `costs` (`usd`, `measuredUsd`, `billedUsd`, `estimatedUsd`, `status`, `lines`, `missing`, `treatment`).
`period` has `from`, `through`, `days`, `monthDays`, `timeZone` and a `label` that names those days for people.

### Saved charges

Subscriptions with no billing API, such as the Claude and Grok plans, take their cost from the charge itself.
Grok Bot reads each charge from the billing page and keeps it in `~/.config/fitsy/cost-billed.json`, which never goes into the repository.
The file maps an inventory name to its latest charge:

```json
{ "Vercel": { "usd": 20, "chargedOn": "2026-12-01", "cycle": "month", "fitsyShare": 1 } }
```

- `usd` is the amount charged, tax included, and `chargedOn` is its date.
- `cycle` is `month` or `year`, and a yearly charge counts as a twelfth a month.
- `fitsyShare`, from 0 to 1, is the part of the account that serves Fitsy, for an account that also pays for other work; it defaults to 1.

A saved charge replaces a list price, pricing rule or hand-entered figure.
It also fills a provider read that names a paid plan without its price, such as a paid Slack or Resend plan.
It never replaces a provider's spend read.
A monthly charge stays current for 35 days after its date, and a yearly one for 370, so a renewal that was not read yet shows as missing.

## Blended CPI, cost per trial and ROAS

The Meta ads section ends with blended figures for the chosen range:

- Blended CPI is Meta spend divided by every first-time download.
- Cost per trial is Meta spend divided by every new trial.
- Blended ROAS is gross revenue divided by Meta spend.

Blended means downloads, trials and revenue from every source, organic and reels included.
So blended CPI and cost per trial are the least a Meta install or trial can cost, and blended ROAS is the most the ads can be earning.
A figure whose source is missing shows a dash, and the line under it names what that source needs.
A cost over no spend, zero downloads or zero trials also shows a dash.

The App Store Campaign Link for the Meta ads uses the campaign token `meta-ehollywood-traffic`, and the full link is kept in `~/.config/fitsy/meta-campaign-link.txt`.
Installs that come through the link show apart from organic and reels in App Store Connect's App Analytics, under Acquisition, Campaigns.
A campaign appears there only after it has five first-time downloads.
Meta accepts an App Store link as an ad's destination only in an App Installs campaign, and a Traffic campaign refuses it, so the link waits for an App Installs campaign.
Until then, a Traffic ad's installs can still show apart when the ad opens fitsy.org with an allow-listed `?src=` value, such as `meta-p1`, which fitsy.org passes on to its App Store links as the campaign token.

A key file for a source marked "not connected" does nothing until a reader for it is added to `scripts/metrics/sources.mjs`.

Real users, the default, are events from TestFlight and App Store builds whose event and person are not marked `$internal_or_test_user`.
