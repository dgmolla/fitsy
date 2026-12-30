// Read-only readers for the metrics dashboard. Each returns a new object built field by field, so nothing a provider adds to a
// response can reach the snapshot, which is published. An error message can quote a response body (a failed JSON parse does), so
// whoever catches one must keep only its status or kind.
import { execFileSync } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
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

/**
 * New trials per range from RevenueCat's New Trials chart, which needs a key with Charts read access. Resolution 0 is the id the
 * chart's options name for a day. RevenueCat dates each point by its UTC day, which is matched to the Los Angeles day of the same
 * date, so a range can start up to eight hours apart from the Meta spend it is set against.
 */
async function readNewTrials({ key, projectId, fetchImpl, days }) {
  const body = await json(fetchImpl, `https://api.revenuecat.com/v2/projects/${encodeURIComponent(projectId)}/charts/trials_new?resolution=0&start_date=${days[0]}&end_date=${days[days.length - 1]}`, {
    headers: { authorization: `Bearer ${key}` },
  });
  if (body.resolution !== 'day' || !Array.isArray(body.values)) throw new Error('RevenueCat New Trials chart has no daily values');
  const byDay = new Map(body.values.filter(point => point.measure === 0).map(point => [new Date(point.cohort * 1000).toISOString().slice(0, 10), num(point.value) ?? 0]));
  return Object.fromEntries(RANGES.map(range => [range, days.slice(-range).reduce((total, day) => total + (byDay.get(day) ?? 0), 0)]));
}

export async function readRevenuecat({ key, projectId, fetchImpl, now, chartsKey }) {
  const get = path => json(fetchImpl, `https://api.revenuecat.com/v2/projects/${encodeURIComponent(projectId)}${path}`, {
    headers: { authorization: `Bearer ${key}` },
  });
  const body = await get('/metrics/overview');
  if (!Array.isArray(body.metrics)) throw new Error('RevenueCat overview has no metrics');
  const metric = id => num(body.metrics.find(entry => entry.id === id)?.value);
  // Gross revenue for the same complete days the Meta spend covers, so the page can set one against the other for ROAS.
  const days = completeDays(now);
  const failed = (what, error) => `${what} could not be read (${error.status ? `HTTP ${error.status}` : 'unreadable response'})`;
  const gaps = [];
  // Revenue and trials were added after the overview, so a failed read of either leaves the overview standing.
  let revenue = {};
  try {
    for (const range of RANGES) {
      const total = await get(`/metrics/revenue?start_date=${days[days.length - range]}&end_date=${days[days.length - 1]}&currency=USD`);
      revenue[range] = num(total.value);
    }
  } catch (error) {
    revenue = null;
    gaps.push(failed('revenue', error));
  }
  // Trials come from a second key, which may be missing.
  let trials = null;
  if (!chartsKey) gaps.push('new trials need REVENUECAT_CHARTS_KEY, the kept revenuecat-charts-read-key');
  else {
    try {
      trials = await readNewTrials({ key: chartsKey, projectId, fetchImpl, days });
    } catch (error) {
      gaps.push(failed('new trials', error));
    }
  }
  return {
    status: gaps.length ? 'partial' : 'connected',
    note: `Overview metrics as of this read; ${gaps.length ? gaps.join('; ') : 'revenue and new trials by UTC day'}`,
    data: {
      activeSubscriptions: metric('active_subscriptions'), activeTrials: metric('active_trials'), mrr: metric('mrr'),
      revenue28d: metric('revenue'), newCustomers28d: metric('new_customers'), activeUsers28d: metric('active_users'), revenue, trials,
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
        basis: text(service.basis, 40), status: text(service.status, 20), chargedOn: text(service.chargedOn, 10), cycle: text(service.cycle, 5),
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

// --- Meta ads ----------------------------------------------------------------

const GRAPH = 'https://graph.facebook.com/v27.0';
const META_PAGES = 40;
// effective_status values the Marketing API documents, in the words the page shows. ARCHIVED and DELETED are left out.
const META_STATUS = {
  ACTIVE: 'Active', PREAPPROVED: 'Scheduled', PENDING_REVIEW: 'In review', IN_PROCESS: 'In review', DISAPPROVED: 'Rejected',
  PAUSED: 'Paused', CAMPAIGN_PAUSED: 'Paused', ADSET_PAUSED: 'Paused', WITH_ISSUES: 'Has issues', PENDING_BILLING_INFO: 'Billing hold',
  COMPLETED: 'Completed',
};
const META_HIDDEN = new Set(['ARCHIVED', 'DELETED']);

/** Meta answers a refused or expired token with HTTP 400 and a code in the body, so the code decides what the page says. */
function metaFailure(status, body) {
  const code = body?.error?.code;
  if (code === 190) return new ProviderError(401);
  if (code === 10 || code === 200) return new ProviderError(403);
  return new ProviderError(status);
}

/**
 * Four reads of one ad account, as complete Los Angeles days (Meta reports in the account's own time zone, which is Los
 * Angeles). Only sums leave this function: the page works out CTR and cost per link click, and no Meta ID is kept.
 */
export async function readMeta({ token, fetchImpl, now }) {
  const days = completeDays(now);
  const headers = { authorization: `Bearer ${token}` };
  // Paging URLs come from Meta and may carry the token, so they are followed only on Meta's host and never stored.
  let capped = false;
  const get = async (path, params) => {
    const rows = [];
    let url = `${GRAPH}${path}?${new URLSearchParams(params)}`;
    for (let page = 0; url && page < META_PAGES; page += 1) {
      const response = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw metaFailure(response.status, await response.json().catch(() => null));
      const body = await response.json();
      if (!Array.isArray(body.data)) throw new Error('Meta returned no data list');
      rows.push(...body.data);
      const next = body.paging?.next;
      url = typeof next === 'string' && next.startsWith('https://graph.facebook.com/') ? next : null;
      if (url && page === META_PAGES - 1) capped = true;
    }
    return rows;
  };
  const accountFields = { fields: 'account_id,name,currency,timezone_name' };
  let accounts = await get('/me/assigned_ad_accounts', accountFields);
  if (!accounts.length) accounts = await get('/me/adaccounts', accountFields);
  const account = accounts[0];
  if (!account?.account_id) throw new ProviderError(403);
  const act = `/act_${encodeURIComponent(account.account_id)}`;

  const [campaignRows, adRows, insightRows] = await Promise.all([
    get(`${act}/campaigns`, { fields: 'name,effective_status,objective,lifetime_budget,daily_budget,start_time,stop_time', limit: '500' }),
    get(`${act}/ads`, { fields: 'name,effective_status,campaign_id', limit: '500' }),
    get(`${act}/insights`, {
      level: 'ad', time_increment: '1', time_range: JSON.stringify({ since: days[0], until: days[days.length - 1] }),
      fields: 'campaign_id,ad_id,spend,impressions,inline_link_clicks', limit: '500',
    }),
  ]);

  const blank = () => ({ spend: 0, impressions: 0, linkClicks: 0 });
  const add = (total, row) => {
    total.spend += num(row.spend) ?? 0;
    total.impressions += num(row.impressions) ?? 0;
    total.linkClicks += num(row.inline_link_clicks) ?? 0;
  };
  const rangesOf = rows => Object.fromEntries(RANGES.map(range => {
    const total = blank();
    const since = days[days.length - range];
    for (const row of rows) if (row.date_start >= since) add(total, row);
    return [range, { spend: Math.round(total.spend * 100) / 100, impressions: total.impressions, linkClicks: total.linkClicks }];
  }));
  const byDay = new Map(days.map(date => [date, blank()]));
  const byCampaign = new Map();
  const byAd = new Map();
  const group = (map, id, row) => { if (!map.has(id)) map.set(id, []); map.get(id).push(row); };
  for (const row of insightRows) {
    if (byDay.has(row.date_start)) add(byDay.get(row.date_start), row);
    group(byCampaign, row.campaign_id, row);
    group(byAd, row.ad_id, row);
  }

  const status = (raw, { start, stop } = {}) => {
    if (META_HIDDEN.has(raw)) return null;
    const label = META_STATUS[raw] ?? 'Other';
    if (label === 'Active' && stop && Date.parse(stop) < now.getTime()) return 'Completed';
    if (label === 'Active' && start && Date.parse(start) > now.getTime()) return 'Scheduled';
    return label;
  };
  // Meta sends budgets as strings of minor currency units.
  const dollars = value => (num(value) === null ? null : num(value) / 100);
  const campaigns = [];
  const campaignNames = new Map();
  for (const row of campaignRows) {
    const label = status(row.effective_status, { start: row.start_time, stop: row.stop_time });
    if (!label) continue;
    campaignNames.set(row.id, text(row.name));
    campaigns.push({
      name: text(row.name), status: label, lifetimeBudget: dollars(row.lifetime_budget), dailyBudget: dollars(row.daily_budget),
      start: text(row.start_time, 30), stop: text(row.stop_time, 30), ranges: rangesOf(byCampaign.get(row.id) ?? []),
    });
  }
  const ads = [];
  for (const row of adRows) {
    const label = status(row.effective_status);
    if (!label) continue;
    ads.push({ name: text(row.name), campaign: campaignNames.get(row.campaign_id) ?? null, status: label, ranges: rangesOf(byAd.get(row.id) ?? []) });
  }

  const partial = accounts.length > 1 || capped;
  return {
    status: partial ? 'partial' : 'connected',
    note: capped ? 'Meta returned more pages than one refresh reads, so totals may be low' : partial ? 'This token sees more than one ad account; the first is shown' : 'Read-only ads_read token',
    data: {
      currency: text(account.currency, 8), timeZone: text(account.timezone_name, 60), through: days[days.length - 1],
      days: days.map(date => ({ date, spend: Math.round(byDay.get(date).spend * 100) / 100, impressions: byDay.get(date).impressions, linkClicks: byDay.get(date).linkClicks })),
      campaigns, ads,
    },
  };
}

// --- Meta ads, browser route ---------------------------------------------------

export const META_EXPORT_FILE = 'meta-ads-export.csv';
// Ads Manager's Delivery column, lower case, in the words the page shows. Archived and deleted rows are left out.
const EXPORT_STATUS = {
  active: 'Active', inactive: 'Paused', off: 'Paused', paused: 'Paused', scheduled: 'Scheduled', 'in review': 'In review', 'pending review': 'In review',
  rejected: 'Rejected', 'not approved': 'Rejected', completed: 'Completed', 'with issues': 'Has issues', error: 'Has issues', 'billing issue': 'Billing hold',
};
const EXPORT_HIDDEN = new Set(['archived', 'deleted']);
// Ads Manager exports carry no stable header spelling, so columns are matched by these names after trimming and lower-casing.
const EXPORT_COLUMNS = {
  day: ['day', 'date'], campaign: ['campaign name'], ad: ['ad name'], delivery: ['delivery', 'ad delivery', 'status'],
  campaignDelivery: ['campaign delivery'], impressions: ['impressions'], linkClicks: ['link clicks'],
};

/** Rows of a CSV file as arrays of cells; quoted cells may hold commas, quotes and line breaks. */
export function parseCsv(source) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const text = source.replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell); cell = '';
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some(value => value !== '')) rows.push(row);
  return rows;
}

/**
 * The browser route: Ads Manager's campaign and ad table by day, exported to a CSV by a browser signed in to the Fitsy profile.
 * Same output shape as readMeta, so the page cannot tell the two apart. Budgets are not in the export and read as none.
 */
export function readMetaExport({ file, now }) {
  const [header, ...lines] = parseCsv(readFileSync(file, 'utf8'));
  const names = (header ?? []).map(cell => cell.trim().toLowerCase());
  const at = key => names.findIndex(name => EXPORT_COLUMNS[key].includes(name));
  const column = Object.fromEntries(Object.keys(EXPORT_COLUMNS).map(key => [key, at(key)]));
  for (const key of ['day', 'campaign', 'ad', 'impressions', 'linkClicks']) if (column[key] < 0) throw new Error(`Meta export has no ${key} column`);
  const spendAt = names.findIndex(name => name.startsWith('amount spent'));
  if (spendAt < 0) throw new Error('Meta export has no spend column');
  const currency = /\(([A-Za-z]{3})\)/.exec(header[spendAt])?.[1]?.toUpperCase() ?? 'USD';

  const days = completeDays(now);
  const first = days[0];
  // The export's own day, not the refresh's, decides which days it can hold completely: a day still filling when the file was
  // written is dropped, and a file older than the newest complete day shows that gap as stale instead of as zero spend.
  const writtenDay = dayOf(statSync(file).mtime);
  const last = days[days.length - 1] < addDays(writtenDay, -1) ? days[days.length - 1] : addDays(writtenDay, -1);
  const parse = value => num(String(value ?? '').replace(/[,$\s]/g, '')) ?? 0;
  const entries = [];
  for (const line of lines) {
    const day = (line[column.day] ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < first || day > last) continue;
    entries.push({
      day, campaign: text(line[column.campaign]?.trim()) ?? '', ad: text(line[column.ad]?.trim()) ?? '',
      delivery: (line[column.delivery] ?? '').trim().toLowerCase(), campaignDelivery: (line[column.campaignDelivery] ?? '').trim().toLowerCase(),
      spend: parse(line[spendAt]), impressions: parse(line[column.impressions]), linkClicks: parse(line[column.linkClicks]),
    });
  }
  if (!entries.length) throw new Error('Meta export has no complete days');

  const blank = () => ({ spend: 0, impressions: 0, linkClicks: 0 });
  const rangesOf = rows => Object.fromEntries(RANGES.map(range => {
    const total = blank();
    const since = days[days.length - range];
    for (const row of rows) if (row.day >= since) { total.spend += row.spend; total.impressions += row.impressions; total.linkClicks += row.linkClicks; }
    return [range, { spend: Math.round(total.spend * 100) / 100, impressions: total.impressions, linkClicks: total.linkClicks }];
  }));
  const byDay = new Map(days.map(date => [date, blank()]));
  for (const row of entries) {
    const total = byDay.get(row.day);
    total.spend += row.spend; total.impressions += row.impressions; total.linkClicks += row.linkClicks;
  }

  // A row's delivery is its state on that day, so the newest row names the current state.
  const newest = rows => rows.reduce((latest, row) => (row.day >= latest.day ? row : latest));
  const label = raw => (EXPORT_HIDDEN.has(raw) ? null : EXPORT_STATUS[raw] ?? 'Other');
  const groups = (key, make) => {
    const map = new Map();
    for (const row of entries) { const id = make(row); if (!map.has(id)) map.set(id, []); map.get(id).push(row); }
    return [...map.values()].map(rows => ({ rows, key: key(rows[0]) }));
  };
  const ads = groups(row => row, row => `${row.campaign}\u0000${row.ad}`).flatMap(({ rows, key }) => {
    const status = label(newest(rows).delivery);
    return status ? [{ name: key.ad, campaign: key.campaign || null, status, ranges: rangesOf(rows) }] : [];
  });
  const campaigns = groups(row => row, row => row.campaign).flatMap(({ rows, key }) => {
    const latest = newest(rows);
    // Hidden ads must not hide their campaign: only rows that show an ad pick its status, and none left reads Other.
    const shown = rows.filter(row => row.day === latest.day && label(row.delivery));
    const raw = latest.campaignDelivery || (shown.some(row => label(row.delivery) === 'Active') ? 'active' : shown[0]?.delivery ?? '');
    const status = label(raw);
    return status ? [{ name: key.campaign, status, lifetimeBudget: null, dailyBudget: null, start: null, stop: null, ranges: rangesOf(rows) }] : [];
  });

  const stale = last < days[days.length - 1];
  return {
    status: 'partial',
    note: stale ? `Ads Manager export only runs to ${last}; budgets are not in the export` : 'Read from an Ads Manager export; budgets are not in the export',
    data: {
      // The last day the export holds completely; later days read as zero spend but are unknown.
      currency, timeZone: TIME_ZONE, through: last,
      days: days.map(date => ({ date, spend: Math.round(byDay.get(date).spend * 100) / 100, impressions: byDay.get(date).impressions, linkClicks: byDay.get(date).linkClicks })),
      campaigns, ads,
    },
  };
}

// --- App Store installs --------------------------------------------------------

export const APP_STORE_ID = '6763851364';
// In-app purchase and subscription rows name the app by its SKU in Parent Identifier, not by its Apple ID.
export const APP_SKU = 'fitsy-ios-001';
// Sales report product types for a first download of an iOS app on iPhone, as a universal app and on iPad: Apple's App Units.
// Redownloads (3, 3F, 3T) and updates (7, 7F, 7T) are left out.
const FIRST_DOWNLOADS = new Set(['1', '1F', '1T']);
const cents = value => Math.round(value * 100) / 100;
const SALES_READS_AT_ONCE = 10;

/** A ten-minute App Store Connect token. JOSE's ES256 wants the raw r||s signature, not Node's default DER. */
function ascToken({ keyId, issuerId, privateKey }) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const issued = Math.floor(Date.now() / 1000);
  const signed = `${part({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${part({ iss: issuerId, iat: issued, exp: issued + 600, aud: 'appstoreconnect-v1' })}`;
  return `${signed}.${sign('sha256', Buffer.from(signed), { key: createPrivateKey(privateKey), dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

/**
 * Fitsy's first-time downloads and proceeds for each complete day, from the daily Sales summary report. Apple bases the report on
 * Pacific Time days, the same days as the Meta spend. Only counts and per-currency sums leave this function.
 *
 * Developer Proceeds is what Apple pays per unit after its commission and taxes. A refund row has negative Units and, in Apple's
 * samples, positive proceeds, so each row adds Units times the proceeds' size: a refund then subtracts whatever sign Apple uses.
 * Proceeds stay in the currency Apple reports them in; nothing here converts currencies.
 */
export async function readAppStoreInstalls({ keyId, issuerId, privateKey, vendorNumber, fetchImpl, now }) {
  const days = completeDays(now);
  const headers = { authorization: `Bearer ${ascToken({ keyId, issuerId, privateKey })}`, accept: 'application/a-gzip' };
  const readDay = async day => {
    const query = new URLSearchParams({
      'filter[frequency]': 'DAILY', 'filter[reportType]': 'SALES', 'filter[reportSubType]': 'SUMMARY', 'filter[version]': '1_0',
      'filter[vendorNumber]': vendorNumber, 'filter[reportDate]': day,
    });
    const response = await fetchImpl(`https://api.appstoreconnect.apple.com/v1/salesReports?${query}`, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    // Apple answers a day without a report with HTTP 404 and says why: a day with no sales is zero downloads, while a day whose
    // report Apple has not made yet stays unknown. Any other 404 is a failed read.
    if (response.status === 404) {
      const detail = String((await response.json().catch(() => null))?.errors?.[0]?.detail ?? '');
      if (/no sales for the date/i.test(detail)) return { downloads: 0, proceeds: {} };
      if (/not available yet/i.test(detail)) return { downloads: null, proceeds: null };
    }
    if (!response.ok) throw new ProviderError(response.status);
    const [header = [], ...rows] = gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8').split(/\r?\n/).filter(Boolean).map(line => line.split('\t'));
    const [type, units, app, parent, perUnit, currency] = ['Product Type Identifier', 'Units', 'Apple Identifier', 'Parent Identifier', 'Developer Proceeds', 'Currency of Proceeds'].map(name => header.indexOf(name));
    if ([type, units, app, parent, perUnit, currency].some(column => column < 0)) throw new Error('Sales report is missing a column');
    const fitsy = rows.filter(row => row[app] === APP_STORE_ID || row[parent] === APP_SKU);
    const proceeds = {};
    for (const row of fitsy) {
      const amount = (num(row[units]) ?? 0) * Math.abs(num(row[perUnit]) ?? 0);
      // A free download has no proceeds and may leave the currency blank.
      if (!amount) continue;
      const code = /^[A-Z]{3}$/.test(row[currency]?.trim() ?? '') ? row[currency].trim() : 'unknown currency';
      proceeds[code] = cents((proceeds[code] ?? 0) + amount);
    }
    return {
      downloads: fitsy.filter(row => row[app] === APP_STORE_ID && FIRST_DOWNLOADS.has(row[type])).reduce((total, row) => total + (num(row[units]) ?? 0), 0),
      proceeds,
    };
  };
  const reads = [];
  for (let start = 0; start < days.length; start += SALES_READS_AT_ONCE) {
    reads.push(...await Promise.all(days.slice(start, start + SALES_READS_AT_ONCE).map(readDay)));
  }
  const late = days.filter((day, index) => reads[index].downloads === null);
  return {
    status: late.length ? 'partial' : 'connected',
    note: `First-time downloads and proceeds from App Store Connect Sales reports by Pacific Time day${late.length ? `; Apple has no report yet for ${late.join(', ')}` : ''}`,
    data: { days: days.map((date, index) => ({ date, ...reads[index] })) },
  };
}

// --- Feature flags -----------------------------------------------------------

/** The share of people a PostHog flag reaches: the widest condition group, where a group with no percentage reaches everyone. */
const rolloutOf = flag => {
  const groups = Array.isArray(flag.filters?.groups) ? flag.filters.groups : [];
  if (!groups.length) return 100;
  return Math.max(...groups.map(group => num(group.rollout_percentage) ?? 100));
};

/** Runtime flags from PostHog, read only. Needs a key with feature_flag:read, which the query key does not have. */
export async function readPosthogFlags({ key, projectId, host, fetchImpl }) {
  const flags = [];
  let url = `${host}/api/projects/${encodeURIComponent(projectId)}/feature_flags/?limit=100`;
  // The next link is followed only on the same host, so a response cannot point the key elsewhere.
  for (let page = 0; url && page < 10; page += 1) {
    const body = await json(fetchImpl, url, { headers: { authorization: `Bearer ${key}` } });
    if (!Array.isArray(body.results)) throw new Error('PostHog returned no flags');
    for (const flag of body.results) {
      if (flag.deleted) continue;
      flags.push({
        key: text(flag.key, 80), name: text(flag.name), active: flag.active === true, rollout: rolloutOf(flag),
        variants: Array.isArray(flag.filters?.multivariate?.variants) ? flag.filters.multivariate.variants.length : 0,
      });
    }
    url = typeof body.next === 'string' && body.next.startsWith(`${host}/`) ? body.next : null;
  }
  return flags.sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

/** FLAG_* variables on the API's Vercel project. Only the literal true or false of a plain variable is kept: any other value is "set". */
export function readVercelFlags({ cwd, run }) {
  const file = resolve(cwd, '.vercel/project.json');
  if (!existsSync(file)) throw Object.assign(new Error('not linked'), { status: 404 });
  const { projectId } = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^prj_\w+$/.test(projectId ?? '')) throw new Error('no project id');
  const body = JSON.parse(run('vercel', 'api', `/v10/projects/${projectId}/env`));
  return (body.envs ?? []).filter(env => /^FLAG_[A-Z0-9_]+$/.test(env.key)).map(env => ({
    name: env.key, environments: Array.isArray(env.target) ? env.target.map(target => text(target, 20)) : [],
    value: env.type === 'plain' && (env.value === 'true' || env.value === 'false') ? env.value : 'set',
  })).sort((a, b) => a.name.localeCompare(b.name));
}

/** EXPO_PUBLIC_FLAG_* defaults the mobile build bundles, from the EAS profiles. */
export function readMobileFlagDefaults({ file }) {
  const profiles = JSON.parse(readFileSync(file, 'utf8')).build ?? {};
  const found = [];
  for (const [profile, config] of Object.entries(profiles)) {
    for (const [name, value] of Object.entries(config.env ?? {})) {
      if (/^EXPO_PUBLIC_FLAG_[A-Z0-9_]+$/.test(name)) found.push({ name, profile: text(profile, 40), value: value === 'true' ? 'true' : 'false' });
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.profile.localeCompare(b.profile));
}

export async function readFlags({ posthog, vercel, mobile }) {
  const [runtime, api] = await Promise.all([
    posthog ? readPosthogFlags(posthog) : null,
    vercel ? Promise.resolve().then(() => readVercelFlags(vercel)).catch(() => null) : null,
  ]);
  const notes = [];
  if (!runtime) notes.push('PostHog flags not read');
  if (!api) notes.push('Vercel FLAG_* variables not read');
  return {
    status: runtime && api ? 'connected' : 'partial',
    note: notes.length ? notes.join('; ') : 'PostHog runtime flags, Vercel FLAG_* variables and bundled EXPO_PUBLIC_FLAG_* defaults; read only',
    data: { runtime: runtime ?? [], api, mobile: mobile ? readMobileFlagDefaults(mobile) : [] },
  };
}

// --- Which sources exist -----------------------------------------------------

export const SOURCES = {
  meta: { label: 'Meta ads', needs: 'META_ADS_TOKEN (the kept meta-ads-read token) or an Ads Manager export at ~/.config/fitsy/meta-ads-export.csv' },
  instagram: { label: 'Instagram @fitsy.lyfe', needs: 'a Meta app token with Instagram insights scopes' },
  tiktok: { label: 'TikTok @fitsy.lyfe', needs: 'a TikTok developer app with user.info.stats and video.list' },
  youtube: { label: 'YouTube @fitsylyfe' },
  x: { label: 'X @fitsy_lyfe', needs: 'an X developer app (pay per read)' },
  installs: { label: 'App Store installs', needs: 'ASC_VENDOR_NUMBER, ASC_KEY_ID and ASC_ISSUER_ID in appstoreconnect.env, and that Sales key as ~/.appstoreconnect/AuthKey_<ASC_KEY_ID>.p8' },
  posthog: { label: 'PostHog', needs: 'POSTHOG_QUERY_KEY and POSTHOG_PROJECT_ID in posthog-query.env' },
  flags: { label: 'Feature flags', needs: 'POSTHOG_FLAGS_KEY (a PostHog personal key with feature_flag:read only) and POSTHOG_PROJECT_ID' },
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
  if (env.POSTHOG_FLAGS_KEY) secrets.push(env.POSTHOG_FLAGS_KEY);
  if (env.POSTHOG_FLAGS_KEY && posthogProject && POSTHOG_HOSTS.includes(posthogHost)) {
    readers.flags = () => readFlags({
      posthog: { key: env.POSTHOG_FLAGS_KEY, projectId: posthogProject, host: posthogHost, fetchImpl },
      vercel: { cwd: process.cwd(), run: (...args) => execFileSync(args[0], args.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 }) },
      mobile: { file: resolve(process.cwd(), 'apps/mobile/eas.json') },
    });
  }
  // AXIOM_TOKEN supplies a query token without writing it to a key file.
  if (env.AXIOM_TOKEN) secrets.push(env.AXIOM_TOKEN);
  const axiomToken = env.AXIOM_TOKEN || secret('axiom.env', 'AXIOM_READ_TOKEN');
  const axiomOrg = env.AXIOM_TOKEN ? null : value('axiom.env', 'AXIOM_ORG');
  if (axiomToken) readers.axiom = () => readAxiom({ token: axiomToken, org: axiomOrg, fetchImpl, now });
  const revenuecatKey = secret('revenuecat.env', 'REVENUECAT_METRICS_READ_KEY');
  const revenuecatProject = value('revenuecat.env', 'REVENUECAT_PROJECT_ID');
  // REVENUECAT_CHARTS_KEY is the kept revenuecat-charts-read-key, injected: the metrics key above is refused by charts.
  if (env.REVENUECAT_CHARTS_KEY) secrets.push(env.REVENUECAT_CHARTS_KEY);
  if (revenuecatKey && revenuecatProject) {
    readers.revenuecat = () => readRevenuecat({ key: revenuecatKey, projectId: revenuecatProject, fetchImpl, now, chartsKey: env.REVENUECAT_CHARTS_KEY });
  }
  const sentryToken = secret('sentry.env', 'SENTRY_READ_TOKEN');
  const sentryOrg = value('sentry.env', 'SENTRY_ORG');
  if (sentryToken && sentryOrg) readers.sentry = () => readSentry({ token: sentryToken, org: sentryOrg, fetchImpl });
  const supabaseToken = secret('supabase.env', 'SUPABASE_ACCESS_TOKEN');
  if (supabaseToken) readers.supabase = () => readSupabase({ token: supabaseToken, fetchImpl });
  if (env.META_ADS_TOKEN) {
    secrets.push(env.META_ADS_TOKEN);
    readers.meta = () => readMeta({ token: env.META_ADS_TOKEN, fetchImpl, now });
  } else if (existsSync(resolve(dir, META_EXPORT_FILE))) {
    // The browser route: used only while there is no API token, so the token stays an upgrade.
    readers.meta = () => readMetaExport({ file: resolve(dir, META_EXPORT_FILE), now });
  }
  const ascVendor = value('appstoreconnect.env', 'ASC_VENDOR_NUMBER');
  const ascKeyId = value('appstoreconnect.env', 'ASC_KEY_ID');
  const ascIssuer = value('appstoreconnect.env', 'ASC_ISSUER_ID');
  const ascKeyFile = ascKeyId && /^\w+$/.test(ascKeyId) ? resolve(home, `.appstoreconnect/AuthKey_${ascKeyId}.p8`) : null;
  if (ascVendor && ascIssuer && ascKeyFile && existsSync(ascKeyFile)) {
    const privateKey = readFileSync(ascKeyFile, 'utf8');
    // The snapshot is JSON, where the PEM's line breaks turn into \n, so the whole PEM would never match: each base64 line is checked.
    secrets.push(...privateKey.split(/\s+/).filter(line => /^[A-Za-z0-9+/=]{16,}$/.test(line)));
    readers.installs = () => readAppStoreInstalls({ keyId: ascKeyId, issuerId: ascIssuer, privateKey, vendorNumber: ascVendor, fetchImpl, now });
  }
  const costFile = resolve(dir, 'cost-snapshot.json');
  if (existsSync(costFile)) readers.cost = () => readCost({ file: costFile });
  return { readers, secrets };
}
