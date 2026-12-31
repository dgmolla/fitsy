import type { CaptureEvent, JsonType } from '@posthog/core';

// Operational events deny unknown fields, nested objects, error strings,
// location and nutrition values. Account properties are explicitly typed below.
const allowed = new Set([
  'screen_name', 'screen', 'cuisine_filter', 'location_source', 'restaurant_id', 'menu_item_id', 'feedback_id',
  'action', 'entry_point', 'provider', 'tab', 'field', 'link', 'source', 'outcome', 'reason', 'kind', 'status_code', 'duration_ms',
  'offering_id', 'access_variant', 'image_variant', 'layout_variant', 'paywall_variant', 'paywall_config_version',
  'product_id', 'actual_period', 'query_length', 'result_count', 'page_index', 'total_results', 'pages_loaded',
  'position', 'message_length', 'session_count', 'save_count', 'search_count', 'actual_days', 'desired_days',
  'success', 'had_last_known', 'is_new_user', 'is_pro', 'device_pro', 'server_active', 'is_fatal',
  'paywall_tester_override', 'meals', 'trial', 'has_protein_target', 'has_carbs_target', 'has_fat_target',
  'has_calories_target', 'has_protein', 'has_carbs', 'has_fat', 'has_calories', 'has_weight', 'has_height',
  '$lib', '$lib_version', '$os', '$os_version', '$app_version', '$app_build', '$session_id',
  '$feature_flag', '$feature_flag_response', '$geoip_disable', '$process_person_profile',
  'analytics_contract', 'distribution_channel', '$internal_or_test_user', 'la_cohort',
  'unlocked', 'has_macros', 'item_count',
  'state', 'has_clock', 'has_crossed_out_price',
  'stage', 'update_id', 'is_embedded_launch', 'remote_update_id', 'error_name',
]);

export function sanitizeAnalyticsEvent(event: CaptureEvent | null): CaptureEvent | null {
  if (!event) return null;
  const identityEvent = event.event === '$identify' || event.event === '$set';
  if (event.event.startsWith('$') && !identityEvent && event.event !== '$feature_flag_called') return null;
  const properties: Record<string, JsonType> = {};
  for (const [key, value] of Object.entries(event.properties ?? {})) {
    if (!allowed.has(key) && !(identityEvent && key === '$anon_distinct_id')) continue;
    if (['$internal_or_test_user', 'la_cohort', 'unlocked', 'has_macros'].includes(key) && typeof value !== 'boolean') continue;
    if (key === 'analytics_contract' && value !== 1) continue;
    if (key === 'state' && !['shown', 'expired', 'bought', 'unavailable'].includes(String(value))) continue;
    if ((key === 'has_clock' || key === 'has_crossed_out_price') && typeof value !== 'boolean') continue;
    if (key === 'stage' && !['launch', 'check', 'fetch', 'reload_prompt', 'error'].includes(String(value))) continue;
    if ((key === 'update_id' || key === 'remote_update_id') && !/^(none|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(String(value))) continue;
    if (key === 'is_embedded_launch' && typeof value !== 'boolean') continue;
    if (key === 'error_name' && !/^(check|fetch|reload):\w{1,40}$/.test(String(value))) continue;
    if (key === 'distribution_channel' && !['development', 'testflight', 'production', 'unknown'].includes(String(value))) continue;
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.length <= 128 && !/[@\s]|Bearer|eyJ/i.test(value))) {
      properties[key] = value;
    }
  }
  // Omitting $ip lets ingestion populate it from the transport connection.
  // Never forward a caller's address, even on identity events.
  properties.$ip = '0.0.0.0';
  properties.$geoip_disable = true;
  // The SDK exposes person properties at the top level of before_send events.
  const email = identityEvent ? event.$set?.['email'] : undefined;
  const person: Record<string, JsonType> = {};
  if (typeof email === 'string' && email.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(email)) person.email = email;
  if (identityEvent && typeof event.$set?.la_cohort === 'boolean') person.la_cohort = event.$set.la_cohort;
  if (identityEvent && event.$set?.$internal_or_test_user === true) person.$internal_or_test_user = true;
  return {
    event: event.event, uuid: event.uuid, timestamp: event.timestamp, properties,
    ...(Object.keys(person).length ? { $set: person } : {}),
  };
}
