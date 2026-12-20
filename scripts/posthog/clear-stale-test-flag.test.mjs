import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, REASONS } from './clear-stale-test-flag.mjs';

// Intent: persons wrongly flagged as test users by release builds are unset, and staff keep the flag.
// Rows follow FLAGGED_EVENTS_QUERY: person, distinct id, channel, event flag, events, identity events, newest.
// Signed-in distinct ids are Supabase account ids; anonymous ones are the SDK's pre-sign-in ids.
const REAL = '0193f1a2-5c4e-7a10-9d2b-6f1e2a3b4c5d';
const STAFF = '0193f1a2-5c4e-7a10-9d2b-6f1e2a3b4c5e';
const OLD_BUILD = '0193f1a2-5c4e-7a10-9d2b-6f1e2a3b4c5f';
const DEVELOPER = '0193f1a2-5c4e-7a10-9d2b-6f1e2a3b4c60';
const INACTIVE = '0193f1a2-5c4e-7a10-9d2b-6f1e2a3b4c61';
const ANONYMOUS_ONLY = '0193f1a2-5c4e-7a10-9d2b-6f1e2a3b4c62';

const rows = [
  // Old build before the update, then the updated app signed in.
  [REAL, '6a1d5f0e-2b7c-4e8f-9a01-3c5d7e9f1b2a', 'testflight', 'true', 41, 6, '2026-12-19T18:02:11Z'],
  [REAL, '6a1d5f0e-2b7c-4e8f-9a01-3c5d7e9f1b2a', 'testflight', 'false', 12, 2, '2026-12-21T16:40:05Z'],
  [REAL, '01940a7c-11d2-7b3e-8c4f-5a6b7c8d9e0f', 'testflight', 'false', 9, 0, '2026-12-21T16:38:57Z'],
  // Staff on the updated app: onboarding before sign-in says false, signed-in events still say true.
  [STAFF, '01940a7c-11d2-7b3e-8c4f-5a6b7c8d9e10', 'testflight', 'false', 15, 0, '2026-12-22T09:15:00Z'],
  [STAFF, '7b2e6a1f-3c8d-4f90-ab12-4d6e8f0a2c3b', 'testflight', 'true', 30, 5, '2026-12-21T20:11:43Z'],
  // A phone that has not received the update yet.
  [OLD_BUILD, '8c3f7b2a-4d9e-4a01-bc23-5e7f9a1b3d4c', 'testflight', 'true', 22, 4, '2026-12-21T07:30:00Z'],
  // A developer who also used a development build; the release app says false.
  [DEVELOPER, '9d4a8c3b-5e0f-4b12-8d34-6f8a0b2c4e5d', 'development', 'true', 64, 9, '2026-12-10T22:05:19Z'],
  [DEVELOPER, '9d4a8c3b-5e0f-4b12-8d34-6f8a0b2c4e5d', 'testflight', 'false', 7, 1, '2026-12-21T12:00:00Z'],
  // Never signed in on a release build in the window.
  [ANONYMOUS_ONLY, '01940a7c-11d2-7b3e-8c4f-5a6b7c8d9e11', 'testflight', 'false', 4, 0, '2026-12-21T10:00:00Z'],
];

function decisionFor(personId) {
  return decide([REAL, STAFF, OLD_BUILD, DEVELOPER, INACTIVE, ANONYMOUS_ONLY], rows).find((d) => d.personId === personId);
}

test('clears a person whose newest signed-in release event says not a test user', () => {
  assert.deepEqual(decisionFor(REAL), { personId: REAL, action: 'clear', reason: REASONS.clear });
});

test('keeps staff whose signed-in events say test, even when newer anonymous events say not', () => {
  assert.deepEqual(decisionFor(STAFF), { personId: STAFF, action: 'keep', reason: REASONS.stillFlagged });
});

test('keeps a person whose phone still runs the old build', () => {
  assert.deepEqual(decisionFor(OLD_BUILD), { personId: OLD_BUILD, action: 'keep', reason: REASONS.stillFlagged });
});

test('keeps anyone who used a development build, whatever the release app says', () => {
  assert.deepEqual(decisionFor(DEVELOPER), { personId: DEVELOPER, action: 'keep', reason: REASONS.development });
});

test('keeps a person with no signed-in release events', () => {
  assert.deepEqual(decisionFor(INACTIVE), { personId: INACTIVE, action: 'keep', reason: REASONS.noEvidence });
  assert.deepEqual(decisionFor(ANONYMOUS_ONLY), { personId: ANONYMOUS_ONLY, action: 'keep', reason: REASONS.noEvidence });
});

test('decides only for persons flagged now, ignoring rows for anyone else', () => {
  assert.deepEqual(decide([OLD_BUILD], rows).map((d) => d.personId), [OLD_BUILD]);
});
