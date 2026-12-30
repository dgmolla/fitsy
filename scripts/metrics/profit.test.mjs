// Intent: the captain's Dec 29 ask for a net profit number instead of only MRR: Apple proceeds after commission and refunds, minus
// every collected cost, month to date, with missing or estimated costs shown as such and never as zero. Snapshot parts have the
// shapes the refresh readers write; the amounts are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { monthToDate, netProfit } from './profit.mjs';

const NOW = new Date('2026-12-29T15:00:00Z');
const installs = proceeds => ({ days: Object.entries(proceeds).map(([date, day]) => ({ date, downloads: 0, proceeds: day })) });
const meta = (spend, through = '2026-12-28') => ({
  currency: 'USD', timeZone: 'America/Los_Angeles', through,
  days: Object.entries(spend).map(([date, amount]) => ({ date, spend: amount, impressions: 0, linkClicks: 0 })),
});
const service = (name, basis, spendUsd, status = basis === 'measured' ? 'ok' : 'estimated') => ({ name, spendUsd, projectedUsd: spendUsd, basis, status });
const cost = (services, refreshedAt = '2026-12-29T14:30:00.000Z') => ({ refreshedAt, spendUsd: 0, projectedUsd: 0, projectedWithEstimatesUsd: 0, services });

const complete = () => ({
  sources: {},
  installs: installs({ '2026-11-30': { USD: 50 }, '2026-12-03': { USD: 20.99 }, '2026-12-20': { USD: -20.99 }, '2026-12-21': { USD: 6.99 }, '2026-12-22': {} }),
  meta: meta({ '2026-11-30': 100, '2026-12-08': 12.5, '2026-12-28': 7.5 }),
  cost: cost([
    service('Anthropic API', 'measured', 4.1),
    service('Claude subscription', 'estimated (list price)', 100, 'unconfirmed'),
    service('App Store Connect and Apple Developer', 'estimated (list price)', 8.25),
    service('Sentry', 'estimated (free tier)', 0),
  ]),
});

test('the month so far is its complete Los Angeles days, from the 1st through yesterday', () => {
  assert.deepEqual(monthToDate(NOW), { kind: 'month to date', from: '2026-12-01', through: '2026-12-28', days: 28, monthDays: 31, timeZone: 'America/Los_Angeles', label: 'Dec 1–28' });
  assert.equal(monthToDate(new Date('2027-01-01T05:00:00Z')).label, 'Dec 1–30', 'still Dec 31 in Los Angeles');
  assert.equal(monthToDate(new Date('2027-01-02T20:00:00Z')).label, 'Jan 1');
  assert.equal(monthToDate(new Date('2027-02-15T20:00:00Z')).monthDays, 28);
  const first = monthToDate(new Date('2027-01-01T20:00:00Z'));
  assert.deepEqual([first.days, first.through, first.label], [0, null, 'Jan 1, no complete day yet']);
});

test('net profit is proceeds after refunds minus measured costs as read and monthly figures for 28 of 31 days', () => {
  const { period, netProfit: profit, revenue, costs } = netProfit(complete(), NOW);
  assert.equal(period.label, 'Dec 1–28');
  assert.deepEqual([revenue.usd, revenue.status], [6.99, 'measured'], 'Nov 30 is outside the period and the refund subtracts');
  assert.deepEqual(costs.lines.map(line => [line.name, line.usd]), [
    ['Claude subscription', 90.32], ['Meta ads', 20], ['App Store Connect and Apple Developer', 7.45], ['Anthropic API', 4.1], ['Sentry', 0],
  ]);
  assert.deepEqual([costs.usd, costs.measuredUsd, costs.estimatedUsd, costs.status], [121.87, 24.1, 97.77, 'estimated']);
  assert.deepEqual(profit, { usd: -114.88, status: 'estimated', gaps: [] });
});

test('a part that was not read is listed as missing and marks net profit incomplete, never counted as zero', () => {
  const snapshot = complete();
  snapshot.installs.days.push({ date: '2026-12-27', downloads: null, proceeds: null }, { date: '2026-12-26', downloads: 1, proceeds: { EUR: 3.49 } });
  snapshot.meta.through = '2026-12-25';
  snapshot.cost.services.push(service('Brave Search API', 'unknown', null, 'manual/unknown'), service('PostHog', 'unknown', null, 'error'), service('Resend', 'measured', null));
  const { netProfit: profit, revenue, costs } = netProfit(snapshot, NOW);
  assert.deepEqual(revenue.gaps, ['Apple has no proceeds yet for Dec 27', 'proceeds of 3.49 EUR are not converted to USD']);
  assert.equal(revenue.usd, 6.99);
  assert.deepEqual(costs.missing, [
    { name: 'Meta ads', why: 'spend after Dec 25 is not read yet' },
    { name: 'Brave Search API', why: 'no read path yet' },
    { name: 'PostHog', why: 'the last read failed' },
    { name: 'Resend', why: 'no spend figure' },
  ]);
  assert.equal(costs.lines.some(line => ['Brave Search API', 'PostHog', 'Resend'].includes(line.name)), false);
  assert.deepEqual([profit.usd, profit.status, profit.gaps.length], [-114.88, 'incomplete', 6]);
});

// Intent: the Dec 29 billing relay, which asked to prefer actual charges over list prices and to label them with their charge date.
test('a saved charge counts as a monthly amount until a newer one is due, and does not make the figure an estimate', () => {
  const snapshot = complete();
  snapshot.cost.services = [
    service('Anthropic API', 'measured', 4.1),
    { ...service('Supabase', 'billed (2026-12-25)', 34.35, 'billed'), chargedOn: '2026-12-25', cycle: 'month' },
    { ...service('Domain', 'billed (2026-03-01)', 1, 'billed'), chargedOn: '2026-03-01', cycle: 'year' },
    { ...service('Claude subscription', 'billed (2026-11-09)', 213.2, 'billed'), chargedOn: '2026-11-09', cycle: 'month' },
  ];
  const { costs } = netProfit(snapshot, NOW);
  assert.deepEqual(costs.lines.filter(line => line.basis.startsWith('billed')).map(line => [line.name, line.usd]), [['Supabase', 31.03], ['Domain', 0.9]]);
  assert.deepEqual(costs.missing, [{ name: 'Claude subscription', why: 'last charged Nov 9; the renewal is not read yet' }]);
  assert.equal(costs.billedUsd, 31.93);
  snapshot.cost.services.pop();
  assert.equal(netProfit(snapshot, NOW).costs.status, 'measured');
});

// Intent: a charge date that is not a real day is listed missing instead of stopping the refresh (pull request review, Dec 29).
test('a saved charge dated on a day that does not exist is listed missing instead of stopping the figure', () => {
  const snapshot = complete();
  snapshot.cost.services.push({ ...service('Grok subscription', 'billed (2026-13-01)', 70, 'billed'), chargedOn: '2026-13-01', cycle: 'month' });
  const result = netProfit(snapshot, NOW);
  assert.deepEqual(result.costs.missing, [{ name: 'Grok subscription', why: 'the charge has no valid date' }]);
  assert.equal(result.netProfit.status, 'incomplete');
});

test('without proceeds or a cost summary there is no net profit figure, only the reasons', () => {
  const noRevenue = netProfit({ ...complete(), installs: undefined, sources: { installs: { note: 'Needs an App Store Connect Sales key' } } }, NOW);
  assert.deepEqual([noRevenue.netProfit.usd, noRevenue.netProfit.status], [null, 'incomplete']);
  assert.deepEqual(noRevenue.revenue.gaps, ['Apple proceeds not read: Needs an App Store Connect Sales key']);
  const noCosts = netProfit({ ...complete(), cost: undefined, meta: undefined }, NOW);
  assert.equal(noCosts.netProfit.usd, null);
  assert.equal(noCosts.costs.usd, null);
  assert.deepEqual(noCosts.costs.missing.map(line => line.name), ['Meta ads', 'Cost summary']);
});

test('usage measured in another month is missing, while monthly figures still count', () => {
  const snapshot = complete();
  snapshot.cost.refreshedAt = '2026-11-30T23:00:00.000Z';
  const { costs } = netProfit(snapshot, NOW);
  assert.deepEqual(costs.missing, [{ name: 'Anthropic API', why: 'read Nov 30, before this month' }]);
  assert.equal(costs.lines.find(line => line.name === 'Claude subscription').usd, 90.32);
});

// Intent: a cost file kept from an earlier day this month, after a failed cost run, leaves the figure incomplete instead of
// counting the later days silently as zero (pull request review, Dec 29).
test('a cost file read earlier this month counts its usage so far and lists the later days as missing', () => {
  const snapshot = complete();
  snapshot.cost.refreshedAt = '2026-12-09T20:00:00.000Z';
  const result = netProfit(snapshot, NOW);
  assert.equal(result.costs.lines.find(line => line.name === 'Anthropic API').usd, 4.1);
  assert.deepEqual(result.costs.missing, [{ name: 'Cost summary', why: 'read Dec 9; measured usage after that is not read yet' }]);
  assert.equal(result.netProfit.status, 'incomplete');
  snapshot.cost.refreshedAt = '2026-12-28T20:00:00.000Z';
  assert.deepEqual(netProfit(snapshot, NOW).costs.missing, [], 'a file read yesterday covers the period');
});

test('on the 1st there is no complete day, so there is no figure yet', () => {
  const { netProfit: profit } = netProfit(complete(), new Date('2026-12-01T20:00:00Z'));
  assert.equal(profit.usd, null);
  assert.equal(profit.gaps[0], 'no complete day this month yet');
});

test('Meta ad spend counts once, because the cost inventory carries no Meta row', () => {
  const inventory = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/engineering/devops/cost-inventory.json'), 'utf8'));
  assert.deepEqual(inventory.services.filter(row => /meta|facebook|instagram ads/i.test(row.name)).map(row => row.name), []);
});
