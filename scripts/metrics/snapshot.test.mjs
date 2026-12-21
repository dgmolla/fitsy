// Intent: no key value reaches any output, and a source with no key shows no numbers. Provider responses are the shapes the
// live APIs answered with; key values here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refresh } from './refresh.mjs';
import { readAxiom, readPosthog } from './sources.mjs';

const KEY = 'sk_fixture_read_key_1234567890';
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

async function withHome(run, { title = 'What&#39;s in this drunken noodles from Pho VT? | East Hollywood eats #3', revenue = () => Response.json(revenuecat()), youtube = () => new Response(feed(title)) } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'metrics-'));
  try {
    const config = join(home, '.config/fitsy');
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'revenuecat.env'), `REVENUECAT_METRICS_READ_KEY=${KEY}\nREVENUECAT_PROJECT_ID=proj1\n`);
    const fetchImpl = async url => url.startsWith('https://api.revenuecat.com/') ? revenue() : youtube();
    const out = join(config, 'metrics');
    await run({ out, start: () => refresh({ home, env: {}, now: NOW, fetchImpl }) });
  } finally { rmSync(home, { recursive: true, force: true }); }
}

const written = out => ['snapshot.json', 'history.jsonl', 'fitsy-metrics.html'].map(name => readFileSync(join(out, name), 'utf8')).join('\n');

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

test('nothing is written when a read key turns up in a published field', async () => {
  await withHome(async ({ out, start }) => {
    await assert.rejects(start(), /key value reached the snapshot/);
    assert.equal(existsSync(join(out, 'snapshot.json')), false);
    assert.equal(existsSync(join(out, 'fitsy-metrics.html')), false);
  }, { title: `Leaked ${KEY}` });
});

test('a video title cannot close the inlined snapshot script', async () => {
  await withHome(async ({ out, start }) => {
    await start();
    const page = readFileSync(join(out, 'fitsy-metrics.html'), 'utf8');
    const inlined = /<script id="inline-snapshot" type="application\/json">(.*?)<\/script>/s.exec(page)[1];
    assert.equal(JSON.parse(inlined).youtube.videos[0].title, '</script><b>noodles</b>');
  }, { title: '&lt;/script&gt;&lt;b&gt;noodles&lt;/b&gt;' });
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
