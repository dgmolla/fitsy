import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, verify } from 'node:crypto';
import { anthropicReader, braveUsageReader, costKeys, defaultReaders, expoUsageReader, firecrawlReader, googlePlacesReader, keyFromEnvFile, openrouterReader, pacificMonthStart, posthogReader, resendUsageReader, revenuecatReader, sentryReader, slackPlanReader, supabaseReader, vercelPlanReader } from './readers.mjs';

const billing = {
  billing_plan: 'paid', current_total_amount_usd_after_discount: '12.50', projected_total_amount_usd_after_discount: '30.00',
  usage_summary: { events: { usage: 900000, limit: null, free_tier_units: 1000000 } },
};

test('the PostHog reader turns the billing response into plain numbers and sends only a bearer header', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, auth: init.headers.authorization }); return { ok: true, status: 200, json: async () => billing }; };
  const reading = await posthogReader({ key: 'phx_secret_value', fetchImpl })();
  assert.deepEqual(reading, { used: 900000, limit: 1000000, unit: 'events (free tier)', spendUsd: 12.5, projectedSpendUsd: 30, note: 'plan paid' });
  assert.deepEqual(seen, [{ url: 'https://us.posthog.com/api/billing/', auth: 'Bearer phx_secret_value' }]);
  assert.equal(JSON.stringify(reading).includes('phx_secret_value'), false);
});

test('a failing provider call reports only the HTTP status', async () => {
  await assert.rejects(posthogReader({ key: 'phx_secret_value', fetchImpl: async () => ({ ok: false, status: 403 }) })(), error => {
    assert.match(error.message, /HTTP 403/);
    assert.equal(error.message.includes('phx_secret_value'), false);
    return true;
  });
});

test('readers register only when their key file exists', () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-readers-'));
  try {
    assert.deepEqual(Object.keys(defaultReaders({ home })), []);
    mkdirSync(join(home, '.config/fitsy'), { recursive: true });
    writeFileSync(join(home, '.config/fitsy/posthog-read.env'), 'POSTHOG_READ_KEY=phx_x\n');
    assert.deepEqual(Object.keys(defaultReaders({ home })), ['PostHog']);
    assert.equal(keyFromEnvFile(join(home, '.config/fitsy/posthog-read.env'), 'POSTHOG_READ_KEY'), 'phx_x');
    assert.equal(keyFromEnvFile(join(home, 'missing.env'), 'X'), null);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the Anthropic reader sums cents across pages into month-to-date dollars and projects the month', async () => {
  const urls = [];
  const pages = [
    { data: [{ results: [{ amount: '150.5' }, { amount: '49.5' }] }], has_more: true, next_page: 'p2' },
    { data: [{ results: [{ amount: '300' }] }, { results: [] }], has_more: false, next_page: null },
  ];
  const fetchImpl = async (url, init) => { urls.push({ url, key: init.headers['x-api-key'] }); return { ok: true, status: 200, json: async () => pages[urls.length - 1] }; };
  const reading = await anthropicReader({ key: 'sk-ant-admin-secret', fetchImpl, now: () => new Date('2026-11-10T12:00:00Z') })();
  assert.equal(reading.spendUsd, 5);
  assert.equal(reading.projectedSpendUsd, 15);
  assert.match(urls[0].url, /cost_report\?starting_at=2026-11-01T00:00:00Z&limit=31$/);
  assert.match(urls[1].url, /&page=p2$/);
  assert.equal(JSON.stringify(reading).includes('sk-ant-admin-secret'), false);
});

test('an Anthropic read failure reports only the status, and the reader registers from anthropic.env', async () => {
  await assert.rejects(anthropicReader({ key: 'sk-ant-admin-secret', fetchImpl: async () => ({ ok: false, status: 401 }) })(), error => /HTTP 401/.test(error.message) && !error.message.includes('sk-ant'));
  const home = mkdtempSync(join(tmpdir(), 'cost-readers-'));
  try {
    mkdirSync(join(home, '.config/fitsy'), { recursive: true });
    writeFileSync(join(home, '.config/fitsy/anthropic.env'), 'ANTHROPIC_ADMIN_KEY=sk-ant-x\n');
    assert.deepEqual(Object.keys(defaultReaders({ home })), ['Anthropic API']);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('the Supabase reader sums recent API requests across projects and flags unhealthy ones, without a spend figure', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(url);
    assert.equal(init.headers.authorization, 'Bearer sbp_secret');
    const body = url.endsWith('/v1/projects')
      ? [{ ref: 'a', name: 'fitsy', status: 'ACTIVE_HEALTHY' }, { ref: 'b', name: 'fitsy-dev', status: 'INACTIVE' }]
      : { result: [{ count: url.includes('/a/') ? 50 : 2 }] };
    return { ok: true, status: 200, json: async () => body };
  };
  const reading = await supabaseReader({ key: 'sbp_secret', fetchImpl })();
  assert.equal(reading.used, 52);
  assert.equal(reading.spendUsd, null);
  assert.equal(reading.note, 'not healthy: fitsy-dev');
  assert.equal(seen.length, 3);
  assert.equal(JSON.stringify(reading).includes('sbp_secret'), false);
  await assert.rejects(supabaseReader({ key: 'sbp_secret', fetchImpl: async () => ({ ok: false, status: 403 }) })(), /HTTP 403/);
});

test('the Vercel plan reader prices the plan at its list price and labels it an estimate, and refuses an unreadable plan', async () => {
  const run = () => JSON.stringify({ teams: [{ billing: { plan: 'pro', status: 'active', currency: 'usd' }, id: 'team_secret' }] });
  const reading = await vercelPlanReader({ run })();
  assert.equal(reading.spendUsd, 20);
  assert.equal(reading.estimate, 'list price');
  assert.match(reading.note, /list price \(est\.\) \$20\/seat\/month/);
  assert.equal(JSON.stringify(reading).includes('team_secret'), false);
  assert.equal((await vercelPlanReader({ run: () => JSON.stringify({ teams: [{ billing: { plan: 'enterprise' } }] }) })()).spendUsd, null);
  await assert.rejects(vercelPlanReader({ run: () => JSON.stringify({ teams: [] }) })(), /not readable/);
});

test('the RevenueCat reader compares 28-day revenue with the free threshold, estimates 1 percent above it, and sends only a bearer header', async () => {
  const seen = [];
  const body = value => ({ metrics: [{ id: 'mrr', value: 1 }, { id: 'revenue', value }] });
  const make = value => async (url, init) => { seen.push({ url, auth: init.headers.authorization }); return { ok: true, status: 200, json: async () => body(value) }; };
  const low = await revenuecatReader({ key: 'sk_secret', projectId: 'proj1', fetchImpl: make(1200) })();
  assert.deepEqual(low, { used: 1200, limit: 2500, unit: 'USD revenue, last 28 days', spendUsd: 0, projectedSpendUsd: 0, note: '1% above $2,500, estimate', estimate: 'pricing' });
  assert.equal((await revenuecatReader({ key: 'sk_secret', projectId: 'proj1', fetchImpl: make(12500) })()).spendUsd, 100);
  assert.deepEqual(seen[0], { url: 'https://api.revenuecat.com/v2/projects/proj1/metrics/overview', auth: 'Bearer sk_secret' });
  assert.equal(JSON.stringify(low).includes('sk_secret'), false);
  await assert.rejects(revenuecatReader({ key: 'sk_secret', projectId: 'p', fetchImpl: async () => ({ ok: false, status: 403 }) })(), /HTTP 403/);
  await assert.rejects(revenuecatReader({ key: 'sk_secret', projectId: 'p', fetchImpl: async () => ({ ok: true, json: async () => ({ metrics: [] }) }) })(), /no revenue metric/);
});

test('the Sentry reader reports accepted errors over 30 days against the Developer limit with a bearer header only', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, auth: init.headers.authorization }); return { ok: true, status: 200, json: async () => ({ groups: [{ by: { outcome: 'filtered' }, totals: { 'sum(quantity)': 9 } }, { by: { outcome: 'accepted' }, totals: { 'sum(quantity)': 5 } }] }) }; };
  const reading = await sentryReader({ key: 'sntryu_secret', org: 'fitsy-ui', fetchImpl })();
  assert.deepEqual(reading, { used: 5, limit: 5000, unit: 'errors, last 30 days (Developer limit)', spendUsd: null, projectedSpendUsd: null, note: 'accepted error events' });
  assert.match(seen[0].url, /^https:\/\/sentry\.io\/api\/0\/organizations\/fitsy-ui\/stats_v2\/\?/);
  assert.equal(seen[0].auth, 'Bearer sntryu_secret');
  assert.equal(JSON.stringify(reading).includes('sntryu_secret'), false);
  assert.equal((await sentryReader({ key: 'k', org: 'o', fetchImpl: async () => ({ ok: true, json: async () => ({ groups: [] }) }) })()).used, 0);
  await assert.rejects(sentryReader({ key: 'sntryu_secret', org: 'o', fetchImpl: async () => ({ ok: false, status: 403 }) })(), error => /HTTP 403/.test(error.message) && !error.message.includes('sntryu'));
});

test('the Firecrawl reader turns remaining credits into usage and refuses a response without plan credits', async () => {
  const ok = { ok: true, status: 200, json: async () => ({ success: true, data: { remainingCredits: 940, planCredits: 1000 } }) };
  const reading = await firecrawlReader({ key: 'fc-secret', fetchImpl: async (url, init) => { assert.equal(init.headers.authorization, 'Bearer fc-secret'); return ok; } })();
  assert.deepEqual(reading, { used: 60, limit: 1000, unit: 'credits this period', spendUsd: null, projectedSpendUsd: null, note: 'plan price not exposed by the API' });
  assert.equal(JSON.stringify(reading).includes('fc-secret'), false);
  await assert.rejects(firecrawlReader({ key: 'fc-secret', fetchImpl: async () => ({ ok: true, json: async () => ({ data: {} }) }) })(), /no plan credits/);
  await assert.rejects(firecrawlReader({ key: 'fc-secret', fetchImpl: async () => ({ ok: false, status: 401 }) })(), /HTTP 401/);
});

// Intent: net profit counts OpenRouter from a read-only usage read of the kept key instead of listing it as missing. The body is
// the documented GET /api/v1/key answer; its limit and lifetime usage are a real read of that key, the monthly use is made up.
const OPENROUTER_KEY = 'sk-or-fixture-openrouter-key-1234567890';
const openrouterKey = {
  data: {
    label: 'sk-or-v1-0e6...1c96', limit: 10, limit_remaining: 6.608783959, limit_reset: null, include_byok_in_limit: false,
    usage: 3.391216041, usage_daily: 0, usage_weekly: 0.80328, usage_monthly: 0.80328,
    byok_usage: 0, byok_usage_daily: 0, byok_usage_weekly: 0, byok_usage_monthly: 0,
    is_free_tier: false, is_management_key: false, is_provisioning_key: false, creator_user_id: 'user_2dHFtVWx2n56w6HkM0000000000',
  },
};

test('the OpenRouter reader turns the key\'s credit use this UTC month into dollars and a month-end projection, with a bearer header only', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, headers: init.headers }); return { ok: true, status: 200, json: async () => openrouterKey }; };
  const reading = await openrouterReader({ key: OPENROUTER_KEY, fetchImpl, now: () => new Date('2026-12-10T12:00:00Z') })();
  // $0.80328 over 10 of December's 31 days projects to $2.49.
  assert.deepEqual(reading, { used: null, limit: null, unit: 'usd', spendUsd: 0.8, projectedSpendUsd: 2.49, note: "month to date, this key's credit use" });
  assert.deepEqual(seen, [{ url: 'https://openrouter.ai/api/v1/key', headers: { authorization: `Bearer ${OPENROUTER_KEY}` } }]);
});

test('an OpenRouter read failure reports only the status, and an answer without monthly usage is refused, never read as $0', async () => {
  await assert.rejects(openrouterReader({ key: OPENROUTER_KEY, fetchImpl: async () => ({ ok: false, status: 401 }) })(), error => /HTTP 401/.test(error.message) && !error.message.includes(OPENROUTER_KEY));
  const older = { ...openrouterKey.data };
  delete older.usage_monthly;
  await assert.rejects(openrouterReader({ key: OPENROUTER_KEY, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: older }) }) })(), /no monthly usage/);
});

// Intent: the Places and Brave cost task, "Google Places photo fallback and Brave Search usage are read month to date, so their cost
// rows are measured instead of unknown". Bodies have the shapes Brave's Admin API and Cloud Monitoring document; the counts are made up.
const braveUsage = results => ({
  object: 'list', data: [{ object: 'usage_bucket', starting_at: '2026-12-01T00:00:00Z', ending_at: '2027-01-01T00:00:00Z', results }],
  api_keys: {}, has_more: false, next_page: null, data_refreshed_at: '2026-12-15T11:55:00Z',
  plans: {
    plan_mN9search: { name: 'Search', billing_model: 'metered_postpaid', billed_on: ['requests'] },
    plan_pQ2answers: { name: 'Answers', billing_model: 'metered_postpaid', billed_on: ['queries', 'input_tokens', 'output_tokens'] },
  },
});
const searchRow = requests => ({ api_key_id: null, endpoint: null, plan_id: 'plan_mN9search', requests, queries: null, input_tokens: null, output_tokens: null });
const ok = body => ({ ok: true, status: 200, json: async () => body });
const DEC_15 = () => new Date('2026-12-15T12:00:00Z');

test('the Brave reader prices this UTC month\'s Search requests after the free $5 credit, with a bearer header only', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, auth: init.headers.authorization }); return ok(braveUsage([searchRow(1840)])); };
  const reading = await braveUsageReader({ key: 'bsk_admin_live_secret', fetchImpl, now: DEC_15 })();
  // 1,840 x $0.005 = $9.20 less the $5 credit; the month-end pace is 1,840 / 15 x 31 = 3,802.67 requests, $19.01 less $5.
  assert.deepEqual(reading, {
    used: 1840, limit: null, unit: 'Search requests this month', spendUsd: 4.2, projectedSpendUsd: 14.01,
    note: 'since 2026-12-01 UTC; $5 per 1K requests after the free $5 monthly credit',
  });
  assert.deepEqual(seen, [{ url: 'https://api.search.brave.com/admin/v1/usage?starting_at=2026-12-01T00:00:00Z&bucket_width=1mo&group_by=plan_id&limit=1', auth: 'Bearer bsk_admin_live_secret' }]);
  assert.equal(JSON.stringify(reading).includes('bsk_admin_live_secret'), false);
  const inCredit = await braveUsageReader({ key: 'k', fetchImpl: async () => ok(braveUsage([searchRow(600)])), now: DEC_15 })();
  assert.equal(inCredit.spendUsd, 0, '600 requests cost $3, inside the credit');
});

test('Brave usage on a plan without a price leaves spend blank, and a missing month or refused key fails the read', async () => {
  const answers = { api_key_id: null, endpoint: null, plan_id: 'plan_pQ2answers', requests: null, queries: 12, input_tokens: 9000, output_tokens: 3000 };
  const reading = await braveUsageReader({ key: 'k', fetchImpl: async () => ok(braveUsage([searchRow(10), answers])), now: DEC_15 })();
  assert.equal(reading.spendUsd, null);
  assert.equal(reading.projectedSpendUsd, null);
  assert.equal(reading.note, 'usage on Answers has no price here, so spend is not counted');
  const november = { ...braveUsage([]), data: [{ object: 'usage_bucket', starting_at: '2026-11-01T00:00:00Z', ending_at: '2026-12-01T00:00:00Z', results: [] }] };
  await assert.rejects(braveUsageReader({ key: 'k', fetchImpl: async () => ok(november), now: DEC_15 })(), /no bucket for this month/);
  await assert.rejects(braveUsageReader({ key: 'bsk_admin_live_secret', fetchImpl: async () => ({ ok: false, status: 401 }) })(), error => /HTTP 401/.test(error.message) && !error.message.includes('bsk_'));
});

test('Brave usage split across pages sums every page of this month, and pages that never end fail the read', async () => {
  // Intent: no part of this month's Brave usage is left out; Brave documents has_more and next_page, and a page can end early.
  const seen = [];
  const searchOnly = { plan_mN9search: { name: 'Search', billing_model: 'metered_postpaid', billed_on: ['requests'] } };
  const pages = {
    '': { ...braveUsage([searchRow(1000)]), plans: searchOnly, has_more: true, next_page: 'MjAyNi0xMi0wMQ' },
    MjAyNi0xMi0wMQ: { ...braveUsage([searchRow(840)]), plans: searchOnly, has_more: true, next_page: 'MjAyNi0xMi0wMg' },
    MjAyNi0xMi0wMg: { ...braveUsage([]), plans: {} },
  };
  const fetchImpl = async url => { seen.push(url); return ok(pages[new URL(url).searchParams.get('page') ?? '']); };
  const reading = await braveUsageReader({ key: 'k', fetchImpl, now: DEC_15 })();
  assert.equal(reading.used, 1840);
  assert.equal(reading.spendUsd, 4.2, '1,840 x $0.005 = $9.20 less the $5 credit');
  assert.equal(seen[1], 'https://api.search.brave.com/admin/v1/usage?starting_at=2026-12-01T00:00:00Z&bucket_width=1mo&group_by=plan_id&limit=1&page=MjAyNi0xMi0wMQ');
  const endless = async () => ok({ ...braveUsage([searchRow(1)]), has_more: true, next_page: 'again' });
  await assert.rejects(braveUsageReader({ key: 'k', fetchImpl: endless, now: DEC_15 })(), /more than five pages/);
});

const GOOGLE_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 });
const CREDENTIALS = {
  type: 'service_account', project_id: 'fitsy-places', private_key_id: '4f1c0d', client_email: 'fitsy-cost-reader@fitsy-places.iam.gserviceaccount.com',
  private_key: GOOGLE_KEYS.privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token',
};
const placesSeries = (method, codeClass, count) => ({
  metric: { type: 'serviceruntime.googleapis.com/api/request_count', labels: { protocol: 'http', response_code: codeClass === '2xx' ? '200' : '429', response_code_class: codeClass } },
  resource: { type: 'consumed_api', labels: { project_id: 'fitsy-places', service: 'places.googleapis.com', method: `google.maps.places.v1.Places.${method}`, version: 'v1', location: 'global', credential_id: 'apikey:2b6e' } },
  metricKind: 'DELTA', valueType: 'INT64', points: [{ interval: { startTime: '2026-12-01T08:00:00Z', endTime: '2026-12-15T12:00:00Z' }, value: { int64Value: String(count) } }],
});
function google(series) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') return ok({ access_token: 'ya29.fixture-token', expires_in: 3599, token_type: 'Bearer' });
    return ok({ timeSeries: series, unit: '1' });
  };
  return { seen, fetchImpl };
}

test('the Google Places reader signs in as the service account and prices successful requests after each free cap', async () => {
  const { seen, fetchImpl } = google([placesSeries('SearchText', '2xx', 6200), placesSeries('SearchText', '4xx', 35), placesSeries('GetPhotoMedia', '2xx', 1450)]);
  const reading = await googlePlacesReader({ credentials: CREDENTIALS, fetchImpl, now: DEC_15 })();
  // Text Search Pro: 1,200 past 5,000 free at $0.032 is $38.40; photos: 450 past 1,000 free at $0.007 is $3.15. At Pacific day 15
  // the pace is 31/15: 12,813.33 searches ($250.03) and 2,996.67 photos ($13.98).
  assert.deepEqual(reading, {
    used: 7650, limit: null, unit: 'successful requests this month', spendUsd: 41.55, projectedSpendUsd: 264,
    note: 'Text Search Pro 6200 (5000 free), Place Details Photos 1450 (1000 free) since the 1st, Pacific Time',
  });
  const [token, monitoring] = seen;
  assert.equal(token.init.method, 'POST');
  const form = new URLSearchParams(token.init.body);
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const [header, claims, signature] = form.get('assertion').split('.');
  assert.ok(verify('sha256', Buffer.from(`${header}.${claims}`), GOOGLE_KEYS.publicKey, Buffer.from(signature, 'base64url')), 'signed with the key file\'s private key');
  const { iss, scope, aud, iat, exp } = JSON.parse(Buffer.from(claims, 'base64url').toString());
  assert.deepEqual({ iss, scope, aud, life: exp - iat }, { iss: CREDENTIALS.client_email, scope: 'https://www.googleapis.com/auth/monitoring.read', aud: 'https://oauth2.googleapis.com/token', life: 600 });
  const asked = new URL(monitoring.url);
  assert.equal(asked.pathname, '/v3/projects/fitsy-places/timeSeries');
  assert.equal(asked.searchParams.get('interval.startTime'), '2026-12-01T08:00:00.000Z');
  assert.equal(asked.searchParams.get('aggregation.alignmentPeriod'), `${(Date.parse('2026-12-15T12:00:00Z') - Date.parse('2026-12-01T08:00:00Z')) / 1000}s`);
  assert.match(asked.searchParams.get('filter'), /resource\.labels\.service="places\.googleapis\.com"/);
  assert.equal(monitoring.init.headers.authorization, 'Bearer ya29.fixture-token');
  const text = JSON.stringify(reading);
  assert.equal(text.includes('ya29') || text.includes(CREDENTIALS.private_key.split('\n')[3]), false);
  const inCaps = await googlePlacesReader({ credentials: CREDENTIALS, fetchImpl: google([placesSeries('SearchText', '2xx', 4000), placesSeries('GetPhotoMedia', '2xx', 900)]).fetchImpl, now: DEC_15 })();
  assert.equal(inCaps.spendUsd, 0, 'inside both free caps');
});

test('a Places method without a price leaves spend blank, and a bad key file or a refused read fails', async () => {
  const reading = await googlePlacesReader({ credentials: CREDENTIALS, fetchImpl: google([placesSeries('GetPhotoMedia', '2xx', 20), placesSeries('SearchNearby', '2xx', 3)]).fetchImpl, now: DEC_15 })();
  assert.equal(reading.spendUsd, null);
  assert.equal(reading.note, 'SearchNearby has no price here, so spend is not counted');
  assert.equal((await googlePlacesReader({ credentials: CREDENTIALS, fetchImpl: google([]).fetchImpl, now: DEC_15 })()).spendUsd, 0, 'no requests this month');
  await assert.rejects(googlePlacesReader({ credentials: {}, fetchImpl: google([]).fetchImpl })(), /not a service account key/);
  await assert.rejects(googlePlacesReader({ credentials: CREDENTIALS, fetchImpl: async () => ({ ok: false, status: 400 }) })(), /token request failed \(HTTP 400\)/);
  const refused = async url => (url.includes('oauth2') ? ok({ access_token: 'ya29.fixture-token' }) : { ok: false, status: 403 });
  await assert.rejects(googlePlacesReader({ credentials: CREDENTIALS, fetchImpl: refused })(), error => /monitoring read failed \(HTTP 403\)/.test(error.message) && !error.message.includes('ya29'));
});

test('the Places month starts at midnight Pacific Time, under daylight saving time too', () => {
  assert.equal(pacificMonthStart(new Date('2026-12-15T12:00:00Z')).toISOString(), '2026-12-01T08:00:00.000Z');
  assert.equal(pacificMonthStart(new Date('2026-07-15T12:00:00Z')).toISOString(), '2026-07-01T07:00:00.000Z');
  // 7 PM on Nov 30 in Los Angeles is already Dec 1 in UTC, but Google still counts it in November.
  assert.equal(pacificMonthStart(new Date('2026-12-01T03:00:00Z')).toISOString(), '2026-11-01T07:00:00.000Z');
});

test('the Brave and Google Places readers register from their key files, and an unreadable Google file fails its read', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-readers-'));
  try {
    const config = join(home, '.config/fitsy');
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'brave-admin.env'), 'BRAVE_ADMIN_KEY=bsk_admin_live_x\n');
    writeFileSync(join(config, 'google-monitoring.json'), JSON.stringify(CREDENTIALS));
    assert.deepEqual(Object.keys(defaultReaders({ home })), ['Brave Search API', 'Google Places']);
    writeFileSync(join(config, 'google-monitoring.json'), '{ not json');
    await assert.rejects(defaultReaders({ home })['Google Places'](), /not a service account key/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// Intent: Upstash, Resend, Slack and Expo EAS costs come from read-only provider reads instead of hand-entered rows (Dec 29 cost reads brief).
// The Expo reply is the shape `eas account:usage --json` prints for a Free account, which leaves null fields out.
const expoFree = {
  account: { name: 'example-owner', plan: 'Free', billingPeriod: { start: '2026-12-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z', daysElapsed: 29, daysRemaining: 3, totalDays: 31 } },
  builds: { plan: { used: 7, limit: 30, percentUsed: 23 }, overage: { count: 0, costCents: 0, byWorkerSize: [] }, byPlatformAndSize: [{ platform: 'IOS', resourceClass: 'MEDIUM', count: 7 }] },
  updates: { uniqueUpdaters: { plan: { used: 40, limit: 1000, percentUsed: 4 }, overage: { count: 0, costCents: 0 } }, overageCostCents: 0 },
  billing: { addons: [], estimated: { overageCents: 0, totalCents: 0 } },
  billingUrl: 'https://expo.dev/accounts/example-owner/settings/billing',
};

// The stand-in answers as eas-cli 18.7.0 does: whoami prints the username, then the email, and account:usage --json without an account
// name exits non-zero.
const eas = usage => (...args) => {
  if (args[1] === 'whoami') return 'example-owner\nowner@example.com\n';
  if (args[1] === 'account:usage' && args[2] === 'example-owner' && args[3] === '--json') return JSON.stringify(usage);
  throw new Error(`Command failed: ${args.join(' ')}`);
};

test('the Expo reader names the signed-in account to eas account:usage and reports builds against the plan and Expo\'s estimated bill', async () => {
  const calls = [];
  const reading = await expoUsageReader({ run: (...args) => { calls.push(args); return eas(expoFree)(...args); } })();
  assert.deepEqual(calls, [['eas', 'whoami'], ['eas', 'account:usage', 'example-owner', '--json']]);
  assert.deepEqual(reading, { used: 7, limit: 30, unit: 'builds this billing period', spendUsd: 0, projectedSpendUsd: 0, note: 'plan Free, bill so far for 2026-12-01 to 2027-01-01' });
  const starter = { ...expoFree, account: { ...expoFree.account, plan: 'Starter' }, billing: { addons: [], estimated: { recurringCents: 1900, overageCents: 450, totalCents: 2350 } } };
  assert.equal((await expoUsageReader({ run: eas(starter) })()).spendUsd, 23.5, '$19 plan plus $4.50 overage');
  assert.equal(JSON.stringify(reading).includes('example-owner'), false, 'the account name stays out');
  await assert.rejects(expoUsageReader({ run: eas({ builds: expoFree.builds }) })(), /no estimated bill/);
  await assert.rejects(expoUsageReader({ run: () => 'Not logged in\n' })(), error => error.message === 'eas whoami named no account', 'whoami output that is not a username is not passed on');
});

// The Resend reply is the documented GET /usage response (resend.com/docs/api-reference/usage/retrieve-usage).
const resendFree = {
  object: 'usage',
  emails: {
    daily: { used: 10, limit: 100, sent: 8, received: 2, resets_at: '2026-12-30T00:00:00.000Z' },
    monthly: { used: 100, limit: 3000, sent: 80, received: 20, resets_at: '2027-01-01T00:00:00.000Z' },
  },
  contacts: { used: 10, limit: 3000 }, segments: { used: 1, limit: 3 }, broadcasts: { used: 2, limit: null },
  ai_credits: { used: 5, limit: 100, next_increase_at: null }, automation_runs: { used: 3, limit: 10000, resets_at: '2027-01-01T00:00:00.000Z' },
  domains: { used: 1, limit: 1 }, rate_limit: { limit: 1000, duration: '1000ms' },
};

test('the Resend reader reads monthly emails, prices the free plans at $0 and leaves a paid plan for its saved charge', async () => {
  const seen = [];
  const reply = body => async (url, init) => { seen.push({ url, auth: init.headers.authorization }); return { ok: true, status: 200, json: async () => body }; };
  const free = await resendUsageReader({ key: 're_secret', fetchImpl: reply(resendFree) })();
  assert.deepEqual(free, { used: 100, limit: 3000, unit: 'emails this month', spendUsd: 0, projectedSpendUsd: 0, note: 'free plans: daily and segment caps present' });
  assert.deepEqual(seen[0], { url: 'https://api.resend.com/usage', auth: 'Bearer re_secret' });
  const sending = { ...resendFree, emails: { ...resendFree.emails, daily: { ...resendFree.emails.daily, limit: null }, monthly: { ...resendFree.emails.monthly, limit: 50000 } } };
  assert.deepEqual([(await resendUsageReader({ key: 're_secret', fetchImpl: reply(sending) })()).spendUsd, (await resendUsageReader({ key: 're_secret', fetchImpl: reply({ ...resendFree, segments: { used: 1, limit: null } }) })()).spendUsd], [null, null], 'a sending or a contacts subscription has a price the reply does not carry');
  assert.equal(JSON.stringify(free).includes('re_secret'), false);
  await assert.rejects(resendUsageReader({ key: 're_secret', fetchImpl: async () => ({ ok: false, status: 401 }) })(), error => /HTTP 401/.test(error.message) && !error.message.includes('re_secret'));
  await assert.rejects(resendUsageReader({ key: 're_secret', fetchImpl: reply({ object: 'usage' }) })(), /no monthly email quota/);
});

// The Slack replies are team.billing.info's documented ones (docs.slack.dev/reference/methods/team.billing.info), plus the empty plan a
// free workspace answers with.
test('the Slack reader prices the free plan at $0, names a paid plan without a price and reports a refused token by its code only', async () => {
  const seen = [];
  const reply = body => async (url, init) => { seen.push({ url, method: init.method, auth: init.headers.authorization }); return { ok: true, status: 200, json: async () => body }; };
  const free = await slackPlanReader({ key: 'xoxb-secret', fetchImpl: reply({ ok: true, plan: 'free' }) })();
  assert.deepEqual(free, { used: null, limit: null, unit: null, spendUsd: 0, projectedSpendUsd: 0, note: 'plan free' });
  assert.deepEqual(seen[0], { url: 'https://slack.com/api/team.billing.info', method: 'POST', auth: 'Bearer xoxb-secret' });
  assert.deepEqual(await slackPlanReader({ key: 'xoxb-secret', fetchImpl: reply({ ok: true, plan: '' }) })(), free);
  const pro = await slackPlanReader({ key: 'xoxb-secret', fetchImpl: reply({ ok: true, plan: 'std' }) })();
  assert.deepEqual([pro.spendUsd, pro.note], [null, 'plan Pro: per-seat price not in the reply']);
  await assert.rejects(slackPlanReader({ key: 'xoxb-secret', fetchImpl: reply({ ok: false, error: 'missing_scope' }) })(), /\(missing_scope\)/);
  await assert.rejects(slackPlanReader({ key: 'xoxb-secret', fetchImpl: reply({ ok: false, error: 'xoxb-secret' }) })(), error => /\(no plan\)/.test(error.message) && !error.message.includes('xoxb'));
  await assert.rejects(slackPlanReader({ key: 'xoxb-secret', fetchImpl: async () => ({ ok: false, status: 503 }) })(), /HTTP 503/);
});

test('the Resend and Slack readers register from their own key files, and the refresh checks both keys', () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-readers-'));
  try {
    mkdirSync(join(home, '.config/fitsy'), { recursive: true });
    writeFileSync(join(home, '.config/fitsy/resend.env'), 'RESEND_USAGE_KEY=re_usage\n');
    writeFileSync(join(home, '.config/fitsy/slack-billing.env'), 'SLACK_BILLING_TOKEN=xoxp-billing\n');
    assert.deepEqual(Object.keys(defaultReaders({ home })), ['Resend', 'Slack']);
    assert.deepEqual(costKeys({ home }), ['re_usage', 'xoxp-billing']);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
