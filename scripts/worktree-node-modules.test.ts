// Intent: SCR-248 part shared-node-modules - a new worktree gets cloned node_modules from a
// per-lockfile cache under the git common dir, and falls back to `npm ci` when it cannot.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(__dirname, 'worktree-node-modules.sh');
let dir: string;
let repo: string;
let wt: string;
let stubBin: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'fitsy-wtnm-')));
  repo = join(dir, 'repo');
  wt = join(dir, 'wt');
  stubBin = join(dir, 'bin');
  mkdirSync(repo);
  mkdirSync(stubBin);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(repo, 'package-lock.json'), '{"lockfileVersion":3}');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  git('worktree', 'add', '-q', '--detach', wt);
  // The stub records each call and installs a package, so the test never touches the network.
  writeFileSync(join(stubBin, 'npm'), '#!/bin/sh\necho called >> "$NPM_LOG"\nmkdir -p node_modules/pkg\necho installed > node_modules/pkg/index.js\n');
  execFileSync('chmod', ['+x', join(stubBin, 'npm')]);
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const run = (cwd: string, extraEnv: Record<string, string> = {}) => spawnSync('bash', [script], {
  cwd,
  encoding: 'utf8',
  env: { ...process.env, PATH: `${stubBin}:${process.env['PATH']}`, NPM_LOG: join(dir, 'npm.log'), ...extraEnv },
});
const npmCalls = () => (existsSync(join(dir, 'npm.log')) ? readFileSync(join(dir, 'npm.log'), 'utf8').trim().split('\n').length : 0);

// Cloning needs APFS, so the cache path is only exercised on macOS; CI runs on Linux.
const onMac = process.platform === 'darwin' ? test : test.skip;

onMac('with no cache entry it runs npm ci once and seeds the cache; the next worktree clones without npm', () => {
  const first = run(wt);
  expect(first.status).toBe(0);
  expect(npmCalls()).toBe(1);
  expect(readFileSync(join(wt, 'node_modules/pkg/index.js'), 'utf8')).toBe('installed\n');

  const second = join(dir, 'wt2');
  execFileSync('git', ['worktree', 'add', '-q', '--detach', second], { cwd: repo });
  const result = run(second);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('cloned 1 node_modules tree(s) from cache');
  expect(npmCalls()).toBe(1);
  expect(readFileSync(join(second, 'node_modules/pkg/index.js'), 'utf8')).toBe('installed\n');
});

onMac('a changed package-lock.json hash does not reuse the old copy', () => {
  run(wt);
  const other = join(dir, 'wt3');
  execFileSync('git', ['worktree', 'add', '-q', '--detach', other], { cwd: repo });
  writeFileSync(join(other, 'package-lock.json'), '{"lockfileVersion":3,"changed":true}');
  const result = run(other);
  expect(result.status).toBe(0);
  expect(npmCalls()).toBe(2);
});

test('an existing real node_modules is left alone', () => {
  mkdirSync(join(wt, 'node_modules'));
  const result = run(wt);
  expect(result.stdout).toContain('nothing to do');
  expect(npmCalls()).toBe(0);
});

test('where cloning is unavailable it runs npm ci for every worktree and exits 0', () => {
  const noClone = { FITSY_NODE_MODULES_NO_CLONE: '1' };
  expect(run(wt, noClone).status).toBe(0);
  const second = join(dir, 'wt2');
  execFileSync('git', ['worktree', 'add', '-q', '--detach', second], { cwd: repo });
  expect(run(second, noClone).status).toBe(0);
  expect(npmCalls()).toBe(2);
  expect(readFileSync(join(second, 'node_modules/pkg/index.js'), 'utf8')).toBe('installed\n');
});
