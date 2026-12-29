import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { anthropicReader, defaultReaders, firecrawlReader, keyFromEnvFile, posthogReader, revenuecatReader, sentryReader, supabaseReader, vercelPlanReader } from './readers.mjs';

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
