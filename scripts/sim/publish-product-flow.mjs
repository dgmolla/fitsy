#!/usr/bin/env node
// Publish an exact-head local verdict; no simulator or credential executes in CI.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, statSync, lstatSync, createReadStream, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { root, inputHash, impact, changedPaths, validateAcceptance, baseline, repoEnv, publicConfigIdentity, requiredPublicConfigKeys, selectedFlows } from '../verify/product-flow.mjs';
import { journeyFixture } from './journey-fixtures.mjs';
import { assertBundleOrigin } from './backend-identity.mjs';
import { validateMediaReceipt } from '../verify/media-integration.mjs';
import { publicationArtifacts, redactSecrets } from './publication-artifacts.mjs';
import { readPreviousReportForReuse } from './evidence-mode.mjs';
import { resolveSelection, selectionFromReport } from './run-selection.mjs';
import { comparison, isMain, simulatorContext } from '../verify/impact-plan.mjs';
const yaml = createRequire(import.meta.url)('js-yaml');
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', env: repoEnv(), maxBuffer: 16 * 1024 * 1024, ...opts })?.trim() || '';
const assert = (ok, why) => { if (!ok) throw new Error(why); };
async function fileDigest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function archivedDigest(archive, file) {
  return new Promise((resolveDigest, reject) => {
    const hash = createHash('sha256');
    const child = spawn('tar', ['-xOf', archive, file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let error = '';
    child.stdout.on('data', chunk => hash.update(chunk));
    child.stderr.on('data', chunk => { error += chunk.toString().slice(0, 1024); });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolveDigest(hash.digest('hex')) : reject(new Error(`Cannot extract ${file} from evidence archive: ${error}`)));
  });
}
const repo = 'dgmolla/fitsy', context = 'product-flow/local';
const billingFixtureNames = new Set(['empty-store', 'expired-subscription', 'entitled-dev']);
// The billing walkthrough category defaults to the empty-store persona when
// no changed-journey flow overrides it (see product-flow.mjs). An operator
// with a real fixtures file almost always has its own empty-store entry
// (a genuinely empty account); prefer that over the configured caller, which
// is typically entitled and can never satisfy an empty-history assertion.
// With no fixtures file configured at all, keep checking the caller, exactly
// as prepareWalkthrough's own 'default' journey (env: {}) does today.
// The exact flow names tagged for one of the named personas (#857): used to
// both drop them from the required flow set and report what was skipped.
export function billingPersonaFlowNames(plan, personas) {
  return selectedFlows(plan).filter(name => {
    const source = readFileSync(resolve(root, 'apps/mobile/e2e/flows', `${name}.yaml`), 'utf8');
    const tags = yaml.load(source.split(/^---\s*$/m)[0]).tags || [];
    const fixtureName = tags.filter(tag => tag.startsWith('fixture:')).map(tag => tag.slice(8))[0];
    return personas.includes(fixtureName);
  });
}
// #862: apple-history (subscription-restore-expired) needs a real
// Apple-sandbox build, not a Test Store persona - a different kind of
// billing prep than entitled-dev/expired-subscription, but Dawit's
// map-flows-only exception explicitly covers it too (coordinator handoff).
const SKIPPABLE_BILLING_PERSONAS = ['entitled-dev', 'expired-subscription', 'apple-history'];
// Opt-in, auditable escape hatch (#857, widened #862, generalized #867):
// never default-on, and only ever omits the named billing-persona flows or
// explicitly named flows (plus their fixture prep) - every other selected
// flow is untouched and still fully required/validated. #867: a flow can
// fail for reasons that have nothing to do with billing (e.g. an unrelated
// pre-existing auth/onboarding flake); --exclude-flows names it directly
// rather than widening the persona list for an unrelated failure mode.
// #889: waiveWalkthrough drops only the changed-journey walkthrough
// requirement (validate() reads plan.waivedWalkthrough); every selected flow is
// still required. Same opt-in/reason contract; never default-on.
export function applyBillingPersonaSkip(plan, { skipBillingPersonas = false, skipBillingReason, excludeFlows = [], waiveWalkthrough = false } = {}) {
  assert(!(skipBillingPersonas || excludeFlows.length || waiveWalkthrough) || (typeof skipBillingReason === 'string' && skipBillingReason.trim()),
    '--skip-billing-personas/--exclude-flows/--waive-walkthrough requires --reason "<text>"');
  const personaFlows = skipBillingPersonas ? billingPersonaFlowNames(plan, SKIPPABLE_BILLING_PERSONAS) : [];
  const namedFlows = excludeFlows.filter(name => plan.flows.includes(name));
  const skippedFlows = [...new Set([...personaFlows, ...namedFlows])].sort();
  const waived = waiveWalkthrough ? { waivedWalkthrough: true } : {};
  if (!skippedFlows.length) return { plan: waiveWalkthrough ? { ...plan, ...waived } : plan, skippedFlows };
  const remaining = plan.flows.filter(name => !skippedFlows.includes(name));
  return { plan: { ...plan, ...waived, flows: remaining, required: plan.required && remaining.length > 0 }, skippedFlows };
}
// #883: the CLI-arg shape product-flow.mjs's `check`/`finish`/`run` commands
// all parse via billingSkipSelection/finishSelection - kept here, next to
// applyBillingPersonaSkip, as the inverse of that parsing, so a subprocess
// call can forward the exact flags already applied to this process's plan.
export function checkCliArgs({ skipBillingPersonas = false, skipBillingReason, excludeFlows = [], waiveWalkthrough = false } = {}) {
  return [
    ...(skipBillingPersonas ? ['--skip-billing-personas'] : []),
    ...(waiveWalkthrough ? ['--waive-walkthrough'] : []),
    ...(excludeFlows.length ? [`--exclude-flows=${excludeFlows.join(',')}`] : []),
    ...((skipBillingPersonas || excludeFlows.length || waiveWalkthrough) ? ['--reason', skipBillingReason] : []),
  ];
}
export function requiredBillingFixtures(plan) {
  const fixtures = new Map();
  if (plan.categories?.includes('billing'))
    fixtures.set('empty-store', process.env.FITSY_E2E_FIXTURES ? journeyFixture({ tags: ['fixture:empty-store'] }).env : {});
  for (const name of selectedFlows(plan)) {
    const source = readFileSync(resolve(root, 'apps/mobile/e2e/flows', `${name}.yaml`), 'utf8');
    const tags = yaml.load(source.split(/^---\s*$/m)[0]).tags || [];
    // Only resolve (and require FITSY_E2E_FIXTURES for) a fixture this check
    // actually cares about; an unrelated persona's own config stays optional.
    const fixtureName = tags.filter(tag => tag.startsWith('fixture:')).map(tag => tag.slice(8))[0];
    if (billingFixtureNames.has(fixtureName)) fixtures.set(fixtureName, journeyFixture({ tags }).env);
  }
  return [...fixtures.entries()].map(([name, env]) => ({ name, env })).sort((a, b) => a.name.localeCompare(b.name));
}
// #873: surface which flows ran and why in the product-flow/local status,
// not just a generic "verified" message - GitHub's status description has a
// hard 140-character limit, so fall back progressively rather than guessing
// one fixed truncation point that might not fit every plan.
export function requiredStatusDescription(plan, suffix = '') {
  const flows = plan.flows || [], reason = plan.simulator?.reason || '';
  const withFlows = flows.length > 0, withReason = Boolean(reason);
  const candidates = [
    withFlows && withReason && `${flows.length} flow(s): ${flows.join(',')} - ${reason}`,
    withFlows && `${flows.length} flow(s): ${flows.join(',')}`,
    withReason && `${flows.length} flow(s) required - ${reason}`,
    `${flows.length} flow(s) required`,
  ].filter(Boolean).map(text => text + suffix);
  return candidates.find(text => text.length <= 140) || candidates.at(-1).slice(0, 140);
}
export function publicationPlan(evidenceDirectory, buildReceiptFile, paths = changedPaths('origin/main'), current = publicConfigIdentity(), options = {}) {
  const { recoverHistoricalReport = false, ...impactOptions } = options;
  const readReceipt = file => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const reportFile = resolve(evidenceDirectory, 'report.json');
  const previous = recoverHistoricalReport && existsSync(reportFile)
    ? readPreviousReportForReuse(reportFile) : { report: readReceipt(reportFile) };
  const build = readReceipt(buildReceiptFile);
  const keys = requiredPublicConfigKeys(previous.report, build, current);
  if (previous.error) keys.push('<unknown>');
  const plan = impact(paths, [...new Set(keys)].sort(), {
    ...simulatorContext(process.env), ...impactOptions,
    comparison: comparison({ cwd: root, base: 'origin/main' }),
  });
  return previous.error ? { ...plan,
    historyWarning: 'Preserve unreadable historical evidence in the existing archive before fresh conservative collection' } : plan;
}
export async function createPublicationArchive(report, categories, dir, archive, execute = run, waivedWalkthrough = false) {
  const artifacts = publicationArtifacts(report, categories, waivedWalkthrough);
  // Only verified relative artifact paths; no build, environment or debug logs.
  assert(lstatSync(dir).isDirectory(), 'Evidence directory must be a real directory');
  for (const f of artifacts) {
    const parts = f.split('/');
    assert(!f.startsWith('-') && !f.startsWith('/') && parts.every(part => part && part !== '..' && part !== '.'), 'Invalid archive path');
    for (let index = 0; index < parts.length; index++) {
      const entry = lstatSync(resolve(dir, ...parts.slice(0, index + 1)));
      assert(index === parts.length - 1 ? entry.isFile() : entry.isDirectory(),
        `Published artifact must be a regular file with real parent directories: ${f}`);
    }
  }
  // Stage redacted copies rather than archiving the working evidence
  // directory directly, so a disposable dev-fixture credential captured in
  // a Maestro/XCTest receipt never reaches the published archive, while the
  // report's own pre-redaction hashes (recorded at collection time) stay
  // intact as the provenance record of what was actually collected.
  const staging = mkdtempSync(join(tmpdir(), 'fitsy-publication-redacted-'));
  try {
    for (const f of artifacts) {
      const staged = resolve(staging, f);
      mkdirSync(dirname(staged), { recursive: true });
      writeFileSync(staged, redactSecrets(readFileSync(resolve(dir, f))));
    }
    execute('tar', ['-czf', archive, '-C', staging, ...artifacts]);
    const archiveEntries = execute('tar', ['-tzf', archive]).split('\n');
    assert(archiveEntries.length === artifacts.length && artifacts.every(file => archiveEntries.includes(file)), 'Published archive omits verified evidence');
    for (const file of artifacts) {
      assert(await archivedDigest(archive, file) === await fileDigest(resolve(staging, file)),
        `Published archive has incomplete or changed bytes: ${file}`);
    }
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
export async function publishProductFlow(prNumber, {
  preflight = false,
  execute = run,
  evidenceDirectory = resolve(root, '.evidence/product-flow'),
  buildReceiptFile = resolve(root, '.evidence/product-build/receipt.json'),
  publicationDirectory = resolve(root, '.evidence/publication'),
  resolvePlan = options => publicationPlan(evidenceDirectory, buildReceiptFile, undefined, undefined, options),
  sourceHash = inputHash,
  validateEvidence = validateAcceptance,
  validateMediaEvidence = candidate => validateMediaReceipt(changedPaths('origin/main'), candidate, sourceHash()),
  skipBillingPersonas = false,
  skipBillingReason,
  excludeFlows = [],
  waiveWalkthrough = false,
} = {}) {
  // Before any command or status write; the preflight child below hides its reason.
  assertBundleOrigin(process.env, resolve(root, 'apps/mobile'));
  if (preflight) {
    const invoke = execute;
    execute = (command, args, options = {}) => invoke(command, args, { ...options, timeout: 30000 });
    // Exercise the same child environment used by the final checker before
    // collecting native evidence. Never print environment values or stderr.
    let config;
    try {
      config = JSON.parse(execute(process.execPath, ['--env-file=apps/mobile/.env.development.local', '--input-type=module', '-e',
        `import {environment} from ${JSON.stringify(new URL('./product-flow.mjs', import.meta.url).href)}; console.log(JSON.stringify({configHash:environment().configHash}));`],
      { stdio: ['ignore', 'pipe', 'pipe'] }));
    } catch {
      throw new Error('Final checker cannot load the canonical mobile environment; run npm run dev:env against the existing fitsy-api project and verify development configuration before final collection');
    }
    assert(config?.configHash === publicConfigIdentity().configHash, 'Final checker configuration differs from the collection configuration');
  }
  const gh = args => execute('gh', args);
  let head;
  function status(state, description, target_url) {
    return execute('gh', ['api', `repos/${repo}/statuses/${head}`, '--input', '-'], { input: JSON.stringify({ state, context, description, target_url }) });
  }
  try {
  assert(/^\d+$/.test(prNumber || '') || (preflight && prNumber === undefined),
    'Usage: node scripts/sim/publish-product-flow.mjs PR_NUMBER [--preflight]');
  const selector = prNumber ?? execute('git', ['branch', '--show-current']);
  assert(selector && !selector.startsWith('-'), 'Automatic final preflight requires an owned branch or explicit PR number');
  const pr = JSON.parse(gh(['pr', 'view', selector, '--repo', repo, '--json', 'headRefOid,baseRefName,headRepositoryOwner,state,url,labels']));
  assert(pr.state === 'OPEN' && pr.baseRefName === 'main' && pr.headRepositoryOwner.login === 'dgmolla', 'Expected an open same-repository PR to main');
  const candidate = execute('git', ['rev-parse', 'HEAD']);
  assert(pr.headRefOid === candidate, 'Local HEAD does not match the remote PR');
  head = candidate;
  if (!preflight) status('pending', 'Validating local candidate evidence', pr.url);
  assert(!execute('git', ['status', '--porcelain']), 'Commit all candidate inputs before publishing evidence');
  if (process.env.FITSY_PRODUCT_ROOT) {
    // A live externally admitted frozen comparison may use newer trusted
    // controls. Do not mutate its comparison ref or its source-bound receipts.
    const controls = resolve(fileURLToPath(new URL('../..', import.meta.url)));
    const trusted = run('git', ['rev-parse', 'HEAD'], { cwd: controls });
    assert(trusted === run('git', ['rev-parse', 'origin/main'], { cwd: controls }), 'Publisher controls must be exact main');
    assert(!run('git', ['status', '--porcelain'], { cwd: controls }), 'Publisher controls must be clean');
    assert(execute('git', ['ls-remote', 'origin', 'refs/heads/main']).split(/\s+/)[0] === trusted, 'Trusted main advanced; revalidate frozen comparison');
  } else {
    if (preflight) assert(execute('git', ['ls-remote', 'origin', 'refs/heads/main']).split(/\s+/)[0] ===
      execute('git', ['rev-parse', 'origin/main']), 'Main advanced; fetch and update the candidate before final collection');
    else execute('git', ['fetch', 'origin', 'main']);
    execute('git', ['merge-base', '--is-ancestor', 'origin/main', 'HEAD']);
  }
  const media = validateMediaEvidence(candidate);
  const resolved = resolvePlan({ labels: (pr.labels || []).map(label => label.name), recoverHistoricalReport: preflight }),
    includeBaseline = process.argv.includes('--include-baseline');
  const unfiltered = includeBaseline ? { ...resolved, flows: [...new Set([...(resolved.flows || []), ...baseline])].sort(), baseline } : resolved;
  // #1092: inherit the flags the run was started with when none are passed here, but only from a report that belongs to this exact candidate.
  let recordedSelection;
  try {
    recordedSelection = selectionFromReport(JSON.parse(readFileSync(resolve(evidenceDirectory, 'report.json'), 'utf8')),
      { currentInputHash: sourceHash(), preflight });
  } catch { /* no run report yet */ }
  ({ skipBillingPersonas, skipBillingReason, excludeFlows, waiveWalkthrough } = resolveSelection(
    { skipBillingPersonas, skipBillingReason, excludeFlows, waiveWalkthrough }, recordedSelection));
  const { plan, skippedFlows } = applyBillingPersonaSkip(unfiltered, { skipBillingPersonas, skipBillingReason, excludeFlows, waiveWalkthrough });
  const evidenceRequired = plan.required || includeBaseline;
  if (preflight && evidenceRequired) {
    const fixtures = requiredBillingFixtures(plan);
    if (fixtures.length) {
      let results;
      try {
        results = JSON.parse(execute(process.execPath, ['--env-file=apps/mobile/.env.development.local', '--input-type=module', '-e',
          `import {provisionEntitlement, verifyInactiveEntitlement, verifyRemainingLifetime} from ${JSON.stringify(new URL('./active-entitlement.mjs', import.meta.url).href)};
const built = {storeMode:'test-store', configuration:'Debug', buildMode:'owned-metro-test-store'};
const out = {};
for (const {name, env: override} of ${JSON.stringify(fixtures)}) {
  const env = { ...process.env, ...override };
  try {
    // #853: entitled-dev/expired-subscription are provisioned directly via a
    // RevenueCat promotional grant instead of depending on a real Test
    // Store purchase ever having registered for these synthetic accounts.
    if (name === 'entitled-dev' || name === 'expired-subscription') await provisionEntitlement({ fixture: name, built, env });
    out[name] = { ok: true, ...(name === 'entitled-dev' ? await verifyRemainingLifetime({ built, env }) : await verifyInactiveEntitlement({ fixture: name, built, env })) };
  } catch (e) { out[name] = { ok: false, reason: e.message }; }
}
console.log(JSON.stringify(out));`],
        { stdio: ['ignore', 'pipe', 'pipe'] }));
      } catch (e) {
        throw new Error(`Billing persona preflight could not run: ${e.message}`);
      }
      const failed = Object.entries(results).filter(([, r]) => !r.ok);
      assert(!failed.length, `Billing persona preflight failed: ${failed.map(([fixture, r]) => `${fixture}: ${r.reason}`).join('; ')}`);
    }
  }
  if (preflight) {
    // #874: advisory only (never blocks preflight) - an externally-flipped
    // setting a flow depends on (e.g. #866's anonymous sign-in) should be
    // visible here before a run fails mysteriously downstream, not instead
    // of the real check elsewhere.
    let configDrift;
    try { configDrift = JSON.parse(execute('bash', ['scripts/verify/config-drift.sh'])); }
    catch (e) { try { configDrift = JSON.parse(e.stdout); } catch { configDrift = { status: 'fail', summary: e.message, fix: '' }; } }
    if (configDrift.status === 'fail') console.error(`config-drift (advisory, does not block preflight): ${configDrift.summary}`);
    return { status: 'ready', head, plan, mediaIntegration: media?.required ? 'required' : 'not_applicable',
      evidenceRequired, excludedFlows: skippedFlows, ...(skippedFlows.length || waiveWalkthrough ? { skipBillingReason } : {}), ...(waiveWalkthrough ? { waivedWalkthrough: true } : {}),
      configDrift,
      report: '.evidence/product-flow/report.json',
      requiredProof: evidenceRequired ? ['final-candidate report with source/app/native/JS/config/backend/store/runtime identities',
        'selected-flow commands, screenshots and real before/after XCTest closeouts',
        'actual primary/recovery MCP traces for each selected category',
        'final check and private archive byte/digest readback'] : [],
      note: 'Preflight is not product acceptance or evidence reuse; final validation and publication remain required' };
  }
  let target = pr.url;
  if (evidenceRequired) {
    const dir = evidenceDirectory, reportFile = resolve(dir, 'report.json');
    const report = JSON.parse(readFileSync(reportFile, 'utf8'));
    assert(report.evidenceMode === 'final-candidate',
      'Final candidate proof is required; rerun with --mode=final-candidate');
    await validateEvidence(report, plan, sourceHash(), dir);
    // #883: forward the same exclusion flags used above, or this subprocess
    // re-validates against an unfiltered plan and fails even though the
    // narrowed validateEvidence call just above it passed.
    execute(process.execPath, ['--env-file=apps/mobile/.env.development.local', 'scripts/sim/product-flow.mjs', 'check',
      ...checkCliArgs({ skipBillingPersonas, skipBillingReason, excludeFlows, waiveWalkthrough })]);
    const tag = `product-flow-${head}`;
    mkdirSync(publicationDirectory, { recursive: true });
    const archive = resolve(publicationDirectory, 'local-evidence.tar.gz');
    await createPublicationArchive(report, plan.categories, dir, archive, execute, plan.waivedWalkthrough);
    const archiveSize = statSync(archive).size;
    assert(archiveSize > 0 && archiveSize < 2 * 1024 ** 3, 'Evidence archive exceeds the GitHub release asset limit of under 2 GiB');
    const archiveDigest = `sha256:${await fileDigest(archive)}`;
    const notes = resolve(publicationDirectory, 'notes.md');
    const recorded = report.videoRequested ?? report.flows.every(flow => Boolean(flow.video && flow.videoHash));
    const exceptions = [...(report.exceptions || []).map(item =>
      `${item.flow}: ${item.status}, never passed; ${item.reason}; source ${item.source}; owner ${item.approval}.`),
    ...(waiveWalkthrough ? [`Changed-journey walkthrough waived, not performed: ${skipBillingReason}`] : [])].join('\n');
    writeFileSync(notes, `**TL;DR:** Verified local simulator evidence is preserved for ${pr.url}.\n\nCandidate: ${head}\nSource/test hash: ${report.inputHash}\nFinished: ${report.finishedAt}\nStore: ${report.storeMode}\n${exceptions ? `\n${exceptions}\n` : ''}\nPrivate draft for repository reviewers; do not publish.\nIncludes Maestro commands, screenshots and changed-journey observations${recorded ? ', plus complete untrimmed flow videos' : ''}.\n`);
    let release;
    try { release = JSON.parse(gh(['release', 'view', tag, '--repo', repo, '--json', 'isDraft,url'])); } catch { /* create below */ }
    assert(!release || release.isDraft, 'Evidence release must remain a private draft');
    if (!release) gh(['release', 'create', tag, '--repo', repo, '--draft', '--target', head, '--title', `Local product evidence ${head.slice(0, 8)}`, '--notes-file', notes]);
    gh(['release', 'upload', tag, archive, '--repo', repo, '--clobber']);
    // GitHub's releases/tags endpoint returns 404 for drafts, even to their owner.
    const published = JSON.parse(gh(['release', 'view', tag, '--repo', repo, '--json', 'isDraft,url,assets']));
    const uploaded = published.assets?.find(asset => asset.name === 'local-evidence.tar.gz');
    assert(published.isDraft && uploaded?.state === 'uploaded' && uploaded.size === archiveSize && uploaded.digest === archiveDigest,
      'Draft evidence asset digest/size readback did not match the local archive');
    target = published.url;
    assert(report.inputHash === sourceHash() && !execute('git', ['status', '--porcelain']), 'Candidate changed during publication');
  }
  const latest = JSON.parse(gh(['pr', 'view', prNumber, '--repo', repo, '--json', 'headRefOid']));
  assert(latest.headRefOid === head, 'PR head changed during publication');
  const skipNote = (waiveWalkthrough ? ` (walkthrough waived: ${skipBillingReason})` : '') +
    (skippedFlows.length ? ` (skipped ${skippedFlows.join(', ')}: ${skipBillingReason})` : '');
  status('success', evidenceRequired ? requiredStatusDescription(plan, skipNote) :
    (media?.required ? 'Local media integration verified; product flow not applicable' :
      'Not applicable: no mobile-facing product changes') + skipNote, target);
  return { status: 'pass', context, head, applicability: evidenceRequired ? 'required' : 'not_applicable',
    mediaIntegration: media?.required ? 'required' : 'not_applicable', url: target };
  } catch (e) {
  if (head && !preflight) { try { status('failure', 'Local evidence failed; inspect publisher output'); } catch { /* preserve original failure */ } }
  throw e;
  }
}
// #1121: --standing applies the tracked standing skip set (standing-gate.json,
// each entry tied to its open test-skip issue) and defaults the fixtures path
// (path only, never read here), so a fresh session needs no hand-typed flags.
// Any skip outside that file still needs its own explicit flag and --reason.
export function standingArgs(args, { env = process.env, exists = existsSync, home = homedir() } = {}) {
  if (!args.includes('--standing')) return args;
  const gate = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'standing-gate.json'), 'utf8'));
  const fixtures = gate.fixturesPath.replace(/^~/, home);
  if (!env[gate.fixturesEnvVar] && exists(fixtures)) env[gate.fixturesEnvVar] = fixtures;
  const rest = args.filter(arg => arg !== '--standing');
  const flows = [...new Set([...gate.excludeFlows.map(f => f.flow), ...rest.filter(a => a.startsWith('--exclude-flows=')).flatMap(a => a.slice(16).split(','))])].filter(Boolean);
  const issues = [...new Set([gate.skipBillingPersonas.issue, ...gate.excludeFlows.map(f => f.issue), ...gate.waiveWalkthrough.issues])].sort((a, b) => a - b);
  const reasonIndex = rest.indexOf('--reason');
  const extra = reasonIndex === -1 ? [] : [rest[reasonIndex + 1]];
  const base = (reasonIndex === -1 ? rest : [...rest.slice(0, reasonIndex), ...rest.slice(reasonIndex + 2)]).filter(a => !a.startsWith('--exclude-flows=') && a !== '--skip-billing-personas' && a !== '--waive-walkthrough');
  return [...base, '--skip-billing-personas', '--waive-walkthrough', `--exclude-flows=${flows.join(',')}`,
    '--reason', [`standing set (${issues.map(n => `#${n}`).join(', ')})`, ...extra].join(': ')];
}
if (isMain(import.meta.url)) {
  try {
    const args = standingArgs(process.argv.slice(3));
    const reasonIndex = args.indexOf('--reason');
    const reason = reasonIndex === -1 ? undefined : args[reasonIndex + 1];
    const withoutReason = reasonIndex === -1 ? args : [...args.slice(0, reasonIndex), ...args.slice(reasonIndex + 2)];
    const excludeFlowsArgs = withoutReason.filter(arg => arg.startsWith('--exclude-flows='));
    assert(excludeFlowsArgs.length <= 1, 'Pass --exclude-flows at most once');
    const excludeFlows = excludeFlowsArgs.length ? excludeFlowsArgs[0].slice('--exclude-flows='.length).split(',').filter(Boolean) : [];
    const flags = withoutReason.filter(arg => !arg.startsWith('--exclude-flows='));
    const skipBillingPersonas = flags.includes('--skip-billing-personas');
    const waiveWalkthrough = flags.includes('--waive-walkthrough');
    assert(process.argv[2] && new Set(flags).size === flags.length &&
      flags.every(flag => ['--preflight', '--include-baseline', '--skip-billing-personas', '--waive-walkthrough'].includes(flag)) &&
      (skipBillingPersonas || waiveWalkthrough || excludeFlows.length > 0) === (reasonIndex !== -1),
    'Usage: node scripts/sim/publish-product-flow.mjs PR_NUMBER [--preflight] [--include-baseline] [--standing] [--skip-billing-personas|--exclude-flows=<name1,name2>|--waive-walkthrough] [--reason "<text>"]');
    console.log(JSON.stringify(await publishProductFlow(process.argv[2],
      { preflight: flags.includes('--preflight'), skipBillingPersonas, skipBillingReason: reason, excludeFlows, waiveWalkthrough })));
  } catch (e) {
    console.error(e.message); process.exitCode = 1;
  }
}
