import test from 'node:test';
import assert from 'node:assert/strict';
import { INSIGHT_PREFIX, INSIGHTS, trendsQuery } from './launch-dashboard-spec.mjs';

// The five tiles the captain reads each morning; the count is typed here, not derived from the spec.
const EXPECTED_TILE_COUNT = 5;

test('defines the five launch tiles, each with a unique name under the launch prefix', () => {
  assert.equal(INSIGHTS.length, EXPECTED_TILE_COUNT);
  const names = INSIGHTS.map((spec) => spec.name);
  assert.equal(new Set(names).size, EXPECTED_TILE_COUNT);
  for (const name of names) assert.ok(name.startsWith('Launch: '), name);
  assert.equal(INSIGHT_PREFIX, 'Launch: ');
});

test('the people tile splits test users from real users by the person flag', () => {
  const people = INSIGHTS.find((spec) => spec.name.includes('people per day'));
  const source = trendsQuery(people).source;
  assert.deepEqual(source.breakdownFilter, { breakdown: '$internal_or_test_user', breakdown_type: 'person' });
  assert.equal(source.series[0].math, 'dau');
});

test('the failures tile counts both failure events as separate series', () => {
  const failures = INSIGHTS.find((spec) => spec.name.includes('failures per day'));
  const events = trendsQuery(failures).source.series.map((series) => series.event);
  assert.deepEqual(events, ['search_failed', 'restaurant_detail_failed']);
});

test('a plain count tile has no breakdown', () => {
  const searches = INSIGHTS.find((spec) => spec.name.includes('searches per day'));
  const source = trendsQuery(searches).source;
  assert.equal('breakdownFilter' in source, false);
  assert.equal(source.series[0].event, 'search_performed');
  assert.equal(source.interval, 'day');
});
