// Intent: a Fitsy task boots or keeps a simulator booted only while it holds
// the one simulator lock, so a 16 GB Mac never runs two simulators at once.
// Only xcrun is a stand-in; lockf, sim and the session are real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const sessionPath = join(dirname(fileURLToPath(import.meta.url)), 'session.mjs');
const udid = '527F5230-BC4A-4C02-B571-1787615BAC1B';
const other = '36AF9C55-8440-4DF3-B738-DD5C072F9568';

function harness(t, devices, { bootDelay = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fitsy-sim-session-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'home'), bin = join(dir, 'bin');
  const state = join(dir, 'devices.json'), calls = join(dir, 'calls.jsonl');
  mkdirSync(join(home, 'fitsy-refactor/loop'), { recursive: true }); mkdirSync(bin);
  writeFileSync(state, JSON.stringify(devices));
  // Mirrors simctl: JSON and text listings, and boot/shutdown refusing the state they would enter.
  writeFileSync(join(bin, 'xcrun'), `#!${process.execPath}
const fs = require('node:fs'), args = process.argv.slice(3), file = ${JSON.stringify(state)};
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ at: Date.now(), args }) + '\\n');
const devices = JSON.parse(fs.readFileSync(file, 'utf8'));
const set = (id, value) => { devices[id].state = value; fs.writeFileSync(file, JSON.stringify(devices)); };
if (args[0] === 'list' && args.includes('--json'))
  console.log(JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-5':
    Object.entries(devices).map(([id, d]) => ({ udid: id, name: d.name, state: d.state, isAvailable: true })) } }));
else if (args[0] === 'list' && args[2] === 'booted') {
  console.log('== Devices ==\\n-- iOS 26.5 --');
  for (const [id, d] of Object.entries(devices)) if (d.state === 'Booted') console.log('    ' + d.name + ' (' + id + ') (Booted) ');
}
else if (args[0] === 'boot') {
  if (devices[args[1]].state === 'Booted') { console.error('Unable to boot device in current state: Booted'); process.exit(149); }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${bootDelay});
  set(args[1], 'Booted');
}
else if (args[0] === 'shutdown') {
  if (devices[args[1]].state === 'Shutdown') { console.error('Unable to shutdown device in current state: Shutdown'); process.exit(149); }
  set(args[1], 'Shutdown');
}
`, { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home };
  const lock = join(home, 'fitsy-refactor/loop/sim.lock'), marker = join(home, 'fitsy-refactor/loop/sim-session.json');
  const start = (args, options = {}) => {
    const child = spawn(process.execPath, [sessionPath, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.done = new Promise(resolveExit => child.on('exit', (code, signal) => resolveExit({ code, signal, stderr })));
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
    return child;
  };
  // A real `lockf` holder, as another task's per-command wrapper holds the lock.
  const holdLock = async ms => {
    const held = join(dir, `held-${Date.now()}`), released = `${held}.released`;
    const holder = spawn('lockf', ['-t', '10', lock, process.execPath, '-e',
      `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(held)},'');setTimeout(()=>fs.writeFileSync(${JSON.stringify(released)},String(Date.now())),${ms})`],
    { stdio: 'ignore' });
    t.after(() => holder.kill('SIGKILL'));
    await until(() => existsSync(held));
    return { done: new Promise(resolveExit => holder.on('exit', resolveExit)), releasedAt: () => Number(readFileSync(released, 'utf8')) };
  };
  return {
    env, lock, marker, start, holdLock,
    state: id => JSON.parse(readFileSync(state, 'utf8'))[id].state,
    calls: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    lockFree: () => spawnSync('lockf', ['-t', '0', lock, 'true']).status === 0,
    held: () => spawnSync(process.execPath, [sessionPath, '--held'], { env, encoding: 'utf8' }),
    record: join(dir, 'command.json'),
  };
}
async function until(check, ms = 15_000) {
  for (const deadline = Date.now() + ms; !check();) {
    if (Date.now() > deadline) throw new Error('condition not reached');
    await delay(20);
  }
}
const at = (calls, verb, id = udid) => calls.filter(call => call.args[0] === verb && call.args[1] === id).map(call => call.at);
// The session's command records what it observed while running.
const observe = (h, exit = 0) => ['--', process.execPath, '-e', `
const { spawnSync } = require('node:child_process'), fs = require('node:fs');
const held = spawnSync(process.execPath, [${JSON.stringify(sessionPath)}, '--held'], { encoding: 'utf8' }).stdout.trim();
const busy = spawnSync('lockf', ['-t', '0', ${JSON.stringify(h.lock)}, 'true']).status;
fs.writeFileSync(${JSON.stringify(h.record)}, JSON.stringify({ at: Date.now(), held, busy }));
process.exit(${exit});`];

test('a session boots only once it holds the simulator lock and shuts the simulator down before releasing it', async t => {
  const h = harness(t, { [udid]: { name: 'fit14-pf', state: 'Shutdown' } });
  const holder = await h.holdLock(1500);
  const session = h.start([udid, ...observe(h)]);
  const result = await session.done;
  await holder.done;
  assert.equal(result.code, 0, result.stderr);
  const calls = h.calls(), seen = JSON.parse(readFileSync(h.record, 'utf8'));
  assert.equal(at(calls, 'boot').length, 1);
  assert.ok(at(calls, 'boot')[0] >= holder.releasedAt(), 'the boot waited for the other holder to release the lock');
  assert.equal(seen.held, udid, 'the command ran inside the session that holds this simulator');
  assert.equal(seen.busy, 75, 'the simulator lock stayed held while the command ran');
  assert.ok(at(calls, 'shutdown')[0] > seen.at, 'the shutdown came after the command');
  assert.equal(h.state(udid), 'Shutdown');
  assert.equal(existsSync(h.marker), false);
  assert.equal(h.lockFree(), true, 'the lock is free once the simulator is shut down');
});

test('a session shuts down its own simulator booted outside the lock before waiting for the lock', async t => {
  const h = harness(t, { [udid]: { name: 'fitsy-fit45-measure', state: 'Booted' } });
  const holder = await h.holdLock(1500);
  const result = await h.start([udid, ...observe(h)]).done;
  await holder.done;
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /booted outside the simulator lock, before waiting/);
  const shutdowns = at(h.calls(), 'shutdown');
  assert.equal(shutdowns.length, 2);
  assert.ok(shutdowns[0] < holder.releasedAt(), 'no idle booted simulator waits in the queue');
  assert.ok(at(h.calls(), 'boot')[0] >= holder.releasedAt());
  assert.equal(h.state(udid), 'Shutdown');
});

test('a failing command still ends with its simulator shut down and the lock free', async t => {
  const h = harness(t, { [udid]: { name: 'fit14-pf', state: 'Shutdown' } });
  const result = await h.start([udid, ...observe(h, 7)]).done;
  assert.equal(result.code, 7, 'the command status is the session status');
  assert.equal(h.state(udid), 'Shutdown');
  assert.equal(existsSync(h.marker), false);
  assert.equal(h.lockFree(), true);
});

test('--stop ends a held session: the command stops, the simulator shuts down and the lock is freed', async t => {
  const h = harness(t, { [udid]: { name: 'fit14-pf', state: 'Shutdown' } });
  const session = h.start([udid, '--', 'sleep', '60']);
  await until(() => h.held().stdout.trim() === udid && h.state(udid) === 'Booted');
  const started = Date.now();
  const stop = spawnSync(process.execPath, [sessionPath, '--stop', udid], { env: h.env, encoding: 'utf8', timeout: 30_000 });
  assert.equal(stop.status, 0, stop.stderr);
  const result = await session.done;
  assert.ok(Date.now() - started < 20_000);
  assert.equal(result.code, 143, 'a stopped session reports the signal that ended its command');
  assert.equal(h.state(udid), 'Shutdown');
  assert.equal(existsSync(h.marker), false);
  assert.equal(h.lockFree(), true);
});

test('--wait returns only once a background session has booted its simulator, and fails when no session runs for it', async t => {
  // A slow boot, as a real one is, separates the lock being taken from the simulator being ready.
  const h = harness(t, { [udid]: { name: 'fit14-pf', state: 'Shutdown' }, [other]: { name: 'fitsy-fit45-measure', state: 'Shutdown' } },
    { bootDelay: 2000 });
  const holder = await h.holdLock(1500);
  const session = h.start([udid, '--', 'sleep', '60']);
  const wait = h.start(['--wait', udid]);
  const waited = await wait.done;
  const returnedAt = Date.now();
  assert.equal(waited.code, 0, waited.stderr);
  assert.ok(returnedAt >= holder.releasedAt(), 'the wait outlasted the other holder of the lock');
  assert.equal(h.state(udid), 'Booted', 'commands after the wait find the simulator booted');
  assert.equal(h.held().stdout.trim(), udid);
  const started = Date.now();
  const none = await h.start(['--wait', other]).done;
  assert.equal(none.code, 1);
  assert.match(none.stderr, /No simulator session for 36AF9C55-8440-4DF3-B738-DD5C072F9568 is running/);
  assert.ok(Date.now() - started < 15_000, 'a wait with no session behind it gives up instead of waiting an hour');
  session.kill('SIGTERM');
  assert.equal((await session.done).code, 143);
});

test('a session will not boot a second simulator while another is booted', async t => {
  const h = harness(t, { [udid]: { name: 'fitsy-fit45-measure', state: 'Shutdown' }, [other]: { name: 'fit14-pf', state: 'Booted' } });
  const result = await h.start([udid, ...observe(h)]).done;
  assert.equal(result.code, 1);
  assert.match(result.stderr, new RegExp(`Not booting ${udid}: fit14-pf \\(${other}\\) is already booted`));
  assert.deepEqual(at(h.calls(), 'boot'), []);
  assert.equal(existsSync(h.record), false, 'the command never ran');
  assert.equal(h.state(other), 'Booted', 'another task\'s simulator is left alone');
  assert.equal(h.lockFree(), true);
});

test('a second session for a held simulator fails at once instead of waiting on its own lock', async t => {
  const h = harness(t, { [udid]: { name: 'fit14-pf', state: 'Shutdown' } });
  const first = h.start([udid, '--', 'sleep', '60']);
  await until(() => h.held().stdout.trim() === udid && h.state(udid) === 'Booted');
  const started = Date.now();
  const second = await h.start([udid, '--', 'true']).done;
  assert.equal(second.code, 1);
  assert.match(second.stderr, /already holds/);
  assert.ok(Date.now() - started < 10_000);
  assert.equal(h.state(udid), 'Booted', 'the first session keeps its simulator');
  first.kill('SIGTERM');
  assert.equal((await first.done).code, 143);
  assert.equal(h.state(udid), 'Shutdown');
});

test('a killed session grants nothing, even once its process number is reused, and the next session shuts the leftover down first', async t => {
  const h = harness(t, { [udid]: { name: 'fit14-pf', state: 'Shutdown' } });
  const killed = h.start([udid, '--', 'sleep', '60'], { detached: true });
  await until(() => h.held().stdout.trim() === udid && h.state(udid) === 'Booted');
  process.kill(-killed.pid, 'SIGKILL');
  await killed.done;
  assert.equal(existsSync(h.marker), true, 'a killed session cannot remove its marker');
  assert.equal(h.state(udid), 'Booted');
  assert.equal(h.held().status, 1, 'a marker naming a dead session holds nothing');
  // The system can hand the dead session's process number to an unrelated program.
  const unrelated = spawn('sleep', ['60'], { stdio: 'ignore' });
  t.after(() => unrelated.kill('SIGKILL'));
  writeFileSync(h.marker, JSON.stringify({ ...JSON.parse(readFileSync(h.marker, 'utf8')), pid: unrelated.pid }));
  assert.equal(h.held().status, 1, 'a marker whose process is no longer a session holds nothing');
  const guard = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { requireHeldSimulator } from ${JSON.stringify(sessionPath)}; requireHeldSimulator(${JSON.stringify(udid)});`],
  { env: h.env, encoding: 'utf8' });
  assert.equal(guard.status, 1);
  assert.match(guard.stderr, /outside a simulator session/);
  const result = await h.start([udid, ...observe(h)]).done;
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /booted outside the simulator lock/);
  assert.equal(JSON.parse(readFileSync(h.record, 'utf8')).held, udid);
  assert.equal(h.state(udid), 'Shutdown');
});
