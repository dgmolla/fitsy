# Backlog

Cross-cutting tasks that span multiple domains.

- [ ] **Merchant dashboard** — Restaurants officially onboard to provide verified nutrition data (overrides LLM estimates, shows a trust badge) and optionally advertise / promoted placement — the first non-subscription revenue line. Claim/verification via the planned phone-column + `matchRestaurant()` dedupe key; needs a macro provenance/source tier (data-model prereq) + UGC/merchant tables. Spec: `docs/product/specs/merchant-dashboard.md`. #frontend #backend #growth #post-launch
- [ ] **AI macro source disclosure** — In restaurant detail screen, distinguish menu items with AI-estimated macros from those sourced from published nutrition data. Show a subtle indicator (e.g., confidence range or source badge) only on items where `MacroEstimate.source = "haiku"`. Do not label all items — chains with verified published data should appear clean. #frontend #backend
- [ ] **Trademark**: File USPTO for "Fitsy". Search availability, submit application, track status.
- [ ] **Community feedback forum** — Public in-app forum with upvotes, comments, "Founder's Voice" badge. Spec: `docs/product/specs/community-feedback-forum.md` #frontend #backend
- [ ] **Design token system** — Add spacing scale (xs/sm/md/lg/xl) + `Stack`/`Row` layout components to theme. Replace hardcoded pixel values across all screens. #frontend
- [ ] **HealthKit integration** — Read daily macro budget + logged meals, write meal entries on restaurant pick. HealthKit is the hub — indirect sync covers MFP/Lose It/etc. Use `expo-health-kit`. Enables "remaining budget" ranking in search results. #frontend #backend
- [ ] **Meal tweak suggestions** — AI suggestions to tweak a meal to better hit the user's macro targets (e.g. "swap fries → side salad: −38g carbs, fits your cut"). Reuses the Haiku estimation pipeline; candidate `pro`-entitlement premium feature. Spec: `docs/product/specs/meal-tweak-suggestions.md`. #frontend #backend
- **Shared API quotas and trusted IPs**: Follow [GitHub #573](https://github.com/dgmolla/fitsy/issues/573) and the [maintained contract](../docs/engineering/backend/api-rate-limits.md).
  The historical SDK, fail-open and unauthenticated-data proposal is superseded by the issue's shared Redis, fail-closed and existing-auth contract.
- [ ] **Cloudflare WAF in front of API** — Bot/scraper detection at the edge before requests hit our origin. Cloudflare free tier covers basic rules. Pairs with rate limiter — limiter handles authenticated abusers, WAF handles obvious bots. ~1 day. #devops #security
- [ ] **Verify runner: summarize failing suites** - Full failed-check stderr is retained, preserving earlier workspace failures when later suites pass.
  Add a compact summary of each workspace's FAIL lines to make long CI logs easier to scan (incidents #258 and #304; earlier diagnostic gap in PR #269). #devops
- [ ] **Prisma drift check in verify** - `prisma migrate diff --from-migrations --to-schema-datamodel --exit-code` at layer 1 beside `migration-safety`. Known deliberate drift today: the functional index `User_email_lower_idx` (ledger opt-out lookup) that Prisma cannot express, and `legacyConsent` DB default true until the contraction migration on the lifecycle PR lands; the check needs an allowlist for the index. #devops
- [ ] **Structural check: cron routes are guarded** - every path in `vercel.json` `crons` must resolve to a route file that checks the `CRON_SECRET` bearer; fail the build otherwise. #devops
- [ ] **Structural check: no download CTA before launch** - landing pages under `apps/api/app/(landing)` must not render App Store / "Download" copy while `LAUNCH_DATE_ISO` (`apps/api/lib/launch.ts`) is in the future; the waitlist CTA replaced it in #256. #devops
- [ ] **Reconcile `docs/engineering/devops/costs.md`** - it says Vercel Hobby, but `maxDuration = 300` on the send routes was accepted by preview and prod builds (Pro limits); record the actual plan and the cron/function budget. #devops
- [ ] **Drop legacy `_marketing_send`** - contraction migration once the ledger-backed weekly cron has run in production (ledger migration `20260908100000` copied it into `MarketingSend`). Operator note: the launch-day cron fires on its own from `LAUNCH_DATE_ISO` (`apps/api/lib/launch.ts`) at 16:30 UTC (`apps/api/app/api/internal/waitlist/launch-day`); dry-run it before the date moves with `?dryRun=1`. #backend

## Post-launch

- [ ] **Check-in + Local Legend (gamified engagement)** — Users check in with meals they tried, upload photos, and rate macro accuracy + taste/value. Per-neighborhood "Local Legend" leaderboard (bucketed by the pipeline's H3 `homeHex`) rewards top contributors to drive participation density (UGC flywheel: more check-ins → better macro accuracy + social proof → better discovery). Needs UGC tables (data-model prereq). Spec: `docs/product/specs/check-in-local-legend.md`. Pairs with the GTM UGC playbook (`docs/gtm/`) and the community feedback forum ticket. #frontend #backend #growth #post-launch

---

## Archive

Done or descoped. Kept for context, do not work.

- [x] **GPS location** — Shipped: `expo-location` via `lib/useLocation.ts`, permission screen at `welcome/location-permission.tsx`, wired into `search.tsx`. MVP ships Silver Lake/LA seed data. @archived(2026-06-12)
- [x] **LLC formation & operational migration** — Northwest $39 filed 2026-04-20; spec at `docs/product/specs/llc-formation.md`. EIN, Mercury, infra billing migration, FinCEN BOI tracked separately. @archived(2026-05-02)
- [x] **CLI-first tooling** — Supabase (DB/auth), Vercel (deploy), Stripe (subs) locked in; agent workflows use the CLIs. @archived(2026-05-02)
- [x] **EAS Build → TestFlight** — Tracked as `S-207` in `sprints/sprint-12.md`. @archived(2026-05-02)
- [x] **S-58 Recruit first 10 TestFlight testers** — Split into `S-208` (Round 1) + `S-211` (Round 2) in `sprints/sprint-12.md`. @archived(2026-05-02)
- [x] **SEO optimization** — Web restaurant + menu-item pages with structured data + sitemap shipped (`bb5d59c`). @archived(2026-05-02)
- [x] **Search restaurant detail** — Shipped sprint-3 (`S-19`); detail screen wired to search results with full menu + per-item macros. @archived(2026-05-02)
- [x] **Schema hygiene** — Subsequent migrations (cascade onDelete on user-owned tables, enums for `GoalType`/`ConfidenceLevel`/`SavedItemType`, `@@unique` constraints, `priceLevel`/`activityLevel`/`goal` cleanup) closed out the audit's intent; SavedItem model shifted to `menuItemId` so the original `@@unique([userId, restaurantId])` line is N/A. @archived(2026-05-02)
- [x] **Supabase upgrade to Pro** — Upgraded; capacity headroom restored. @archived(2026-05-02)
- [x] **Web `/restaurants` page perf** — Indexed PK lookup for SEO pages + pagination on `/restaurants` shipped (`d3aa339`). @archived(2026-05-02)
- [x] **RLS policies (Option A — non-load-bearing)** — Descoped per `S-205`; API uses `service_role` (bypasses RLS) and default-deny already blocks the anon-key backdoor. Applying the drafted policies would *open* anon reads on Restaurant/MenuItem/MacroEstimate. Migration parked at `docs/engineering/backend/rls-policies-parked.sql`. RLS guardrails (block careless permissive policies) live as `S-219` in sprint-12. @archived(2026-05-02)
- [x] **Audit `/api/restaurants/stats`** — Audited 2026-05-02 at `apps/api/app/api/restaurants/stats/route.ts`. Aggregate-only response (`{ totalDishes, indiePercent }` — counts + percentage, no IDs/names/per-row data). Public is intentional (onboarding data-scale screen via `lib/useStats.ts`). Edge-cached `s-maxage=3600, stale-while-revalidate=86400`, so most hits never reach origin. No auth/rate-limit needed. Perf wart (`macroEstimates: { some: {} }` correlated subquery) is already covered by `S-220` in sprint-12. @archived(2026-05-02)
