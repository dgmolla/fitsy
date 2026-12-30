// Provider readers for the cost collector (#994). Each reader is read-only (GET, plus the POST that trades Google's signed assertion
// for a token), returns plain numbers, and never returns or logs its key. Keys come from ~/.config/fitsy/*.env files, or
// google-monitoring.json for Google, created for this purpose (chmod 600), or for a kept secret from the environment the metrics
// refresh injects; a missing key means the reader is simply not registered and the service shows as "manual/unknown".
import { execFileSync } from 'node:child_process';
import { sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function keyFromEnvFile(file, name) {
  if (!existsSync(file)) return null;
  const value = new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(file, 'utf8'))?.[1]?.trim().replace(/^["']|["']$/g, '');
  return value || null;
}

const money = value => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

// Month-to-date spend projected to the month's end: the daily average over the UTC days so far, today counted as a whole day.
const monthEnd = (spendUsd, at) => {
  const daysInMonth = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
  return money((spendUsd / Math.max(1, at.getUTCDate()) * daysInMonth).toFixed(2));
};

// PostHog: GET /api/billing/ with a personal key scoped to Billing: Read. Spend is this period's amount after discount; the
// quota is the free tier of events (a paid plan has no hard events limit), so the percent shows how far past or inside it we are.
export function posthogReader({ key, fetchImpl = fetch, host = 'https://us.posthog.com' }) {
  return async () => {
    const response = await fetchImpl(`${host}/api/billing/`, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`posthog billing read failed (HTTP ${response.status})`);
    const body = await response.json();
    const events = body.usage_summary?.events ?? {};
    return {
      used: Number.isFinite(events.usage) ? events.usage : null,
      limit: Number.isFinite(events.free_tier_units) && events.free_tier_units > 0 ? events.free_tier_units : null,
      unit: 'events (free tier)',
      spendUsd: money(body.current_total_amount_usd_after_discount ?? body.current_total_amount_usd),
      projectedSpendUsd: money(body.projected_total_amount_usd_after_discount ?? body.projected_total_amount_usd),
      note: `plan ${typeof body.billing_plan === 'string' ? body.billing_plan : 'unknown'}`,
    };
  };
}

// Anthropic: GET /v1/organizations/cost_report with an Admin key (reads only). Amounts are decimal strings in cents ("123.45"
// is $1.2345). Spend is the month to date; the projection is that daily average over the month's length.
export function anthropicReader({ key, fetchImpl = fetch, now = () => new Date(), host = 'https://api.anthropic.com' }) {
  return async () => {
    const at = now();
    const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
    let cents = 0;
    let page = null;
    for (let requests = 0; requests < 5; requests += 1) {
      const url = `${host}/v1/organizations/cost_report?starting_at=${start.toISOString().replace('.000Z', 'Z')}&limit=31${page ? `&page=${encodeURIComponent(page)}` : ''}`;
      const response = await fetchImpl(url, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, redirect: 'error' });
      if (!response.ok) throw new Error(`anthropic cost read failed (HTTP ${response.status})`);
      const body = await response.json();
      for (const bucket of body.data ?? []) for (const row of bucket.results ?? []) cents += Number(row.amount) || 0;
      if (!body.has_more || !body.next_page) break;
      page = body.next_page;
    }
    const spend = money((cents / 100).toFixed(2));
    return { used: null, limit: null, unit: 'usd', spendUsd: spend, projectedSpendUsd: monthEnd(cents / 100, at), note: 'month to date, usage based' };
  };
}

// OpenRouter: GET /api/v1/key with the kept key that reel narration and the model evals spend from. OpenRouter has no read-only
// key, so this reader only ever reads. usage_monthly is that key's credit use in the current UTC month: the key's spend, not the
// account's, and without BYOK inference, which the model's own provider bills.
export function openrouterReader({ key, fetchImpl = fetch, now = () => new Date(), host = 'https://openrouter.ai' }) {
  return async () => {
    const response = await fetchImpl(`${host}/api/v1/key`, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`openrouter key read failed (HTTP ${response.status})`);
    const spend = (await response.json()).data?.usage_monthly;
    if (!Number.isFinite(spend)) throw new Error('openrouter key read has no monthly usage');
    return { used: null, limit: null, unit: 'usd', spendUsd: money(spend.toFixed(2)), projectedSpendUsd: monthEnd(spend, now()), note: "month to date, this key's credit use" };
  };
}

// Supabase: the Management API exposes no billing or org usage (probed: organizations 403, billing/usage 404), so this reader gives
// the live signal only: recent API requests across the account's projects, plus project health. Spend stays a hand-entered figure.
export function supabaseReader({ key, fetchImpl = fetch, host = 'https://api.supabase.com' }) {
  const get = async path => {
    const response = await fetchImpl(`${host}${path}`, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`supabase read failed (HTTP ${response.status})`);
    return response.json();
  };
  return async () => {
    const projects = await get('/v1/projects');
    let requests = 0;
    for (const project of projects) requests += Number((await get(`/v1/projects/${project.ref}/analytics/endpoints/usage.api-requests-count`)).result?.[0]?.count) || 0;
    const unhealthy = projects.filter(project => project.status !== 'ACTIVE_HEALTHY').map(project => project.name);
    return { used: requests, limit: null, unit: 'API requests (recent)', spendUsd: null, projectedSpendUsd: null, note: unhealthy.length ? `not healthy: ${unhealthy.join(', ')}` : `${projects.length} projects healthy` };
  };
}

// A provider's own command-line tool, run with the sign-in it keeps, so no key passes through this script. stdin is closed so a
// tool that would prompt fails instead of waiting, and its stderr (update notices, progress) is dropped.
const runCli = (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 });

// Vercel: the billing endpoints are not available to this team, but the team record carries its plan. The spend is the plan's published
// list price per seat (Pro is $20 per seat per month, https://vercel.com/pricing) times an assumed single seat: an estimate, labelled so.
const VERCEL_LIST_PRICE_USD = { hobby: 0, pro: 20 };
export function vercelPlanReader({ run = runCli } = {}) {
  return async () => {
    const body = JSON.parse(run('vercel', 'api', '/v2/teams'));
    const plan = body.teams?.[0]?.billing?.plan;
    if (typeof plan !== 'string') throw new Error('vercel team plan not readable');
    const price = VERCEL_LIST_PRICE_USD[plan];
    return {
      used: null, limit: null, unit: null, spendUsd: price ?? null, projectedSpendUsd: price ?? null, estimate: 'list price',
      note: price === undefined ? `plan ${plan}: no list price recorded, manual` : `plan ${plan}, list price (est.) $${price}/seat/month x 1 seat, vercel.com/pricing`,
    };
  };
}

// RevenueCat: GET /v2/projects/{id}/metrics/overview with a key scoped to the overview metrics only. RevenueCat is free until $2,500 of
// monthly tracked revenue and then 1 percent of it (https://www.revenuecat.com/pricing), so usage is the trailing 28-day revenue against
// that threshold and the spend is the 1 percent above it, an estimate.
const REVENUECAT_FREE_REVENUE_USD = 2500;
export function revenuecatReader({ key, projectId, fetchImpl = fetch, host = 'https://api.revenuecat.com' }) {
  return async () => {
    const response = await fetchImpl(`${host}/v2/projects/${encodeURIComponent(projectId)}/metrics/overview`, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`revenuecat metrics read failed (HTTP ${response.status})`);
    const body = await response.json();
    const revenue = (body.metrics ?? []).find(metric => metric.id === 'revenue')?.value;
    if (!Number.isFinite(revenue)) throw new Error('revenuecat overview has no revenue metric');
    const spend = Math.round(Math.max(0, revenue - REVENUECAT_FREE_REVENUE_USD) * 0.01 * 100) / 100;
    return { used: revenue, limit: REVENUECAT_FREE_REVENUE_USD, unit: 'USD revenue, last 28 days', spendUsd: spend, projectedSpendUsd: spend, note: '1% above $2,500, estimate', estimate: 'pricing' };
  };
}

// Sentry: GET /api/0/organizations/{org}/stats_v2/ with a personal token scoped to org:read only. Usage is the accepted error events over
// the last 30 days against the Developer plan's 5,000 errors per month. The plan price is not readable with this scope, so spend stays
// blank and the inventory estimate supplies it.
const SENTRY_DEVELOPER_ERRORS = 5000;
export function sentryReader({ key, org, fetchImpl = fetch, host = 'https://sentry.io' }) {
  return async () => {
    const url = `${host}/api/0/organizations/${encodeURIComponent(org)}/stats_v2/?field=${encodeURIComponent('sum(quantity)')}&category=error&interval=1d&statsPeriod=30d&groupBy=outcome`;
    const response = await fetchImpl(url, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`sentry stats read failed (HTTP ${response.status})`);
    const body = await response.json();
    const accepted = (body.groups ?? []).find(group => group.by?.outcome === 'accepted')?.totals?.['sum(quantity)'];
    const used = Number.isFinite(accepted) ? accepted : 0;
    return { used, limit: SENTRY_DEVELOPER_ERRORS, unit: 'errors, last 30 days (Developer limit)', spendUsd: null, projectedSpendUsd: null, note: 'accepted error events' };
  };
}

// Firecrawl: GET /v2/team/credit-usage with the app's own key (read-only endpoint). Used is the plan credits minus the remaining ones.
export function firecrawlReader({ key, fetchImpl = fetch, host = 'https://api.firecrawl.dev' }) {
  return async () => {
    const response = await fetchImpl(`${host}/v2/team/credit-usage`, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`firecrawl credit read failed (HTTP ${response.status})`);
    const data = (await response.json()).data ?? {};
    if (!Number.isFinite(data.planCredits) || !Number.isFinite(data.remainingCredits)) throw new Error('firecrawl credit usage has no plan credits');
    return { used: data.planCredits - data.remainingCredits, limit: data.planCredits, unit: 'credits this period', spendUsd: null, projectedSpendUsd: null, note: 'plan price not exposed by the API' };
  };
}

const cents = value => Math.round(value * 100) / 100;

// Brave Search: GET /admin/v1/usage with an admin key scoped to usage:read only, which cannot run searches. A 1mo bucket is the billed
// total for the UTC calendar month. The Search plan costs $5 per 1,000 requests after a free $5 credit each month
// (https://api-dashboard.search.brave.com/documentation/pricing); usage on any other plan has no price here, so spend stays blank.
const BRAVE_SEARCH = { plan: 'Search', usdPerRequest: 0.005, monthlyCreditUsd: 5 };
export function braveUsageReader({ key, fetchImpl = fetch, now = () => new Date(), host = 'https://api.search.brave.com' }) {
  return async () => {
    const at = now();
    const start = `${at.toISOString().slice(0, 8)}01T00:00:00Z`;
    const rows = [];
    let found = false;
    let page = null;
    // A page may end early when it holds many rows, so every page is read and this month's rows are summed across them; one that
    // never ends fails the read rather than counting part of the month.
    for (let pages = 0; ; pages += 1) {
      if (pages === 5) throw new Error('brave usage returned more than five pages');
      const url = `${host}/admin/v1/usage?starting_at=${start}&bucket_width=1mo&group_by=plan_id&limit=1${page ? `&page=${encodeURIComponent(page)}` : ''}`;
      const response = await fetchImpl(url, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
      if (!response.ok) throw new Error(`brave usage read failed (HTTP ${response.status})`);
      const body = await response.json();
      for (const bucket of body.data ?? []) {
        if (bucket.starting_at !== start) continue;
        found = true;
        // Each page names only the plans its own rows use.
        for (const row of bucket.results ?? []) rows.push({ ...row, plan: body.plans?.[row.plan_id]?.name });
      }
      if (!body.has_more || !body.next_page) break;
      page = body.next_page;
    }
    if (!found) throw new Error('brave usage has no bucket for this month');
    let requests = 0;
    const unpriced = new Set();
    for (const row of rows) {
      const { plan } = row;
      if (plan === BRAVE_SEARCH.plan && Number.isFinite(row.requests)) requests += row.requests;
      else if ([row.requests, row.queries, row.input_tokens, row.output_tokens].some(value => value > 0)) unpriced.add(typeof plan === 'string' ? plan.slice(0, 30) : 'an unnamed plan');
    }
    const price = count => cents(Math.max(0, count * BRAVE_SEARCH.usdPerRequest - BRAVE_SEARCH.monthlyCreditUsd));
    const daysInMonth = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
    if (unpriced.size) {
      return { used: requests, limit: null, unit: 'Search requests this month', spendUsd: null, projectedSpendUsd: null, note: `usage on ${[...unpriced].join(', ')} has no price here, so spend is not counted` };
    }
    return {
      used: requests, limit: null, unit: 'Search requests this month', spendUsd: price(requests), projectedSpendUsd: price(requests / at.getUTCDate() * daysInMonth),
      note: `since ${start.slice(0, 10)} UTC; $5 per 1K requests after the free $5 monthly credit`,
    };
  };
}

// Expo EAS: `eas account:usage <account> --json` through the sign-in the eas CLI keeps. Usage is this billing period's builds against
// the plan's included builds. The spend is Expo's own estimate of the period's bill, the plan's recurring price plus any overage so far.
// The CLI leaves null fields out of its JSON, so an absent build limit reads as no limit.
// --json runs the command non-interactively, and then it refuses to run without an account name, so the name comes from `eas whoami`,
// whose first line is the signed-in username. app.config.ts sets no owner, so Expo keeps Fitsy under that user's personal account; a
// project moved to an organization would need that organization's name here instead.
export function expoUsageReader({ run = runCli } = {}) {
  return async () => {
    const account = run('eas', 'whoami').split('\n')[0].trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(account)) throw new Error('eas whoami named no account');
    const body = JSON.parse(run('eas', 'account:usage', account, '--json'));
    const totalCents = body.billing?.estimated?.totalCents;
    if (!Number.isFinite(totalCents)) throw new Error('expo usage has no estimated bill');
    const builds = body.builds?.plan ?? {};
    const period = body.account?.billingPeriod ?? {};
    const day = value => (typeof value === 'string' ? value.slice(0, 10) : '?');
    const spend = money((totalCents / 100).toFixed(2));
    return {
      used: money(builds.used), limit: money(builds.limit), unit: 'builds this billing period', spendUsd: spend, projectedSpendUsd: spend,
      note: `plan ${typeof body.account?.plan === 'string' ? body.account.plan : 'unknown'}, bill so far for ${day(period.start)} to ${day(period.end)}`,
    };
  };
}

// Google Places: the request count Cloud Monitoring keeps for places.googleapis.com, read with a service account whose only role is
// Monitoring Viewer. Google bills successful requests only, and each SKU's free cap spans the billing account and resets at midnight
// Pacific Time on the 1st (https://developers.google.com/maps/billing-and-pricing/sku-details/places). Prices are the global list at
// https://developers.google.com/maps/billing-and-pricing/pricing for the field mask in apps/api/services/googlePlacesPhoto.ts:
// places.location and places.photos make each Text Search a Text Search Pro request. A method without a price leaves spend blank.
const PLACES_SKUS = {
  'google.maps.places.v1.Places.SearchText': { name: 'Text Search Pro', freeRequests: 5000, usdPerRequest: 0.032 },
  'google.maps.places.v1.Places.GetPhotoMedia': { name: 'Place Details Photos', freeRequests: 1000, usdPerRequest: 0.007 },
};
// The token URL is fixed rather than read from the key file, so a signed assertion only ever goes to Google.
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const PACIFIC = 'America/Los_Angeles';
const pacificParts = date => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' })
  .formatToParts(date).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));

/** Midnight Pacific Time on the 1st of the Pacific month `at` falls in: 08:00 UTC, or 07:00 UTC under daylight saving time. */
export function pacificMonthStart(at) {
  const { year, month } = pacificParts(at);
  return [7, 8].map(hours => new Date(Date.UTC(year, month - 1, 1, hours))).find(start => pacificParts(start).hour === 0);
}

async function googleAccessToken(credentials, fetchImpl, at) {
  const issued = Math.floor(at.getTime() / 1000);
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: credentials.client_email, scope: 'https://www.googleapis.com/auth/monitoring.read', aud: GOOGLE_TOKEN_URL, iat: issued, exp: issued + 600 })}`;
  const assertion = `${unsigned}.${sign('sha256', Buffer.from(unsigned), credentials.private_key).toString('base64url')}`;
  const response = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'error',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  if (!response.ok) throw new Error(`google token request failed (HTTP ${response.status})`);
  const token = (await response.json()).access_token;
  if (typeof token !== 'string' || !token) throw new Error('google token response has no access token');
  return token;
}

export function googlePlacesReader({ credentials, fetchImpl = fetch, now = () => new Date(), host = 'https://monitoring.googleapis.com' }) {
  return async () => {
    if (typeof credentials?.client_email !== 'string' || typeof credentials.private_key !== 'string' || typeof credentials.project_id !== 'string') {
      throw new Error('google-monitoring.json is not a service account key');
    }
    const at = now();
    const start = pacificMonthStart(at);
    const token = await googleAccessToken(credentials, fetchImpl, at);
    // One alignment period over the month so far sums each series into one point; Monitoring needs a period of at least 60 seconds.
    const query = new URLSearchParams({
      filter: 'metric.type="serviceruntime.googleapis.com/api/request_count" AND resource.type="consumed_api" AND resource.labels.service="places.googleapis.com"',
      'interval.startTime': start.toISOString(), 'interval.endTime': at.toISOString(),
      'aggregation.alignmentPeriod': `${Math.max(60, Math.ceil((at - start) / 1000))}s`, 'aggregation.perSeriesAligner': 'ALIGN_SUM',
    });
    const response = await fetchImpl(`${host}/v3/projects/${encodeURIComponent(credentials.project_id)}/timeSeries?${query}`, { headers: { authorization: `Bearer ${token}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`google monitoring read failed (HTTP ${response.status})`);
    const body = await response.json();
    if (body.nextPageToken) throw new Error('google monitoring returned more than one page');
    const requests = {};
    for (const series of body.timeSeries ?? []) {
      if (series.metric?.labels?.response_code_class !== '2xx') continue;
      const method = String(series.resource?.labels?.method ?? 'an unnamed method');
      for (const point of series.points ?? []) requests[method] = (requests[method] ?? 0) + (Number(point.value?.int64Value) || 0);
    }
    const used = Object.entries(requests).filter(([, count]) => count > 0);
    const total = used.reduce((sum, [, count]) => sum + count, 0);
    const unpriced = used.filter(([method]) => !PLACES_SKUS[method]).map(([method]) => method.split('.').pop().slice(0, 40));
    if (unpriced.length) {
      return { used: total, limit: null, unit: 'successful requests this month', spendUsd: null, projectedSpendUsd: null, note: `${unpriced.join(', ')} has no price here, so spend is not counted` };
    }
    const { year, month, day } = pacificParts(at);
    const scale = new Date(Date.UTC(year, month, 0)).getUTCDate() / day;
    const price = factor => cents(used.reduce((sum, [method, count]) => sum + Math.max(0, count * factor - PLACES_SKUS[method].freeRequests) * PLACES_SKUS[method].usdPerRequest, 0));
    const counts = used.map(([method, count]) => `${PLACES_SKUS[method].name} ${count} (${PLACES_SKUS[method].freeRequests} free)`);
    return {
      used: total, limit: null, unit: 'successful requests this month', spendUsd: price(1), projectedSpendUsd: price(scale),
      note: `${counts.length ? counts.join(', ') : 'no requests'} since the 1st, Pacific Time`,
    };
  };
}

// Resend: GET /usage with a full-access key, the only kind that reads usage (a Resend key is full access or sending only). Usage is
// this calendar month's emails against the plan's monthly quota. The daily email cap and the segment cap exist only on the free plans
// (each reads null once a sending or contacts subscription is active), so both present means $0. A paid plan's price is not in the
// reply, so its spend stays blank for a saved charge to fill.
export function resendUsageReader({ key, fetchImpl = fetch, host = 'https://api.resend.com' }) {
  return async () => {
    const response = await fetchImpl(`${host}/usage`, { headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`resend usage read failed (HTTP ${response.status})`);
    const body = await response.json();
    const monthly = body.emails?.monthly ?? {};
    if (!Number.isFinite(monthly.used) || !Number.isFinite(monthly.limit)) throw new Error('resend usage has no monthly email quota');
    const free = Number.isFinite(body.emails?.daily?.limit) && Number.isFinite(body.segments?.limit);
    return {
      used: monthly.used, limit: monthly.limit, unit: 'emails this month', spendUsd: free ? 0 : null, projectedSpendUsd: free ? 0 : null,
      note: free ? 'free plans: daily and segment caps present' : 'paid plan: price not in the usage reply',
    };
  };
}

/** The service account key Google Places usage is read with: null without google-monitoring.json, an empty object if it is not JSON. */
export function googleCredentials(dir) {
  const file = resolve(dir, 'google-monitoring.json');
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; }
}

// Slack: POST team.billing.info with a token holding only team.billing:read. The reply names the plan and nothing else, so the free
// plan is $0 and a paid plan's per-seat price stays blank for a saved charge to fill. Slack answers HTTP 200 with ok false on a
// refused token, so `ok` is the result. The docs list `free` for the free plan, but a free workspace answers with an empty plan.
const SLACK_PLANS = { std: 'Pro', plus: 'Business+', enterprise: 'Enterprise', compliance: 'Enterprise Compliance' };
export function slackPlanReader({ key, fetchImpl = fetch, host = 'https://slack.com' }) {
  return async () => {
    const response = await fetchImpl(`${host}/api/team.billing.info`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, redirect: 'error' });
    if (!response.ok) throw new Error(`slack billing read failed (HTTP ${response.status})`);
    const body = await response.json();
    if (body.ok !== true || typeof body.plan !== 'string') throw new Error(`slack billing read failed (${/^[a-z_]{1,40}$/.test(body.error ?? '') ? body.error : 'no plan'})`);
    const free = body.plan === 'free' || body.plan === '';
    return {
      used: null, limit: null, unit: null, spendUsd: free ? 0 : null, projectedSpendUsd: free ? 0 : null,
      note: free ? 'plan free' : `plan ${SLACK_PLANS[body.plan] ?? 'paid'}: per-seat price not in the reply`,
    };
  };
}

// The key each reader below reads, by key file and variable. Project ids and org names are not secret and stay out.
const COST_KEYS = {
  posthog: ['posthog-read.env', 'POSTHOG_READ_KEY'], anthropic: ['anthropic.env', 'ANTHROPIC_ADMIN_KEY'],
  supabase: ['supabase.env', 'SUPABASE_ACCESS_TOKEN'], revenuecat: ['revenuecat.env', 'REVENUECAT_METRICS_READ_KEY'],
  sentry: ['sentry.env', 'SENTRY_READ_TOKEN'], firecrawl: ['firecrawl.env', 'FIRECRAWL_API_KEY'], brave: ['brave-admin.env', 'BRAVE_ADMIN_KEY'],
  resend: ['resend.env', 'RESEND_USAGE_KEY'], slack: ['slack-billing.env', 'SLACK_BILLING_TOKEN'],
};
const costKey = (dir, id) => keyFromEnvFile(resolve(dir, COST_KEYS[id][0]), COST_KEYS[id][1]);

/** Every key value the cost readers read, so a file built from their figures can be checked against each one. */
export function costKeys({ home = process.env.HOME, env = {} } = {}) {
  const dir = resolve(home, '.config/fitsy');
  const google = googleCredentials(dir);
  // A private key reaches a JSON file with its line breaks escaped, so each long line of it is checked; short ones could match by chance.
  const googleKey = typeof google?.private_key === 'string' ? google.private_key.split('\n').map(line => line.trim()).filter(line => line.length >= 40 && !line.startsWith('-----')) : [];
  return [...Object.keys(COST_KEYS).map(id => costKey(dir, id)), ...googleKey, env.OPENROUTER_API_KEY].filter(Boolean);
}

export function defaultReaders({ home = process.env.HOME, env = {}, fetchImpl = fetch } = {}) {
  const dir = resolve(home, '.config/fitsy');
  const readers = {};
  const posthogKey = costKey(dir, 'posthog');
  if (posthogKey) readers.PostHog = posthogReader({ key: posthogKey, fetchImpl });
  const anthropicKey = costKey(dir, 'anthropic');
  if (anthropicKey) readers['Anthropic API'] = anthropicReader({ key: anthropicKey, fetchImpl });
  const supabaseKey = costKey(dir, 'supabase');
  if (supabaseKey) readers.Supabase = supabaseReader({ key: supabaseKey, fetchImpl });
  const revenuecatKey = costKey(dir, 'revenuecat');
  const revenuecatProject = keyFromEnvFile(resolve(dir, 'revenuecat.env'), 'REVENUECAT_PROJECT_ID');
  if (revenuecatKey && revenuecatProject) readers.RevenueCat = revenuecatReader({ key: revenuecatKey, projectId: revenuecatProject, fetchImpl });
  const sentryToken = costKey(dir, 'sentry');
  const sentryOrg = keyFromEnvFile(resolve(dir, 'sentry.env'), 'SENTRY_ORG');
  if (sentryToken && sentryOrg) readers.Sentry = sentryReader({ key: sentryToken, org: sentryOrg, fetchImpl });
  const firecrawlKey = costKey(dir, 'firecrawl');
  if (firecrawlKey) readers.Firecrawl = firecrawlReader({ key: firecrawlKey, fetchImpl });
  const resendKey = costKey(dir, 'resend');
  if (resendKey) readers.Resend = resendUsageReader({ key: resendKey, fetchImpl });
  const slackKey = costKey(dir, 'slack');
  if (slackKey) readers.Slack = slackPlanReader({ key: slackKey, fetchImpl });
  // OPENROUTER_API_KEY is the kept openrouter secret, which only the metrics refresh's injection supplies; no key file holds it.
  if (env.OPENROUTER_API_KEY) readers.OpenRouter = openrouterReader({ key: env.OPENROUTER_API_KEY, fetchImpl });
  const braveKey = costKey(dir, 'brave');
  if (braveKey) readers['Brave Search API'] = braveUsageReader({ key: braveKey, fetchImpl });
  const google = googleCredentials(dir);
  if (google) readers['Google Places'] = googlePlacesReader({ credentials: google, fetchImpl });
  return readers;
}

/** Readers that run a provider's own command-line tool with its kept sign-in; only the command-line entry points register them. */
export function cliReaders() {
  return { Vercel: vercelPlanReader(), 'Expo EAS': expoUsageReader() };
}
