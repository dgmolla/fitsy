// Read-only readers for the metrics dashboard. Each returns a new object built field by field, so nothing a provider adds to a
// response can reach the snapshot, which is published. An error message can quote a response body (a failed JSON parse does), so
// whoever catches one must keep only its status or kind.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { keyFromEnvFile } from '../cost/readers.mjs';
import { axiomRows } from '../verify/production-providers.mjs';

export const RANGES = [7, 28, 90];
export const HISTORY_DAYS = 90;
export const TIME_ZONE = 'America/Los_Angeles';
export const YOUTUBE_CHANNEL = 'UC6dtFcGiPN2xLLKoppKVbyw';
export const FUNNEL_STEPS = ['onboarding_screen_view', 'onboarding_completed', 'auth_success', 'search_performed', 'restaurant_detail_viewed', 'item_saved'];

const laDate = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayOf = at => laDate.format(at);
export const addDays = (day, count) => new Date(Date.parse(`${day}T12:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
/** The complete days a snapshot covers, oldest first: today is left out because it is still filling. */
export function completeDays(now) {
  const today = dayOf(now);
  return Array.from({ length: HISTORY_DAYS }, (_, index) => addDays(today, index - HISTORY_DAYS));
}

const num = value => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));
const text = (value, limit = 160) => (typeof value === 'string' ? value.slice(0, limit) : null);

export class ProviderError extends Error {
  constructor(status) { super(`HTTP ${status}`); this.status = status; }
}

async function request(fetchImpl, url, { headers, body } = {}) {
  const response = await fetchImpl(url, {
    method: body ? 'POST' : 'GET', headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
    body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new ProviderError(response.status);
  return response;
}
const json = async (...args) => (await request(...args)).json();

// --- PostHog -----------------------------------------------------------------

// Real users are release-channel events from people and builds not marked internal or test.
const REAL = "properties.distribution_channel IN ('testflight', 'production')"
  + " AND coalesce(toString(properties.$internal_or_test_user), 'false') != 'true'"
  + " AND coalesce(toString(person.properties.$internal_or_test_user), 'false') != 'true'";
const EVENT_DAY = `toDate(toTimeZone(timestamp, '${TIME_ZONE}'))`;

export async function readPosthog({ key, projectId, host, fetchImpl, now }) {
  const days = completeDays(now);
  const first = days[0];
  const today = dayOf(now);
  // Six extra days feed the first rolling week.
  const since = `${EVENT_DAY} >= toDate('${addDays(first, -6)}') AND ${EVENT_DAY} < toDate('${today}')`;
  const query = async sql => {
    const body = await json(fetchImpl, `${host}/api/projects/${encodeURIComponent(projectId)}/query/`, {
      headers: { authorization: `Bearer ${key}` }, body: { query: { kind: 'HogQLQuery', query: sql } },
    });
    if (body.error || !Array.isArray(body.results)) throw new Error('PostHog query returned no results');
    return body.results;
  };
  const signup = "event = 'auth_success' AND toString(properties.is_new_user) = 'true'";
  const search = "event = 'search_performed'";
  const [daily, weekly] = await Promise.all([
    query(`SELECT ${EVENT_DAY} AS day, uniqIf(person_id, ${REAL}), uniq(person_id), uniqIf(person_id, ${signup} AND ${REAL}), uniqIf(person_id, ${signup}), countIf(${search} AND ${REAL}), countIf(${search}) FROM events WHERE ${since} GROUP BY day ORDER BY day LIMIT 1000`),
    query(`SELECT addDays(${EVENT_DAY}, arrayJoin(range(7))) AS day, uniqIf(person_id, ${REAL}), uniq(person_id) FROM events WHERE ${since} GROUP BY day ORDER BY day LIMIT 1000`),
  ]);
  const byDay = rows => new Map(rows.map(row => [String(row[0]).slice(0, 10), row.slice(1)]));
  const dailyRows = byDay(daily);
  const weeklyRows = byDay(weekly);

  const funnel = {};
  for (const range of RANGES) {
    const steps = where => FUNNEL_STEPS.map(event => `event = '${event}'${where}`).join(', ');
    const rows = await query(`SELECT real_level, all_level, count() FROM (SELECT person_id, windowFunnel(7776000)(toDateTime(timestamp), ${steps(` AND ${REAL}`)}) AS real_level, windowFunnel(7776000)(toDateTime(timestamp), ${steps('')}) AS all_level FROM events WHERE ${EVENT_DAY} >= toDate('${addDays(today, -range)}') AND ${EVENT_DAY} < toDate('${today}') AND event IN (${FUNNEL_STEPS.map(event => `'${event}'`).join(', ')}) GROUP BY person_id) GROUP BY real_level, all_level LIMIT 100`);
    const reached = column => FUNNEL_STEPS.map((_, step) => rows.filter(row => row[column] > step).reduce((sum, row) => sum + row[2], 0));
    funnel[range] = { real: reached(0), all: reached(1) };
  }

  const retention = {};
  const returning = {};
  const week = `toStartOfWeek(${EVENT_DAY}, 1)`;
  for (const [scope, where] of [['real', `${since} AND ${REAL}`], ['all', since]]) {
    const cohorts = await query(`SELECT first_week, week, count() FROM (SELECT arrayMin(weeks) AS first_week, arrayJoin(weeks) AS week FROM (SELECT person_id, groupUniqArray(${week}) AS weeks FROM events WHERE ${where} GROUP BY person_id)) GROUP BY first_week, week ORDER BY first_week, week LIMIT 1000`);
    const habit = await query(`SELECT week, countIf(active_days >= 2), count() FROM (SELECT person_id, ${week} AS week, uniq(${EVENT_DAY}) AS active_days FROM events WHERE ${where} GROUP BY person_id, week) GROUP BY week ORDER BY week LIMIT 1000`);
    const table = new Map();
    for (const [firstWeek, activeWeek, people] of cohorts) {
      const start = String(firstWeek).slice(0, 10);
      const offset = Math.round((Date.parse(String(activeWeek).slice(0, 10)) - Date.parse(start)) / (7 * 86_400_000));
      if (!table.has(start)) table.set(start, []);
      table.get(start)[offset] = num(people);
    }
    // A cohort has one entry for every week it has lived through, so a week nobody came back reads 0 rather than blank.
    const lived = start => Math.floor((Date.parse(days.at(-1)) - Date.parse(start)) / (7 * 86_400_000)) + 1;
    retention[scope] = [...table].slice(-13).map(([start, weeks]) => ({ week: start, weeks: Array.from({ length: lived(start) }, (_, offset) => weeks[offset] ?? 0) }));
    returning[scope] = habit.slice(-13).map(([start, twice, active]) => ({ week: String(start).slice(0, 10), twice: num(twice), active: num(active) }));
  }

  const pick = (rows, day, column) => num(rows.get(day)?.[column]) ?? 0;
  return {
    data: {
      days: days.map(date => ({
        date,
        dau: pick(dailyRows, date, 0), dauAll: pick(dailyRows, date, 1),
        signups: pick(dailyRows, date, 2), signupsAll: pick(dailyRows, date, 3),
        searches: pick(dailyRows, date, 4), searchesAll: pick(dailyRows, date, 5),
        wau: pick(weeklyRows, date, 0), wauAll: pick(weeklyRows, date, 1),
      })),
      funnelSteps: FUNNEL_STEPS, funnel, retention, returning,
    },
  };
}

// --- Axiom -------------------------------------------------------------------

const API_REQUESTS = "['fitsy-pipeline'] | where type == 'api_request' and environment == 'production'";
const COUNTS = 'requests=count(), errors5xx=countif(status >= 500), errors4xx=countif(status >= 400 and status < 500), p95=percentile(durationMs, 95)';

const firstTable = body => ({ ...body, tables: Array.isArray(body.tables) ? body.tables.slice(0, 1) : body.tables });

export async function readAxiom({ token, org, fetchImpl, now }) {
  const days = completeDays(now);
  // Los Angeles is 7 or 8 hours behind UTC; today's offset is applied to the whole window.
  const offset = (24 - Number(new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', hourCycle: 'h23' })
    .format(Date.parse(`${dayOf(now)}T00:00:00Z`)))) % 24;
  const midnight = day => new Date(Date.parse(`${day}T00:00:00Z`) + offset * 3_600_000).toISOString();
  const end = midnight(dayOf(now));
  // A query with extend returns a second table beside the result; the result is the first.
  const query = async (apl, from) => axiomRows(firstTable(await json(fetchImpl, 'https://api.axiom.co/v1/datasets/_apl?format=tabular', {
    headers: { authorization: `Bearer ${token}`, ...(org ? { 'x-axiom-org-id': org } : {}) },
    body: { apl, startTime: midnight(from), endTime: end },
  })));
  // Axiom's bin() takes a field name, not an expression, so the shifted time is a column first.
  const shifted = `extend local = _time - ${offset}h`;
  const bucket = 'day=bin(local, 1d)';
  const dayKey = value => new Date(typeof value === 'number' ? value / 1e6 : value).toISOString().slice(0, 10);

  const byDay = new Map((await query(`${API_REQUESTS} | ${shifted} | summarize ${COUNTS} by ${bucket}`, days[0])).map(row => [dayKey(row.day), row]));
  // The Vercel log dataset is a separate integration, so its absence leaves the API numbers standing.
  let logs = null;
  try {
    logs = new Map((await query(`['vercel'] | where level == 'error' | ${shifted} | summarize errors=count() by ${bucket}`, days[0])).map(row => [dayKey(row.day), num(row.errors)]));
  } catch { /* reported in the note below */ }

  const ranges = {};
  for (const range of RANGES) {
    const from = days[days.length - range];
    const [total] = await query(`${API_REQUESTS} | summarize ${COUNTS}`, from);
    const routes = await query(`${API_REQUESTS} | where status >= 500 | summarize errors=count() by route, method | order by errors desc | limit 5`, from);
    ranges[range] = {
      requests: num(total?.requests) ?? 0, errors5xx: num(total?.errors5xx) ?? 0, errors4xx: num(total?.errors4xx) ?? 0, p95: num(total?.p95),
      routes: routes.map(row => ({ route: text(row.route, 80), method: text(row.method, 8), errors: num(row.errors) })),
    };
  }
  return {
    status: logs ? 'connected' : 'partial',
    note: logs ? 'Production API requests' : 'Production API requests; the Vercel log dataset could not be read',
    data: {
      days: days.map(date => ({
        date,
        requests: num(byDay.get(date)?.requests) ?? 0, errors5xx: num(byDay.get(date)?.errors5xx) ?? 0,
        errors4xx: num(byDay.get(date)?.errors4xx) ?? 0, p95: num(byDay.get(date)?.p95),
        logErrors: logs ? logs.get(date) ?? 0 : null,
      })),
      ranges,
    },
  };
}

// --- Sentry, Supabase, RevenueCat --------------------------------------------

export async function readSentry({ token, org, fetchImpl }) {
  const body = await json(fetchImpl, `https://sentry.io/api/0/organizations/${encodeURIComponent(org)}/stats_v2/?field=${encodeURIComponent('sum(quantity)')}&category=error&interval=1d&statsPeriod=${HISTORY_DAYS}d&groupBy=outcome`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!Array.isArray(body.intervals)) throw new Error('Sentry stats have no intervals');
  const series = (body.groups ?? []).find(group => group.by?.outcome === 'accepted')?.series?.['sum(quantity)'];
  return {
    note: 'Accepted error events, by UTC day',
    data: { days: body.intervals.map((start, index) => ({ date: String(start).slice(0, 10), errors: num(series?.[index]) ?? 0 })) },
  };
}

export async function readSupabase({ token, fetchImpl }) {
  const get = path => json(fetchImpl, `https://api.supabase.com${path}`, { headers: { authorization: `Bearer ${token}` } });
  const projects = await get('/v1/projects');
  let apiRequests = 0;
  for (const project of projects) {
    apiRequests += num((await get(`/v1/projects/${encodeURIComponent(project.ref)}/analytics/endpoints/usage.api-requests-count`)).result?.[0]?.count) ?? 0;
  }
  return {
    note: 'Project health and recent API requests',
    data: { projects: projects.length, healthy: projects.filter(project => project.status === 'ACTIVE_HEALTHY').length, apiRequests },
  };
}

export async function readRevenuecat({ key, projectId, fetchImpl }) {
  const body = await json(fetchImpl, `https://api.revenuecat.com/v2/projects/${encodeURIComponent(projectId)}/metrics/overview`, {
    headers: { authorization: `Bearer ${key}` },
  });
  if (!Array.isArray(body.metrics)) throw new Error('RevenueCat overview has no metrics');
  const metric = id => num(body.metrics.find(entry => entry.id === id)?.value);
  return {
    note: 'Overview metrics as of this read',
    data: {
      activeSubscriptions: metric('active_subscriptions'), activeTrials: metric('active_trials'), mrr: metric('mrr'),
      revenue28d: metric('revenue'), newCustomers28d: metric('new_customers'), activeUsers28d: metric('active_users'),
    },
  };
}

// --- Cost summary and YouTube ------------------------------------------------

export async function readCost({ file }) {
  const snapshot = JSON.parse(readFileSync(file, 'utf8'));
  return {
    note: 'From the cost collector',
    data: {
      refreshedAt: text(snapshot.refreshedAt, 30), spendUsd: num(snapshot.totalSpendUsd), projectedUsd: num(snapshot.totalProjectedUsd),
      projectedWithEstimatesUsd: num(snapshot.totalProjectedWithEstimatesUsd),
      services: (snapshot.services ?? []).map(service => ({
        name: text(service.name, 60), spendUsd: num(service.spendUsd), projectedUsd: num(service.projectedSpendUsd),
        basis: text(service.basis, 40),
      })),
    },
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = value => value.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, name) => name[0] === '#'
  ? String.fromCodePoint(Number(name[1].toLowerCase() === 'x' ? `0${name.slice(1)}` : name.slice(1))) : ENTITIES[name] ?? whole);

/** The public channel feed carries the latest 15 uploads with view counts. Its like count reads 0, so likes are left out. */
export async function readYoutube({ fetchImpl }) {
  const feed = await (await request(fetchImpl, `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL}`)).text();
  if (!feed.includes('<feed')) throw new Error('YouTube feed is not a feed');
  const videos = [...feed.matchAll(/<entry>[\s\S]*?<\/entry>/g)].map(([entry]) => {
    const id = /<yt:videoId>([\w-]+)<\/yt:videoId>/.exec(entry)?.[1];
    return {
      title: text(decode(/<title>([\s\S]*?)<\/title>/.exec(entry)?.[1] ?? '')),
      url: id ? `https://www.youtube.com/watch?v=${id}` : null,
      published: /<published>([\dT:+-]+)<\/published>/.exec(entry)?.[1] ?? null,
      views: num(/<media:statistics views="(\d+)"/.exec(entry)?.[1]),
    };
  });
  return { status: 'partial', note: 'Views from the public feed; likes, comments and subscribers need a YouTube Data API key', data: { videos } };
}

// --- Which sources exist -----------------------------------------------------

export const SOURCES = {
  meta: { label: 'Meta ads', needs: 'a Meta Business system-user token with ads_read' },
  instagram: { label: 'Instagram @fitsy.lyfe', needs: 'a Meta app token with Instagram insights scopes' },
  tiktok: { label: 'TikTok @fitsy.lyfe', needs: 'a TikTok developer app with user.info.stats and video.list' },
  youtube: { label: 'YouTube @fitsylyfe' },
  x: { label: 'X @fitsy_lyfe', needs: 'an X developer app (pay per read)' },
  installs: { label: 'Installs, CPI, ROAS', needs: 'a Meta SDK in the app for CPI and ROAS, and an App Store Connect API key for installs' },
  posthog: { label: 'PostHog', needs: 'POSTHOG_QUERY_KEY and POSTHOG_PROJECT_ID in posthog-query.env' },
  axiom: { label: 'Axiom', needs: 'an Axiom token with Query permission on fitsy-pipeline' },
  revenuecat: { label: 'RevenueCat', needs: 'REVENUECAT_METRICS_READ_KEY and REVENUECAT_PROJECT_ID in revenuecat.env' },
  sentry: { label: 'Sentry', needs: 'SENTRY_READ_TOKEN and SENTRY_ORG in sentry.env' },
  supabase: { label: 'Supabase', needs: 'SUPABASE_ACCESS_TOKEN in supabase.env' },
  cost: { label: 'Cost summary', needs: 'a run of scripts/cost/collect.mjs' },
};

const POSTHOG_HOSTS = ['https://us.posthog.com', 'https://eu.posthog.com'];

/** Readers for the sources this machine can read, plus every secret value read, so output can be checked against them. */
export function configure({ home, env = process.env, fetchImpl = fetch, now = new Date() }) {
  const dir = resolve(home, '.config/fitsy');
  const secrets = [];
  const value = (file, name) => keyFromEnvFile(resolve(dir, file), name);
  const secret = (file, name) => { const found = value(file, name); if (found) secrets.push(found); return found; };
  const readers = { youtube: () => readYoutube({ fetchImpl }) };

  const posthogKey = secret('posthog-query.env', 'POSTHOG_QUERY_KEY');
  const posthogProject = value('posthog-query.env', 'POSTHOG_PROJECT_ID');
  const posthogHost = value('posthog-query.env', 'POSTHOG_HOST') ?? POSTHOG_HOSTS[0];
  if (posthogKey && posthogProject && POSTHOG_HOSTS.includes(posthogHost)) {
    readers.posthog = () => readPosthog({ key: posthogKey, projectId: posthogProject, host: posthogHost, fetchImpl, now });
  }
  // AXIOM_TOKEN supplies a query token without writing it to a key file.
  if (env.AXIOM_TOKEN) secrets.push(env.AXIOM_TOKEN);
  const axiomToken = env.AXIOM_TOKEN || secret('axiom.env', 'AXIOM_READ_TOKEN');
  const axiomOrg = env.AXIOM_TOKEN ? null : value('axiom.env', 'AXIOM_ORG');
  if (axiomToken) readers.axiom = () => readAxiom({ token: axiomToken, org: axiomOrg, fetchImpl, now });
  const revenuecatKey = secret('revenuecat.env', 'REVENUECAT_METRICS_READ_KEY');
  const revenuecatProject = value('revenuecat.env', 'REVENUECAT_PROJECT_ID');
  if (revenuecatKey && revenuecatProject) readers.revenuecat = () => readRevenuecat({ key: revenuecatKey, projectId: revenuecatProject, fetchImpl });
  const sentryToken = secret('sentry.env', 'SENTRY_READ_TOKEN');
  const sentryOrg = value('sentry.env', 'SENTRY_ORG');
  if (sentryToken && sentryOrg) readers.sentry = () => readSentry({ token: sentryToken, org: sentryOrg, fetchImpl });
  const supabaseToken = secret('supabase.env', 'SUPABASE_ACCESS_TOKEN');
  if (supabaseToken) readers.supabase = () => readSupabase({ token: supabaseToken, fetchImpl });
  const costFile = resolve(dir, 'cost-snapshot.json');
  if (existsSync(costFile)) readers.cost = () => readCost({ file: costFile });
  return { readers, secrets };
}
