// Intent: no key value reaches any output, and a source with no key shows no numbers. Provider responses are the shapes the
// live APIs answered with; key values here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { refresh } from './refresh.mjs';
import { parseCsv, readAppStoreInstalls, readAxiom, readMeta, readFlags, readMobileFlagDefaults, readPosthog, readPosthogFlags, readRevenuecat, readVercelFlags } from './sources.mjs';

const KEY = 'sk_fixture_read_key_1234567890';
const CHARTS_KEY = 'sk_fixture_charts_key_0987654321';
const NOW = new Date('2026-12-21T15:00:00Z');

const revenuecat = extra => ({
  currency: 'USD',
  metrics: [
    { description: 'In total', id: 'active_trials', name: 'Active Trials', object: 'overview_metric', period: 'P0D', unit: '#', value: 2 },
    { description: 'In total', id: 'active_subscriptions', name: 'Active Subscriptions', object: 'overview_metric', period: 'P0D', unit: '#', value: 0 },
    { description: 'Monthly Recurring Revenue', id: 'mrr', name: 'MRR', object: 'overview_metric', period: 'P28D', unit: '$', value: 0, ...extra },
  ],
});

const feed = title => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <title>Fitsy</title>
 <entry>
  <yt:videoId>lQMAhu_4JIQ</yt:videoId>
  <title>${title}</title>
  <published>2026-12-20T19:30:29+00:00</published>
  <media:group><media:community><media:statistics views="206"/></media:community></media:group>
 </entry>
</feed>`;

// A Sales key of the same kind as App Store Connect's: a P-256 key in a PKCS #8 PEM, made for the tests.
const SALES_PEM = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });

async function withHome(run, { title = 'What&#39;s in this drunken noodles from Pho VT? | East Hollywood eats #3', revenue = () => Response.json(revenuecat()), youtube = () => new Response(feed(title)), env = {}, meta = () => new Response('{}', { status: 500 }), sales = null, files = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'metrics-'));
  try {
    const config = join(home, '.config/fitsy');
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'revenuecat.env'), `REVENUECAT_METRICS_READ_KEY=${KEY}\nREVENUECAT_PROJECT_ID=proj1\n`);
    for (const [name, content] of Object.entries(files)) writeFileSync(join(config, name), content);
    if (sales) {
      writeFileSync(join(config, 'appstoreconnect.env'), 'ASC_VENDOR_NUMBER=80000001\nASC_KEY_ID=H9R7DK4G6Y\nASC_ISSUER_ID=issuer-1\n');
      mkdirSync(join(home, '.appstoreconnect'));
      writeFileSync(join(home, '.appstoreconnect/AuthKey_H9R7DK4G6Y.p8'), SALES_PEM);
    }
    const fetchImpl = async (url, init) => url.startsWith('https://api.revenuecat.com/') ? revenue(url)
      : url.startsWith('https://graph.facebook.com/') ? meta(url, init)
      : url.startsWith('https://api.appstoreconnect.apple.com/') ? sales(new URL(url).searchParams.get('filter[reportDate]'))
      : youtube();
    const out = join(config, 'metrics');
    await run({ out, start: () => refresh({ home, env, now: NOW, fetchImpl }) });
  } finally { rmSync(home, { recursive: true, force: true }); }
}

const written = out => ['snapshot.json', 'data.json', 'history.jsonl', 'fitsy-metrics.html'].map(name => readFileSync(join(out, name), 'utf8')).join('\n');

test('a source with no key file is not connected and carries no numbers', async () => {
  await withHome(async ({ out, start }) => {
    const { snapshot } = await start();
    for (const id of ['posthog', 'axiom', 'sentry', 'supabase', 'meta', 'instagram', 'tiktok', 'x', 'installs', 'cost']) {
      assert.equal(snapshot.sources[id].status, 'not_connected', id);
      assert.equal(id in snapshot, false, `${id} has data`);
    }
    assert.equal(snapshot.revenuecat.activeTrials, 2);
    assert.equal(snapshot.youtube.videos[0].title, "What's in this drunken noodles from Pho VT? | East Hollywood eats #3");
    assert.equal(snapshot.youtube.videos[0].views, 206);
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'snapshot.json'), 'utf8')), snapshot);
  });
});

test('a key-shaped field a provider adds never reaches any output', async () => {
  await withHome(async ({ out, start }) => {
    await start();
    assert.doesNotMatch(written(out), /sk_live_leaked/);
  }, { revenue: () => Response.json(revenuecat({ api_key: 'sk_live_leaked_abcdefgh' })) });
});

test('a refused key shows only the status, never the response that echoes the key', async () => {
  await withHome(async ({ out, start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.revenuecat.status, 'not_connected');
    assert.match(snapshot.sources.revenuecat.note, /HTTP 401/);
    assert.equal(written(out).includes(KEY), false);
  }, { revenue: () => new Response(`bad key ${KEY}`, { status: 401 }) });
});

// Intent: a source that needs no key never claims a key was refused or asks for a need it does not have.
test('a refused read of the keyless YouTube feed is a failed read, not a refused key', async () => {
  await withHome(async ({ start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.youtube.status, 'error');
    assert.equal(snapshot.sources.youtube.note, 'Last read failed: HTTP 403');
  }, { youtube: () => new Response('denied', { status: 403 }) });
});

// Intent: the Dec 29 brief's "Extend the secret check to data.json and to the cost collector's keys", which covers the Brave and
// Google usage keys the Places and Brave cost task added.
const ANTHROPIC_ADMIN_KEY = 'sk-ant-admin01-fixture-cost-key-1234567890';
const OPENROUTER_KEY = 'sk-or-fixture-openrouter-key-1234567890';
const BRAVE_ADMIN_KEY = 'bsk_admin_live_fixtureCostKey1234567890abcd';
const GOOGLE_PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const GOOGLE_KEY_FILE = JSON.stringify({ type: 'service_account', project_id: 'fitsy', private_key: GOOGLE_PEM, client_email: 'fitsy-cost-reader@fitsy.iam.gserviceaccount.com' });
test('nothing is written when a read key or a cost collector key turns up in a published field', async () => {
  const salesKeyLine = SALES_PEM.split('\n')[2];
  for (const [key, options] of [
    [KEY, {}], [CHARTS_KEY, { env: { REVENUECAT_CHARTS_KEY: CHARTS_KEY } }], [salesKeyLine, { sales: () => salesMissing(NO_SALES) }],
    [ANTHROPIC_ADMIN_KEY, { files: { 'anthropic.env': `ANTHROPIC_ADMIN_KEY=${ANTHROPIC_ADMIN_KEY}\n` } }],
    [OPENROUTER_KEY, { env: { OPENROUTER_API_KEY: OPENROUTER_KEY } }],
    [BRAVE_ADMIN_KEY, { files: { 'brave-admin.env': `BRAVE_ADMIN_KEY=${BRAVE_ADMIN_KEY}\n` } }],
    [GOOGLE_PEM.split('\n')[5], { files: { 'google-monitoring.json': GOOGLE_KEY_FILE } }],
  ]) {
    await withHome(async ({ out, start }) => {
      await assert.rejects(start(), /key value reached the snapshot/);
      for (const name of ['snapshot.json', 'data.json', 'fitsy-metrics.html']) assert.equal(existsSync(join(out, name)), false, name);
    }, { title: `Leaked ${key}`, ...options });
  }
});

test('a video title cannot close the inlined snapshot script', async () => {
  await withHome(async ({ out, start }) => {
    await start();
    const page = readFileSync(join(out, 'fitsy-metrics.html'), 'utf8');
    const inlined = /<script id="inline-snapshot" type="application\/json">(.*?)<\/script>/s.exec(page)[1];
    assert.equal(JSON.parse(inlined).youtube.videos[0].title, '</script><b>noodles</b>');
  }, { title: '&lt;/script&gt;&lt;b&gt;noodles&lt;/b&gt;' });
});

// Intent: the captain's Dec 25 ask for blended ROAS "against Meta ads spend". Revenue covers the same complete Los Angeles days
// as the spend it is set against. Bodies have the shape the live /metrics/revenue endpoint answered with; the amounts are made up.
test('revenue is read for each range over the complete days that end yesterday', async () => {
  const asked = [];
  const totals = { '2026-12-14': 19.99, '2026-11-23': 59.97, '2026-09-22': 79.96 };
  const fetchImpl = async url => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/metrics/overview')) return Response.json(revenuecat());
    asked.push([searchParams.get('start_date'), searchParams.get('end_date'), searchParams.get('currency')]);
    const start = searchParams.get('start_date');
    return Response.json({ currency: 'USD', end_date: searchParams.get('end_date'), object: 'revenue_metric', revenue_type: 'revenue', start_date: start, value: totals[start] });
  };
  const { data } = await readRevenuecat({ key: KEY, projectId: 'proj1', fetchImpl, now: NOW });
  assert.deepEqual(asked, [['2026-12-14', '2026-12-20', 'USD'], ['2026-11-23', '2026-12-20', 'USD'], ['2026-09-22', '2026-12-20', 'USD']]);
  assert.deepEqual(data.revenue, { 7: 19.99, 28: 59.97, 90: 79.96 });
});

// Intent: the captain's Dec 25 ask for "RevenueCat trials" and cost per trial. The chart body has the shape the live New Trials
// chart answered with (UTC midnight cohorts in seconds, measure 0, resolution day); the counts are made up.
const trialPoint = (day, value) => ({ cohort: Date.parse(`${day}T00:00:00Z`) / 1000, incomplete: false, measure: 0, value });
const newTrials = points => ({ category: 'trials', display_name: 'New Trials', object: 'chart_data', resolution: 'day', segments: null, values: points });

test('new trials add up per range from the daily New Trials chart, read with the charts key', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/charts/trials_new')) {
      seen.push([init.headers.authorization, searchParams.get('resolution'), searchParams.get('start_date'), searchParams.get('end_date')]);
      return Response.json(newTrials([trialPoint('2026-09-22', 0), trialPoint('2026-12-01', 1), trialPoint('2026-12-17', 2), trialPoint('2026-12-20', 0)]));
    }
    return Response.json(pathname.endsWith('/metrics/overview') ? revenuecat() : { object: 'revenue_metric', value: 0 });
  };
  const { data, status } = await readRevenuecat({ key: KEY, projectId: 'proj1', fetchImpl, now: NOW, chartsKey: CHARTS_KEY });
  assert.deepEqual(seen, [[`Bearer ${CHARTS_KEY}`, '0', '2026-09-22', '2026-12-20']]);
  assert.deepEqual(data.trials, { 7: 2, 28: 3, 90: 3 });
  assert.equal(status, 'connected');
});

test('a refused charts key leaves revenue standing, marks RevenueCat partial and reaches no output', async () => {
  await withHome(async ({ out, start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.revenuecat.status, 'partial');
    assert.match(snapshot.sources.revenuecat.note, /new trials could not be read \(HTTP 403\)/);
    assert.equal(snapshot.revenuecat.trials, null);
    assert.equal(snapshot.revenuecat.activeTrials, 2);
    assert.equal(written(out).includes(CHARTS_KEY), false);
  }, {
    env: { REVENUECAT_CHARTS_KEY: CHARTS_KEY },
    revenue: url => (url.includes('/charts/') ? new Response(`denied ${CHARTS_KEY}`, { status: 403 }) : Response.json(revenuecat())),
  });
});

// Intent: the revenue reads added for ROAS never take down the overview that read before them (reviewer finding on PR 1200).
test('a failed revenue read leaves the overview and new trials standing and marks RevenueCat partial', async () => {
  const fetchImpl = async url => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/metrics/overview')) return Response.json(revenuecat());
    if (pathname.endsWith('/charts/trials_new')) return Response.json(newTrials([trialPoint('2026-12-17', 1)]));
    return new Response('upstream unavailable', { status: 503 });
  };
  const { status, note, data } = await readRevenuecat({ key: KEY, projectId: 'proj1', fetchImpl, now: NOW, chartsKey: CHARTS_KEY });
  assert.equal(status, 'partial');
  assert.equal(note, 'Overview metrics as of this read; revenue could not be read (HTTP 503)');
  assert.equal(data.revenue, null);
  assert.deepEqual(data.trials, { 7: 1, 28: 1, 90: 1 });
  assert.equal(data.activeTrials, 2);
});

// Intent: the dashboard shows key funnel events and weekly retention. Rows are the counts the project's funnel and cohort
// queries returned for the 28 days before NOW.
test('funnel levels count everyone who got at least that far, and a week nobody returned stays in place as zero', async () => {
  const answer = sql => {
    if (sql.includes('windowFunnel')) return [[0, 1, 19], [0, 2, 3], [1, 1, 2]];
    if (sql.includes('arrayMin')) return [['2026-11-09', '2026-11-09', 3], ['2026-11-09', '2026-11-16', 1], ['2026-11-09', '2026-11-23', 1], ['2026-11-09', '2026-11-30', 1], ['2026-11-09', '2026-12-14', 1], ['2026-11-30', '2026-11-30', 2]];
    if (sql.includes('active_days')) return [['2026-12-14', 0, 2]];
    return sql.includes('arrayJoin') ? [['2026-12-20', 2, 19]] : [['2026-12-20', 2, 3, 0, 0, 0, 2]];
  };
  const fetchImpl = async (url, { body }) => Response.json({ results: answer(JSON.parse(body).query.query) });
  const { data } = await readPosthog({ key: KEY, projectId: '1', host: 'https://us.posthog.com', fetchImpl, now: NOW });
  assert.deepEqual(data.funnel[28], { real: [2, 0, 0, 0, 0, 0], all: [24, 3, 0, 0, 0, 0] });
  assert.deepEqual(data.retention.real, [{ week: '2026-11-09', weeks: [3, 1, 1, 1, 0, 1] }, { week: '2026-11-30', weeks: [2, 0, 0] }]);
  assert.deepEqual(data.days.at(-1), { date: '2026-12-20', dau: 2, dauAll: 3, signups: 0, signupsAll: 0, searches: 0, searchesAll: 2, wau: 2, wauAll: 19 });
  assert.equal(data.days.length, 90);
});

// Intent: the Axiom panel reads the live API. It answered HTTP 400 to bin() over an expression and returned a second table
// beside the result of a query that uses extend; both shapes are what the live API sent.
test('axiom queries bin a named field and read the first table when a second one comes back', async () => {
  const asked = [];
  const table = (fields, columns) => ({ status: { isPartial: false }, tables: [{ fields: fields.map(name => ({ name })), columns }, { fields: [{ name: 'extra' }], columns: [[1]] }] });
  const fetchImpl = async (url, { body }) => {
    const { apl } = JSON.parse(body);
    asked.push(apl);
    assert.doesNotMatch(apl, /bin\(_time/);
    if (apl.includes('by day=')) return Response.json(table(['day', 'requests', 'errors5xx', 'errors4xx', 'p95'], [['2026-12-20T00:00:00Z'], [40], [1], [3], [220]]));
    if (apl.includes('by route')) return Response.json(table(['route', 'method', 'errors'], [['/api/search'], ['GET'], [1]]));
    return Response.json(table(['requests', 'errors5xx', 'errors4xx', 'p95'], [[40], [1], [3], [220]]));
  };
  const { data } = await readAxiom({ token: KEY, fetchImpl, now: NOW });
  assert.deepEqual(data.days.at(-1), { date: '2026-12-20', requests: 40, errors5xx: 1, errors4xx: 3, p95: 220, logErrors: 0 });
  assert.deepEqual(data.ranges[28].routes, [{ route: '/api/search', method: 'GET', errors: 1 }]);
});

// Intent: the captain's Dec 23 words "we need it to work in dashboard". Responses have the live Marketing API's shape: numbers as
// strings, insights split over two pages, insight days as date_start, a next link on Meta's host. IDs are made up.
const GRAPH = 'https://graph.facebook.com/v27.0';
const TOKEN = 'EAAfixturemetatoken1234567890';
const page = (data, next) => Response.json(next ? { data, paging: { cursors: { before: 'a', after: 'b' }, next } } : { data });
const insight = (date, ad, spend, impressions, clicks) => ({ campaign_id: 'c1', ad_id: ad, spend, impressions, inline_link_clicks: clicks, date_start: date, date_stop: date });

function metaApi({ accounts = [{ account_id: '1001', name: 'Fitsy', currency: 'USD', timezone_name: 'America/Los_Angeles', id: 'act_1001' }], campaignName = 'Pho launch' } = {}) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/assigned_ad_accounts')) return page(accounts);
    if (pathname.endsWith('/campaigns')) {
      return page([
        { id: 'c1', name: campaignName, effective_status: 'ACTIVE', lifetime_budget: '28000', start_time: '2026-12-10T08:00:00-0800', stop_time: '2027-01-10T08:00:00-0800' },
        { id: 'c2', name: 'Old test', effective_status: 'ARCHIVED', daily_budget: '500' },
        { id: 'c3', name: 'Paused test', effective_status: 'PAUSED', daily_budget: '1500' },
      ]);
    }
    if (pathname.endsWith('/ads')) {
      return page([
        { id: 'a1', name: 'Noodles hook', effective_status: 'ACTIVE', campaign_id: 'c1' },
        { id: 'a2', name: 'Bowl hook', effective_status: 'DISAPPROVED', campaign_id: 'c1' },
        { id: 'a3', name: 'Mystery', effective_status: 'SOMETHING_NEW', campaign_id: 'c3' },
        { id: 'a4', name: 'Gone', effective_status: 'DELETED', campaign_id: 'c1' },
      ]);
    }
    assert.equal(searchParams.get('level'), 'ad');
    assert.equal(searchParams.get('time_increment'), '1');
    assert.deepEqual(JSON.parse(searchParams.get('time_range')), { since: '2026-09-22', until: '2026-12-20' });
    if (!searchParams.has('after')) {
      return page([insight('2026-12-20', 'a1', '12.50', '1800', '30'), insight('2026-12-19', 'a1', '10.25', '1500', '20'), insight('2026-12-20', 'a2', '4.00', '700', '4')], `${url}&after=b`);
    }
    return page([insight('2026-12-01', 'a1', '20.00', '4000', '40'), insight('2026-10-01', 'a2', '8.00', '1000', '2')]);
  };
  return { fetchImpl, seen };
}

test('meta ranges add up across both insight pages, with statuses and budgets in dollars and no IDs kept', async () => {
  const { fetchImpl, seen } = metaApi();
  const { data, status } = await readMeta({ token: TOKEN, fetchImpl, now: NOW });
  assert.equal(status, 'connected');
  assert.equal(data.currency, 'USD');
  assert.equal(data.days.length, 90);
  assert.deepEqual(data.days.at(-1), { date: '2026-12-20', spend: 16.5, impressions: 2500, linkClicks: 34 });
  assert.deepEqual(data.days.at(-5), { date: '2026-12-16', spend: 0, impressions: 0, linkClicks: 0 });
  assert.deepEqual(data.campaigns.map(({ name, status: s, lifetimeBudget, dailyBudget }) => [name, s, lifetimeBudget, dailyBudget]), [['Pho launch', 'Active', 280, null], ['Paused test', 'Paused', null, 15]]);
  assert.deepEqual(data.campaigns[0].ranges, { 7: { spend: 26.75, impressions: 4000, linkClicks: 54 }, 28: { spend: 46.75, impressions: 8000, linkClicks: 94 }, 90: { spend: 54.75, impressions: 9000, linkClicks: 96 } });
  assert.deepEqual(data.ads.map(ad => [ad.name, ad.campaign, ad.status]), [['Noodles hook', 'Pho launch', 'Active'], ['Bowl hook', 'Pho launch', 'Rejected'], ['Mystery', 'Paused test', 'Other']]);
  assert.deepEqual(data.ads[1].ranges[7], { spend: 4, impressions: 700, linkClicks: 4 });
  assert.deepEqual(data.ads[2].ranges[90], { spend: 0, impressions: 0, linkClicks: 0 });
  assert.doesNotMatch(JSON.stringify(data), /act_1001|"c1"|"a1"|1001/);
  assert.equal(seen.length, 5);
  assert.ok(seen.every(({ init }) => init.headers.authorization === `Bearer ${TOKEN}`));
  assert.ok(seen.every(({ url }) => url.startsWith(`${GRAPH}/`) && !url.includes(TOKEN)));
});

test('a token that sees two ad accounts reads the first and marks Meta partial', async () => {
  const accounts = [{ account_id: '1001', currency: 'USD', timezone_name: 'America/Los_Angeles' }, { account_id: '1002', currency: 'EUR', timezone_name: 'Europe/Paris' }];
  const { status, data } = await readMeta({ token: TOKEN, fetchImpl: metaApi({ accounts }).fetchImpl, now: NOW });
  assert.equal(status, 'partial');
  assert.equal(data.currency, 'USD');
});

test('a next link off Meta\'s host is never fetched with the token', async () => {
  const hosts = [];
  const fetchImpl = async url => {
    hosts.push(new URL(url).host);
    if (url.includes('assigned_ad_accounts')) return page([{ account_id: '1001', currency: 'USD', timezone_name: 'America/Los_Angeles' }], 'https://evil.example/steal');
    return page([]);
  };
  await readMeta({ token: TOKEN, fetchImpl, now: NOW });
  assert.equal(hosts.includes('evil.example'), false);
});

// Intent: an expired or refused Meta token reads as a refused key. Meta sends that as HTTP 400 with a code in the body.
test('Meta HTTP 400 with code 190 reads as a refused key and no token reaches any output', async () => {
  await withHome(async ({ out, start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.meta.status, 'not_connected');
    assert.match(snapshot.sources.meta.note, /key was refused \(HTTP 401\)/);
    assert.equal('meta' in snapshot, false);
    assert.equal(written(out).includes(TOKEN), false);
  }, { env: { META_ADS_TOKEN: TOKEN }, meta: () => Response.json({ error: { message: `Error validating access token ${TOKEN}`, type: 'OAuthException', code: 190 } }, { status: 400 }) });
});

test('Meta codes 10 and 200 read as HTTP 403 and any other 400 stays a failed read', async () => {
  const answer = (code, httpStatus = 400) => readMeta({ token: TOKEN, now: NOW, fetchImpl: async () => Response.json({ error: { code } }, { status: httpStatus }) }).catch(error => error.status);
  assert.equal(await answer(10), 403);
  assert.equal(await answer(200), 403);
  assert.equal(await answer(17), 400);
});

test('nothing is written when the Meta token turns up in a campaign name', async () => {
  const { fetchImpl } = metaApi({ campaignName: `Leak ${TOKEN}` });
  await withHome(async ({ out, start }) => {
    await assert.rejects(start(), /key value reached the snapshot/);
    assert.equal(existsSync(join(out, 'snapshot.json')), false);
  }, { env: { META_ADS_TOKEN: TOKEN }, meta: fetchImpl });
});

// Intent: totals are never silently low. A read that stops at the page cap says so (reviewer finding on PR 1188).
test('a read that hits the page cap marks Meta partial instead of connected', async () => {
  const fetchImpl = async url => {
    if (url.includes('assigned_ad_accounts')) return page([{ account_id: '1001', currency: 'USD', timezone_name: 'America/Los_Angeles' }]);
    return page([], `${GRAPH}/endless?after=${Math.random()}`);
  };
  const { status, note } = await readMeta({ token: TOKEN, fetchImpl, now: NOW });
  assert.equal(status, 'partial');
  assert.match(note, /totals may be low/);
});

// Intent: the captain's Dec 23 switch to the browser route, "read/export live Meta Ads Manager metrics ... with no Facebook password".
// The file has the shape of an Ads Manager CSV export by day at ad level: a BOM, quoted names with commas, thousands separators,
// a totals row with no day, and an archived ad. Names and numbers are made up.
const EXPORT = `\uFEFFDay,Campaign name,Ad name,Delivery,"Amount spent (USD)",Impressions,Link clicks
2026-12-20,Fitsy East Hollywood traffic,"A1, noodles",Active,"12.50","1,800",30
2026-12-19,Fitsy East Hollywood traffic,"A1, noodles",Active,10.25,1500,20
2026-12-20,Fitsy East Hollywood traffic,B1,Rejected,4.00,700,4
2026-12-01,Fitsy East Hollywood traffic,B1,Rejected,20.00,4000,40
2026-12-20,Fitsy East Hollywood traffic,Old,Archived,1.00,10,1
2026-12-21,Fitsy East Hollywood traffic,B1,Active,9.99,999,9
,,,,50.75,9000,95
`;

async function withExport(run, content = EXPORT, writtenAt = NOW) {
  const home = mkdtempSync(join(tmpdir(), 'metrics-export-'));
  try {
    const config = join(home, '.config/fitsy');
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'meta-ads-export.csv'), content);
    utimesSync(join(config, 'meta-ads-export.csv'), writtenAt, writtenAt);
    const fetchImpl = async url => (url.startsWith('https://graph.facebook.com/') ? new Response('{}', { status: 500 }) : url.startsWith('https://api.revenuecat.com/') ? new Response('{}', { status: 500 }) : new Response(feed('t')));
    await run({ home, config, out: join(config, 'metrics'), start: (env = {}) => refresh({ home, env, now: NOW, fetchImpl }) });
  } finally { rmSync(home, { recursive: true, force: true }); }
}

test('an Ads Manager export fills the Meta section with ranges, statuses and no budgets, and is marked partial', async () => {
  await withExport(async ({ out, start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.meta.status, 'partial');
    assert.match(snapshot.sources.meta.note, /Ads Manager export/);
    const { meta } = snapshot;
    assert.equal(meta.currency, 'USD');
    assert.deepEqual(meta.days.at(-1), { date: '2026-12-20', spend: 17.5, impressions: 2510, linkClicks: 35 });
    assert.deepEqual(meta.days.at(-2), { date: '2026-12-19', spend: 10.25, impressions: 1500, linkClicks: 20 });
    assert.equal(meta.days.some(day => day.date === '2026-12-21'), false);
    assert.deepEqual(meta.campaigns.map(({ name, status, lifetimeBudget }) => [name, status, lifetimeBudget]), [['Fitsy East Hollywood traffic', 'Active', null]]);
    // The archived ad is left out of the table but its spend is real, so it stays in the campaign and day totals.
    assert.deepEqual(meta.campaigns[0].ranges, { 7: { spend: 27.75, impressions: 4010, linkClicks: 55 }, 28: { spend: 47.75, impressions: 8010, linkClicks: 95 }, 90: { spend: 47.75, impressions: 8010, linkClicks: 95 } });
    assert.deepEqual(meta.ads.map(ad => [ad.name, ad.status]), [['A1, noodles', 'Active'], ['B1', 'Rejected']]);
    assert.deepEqual(meta.ads[0].ranges[7], { spend: 22.75, impressions: 3300, linkClicks: 50 });
    assert.equal(JSON.parse(readFileSync(join(out, 'snapshot.json'), 'utf8')).meta.ads.length, 2);
  });
});

test('the API token wins over an export file, so the token stays the later upgrade', async () => {
  await withExport(async ({ start }) => {
    const { snapshot } = await start({ META_ADS_TOKEN: TOKEN });
    assert.equal(snapshot.sources.meta.status, 'error');
  });
});

test('an export that is missing a column or has no complete days is a failed read that leaks nothing', async () => {
  await withExport(async ({ start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.meta.status, 'error');
    assert.equal('meta' in snapshot, false);
  }, 'Day,Campaign name\n2026-12-20,x\n');
  await withExport(async ({ start }) => {
    const { snapshot } = await start();
    assert.match(snapshot.sources.meta.note, /failed/);
  }, 'Day,Campaign name,Ad name,Delivery,Amount spent (USD),Impressions,Link clicks\n2026-12-22,x,y,Active,1,1,1\n');
});

test('CSV cells keep commas, quotes and line breaks and drop the byte order mark', () => {
  assert.deepEqual(parseCsv('\uFEFFa,"b, ""c""","d\ne"\r\n1,2,3\r\n'), [['a', 'b, "c"', 'd\ne'], ['1', '2', '3']]);
});

// Intent: the dashboard's "complete Los Angeles days" rule holds for the export too (reviewer findings on PR 1189).
test('an export written the day before is cut at its own last complete day and says so', async () => {
  await withExport(async ({ start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.meta.days.at(-1).spend, 0);
    assert.equal(snapshot.meta.days.at(-2).spend, 10.25);
    assert.match(snapshot.sources.meta.note, /only runs to 2026-12-19/);
  }, EXPORT, new Date('2026-12-20T20:00:00Z'));
});

test('an archived ad does not hide its paused campaign, whatever order the rows come in', async () => {
  const head = 'Day,Campaign name,Ad name,Delivery,Amount spent (USD),Impressions,Link clicks\n';
  for (const rows of ['2026-12-20,C,Y,Paused,1,10,1\n2026-12-20,C,X,Archived,1,10,1\n', '2026-12-20,C,X,Archived,1,10,1\n2026-12-20,C,Y,Paused,1,10,1\n']) {
    await withExport(async ({ start }) => {
      const { snapshot } = await start();
      assert.deepEqual(snapshot.meta.campaigns.map(c => [c.name, c.status]), [['C', 'Paused']]);
    }, head + rows);
  }
});

test('an export with no Day column is refused rather than put on one date', async () => {
  await withExport(async ({ start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.meta.status, 'error');
    assert.equal('meta' in snapshot, false);
  }, 'Reporting starts,Campaign name,Ad name,Delivery,Amount spent (USD),Impressions,Link clicks\n2026-09-22,C,Y,Active,50,500,5\n');
});

// Intent: the captain's Dec 25 ask to "wire App Store Connect installs" for blended CPI. The header, the rows and both 404 bodies are
// what the live Sales report API answered for Fitsy's vendor; the key pair is made for the test.
const SALES_HEADER = ['Provider', 'Provider Country', 'SKU', 'Developer', 'Title', 'Version', 'Product Type Identifier', 'Units', 'Developer Proceeds', 'Begin Date', 'End Date', 'Customer Currency', 'Country Code', 'Currency of Proceeds', 'Apple Identifier', 'Customer Price', 'Promo Code', 'Parent Identifier', 'Subscription', 'Period', 'Category', 'CMB', 'Device', 'Supported Platforms', 'Proceeds Reason', 'Preserved Pricing', 'Client', 'Order Type'];
const salesRow = (day, fields) => {
  const [month, date, year] = [day.slice(5, 7), day.slice(8, 10), day.slice(0, 4)];
  const row = { Provider: 'APPLE', 'Provider Country': 'US', Developer: 'Fitsy', Version: '1.0.2', 'Developer Proceeds': '0.00', 'Begin Date': `${month}/${date}/${year}`, 'End Date': `${month}/${date}/${year}`, 'Customer Currency': 'USD', 'Country Code': 'US', 'Currency of Proceeds': 'USD', 'Customer Price': '0.00', Category: 'Health & Fitness', CMB: '', Device: 'iPhone', 'Supported Platforms': 'iOS', ...fields };
  return SALES_HEADER.map(name => row[name] ?? ' ').join('\t');
};
const APP_ROW = { SKU: 'fitsy-ios-001', Title: 'Fitsy: Healthy Restaurants', 'Apple Identifier': '6763851364' };
const TRIAL_ROW = { SKU: 'com.fitsy.mobile.yearly', Title: 'Yearly', 'Product Type Identifier': 'IAY', Units: '1', 'Apple Identifier': '6778323033', 'Promo Code': 'FREE', 'Parent Identifier': 'fitsy-ios-001', Subscription: 'New', 'Order Type': 'Free Trial Intro Offer' };
const salesReport = (day, rows) => new Response(gzipSync(`${[SALES_HEADER.join('\t'), ...rows.map(fields => salesRow(day, fields))].join('\n')}\n`), { headers: { 'content-type': 'application/a-gzip' } });
const salesMissing = detail => Response.json({ errors: [{ id: 'd01c5b1e-7503-4aaa-a845-b1d6d54ac4e6', status: '404', code: 'NOT_FOUND', title: 'The request expected results but none were found', detail }] }, { status: 404 });
const NO_SALES = 'There were no sales for the date specified.';
const NOT_YET = 'Report is not available yet. Daily reports for the Americas are available by 5 am Pacific Time; Japan, Australia, and New Zealand by 5 am Japan Standard Time; and 5 am Central European Time for all other territories.';

test('first-time downloads count only Fitsy first downloads, a day with no sales is zero and a day without its report stays unknown', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const asked = [];
  const reports = {
    '2026-12-18': [{ ...APP_ROW, 'Product Type Identifier': '1', Units: '1', 'Currency of Proceeds': ' ' }, TRIAL_ROW],
    '2026-12-19': [{ ...APP_ROW, 'Product Type Identifier': '7', Units: '2' }],
  };
  const fetchImpl = async (url, { headers }) => {
    const query = new URL(url).searchParams;
    asked.push([query.get('filter[reportDate]'), query.get('filter[frequency]'), query.get('filter[reportType]'), query.get('filter[reportSubType]'), query.get('filter[version]'), query.get('filter[vendorNumber]'), headers.authorization]);
    const day = query.get('filter[reportDate]');
    return reports[day] ? salesReport(day, reports[day]) : salesMissing(day === '2026-12-20' ? NOT_YET : NO_SALES);
  };
  const { status, note, data } = await readAppStoreInstalls({ keyId: 'H9R7DK4G6Y', issuerId: 'issuer-1', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }), vendorNumber: '80000001', fetchImpl, now: NOW });
  const byDay = Object.fromEntries(data.days.map(day => [day.date, day.downloads]));
  assert.deepEqual([byDay['2026-09-22'], byDay['2026-12-17'], byDay['2026-12-18'], byDay['2026-12-19'], byDay['2026-12-20']], [0, 0, 1, 0, null]);
  assert.equal(data.days.length, 90);
  assert.equal(status, 'partial');
  assert.match(note, /Apple has no report yet for 2026-12-20$/);
  assert.deepEqual(asked.map(([day]) => day).sort(), data.days.map(day => day.date));
  assert.deepEqual(new Set(asked.map(([, ...filters]) => filters.slice(0, 5).join(' '))), new Set(['DAILY SALES SUMMARY 1_0 80000001']));
  const [head, claims, signature] = asked[0][6].replace('Bearer ', '').split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'ES256', kid: 'H9R7DK4G6Y', typ: 'JWT' });
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).aud, 'appstoreconnect-v1');
  assert.equal(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')), true);
});

// Intent: the captain's Dec 29 ask for a net profit number, counting what Apple pays after its commission and refunds. The purchase
// and refund rows follow Apple's Sales report field meanings (a refund has negative Units); the amounts are made up.
const YEARLY_ROW = { ...TRIAL_ROW, 'Promo Code': ' ', 'Order Type': ' ', 'Developer Proceeds': '20.99', 'Customer Price': '29.99' };
test('proceeds add up per day and currency, a refund subtracts, another app is left out and a day without its report stays unknown', async () => {
  const reports = {
    '2026-12-18': [YEARLY_ROW, { ...YEARLY_ROW, SKU: 'other.yearly', 'Apple Identifier': '6700000001', 'Parent Identifier': 'other-ios-001' }],
    '2026-12-19': [
      { ...YEARLY_ROW, SKU: 'com.fitsy.mobile.monthly', 'Apple Identifier': '6778323034', Units: '2', 'Developer Proceeds': '3.49', 'Currency of Proceeds': 'EUR' },
      { ...YEARLY_ROW, Units: '-1', 'Customer Price': '-29.99', Subscription: ' ' },
    ],
    '2026-12-17': [{ ...APP_ROW, 'Product Type Identifier': '1', Units: '1', 'Currency of Proceeds': ' ' }],
  };
  const fetchImpl = async url => {
    const day = new URL(url).searchParams.get('filter[reportDate]');
    return reports[day] ? salesReport(day, reports[day]) : salesMissing(day === '2026-12-20' ? NOT_YET : NO_SALES);
  };
  const { data } = await readAppStoreInstalls({ keyId: 'H9R7DK4G6Y', issuerId: 'issuer-1', privateKey: SALES_PEM, vendorNumber: '80000001', fetchImpl, now: NOW });
  const byDay = Object.fromEntries(data.days.map(day => [day.date, day.proceeds]));
  assert.deepEqual(byDay['2026-12-18'], { USD: 20.99 });
  assert.deepEqual(byDay['2026-12-19'], { EUR: 6.98, USD: -20.99 });
  assert.deepEqual(byDay['2026-12-17'], {}, 'a free download has no proceeds');
  assert.deepEqual(byDay['2026-12-16'], {}, 'a day with no sales has no proceeds');
  assert.equal(byDay['2026-12-20'], null);
});

test('a Sales report 404 that is neither no sales nor not yet made is a failed read', async () => {
  const fetchImpl = async () => salesMissing('The vendor number is not valid.');
  await assert.rejects(readAppStoreInstalls({ keyId: 'H9R7DK4G6Y', issuerId: 'issuer-1', privateKey: SALES_PEM, vendorNumber: '80000001', fetchImpl, now: NOW }), { status: 404 });
});

test('the refresh reads installs with the Sales key that appstoreconnect.env names', async () => {
  await withHome(async ({ start }) => {
    const { snapshot } = await start();
    assert.equal(snapshot.sources.installs.status, 'connected');
    assert.equal(snapshot.installs.days.reduce((total, day) => total + day.downloads, 0), 1);
  }, { sales: day => day === '2026-12-18' ? salesReport(day, [{ ...APP_ROW, 'Product Type Identifier': '1', Units: '1' }]) : salesMissing(NO_SALES) });
});

// Intent: the captain's Dec 29 ask that the refresh feed the metrics widget "net profit / bottom line" first, from the same snapshot as
// the dashboard. The cost file has the shape the cost collector writes; its figures are made up.
const COST_FILE = JSON.stringify({
  version: 2, refreshedAt: '2026-12-21T14:00:00.000Z', totalSpendUsd: 4.13, totalProjectedUsd: 6, totalProjectedWithEstimatesUsd: 37,
  services: [
    { name: 'Anthropic API', basis: 'measured', status: 'ok', spendUsd: 4.13, projectedSpendUsd: 6 },
    { name: 'Vercel', basis: 'estimated (list price)', status: 'estimated', spendUsd: 31, projectedSpendUsd: 31 },
    { name: 'Supabase', basis: 'billed (2026-12-05)', status: 'billed', spendUsd: 15.5, projectedSpendUsd: 15.5, chargedOn: '2026-12-05', cycle: 'month' },
  ],
});
test('data.json carries the snapshot\'s net profit first, with the same period and refresh time as the dashboard', async () => {
  await withHome(async ({ out, start }) => {
    await start();
    const widget = JSON.parse(readFileSync(join(out, 'data.json'), 'utf8'));
    const snapshot = JSON.parse(readFileSync(join(out, 'snapshot.json'), 'utf8'));
    assert.deepEqual(Object.keys(widget), ['version', 'refreshedAt', 'currency', 'period', 'netProfit', 'revenue', 'costs']);
    assert.equal(widget.refreshedAt, '2026-12-21T15:00:00.000Z');
    assert.equal(widget.refreshedAt, snapshot.refreshedAt);
    assert.equal(widget.period.label, 'Dec 1–20');
    assert.deepEqual(widget.period, snapshot.profit.period);
    assert.equal(widget.revenue.usd, 20.99);
    assert.deepEqual(widget.costs.lines.map(line => [line.name, line.usd]), [['Vercel', 20], ['Supabase', 10], ['Anthropic API', 4.13]], 'monthly figures count for 20 of 31 days');
    assert.equal(widget.netProfit.usd, -13.14);
    assert.equal(widget.netProfit.status, 'incomplete', 'Meta ads were not read');
    assert.deepEqual(widget.netProfit, snapshot.profit.netProfit);
  }, {
    sales: day => day === '2026-12-18' ? salesReport(day, [YEARLY_ROW]) : salesMissing(NO_SALES),
    files: { 'cost-snapshot.json': COST_FILE },
  });
});

// Intent: the dashboard lists PostHog runtime flags with status and rollout, Vercel FLAG_* variables and bundled mobile defaults.
const FLAG_KEY = 'fixture-flags-read-key';
const posthogFlag = (key, extra) => ({ id: 1, key, name: '', active: true, deleted: false, filters: { groups: [{ properties: [], rollout_percentage: 100 }] }, ...extra });

test('posthog flags keep key, status and the widest rollout, skip deleted flags and follow only same-host next links', async () => {
  const seen = [];
  const pages = {
    1: { results: [posthogFlag('shuffle', { filters: { groups: [{ rollout_percentage: 20 }, { rollout_percentage: 50 }] } }), posthogFlag('old', { deleted: true })], next: 'https://us.posthog.com/api/projects/361712/feature_flags/?limit=100&offset=100' },
    2: { results: [posthogFlag('floating-nav'), posthogFlag('map-search', { active: false, filters: { groups: [{ rollout_percentage: null }], multivariate: { variants: [{}, {}] } } })], next: 'https://evil.example/steal' },
  };
  const fetchImpl = async (url, init) => {
    seen.push([url, init.headers.authorization]);
    return Response.json(pages[url.includes('offset=100') ? 2 : 1]);
  };
  const flags = await readPosthogFlags({ key: FLAG_KEY, projectId: '361712', host: 'https://us.posthog.com', fetchImpl });
  assert.deepEqual(flags.map(flag => [flag.key, flag.active, flag.rollout, flag.variants]), [['floating-nav', true, 100, 0], ['map-search', false, 100, 2], ['shuffle', true, 50, 0]]);
  assert.equal(seen.length, 2);
  assert.ok(seen.every(([url]) => url.startsWith('https://us.posthog.com/')));
});

test('vercel flag variables keep only a literal true or false of a plain variable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vflags-'));
  try {
    mkdirSync(join(dir, '.vercel'));
    writeFileSync(join(dir, '.vercel/project.json'), JSON.stringify({ projectId: 'prj_abc123' }));
    const envs = [
      { key: 'FLAG_NEW_SEARCH', type: 'plain', value: 'true', target: ['production', 'preview'] },
      { key: 'FLAG_MOBILE_X', type: 'encrypted', value: 'true', target: ['production'] },
      { key: 'FLAG_ODD', type: 'plain', value: 'yes', target: ['production'] },
      { key: 'DATABASE_URL', type: 'encrypted', value: 'not-a-real-url', target: ['production'] },
    ];
    const calls = [];
    const flags = readVercelFlags({ cwd: dir, run: (...args) => { calls.push(args); return JSON.stringify({ envs }); } });
    assert.deepEqual(flags, [
      { name: 'FLAG_MOBILE_X', environments: ['production'], value: 'set' },
      { name: 'FLAG_NEW_SEARCH', environments: ['production', 'preview'], value: 'true' },
      { name: 'FLAG_ODD', environments: ['production'], value: 'set' },
    ]);
    assert.deepEqual(calls[0], ['vercel', 'api', '/v10/projects/prj_abc123/env']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('mobile defaults come from EAS profile env and ignore other variables', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eas-'));
  try {
    const file = join(dir, 'eas.json');
    writeFileSync(file, JSON.stringify({ build: { production: { env: { EXPO_PUBLIC_FLAG_NEW_SEARCH: 'true', EXPO_PUBLIC_API_URL: 'https://x' } }, preview: { env: { EXPO_PUBLIC_FLAG_NEW_SEARCH: '1' } } } }));
    assert.deepEqual(readMobileFlagDefaults({ file }), [
      { name: 'EXPO_PUBLIC_FLAG_NEW_SEARCH', profile: 'preview', value: 'false' },
      { name: 'EXPO_PUBLIC_FLAG_NEW_SEARCH', profile: 'production', value: 'true' },
    ]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the refresh reads flags with the injected key, and a refused key shows no flags and no key', async () => {
  const home = mkdtempSync(join(tmpdir(), 'metrics-'));
  try {
    mkdirSync(join(home, '.config/fitsy'), { recursive: true });
    writeFileSync(join(home, '.config/fitsy/posthog-query.env'), 'POSTHOG_QUERY_KEY=query_fixture_key\nPOSTHOG_PROJECT_ID=361712\n');
    const refused = async url => url.includes('/feature_flags/') ? new Response('{"detail":"fixture-flags-read-key"}', { status: 403 }) : new Response('{}', { status: 500 });
    const { snapshot } = await refresh({ home, env: { POSTHOG_FLAGS_KEY: FLAG_KEY }, now: NOW, fetchImpl: refused });
    assert.equal(snapshot.sources.flags.status, 'not_connected');
    assert.equal('flags' in snapshot, false);
    assert.equal(JSON.stringify(snapshot).includes(FLAG_KEY), false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('a failed Vercel read leaves the API variables unknown, never an empty list', async () => {
  const flags = await readFlags({
    posthog: { key: FLAG_KEY, projectId: '361712', host: 'https://us.posthog.com', fetchImpl: async () => Response.json({ results: [posthogFlag('shuffle')] }) },
    vercel: { cwd: join(tmpdir(), 'not-a-linked-checkout'), run: () => '{}' },
  });
  assert.equal(flags.status, 'partial');
  assert.equal(flags.data.api, null);
  assert.deepEqual(flags.data.runtime.map(flag => flag.key), ['shuffle']);
});
