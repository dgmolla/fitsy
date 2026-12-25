# Feature map

How to drive this app, for E2E flows (`e2e/flows/`) and the agent-driven
verifier (`scripts/sim/sim`). One row per screen: route, how you get there,
and a stable anchor (visible text today; `testID` as they land - the lint
warns on interactive elements without one).

Cold start: `app/index.tsx` redirects by state - fresh install -> `/welcome/problem`;
signed in + entitled (or in trial) -> `/(tabs)/search`; lapsed -> `/welcome/resubscribe`;
signed in without targets -> `/macro-setup`.

| Route | Reached by | Anchor (visible text) | Notes |
|---|---|---|---|
| `/welcome/problem` | fresh install | "Find meals that fit"; login link reads "Have an account? Log in" | animated dish columns; first onboarding screen |
| `/welcome/promise` | legacy links | redirects to location | Retired duplicate introduction |
| `/welcome/goal` | covered area | `goal-performance`, `goal-build_muscle`, `goal-lose_fat` | Goal personalizes the story and assisted targets |
| `/welcome/tried` | goal choice | `tried-meal_prep`, `tried-calorie_apps` | Four prior approaches personalize the response, graph payoff and tour |
| `/welcome/response` | prior approach | `welcome-continue` | First payoff, then the personalized goal graph |
| `/welcome/location-permission` | welcome CTA | `location-use-current`, `location-choose-area`, `location-continue-area` | Saved area becomes the primary action; GPS and manual alternatives remain; actual coverage determines continuation |
| `/welcome/value-abundance` | legacy links only | redirects to goal-payoff | Retired benefits screen |
| `/welcome/value-payoff` | legacy links only | redirects to goal-payoff | Retired middle payoff screen |
| `/welcome/goal-payoff` | response | `goal-progress-graph` | Second payoff; conceptual graph and copy reflect goal and prior approach, then the five questions |
| `/welcome/how-it-works` | confirmed meal targets | `nutrition-source-published`, `nutrition-source-estimated` | Source transparency and portion uncertainty before discovery |
| `/welcome/target-setup`, `/welcome/macros-intro` | legacy links only | redirect to height | Retired target choice and macro help; manual target entry is no longer offered in onboarding |
| `/welcome/height`, `/welcome/weight`, `/welcome/age`, `/welcome/sex`, `/welcome/activity` | fitness payoff | `welcome-continue` | Profile questions, each skippable; everyone takes them |
| `/welcome/tuning` | profile questions | `meal-target-calories` | Estimated per-meal targets, editable; goal and edits persist |
| `/welcome/preview` | nutrition trust | `preview-pick-1`, `preview-guide` | Real search, restaurant photos, three visible picks and guided tour; locked menus and extra results open plans |
| `/welcome/trial` | account creation with selected preview | `trial-offer-note` | Free trial introduction only with live eligibility; other offers route directly to payment |
| `/welcome/trial-reminder` | trial introduction | `trial-reminder-allow`, `trial-reminder-skip` | Name the schedulable default plan; optional OS permission; schedule only after verified trial purchase |
| `/welcome/payment` | reminder screen or locked action | `paywall-plan-yearly` | Live plans; fresh preview Back retains search and targets; cold/owned/spent checkout exits; explicit decline resets the stack |
| `/welcome/notification-permission` | legacy links | `notification-allow`, `notification-skip` | Remind me directly asks OS permission; no choices; then selected meal |
| `/auth/login` | "Have an account? Log in" link on the problem screen (router.push, no intermediate screen) | "Welcome back", "Continue with Apple" | Apple/Google/email in one screen; an account the sign-in creates here starts onboarding at location |
| `/welcome/signin` | locked preview action | `signup-selected-restaurant`, `signup-apple`, `signup-google` | Selected restaurant/search/targets remain visible; authenticated onboarding continues to trial introduction; a new account first sees Apple's tracking prompt ("Fitsy uses this to measure and improve its ads on Instagram.") when the answer is still undecided, never an existing account or the out-of-area path; the answer sets Meta's SDK flag and RevenueCat's identifiers for Meta ad measurement |
| `/auth/reviewer` | App Store review deep link | - | demo access |
| `/macro-setup` | signed in, no targets | `macro-setup-save`, `macro-setup-skip` | daily target editor; assisted-targets flow covers render, Save and Skip |
| `/(tabs)/search` | cold start when entitled; tab bar | "Search restaurants or dishes" | same discovery component as preview; tabs require entitlement; hard paywall after decline by default |
| `/(tabs)/saved` | tab bar | - | saved restaurants/items |
| `/(tabs)/profile` | tab bar | "About you" | per-meal targets, profile fact rows, legacy macro-target recovery, Help rows (feedback, privacy, terms, support), log out and account deletion; notification/widget management stays in iOS Settings and the Home Screen |
| `/restaurant/[id]` | tapping a search result | restaurant name | menu + macro detail |
| `/welcome/leave-review` | legacy links only | redirects to permission/out-of-area | no rating prompt in onboarding |
| `/welcome/resubscribe` | cold start when lapsed | - | win-back screen with bundled sample search card |
| out-of-area state | search preview returns 0 nearby | "Keep me posted" (inline on the search screen, not a separate route) | LA-only launch teaser; `/welcome/out-of-area` also exists in the onboarding flow |
| `/widget` | WidgetKit empty/locked state deep links | `widget-step-1`, `widget-unlock` | Setup guidance and existing paywall routing; add and manage the widget from the Home Screen |
| `/feedback-board` | profile | - | feedback list |

Known flake: first cold start after install animates for ~2s before "continue"
is tappable - flows use extended waits on that screen.

E2E uses the identified local build produced by `scripts/sim/product-flow.mjs`:
embedded Release for normal app flows, or signed Debug with its owned Metro for
RevenueCat Test Store. Both use dev services; fresh-account runs explicitly reset
the disposable simulator keychain. See `docs/engineering/devops/shipping.md` for
the blocking evidence procedure. A normal dev-client launcher is not this build.

Use `npm run verify:sim-plan` to inspect the affected-screen flow selection and its reason.
Use `npm run verify:product-plan` for the required final journeys and MCP categories; local and shipping callers share the mapping and omission reasons.
The plan also names render smoke checkpoints for proven screen-local copy/style edits; shared UI and app shell changes require the full suite.
Simulator runs locally on the maintainer Mac via the sim-review poller, which posts the Simulator status; merges wait for it when scope is not none.
