import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// The wrapper's allowlist decides which PostHog script the kept personal key can reach.
const repoRoot = resolve(__dirname, '../..');
const wrapper = resolve(__dirname, 'posthog.sh');
const KEY = 'phx-fixture-personal-key';

function run(args: string[], env: Record<string, string | undefined> = { POSTHOG_PERSONAL_API_KEY: KEY }) {
  const merged = { ...process.env, ...env };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return spawnSync('bash', [wrapper, ...args], { cwd: repoRoot, encoding: 'utf8', env: merged });
}

describe('posthog secrets wrapper', () => {
  test('refuses a script outside the allowlist and never prints the key', () => {
    const result = run(['some-other-script', 'inspect']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("unknown script 'some-other-script'");
    expect(result.stdout + result.stderr).not.toContain(KEY);
  });

  test('refuses to run an allowed script when the key was not injected', () => {
    const result = run(['clear-stale-test-flag', 'inspect'], { POSTHOG_PERSONAL_API_KEY: undefined });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('PostHog personal key must be injected');
  });
});
