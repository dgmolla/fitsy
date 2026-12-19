import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { copyProductFlowControls } from '../verify/product-flow-fixture';

const { loadAll } = require('js-yaml') as { loadAll(source: string): unknown[] };

const modulePath = resolve(__dirname, 'ci.mjs');
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(GIT_|GITHUB_|FITSY_|EXPO_PUBLIC_|CI$|RUNNER_ENVIRONMENT$)/.test(key)));
let directory: string, cliPath: string;
beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'fitsy-local-scope-'));
  copyProductFlowControls(directory);
  mkdirSync(join(directory, 'scripts/sim'), { recursive: true });
  for (const file of ['ci.mjs', 'journey-fixtures.mjs', 'fixture-profile.mjs', 'slack-video.mjs', 'failure-policy.mjs']) copyFileSync(join(__dirname, file), join(directory, 'scripts/sim', file));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, env: cleanEnv });
  git('init', '-q'); git('config', 'user.name', 'Local scope fixture'); git('config', 'user.email', 'fixture@example.test');
  git('config', 'core.hooksPath', '/dev/null'); git('add', '.'); git('commit', '-qm', 'baseline');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  cliPath = join(directory, 'scripts/sim/ci.mjs');
});
afterAll(() => { rmSync(directory, { recursive: true, force: true }); });

test('billing setup settles launch before reading Welcome and its UI-only journeys need no Maestro login variables', () => {
  const source = readFileSync(resolve(__dirname, '../../apps/mobile/e2e/helpers/ci-signin.yaml'), 'utf8');
  const [, commands] = loadAll(source) as [unknown, Record<string, unknown>[]];
  expect(commands.slice(0, 3)).toEqual([
    { launchApp: { clearState: true, clearKeychain: true } },
    { waitForAnimationToEnd: { timeout: 10000 } },
    { extendedWaitUntil: { visible: { id: 'welcome-login' }, timeout: 60000 } },
  ]);
  expect(commands.filter(step => step.tapOn === '.*Dev Login.*')).toHaveLength(1);
  for (const path of ['helpers/ci-signin.yaml', 'helpers/discovery-signin.yaml',
    'flows/subscription-expired-routing.yaml', 'flows/subscription-restore-empty.yaml']) {
    const saved = readFileSync(resolve(__dirname, '../../apps/mobile/e2e', path), 'utf8');
    expect(saved).not.toMatch(/LOGIN_EMAIL|LOGIN_PASSWORD|runScript:/);
  }
});

test('menu startup retries only observations and authenticates once before reading data', () => {
  const [, commands] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/flows/menu-macro-serving.yaml'), 'utf8')) as [unknown, {
    launchApp?: object;
    retry?: object;
    runFlow?: object;
    openLink?: string;
  }[]];
  const launch = commands.findIndex(step => step.launchApp);
  expect(commands.filter(step => step.launchApp)).toHaveLength(1);
  expect(commands[launch]?.launchApp).toEqual({ clearState: true, clearKeychain: true });
  // Only local dev-client reconnection and bounded readiness reads may retry.
  expect(commands[launch + 1]).toEqual({
    retry: {
      maxRetries: 2,
      commands: [
        { runFlow: { when: { visible: 'Development Build' }, commands: [
          { tapOn: '^http://(localhost|127\\.0\\.0\\.1):[0-9]+$' },
        ] } },
        { waitForAnimationToEnd: { timeout: 10000 } },
        { extendedWaitUntil: { visible: { id: 'welcome-start' }, timeout: 30000 } },
      ],
    },
  });
  expect(commands.filter(step => step.retry)).toHaveLength(1);
  expect(commands.filter(step => step.runFlow && !(step.runFlow as { when?: unknown }).when)).toEqual([{
    runFlow: { file: '../helpers/discovery-signin.yaml', env: { DESTINATION: 'menu-search' } },
  }]);
  const [, signIn] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/helpers/discovery-signin.yaml'), 'utf8')) as [unknown, Record<string, unknown>[]];
  expect(signIn.some(step => step.retry || step.launchApp || step.openLink)).toBe(false);
  expect(commands[launch + 2]).toEqual({ openLink: "${'fitsy://restaurant/' + output.seed.id}" });
});

test.each([
  'map-search', 'map-search-location-denied',
])('%s submits with Enter, shows list results/macros, then returns to a selectable map pin', flow => {
  type Step = string | {
    inputText?: string;
    pressKey?: string;
    tapOn?: { id: string };
    extendedWaitUntil?: { visible: { id: string }; timeout: number };
  };
  const [, commands] = loadAll(readFileSync(resolve(__dirname, `../../apps/mobile/e2e/flows/${flow}.yaml`), 'utf8')) as [unknown, Step[]];
  const search = commands.findIndex(step => typeof step === 'object' && step.inputText === 'pizza');
  expect(search).toBeGreaterThan(-1);
  // Search intentionally hides the map. Preserve its native submission and
  // result gate, then require actual pin selection after the explicit return.
  expect(commands[search + 1]).toEqual({ pressKey: 'Enter' });
  expect(commands[search + 2]).toEqual({
    extendedWaitUntil: { visible: { id: 'discovery-hero' }, timeout: 30000 },
  });
  const backToMap = commands.findIndex((step, index) => index > search && typeof step === 'object' && step.tapOn?.id === 'discovery-view-toggle');
  expect(backToMap).toBeGreaterThan(search + 2);
  expect(commands.slice(search + 3, backToMap)).toEqual(expect.arrayContaining([
    { assertNotVisible: { id: 'discovery-map' } },
    { assertVisible: { id: 'discovery-goals' } },
    { assertVisible: { id: 'discovery-search', text: 'pizza' } },
    { assertVisible: { id: 'discovery-shuffle-button' } },
  ]));
  expect(commands.slice(backToMap + 1, backToMap + 5)).toEqual([
    { extendedWaitUntil: { visible: { id: 'map-pin-0' }, timeout: 30000 } },
    'waitForAnimationToEnd', { tapOn: { id: 'map-pin-0' } }, { assertVisible: { id: 'map-preview-open' } },
  ]);
  expect(commands[backToMap + 5]).toEqual({ assertVisible: { id: 'shuffle-button' } });
  const [, setup] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/helpers/map-search-setup.yaml'), 'utf8')) as [unknown, Record<string, unknown>[]];
  // The prototype itself must expose Shuffle, without a second hidden opt-in.
  expect(setup).toContainEqual({ openLink: 'com.fitsy.mobile://search?mapDebug=1&floatingNavDebug=1' });
  expect(setup).toContainEqual({ assertVisible: { id: 'shuffle-button' } });
});

test('single Map control retains city selection, explicit pan confirmation and the centered picker restore', () => {
  type Step = { tapOn?: string | { id: string }; assertVisible?: string; scrollUntilVisible?: object; takeScreenshot?: string };
  const [, commands] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/flows/map-search.yaml'), 'utf8')) as [unknown, Step[]];
  const start = commands.findIndex(step => step.takeScreenshot === 'map-list-single');
  expect(start).toBeGreaterThan(-1);
  expect(commands.slice(start - 2, start + 3)).toEqual([
    { assertNotVisible: { id: 'discovery-location' } }, { assertVisible: { id: 'discovery-goals' } },
    { takeScreenshot: 'map-list-single' }, { tapOn: { id: 'discovery-view-toggle' } },
    { assertVisible: { id: 'discovery-location' } },
  ]);
  const confirm = commands.findIndex(step => typeof step.tapOn === 'object' && step.tapOn.id === 'map-search-area');
  expect(confirm).toBeGreaterThan(start);
  expect(commands.slice(confirm - 5, confirm + 4)).toEqual([
    { swipe: { start: '60%,44%', end: '35%,44%', duration: 500 } }, 'waitForAnimationToEnd',
    { assertVisible: { id: 'map-search-area' } }, { assertVisible: 'Location: Hollywood' }, { takeScreenshot: 'map-area-pending' },
    { tapOn: { id: 'map-search-area' } },
    { extendedWaitUntil: { visible: 'Location: Map area', timeout: 10000 } },
    { assertNotVisible: { id: 'map-search-area' } },
    { extendedWaitUntil: { visible: { id: 'map-pin-0' }, timeout: 30000 } },
  ]);
  const restore = commands.findIndex((step, index) => index > start && step.tapOn === 'Search near DTLA');
  expect(restore).toBeGreaterThan(confirm);
  // DTLA is below the visible picker rows on SE. A selector alone can tap
  // during scrolling or fail offscreen; center it and verify the actual area.
  expect(commands.slice(restore - 3, restore + 2)).toEqual([
    { tapOn: { id: 'discovery-location' } }, 'waitForAnimationToEnd',
    { scrollUntilVisible: { element: 'Search near DTLA', direction: 'DOWN', centerElement: true } },
    { tapOn: 'Search near DTLA' }, { assertVisible: 'Location: DTLA' },
  ]);
});

test('the maintained map capture journey stays on chosen C and retains visible card, pin and recovery proof', () => {
  const [, commands] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/flows/map-search.yaml'), 'utf8')) as [unknown, Record<string, unknown>[]];
  const actions = commands.filter(step => step.tapOn || step.takeScreenshot);
  expect(JSON.stringify(actions)).not.toMatch(/map-variant-|map-sheet-|map-v2-[ab]-/);
  expect(commands).toEqual(expect.arrayContaining([
    { assertVisible: { id: 'map-carousel' } },
    { assertNotVisible: { id: 'map-sheet-height' } },
    { assertNotVisible: { id: 'map-list-A' } },
    { assertVisible: { id: 'map-goals', text: 'Edit macros' } },
    { tapOn: { id: 'shuffle-button' } },
    { tapOn: { id: 'map-search-area' } },
    { tapOn: { id: 'discovery-empty-edit' } },
    { tapOn: { id: 'discovery-empty-clear' } },
    { copyTextFrom: { id: 'map-preview-open' } },
    { copyTextFrom: { id: "${'map-pin-' + (output.mapCount - 1)}" } },
  ]));
  // The real rendered screen test executes these literal parsers against card
  // and pin labels, retaining name proof alongside the native page counter.
  expect(commands).toContainEqual({ assertTrue: '${maestro.copiedText.indexOf(output.mapLastName) === 0}' });
});

test('floating navigation clears only the observed Debug toast before proving Saved content and selection', () => {
  type Step = { runFlow?: { when: { visible: string }; commands: unknown[] }; tapOn?: { id: string } };
  const [, commands] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/flows/floating-nav.yaml'), 'utf8')) as [unknown, Step[]];
  const banner = commands.findIndex(step => step.runFlow?.when?.visible === '.*Open debugger to view warnings.*');
  const saved = commands.findIndex(step => step.tapOn?.id === 'tab-saved');
  expect(banner).toBeGreaterThan(-1);
  expect(saved).toBeGreaterThan(banner);
  expect(commands[banner]?.runFlow?.commands).toEqual([{ tapOn: { point: '93%,93%' } }]);
  expect(commands[banner + 1]).toEqual({ assertNotVisible: '.*Open debugger to view warnings.*' });
  expect(commands.slice(saved + 1, saved + 3)).toEqual([
    { extendedWaitUntil: { visible: { id: 'saved-content' }, timeout: 15000 } },
    { assertVisible: { id: 'tab-saved', selected: true } },
  ]);
});

test('an empty widget tap lands on Discovery and never on the setup steps, while the locked link keeps its hand-off (#1006)', () => {
  const [, commands] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/flows/widget-setup.yaml'), 'utf8')) as [unknown, Record<string, unknown>[]];
  const open = commands.findIndex(step => step.openLink === 'com.fitsy.mobile://widget');
  expect(open).toBeGreaterThan(-1);
  expect(commands[open + 1]).toEqual({ runFlow: { when: { visible: '^Open$' }, commands: [{ tapOn: '^Open$' }] } });
  expect(commands[open + 2]).toEqual({ extendedWaitUntil: { visible: 'Search restaurants or dishes', timeout: 15000 } });
  expect(commands[open + 3]).toEqual({ assertNotVisible: { id: 'widget-step-1' } });
  expect(commands[open + 4]).toEqual({ assertNotVisible: 'Your next meal, at a glance.' });
  expect(commands.some(step => step.openLink === 'com.fitsy.mobile://widget?upgrade=1')).toBe(true);
  // The old setup-screen assertions must be gone: nothing on this journey expects the steps to show.
  expect(JSON.stringify(commands)).not.toContain('widget-search');
});

test('every Open dialog tap is guarded by a visibility check, so an absent dialog costs no wait', () => {
  const e2e = resolve(__dirname, '../../apps/mobile/e2e');
  const files = ['flows', 'helpers'].flatMap(dir => readdirSync(join(e2e, dir)).filter(name => name.endsWith('.yaml')).map(name => join(e2e, dir, name)));
  type Step = { tapOn?: unknown; runFlow?: { when?: { visible?: unknown }; commands?: Step[] } };
  const unguarded: string[] = [];
  let guarded = 0;
  const walk = (steps: Step[], file: string, inGuard: boolean) => {
    for (const step of steps) {
      const tap = typeof step.tapOn === 'string' ? step.tapOn : (step.tapOn as { text?: unknown } | undefined)?.text;
      if (typeof tap === 'string' && /^\^?Open\$?$/.test(tap)) {
        if (inGuard) guarded++;
        else unguarded.push(file);
      }
      const visible = step.runFlow?.when?.visible;
      const guard = typeof visible === 'string' && /^\^?Open\$?$/.test(visible);
      if (step.runFlow?.commands) walk(step.runFlow.commands, file, inGuard || guard);
    }
  };
  for (const file of files) {
    for (const doc of loadAll(readFileSync(file, 'utf8')) as Step[][]) if (Array.isArray(doc)) walk(doc, file, false);
  }
  expect(unguarded).toEqual([]);
  expect(guarded).toBeGreaterThan(0);
});

test.each([false, true].flatMap(available => ['0', '1'].map(enabled => ({ available, enabled }))))(
  'mixed-trial reminder asserts both positive and negative copy (schedulable: $available, opted in: $enabled)', ({ available, enabled }) => {
    type Step = { runFlow?: { when: { true: string }; commands: Step[] }; assertVisible?: string; assertNotVisible?: string; assertTrue?: string };
    const [, commands] = loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e/helpers/mixed-trial-reminder.yaml'), 'utf8')) as [unknown, Step[]];
    const context = { output: { trialFixture: { shortReminderAvailable: available } }, REMINDER_ENABLED: enabled };
    const evaluate = (source: string) => runInNewContext(source.slice(2, -1), context);
    const visible: string[] = [], absent: string[] = [];
    const drive = (steps: Step[]) => {
      for (const step of steps) {
        if (step.assertTrue) expect(evaluate(step.assertTrue)).toBe(true);
        if (step.assertVisible) visible.push(step.assertVisible);
        if (step.assertNotVisible) absent.push(step.assertNotVisible);
        if (step.runFlow && evaluate(step.runFlow.when.true)) drive(step.runFlow.commands);
      }
    };
    drive(commands);
    const optIn = 'Optional; turn on reminders after purchase.', optedIn = "We'll send you a reminder.*";
    const unavailable = ['Reminder unavailable', 'This trial is too short for a reminder before the cancellation deadline.'];
    expect(visible).toEqual(available ? [enabled === '1' ? optedIn : optIn] : unavailable);
    expect(absent).toEqual(available ? [...unavailable, enabled === '1' ? optIn : optedIn] : [optIn, optedIn]);
  },
);

test.each([
  ['map-search', 'inuse'],
  ['map-search-location-denied', 'never'],
])('%s launches once with a literal %s location permission before observing readiness', (flow, permission) => {
  type Step = {
    launchApp?: object;
    assertTrue?: string | object;
    runFlow?: { file?: string; env?: Record<string, string>; when?: { true: string }; commands: Step[] };
    retry?: { maxRetries: number; commands: object[] };
  };
  const read = (path: string) => loadAll(readFileSync(resolve(__dirname, '../../apps/mobile/e2e', path), 'utf8'))[1] as Step[];
  const setup = read(`flows/${flow}.yaml`)[0]?.runFlow;
  if (!setup?.file) throw new Error('Map journey must use the shared setup');
  expect(setup.env?.LOCATION_PERMISSION).toBe(permission);
  const commands = read(join('flows', setup.file));
  const evaluate = (expression: string) => runInNewContext(expression.slice(2, -1), setup.env);
  const selected = commands.flatMap(step => step.runFlow?.when?.true
    ? evaluate(step.runFlow.when.true) ? step.runFlow.commands : []
    : [step]);
  // Maestro's iOS driver accepts inuse/never for location, not generic allow/deny.
  // launchApp permission values reach that driver without variable expansion.
  expect(selected.filter(step => step.launchApp)).toEqual([{
    launchApp: { clearState: true, clearKeychain: true, permissions: { location: permission } },
  }]);
  const launch = selected.findIndex(step => step.launchApp);
  const readiness = selected[launch + 1]?.retry;
  expect(readiness?.maxRetries).toBe(2);
  expect(readiness?.commands).toEqual([
    { runFlow: { when: { visible: 'Development Build' }, commands: [
      { tapOn: '^http://(localhost|127\\.0\\.0\\.1):[0-9]+$' },
    ] } },
    { waitForAnimationToEnd: { timeout: 10000 } },
    { extendedWaitUntil: { visible: { id: 'welcome-start' }, timeout: 30000 } },
  ]);
});

test.each(['chain-menu-serving', 'cold-start-welcome', 'log-meal', 'meal-target-energy-sync', 'menu-load-recovery',
  'menu-macro-serving', 'onboarding-assisted-targets', 'onboarding-guided-preview', 'onboarding-out-of-area',
  'onboarding-target-ranked-search', 'onboarding-returning-preview', 'onboarding-search-highlight', 'paywall-access', 'paywall-live-terms', 'shuffle', 'widget-setup']
  .map(flow => `flows/${flow}`).concat('helpers/mixed-trial-visual'))('%s reconnects a cleared dev client only to local Metro before asserting guest readiness', flow => {
  const [, commands] = loadAll(readFileSync(resolve(__dirname, `../../apps/mobile/e2e/${flow}.yaml`), 'utf8')) as [unknown, {
    launchApp?: object;
    retry?: { maxRetries: number; commands: {
      runFlow?: { when: { visible: string }; commands: { tapOn: string }[] };
      extendedWaitUntil?: { visible: { id: string }; timeout: number };
    }[] };
    openLink?: string;
    tapOn?: { id: string };
  }[]];
  const launch = commands.findIndex(step => step.launchApp);
  expect(commands[launch]?.launchApp).toEqual({ clearState: true, clearKeychain: true,
    ...(['flows/onboarding-search-highlight', 'flows/onboarding-guided-preview'].includes(flow) ? { permissions: { notifications: 'deny' } } : {}) });
  const startup = commands[launch + 1]?.retry;
  expect(startup).toBeDefined();
  expect(startup!.maxRetries).toBeLessThanOrEqual(2);
  const launcher = startup!.commands.find(step => step.runFlow)!.runFlow!;
  expect(launcher.when).toEqual({ visible: 'Development Build' });
  const server = new RegExp(launcher.commands[0]!.tapOn);
  for (const url of ['http://localhost:8081', 'http://localhost:8099', 'http://127.0.0.1:8099']) expect(server.test(url)).toBe(true); // loopback test fixture
  for (const url of ['http://example.com:8081', 'http://localhost.evil:8081', 'http://127x0x0x1:8081']) expect(server.test(url)).toBe(false);
  expect(startup!.commands.find(step => step.extendedWaitUntil)?.extendedWaitUntil).toEqual({ visible: { id: 'welcome-start' }, timeout: 30000 });
  expect(commands.findIndex(step => step.openLink || step.tapOn?.id === 'welcome-start')).toBeGreaterThan(launch + 1);
});

test.each([
  ['flows/onboarding-out-of-area', 'out-of-area-screen', 0],
  ['flows/onboarding-out-of-area', 'goal-performance', 1],
  ['helpers/mixed-trial-visual', 'welcome-start', 0],
  ['helpers/active-entitlement', 'welcome-login', 0],
] as const)('%s observes %s despite a transient XCTest read', (flow, checkpoint, index) => {
  type Step = string | {
    launchApp?: object;
    runFlow?: { when: { visible: string }; commands: Step[] };
    retry?: { maxRetries: number; commands: Step[] };
    waitForAnimationToEnd?: { timeout: number };
    extendedWaitUntil?: { visible: { id: string; optional?: boolean }; timeout: number };
  };
  const [, commands] = loadAll(readFileSync(resolve(__dirname, `../../apps/mobile/e2e/${flow}.yaml`), 'utf8')) as [unknown, Step[]];
  const coldLaunch = checkpoint.startsWith('welcome-');
  const resumes = commands.flatMap((step, position) =>
    (coldLaunch ? typeof step === 'object' && step.launchApp : step === 'launchApp') ? [commands[position + 1]] : []);
  expect(resumes).toHaveLength(coldLaunch ? 1 : 2);
  const readiness = resumes[index];
  if (!readiness) throw new Error('Missing cold-resume readiness check');

  function run(visible: string, transient: 'animation' | 'hierarchy' | null, unavailable = false) {
    let reads = 0;
    let failedOnce = false;
    const observed: string[] = [];
    function read(kind: string) {
      reads++;
      if (unavailable || (!failedOnce && kind === transient)) {
        failedOnce = true;
        throw new Error('XCTest app hierarchy unavailable');
      }
    }
    function replay(steps: Step[]) {
      for (const step of steps) {
        if (typeof step === 'string') throw new Error(`Unexpected resume mutation: ${step}`);
        if (step.retry) {
          expect(step.retry.maxRetries).toBeLessThanOrEqual(2);
          for (let attempt = 0; ; attempt++) {
            try { replay(step.retry.commands); break; }
            catch (error) { if (attempt >= step.retry.maxRetries) throw error; }
          }
        } else if (step.runFlow) {
          read('hierarchy');
          // These scenarios already show an app screen, so Metro reconnection is unnecessary.
          expect(step.runFlow.when.visible).toBe('Development Build');
        } else if (step.waitForAnimationToEnd) {
          read('animation');
        } else if (step.extendedWaitUntil) {
          read('hierarchy');
          const { visible: selector, timeout } = step.extendedWaitUntil;
          expect(selector.optional).not.toBe(true);
          expect(timeout).toBe(checkpoint === 'welcome-login' ? 60000 : 30000);
          if (selector.id !== visible) throw new Error('Wrong resumed screen');
          observed.push(selector.id);
        } else throw new Error('Unexpected resume command');
      }
    }
    return { replay: () => replay([readiness!]), observed, reads: () => reads, failedOnce: () => failedOnce };
  }

  for (const transient of ['animation', 'hierarchy'] as const) {
    const device = run(checkpoint, transient);
    device.replay();
    expect(device.failedOnce()).toBe(true);
    expect(device.observed).toEqual([checkpoint]);
  }
  const unavailable = run(checkpoint, null, true);
  expect(unavailable.replay).toThrow('XCTest app hierarchy unavailable');
  expect(unavailable.reads()).toBeLessThanOrEqual(3);
  const wrongScreen = run('signup-apple', null);
  expect(wrongScreen.replay).toThrow('Wrong resumed screen');
  expect(wrongScreen.observed).toEqual([]);
});

test('every render smoke uses real journey setup, asserts its affected screen and saves a screenshot', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { readFileSync } from 'node:fs';
    import { createRequire } from 'node:module';
    import { renderSmoke } from ${JSON.stringify(modulePath)};
    import { renderCheckpoints, repository } from ${JSON.stringify(resolve(__dirname, '../verify/impact-plan.mjs'))};
    const yaml = createRequire(import.meta.url)('js-yaml');
    const cases = renderCheckpoints.map(([, flow, selector]) => {
      const source = yaml.loadAll(readFileSync(repository + '/apps/mobile/e2e/flows/' + flow + '.yaml', 'utf8'));
      const smoke = renderSmoke(source, selector);
      return { flow, selector, sourceLength: source[1].length, header: smoke[0], commands: smoke[1] };
    });
    process.stdout.write(JSON.stringify(cases));`], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  const cases = JSON.parse(result.stdout) as { flow: string; selector: object | string; sourceLength: number; header: object; commands: unknown[] }[];
  expect(cases.length).toBeGreaterThan(0);
  for (const entry of cases) {
    expect(entry.header).toMatchObject({ appId: 'com.fitsy.mobile' });
    expect(entry.commands.some(command => typeof command === 'object' && command !== null && 'launchApp' in command)).toBe(true);
    expect(entry.commands.slice(-3)).toEqual(['waitForAnimationToEnd', { assertVisible: entry.selector }, { takeScreenshot: 'render' }]);
    expect(entry.commands.length - 3).toBeLessThan(entry.sourceLength);
  }
});

test('missing render checkpoint fails before launching a native device', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {renderSmoke} from ${JSON.stringify(modulePath)};
     renderSmoke([{appId:'com.fitsy.mobile'}, [{launchApp: {}}]], {id:'missing-screen'});`], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Render smoke checkpoint is missing');
});


test.each([
  { args: ['--scope=none'], scope: 'none', flows: [] },
  { args: ['--scope=none', '--flows=-'], scope: 'none', flows: [] },
  { args: ['--scope=none', '--record-video'], scope: 'none', flows: [] },
  { args: ['--scope=flow', '--flows=signin-options', '--record-video'], scope: 'flow', flows: ['signin-options'] },
  { args: ['--scope=flow', '--flows=signin-options,paywall-access,signin-options'], scope: 'flow', flows: ['paywall-access', 'signin-options'] },
  { args: ['--scope=full'], scope: 'full' },
  { args: ['--scope=all'], scope: 'full' },
])('local scripted gate accepts explicit scope and flow list: $args', ({ args, scope, flows }) => {
  const result = spawnSync(process.execPath, [cliPath, ...args, '--plan'], { env: cleanEnv, encoding: 'utf8' });
  expect(result.status).toBe(0);
  const selection = JSON.parse(result.stdout);
  expect(selection.scope).toBe(scope);
  if (flows) expect(selection.flows).toEqual(flows);
  else expect(selection.flows).toEqual(expect.arrayContaining(['signin-options', 'paywall-access', 'onboarding-guided-preview', 'log-meal']));
});

test.each([
  ['--scope=unknown'], ['--scope=flow', '--flows=missing'],
  ['--scope=none', '--flows=signin-options'], ['--scope=full', '--flows=signin-options'],
  ['--scope=flow', '--flows='], ['--scope=smoke', '--flows=signin-options'],
  ['--scope=flow', '--scope=none'], ['--preflight'], ['--flows=../../private'],
  ['--record-video', '--record-video'], ['--record-video=true'],
  ['--no-environment-retry', '--no-environment-retry'], ['--no-environment-retry=true'],
  ['--release-exception=735'], ['--release-exception=745'], ['--release-exception=unknown'],
].map(args => ({ args })))('invalid local scope cannot launch native resources: $args', ({ args }) => {
  const result = spawnSync(process.execPath, [cliPath, ...args, '--plan'], { env: cleanEnv, encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout).status).toBe('fail');
});

test.each([{ GITHUB_ACTIONS: 'true' }, { CI: 'true' }, { FITSY_RUNS: 'ci' }])('local runner rejects CI execution: %j', extra => {
  const result = spawnSync(process.execPath, [cliPath, '--scope=flow', '--flows=signin-options'], {
    env: { ...cleanEnv, ...extra }, encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ status: 'fail', summary: expect.stringContaining('never in CI') });
});

test('none scope completes without native or recording tools or local configuration', () => {
  const result = spawnSync(process.execPath, [cliPath, '--scope=none', '--flows=-', '--record-video'], { env: cleanEnv, encoding: 'utf8' });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ status: 'skipped', required: false, scope: 'none' });
});

test('a consumed environment retry retains the first failure and all required journeys without replay', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { localSelection } from ${JSON.stringify(modulePath)};
    import { withEnvironmentRetry } from ${JSON.stringify(resolve(__dirname, 'failure-policy.mjs'))};
    const ordinary = localSelection(['--scope=full']).selection;
    const selection = localSelection(['--scope=full', '--no-environment-retry']).selection;
    const dir = mkdtempSync(join(tmpdir(), 'fitsy-consumed-retry-'));
    let calls = 0;
    try {
      await assert.rejects(withEnvironmentRetry(async evidence => {
        calls++;
        writeFileSync(join(evidence, 'raw.log'), 'kAXErrorInvalidUIElement');
        throw new Error('kAXErrorInvalidUIElement');
      }, { dir, canRetry: () => selection.environmentRetryAllowed }), /kAXErrorInvalidUIElement/);
      const attempts = JSON.parse(readFileSync(join(dir, 'attempts.json'), 'utf8'));
      assert.deepEqual(selection.flows, ordinary.flows);
      assert.equal(ordinary.environmentRetryAllowed, true);
      assert.equal(selection.environmentRetryAllowed, false);
      assert.equal(calls, 1);
      assert.equal(attempts.length, 1);
      assert.equal(attempts[0].classification, 'environment');
      assert.equal(attempts[0].retry, false);
      assert.equal(readFileSync(join(dir, 'raw.log'), 'utf8'), 'kAXErrorInvalidUIElement');
      assert.equal(existsSync(join(dir, 'attempt-2')), false);
      process.stdout.write(JSON.stringify({ scope: selection.scope, flows: selection.flows, calls }));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  `], { env: cleanEnv, encoding: 'utf8' });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ scope: 'full', calls: 1,
    flows: expect.arrayContaining(['map-search', 'subscription-expired-routing', 'subscription-restore-empty', 'subscription-restore-expired']) });
});

test.each([
  { extra: { EXPO_PUBLIC_API_URL: 'https://api.fitsy.org' }, error: 'refuses production' },
  { extra: { EXPO_PUBLIC_SUPABASE_URL: 'https://zaxkmjqozvmbifiwbxps.supabase.co' }, error: 'Production Supabase is forbidden' },
  { extra: { EXPO_PUBLIC_SUPABASE_ANON_KEY: '' }, error: 'Dev Supabase configuration is required' },
])('local simulator session preserves dev-only target checks: $extra', ({ extra, error }) => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { simulatorSession } from ${JSON.stringify(resolve(__dirname, 'product-flow.mjs'))};
     simulatorSession('54503F5C-8A3C-4699-8401-2E1D32890A24');`], {
    env: { ...cleanEnv, EXPO_PUBLIC_API_URL: 'https://dev.fitsy.org',
      EXPO_PUBLIC_SUPABASE_URL: 'https://dev-fixture.supabase.co', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'fixture-anon-key', ...extra }, encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(error);
});

test.each(['https://dev.fitsy.org', 'https://fitsy-api-git-codex-issue-583-dawits-projects-74b6e00f.vercel.app',
  'https://fitsy-immutable123-dawits-projects-74b6e00f.vercel.app'])
('the real native entrypoint accepts configured nonproduction backend %s', origin => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { environment } from ${JSON.stringify(resolve(__dirname, 'product-flow.mjs'))};
     process.stdout.write(JSON.stringify(environment()));`], {
    env: { ...cleanEnv, EXPO_PUBLIC_API_URL: origin, EXPO_PUBLIC_SUPABASE_URL: 'https://dev-fixture.supabase.co',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'fixture-anon-key' }, encoding: 'utf8',
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout).backend).toBe(origin);
});

test.each([
  ['--scope=none'], ['--scope=flow', '--flows=signin-options'],
  ['--scope=smoke', '--flows=signin-options'],
])('explicit local scope cannot remove mandatory affected coverage: %j', (...args) => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {localSelection} from ${JSON.stringify(modulePath)};
     localSelection(${JSON.stringify(args)}, {simulator:{scope:'flow', flows:['onboarding-guided-preview'], smoke:[]}});`],
  { env: cleanEnv, encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('cannot omit affected journeys');
});
