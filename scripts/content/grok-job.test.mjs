// Intent: FIT-267 part grok-end-signal - fixed run rules on every Grok Bot job, and a watcher with four answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJob } from './grok-job.mjs';
import { watchRun } from './grok-watch.mjs';
import { acquire, release } from './grok-lock.mjs';

const job = {
  taskKey: 'FIT-300',
  runFolder: '/Users/me/runs/fit-300/',
  steps: ['Open TikTok Studio', 'Read the scheduled list'],
  paths: ['/Users/me/runs/fit-300/notes.txt'],
  proofShots: ['scheduled-list.png'],
};

test('every built job carries the fixed rules around the job description', () => {
  const text = buildJob(job);
  assert.match(text, /append "<ISO time> waiting for Chrome lock" to \/Users\/me\/runs\/fit-300\/heartbeat\.log/);
  assert.match(text, /grok-lock\.mjs acquire FIT-300 \/Users\/me\/runs\/fit-300.*release FIT-300/);
  assert.match(text, /Write \/Users\/me\/runs\/fit-300\/status\.json first/);
  assert.match(text, /append one line to \/Users\/me\/runs\/fit-300\/heartbeat\.log/);
  assert.match(text, /state "done" or "stopped" and a "reason", then send an Inbox report to FIT-300/);
  assert.match(text, /under a 90-second limit/);
  assert.match(text, /fails 3 times, stop at a safe point/);
  assert.match(text, /Never search recursively .* Infinitary app folder/);
  assert.match(text, /Type dates and times .* never click through a calendar/);
  assert.match(text, /Save only these proof screenshots, downscaled .*: scheduled-list\.png\. Save no others/);
  assert.match(text, /caffeinate/);
  assert.match(text, /stop on any other notice: .*default Post to selection.* -> keep Instagram only/);
  assert.match(text, /1\. Open TikTok Studio\n2\. Read the scheduled list/);
  assert.match(text, /- \/Users\/me\/runs\/fit-300\/notes\.txt/);
});

test('a job missing its steps, paths or proof shots is refused', () => {
  assert.throws(() => buildJob({ ...job, steps: [] }), /steps/);
  assert.throws(() => buildJob({ ...job, paths: undefined }), /paths/);
  assert.throws(() => buildJob({ ...job, proofShots: [''] }), /proofShots/);
  assert.throws(() => buildJob({ ...job, taskKey: ' ' }), /taskKey/);
  assert.throws(() => buildJob({ ...job, runFolder: '/Users/me/Grok Runs/fit-300' }), /runFolder may use only/);
});

function runFolder({ status, heartbeat, ageMin }, now) {
  const dir = mkdtempSync(join(tmpdir(), 'grok-run-'));
  const stamp = new Date(now - ageMin * 60000);
  if (status) writeFileSync(join(dir, 'status.json'), JSON.stringify(status));
  if (heartbeat) writeFileSync(join(dir, 'heartbeat.log'), heartbeat);
  for (const f of ['status.json', 'heartbeat.log']) {
    try { utimesSync(join(dir, f), stamp, stamp); } catch {}
  }
  return dir;
}

const NOW = Date.now();
const beat = '2026-12-31T10:00:00Z step 1/2 opened studio\n2026-12-31T10:02:00Z step 2/2 read list\n';

test('watcher answers done and stopped from the final status', () => {
  const done = watchRun(runFolder({ status: { state: 'done', reason: 'list read' }, heartbeat: beat, ageMin: 1 }, NOW), NOW);
  assert.equal(done.answer, 'done');
  const stopped = watchRun(runFolder({ status: { state: 'stopped', reason: 'step 2 failed 3 times' }, heartbeat: beat, ageMin: 30 }, NOW), NOW);
  assert.equal(stopped.answer, 'stopped');
  assert.match(stopped.line, /step 2 failed 3 times/);
});

test('watcher answers running with the last step and age, and stalled after 10 minutes of silence', () => {
  const running = watchRun(runFolder({ status: { state: 'running' }, heartbeat: beat, ageMin: 4 }, NOW), NOW);
  assert.equal(running.answer, 'running');
  assert.equal(running.line, 'running: last step: 2026-12-31T10:02:00Z step 2/2 read list, age 4 min');
  const nine = watchRun(runFolder({ status: { state: 'running' }, heartbeat: beat, ageMin: 9 }, NOW), NOW);
  assert.equal(nine.answer, 'running');
  const stalled = watchRun(runFolder({ status: { state: 'running' }, heartbeat: beat, ageMin: 11 }, NOW), NOW);
  assert.equal(stalled.answer, 'stalled');
  assert.match(stalled.line, /nothing written for 11 min/);
});

test('watcher reads a real Grok Bot run that stopped on busy Chrome (FIT-272 proof run)', () => {
  const folder = fileURLToPath(new URL('./fixtures/grok-run-stopped', import.meta.url));
  const result = watchRun(folder, Date.now());
  assert.equal(result.answer, 'stopped');
  assert.match(result.line, /^stopped: Chrome is busy/);
});

test('a job waits while another job runs, and takes the lock once that run ends, stops or stalls', () => {
  const lock = join(mkdtempSync(join(tmpdir(), 'grok-lock-')), 'missing-folder', 'chrome.lock');
  const running = runFolder({ status: { state: 'running' }, heartbeat: beat, ageMin: 2 }, NOW);
  assert.equal(acquire(lock, { taskKey: 'FIT-1', runFolder: running }, NOW).acquired, true);
  const blocked = acquire(lock, { taskKey: 'FIT-2', runFolder: '/x' }, NOW);
  assert.equal(blocked.acquired, false);
  assert.match(blocked.reason, /FIT-1 holds Chrome/);
  assert.equal(release(lock, 'FIT-2').released, false);
  writeFileSync(join(running, 'status.json'), JSON.stringify({ state: 'done' }));
  assert.equal(acquire(lock, { taskKey: 'FIT-2', runFolder: '/x' }, NOW).acquired, true);
  assert.equal(release(lock, 'FIT-2').released, true);
  const stalled = runFolder({ status: { state: 'running' }, heartbeat: beat, ageMin: 11 }, NOW);
  acquire(lock, { taskKey: 'FIT-3', runFolder: stalled }, NOW);
  assert.equal(acquire(lock, { taskKey: 'FIT-4', runFolder: '/x' }, NOW).acquired, true);
});
