// Intent: a standing publish runs `finish` after the simulator session that ran
// the flows has stopped its owned Metro (the session always does before it
// releases the simulator lock). `finish` then failed on `ps` for the stopped
// server instead of using the bundle check the run recorded, so a passing run
// could never be published.
// The real product-flow.mjs CLI, Git, source and configuration hashes run here;
// only xcrun, xcodebuild, xcode-select, pod, ps, vercel and Expo's CLI are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appTreeHash } from './shared-native-cache.mjs';
import { nativeIdentity, profileIdentity, sealReceipt } from './native-identity.mjs';
import { buildProfile, metroRoute } from './build-profile.mjs';
import { finishedBundleReceipt, recipeIdentity } from './product-flow.mjs';
import { digest, inputHash, publicConfigIdentity } from '../verify/product-flow.mjs';

const cli = fileURLToPath(new URL('./product-flow.mjs', import.meta.url));
const udid = 'B7C51E0A-4F2D-4C1B-9E3A-6D8F0A2B4C61';
const os = 'com.apple.CoreSimulator.SimRuntime.iOS-17-5';
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|GITHUB_|FITSY_|EXPO_|NODE_ENV$|CI$)/.test(key)));
const publicEnv = { EXPO_PUBLIC_API_URL: 'https://dev.fitsy.org', EXPO_PUBLIC_SUPABASE_URL: 'https://fixture.supabase.co',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'fixture-public', EXPO_PUBLIC_REVENUECAT_TEST_KEY: 'test_fixture',
  EXPO_PUBLIC_DEV_LOGIN_EMAIL: 'finish-fixture@example.test' };
function write(file, content, mode) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, mode ? { mode } : undefined);
}

// A checkout whose run reached `awaiting-walkthrough` on the Test Store build,
// with the report the run writes, and whose owned Metro has since stopped.
async function stoppedMetroRun(t) {
  const temp = mkdtempSync(join(tmpdir(), 'fitsy-finish-stopped-metro-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, 'checkout'), bin = join(temp, 'bin');
  const git = (...args) => execFileSync('git', ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args],
    { cwd: root, env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  write(join(root, '.gitignore'), 'node_modules/\n.evidence/\napps/mobile/ios/\n');
  write(join(root, 'apps/mobile/app/screen.js'), 'tested source');
  write(join(root, 'apps/mobile/native-config.json'), JSON.stringify({ name: 'Fitsy', slug: 'fitsy', ios: { bundleIdentifier: 'com.fitsy.mobile' } }));
  write(join(root, 'apps/mobile/package.json'), JSON.stringify({ name: 'fitsy-mobile', scripts: { start: 'expo start' } }));
  write(join(root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/expo': { version: '54.0.0', integrity: 'sha512-expo' },
    'node_modules/react-native': { version: '0.81.5' } } }));
  git('init', '-q'); git('config', 'user.name', 'Finish fixture'); git('config', 'user.email', 'fixture@example.test');
  git('config', 'core.hooksPath', '/dev/null'); git('add', '.'); git('commit', '-qm', 'fixture');
  const head = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', head);
  const executable = (name, source) => write(join(bin, name), `#!${process.execPath}\n${source}\n`, 0o700);
  executable('xcrun', `if(process.argv.includes('--sdk')) console.log('17.5');
    else console.log(JSON.stringify({devices:{${JSON.stringify(os)}:[{udid:${JSON.stringify(udid)},state:'Shutdown'}]}}));`);
  executable('xcodebuild', "console.log('Xcode fixture 15.4');");
  executable('xcode-select', "console.log('/Applications/Xcode-fixture.app/Contents/Developer');");
  executable('pod', "console.log('1.16.2');");
  // Like ps, it prints a start time and command for a live process and fails for a stopped one.
  executable('ps', `const pid=Number(process.argv[process.argv.indexOf('-p')+1]);
    try { process.kill(pid,0); console.log('fixture-process-'+pid); } catch { process.exit(1); }`);
  // The dev deployment serves this checkout's backend.
  executable('vercel', `console.log(JSON.stringify({id:'dpl_finish_fixture',name:'fitsy-api',readyState:'READY',target:null,
    gitSource:{sha:${JSON.stringify(head)}}}));`);
  write(join(root, 'node_modules/expo/bin/cli'), `const fs=require('fs');
    console.log(JSON.stringify(JSON.parse(fs.readFileSync('native-config.json','utf8'))));`);
  write(join(root, 'node_modules/expo-modules-autolinking/bin/expo-modules-autolinking'),
    "console.log(JSON.stringify(process.argv.includes('resolve')?{modules:[]}:{dependencies:{}}));");
  write(join(root, 'apps/mobile/ios/Fitsy.xcodeproj/project.pbxproj'), `checkout ${join(root, 'apps/mobile')}`);
  const env = { ...cleanEnv, ...publicEnv, PATH: `${bin}:${process.env.PATH}`, NODE_ENV: 'development' };
  const execute = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, env, encoding: 'utf8' }).trim();

  const buildDir = join(root, '.evidence/product-build');
  const app = join(buildDir, 'Build/Products/Debug-iphonesimulator/Fitsy.app');
  write(join(app, 'main.jsbundle'), 'embedded bundle');
  write(join(app, 'Fitsy'), 'native executable', 0o700);
  const recipe = recipeIdentity();
  const built = sealReceipt({ backend: publicEnv.EXPO_PUBLIC_API_URL, configHash: publicConfigIdentity(root, env).configHash,
    nativeIdentity: nativeIdentity(root, env, execute), profileIdentity: profileIdentity(buildProfile(true, env), { os }, env, execute),
    recipeIdentity: recipe, buildRecipeHash: recipe.hash, ...buildProfile(true, env), app, appHash: appTreeHash(app),
    bundleHash: digest(readFileSync(join(app, 'main.jsbundle'))), jsHash: inputHash(root, 'js'), simulator: udid, os, metroRoute,
    simulatorApplicationIdentifier: 'fixture.com.fitsy.mobile', builtAt: '2026-12-20T00:00:00.000Z' });
  write(join(buildDir, 'receipt.json'), JSON.stringify(built, null, 2) + '\n');

  // The owned Metro served the tested bundle, then the session stopped it.
  const metroProcess = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const processIdentity = execute(join(bin, 'ps'), ['-p', String(metroProcess.pid), '-o', 'lstart=,command=']);
  await new Promise(done => { metroProcess.once('exit', done); metroProcess.kill('SIGTERM'); });
  const jsHash = inputHash(root, 'js'), configHash = publicConfigIdentity(root, env).configHash, bundleHash = digest('tested source');
  const report = { version: 1, result: 'awaiting-walkthrough', evidenceMode: 'final-candidate', walkthroughProtocol: 2,
    simulator: udid, os, buildMode: 'owned-metro-test-store', storeMode: 'test-store', publicConfigAcceptance: { keys: [] },
    inputHash: inputHash(root), jsHash, configHash, appHash: built.appHash, nativeIdentity: built.nativeIdentity,
    backendRevision: head, backendDeployment: 'dpl_finish_fixture', startedAt: '2026-12-20T01:00:00.000Z',
    maestroFinishedAt: '2026-12-20T02:00:00.000Z', flows: [], walkthroughSessions: [],
    metro: { pid: metroProcess.pid, root, maxWorkers: null, port: built.metroPort, route: metroRoute, processIdentity, jsHash, configHash, bundleHash },
    bundleHash };
  // The run's last live bundle check, recorded as the run records it.
  report.finishedBundleCheck = finishedBundleReceipt(report, jsHash, configHash);
  write(join(root, '.evidence/product-flow/report.json'), JSON.stringify(report, null, 2) + '\n');
  const finish = (extra = {}) => spawnSync(process.execPath, [cli, 'finish'],
    { cwd: root, encoding: 'utf8', timeout: 30_000, env: { ...env, FITSY_PRODUCT_ROOT: root, ...extra } });
  return { finish };
}
const summary = result => {
  const line = result.stderr.trim().split('\n').at(-1) || '';
  try { return JSON.parse(line).summary; } catch { return line; }
};

test('finish relies on the run\'s recorded bundle check once the session has stopped owned Metro, for unchanged JavaScript and configuration', async t => {
  const { finish } = await stoppedMetroRun(t);
  const result = finish();
  assert.match(result.stdout, /Owned Metro is stopped; relying on the bundle check recorded/, `${result.stdout}\n${result.stderr}`);
  // The fixture's report leaves out its fixture name, so acceptance validation, which runs only after the bundle check, refuses it;
  // that refusal proves finish got past the stopped Metro. This test owns only the bundle check.
  assert.equal(result.status, 1);
  assert.equal(summary(result), 'missing fixture');
});

test('finish refuses a stopped owned Metro once the public configuration changed after the run', async t => {
  const { finish } = await stoppedMetroRun(t);
  const result = finish({ EXPO_PUBLIC_DEV_LOGIN_EMAIL: 'another-fixture@example.test' });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /relying on the bundle check/);
  assert.match(summary(result), /Owned Metro has stopped and no recorded bundle check matches the current JavaScript and configuration/);
});
