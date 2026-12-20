#!/usr/bin/env node
// Unsets the $internal_or_test_user person property that release builds wrongly set, sparing staff and test
// accounts. Safe to rerun: each run decides again from current events.
// Commands: inspect (changes nothing: lists each flagged person's decision and checks the key may write), apply
// (unsets the persons inspect would clear, then re-reads the flags until PostHog shows them cleared).
// Reads POSTHOG_PERSONAL_API_KEY from the environment and prints only counts, person ids and decisions, never the
// key, emails or other person properties. Never touches feature flags or events.
// One self-contained file: the secrets wrapper runs a private copy of it, where a sibling import would not resolve.
import { appendFileSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { argv, env, exit } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// Release builds before the production-origin fix sent $internal_or_test_user=true for every account, and the
// app only ever sends that person property as true, so those persons stay excluded until it is unset here.
// The crew cannot read account metadata in production, so the app's own classifier is the witness: a fixed
// release build sends the event-level flag as false only for a signed-in account without staff metadata and
// without the review email. A person is cleared only when its newest signed-in release event says false and it
// never used a development build, whose flag is a deliberate one-way test classification.

export const FLAG = '$internal_or_test_user';
export const RELEASE_CHANNELS = ['testflight', 'production'];
export const WINDOW_DAYS = 120;
// A result that reaches its limit may be cut short, so a run refuses to decide from it.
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

const HOST = env.POSTHOG_HOST ?? 'https://us.posthog.com';
const PROJECT_ID = env.POSTHOG_PROJECT_ID ?? '361712';
const KEY = env.POSTHOG_PERSONAL_API_KEY;
// A secrets-wrapper run's stdout is not shown, so lines also append to a git-ignored report file.
const REPORT_FILE = env.POSTHOG_REPORT_FILE ?? '.evidence/posthog-stale-test-flag.txt';
// Person updates reach the persons table through ingestion, usually within a minute.
const VERIFY_ATTEMPTS = 12;
const VERIFY_INTERVAL_MS = 10_000;

let reportReady = false;
function say(line) {
  console.log(line);
  if (!reportReady) {
    mkdirSync(dirname(REPORT_FILE), { recursive: true });
    reportReady = true;
  }
  appendFileSync(REPORT_FILE, `${line}\n`);
}

async function api(method, path, body) {
  const response = await fetch(`${HOST}/api/projects/${PROJECT_ID}${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${method} ${path} failed with HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function hogql(query) {
  const answer = await api('POST', '/query/', { query: { kind: 'HogQLQuery', query } });
  if (answer.results.length >= ROW_LIMIT) throw new Error(`a query returned ${ROW_LIMIT} rows and may be cut short`);
  return answer.results;
}

async function flaggedPersonIds() {
  return (await hogql(FLAGGED_PERSONS_QUERY)).map(([id]) => id);
}

async function plan() {
  const personIds = await flaggedPersonIds();
  const decisions = decide(personIds, await hogql(FLAGGED_EVENTS_QUERY));
  const [[fixedEvents, fixedLastAt]] = await hogql(FIXED_BUILD_QUERY);
  say(`run at ${new Date().toISOString()}`);
  say(`release events saying not a test user in 14 days (the fixed build is on phones): ${fixedEvents}${fixedEvents ? `, newest ${fixedLastAt}` : ''}`);
  say(`persons flagged ${FLAG}=true: ${personIds.length}`);
  const counts = new Map();
  for (const { reason } of decisions) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  for (const [reason, count] of counts) say(`  ${count} ${reason}`);
  for (const { personId, reason } of decisions) say(`person ${personId}: ${reason}`);
  return decisions.filter(({ action }) => action === 'clear').map(({ personId }) => personId);
}

// PostHog checks the key's scope (403) before it looks the person up (404), so an unset aimed at a person that
// cannot exist shows whether apply may write without changing anyone.
const NO_PERSON = '00000000-0000-0000-0000-000000000000';
async function writeAccess() {
  const response = await fetch(`${HOST}/api/projects/${PROJECT_ID}/persons/${NO_PERSON}/delete_property/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ $unset: FLAG }),
  });
  if (response.status === 404) return 'yes';
  if (response.status === 403) return 'no, the key lacks person:write';
  return `unknown, HTTP ${response.status}`;
}

async function inspect() {
  const project = await api('GET', '/');
  say(`persons on events mode: ${project.modifiers?.personsOnEventsMode ?? 'project default'}`);
  say(`key may unset person properties: ${await writeAccess()}`);
  await plan();
}

async function apply() {
  const toClear = await plan();
  const cleared = [];
  for (const personId of toClear) {
    await api('POST', `/persons/${personId}/delete_property/`, { $unset: FLAG });
    cleared.push(personId);
    say(`unset ${FLAG} on person ${personId}`);
  }
  say(`unset requests sent: ${cleared.length} of ${toClear.length}`);
  if (!cleared.length) return;
  for (let attempt = 1; attempt <= VERIFY_ATTEMPTS; attempt += 1) {
    await delay(VERIFY_INTERVAL_MS);
    const stillFlagged = new Set(await flaggedPersonIds());
    const remaining = cleared.filter((id) => stillFlagged.has(id));
    say(`check ${attempt}: ${cleared.length - remaining.length} of ${cleared.length} cleared persons no longer flagged`);
    if (!remaining.length) return;
  }
  throw new Error('some cleared persons still read as flagged; rerun inspect later before repeating apply');
}

async function main() {
  if (!KEY) {
    console.error('POSTHOG_PERSONAL_API_KEY is not set; run this through the secrets wrapper.');
    exit(2);
  }
  const [command] = argv.slice(2);
  try {
    if (command === 'inspect') await inspect();
    else if (command === 'apply') await apply();
    else {
      console.error('usage: clear-stale-test-flag.mjs inspect | apply');
      exit(2);
    }
  } catch (error) {
    say(`error: ${error.message}`);
    exit(1);
  }
}

// Run only as a program, so the test can import decide() without a key. Node names the main module by its real
// path, and a private run folder can sit behind a symlinked temp folder, so argv[1] is resolved the same way.
if (argv[1] && import.meta.url === pathToFileURL(realpathSync(argv[1])).href) await main();
