#!/usr/bin/env node
// Unsets the $internal_or_test_user person property that release builds wrongly set, sparing staff and test
// accounts (the rule is in stale-test-flag.mjs). Safe to rerun: each run decides again from current events.
// Commands: inspect (read only, lists each flagged person's decision), apply (unsets the persons inspect would
// clear, then re-reads the flags until PostHog shows them cleared).
// Reads POSTHOG_PERSONAL_API_KEY from the environment and prints only counts, person ids and decisions, never the
// key, emails or other person properties. Never touches feature flags or events.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { argv, env, exit } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { FIXED_BUILD_QUERY, FLAG, FLAGGED_EVENTS_QUERY, FLAGGED_PERSONS_QUERY, ROW_LIMIT, decide } from './stale-test-flag.mjs';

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

async function inspect() {
  const project = await api('GET', '/');
  say(`persons on events mode: ${project.modifiers?.personsOnEventsMode ?? 'project default'}`);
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
