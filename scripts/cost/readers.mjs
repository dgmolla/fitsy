// Provider readers for the cost collector (#994). Each reader is read-only (GET), returns plain numbers, and never returns or
// logs its key. Keys come from ~/.config/fitsy/*.env files created for this purpose (chmod 600), or for a kept secret from the
// environment the metrics refresh injects; a missing key means the reader is simply not registered and the service shows as
// "manual/unknown".
import { execFileSync } from 'node:child_process';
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

// Vercel: the billing endpoints are not available to this team, but the team record carries its plan. The spend is the plan's published
// list price per seat (Pro is $20 per seat per month, https://vercel.com/pricing) times an assumed single seat: an estimate, labelled so.
const VERCEL_LIST_PRICE_USD = { hobby: 0, pro: 20 };
export function vercelPlanReader({ run = (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 }) } = {}) {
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

// The key each reader below reads, by key file and variable. Project ids and org names are not secret and stay out.
const COST_KEYS = {
  posthog: ['posthog-read.env', 'POSTHOG_READ_KEY'], anthropic: ['anthropic.env', 'ANTHROPIC_ADMIN_KEY'],
  supabase: ['supabase.env', 'SUPABASE_ACCESS_TOKEN'], revenuecat: ['revenuecat.env', 'REVENUECAT_METRICS_READ_KEY'],
  sentry: ['sentry.env', 'SENTRY_READ_TOKEN'], firecrawl: ['firecrawl.env', 'FIRECRAWL_API_KEY'],
};
const costKey = (dir, id) => keyFromEnvFile(resolve(dir, COST_KEYS[id][0]), COST_KEYS[id][1]);

/** Every key value the cost readers read, so a file built from their figures can be checked against each one. */
export function costKeys({ home = process.env.HOME, env = {} } = {}) {
  const dir = resolve(home, '.config/fitsy');
  return [...Object.keys(COST_KEYS).map(id => costKey(dir, id)), env.OPENROUTER_API_KEY].filter(Boolean);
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
  // OPENROUTER_API_KEY is the kept openrouter secret, which only the metrics refresh's injection supplies; no key file holds it.
  if (env.OPENROUTER_API_KEY) readers.OpenRouter = openrouterReader({ key: env.OPENROUTER_API_KEY, fetchImpl });
  return readers;
}
