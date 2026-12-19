import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(__dirname, 'write-mobile-dev-env.sh');
const DEV_URL = 'https://kegycybiruksmrzvniha.supabase.co';
const PROD_URL = 'https://zaxkmjqozvmbifiwbxps.supabase.co';

function run(env: Record<string, string | undefined>, gitignore = '.env.development.local\n') {
  const dir = mkdtempSync(join(tmpdir(), 'write-mobile-dev-env-'));
  try {
    mkdirSync(join(dir, 'scripts/dev'), { recursive: true });
    mkdirSync(join(dir, 'apps/mobile'), { recursive: true });
    copyFileSync(script, join(dir, 'scripts/dev/write-mobile-dev-env.sh'));
    writeFileSync(join(dir, 'apps/mobile/package.json'), '{}');
    writeFileSync(join(dir, '.gitignore'), gitignore);
    spawnSync('git', ['init', '-q'], { cwd: dir });
    const merged = { ...process.env, ...env };
    for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
    const result = spawnSync('bash', [join(dir, 'scripts/dev/write-mobile-dev-env.sh')], { cwd: dir, encoding: 'utf8', env: merged });
    const target = join(dir, 'apps/mobile/.env.development.local');
    return { result, written: existsSync(target) ? readFileSync(target, 'utf8') : undefined };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('write-mobile-dev-env', () => {
  test('writes the dev env from injected values without printing them', () => {
    const { result, written } = run({ EXPO_PUBLIC_SUPABASE_URL: DEV_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-fixture', EXPO_PUBLIC_REVENUECAT_TEST_KEY: 'rc-fixture' });
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).not.toContain('anon-fixture');
    expect(written).toContain(`EXPO_PUBLIC_SUPABASE_URL=${DEV_URL}`);
    expect(written).toContain('EXPO_PUBLIC_API_URL=https://dev.fitsy.org');
    expect(written).toContain('EXPO_PUBLIC_REVENUECAT_TEST_KEY=rc-fixture');
  });

  test('refuses the production Supabase URL and writes nothing', () => {
    const { result, written } = run({ EXPO_PUBLIC_SUPABASE_URL: PROD_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-fixture' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('refusing the production Supabase URL');
    expect(written).toBeUndefined();
  });

  test('refuses to write when the target is not git-ignored', () => {
    const { result, written } = run({ EXPO_PUBLIC_SUPABASE_URL: DEV_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-fixture' }, '');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not git-ignored');
    expect(written).toBeUndefined();
  });

  test('refuses when the dev Supabase URL is not injected', () => {
    const { result, written } = run({ EXPO_PUBLIC_SUPABASE_URL: undefined, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-fixture' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('dev Supabase URL must be injected');
    expect(written).toBeUndefined();
  });
});
