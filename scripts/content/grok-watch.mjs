#!/usr/bin/env node
// Reads a Grok Bot run folder and prints done, stopped, running or stalled.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEARTBEAT_FILE, STATUS_FILE } from './grok-job.mjs';

export const STALL_MINUTES = 10;

// A folder's own mtime moves only when an entry is added or removed, so a file rewritten in a
// subfolder counts only if every file below the run folder is read.
// The run may delete its own files and folders while this reads them, so a vanished entry is
// skipped rather than crashing the lock. Symlinks are neither followed nor counted by target.
function newestWrite(folder) {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return 0;
    throw err;
  }
  let newest = 0;
  for (const entry of entries) {
    const path = join(folder, entry.name);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info) newest = Math.max(newest, info.mtimeMs);
    if (entry.isDirectory()) newest = Math.max(newest, newestWrite(path));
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
