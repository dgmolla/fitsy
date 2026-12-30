import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, manualReaders } from './collect.mjs';

// Intent: a figure copied from a console is labelled hand-entered, never measured (Dec 29 net profit brief).
test('hand-entered figures become readings labelled hand-entered, a missing file means none, bad JSON is reported', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cost-'));
  try {
    const file = join(dir, 'manual.json');
    assert.deepEqual(manualReaders(file), {});
    writeFileSync(file, JSON.stringify({ Supabase: { used: 90, limit: 100, unit: 'MB', spendUsd: 0 } }));
    assert.deepEqual(await manualReaders(file).Supabase(), { used: 90, limit: 100, unit: 'MB', spendUsd: 0, estimate: 'hand-entered' });
    writeFileSync(file, '{ nope');
    assert.throws(() => manualReaders(file), /not valid JSON/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('collect writes a snapshot and a page, alerts on a near-full quota, and compares with the previous run', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-home-'));
  try {
    const config = join(home, '.config/fitsy');
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'cost-manual.json'), JSON.stringify({ Supabase: { used: 450, limit: 500, unit: 'MB', spendUsd: 0, projectedSpendUsd: 0 } }));
    writeFileSync(join(config, 'cost-billed.json'), JSON.stringify({ Slack: { usd: 8.75, chargedOn: '2026-11-20' } }));
    const first = await collect({ home, now: new Date('2026-11-23T00:00:00Z') });
    assert.deepEqual(first.alerts, ['Supabase is at 90% of its MB limit']);
    const snapshot = JSON.parse(readFileSync(join(config, 'cost-snapshot.json'), 'utf8'));
    assert.equal(snapshot.services.find(row => row.name === 'Supabase').basis, 'estimated (hand-entered)');
    assert.equal(snapshot.services.find(row => row.name === 'Vercel').status, 'manual/unknown');
    assert.equal(snapshot.services.find(row => row.name === 'Slack').basis, 'billed (2026-11-20)', 'charges come from cost-billed.json');
    const page = readFileSync(join(config, 'cost-page/index.html'), 'utf8');
    assert.ok(page.includes('Supabase is at 90%'));
    assert.ok(!/sk_|Bearer/.test(readFileSync(join(config, 'cost-snapshot.json'), 'utf8')));
    // The comparison uses measured projections, so a provider reader stands in for the hand-entered figure here.
    await collect({ home, now: new Date('2026-11-23T01:00:00Z'), extraReaders: { Supabase: async () => ({ spendUsd: 10, projectedSpendUsd: 10 }) } });
    const third = await collect({ home, now: new Date('2026-11-23T02:00:00Z'), extraReaders: { Supabase: async () => ({ spendUsd: 10, projectedSpendUsd: 20 }) } });
    assert.deepEqual(third.alerts, ['projected month-end spend rose from $10 to $20 (over 50%)']);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// Intent: with the kept OpenRouter key injected, OpenRouter's cost row reads measured, so net profit counts it instead of
// listing it as missing. The body has the documented GET /api/v1/key shape; the amount is made up.
test('collect passes an injected OpenRouter key to its reader, and the OpenRouter row reads measured', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-home-'));
  try {
    const fetchImpl = async url => (url === 'https://openrouter.ai/api/v1/key' ? Response.json({ data: { label: 'sk-or-v1-0e6...1c96', limit: 10, usage: 3.391216041, usage_monthly: 1.204 } }) : new Response('', { status: 404 }));
    const { snapshot } = await collect({ home, now: new Date('2026-12-29T15:00:00Z'), fetchImpl, env: { OPENROUTER_API_KEY: 'sk-or-fixture-openrouter-key-1234567890' } });
    const row = snapshot.services.find(service => service.name === 'OpenRouter');
    assert.equal(row.basis, 'measured');
    assert.equal(row.spendUsd, 1.2);
    const unread = await collect({ home, now: new Date('2026-12-29T16:00:00Z'), fetchImpl });
    assert.equal(unread.snapshot.services.find(service => service.name === 'OpenRouter').basis, 'unknown', 'without the key it stays unknown, never $0');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// Intent: Upstash, Resend, Slack and Expo EAS costs come from provider reads or saved charges, never hand-entered rows (Dec 29 cost
// reads brief). The typed figures have the fields of the real hand-entered file; the numbers are made up.
test('a figure typed for Upstash, Resend, Slack or Expo EAS is ignored, so without a read or charge it shows unknown', async () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-home-'));
  try {
    const config = join(home, '.config/fitsy');
    mkdirSync(config, { recursive: true });
    writeFileSync(join(config, 'cost-manual.json'), JSON.stringify({
      'Upstash Redis': { used: null, limit: null, unit: 'USD to date', spendUsd: 0.31, projectedSpendUsd: 0.31, note: 'read from Vercel storage page 2026-11-20' },
      Resend: { used: null, limit: 3000, unit: 'emails/month', spendUsd: 0, projectedSpendUsd: 0, note: 'Free plan, read from billing page 2026-11-20' },
      Slack: { spendUsd: 0, projectedSpendUsd: 0, note: 'Free plan, read from Slack billing page 2026-11-20' },
      'Expo EAS': { used: 5, limit: 30, unit: 'builds', spendUsd: 0, projectedSpendUsd: 0, note: 'Free plan, read from Expo billing page 2026-11-20' },
    }));
    writeFileSync(join(config, 'cost-billed.json'), JSON.stringify({ 'Upstash Redis': { usd: 0.42, chargedOn: '2026-12-01' } }));
    const { snapshot } = await collect({ home, now: new Date('2026-12-29T15:00:00Z') });
    const basis = Object.fromEntries(snapshot.services.filter(row => ['Upstash Redis', 'Resend', 'Slack', 'Expo EAS'].includes(row.name)).map(row => [row.name, row.basis]));
    assert.deepEqual(basis, { 'Upstash Redis': 'billed (2026-12-01)', Resend: 'unknown', Slack: 'unknown', 'Expo EAS': 'unknown' });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// Intent: the hourly on-call check runs `node scripts/cost/collect.mjs`, so its entry point must register the command-line readers
// (a missing import once made it throw before writing anything). Stand-in vercel and eas commands print the shapes the real ones do.
test('the collector run from the command line reads Vercel and Expo through their command-line tools and writes the snapshot', () => {
  const home = mkdtempSync(join(tmpdir(), 'cost-cli-'));
  try {
    const bin = join(home, 'bin');
    mkdirSync(bin);
    const stand = (name, json) => { writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s' '${JSON.stringify(json)}'\n`); chmodSync(join(bin, name), 0o755); };
    stand('vercel', { teams: [{ billing: { plan: 'pro' } }] });
    // Like the real eas, account:usage --json refuses to run without an account name.
    const usage = JSON.stringify({ account: { plan: 'Free', billingPeriod: { start: '2026-12-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z' } }, builds: { plan: { used: 5, limit: 30 } }, billing: { estimated: { overageCents: 0, totalCents: 0 } } });
    writeFileSync(join(bin, 'eas'), `#!/bin/sh
case "$1 $2 $3" in
  'whoami  ') printf 'example-owner\\nowner@example.com\\n' ;;
  'account:usage example-owner --json') printf '%s' '${usage}' ;;
  *) echo 'ACCOUNT_NAME argument must be provided when running in --non-interactive mode.' >&2; exit 1 ;;
esac
`);
    chmodSync(join(bin, 'eas'), 0o755);
    const script = join(dirname(fileURLToPath(import.meta.url)), 'collect.mjs');
    const output = execFileSync(process.execPath, [script], { env: { HOME: home, PATH: bin }, encoding: 'utf8' });
    assert.match(output, /^cost snapshot: \d+ of \d+ services with data/);
    const rows = JSON.parse(readFileSync(join(home, '.config/fitsy/cost-snapshot.json'), 'utf8')).services;
    assert.deepEqual(['Vercel', 'Expo EAS'].map(name => rows.find(row => row.name === name).basis), ['estimated (list price)', 'measured']);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
