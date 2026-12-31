#!/usr/bin/env node
// Wraps a Grok Bot job description with one fixed set of run rules, so every
// run writes the same status and heartbeat files that grok-watch.mjs reads.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const STATUS_FILE = 'status.json';
export const HEARTBEAT_FILE = 'heartbeat.log';
export const SCRATCH_FOLDER = 'scratch';
export const SHELL_LIMIT_SECONDS = 90;
export const MAX_STEP_FAILURES = 3;

// Answers apply only to the exact notice listed; any other notice stops the run.
export const KNOWN_NOTICES = [
  {
    notice: "Meta's 'changes to the default Post to selection' notice",
    response: 'keep Instagram only, then continue',
  },
];

function requireText(value, name) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`job.${name} must be a non-empty string`);
  return value.trim();
}

// The rules put these in shell commands unquoted, so whitespace or shell characters would split them.
function requireSafeToken(value, name) {
  const text = requireText(value, name);
  if (!/^[A-Za-z0-9_./~-]+$/.test(text)) throw new Error(`job.${name} may use only letters, digits and _ . / ~ -`);
  return text;
}

function requireList(value, name) {
  if (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== 'string' || v.trim() === '')) {
    throw new Error(`job.${name} must be a non-empty list of strings`);
  }
  return value.map((v) => v.trim());
}

export function buildRules({ runFolder, taskKey, proofShots }) {
  const status = `${runFolder}/${STATUS_FILE}`;
  const heartbeat = `${runFolder}/${HEARTBEAT_FILE}`;
  return [
    `Before touching Chrome, run: node scripts/content/grok-lock.mjs acquire ${taskKey} ${runFolder}. If it prints "wait", append "<ISO time> waiting for Chrome lock" to ${heartbeat}, sleep 60 seconds and retry; never start while another job holds Chrome. Run "node scripts/content/grok-lock.mjs release ${taskKey}" at every end.`,
    `Write ${status} first, before any other action: {"task":"${taskKey}","state":"running","step":0,"updated":"<ISO time>"}.`,
    `After every step, append one line to ${heartbeat}: "<ISO time> step <n>/<total> <what you did>".`,
    `On every end, done or stopped, write ${status} with state "done" or "stopped" and a "reason", then send an Inbox report to ${taskKey} with that state and reason.`,
    `Run each osascript or shell call under a ${SHELL_LIMIT_SECONDS}-second limit (for example: timeout ${SHELL_LIMIT_SECONDS} <command>).`,
    `If the same step fails ${MAX_STEP_FAILURES} times, stop at a safe point: leave nothing half-posted, write the stopped status with the failing step as the reason and send the Inbox report.`,
    'Never search recursively (find, grep -r, ls -R, mdfind) over the Infinitary app folder; it hangs. Open only the exact paths listed in this job.',
    'Type dates and times into schedulers with the keyboard; never click through a calendar picker.',
    `Save only these proof screenshots, downscaled to at most 1280 pixels wide, into ${runFolder}: ${proofShots.join(', ')}. Save no others there. Write every other file the run needs that its steps do not name, such as working screenshots, in ${runFolder}/${SCRATCH_FOLDER}, never outside ${runFolder}: the Chrome lock counts writes there as the run still working.`,
    'Keep the Mac awake for the whole run: start caffeinate -dimsu -w <your pid> first.',
    `Answer only these informational notices, with the set response, and stop on any other notice: ${KNOWN_NOTICES.map((n) => `${n.notice} -> ${n.response}`).join('; ')}.`,
  ];
}

function parseJob(job) {
  return {
    taskKey: requireSafeToken(job?.taskKey, 'taskKey'),
    runFolder: requireSafeToken(job?.runFolder, 'runFolder').replace(/\/+$/, ''),
    steps: requireList(job?.steps, 'steps'),
    paths: requireList(job?.paths, 'paths'),
    proofShots: requireList(job?.proofShots, 'proofShots'),
    due: job?.due == null ? undefined : requireDue(job.due),
  };
}

function requireDue(value) {
  // An explicit Z or offset keeps jobs written in different zones comparable.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error('job.due must be an ISO date-time with Z or an offset');
  }
  return value;
}

const numbered = (list) => list.map((item, i) => `${i + 1}. ${item}`).join('\n');
const bullets = (list) => list.map((item) => `- ${item}`).join('\n');

function jobSections({ taskKey, runFolder, steps, paths, proofShots }) {
  return [
    'Run rules (fixed; follow all of them):',
    numbered(buildRules({ runFolder, taskKey, proofShots })),
    '',
    `Steps (${steps.length}):`,
    numbered(steps),
    '',
    'Exact file paths:',
    bullets(paths),
    '',
    'Named proof screenshots:',
    bullets(proofShots),
  ];
}

export function buildJob(job) {
  const parsed = parseJob(job);
  return [`Job for ${parsed.taskKey}`, '', ...jobSections(parsed)].join('\n');
}

// Soonest due first; jobs without a due time keep their given order after the dated ones.
export function orderJobs(jobs) {
  return jobs
    .map((job, index) => ({ job, index }))
    .sort((a, b) => {
      const da = a.job.due === undefined ? Infinity : Date.parse(a.job.due);
      const db = b.job.due === undefined ? Infinity : Date.parse(b.job.due);
      return da === db ? a.index - b.index : da < db ? -1 : 1;
    })
    .map(({ job }) => job);
}

// One request that runs the jobs back to back: each job ends with its own status file and
// Inbox report, then the next starts at once, with no handoff back to the crew.
export function buildRun(jobs) {
  if (!Array.isArray(jobs) || jobs.length === 0) throw new Error('jobs must be a non-empty list');
  const ordered = orderJobs(jobs.map(parseJob));
  const keys = ordered.map((j) => j.taskKey);
  if (new Set(keys).size !== keys.length) throw new Error('each job needs its own taskKey');
  const folders = ordered.map((j) => j.runFolder);
  if (new Set(folders).size !== folders.length) throw new Error('each job needs its own runFolder');
  const out = [
    `Run ${ordered.length} jobs in this order, one at a time: ${keys.join(', ')}`,
    '',
    'Run order rules (fixed):',
    numbered([
      'Do the jobs strictly in the order listed; never start one while another is running.',
      "When a job ends, done or stopped, write its status file and send its Inbox report first, then start the next job at once; do not wait for a reply.",
      'A stopped job does not cancel the later jobs; start the next one unless its own rules say otherwise.',
      'Each job below has its own run rules, status file, heartbeat and proof screenshots; follow each only within its own job.',
    ]),
  ];
  ordered.forEach((job, i) => {
    out.push('', `=== Job ${i + 1} of ${ordered.length}: ${job.taskKey} ===`, ...jobSections(job));
  });
  return out.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/content/grok-job.mjs <job.json | jobs.json (a list)>');
    process.exit(2);
  }
  const spec = JSON.parse(readFileSync(file, 'utf8'));
  console.log(Array.isArray(spec) ? buildRun(spec) : buildJob(spec));
}
