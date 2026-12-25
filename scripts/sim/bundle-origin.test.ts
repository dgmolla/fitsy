// Intent (apps/mobile/e2e/README.md): product-flow.mjs run and the publisher refuse a run whose shell
// EXPO_PUBLIC_API_URL differs from the apps/mobile env file the Debug bundle reads,
// so evidence never names a preview backend the app did not call.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const runner = resolve(__dirname, 'product-flow.mjs');
const publisher = resolve(__dirname, 'publish-product-flow.mjs');
const stableDev = 'https://dev.fitsy.org';
// The pull request preview whose app screenshot showed the unfixed dish name.
const preview = 'https://fitsy-8y323l70q-dawits-projects-74b6e00f.vercel.app';
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(GIT_|GITHUB_|FITSY_|EXPO_)/.test(key))) as Record<string, string>;

let root: string, bin: string, trace: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'fitsy-bundle-origin-'));
  bin = join(root, 'bin');
  trace = join(root, 'calls.jsonl');
  mkdirSync(join(root, 'scripts/dev'), { recursive: true });
  mkdirSync(join(root, 'apps/mobile'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(root, 'apps/mobile/package.json'), '{}');
  writeFileSync(join(root, '.gitignore'), '.env*.local\n');
  execFileSync('git', ['init', '-q'], { cwd: root, env: cleanEnv });
  // Stand-ins for the remote tools record every call, so a refusal can prove none happened.
  for (const tool of ['vercel', 'gh']) writeFileSync(join(bin, tool), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(trace)}, JSON.stringify([${JSON.stringify(tool)}, ...process.argv.slice(2)]) + '\\n');
process.exit(1);
`, { mode: 0o755 });
  // The env file exactly as the dev env writer produces it, naming stable dev.
  const writer = join(root, 'scripts/dev/write-mobile-dev-env.sh');
  copyFileSync(resolve(__dirname, '../dev/write-mobile-dev-env.sh'), writer);
  execFileSync('bash', [writer], { cwd: root, env: { ...cleanEnv,
    EXPO_PUBLIC_SUPABASE_URL: 'https://kegycybiruksmrzvniha.supabase.co', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-fixture' } });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const envFile = () => join(root, 'apps/mobile/.env.development.local');
const calls = () => existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
// Launched the way the runner is documented to start: the shell beats the file in this process.
function runnerOrigin(entry: 'environment' | 'backend', shell: string | undefined) {
  const env = { ...cleanEnv, PATH: `${bin}:${cleanEnv.PATH}`, FITSY_PRODUCT_ROOT: root,
    ...(shell === undefined ? {} : { EXPO_PUBLIC_API_URL: shell }) };
  return spawnSync(process.execPath, [`--env-file=${envFile()}`, '--input-type=module', '-e',
    `import { ${entry} } from ${JSON.stringify(runner)}; process.stdout.write(JSON.stringify(${entry}()));`],
  { cwd: root, encoding: 'utf8', env });
}

test.each(['environment', 'backend'] as const)('the runner refuses a shell preview the Debug bundle does not call (%s)', entry => {
  const result = runnerOrigin(entry, preview);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(`The Debug app bundle calls ${stableDev} from apps/mobile/.env.development.local, ` +
    `which overrides EXPO_PUBLIC_API_URL=${preview} in the shell`);
  expect(calls()).toEqual([]);
});

test('the runner records the preview once the env file the bundle reads names it too', () => {
  writeFileSync(envFile(), readFileSync(envFile(), 'utf8').replace(/^EXPO_PUBLIC_API_URL=.*$/m, `EXPO_PUBLIC_API_URL=${preview}`));
  // .env.local is merged before .env.development.local, so its production origin must not decide.
  writeFileSync(join(root, 'apps/mobile/.env.local'), 'EXPO_PUBLIC_API_URL=https://api.fitsy.org\n');
  for (const shell of [preview, undefined]) {
    const result = runnerOrigin('environment', shell);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout).backend).toBe(preview);
  }
});

test.each([[['1191', '--preflight']], [['1191']]])('the publisher refuses before any command or status write: %j', args => {
  const result = spawnSync(process.execPath, [`--env-file=${envFile()}`, publisher, ...args], { cwd: root, encoding: 'utf8',
    env: { ...cleanEnv, PATH: `${bin}:${cleanEnv.PATH}`, FITSY_PRODUCT_ROOT: root, EXPO_PUBLIC_API_URL: preview } });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`The Debug app bundle calls ${stableDev} from apps/mobile/.env.development.local`);
  expect(calls()).toEqual([]);
});
