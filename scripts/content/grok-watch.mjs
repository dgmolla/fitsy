#!/usr/bin/env node
// Reads a Grok Bot run folder and prints done, stopped, running or stalled.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEARTBEAT_FILE, STATUS_FILE } from './grok-job.mjs';

export const STALL_MINUTES = 10;

// A folder's own mtime moves only when an entry is added or removed, so a file rewritten in a
// subfolder counts only if every file below the run folder is read.
function newestWrite(folder) {
  let newest = 0;
  for (const name of readdirSync(folder, { recursive: true })) {
    // lstat keeps a symlink from counting its target's writes; a file removed mid-scan is skipped.
    const info = lstatSync(join(folder, name), { throwIfNoEntry: false });
    if (info) newest = Math.max(newest, info.mtimeMs);
  }
  return newest;
}

function lastLine(file) {
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim());
  return lines.length ? lines[lines.length - 1] : null;
}

export function watchRun(folder, now = Date.now()) {
  const statusPath = join(folder, STATUS_FILE);
  const status = existsSync(statusPath) ? safeJson(statusPath) : null;
  const last = lastLine(join(folder, HEARTBEAT_FILE));
  if (status?.state === 'done') return { answer: 'done', line: `done${status.reason ? `: ${status.reason}` : ''}` };
  if (status?.state === 'stopped') return { answer: 'stopped', line: `stopped: ${status.reason ?? 'no reason given'}` };
  const ageMin = Math.floor((now - newestWrite(folder)) / 60000);
  const step = last ?? 'no heartbeat yet';
  if (ageMin >= STALL_MINUTES) return { answer: 'stalled', line: `stalled: nothing written for ${ageMin} min, last step: ${step}` };
  return { answer: 'running', line: `running: last step: ${step}, age ${ageMin} min` };
}

function safeJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null; // a half-written status file counts as still running
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const folder = process.argv[2];
  if (!folder || !existsSync(folder)) {
    console.error('usage: node scripts/content/grok-watch.mjs <run folder>');
    process.exit(2);
  }
  console.log(watchRun(folder).line);
}
