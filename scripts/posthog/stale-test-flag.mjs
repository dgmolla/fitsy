// Decides which PostHog persons keep the $internal_or_test_user flag that release builds wrongly set.
// Kept apart from the wrapper so the decision can be tested without a PostHog key.
//
// Release builds before the production-origin fix sent $internal_or_test_user=true for every account, and the
// app only ever sends that person property as true, so those persons stay excluded until it is unset here.
// The crew cannot read account metadata in production, so the app's own classifier is the witness: a fixed
// release build sends the event-level flag as false only for a signed-in account without staff metadata and
// without the review email. A person is cleared only when its newest signed-in release event says false and it
// never used a development build, whose flag is a deliberate one-way test classification.

export const FLAG = '$internal_or_test_user';
export const RELEASE_CHANNELS = ['testflight', 'production'];
export const WINDOW_DAYS = 120;
// A result that reaches its limit may be cut short, so the wrapper refuses to decide from it.
export const ROW_LIMIT = 50000;

export const FLAGGED_PERSONS_QUERY = `SELECT id FROM persons WHERE properties.${FLAG} = true LIMIT ${ROW_LIMIT}`;

// One row per person, distinct id, channel and event-level flag, so the newest group gives the newest event.
// Identity events ($identify, $set) are sent with the account id, which marks the signed-in distinct ids.
export const FLAGGED_EVENTS_QUERY = `SELECT person_id, distinct_id, properties.distribution_channel AS channel,
  toString(properties.${FLAG}) AS flag, count() AS events,
  countIf(event IN ('$identify', '$set')) AS identity_events, max(timestamp) AS last_at
FROM events
WHERE timestamp >= now() - INTERVAL ${WINDOW_DAYS} DAY
  AND person_id IN (SELECT id FROM persons WHERE properties.${FLAG} = true)
GROUP BY person_id, distinct_id, channel, flag
LIMIT ${ROW_LIMIT}`;

// Release events that say "not a test user" exist only once the fixed build runs on a phone.
export const FIXED_BUILD_QUERY = `SELECT count() AS events, max(timestamp) AS last_at
FROM events
WHERE timestamp >= now() - INTERVAL 14 DAY
  AND properties.distribution_channel IN ('testflight', 'production')
  AND toString(properties.${FLAG}) = 'false'`;

export const REASONS = {
  clear: 'clear: the updated app, signed in, says this account is not a test user',
  development: 'keep: used a development build',
  stillFlagged: 'keep: the app still flags this account (staff, or a phone without the update yet)',
  noEvidence: `keep: no signed-in release event in ${WINDOW_DAYS} days`,
};

function eventFlag(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
}

/**
 * @param {string[]} personIds persons flagged now (FLAGGED_PERSONS_QUERY)
 * @param {Array<[string, string, string|null, string|null, number, number, string]>} rows FLAGGED_EVENTS_QUERY results
 * @returns {Array<{ personId: string, action: 'clear'|'keep', reason: string }>}
 */
export function decide(personIds, rows) {
  const byPerson = new Map(personIds.map((id) => [id, []]));
  for (const [personId, distinctId, channel, flag, events, identityEvents, lastAt] of rows) {
    byPerson.get(personId)?.push({ distinctId, channel, flag: eventFlag(flag), events, identityEvents, lastAt });
  }
  return [...byPerson].map(([personId, groups]) => {
    if (groups.some((group) => group.channel === 'development' && group.events > 0)) {
      return { personId, action: 'keep', reason: REASONS.development };
    }
    const signedIn = new Set(groups.filter((group) => group.identityEvents > 0).map((group) => group.distinctId));
    const newest = groups
      .filter((group) => signedIn.has(group.distinctId) && RELEASE_CHANNELS.includes(group.channel) && group.flag !== null)
      .reduce((latest, group) => (!latest || Date.parse(group.lastAt) > Date.parse(latest.lastAt) ? group : latest), null);
    if (!newest) return { personId, action: 'keep', reason: REASONS.noEvidence };
    if (newest.flag === false) return { personId, action: 'clear', reason: REASONS.clear };
    return { personId, action: 'keep', reason: REASONS.stillFlagged };
  });
}
