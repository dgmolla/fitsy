#!/usr/bin/env node
// Wraps a Grok Bot job description with one fixed set of run rules, so every
// run writes the same status and heartbeat files that grok-watch.mjs reads.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const STATUS_FILE = 'status.json';
export const HEARTBEAT_FILE = 'heartbeat.log';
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
    `Save only these proof screenshots, downscaled to at most 1280 pixels wide, into ${runFolder}: ${proofShots.join(', ')}. Save no others.`,
    'Keep the Mac awake for the whole run: start caffeinate -dimsu -w <your pid> first.',
    `Answer only these informational notices, with the set response, and stop on any other notice: ${KNOWN_NOTICES.map((n) => `${n.notice} -> ${n.response}`).join('; ')}.`,
  ];
}

export function buildJob(job) {
  const taskKey = requireSafeToken(job?.taskKey, 'taskKey');
  const runFolder = requireSafeToken(job?.runFolder, 'runFolder').replace(/\/+$/, '');
  const steps = requireList(job?.steps, 'steps');
  const paths = requireList(job?.paths, 'paths');
  const proofShots = requireList(job?.proofShots, 'proofShots');
  const rules = buildRules({ runFolder, taskKey, proofShots });
  const numbered = (list) => list.map((item, i) => `${i + 1}. ${item}`).join('\n');
  const bullets = (list) => list.map((item) => `- ${item}`).join('\n');
  return [
    `Job for ${taskKey}`,
    '',
    'Run rules (fixed; follow all of them):',
    numbered(rules),
    '',
    `Steps (${steps.length}):`,
    numbered(steps),
    '',
    'Exact file paths:',
    bullets(paths),
    '',
    'Named proof screenshots:',
    bullets(proofShots),
  ].join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/content/grok-job.mjs <job.json>');
    process.exit(2);
  }
  console.log(buildJob(JSON.parse(readFileSync(file, 'utf8'))));
}
