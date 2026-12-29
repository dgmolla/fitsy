#!/usr/bin/env node
// Local candidate evidence stays mandatory alongside the local simulator scope gate.
import { createHash } from 'node:crypto';
import { hasInteractionAndObservation, parseCapture, projectTrace } from './mcp-capture.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';
import { comparison, isMain, mappedCategories, simulatorContext, simulatorSelection, verificationScriptsOnly, recordedReleaseNumbersOnly, staticLegalPage } from './impact-plan.mjs';
import { backendOrigin } from '../sim/backend-identity.mjs';
import { assertScreenCheck, inspectWalkthrough } from '../sim/screen-guard.mjs';
const yaml = createRequire(import.meta.url)('js-yaml');

export const root = resolve(process.env.FITSY_PRODUCT_ROOT || fileURLToPath(new URL('../..', import.meta.url)));
// Explicit worktree identity must win over a surrounding Git hook's pointers.
// Keep the isolated runner's scratch git config; without it git reads the
// sandbox-denied ~/.gitconfig and every native replay fails before Maestro.
export const repoEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') || key === 'GIT_CONFIG_GLOBAL' || key === 'GIT_CONFIG_NOSYSTEM'));
const git = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', env: repoEnv() }).trim();
export const digest = value => createHash('sha256').update(value).digest('hex');
export const baseline = ['cold-start-welcome', 'signin-options'];
const rules = [
  // Include the screens/routes that apply entitlement guards, not just their helpers.
  ['billing', /^(apps\/mobile\/(.*(payment|paywall|Paywall|purchase|Purchase|entitlement|Entitlement|resubscribe|trial|teaserGate|LockedUnlock)|app\/(welcome\/notification|_layout|index|\(tabs\)\/|restaurant\/|auth\/reviewer)|lib\/(reviewAccess|authClient))|apps\/api\/(app\/api\/(revenuecat|subscriptions|restaurants)|lib\/subscription|services\/revenuecat))/],
  ['notifications', /^(apps\/mobile\/.*([Nn]otification|push)|apps\/api\/.*([Nn]otification|push-token|launchPush|trialReminder))/],
  ['auth', /^(apps\/mobile\/(app\/auth|lib\/.*([Aa]uth|[Ss]ession|supabase))|apps\/api\/(app\/api\/auth|lib\/auth))/],
  ['onboarding', /^apps\/mobile\/(app\/welcome\/|components\/Welcome|lib\/(onboarding|macroCalculator))/],
  ['discovery', /^(apps\/mobile\/app\/\(tabs\)|apps\/mobile\/app\/restaurant|apps\/api\/app\/api\/(restaurants|search|user)|packages\/shared\/src\/)/],
];
// The health response serves deployment monitors and is verified over HTTP.
const serviceHealthPath = path => /^apps\/api\/(?:app\/api\/health\/(?:route|deep)(?:\.test)?\.ts|lib\/dependencyHealth\.ts|services\/emailService(?:\.test)?\.ts)$/.test(path);

export function publicConfigIdentity(cwd = root, env = process.env) {
  const file = resolve(cwd, 'apps/mobile/.env.development.local');
  const effective = { ...(existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}), ...env };
  const entries = Object.entries(effective).filter(([key]) => key.startsWith('EXPO_PUBLIC_'))
    .sort(([a], [b]) => a.localeCompare(b));
  return { configHash: digest(JSON.stringify(entries)),
    publicConfig: Object.fromEntries(entries.map(([key, value]) => [key, digest(value)])) };
}

export function changedPublicConfigKeys(previous, current) {
  if (!previous || previous.configHash === current.configHash) return [];
  if (!previous.publicConfig) return ['<unknown>'];
  const changed = [...new Set([...Object.keys(previous.publicConfig), ...Object.keys(current.publicConfig)])]
    .filter(key => previous.publicConfig[key] !== current.publicConfig[key]).sort();
  return changed.length ? changed : ['<unknown>'];
}

export function buildPublicConfigAcceptance(previous, current, retained = null) {
  return { keys: [...new Set([
    ...(previous?.publicConfigAcceptance?.keys || []),
    ...(retained?.publicConfigAcceptance?.keys || []),
    ...changedPublicConfigKeys(previous, current),
  ])].sort() };
}

export function requiredPublicConfigKeys(report, build, current) {
  const accepted = report?.result === 'pass' && report.evidenceMode === 'final-candidate' &&
    report.publicConfigAcceptance?.verifiedConfigHash === current.configHash;
  const matchingArtifact = typeof report?.appHash === 'string' && report.appHash === build?.appHash;
  const servedConfig = build?.buildMode === 'owned-metro-test-store';
  const buildAccepted = (servedConfig || build?.configHash === current.configHash) && matchingArtifact &&
    (build.publicConfigAcceptance?.keys || []).every(key => report.publicConfigAcceptance?.keys?.includes(key));
  if (accepted && buildAccepted)
    return [];
  return [...new Set([
    ...(report?.publicConfigAcceptance?.keys || []),
    ...(build?.publicConfigAcceptance?.keys || []),
    ...changedPublicConfigKeys(report, current),
    ...changedPublicConfigKeys(build, current),
    ...(accepted && !matchingArtifact && build?.configHash === current.configHash ? ['<unknown>'] : []),
  ])].sort();
}

export function impact(paths, configKeys = [], options = {}) {
  const cwd = options.cwd || root, env = options.env || process.env;
  const simulator = simulatorSelection(paths, { ...options, cwd, env, configKeys });
  const source = paths.filter(p => !/\.md$/.test(p) &&
    !verificationScriptsOnly(p, options.comparison, cwd, env) && !recordedReleaseNumbersOnly(p, options.comparison, cwd, env) &&
    !staticLegalPage(p) &&
    !/(?:\.test\.|\.spec\.|__tests__\/|__mocks__\/)/.test(p));
  const affected = source.filter(p => /^(apps\/mobile\/|packages\/shared\/|apps\/api\/(app\/api\/|lib\/|services\/|[^/]+$)|prisma\/|package(-lock)?\.json$)/.test(p) && !serviceHealthPath(p));
  const categories = new Set();
  for (const path of affected) {
    const mapped = mappedCategories(path);
    if (mapped && simulator.scope !== 'full') { for (const category of mapped) categories.add(category); continue; }
    const direct = /^apps\/mobile\/e2e\/flows\/([a-z0-9-]+)\.yaml$/.exec(path);
    if (direct) {
      try {
        const config = yaml.load(readFileSync(resolve(cwd, path), 'utf8').split(/^---\s*$/m)[0]);
        const tags = (config.tags || []).filter(tag => ['billing', 'notifications', 'auth', 'onboarding', 'discovery', 'changed-journey'].includes(tag));
        for (const category of tags.length ? tags : ['changed-journey']) categories.add(category);
      } catch { categories.add('changed-journey'); } // Deleted/malformed flows retain conservative coverage.
      continue;
    }
    // Shared trial timing changes affect offer presentation and native jobs,
    // even when no mobile caller changes in the same diff.
    if (path === 'packages/shared/src/contracts/trialPolicy.ts')
      for (const category of ['billing', 'notifications', 'onboarding']) categories.add(category);
    const matched = rules.filter(([, pattern]) => pattern.test(path));
    for (const [category] of matched) categories.add(category);
    // Unknown client/config/schema changes need a changed-journey charter too.
    if (!matched.length) categories.add('changed-journey');
  }
  for (const key of configKeys) {
    if (key === '<unknown>') for (const category of ['billing', 'notifications', 'auth', 'onboarding', 'discovery', 'changed-journey'])
      categories.add(category);
    else if (/REVENUECAT|STORE|PURCHASE|PAYWALL/i.test(key)) categories.add('billing');
    else if (/SUPABASE|AUTH|GOOGLE_.*CLIENT_ID/i.test(key)) categories.add('auth');
    else if (/PUSH|NOTIFICATION/i.test(key)) categories.add('notifications');
    else categories.add('changed-journey');
  }
  return { required: simulator.required,
    paths: [...affected, ...configKeys.map(key => `public-env:${key}`)], categories: simulator.acceptanceCategories || [...categories].sort(),
    baseline: simulator.flows.filter(name => baseline.includes(name)), flows: simulator.flows, simulator };
}

export function candidatePlan(configKeys = [], base = (process.env.CI || ['local', 'ci'].includes(process.env.FITSY_RUNS))
  ? process.env.FITSY_DIFF_BASE : undefined, cwd = root) {
  return impact(changedPaths(base, cwd), configKeys, { cwd, ...simulatorContext(process.env),
    comparison: comparison({ cwd, base }) });
}

// Explicit additions may broaden acceptance, but cannot omit planned journeys.
export function selectedFlows(plan, additional = []) {
  insist(Array.isArray(plan.flows), 'Missing affected-flow acceptance plan');
  insist(plan.flows?.length || !plan.required, 'Required simulator scope has no maintained flows');
  insist(additional.every(name => /^[a-z0-9-]+$/.test(name)), 'Invalid flow name');
  return [...new Set([...(plan.flows || []), ...additional])].sort();
}

// The same live owner/source admission serves execution and final publication.
// Report metadata is never authority to omit a selected journey.
export async function acceptanceExceptions(plan, approvalId, cwd = root, execute) {
  if (!approvalId) return [];
  const { releaseExceptions } = await import('../sim/journey-fixtures.mjs');
  const names = selectedFlows(plan);
  const catalog = Object.fromEntries(names.map(name => [name,
    yaml.loadAll(readFileSync(resolve(cwd, `apps/mobile/e2e/flows/${name}.yaml`), 'utf8'))[0]]));
  return releaseExceptions(names, catalog, approvalId, execute);
}

export async function validateAcceptance(report, plan, hash, directory, now = Date.now(), cwd = root,
  nativeHash = null, mode = 'final-candidate', executeAuthority) {
  const exceptions = await acceptanceExceptions(plan, report.releaseExceptionId, cwd, executeAuthority);
  const fixtureConfigurations = {};
  for (const flow of report.flows || []) {
    if (!flow.identity) continue;
    insist(/^[a-z0-9-]+$/.test(flow.name) && flow.source === `apps/mobile/e2e/flows/${flow.name}.yaml`, 'invalid flow source');
    const { journeyFixture, withFixtureEnvironment } = await import('../sim/journey-fixtures.mjs');
    const header = yaml.loadAll(readFileSync(resolve(cwd, flow.source), 'utf8'))[0];
    fixtureConfigurations[flow.name] = await withFixtureEnvironment(journeyFixture(header), () => publicConfigIdentity(cwd).configHash);
  }
  return validate(report, plan, hash, directory, now, cwd, nativeHash, mode, exceptions, fixtureConfigurations);
}

export function isSuccessfulCommand(entry) {
  if (entry.metadata?.status === 'COMPLETED') return true;
  const status = entry.metadata?.status;
  if (status !== 'SKIPPED' && status !== 'WARNED') return false;
  const commands = Object.entries(entry.command || {});
  if (commands.length !== 1) return false;
  const [name, command] = commands[0];
  // An absent optional element is WARNED by Maestro 2.3, never a required failure.
  if (command?.optional === true) return true;
  const condition = command?.condition;
  // Maestro skips an entire conditional runFlow when its condition is unmet.
  return status === 'SKIPPED' && name === 'runFlowCommand' && condition !== null &&
    typeof condition === 'object' && !Array.isArray(condition) &&
    ['visible', 'notVisible', 'platform', 'scriptCondition'].some(key => condition[key] != null);
}

export function assertFlowCommands(source, commands, name) {
  const [config, steps] = yaml.loadAll(source.toString());
  insist(config?.appId === 'com.fitsy.mobile' && Array.isArray(steps), `invalid maintained flow: ${name}`);
  const minimum = list => list.reduce((count, step) => {
    if (!step || typeof step !== 'object') return count;
    const assertion = step.assertVisible ?? step.assertNotVisible ?? step.assertTrue ?? step.extendedWaitUntil;
    if (assertion !== undefined && assertion?.optional !== true) count++;
    if (step.retry?.commands) count += minimum(step.retry.commands);
    if (step.runFlow?.commands && !step.runFlow.when) count += minimum(step.runFlow.commands);
    return count;
  }, 0);
  insist(Array.isArray(commands) && commands.length > 0, 'empty command report');
  const applied = commands.find(c => c.command?.applyConfigurationCommand)?.command.applyConfigurationCommand.config;
  insist(applied?.appId === 'com.fitsy.mobile' && (!applied.name || applied.name === name), 'wrong app/flow in command report');
  const assertions = commands.filter(c => c.command?.assertConditionCommand && !c.command.assertConditionCommand.optional);
  insist(assertions.length >= Math.max(1, minimum(steps)) && assertions.every(c => c.metadata?.status === 'COMPLETED'), `missing/skipped/failed assertions: ${name}`);
  insist(!commands.some(c => c.metadata?.status === 'FAILED'), `failed command: ${name}`);
  insist(commands.every(isSuccessfulCommand), `incomplete required command: ${name}`);
  return assertions;
}

export function changedPaths(base, cwd = root) {
  // Explicit CI base avoids origin/main...HEAD becoming empty after merge.
  const revision = base || git(['merge-base', 'origin/main', 'HEAD'], cwd);
  const paths = [...new Set([
    ...git(['diff', '--name-only', '--no-renames', revision, 'HEAD'], cwd).split('\n'),
    ...git(['diff', '--name-only', 'HEAD'], cwd).split('\n'),
    ...git(['ls-files', '--others', '--exclude-standard'], cwd).split('\n'),
  ].filter(Boolean))];
  return paths;
}

// #999: code the native flows never run must not void an in-flight run when it merges to main: release, on-call, delivery,
// GitHub, data-pipeline, content, metrics, cost, reel, PostHog, secret-wrapper, scaffolding and security tooling.
// The sim harness, planner, fixtures and what they import (env-manifest, the external config check) stay in the hash,
// so evidence is still bound to everything a run can depend on.
export const unrelatedToolingPath = path =>
  /^scripts\/(?:oncall|delivery|github|eval|eval-v2|pipeline-v2|maintenance|perf|content|metrics|cost|reels|posthog|secrets|gen|security|cache)\//.test(path)
  || /^scripts\/deploy\/(?!env-manifest\.)/.test(path)
  || /^scripts\/dev\/(?!check-external-config\.mjs$|write-local-env\.sh$)/.test(path)
  || /^scripts\/[^/]+\.(?:ts|py)$/.test(path);

export function inputHash(cwd = root, mobileOnly = false) {
  // Working contents matter; a report remains reusable after an evidence-only commit.
  const paths = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd).split('\0')
    .filter(p => p && p !== 'apps/mobile/eas.json' && !p.startsWith('.evidence/') && !p.endsWith('.md'))
    .filter(p => mobileOnly === true || mobileOnly === 'js' || !unrelatedToolingPath(p))
    .filter(p => mobileOnly === true || !/(?:\.test\.|\.spec\.|__tests__\/|__mocks__\/|^scripts\/review\/)/.test(p))
    .filter(p => mobileOnly === 'js'
      ? /^(apps\/mobile\/(?!e2e\/|ios\/|android\/)|packages\/shared\/|package(-lock)?\.json$)/.test(p) && !/(?:\.test\.|\.spec\.|__tests__\/)/.test(p)
      : !mobileOnly || /^(apps\/mobile\/(?!e2e\/)|packages\/shared\/|package(-lock)?\.json$)/.test(p));
  const hash = createHash('sha256');
  for (const path of [...new Set(paths)].sort()) {
    hash.update(path + '\0');
    const file = resolve(cwd, path);
    hash.update(existsSync(file) ? readFileSync(file) : '<deleted>');
    hash.update('\0');
  }
  return hash.digest('hex');
}

const insist = (condition, message) => { if (!condition) throw new Error(message); };
export function artifactPath(file, directory) {
  insist(typeof file === 'string' && file.length > 0, 'missing artifact path');
  const absolute = realpathSync(resolve(directory, file));
  insist(absolute.startsWith(realpathSync(directory) + sep), 'artifact escapes evidence directory');
  return absolute;
}
export function artifact(file, directory) {
  return readFileSync(artifactPath(file, directory));
}

// Original observations remain immutable. Only a verified, complete transition
// may nominate the live restored caller that checkBundle must still inspect.
export function walkthroughState(report, directory, now = Date.now()) {
  insist(!report.walkthroughPending, 'walkthrough fixture transition is unfinished');
  const sessions = new Map();
  let metro = report.metro, completedAt = Date.parse(report.startedAt);
  for (const entry of report.walkthroughSessions || []) {
    const bytes = artifact(entry.receipt, directory);
    insist(digest(bytes) === entry.sha256, 'changed walkthrough fixture receipt');
    const session = JSON.parse(bytes);
    insist(session.version === 1 && session.state === 'complete' && entry.category === session.category && !sessions.has(session.category),
      'duplicate or invalid walkthrough fixture category');
    for (const field of ['inputHash', 'jsHash', 'appHash', 'simulator', 'os', 'backendRevision', 'backendDeployment', 'storeMode'])
      insist(session[field] === report[field], `walkthrough ${field} differs from the accepted run`);
    insist(session.nativeHash === (report.nativeIdentity?.hash || report.nativeSourceHash), 'walkthrough native identity changed');
    insist(JSON.stringify(session.callerBefore) === JSON.stringify(metro), 'walkthrough Metro transition chain changed');
    const flow = session.flow && report.flows.find(item => item.name === session.flow);
    insist(!session.flow || flow?.identity, 'walkthrough fixture needs an executed journey');
    let fixture = { fixture: 'default', configHash: report.configHash };
    if (flow) {
      const identity = artifact(flow.identity, directory);
      insist(digest(identity) === flow.identityHash, 'changed walkthrough journey identity');
      fixture = JSON.parse(identity);
    }
    insist(session.fixture === fixture.fixture && session.configHash === fixture.configHash,
      'walkthrough fixture configuration changed');
    const times = ['startedAt', 'readyAt', 'completedAt', 'restoredAt'].map(key => Date.parse(session[key]));
    insist(times.every(Number.isFinite) && times[0] >= completedAt && times.every((time, i) => !i || time >= times[i - 1]) &&
      times.at(-1) <= now, 'invalid walkthrough transition timestamps');
    for (const [server, config, bundle] of [[session.metro, session.configHash, session.bundleHash],
      [session.restoredMetro, report.configHash, report.bundleHash]]) {
      insist(Number.isInteger(server?.pid) && server.pid > 0 && server.processIdentity?.trim() &&
        server.root === report.metro.root && server.route === report.metro.route && server.port === report.metro.port &&
        server.jsHash === report.jsHash && server.configHash === config && server.bundleHash === bundle &&
        /^[a-f0-9]{64}$/.test(bundle), 'invalid walkthrough Metro/configuration/bundle identity');
    }
    const trace = artifact(session.trace, directory);
    insist(digest(trace) === session.traceHash, 'changed walkthrough session trace');
    const events = trace.toString().trim().split('\n').map(line => JSON.parse(line));
    insist(events.length && events.every(event => Date.parse(event.at) >= times[1] && Date.parse(event.at) <= times[2]),
      'walkthrough events fall outside their fixture session');
    insist(JSON.stringify(entry.artifacts) === JSON.stringify([
      session.attachmentBefore, session.attachmentAfter, session.captureReceipt, session.attachmentCloseout,
      ...(report.walkthroughProtocol === 2 ? [session.mcpCapture] : [])]),
    'walkthrough publication omits fixture evidence');
    if (report.walkthroughProtocol === 2) {
      // #888: the trace must be exactly the projection of a hash-chained,
      // nonce-bound capture written by the capture tooling, never hand-written.
      const capture = artifact(session.mcpCapture, directory);
      insist(digest(capture) === session.mcpCaptureHash, 'changed walkthrough MCP capture');
      insist(projectTrace(parseCapture(capture, { nonce: session.captureNonce })) === trace.toString(),
        'walkthrough trace is not the projection of its captured MCP session');
    }
    for (const field of ['attachmentBefore', 'attachmentAfter']) {
      const bytes = artifact(session[field], directory);
      insist(digest(bytes) === session[`${field}Hash`] && JSON.parse(bytes).udid === report.simulator,
        `missing or changed walkthrough ${field}`);
    }
    for (const field of ['captureReceipt', 'attachmentCloseout']) {
      const bytes = artifact(session[field], directory);
      insist(digest(bytes) === session[`${field}Hash`], `changed walkthrough ${field}`);
      const values = field === 'captureReceipt' ? bytes.toString().trim().split('\n').filter(Boolean).map(JSON.parse) : [JSON.parse(bytes)];
      insist(values.length && values.every(value => value.udid === report.simulator && (field === 'captureReceipt'
        ? value.preferredScreenCaptureFormat === 'screenshots' : value.generated?.videos === 0 && value.deleted?.length === 0)),
      `invalid walkthrough ${field}`);
    }
    if (session.fixture === 'entitled-dev')
      insist(session.entitlement?.sandbox === true && session.entitlement.storeMode === report.storeMode &&
        /^[a-f0-9]{64}$/.test(session.entitlement.accountHash) && Date.parse(session.entitlement.expiresAt) > times[2] &&
        Date.parse(session.entitlement.verifiedAt) >= times[0] && Date.parse(session.entitlement.verifiedAt) <= times[1],
      'walkthrough entitlement was not active throughout the observation');
    if (session.category === 'billing' && session.fixture === 'default')
      insist(session.entitlement?.fixture === 'empty-store' && session.entitlement.sandbox === true &&
        session.entitlement.storeMode === report.storeMode && /^[a-f0-9]{64}$/.test(session.entitlement.accountHash) &&
        Date.parse(session.entitlement.verifiedAt) >= times[0] && Date.parse(session.entitlement.verifiedAt) <= times[1],
      'free billing walkthrough lacks a verified empty store');
    sessions.set(session.category, session);
    metro = session.restoredMetro; completedAt = times.at(-1);
  }
  return { metro, sessions };
}
export function isPlayableVideo(file) {
  let probe;
  try {
    probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
      'stream=codec_type,codec_name,duration:format=duration', '-of', 'json', file],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('ffprobe is required to validate product-flow video');
    return false;
  }
  const hasDuration = probe.streams?.some(stream => stream.codec_type === 'video' && stream.codec_name &&
    (Number(stream.duration) > 0 || Number(probe.format?.duration) > 0)) === true;
  if (!hasDuration) return false;
  try {
    // Decode one frame, not the recording. A metadata-only MP4 can pass ffprobe.
    const decoded = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-xerror', '-i', file,
      '-map', '0:v:0', '-frames:v', '1', '-f', 'framecrc', 'pipe:1'],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    return /^\d+,\s*\d+,\s*\d+,\s*\d+,\s*\d+,\s*0x[\da-f]+$/im.test(decoded);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('ffmpeg is required to validate product-flow video');
    return false;
  }
}

// #773/#794: inputHash is a whole-tree hash, so an unrelated commit merged
// into main after collection (e.g. a tooling-only PR) invalidates every
// report, even when nothing journey-relevant changed. Reuse is safe only
// when the collected tree was clean, the current tree is clean, and the
// entire committed difference since collection both exists and classifies
// as simulator scope 'none' - i.e. the same routing an ordinary PR gets,
// run against the base-update delta instead of the PR's own diff. Any
// genuinely new local/PR change, not just a base update, fails this and
// falls through to the existing strict check.
export function baseUpdateDeltaIsSafe(report, cwd = root) {
  if (report.cleanAtCollection !== true || typeof report.headAtCollection !== 'string' || !report.headAtCollection) return false;
  if (report.configHash !== publicConfigIdentity(cwd).configHash) return false;
  try { if (git(['status', '--porcelain'], cwd)) return false; } catch { return false; }
  let currentHead;
  try { currentHead = git(['rev-parse', 'HEAD'], cwd); } catch { return false; }
  if (currentHead === report.headAtCollection) return false;
  try { git(['merge-base', '--is-ancestor', report.headAtCollection, currentHead], cwd); } catch { return false; }
  let files;
  try { files = git(['diff', '--name-only', '--no-renames', '-z', report.headAtCollection, currentHead], cwd).split('\0').filter(Boolean); }
  catch { return false; }
  if (!files.length) return false;
  return simulatorSelection(files, { cwd }).scope === 'none';
}

export function validate(report, plan, hash, directory, now = Date.now(), cwd = root, nativeHash = null,
  mode = 'final-candidate', verifiedExceptions = [], fixtureConfigurations = {}) {
  insist(report.version === 1, 'missing report version');
  insist(report.inputHash === hash || baseUpdateDeltaIsSafe(report, cwd), 'missing or stale source/test identity');
  insist(['development', 'final-candidate', 'requested-video'].includes(mode) && report.evidenceMode === mode,
    `Expected ${mode} evidence; development or requested-video proof cannot satisfy final publication`);
  const time = Date.parse(report.finishedAt);
  insist(Number.isFinite(time) && time <= now && now - time <= 24 * 3600_000, 'evidence expired or invalid timestamp');
  insist(report.result === 'pass', 'product flow did not pass');
  insist(JSON.stringify(report.exceptions || []) === JSON.stringify(verifiedExceptions),
    'release exceptions do not match current owner/source admission');
  const excepted = new Set(verifiedExceptions.map(item => item.flow));
  for (const field of ['appHash', 'bundleHash', 'backendRevision', 'simulator', 'os', 'storeMode', 'fixture', 'maestroVersion']) {
    insist(typeof report[field] === 'string' && report[field].trim() && !/^(unknown|none|n\/a)$/i.test(report[field]), `missing ${field}`);
  }
  insist(Boolean(report.nativeIdentity?.hash || report.nativeSourceHash), 'missing native binary identity');
  if (report.nativeIdentity) insist(typeof report.jsHash === 'string' && report.jsHash.length === 64,
    'missing JavaScript identity');
  if (nativeHash) insist((report.nativeIdentity?.hash || report.nativeSourceHash) === nativeHash, 'native build was not produced from these inputs');
  insist(!plan.categories.includes('billing') || report.storeMode !== 'unconfigured', 'billing requires a configured store');
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(report.backend)) backendOrigin(report.backend);
  insist(Array.isArray(report.flows) && report.flows.length > 0, 'no flows executed');
  insist(report.videoRequested === undefined || typeof report.videoRequested === 'boolean', 'invalid recording selection');
  const videoRequested = report.videoRequested ?? report.flows.every(flow => Boolean(flow.video && flow.videoHash));
  insist(mode !== 'requested-video' || videoRequested, 'requested-video proof requires a complete recording');
  const covered = new Set();
  const names = new Set();
  for (const flow of report.flows) {
    insist(!excepted.has(flow.name), 'an excepted journey cannot also be reported passed');
    insist(!names.has(flow.name), 'duplicate flow result'); names.add(flow.name);
    insist(/^apps\/mobile\/e2e\/flows\/[a-z0-9-]+\.yaml$/.test(flow.source), 'invalid flow source');
    const source = readFileSync(resolve(cwd, flow.source));
    insist(digest(source) === flow.sourceHash, `changed flow source: ${flow.name}`);
    const config = yaml.load(source.toString().split(/^---\s*$/m)[0]);
    insist((config.name || flow.source.split('/').at(-1).replace('.yaml', '')) === flow.name, 'flow identity mismatch');
    const fixtures = (config.tags || []).filter(tag => tag.startsWith('fixture:'));
    const stores = (config.tags || []).filter(tag => tag.startsWith('store:')).map(tag => tag.slice(6));
    if (fixtures.length || flow.identity || flow.identityHash) {
      insist(flow.identity && flow.identityHash, `missing journey fixture identity: ${flow.name}`);
      const identityBytes = artifact(flow.identity, directory);
      insist(digest(identityBytes) === flow.identityHash, `changed journey fixture identity: ${flow.name}`);
      const identity = JSON.parse(identityBytes.toString());
      insist(identity.version === 1 && fixtures.length <= 1 &&
        identity.fixture === (fixtures[0]?.slice(8) || 'default') && identity.storeMode === report.storeMode &&
        (!stores.length || stores.includes(identity.storeMode)), `wrong fixture or store: ${flow.name}`);
      for (const field of ['inputHash', 'jsHash', 'appHash', 'simulator', 'os', 'backendRevision', 'backendDeployment'])
        insist(identity[field] === report[field], `journey ${field} differs from the accepted run: ${flow.name}`);
      insist(identity.configHash === fixtureConfigurations[flow.name], `wrong fixture configuration: ${flow.name}`);
      insist(identity.nativeHash === (report.nativeIdentity?.hash || report.nativeSourceHash) &&
        /^[a-f0-9]{64}$/.test(identity.configHash) && /^[a-f0-9]{64}$/.test(identity.bundleHash) &&
        identity.initialBundleHash === identity.bundleHash,
      `missing native/configuration/bundle fixture proof: ${flow.name}`);
    }
    const data = artifact(flow.commands, directory);
    insist(digest(data) === flow.sha256, `changed command artifact: ${flow.name}`);
    const commands = JSON.parse(data.toString());
    const assertions = assertFlowCommands(source, commands, flow.name);
    const screen = artifact(flow.screenshot, directory);
    insist(digest(screen) === flow.screenshotHash && screen.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), `missing/changed/non-PNG screenshot: ${flow.name}`);
    assertScreenCheck(flow.screenCheck, screen, source);
    const capture = artifact(flow.captureReceipt, directory);
    insist(digest(capture) === flow.captureReceiptHash, `changed XCTest capture receipt: ${flow.name}`);
    const captures = capture.toString().trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    insist(captures.length > 0 && captures.every(item => item.udid === report.simulator && item.preferredScreenCaptureFormat === 'screenshots'),
      `missing screenshots-only XCTest launch proof: ${flow.name}`);
    if (mode === 'final-candidate')
      insist(flow.attachmentCloseout && flow.attachmentCloseoutHash, `missing XCTest attachment closeout: ${flow.name}`);
    if (flow.attachmentCloseout || flow.attachmentCloseoutHash) {
      insist(flow.attachmentCloseout && flow.attachmentCloseoutHash, `incomplete XCTest attachment closeout: ${flow.name}`);
      const closeout = artifact(flow.attachmentCloseout, directory);
      insist(digest(closeout) === flow.attachmentCloseoutHash, `changed XCTest attachment closeout: ${flow.name}`);
      const receipt = JSON.parse(closeout.toString());
      insist(receipt.udid === report.simulator && receipt.generated?.videos === 0 && receipt.deleted?.length === 0,
        `unexpected XCTest recording: ${flow.name}`);
    }
    if (!videoRequested) insist(!flow.video && !flow.videoHash, `Unrequested video claim: ${flow.name}`);
    else {
      insist(flow.video && flow.videoHash, `missing/changed/empty video: ${flow.name}`);
      let video;
      try { video = artifact(flow.video, directory); }
      catch { throw new Error(`missing/changed/empty video: ${flow.name}`); }
      insist(video.length > 0 && digest(video) === flow.videoHash, `missing/changed/empty video: ${flow.name}`);
      insist(isPlayableVideo(artifactPath(flow.video, directory)), `unplayable video: ${flow.name}`);
    }
    if (assertions.length >= 2) {
      // Startup/navigation assertions cannot establish purchase or notification
      // behavior, even if an edited baseline acquires a broad category tag.
      const baselineTags = flow.name === 'cold-start-welcome' ? ['onboarding', 'changed-journey']
        : flow.name === 'signin-options' ? ['auth', 'changed-journey'] : null;
      for (const tag of config.tags || []) if (!baselineTags || baselineTags.includes(tag)) covered.add(tag);
    }
  }
  for (const name of selectedFlows(plan))
    insist(excepted.has(name) || names.has(name), `missing affected flow: ${name}`);
  // A completed configuration acceptance remains part of the retained proof
  // even when that configuration no longer requires a new run.
  const acceptedCategories = typeof report.publicConfigAcceptance?.verifiedConfigHash === 'string' &&
    report.publicConfigAcceptance.verifiedConfigHash === report.configHash
    ? impact([], report.publicConfigAcceptance.keys || []).categories : [];
  const observations = report.exploration || [];
  insist(Array.isArray(observations) && new Set(observations.map(item => item?.category)).size === observations.length,
    'duplicate or invalid walkthrough categories');
  const walkthroughs = walkthroughState(report, directory, time).sessions;
  insist(!report.walkthroughProtocol || report.walkthroughProtocol === 2, 'unknown or superseded walkthrough fixture protocol (hand-captured protocol 1 is no longer accepted)');
  insist([...walkthroughs.keys()].every(category => observations.some(item => item.category === category)),
    'walkthrough fixture session has no verified observation');
  // Reusing a larger completed report retains its observations too. Validate
  // every retained charter even when the current plan requires fewer flows.
  // #889: an explicit, reasoned waiver (plan.waivedWalkthrough, set by
  // applyBillingPersonaSkip) drops the walkthrough *requirement* (current
  // plan and retained config acceptance); any observation actually present in
  // the report is still fully validated, and the billing-store check above
  // keeps using the real plan.categories.
  const walkthroughCategories = plan.waivedWalkthrough ? [] : plan.categories;
  for (const category of new Set([...walkthroughCategories, ...(plan.waivedWalkthrough ? [] : acceptedCategories),
    ...observations.map(observation => observation?.category)])) {
    insist(covered.has(category), `no deterministic coverage for ${category}`);
    const observation = report.exploration?.find(o => o.category === category);
    insist(observation?.result === 'pass' && observation.expected?.trim() && observation.observed?.trim(), `missing walkthrough outcome: ${category}`);
    insist(observation.branches?.includes('primary') && observation.branches?.includes('recovery'), `walkthrough needs primary and recovery: ${category}`);
    const trace = artifact(observation.trace, directory);
    insist(digest(trace) === observation.sha256, `changed walkthrough trace: ${category}`);
    if (report.walkthroughProtocol === 2) {
      const session = walkthroughs.get(category);
      insist(session?.trace === observation.trace && session.traceHash === observation.sha256 &&
        (!observation.flow || session.flow === observation.flow), `missing or mismatched walkthrough fixture session: ${category}`);
    }
    const events = trace.toString().trim().split('\n').map(line => JSON.parse(line));
    const observationSource = observation.flow && report.flows.find(flow => flow.name === observation.flow)?.source;
    insist(!observation.flow || observationSource, 'walkthrough expired-screen exception requires an executed maintained flow');
    inspectWalkthrough(events, observationSource ? readFileSync(resolve(cwd, observationSource)) : '');
    insist(events.every(e => Date.parse(e.at) >= Date.parse(report.startedAt) && Date.parse(e.at) <= time && !e.result?.isError && e.result?.content?.length), `invalid/failed/stale walkthrough events: ${category}`);
    const maestro = report.walkthroughProtocol === 2 ? hasInteractionAndObservation(events) :
      events.some(e => ['tap_on', 'input_text', 'back', 'launch_app'].includes(e.command?.name)) &&
      events.some(e => e.command?.name === 'inspect_view_hierarchy');
    // Preserve existing source-bound traces while new walkthroughs use Maestro MCP.
    const legacy = events.some(e => /mobile_(click|swipe|type|press|launch|open)/.test(e.command?.name)) &&
      events.some(e => e.command?.name === 'mobile_list_elements_on_screen');
    insist(maestro || legacy, `walkthrough needs actual interactions and screen observations: ${category}`);
  }
  return { status: 'pass', summary: `${report.flows.length} flows and ${walkthroughCategories.length} changed-journey walkthroughs verified${plan.waivedWalkthrough ? ' (walkthrough waived)' : ''}` +
    (excepted.size ? `; ${excepted.size} explicitly excepted, not passed` : '') };
}

if (isMain(import.meta.url)) {
  try {
    insist(!process.env.CI || process.env.FITSY_DIFF_BASE, 'CI must supply the candidate diff base');
    const args = process.argv.slice(2), approvals = args.filter(arg => arg.startsWith('--release-exception='));
    insist(approvals.length <= 1 && args.every(arg => arg === '--plan' || arg.startsWith('--release-exception=')) &&
      (!approvals.length || args.includes('--plan')), 'Usage: product-flow.mjs [--plan [--release-exception=6716597294]]');
    const reportFile = resolve(root, '.evidence/product-flow/report.json');
    const buildFile = resolve(root, '.evidence/product-build/receipt.json');
    const previous = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : null;
    const build = existsSync(buildFile) ? JSON.parse(readFileSync(buildFile, 'utf8')) : null;
    const configKeys = requiredPublicConfigKeys(previous, build, publicConfigIdentity());
    const plan = candidatePlan(configKeys, process.env.CI ? process.env.FITSY_DIFF_BASE : undefined);
    if (process.argv.includes('--plan')) {
      const exceptions = await acceptanceExceptions(plan, approvals[0]?.slice('--release-exception='.length));
      console.log(JSON.stringify({ ...plan, inputHash: inputHash(), exceptions }));
    } else if (!plan.required) {
      console.log(JSON.stringify({ name: 'product-flow', status: 'pass', applicability: 'not_applicable', summary: 'no mobile-facing product changes', fix: '' }));
    } else {
      const report = JSON.parse(readFileSync(reportFile, 'utf8'));
      const result = await validateAcceptance(report, plan, inputHash(), resolve(reportFile, '..'));
      execFileSync(process.execPath, ['--env-file=apps/mobile/.env.development.local', 'scripts/sim/product-flow.mjs', 'check'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
      console.log(JSON.stringify({ name: 'product-flow', ...result, fix: '' }));
    }
  } catch (error) {
    console.log(JSON.stringify({ name: 'product-flow', status: 'fail', summary: error.message, fix: 'run the identified simulator build, required Maestro scenarios, and changed-journey walkthrough; regenerate product-flow evidence' }));
    process.exitCode = 1;
  }
}
