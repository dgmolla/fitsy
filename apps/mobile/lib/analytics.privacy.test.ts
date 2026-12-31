/** @jest-environment node */
import type { CaptureEvent } from '@posthog/core';

const sent: CaptureEvent[] = [];
let options: Record<string, unknown>;
jest.mock('posthog-react-native', () => jest.fn().mockImplementation((_key, config) => {
  options = config;
  return {
    capture: (event: string, properties = {}) => {
      const candidate = { event, properties, distinct_id: 'anonymous-fixture' };
      const filtered = config.before_send ? config.before_send(candidate) : candidate;
      if (filtered) sent.push(filtered);
    },
    reset: jest.fn(), flush: jest.fn().mockResolvedValue(undefined),
  };
}));

import { __resetForTesting, getPostHogClient, trackAuthFailure, trackExitOfferClock, trackPaywallShown, trackSearchPerformed } from './analytics';
import { sanitizeAnalyticsEvent } from './analyticsPrivacy';

beforeEach(() => { sent.length = 0; __resetForTesting(); });

test('auth errors cannot transmit email, tokens or arbitrary error strings', () => {
  trackAuthFailure({ provider: 'apple', error_message: 'Authorization: Bearer secret-fixture alice@example.test' });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.event).toBe('auth_failure');
  expect(sent[0]!.properties).toEqual({ provider: 'apple', analytics_contract: 1, distribution_channel: 'unknown', la_cohort: false, $internal_or_test_user: true, $ip: '0.0.0.0', $geoip_disable: true });
});

test('egress denies unrequested SDK events and unknown properties, even from a direct SDK caller', () => {
  const client = getPostHogClient();
  client.capture('$create_alias', { alias: 'alice@example.test' });
  client.capture('search_failed', {
    cuisine_filter: 'all', token: 'secret-fixture', latitude: 34.05,
    macro_calories: 1800, $set: { email: 'alice@example.test' },
  });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.properties).toEqual({ cuisine_filter: 'all', analytics_contract: 1, distribution_channel: 'unknown', la_cohort: false, $internal_or_test_user: true, $ip: '0.0.0.0', $geoip_disable: true });
  expect(options).toMatchObject({
    disableGeoip: true, personProfiles: 'identified_only', enableSessionReplay: false, captureAppLifecycleEvents: false,
  });
});

test.each(['$identify', '$set'])('%s rejects arbitrary person properties', event => {
  const email = 'fixture@privaterelay.appleid.com';
  expect(sanitizeAnalyticsEvent({
    event,
    properties: { $anon_distinct_id: 'anonymous-fixture', latitude: 34.05, email, token: 'secret-fixture' },
    $set: { email, name: 'Private name', macro_calories: 1800, token: 'secret-fixture' },
    $set_once: { email: 'previous@example.test' },
  })).toEqual({
    event, properties: { $anon_distinct_id: 'anonymous-fixture', $ip: '0.0.0.0', $geoip_disable: true }, $set: { email },
  });
});

test('ordinary events cannot attach person properties', () => {
  expect(sanitizeAnalyticsEvent({
    event: 'auth_success', properties: { provider: 'apple', $anon_distinct_id: 'private-id' },
    $set: { email: 'fixture@example.test' }, $set_once: { name: 'Private name' },
  })).toEqual({ event: 'auth_success', properties: { provider: 'apple', $ip: '0.0.0.0', $geoip_disable: true } });
});

test.each(['', 'Bearer secret-fixture', 'alice@example.test\nprivate', 'x'.repeat(321), null])(
  'identification drops invalid email %p', email => {
    expect(sanitizeAnalyticsEvent({ event: '$identify', $set: { email } })?.$set).toBeUndefined();
  },
);

test('coarse operational search counts survive the privacy filter', () => {
  trackSearchPerformed({
    has_protein_target: true, has_carbs_target: false, has_fat_target: false, has_calories_target: true,
    cuisine_filter: 'all', query_length: 5, result_count: 10, location_source: 'gps', success: true,
  });
  expect(sent[0]!.properties).toMatchObject({ result_count: 10, query_length: 5, success: true });
});

test('OTA diagnostics survive the privacy filter; malformed values do not', () => {
  const id = '01a219e2-c381-76cb-95ea-23410284aadf';
  expect(sanitizeAnalyticsEvent({ event: 'ota_update_check', properties: { stage: 'error', update_id: id,
    is_embedded_launch: true, remote_update_id: id, error_name: 'fetch:TypeError' } })?.properties).toMatchObject({
    stage: 'error', update_id: id, is_embedded_launch: true, remote_update_id: id, error_name: 'fetch:TypeError' });
  const bad = sanitizeAnalyticsEvent({ event: 'ota_update_check', properties: { stage: 'other', update_id: 'alice-private-note',
    error_name: 'fetch:network down at home' } })?.properties;
  expect(bad).not.toHaveProperty('stage');
  expect(bad).not.toHaveProperty('update_id');
  expect(bad).not.toHaveProperty('error_name');
  const malformed = sanitizeAnalyticsEvent({ event: 'ota_update_check', properties: {
    update_id: '-'.repeat(36), remote_update_id: 'abcdef0123456789abcdef0123456789abcd', is_embedded_launch: 'yes' } })?.properties;
  expect(malformed).not.toHaveProperty('update_id');
  expect(malformed).not.toHaveProperty('remote_update_id');
  expect(malformed).not.toHaveProperty('is_embedded_launch');
});

test('launch markers accept only the narrow contract and never clear internal status', () => {
  expect(sanitizeAnalyticsEvent({ event: '$set',
    properties: { la_cohort: 'Hollywood', unlocked: 520, has_macros: { protein: 42 },
      distribution_channel: 'private-location', analytics_contract: 2, neighborhood: 'DTLA', $ip: 'private' },
    $set: { la_cohort: true, $internal_or_test_user: true, macro_calories: 520, neighborhood: 'DTLA' },
  })).toMatchObject({ properties: { $ip: '0.0.0.0', $geoip_disable: true }, $set: { la_cohort: true, $internal_or_test_user: true } });
  expect(sanitizeAnalyticsEvent({ event: '$set', $set: { la_cohort: false, $internal_or_test_user: false } })?.$set)
    .toEqual({ la_cohort: false });
});

test.each(['restaurant_detail_viewed', '$identify', '$set'])('%s cannot forward an IP address or enable GeoIP enrichment', event => {
  expect(sanitizeAnalyticsEvent({ event, properties: { $ip: '198.51.100.5', $geoip_disable: false },
    $set: { $ip: '198.51.100.5' } })).toEqual({
    event, properties: { $ip: '0.0.0.0', $geoip_disable: true },
  });
});

test('exit-offer clock outcomes and the crossed-out flag survive the privacy filter; an unknown state does not', () => {
  trackExitOfferClock({ state: 'unavailable', has_clock: true, has_crossed_out_price: false });
  trackPaywallShown({ source: 'onboarding', has_crossed_out_price: true });
  expect(sent[0]!.properties).toMatchObject({ state: 'unavailable', has_clock: true, has_crossed_out_price: false });
  expect(sent[1]!.properties).toMatchObject({ source: 'onboarding', has_crossed_out_price: true });
  const bad = sanitizeAnalyticsEvent({ event: 'exit_offer_clock', properties: { state: 'user typed this', has_clock: 'yes' } })?.properties;
  expect(bad).not.toHaveProperty('state');
  expect(bad).not.toHaveProperty('has_clock');
});
