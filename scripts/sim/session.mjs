#!/usr/bin/env node
// One simulator lock hold covers a simulator's whole booted life.
// A per-command `lockf` releases the lock when `simctl boot` exits, so the
// booted simulator would outlive it; this session takes the lock before the
// boot and gives it back only after the shutdown.
// The Test Store build loads its JavaScript from owned Metro on a port fixed at
// build time, so a server left running would make the next task's run fail on
// a busy port; the session stops every recorded Metro before the release.
//
//   node scripts/sim/session.mjs <UDID> -- <command> [arguments]
//   node scripts/sim/session.mjs --held          print the UDID a live session holds
//   node scripts/sim/session.mjs --wait <UDID>   wait until that UDID's session has booted it
//   node scripts/sim/session.mjs --stop <UDID>   end that UDID's session
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../verify/impact-plan.mjs';

const UDID = /^[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/i;
const LOCK_WAIT_SECONDS = 3600;
const STOP_GRACE_MS = 30_000;
const METRO_STOP_MS = 10_000;
const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };
const controlDirectory = fileURLToPath(new URL('.', import.meta.url));
export const lockFile = () => join(homedir(), 'fitsy-refactor/loop/sim.lock');
const sessionFile = () => join(homedir(), 'fitsy-refactor/loop/sim-session.json');
const metroDirectory = () => join(homedir(), 'fitsy-refactor/loop/sim-metro');

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}
// A killed session leaves its marker behind, and the system can give its
// process number to another program, so only a running session proves the hold.
function sessionProcess(pid) {
  if (!alive(pid)) return false;
  const command = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout || '';
  return command.includes('session.mjs');
}
function liveSession() {
  let session;
  try { session = JSON.parse(readFileSync(sessionFile(), 'utf8')); } catch { return null; }
  return UDID.test(session?.udid || '') && Number.isInteger(session.pid) && session.pid > 0 && sessionProcess(session.pid) ? session : null;
}
// The marker is written only while its session holds the lock, so a marker
// naming a running session proves the hold.
export const heldSimulator = () => liveSession()?.udid || null;
export function requireHeldSimulator(udid) {
  if (heldSimulator() !== udid)
    throw new Error(`Simulator ${udid} is outside a simulator session; drive it through ` +
      `node scripts/sim/session.mjs ${udid} -- <command>, which holds the simulator lock from boot to shutdown`);
}

// An ending session has stopped, or is stopping, its Metro, so a server started
// then would outlive the lock.
export function requireMetroSession() {
  const live = liveSession();
  if (!live || live.ending)
    throw new Error('Owned Metro starts only inside a running simulator session, which stops it before releasing the simulator lock; ' +
      'run it through node scripts/sim/session.mjs <UDID> -- <command>');
}
// Start time and command tell a process from a later one given the same number.
const processIdentity = pid => (spawnSync('ps', ['-p', String(pid), '-o', 'lstart=,command='],
  { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout || '').trim();
// `receipt` is the starter's own ownership file, retired with the server so a
// later process given the same number is never mistaken for it.
export function holdMetro({ pid, port, receipt }) {
  const identity = processIdentity(pid);
  if (!identity) throw new Error(`Owned Metro ${pid} is not running`);
  mkdirSync(metroDirectory(), { recursive: true });
  const file = join(metroDirectory(), `${pid}.json`), temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ pid, identity, port, receipt }) + '\n');
  renameSync(temporary, file);
  // Checked only after the record exists: a server refused here, or one a
  // session that began ending may already have swept past, stays recorded for
  // the next sweep even when its starter cannot stop it.
  requireMetroSession();
}
export const releaseMetro = pid => rmSync(join(metroDirectory(), `${pid}.json`), { force: true });
function signalMetro(pid, signal) {
  // Metro starts detached, so it leads a process group that holds its workers.
  try { process.kill(-pid, signal); }
  catch { try { process.kill(pid, signal); } catch { /* already gone */ } }
}
async function metroGone(held, ms) {
  for (const deadline = Date.now() + ms; processIdentity(held.pid) === held.identity;) {
    if (Date.now() > deadline) return false;
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  return true;
}
function retireReceipt(held) {
  try { if (JSON.parse(readFileSync(held.receipt, 'utf8')).pid === held.pid) rmSync(held.receipt); }
  catch { /* no receipt left to retire */ }
}
// Called only while this session holds the lock, so every recorded server is
// either its own or one a killed session could not stop.
async function stopHeldMetro() {
  let names;
  try { names = readdirSync(metroDirectory()).filter(name => /^\d+\.json$/.test(name)); } catch { return; }
  const stuck = [];
  for (const name of names) {
    const file = join(metroDirectory(), name);
    let held = null;
    try { held = JSON.parse(readFileSync(file, 'utf8')); } catch { /* unreadable: names no process to stop */ }
    if (Number.isInteger(held?.pid) && held.pid > 0 && held.identity && processIdentity(held.pid) === held.identity) {
      signalMetro(held.pid, 'SIGTERM');
      if (!await metroGone(held, METRO_STOP_MS)) { signalMetro(held.pid, 'SIGKILL'); await metroGone(held, 5000); }
      if (processIdentity(held.pid) === held.identity) { stuck.push(held.pid); continue; }
      console.error(`Stopped owned Metro ${held.pid} on port ${held.port} before releasing the simulator lock`);
    }
    if (held) retireReceipt(held);
    rmSync(file, { force: true });
  }
  if (stuck.length) throw new Error(`Owned Metro ${stuck.join(', ')} did not stop; its record is kept for the next session`);
}

function simctl(args, timeout = 120_000) {
  const result = spawnSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout });
  if (result.error) throw result.error;
  return result;
}
function devices() {
  const result = simctl(['list', 'devices', '--json']);
  if (result.status !== 0) throw new Error(`xcrun simctl list failed: ${result.stderr.trim()}`);
  return Object.values(JSON.parse(result.stdout).devices).flat();
}
const stateOf = udid => devices().find(item => item.udid === udid)?.state;
const running = state => state === 'Booted' || state === 'Booting';
function shutdown(udid) {
  if (!running(stateOf(udid))) return;
  const result = simctl(['shutdown', udid]);
  if (running(stateOf(udid)))
    throw new Error(`Simulator ${udid} did not shut down: ${(result.stderr || '').trim() || `exit ${result.status}`}`);
}

let current = null, stopping = null;
function exitOf(child) {
  return new Promise((resolveExit, reject) => {
    child.once('exit', (code, signal) => resolveExit({ code, signal }));
    child.once('error', reject);
  });
}
// lockf's descriptor form locks an open file description this process shares
// with it, so the lock lasts exactly as long as this process keeps `fd` open.
async function acquireLock(file, started = Date.now()) {
  mkdirSync(dirname(file), { recursive: true });
  for (;;) {
    if (stopping) return null;
    const fd = openSync(file, 'a');
    const wait = Math.max(0, Math.ceil(LOCK_WAIT_SECONDS - (Date.now() - started) / 1000));
    const locker = spawn('lockf', ['-s', '-t', String(wait), '3'], { stdio: ['ignore', 'ignore', 'inherit', fd] });
    current = locker;
    const { code, error } = await exitOf(locker).catch(failure => ({ error: failure }));
    current = null;
    if (error) {
      closeSync(fd);
      throw new Error(`Cannot take the simulator lock: lockf did not start (${error.code || error.message}); simulator sessions need macOS`);
    }
    if (code !== 0) {
      closeSync(fd);
      if (stopping) return null;
      throw new Error(`Timed out after ${LOCK_WAIT_SECONDS}s waiting for the simulator lock ${file}`);
    }
    // A plain `lockf` holder deletes the lock file when it exits. A lock taken
    // on that deleted file while waiting excludes nobody, so take the new one.
    try { if (fstatSync(fd).ino === statSync(file).ino) return fd; } catch { /* deleted; retry */ }
    closeSync(fd);
  }
}

async function run(command, args) {
  const child = spawn(command, args, { stdio: 'inherit' });
  current = child;
  const spawned = new Promise((resolveSpawn, reject) => { child.once('spawn', resolveSpawn); child.once('error', reject); });
  try { await spawned; } catch (error) { current = null; throw error; }
  if (stopping) child.kill(stopping);
  const result = await exitOf(child);
  current = null;
  return result;
}
function stop(signal) {
  if (stopping) { current?.kill('SIGKILL'); return; }
  stopping = signal;
  if (!current) return;
  current.kill(signal);
  const child = current;
  setTimeout(() => { if (current === child) child.kill('SIGKILL'); }, STOP_GRACE_MS).unref();
}

export async function session(udid, command, args) {
  if (!UDID.test(udid || '') || !command) throw new Error('Usage: node scripts/sim/session.mjs <UDID> -- <command> [arguments]');
  if (heldSimulator() === udid)
    throw new Error(`A simulator session already holds ${udid}; run the command in that session without another session or lockf`);
  if (!stateOf(udid)) throw new Error(`No simulator ${udid}; create it with xcrun simctl create first`);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(signal));
  // Waiting while booted is the idle memory the lock exists to prevent.
  if (running(stateOf(udid))) {
    console.error(`Shutting down ${udid}, booted outside the simulator lock, before waiting for the lock`);
    shutdown(udid);
  }
  const fd = await acquireLock(lockFile());
  if (!fd) return 128 + SIGNALS[stopping];
  const marker = sessionFile(), temporary = `${marker}.${process.pid}.tmp`;
  const record = { udid, pid: process.pid, owner: process.env.FITSY_SIM_OWNER || null, startedAt: new Date().toISOString() };
  const mark = state => {
    writeFileSync(temporary, JSON.stringify({ ...record, ...state }) + '\n');
    renameSync(temporary, marker);
  };
  let status = null;
  try {
    mark({ ready: false });
    const others = devices().filter(item => item.udid !== udid && running(item.state));
    if (others.length) {
      throw new Error(`Not booting ${udid}: ${others.map(item => `${item.name} (${item.udid})`).join(', ')} ` +
        'is already booted outside the simulator lock, so two simulators would run at once; its owner must shut it down');
    }
    console.error(`Simulator session ${process.pid} holds the simulator lock for ${udid}`);
    await stopHeldMetro();
    if (!stopping) {
      const boot = await run('bash', [join(controlDirectory, 'sim'), 'boot']);
      if (boot.code !== 0 && !stopping) throw new Error(`Simulator ${udid} did not boot (sim boot exit ${boot.code})`);
    }
    if (!stopping) {
      mark({ ready: true });
      const result = await run(command, args);
      status = result.code ?? 128 + (SIGNALS[result.signal] || 0);
    }
  } catch (error) {
    console.error(error.message);
  } finally {
    try {
      // Marked first, so a command beside the session starts no Metro after the sweep.
      mark({ ready: false, ending: true });
      await stopHeldMetro();
    } catch (error) { console.error(error.message); if (!status) status = 1; }
    try { shutdown(udid); }
    catch (error) { console.error(error.message); if (!status) status = 1; }
    finally {
      if (liveSession()?.pid === process.pid) rmSync(marker, { force: true });
      rmSync(temporary, { force: true });
      closeSync(fd);
    }
  }
  if (stopping && !status) return 128 + SIGNALS[stopping];
  return status ?? 1;
}

function sessionRunningFor(udid) {
  const processes = spawnSync('ps', ['-axo', 'command='], { encoding: 'utf8' }).stdout || '';
  return processes.split('\n').some(line => line.includes('session.mjs') && line.includes(` ${udid} --`));
}
// A background session (`-- sleep 3600 &`) may still be waiting for the lock
// or booting, so commands run beside it must first wait until it is ready.
export async function waitForSession(udid, timeoutMs = (LOCK_WAIT_SECONDS + 600) * 1000) {
  if (!UDID.test(udid || '')) throw new Error('Usage: node scripts/sim/session.mjs --wait <UDID>');
  const started = Date.now();
  for (;;) {
    const live = liveSession();
    if (live?.udid === udid && live.ready) return;
    // The shell may still be starting a session it launched in the background.
    if (Date.now() - started > 5000 && !sessionRunningFor(udid))
      throw new Error(`No simulator session for ${udid} is running; start node scripts/sim/session.mjs ${udid} -- <command> first`);
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for the simulator session for ${udid}`);
    await new Promise(resolveWait => setTimeout(resolveWait, 500));
  }
}

export async function stopSession(udid, timeoutMs = 120_000) {
  const live = liveSession();
  if (!UDID.test(udid || '') || live?.udid !== udid) throw new Error(`No live simulator session holds ${udid}`);
  process.kill(live.pid, 'SIGTERM');
  // The session removes its marker only after the shutdown.
  for (const deadline = Date.now() + timeoutMs; liveSession()?.pid === live.pid;) {
    if (Date.now() > deadline) throw new Error(`Session ${live.pid} for ${udid} did not end within ${timeoutMs / 1000}s`);
    await new Promise(resolveWait => setTimeout(resolveWait, 200));
  }
  if (running(stateOf(udid))) throw new Error(`Session ${live.pid} ended but ${udid} is still booted`);
}

if (isMain(import.meta.url)) {
  const [first, ...rest] = process.argv.slice(2);
  try {
    if (first === '--held') {
      const held = heldSimulator();
      if (!held) throw new Error('No live simulator session holds the simulator lock');
      console.log(held);
    } else if (first === '--wait') {
      await waitForSession(rest[0]);
      console.error(`Simulator session for ${rest[0]} has booted it`);
    } else if (first === '--stop') {
      await stopSession(rest[0]);
      console.error(`Simulator session for ${rest[0]} ended; the simulator is shut down`);
    } else {
      if (rest[0] !== '--') throw new Error('Usage: node scripts/sim/session.mjs <UDID> -- <command> [arguments]');
      process.exitCode = await session(first, rest[1], rest.slice(2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
