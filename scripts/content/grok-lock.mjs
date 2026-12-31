#!/usr/bin/env node
// One Chrome job at a time: a job takes this lock before touching Chrome and
// frees it at its end signal. A holder whose run is done, stopped or stalled
// no longer blocks, so a hung run cannot hold Chrome for hours.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { watchRun } from './grok-watch.mjs';

export const DEFAULT_LOCK = join(homedir(), 'grok-runs', 'chrome.lock');

function readHolder(lockPath) {
  try {
    return JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch {
    return null;
  }
}

export function acquire(lockPath, { taskKey, runFolder }, now = Date.now()) {
  const entry = JSON.stringify({ taskKey, runFolder, acquired: new Date(now).toISOString() });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // 'wx' fails if the file exists, so two jobs cannot both take it.
      writeFileSync(lockPath, entry, { flag: 'wx' });
      return { acquired: true };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    const holder = readHolder(lockPath);
    if (holder?.taskKey === taskKey) return { acquired: true };
    const state = holder && existsSync(holder.runFolder) ? watchRun(holder.runFolder, now).answer : 'stopped';
    if (state === 'running') return { acquired: false, holder, reason: `${holder.taskKey} holds Chrome (running)` };
    rmSync(lockPath, { force: true }); // holder ended, stopped or stalled: free it and retry once
  }
  return { acquired: false, reason: 'lock contended' };
}

export function release(lockPath, taskKey) {
  const holder = readHolder(lockPath);
  if (holder && holder.taskKey !== taskKey) return { released: false, reason: `held by ${holder.taskKey}` };
  rmSync(lockPath, { force: true });
  return { released: true };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, taskKey, runFolder, lockPath = DEFAULT_LOCK] = process.argv.slice(2);
  if (cmd === 'acquire' && taskKey && runFolder) {
    const r = acquire(lockPath, { taskKey, runFolder });
    console.log(r.acquired ? 'acquired' : `wait: ${r.reason}`);
    process.exit(r.acquired ? 0 : 1);
  } else if (cmd === 'release' && taskKey) {
    console.log(release(lockPath, taskKey).released ? 'released' : 'not held by this job');
  } else {
    console.error('usage: grok-lock.mjs acquire <task key> <run folder> | release <task key>');
    process.exit(2);
  }
}
