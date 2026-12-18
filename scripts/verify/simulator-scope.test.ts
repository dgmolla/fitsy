import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const modulePath = join(root, 'scripts/verify/impact-plan.mjs');
const allFlows = readdirSync(join(root, 'apps/mobile/e2e/flows')).filter(name => name.endsWith('.yaml'))
  .map(name => name.replace(/\.yaml$/, '')).sort();
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(GIT_|GITHUB_|FITSY_|EXPO_PUBLIC_|CI$)/.test(key)));
function select(files: string[] | null, options: object = {}) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {simulatorSelection} from ${JSON.stringify(modulePath)};
     process.stdout.write(JSON.stringify(simulatorSelection(${JSON.stringify(files)}, ${JSON.stringify(options)})));`],
  { encoding: 'utf8', env });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

// #873: a map-only change (the #834 shape) selects only the map-search flows, not the full suite.
test('a DiscoveryMap-only change selects only the map flows', () => {
  const result = select(['apps/mobile/components/DiscoveryMap.tsx']);
  expect(result.scope).toBe('flow');
  expect(result.flows).toEqual(['map-search', 'map-search-location-denied']);
});

test('health-only API changes (deep health and its dependency probe) need no simulator', () => {
  expect(select(['apps/api/lib/dependencyHealth.ts', 'apps/api/app/api/health/deep.test.ts']).scope).toBe('none');
  // #1009: outbound email transport only talks to Resend; the app consumes no response from it.
  expect(select(['apps/api/services/emailService.ts', 'apps/api/services/emailService.test.ts']).scope).toBe('none');
  expect(select(['apps/api/lib/rateLimit.ts']).scope).toBe('full');
});

test('other shared UI still requires the full suite', () => {
  expect(select(['apps/mobile/components/PaywallView.tsx']).scope).toBe('full');
});

test.each([
  ['docs/guide.md'], ['AGENTS.md'], ['apps/mobile/README.md'],
  ['scripts/verify/run.mjs'],
  ['apps/api/jest.config.js'],
  ['apps/api/app/api/health/route.ts'], ['apps/mobile/lib/menuFilters.test.ts'],
  ['apps/api/app/api/internal/waitlist/notify/route.ts'], ['apps/api/app/api/internal/sentry-test/route.ts'],
  ['.github/workflows/verify.yml'],
  ['apps/web/lib/cache.ts'], ['apps/web/app/api/health/route.ts'],
  ['apps/mobile/components/test-fixtures/accountProfile.ts'],
])('low simulator risk for %s retains no native work', path => {
  expect(select([path])).toMatchObject({ risk: 'low', scope: 'none', required: false, flows: [] });
});

test.each([
  ['apps/mobile/app/restaurant/[id].tsx', ['chain-menu-serving', 'log-meal', 'map-search', 'menu-load-recovery', 'menu-macro-serving', 'shuffle']],
  ['apps/mobile/app/widget.tsx', ['widget-setup']],
  ['apps/mobile/lib/menuFilters.ts', ['chain-menu-serving', 'log-meal', 'map-search', 'menu-load-recovery', 'menu-macro-serving', 'shuffle']],
  ['apps/api/lib/shuffleSearch.ts', ['map-search', 'shuffle']],
  ['apps/mobile/lib/useShuffleFlag.ts', ['map-search', 'shuffle']],
  ['apps/mobile/e2e/flows/shuffle.yaml', ['shuffle']],
  ['apps/mobile/e2e/helpers/shuffle-subscriber.mjs', ['map-search', 'shuffle']],
  ['apps/mobile/lib/useMapSearchFlag.ts', ['map-search', 'map-search-location-denied']],
  ['apps/mobile/lib/discoveryMap.ts', ['map-search', 'map-search-location-denied']],
  ['apps/mobile/e2e/helpers/map-search-setup.yaml', ['map-search', 'map-search-location-denied']],
  ['apps/mobile/e2e/helpers/map-first-spot.yaml', ['map-search', 'map-search-location-denied']],
  ['apps/mobile/e2e/flows/map-search.yaml', ['map-search']],
  ['apps/mobile/e2e/flows/map-search-location-denied.yaml', ['map-search-location-denied']],
  ['apps/mobile/lib/notificationSchedule.ts', ['onboarding-guided-preview']],
  ['apps/mobile/app/macro-setup.tsx', ['onboarding-assisted-targets']],
  ['apps/mobile/lib/macroCalculator.ts', ['meal-target-energy-sync', 'onboarding-assisted-targets', 'onboarding-target-ranked-search']],
  ['apps/mobile/app/(tabs)/saved.tsx', ['log-meal']],
  ['apps/mobile/lib/menuBookmarks.ts', ['log-meal']],
  ['apps/mobile/e2e/flows/menu-load-recovery.yaml', ['menu-load-recovery']],
  ['apps/mobile/e2e/flows/signin-options.yaml', ['signin-options']],
  ['apps/api/app/api/search/route.ts', ['meal-target-energy-sync', 'menu-load-recovery', 'onboarding-assisted-targets', 'onboarding-guided-preview', 'onboarding-out-of-area', 'onboarding-search-highlight', 'onboarding-target-ranked-search']],
] as [string, string[]][])('medium change %s selects only mapped flows', (path, flows) => {
  expect(select([path])).toMatchObject({ risk: 'medium', scope: 'flow', required: true, flows });
});

// #821: PR #820's auth/onboarding files (minus apps/api/lib/auth.ts and
// services/authService.ts, which independently carry a high review tier via
// risk-tiers.yml and so still correctly force full coverage regardless of
// this narrowing) used to send the whole change to scope:full through the
// old combined auth/signin/session keyword bucket. They now resolve to the
// same narrow sign-in/onboarding/paywall-access set Dawit named in the issue.
test('PR #820\'s non-review-gated auth/onboarding files select the narrow flow set, not the full 28', () => {
  const result = select([
    'apps/mobile/app/welcome/signin.tsx',
    'apps/mobile/lib/authClient.ts',
    'apps/mobile/lib/guidedPreview.ts',
  ]);
  expect(result.scope).toBe('flow');
  expect(result.flows).toEqual(['cold-start-welcome', 'meal-target-energy-sync', 'onboarding-assisted-targets',
    'onboarding-guided-preview', 'onboarding-out-of-area', 'onboarding-returning-account', 'onboarding-returning-preview',
    'onboarding-search-highlight', 'onboarding-target-ranked-search', 'paywall-access', 'signin-options']);
  expect(result.reason).toContain('apps/mobile/app/welcome/signin.tsx');
  expect(result.reason).not.toContain('Navigation, auth, billing, native configuration or release path');
});

test.each([
  'apps/mobile/app/_layout.tsx', 'apps/mobile/app/(tabs)/_layout.tsx',
  'apps/mobile/app/welcome/payment.tsx', 'apps/mobile/components/PaywallView.tsx',
  'apps/mobile/lib/useEntitlementVerdict.ts', 'apps/mobile/lib/useOwnedHardwareBack.ts',
  'apps/mobile/lib/nativeIntent.ts', 'apps/mobile/lib/supabase.ts',
  'apps/mobile/lib/onboardingEntry.ts', 'apps/mobile/lib/onboardingResume.ts',
  'apps/mobile/lib/onboardingPreviewEntry.ts', 'apps/mobile/lib/pendingMealClaim.ts',
  'apps/mobile/lib/macroStorage.ts',
  'apps/mobile/components/BookmarkButton.tsx', 'apps/mobile/components/OnboardingAccountSummary.tsx',
  'apps/mobile/components/PreviewRestaurantCard.tsx',
  'apps/mobile/components/ShuffleButton.tsx',
  'apps/mobile/app.config.ts', 'apps/mobile/eas.json', 'apps/mobile/package.json',
  'apps/mobile/ios/Fitsy/AppDelegate.swift', 'apps/mobile/android/app/build.gradle',
  'apps/api/lib/auth.ts', 'apps/api/app/api/revenuecat/webhook/route.ts',
  'prisma/schema.prisma', 'package-lock.json',
  '.github/workflows/deploy.yml',
  'apps/mobile/components/NewUnmappedScreen.tsx',
  'apps/mobile/assets/icon.png', 'apps/mobile/lib/colors.ts',
  'apps/web/public/logo.png', 'apps/web/src/components/Logo.styles.ts',
  'apps/web/app/page.mdx', 'apps/web/app/page.jsx',
])('high change %s selects every flow', path => {
  expect(select([path])).toMatchObject({ risk: 'high', scope: 'full', required: true, flows: allFlows });
});

test.each(['scripts/deploy/mobile.sh', 'scripts/deploy/testflight-post-submit'])(
  'release tooling only (%s) needs no simulator run (#906)', path => {
  expect(select([path])).toMatchObject({ scope: 'none', required: false, flows: [] });
});

test('release tooling mixed with any other source keeps the full high-path rule (#906)', () => {
  expect(select(['scripts/deploy/mobile.sh', 'apps/mobile/lib/menuFilters.ts'])).toMatchObject({ risk: 'high', scope: 'full', flows: allFlows });
  expect(select(['scripts/deploy/mobile.sh', 'scripts/sim/product-flow.mjs'])).toMatchObject({ scope: 'full' });
});

test.each(['apps/api/app/privacy/page.tsx', 'apps/api/app/terms/page.tsx', 'apps/api/app/support/page.tsx'])(
  'the static legal page %s needs no simulator run (#953)', path => {
  expect(select([path])).toMatchObject({ scope: 'none', required: false, flows: [] });
});

test('a website page never narrows or widens a mobile selection (#953)', () => {
  expect(select(['apps/api/app/privacy/page.tsx', 'apps/mobile/lib/menuFilters.ts'])).toEqual(select(['apps/mobile/lib/menuFilters.ts']));
});

// Next metadata routes return sitemap, robots or web manifest data and render no screen.
test.each(['apps/api/app/sitemap.ts', 'apps/api/app/robots.ts', 'apps/api/app/manifest.ts'])(
  'the Next metadata route %s needs no simulator run', path => {
  expect(select([path])).toMatchObject({ scope: 'none', required: false, flows: [] });
});

test('a metadata route never changes a mobile selection', () => {
  expect(select(['apps/api/app/sitemap.ts', 'apps/mobile/lib/menuFilters.ts'])).toEqual(select(['apps/mobile/lib/menuFilters.ts']));
});

// The website under apps/api/{app,components,public} is never loaded by the mobile app; apps/api/app/api/ and lib/ still are.
test.each(['apps/api/app/page.tsx', 'apps/api/app/restaurants/[slug]/page.tsx', 'apps/api/app/landing.module.css',
  'apps/api/app/waitlist/confirm/route.ts', 'apps/api/components/Nav.tsx', 'apps/api/components/landing/Hero.tsx',
  'apps/api/public/landing/dish-01.jpg', 'apps/api/public/app-screenshot.png'])(
  'the web-only site path %s needs no simulator run', path => {
  expect(select([path])).toMatchObject({ scope: 'none', required: false, flows: [] });
});

test('API routes and libraries the app calls keep native proof beside web-only edits', () => {
  for (const path of ['apps/api/app/api/restaurants/route.ts', 'apps/api/lib/waitlist.ts'])
    expect(select([path])).not.toMatchObject({ scope: 'none' });
  expect(select(['apps/api/components/Nav.tsx', 'apps/mobile/lib/menuFilters.ts'])).toEqual(select(['apps/mobile/lib/menuFilters.ts']));
});

test('multiple affected areas union and deduplicate flows independently of path order', () => {
  const paths = ['apps/mobile/lib/menuFilters.ts', 'apps/mobile/app/macro-setup.tsx',
    'apps/mobile/app/restaurant/[id].tsx', 'docs/guide.md'];
  const expected = ['chain-menu-serving', 'log-meal', 'map-search', 'menu-load-recovery', 'menu-macro-serving', 'onboarding-assisted-targets', 'shuffle'];
  expect(select(paths).flows).toEqual(expected);
  expect(select(paths.reverse()).flows).toEqual(expected);
});

test('an unmapped backend contract cannot disappear from a mixed mapped selection', () => {
  // /api/feedback loads moderation.ts, and no flow is mapped to it.
  expect(select(['apps/mobile/lib/menuFilters.ts', 'apps/api/lib/moderation.ts'])).toMatchObject({ scope: 'full', flows: allFlows });
});

test('affected selections explain each omitted journey without adding unrelated baselines', () => {
  const result = select(['apps/mobile/app/macro-setup.tsx']);
  expect(result.flows).toEqual(['onboarding-assisted-targets']);
  expect(result.omitted).toEqual(allFlows.filter(name => name !== 'onboarding-assisted-targets').map(flow => ({
    flow, reason: expect.stringMatching(/unaffected/i),
  })));
});

test.each([{ labels: [] }, { labels: ['needs-simulator'] }, { labels: ['Needs-Sim'] }])('only the exact needs-sim label overrides low risk: %j', ({ labels }) => {
  expect(select(['docs/guide.md'], { labels }).scope).toBe('none');
});

test.each([[], ['docs/guide.md'], ['scripts/example.ts'], ['apps/mobile/lib/menuFilters.test.ts']].map(paths => ({ paths })))(
  'needs-sim forces flows for %j', ({ paths }) => {
    const result = select(paths, { labels: ['needs-sim'] });
    expect(result).toMatchObject({ required: true, scope: 'full', flows: allFlows });
    expect(result.reason).toContain('needs-sim');
  });

test('needs-sim preserves an affected selection and cannot reduce a high selection', () => {
  expect(select(['apps/mobile/lib/menuFilters.ts'], { labels: ['needs-sim'] }).scope).toBe('flow');
  expect(select(['apps/mobile/lib/useEntitlementVerdict.ts'], { labels: ['needs-sim'] }).flows).toEqual(allFlows);
});

test.each([null, ['apps/mobile/app/welcome/goal.tsx', '.github/workflows/verify.yml']].map(files => ({ files })))(
  'unknown history or a higher canonical review tier selects all flows: %j', ({ files }) => {
    expect(select(files)).toMatchObject({ risk: 'high', scope: 'full', flows: allFlows });
  });

test('release candidates run the full set even without a mobile diff', () => {
  expect(select(['docs/guide.md'], { release: true })).toMatchObject({ risk: 'high', scope: 'full', flows: allFlows });
  expect(allFlows).toEqual(expect.arrayContaining(['signin-options', 'paywall-access', 'onboarding-guided-preview', 'log-meal']));
});

test('release planning flag and tag events force all flows through the actual CLI', () => {
  const base = fixture(); write('docs/release.md', 'Release notes.\n'); const head = commit();
  for (const options of [{ args: ['--release-candidate'], extra: {} },
    { args: [], extra: { GITHUB_REF_TYPE: 'tag' } }]) {
    const result = spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--simulator', ...options.args], {
      cwd: directory, env: { ...env, CI: 'true', FITSY_DIFF_BASE: base, FITSY_DIFF_HEAD: head, ...options.extra }, encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ risk: 'high', scope: 'full', flows: allFlows });
  }
});

test('every selected flow exists and a mixed mobile diff cannot lose unmapped coverage', () => {
  const result = select(['apps/mobile/lib/menuFilters.ts', 'apps/mobile/components/NewScreen.tsx']);
  expect(result.scope).toBe('full');
  expect(result.flows.every((name: string) => allFlows.includes(name))).toBe(true);
});

let directory: string;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'fitsy-simulator-scope-')); });
afterEach(() => { rmSync(directory, { recursive: true, force: true }); });
const write = (path: string, value: string) => {
  mkdirSync(dirname(join(directory, path)), { recursive: true }); writeFileSync(join(directory, path), value);
};
const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, env, encoding: 'utf8' }).trim();
const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
function fixture() {
  for (const path of ['scripts/verify/impact-plan.mjs', 'scripts/verify/risk-tiers.yml', 'scripts/route-reviewers.sh', 'scripts/sim/ci.mjs', 'scripts/sim/journey-fixtures.mjs', 'scripts/sim/fixture-profile.mjs', 'scripts/sim/slack-video.mjs', 'scripts/sim/backend-identity.mjs',
    'scripts/sim/failure-policy.mjs',
    ...allFlows.map(name => `apps/mobile/e2e/flows/${name}.yaml`)]) {
    mkdirSync(dirname(join(directory, path)), { recursive: true }); copyFileSync(join(root, path), join(directory, path));
  }
  write('.gitignore', '.evidence/\n');
  git('init', '-q'); git('config', 'user.name', 'Scope fixture'); git('config', 'user.email', 'scope@example.test');
  git('config', 'core.hooksPath', '/dev/null');
  const base = commit(); git('update-ref', 'refs/remotes/origin/main', base);
  return base;
}

test('actual classify CLI prints its reason, exports selection, and consumes the PR label event', () => {
  const base = fixture(); write('docs/guide.md', 'Docs.\n'); const head = commit();
  write('.evidence/event.json', JSON.stringify({ pull_request: {
    base: { sha: base }, head: { sha: head }, labels: [{ name: 'needs-sim' }],
  } }));
  const output = join(directory, '.evidence/github-output');
  const result = spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--github-output'], {
    cwd: directory, env: { ...env, CI: 'true', GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: join(directory, '.evidence/event.json'), GITHUB_OUTPUT: output }, encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout).simulator).toMatchObject({ scope: 'full', flows: allFlows });
  expect(JSON.parse(result.stdout)).toMatchObject({ code: false, tests: false, build: false });
  expect(result.stderr).toMatch(/Simulator scope: full.*needs-sim/);
  expect(readFileSync(output, 'utf8')).toContain('simulator=true\n');
  expect(readFileSync(output, 'utf8')).toContain('sim_scope=full\n');
  expect(readFileSync(output, 'utf8')).toContain(`sim_flows=${JSON.stringify(allFlows)}\n`);
});

test.each(['scripts/route-reviewers.sh', 'scripts/verify/risk-tiers.yml'])(
  'a missing supported routing input %s fails conservatively to the full set', path => {
  fixture(); rmSync(join(directory, path));
  expect(select(['apps/mobile/lib/menuFilters.ts'], { cwd: directory })).toMatchObject({ scope: 'full', risk: 'high' });
});

test.each([
  { path: 'scripts/route-reviewers.sh', contents: 'echo invalid\n' },
  { path: 'scripts/route-reviewers.sh', contents: 'echo \'["unknown-role"]\'\n' },
  { path: 'scripts/verify/risk-tiers.yml', contents: 'tiers:\n  high: []\n' },
])('malformed policy input $path cannot narrow simulator coverage', ({ path, contents }) => {
  fixture(); write(path, contents);
  expect(select(['apps/mobile/lib/menuFilters.ts'], { cwd: directory })).toMatchObject({ scope: 'full', risk: 'high' });
});

test('unreadable event context cannot silently discard needs-sim when the comparison is already pinned', () => {
  const base = fixture(); write('docs/guide.md', 'Docs.\n'); const head = commit();
  write('.evidence/event.json', '{malformed');
  const result = spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--simulator'], {
    cwd: directory, env: { ...env, CI: 'true', FITSY_DIFF_BASE: base, FITSY_DIFF_HEAD: head,
      GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: join(directory, '.evidence/event.json') }, encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ required: true, scope: 'full', reason: expect.stringContaining('Event context unavailable') });
});

test('verification modules import safely from stdin without executing their CLIs', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-'], {
    input: `import ${JSON.stringify(modulePath)}; import ${JSON.stringify(join(root, 'scripts/verify/run.mjs'))};`,
    env, encoding: 'utf8',
  });
  expect(result.status).toBe(0); expect(result.stdout).toBe(''); expect(result.stderr).toBe('');
});

const yaml = require('js-yaml') as { load(text: string): unknown };
type Step = { name?: string; run?: string; if?: string; uses?: string; with?: { script?: string; path?: string }; env?: Record<string, string> };
const workflowText = readFileSync(join(root, '.github/workflows/verify.yml'), 'utf8');
const workflow = yaml.load(workflowText) as { on: { pull_request: { types: string[] } };
  permissions: Record<string, string>;
  jobs: Record<string, { if?: string; 'runs-on'?: string; permissions?: Record<string, string>; steps: Step[] }> };
function expression(text: string, context: object) {
  // Evaluate the actual restricted GitHub boolean expressions, not a copy of
  // their branching logic. Inputs are repository YAML and fixture data only.
  return Function('needs', 'always', `return (${text.replace(/^\$\{\{\s*|\s*\}\}$/g, '')});`)(context, () => true);
}
test.each([
  { path: 'docs/guide.md', label: false, staticResult: 'skipped', expected: false, host: 'ubuntu-latest' },
  { path: 'docs/guide.md', label: true, staticResult: 'skipped', expected: false, host: 'ubuntu-latest' },
  { path: 'apps/mobile/lib/menuFilters.ts', label: false, staticResult: 'success', expected: true, host: 'ubuntu-latest' },
  { path: 'apps/mobile/lib/authClient.ts', label: false, staticResult: 'success', expected: true, host: 'ubuntu-latest' },
  { path: 'scripts/example.ts', label: false, staticResult: 'success', expected: true, host: 'ubuntu-latest' },
  { path: 'apps/mobile/lib/menuFilters.ts', label: false, staticResult: 'failure', expected: false, host: 'ubuntu-latest' },
  { path: 'apps/mobile/lib/menuFilters.ts', label: true, staticResult: 'cancelled', expected: false, host: 'ubuntu-latest' },
])('actual classifier routes $path (needs-sim=$label, static=$staticResult) through the existing build job', entry => {
  const base = fixture(); write(entry.path, 'Changed fixture.\n'); const head = commit();
  write('.evidence/event.json', JSON.stringify({ pull_request: {
    base: { sha: base }, head: { sha: head }, labels: entry.label ? [{ name: 'needs-sim' }] : [],
  } }));
  const output = join(directory, '.evidence/github-output');
  const classify = workflow.jobs.classify!.steps.find(step => step.run?.includes('impact-plan.mjs'))!.run!;
  const result = spawnSync('bash', ['-e', '-c', classify], { cwd: directory, env: { ...env, CI: 'true',
    GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: join(directory, '.evidence/event.json'), GITHUB_OUTPUT: output }, encoding: 'utf8' });
  expect(result.status).toBe(0);
  const outputs = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => {
    const index = line.indexOf('='); return [line.slice(0, index), line.slice(index + 1)];
  }));
  const needs = { classify: { result: 'success', outputs }, static: { result: entry.staticResult } };
  const build = workflow.jobs.build!;
  expect(expression(build.if!, needs)).toBe(entry.expected);
  expect(build['runs-on']).toBe(entry.host);
  expect(JSON.parse(outputs.sim_flows!).length > 0).toBe(outputs.simulator === 'true');
  // A classification failure must stop both build and native work.
  expect(expression(build.if!, { ...needs, classify: { ...needs.classify, result: 'failure' } })).toBe(false);
});

// Pinned literal baseline for the final Verify job: a human must deliberately
// update this string (not just the workflow file) to change the required-check
// aggregation, so a silent edit to the job graph fails this test instead of
// slipping through unreviewed. Last reviewed when mark-non-product was
// changed to always run on pull_request (#849).
const EXPECTED_VERIFY_JOB = `    name: Verify
    needs: [classify, static, domain-check, test, test-other, build, mark-non-product]
    if: \${{ always() }}
    runs-on: ubuntu-latest
    steps:
      - name: Require every applicable job
        env:
          NEEDS_JSON: \${{ toJSON(needs) }}
        run: |
          jq -e --arg event "$GITHUB_EVENT_NAME" '
            def expected($flag):
              if $flag == "true" then "success"
              elif $flag == "false" then "skipped" else "invalid" end;
            .classify.result == "success" and
            .static.result == expected(.classify.outputs.code) and
            .test.result == expected(.classify.outputs.tests) and
            ."test-other".result == expected(.classify.outputs.tests) and
            .build.result == expected(.classify.outputs.build) and
            ."domain-check".result == (if $event == "pull_request" then "success" else "skipped" end) and
            ."mark-non-product".result == (if $event == "pull_request" then "success" else "skipped" end)
          ' <<<"$NEEDS_JSON"
`;
test('label additions and removals rerun classification, and the final Verify job matches its reviewed baseline', () => {
  expect(workflow.on.pull_request.types).toEqual(expect.arrayContaining(['opened', 'synchronize', 'reopened', 'labeled', 'unlabeled']));
  expect(workflowText.split('\n  verify:\n')[1]).toBe(EXPECTED_VERIFY_JOB);
});

test.each(['success', 'failure', 'skipped', 'cancelled'])(
  'actual final Verify requires success from the selected Build job (Build=%s)', buildResult => {
  const needs = {
    classify: { result: 'success', outputs: { code: 'true', tests: 'true', build: 'true' } },
    static: { result: 'success' }, test: { result: 'success' }, 'test-other': { result: 'success' },
    'domain-check': { result: 'success' }, build: { result: buildResult }, 'mark-non-product': { result: 'success' },
  };
  const command = workflow.jobs.verify!.steps.find(step => step.name === 'Require every applicable job')!.run!;
  const result = spawnSync('bash', ['-e', '-c', command], {
    env: { ...env, GITHUB_EVENT_NAME: 'pull_request', NEEDS_JSON: JSON.stringify(needs) }, encoding: 'utf8',
  });
  expect(result.status).toBe(buildResult === 'success' ? 0 : 1);
  expect(result.stdout.trim()).toBe(buildResult === 'success' ? 'true' : 'false');
});

const screen = (copy = 'Your goal', margin = 8, action = 'setGoal("performance")') =>
  `import { StyleSheet, Text, Pressable } from 'react-native';\n` +
  `export default function Screen() { return <Pressable onPress={() => ${action}}><Text>${copy}</Text></Pressable>; }\n` +
  `const styles = StyleSheet.create({ title: { margin: ${margin}, color: 'red' } });\n`;

const manifest = { private: true, dependencies: { expo: '~54.0.33' }, scripts: { 'type-check': 'tsc --noEmit' } };
test.each([
  { path: 'package.json', after: { ...manifest, scripts: { ...manifest.scripts, 'verify:sim-plan': 'node scripts/verify/impact-plan.mjs --simulator' } }, scope: 'none' },
  { path: 'apps/api/package.json', after: { ...manifest, scripts: { 'type-check': 'prisma generate && tsc --noEmit' } }, scope: 'none' },
  { path: 'apps/mobile/package.json', after: { ...manifest, scripts: { ...manifest.scripts, 'test:coverage': 'jest --coverage' } }, scope: 'none' },
  { path: 'package.json', after: { ...manifest, scripts: {} }, scope: 'none' },
  { path: 'package.json', after: { ...manifest, dependencies: { expo: '~55.0.0' } }, scope: 'full' },
  { path: 'package.json', after: { ...manifest, scripts: { ...manifest.scripts, postinstall: 'patch-package' } }, scope: 'full' },
  { path: 'apps/mobile/package.json', after: { ...manifest, scripts: { ...manifest.scripts, ios: 'expo run:ios' } }, scope: 'full' },
  { path: 'package.json', after: { ...manifest, workspaces: ['apps/*'] }, scope: 'full' },
  { path: 'package.json', after: '{invalid json', scope: 'full' },
  { path: 'apps/mobile/eas.json', after: { ...manifest, scripts: {} }, scope: 'full' },
])('actual manifest diff selects $scope for $path: $after', entry => {
  fixture(); write(entry.path, JSON.stringify(manifest)); const base = commit();
  write(entry.path, typeof entry.after === 'string' ? entry.after : JSON.stringify(entry.after)); const head = commit();
  const result = spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--simulator'], {
    cwd: directory, env: { ...env, CI: 'true', FITSY_DIFF_BASE: base, FITSY_DIFF_HEAD: head }, encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ scope: entry.scope, required: entry.scope !== 'none' });
});

const appConfig = (build = '8', extra = '', version = '1.0.0') =>
  `export default {\n  name: 'Fitsy',\n  version: "${version}",\n  ios: { bundleIdentifier: 'com.fitsy.mobile', buildNumber: "${build}", supportsTablet: false${extra} },\n};\n`;
test.each([
  { name: 'only the recorded buildNumber changes', after: appConfig('10'), scope: 'none' },
  { name: 'buildNumber changes with another native setting', after: appConfig('10', ", usesAppleSignIn: true"), scope: 'full' },
  { name: 'another native setting changes alone', after: appConfig('8', ", usesAppleSignIn: true"), scope: 'full' },
  { name: 'buildNumber is duplicated', after: appConfig('10') + 'const other = { buildNumber: "3" };\n', scope: 'full' },
  { name: 'only the version string changes (#943)', after: appConfig('8', '', '1.0.1'), scope: 'none' },
  { name: 'version and buildNumber change together', after: appConfig('13', '', '1.0.1'), scope: 'none' },
  { name: 'version changes with another native setting', after: appConfig('8', ', usesAppleSignIn: true', '1.0.1'), scope: 'full' },
  { name: 'version is not a plain x.y.z string', after: appConfig('8', '', 'next'), scope: 'full' },
  { name: 'version line is duplicated', after: appConfig('8', '', '1.0.1') + '  version: "2.0.0",\n', scope: 'full' },
])('release-numbers PR app.config.ts diff (#917, #943): $name selects $scope', entry => {
  fixture(); write('apps/mobile/app.config.ts', appConfig('8')); const base = commit();
  write('apps/mobile/app.config.ts', entry.after);
  write('scripts/deploy/ios-binary-baseline.json', '{"build_number":"10"}'); const head = commit();
  const result = spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--simulator'], {
    cwd: directory, env: { ...env, CI: 'true', FITSY_DIFF_BASE: base, FITSY_DIFF_HEAD: head }, encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ scope: entry.scope, required: entry.scope !== 'none' });
});

test.each([
  { label: false, ui: false, scope: 'none', host: 'ubuntu-latest' },
  { label: true, ui: false, scope: 'full', host: 'ubuntu-latest' },
  // UI mixed with workflow edits retains the canonical high review tier.
  { label: false, ui: true, scope: 'full', host: 'ubuntu-latest' },
])('CI does not mistake verification wiring for native configuration: %j', entry => {
  fixture(); write('package.json', JSON.stringify(manifest));
  write('apps/api/package.json', JSON.stringify(manifest)); const base = commit();
  write('package.json', JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, 'verify:sim-plan': 'node scripts/verify/impact-plan.mjs --simulator' } }));
  write('apps/api/package.json', JSON.stringify({ ...manifest, scripts: { 'type-check': 'prisma generate && tsc --noEmit' } }));
  write('.github/workflows/verify.yml', workflowText);
  if (entry.ui) write('apps/mobile/app/macro-setup.tsx', screen());
  const head = commit();
  write('.evidence/event.json', JSON.stringify({ pull_request: {
    base: { sha: base }, head: { sha: head }, labels: entry.label ? [{ name: 'needs-sim' }] : [],
  } }));
  const result = spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--github-output'], {
    cwd: directory, env: { ...env, CI: 'true', GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: join(directory, '.evidence/event.json'), GITHUB_OUTPUT: join(directory, '.evidence/github-output') }, encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  const plan = JSON.parse(result.stdout);
  expect(plan).toMatchObject({ code: true, tests: true, build: true, simulator: { scope: entry.scope } });
  expect(workflow.jobs.build!['runs-on']).toBe('ubuntu-latest');
});

test.each([
  { path: 'apps/mobile/app/(tabs)/saved.tsx', after: screen('Saved meals'), mode: 'render', scope: 'smoke', flow: 'log-meal' },
  { path: 'apps/mobile/app/macro-setup.tsx', after: screen('Daily energy'), mode: 'render', scope: 'smoke', flow: 'onboarding-assisted-targets' },
  { path: 'apps/mobile/app/welcome/goal.tsx', after: screen('Your goal', 12), mode: 'render', scope: 'smoke', flow: 'onboarding-assisted-targets' },
  { path: 'apps/mobile/app/welcome/goal.tsx', after: screen('Your goal', 8, 'router.push("/welcome/tried")'), mode: 'e2e', scope: 'flow' },
  { path: 'apps/mobile/app/welcome/goal.tsx', after: screen('Your goal', 8, 'setGoal("lose_fat")'), mode: 'e2e', scope: 'flow' },
  { path: 'apps/mobile/components/ContinueButton.tsx', after: screen('Continue'), mode: 'e2e', scope: 'full' },
  { path: 'apps/mobile/app/_layout.tsx', after: screen('Fitsy'), mode: 'e2e', scope: 'full' },
  { path: 'apps/mobile/app/auth/login.tsx', after: screen('Sign in'), mode: 'e2e', scope: 'flow' },
  { path: 'apps/mobile/app/welcome/payment.tsx', after: screen('Subscribe'), mode: 'e2e', scope: 'full' },
  { path: 'apps/web/app/page.tsx', after: screen('Welcome'), mode: 'e2e', scope: 'full' },
])('actual UI diff selects $scope $mode coverage for $path', entry => {
  fixture(); write(entry.path, screen()); const base = commit();
  write(entry.path, entry.after); const head = commit();
  write('.evidence/github-output', '');
  const result = spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--github-output'], {
    cwd: directory, env: { ...env, CI: 'true', FITSY_DIFF_BASE: base, FITSY_DIFF_HEAD: head,
      GITHUB_OUTPUT: join(directory, '.evidence/github-output') }, encoding: 'utf8',
  });
  expect({ status: result.status, error: result.status === 0 ? '' : result.stderr }).toEqual({ status: 0, error: '' });
  const plan = JSON.parse(result.stdout);
  expect(plan).toMatchObject({ build: true, simulator: { required: true, scope: entry.scope, mode: entry.mode } });
  expect(result.stderr).toContain(`mode: ${entry.mode}`);
  const outputs = readFileSync(join(directory, '.evidence/github-output'), 'utf8');
  expect(outputs).toContain(`sim_mode=${entry.mode}\n`);
  expect(outputs).toContain(`sim_smoke=${JSON.stringify(plan.simulator.smoke)}\n`);
  if (entry.flow) {
    expect(plan.simulator.flows).toEqual([entry.flow]);
    expect(plan.simulator.smoke).toMatchObject([{ screen: entry.path, flow: entry.flow }]);
  } else expect(plan.simulator.smoke).toEqual([]);
  const execute = spawnSync(process.execPath, ['scripts/sim/ci.mjs', '--plan'], {
    cwd: directory, env: { ...env, CI: 'true', FITSY_DIFF_BASE: base, FITSY_DIFF_HEAD: head }, encoding: 'utf8',
  });
  expect({ status: execute.status, error: execute.status === 0 ? '' : execute.stderr }).toEqual({ status: 0, error: '' });
  expect(JSON.parse(execute.stdout)).toEqual({ ...plan.simulator, environmentRetryAllowed: true });
});

test.each([
  { before: screen(), after: screen('Copy changed'), expected: true },
  { before: screen(), after: screen('Your goal', 10), expected: true },
  { before: screen(), after: screen('Your goal', 8, 'submitForm()'), expected: false },
  { before: '<Text>{value}</Text>', after: '<Text>{other}</Text>', expected: false },
  { before: '<Text testID="first">Copy</Text>', after: '<Text testID="second">Copy</Text>', expected: false },
  { before: '<Text>Copy</Text>', after: '<Text>{dangerous()}</Text>', expected: false },
  { before: 'const payload = "<Text>Copy</Text>";', after: 'const payload = "<Text>Changed</Text>";', expected: false },
  { before: 'const pattern = /<Text>Copy<\\/Text>/;', after: 'const pattern = /<Text>Changed<\\/Text>/;', expected: false },
  { before: "const s = StyleSheet.create({ value: route({ path: '/first' }) });", after: "const s = StyleSheet.create({ value: route({ path: '/second' }) });", expected: false },
  { before: '', after: screen(), expected: false },
])('presentation narrowing requires literal-only changes: %j', entry => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {presentationOnly} from ${JSON.stringify(modulePath)};
     process.stdout.write(JSON.stringify(presentationOnly(${JSON.stringify(entry.before)}, ${JSON.stringify(entry.after)})));`], { env, encoding: 'utf8' });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toBe(entry.expected);
});

test('pre-push remains main\'s cheap gate and never runs simulator smoke', () => {
  const hook = readFileSync(join(root, '.githooks/pre-push'), 'utf8');
  expect(hook).toBe(execFileSync('git', ['show', 'origin/main:.githooks/pre-push'], { cwd: root, env, encoding: 'utf8' }));
  expect(hook).not.toMatch(/mobile-e2e|sim\/ci|sim-plan/);
});


test('Verify only classifies simulator scope with read-only credentials', () => {
  expect(workflow.permissions.statuses).toBeUndefined();
  // #843: mark-non-product legitimately needs statuses:write to post
  // product-flow/local's auto-skip, but only because it never checks out or
  // runs any PR-branch code - verify that invariant directly (any job with
  // write access must not also run untrusted candidate code) rather than
  // banning the permission outright everywhere.
  for (const job of Object.values(workflow.jobs)) {
    if (job.permissions?.statuses !== 'write') continue;
    expect(job.steps.some(step => typeof step.uses === 'string' && step.uses.startsWith('actions/checkout'))).toBe(false);
  }
  expect(workflow.jobs.classify!.permissions).toEqual({ contents: 'read', 'pull-requests': 'read' });
  expect(workflow.jobs.classify!.steps.find(step => step.uses === 'actions/checkout@v4')!.with).toMatchObject({ 'persist-credentials': false });
  expect(workflow.jobs.classify!.steps.some(step => step.uses === 'actions/github-script@v7')).toBe(false);
  expect(workflow.jobs.classify!.steps.some(step => step.env?.GH_TOKEN || step.env?.GITHUB_TOKEN)).toBe(false);
  for (const file of readdirSync(join(root, '.github/workflows'))) {
    const text = readFileSync(join(root, '.github/workflows', file), 'utf8');
    expect(text).not.toMatch(/FITSY_(?:CI_)?SIM_|sim\/ci\.mjs|maestro|simctl|iphonesimulator|macos-15/);
  }
  expect(existsSync(join(root, '.eas/workflows/mobile-e2e.yml'))).toBe(false);
  const registry = yaml.load(readFileSync(join(root, 'scripts/verify/registry.yml'), 'utf8')) as { checks: { name: string; script: string }[] };
  expect(registry.checks.some(check => check.name === 'mobile-e2e')).toBe(false);
});

test.each(['apps/api/next.config.ts', 'apps/api/instrumentation.ts', 'apps/api/sentry.server.config.ts', 'apps/api/tsconfig.json'])(
  'server build/config only (%s) selects a 3-flow API smoke, not full (#1037)', path => {
  const plan = select([path]);
  expect(plan).toMatchObject({ scope: 'flow', flows: ['log-meal', 'map-search', 'menu-macro-serving'] });
  expect(plan.reason).toContain(path);
});

test('server config mixed with any other source file keeps its own scope (#1037)', () => {
  expect(select(['apps/api/next.config.ts', 'apps/api/package.json'])).toMatchObject({ scope: 'full' });
  expect(select(['apps/api/next.config.ts', 'apps/mobile/app/_layout.tsx'])).toMatchObject({ scope: 'full' });
});

// Backend-only libraries are exempt by import reach (the launch-email sender), never by folder.
test('launch-email sender libraries used only by internal routes need no simulator run', () => {
  for (const path of ['apps/api/lib/launchNotify.ts', 'apps/api/lib/launchPush.ts', 'apps/api/lib/launchEmail.ts'])
    expect(select([path])).toMatchObject({ scope: 'none', required: false, flows: [] });
});

test('mail libraries that mobile-called routes import keep native proof', () => {
  for (const path of ['apps/api/lib/waitlist.ts', 'apps/api/lib/marketingEmail.ts'])
    expect(select([path])).not.toMatchObject({ scope: 'none' });
});

// Owner request: launch.ts stays outside the full native test; /api/waitlist reaches it only through its after() confirmation send.
test('launch.ts needs no simulator run because the app reaches it only after the waitlist response', () => {
  const plan = select(['apps/api/lib/launch.ts']);
  expect(plan).toMatchObject({ scope: 'none', required: false, flows: [] });
  expect(plan.reason).toContain('apps/api/lib/launch.ts');
});

// Owner request: server-only and email code skips the full native test, while screens and flows keep theirs.
test('a screen or flow change keeps its own scope beside API code outside the app\'s reach', () => {
  expect(select(['apps/mobile/components/PaywallView.tsx', 'apps/api/lib/launch.ts'])).toMatchObject({ scope: 'full', flows: allFlows });
  for (const path of ['apps/mobile/e2e/flows/shuffle.yaml', 'apps/mobile/lib/menuFilters.ts'])
    expect(select([path, 'apps/api/services/chainCatalog.ts', 'apps/api/lib/seoUtils.ts']).flows).toEqual(select([path]).flows);
});

const reachFiles = ['apps/api/app/api/waitlist/route.ts', 'apps/api/app/api/waitlist/web/route.ts', 'apps/api/lib/waitlist.ts',
  'apps/api/lib/marketingEmail.ts', 'apps/api/lib/emailTemplates.ts', 'apps/api/lib/waitlistConfirmSend.ts', 'apps/api/lib/lifecycleTemplates.ts',
  'apps/api/lib/launch.ts', 'apps/api/app/api/internal/waitlist/launch-day/route.ts', 'apps/api/lib/launchNotify.ts', 'apps/api/lib/launchPush.ts',
  'apps/api/lib/seoUtils.ts', 'packages/shared/src/utils/notifySlack.ts', 'apps/mobile/lib/waitlist.ts'];
function reachFixture() {
  const base = fixture();
  for (const path of reachFiles) write(path, readFileSync(join(root, path), 'utf8'));
  return { base, head: commit() };
}
const edit = (path: string, from: string, to: string) => {
  const text = readFileSync(join(directory, path), 'utf8');
  expect(text).toContain(from);
  write(path, text.replace(from, to));
};
const scopeIn = (files: string[]) => select(files, { cwd: directory }).scope;
const waitlistSend = 'after(() => sendWaitlistConfirmation({ id: row.id, email }));';

test('a confirmation send deferred with after() leaves its templates out of scope until the route awaits it first', () => {
  reachFixture();
  expect(scopeIn(['apps/api/lib/launch.ts'])).toBe('none');
  expect(scopeIn(['apps/api/lib/lifecycleTemplates.ts'])).toBe('none');
  edit('apps/api/app/api/waitlist/route.ts', waitlistSend, 'await sendWaitlistConfirmation({ id: row.id, email });');
  expect(scopeIn(['apps/api/lib/launch.ts'])).toBe('full');
});

// Why emailTemplates.ts is out of reach: marketingEmail.ts no longer re-exports launchEmailContent, so the waitlist route
// loads it only through the after() confirmation send (lifecycleTemplates.ts). Its only other importer is the internal launch email.
// Awaiting that send brings it into the app's reach again.
test('emailTemplates.ts is out of reach until a mobile-called route awaits its confirmation send', () => {
  reachFixture();
  expect(scopeIn(['apps/api/lib/marketingEmail.ts'])).not.toBe('none');
  expect(scopeIn(['apps/api/lib/emailTemplates.ts'])).toBe('none');
  edit('apps/api/app/api/waitlist/route.ts', waitlistSend, 'await sendWaitlistConfirmation({ id: row.id, email });');
  expect(scopeIn(['apps/api/lib/emailTemplates.ts'])).toBe('full');
});

test('an app route importing a cron-only library brings everything it imports into scope', () => {
  reachFixture();
  expect(scopeIn(['apps/api/app/api/internal/waitlist/launch-day/route.ts', 'apps/api/lib/launchPush.ts'])).toBe('none');
  edit('apps/api/app/api/waitlist/route.ts', 'import { sendWaitlistConfirmation } from "@/lib/waitlistConfirmSend";',
    'import { sendWaitlistConfirmation } from "@/lib/waitlistConfirmSend";\nimport { notifyLaunch } from "@/lib/launchNotify";');
  expect(scopeIn(['apps/api/lib/launchPush.ts'])).toBe('full');
});

test('the website waitlist form route is out of scope until a mobile source calls it', () => {
  reachFixture();
  // notifySlack.ts names an internal route's file path in a comment, which is not a call.
  expect(scopeIn(['apps/api/app/api/waitlist/web/route.ts'])).toBe('none');
  edit('apps/mobile/lib/waitlist.ts', "api.post('/api/waitlist',", "api.post('/api/waitlist/web',");
  expect(scopeIn(['apps/api/app/api/waitlist/web/route.ts'])).toBe('full');
});

test('a deleted library or an import the scan cannot follow keeps native proof', () => {
  reachFixture();
  expect(scopeIn(['apps/api/lib/seoUtils.ts'])).toBe('none');
  rmSync(join(directory, 'apps/api/lib/seoUtils.ts'));
  expect(scopeIn(['apps/api/lib/seoUtils.ts'])).toBe('full');
  git('checkout', '--', 'apps/api/lib/seoUtils.ts');
  edit('apps/api/app/api/waitlist/route.ts', waitlistSend, `${waitlistSend}\n  await import(\`@/lib/\${row.id}\`);`);
  expect(scopeIn(['apps/api/lib/seoUtils.ts'])).toBe('full');
});

test('a literal dynamic import wrapped across lines is followed, not treated as one the scan cannot follow', () => {
  reachFixture();
  edit('apps/api/app/api/waitlist/route.ts', waitlistSend, `${waitlistSend}\n  await import(\n    "@/lib/launchPush"\n  );`);
  expect(scopeIn(['apps/api/lib/launchPush.ts'])).toBe('full');
  expect(scopeIn(['apps/api/lib/seoUtils.ts'])).toBe('none');
});

test('hosted classification reads import reach at the candidate commit, not the checked-out tree', () => {
  const { head: base } = reachFixture();
  edit('apps/api/lib/launch.ts', 'export const LAUNCH_CITY', '// Launch city.\nexport const LAUNCH_CITY'); const head = commit();
  edit('apps/api/app/api/waitlist/route.ts', waitlistSend, 'await sendWaitlistConfirmation({ id: row.id, email });');
  const run = (extra: Record<string, string>) => JSON.parse(spawnSync(process.execPath, ['scripts/verify/impact-plan.mjs', '--simulator'], {
    cwd: directory, env: { ...env, FITSY_DIFF_BASE: base, FITSY_DIFF_HEAD: head, ...extra }, encoding: 'utf8' }).stdout);
  expect(run({ CI: 'true' })).toMatchObject({ scope: 'none', reason: expect.stringContaining('apps/api/lib/launch.ts') });
});

test('every API library the planner leaves out is imported only by non-app routes, website code, after() sends or other exempt files', () => {
  const files = execFileSync('git', ['ls-files', 'apps/api', 'apps/mobile', 'packages/shared'], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter(f => /\.tsx?$/.test(f) && !/\.test\.|\/tests\//.test(f));
  const libraries = files.filter(f => /^apps\/api\/(?:lib|services)\//.test(f));
  const exempt: string[] = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import {outsideAppReach} from ${JSON.stringify(modulePath)};
     process.stdout.write(JSON.stringify(outsideAppReach(${JSON.stringify(libraries)}, undefined, ${JSON.stringify(root)})));`], { encoding: 'utf8', env }));
  expect(exempt).toEqual(expect.arrayContaining(['apps/api/lib/launch.ts', 'apps/api/lib/seoUtils.ts', 'apps/api/services/chainCatalog.ts']));
  const imports = (importer: string, target: string) => {
    const text = readFileSync(join(root, importer), 'utf8'), stem = target.replace(/^apps\/api\//, '').replace(/\.tsx?$/, '');
    return [...text.matchAll(/(?:(?:import|export)\s*(\{[^}]*\})?[^'"]*?from\s+|import\s*\(\s*|import\s+|require\(\s*)['"]([^'"]+)['"]/g)].filter(([, , spec = '']) =>
      importer.startsWith('apps/api/') && (spec === `@/${stem}` || (spec.startsWith('.') && join(dirname(importer), spec) === target.replace(/\.tsx?$/, ''))))
      .map(([, names = '']) => ({ text, names: names.replace(/[{}]/g, '').split(',').map(name => name.trim().split(/\s+as\s+/).pop()!).filter(Boolean) }));
  };
  for (const library of exempt)
    for (const importer of files)
      for (const { text, names } of imports(importer, library)) {
        const uses = (pattern: string) => text.match(new RegExp(pattern, 'g'))?.length ?? 0;
        // One use is the import itself; every other use must be a call Next defers past the response.
        const deferred = names.length > 0 && names.every(name => /^\w+$/.test(name) &&
          uses(`\\b${name}\\b`) - 1 === uses(`after\\(\\(\\) => ${name}\\(`));
        expect({ library, importer, allowed: /^apps\/api\/(?:app\/(?:api\/(?:internal|waitlist\/web)\/|(?!api\/))|components\/)/.test(importer) ||
          exempt.includes(importer) || deferred }).toEqual({ library, importer, allowed: true });
      }
});
