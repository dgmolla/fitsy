import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, readlinkSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// Keep the isolated runner's scratch git config selection; without it git falls
// back to ~/.gitconfig, which the native sandbox correctly denies.
const TRUSTED_GIT_SELECTORS = new Set(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']);

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stable = value => JSON.stringify(value, (_, item) => item && !Array.isArray(item) && typeof item === 'object'
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
export const identityHash = value => sha(stable(value));
export const sealReceipt = ({ receiptHash, ...receipt }) => ({ ...receipt, receiptHash: identityHash(receipt) });
// Markdown never reaches the native compile, so a README under a native folder keeps the key.
const nativeFile = path => !/\.md$/i.test(path) && (/^(apps\/mobile\/ios\/|patches\/)/.test(path) ||
  /^apps\/mobile\/(?:(?:expo|react-native)\.config\.[cm]?[jt]s|plugins\/)/.test(path));
// execFileSync's own message is only "Command failed: <cmd>"; the child's exit code, signal and
// output tails are what diagnose a runner-only failure (#1135), so carry them in the error.
export const command = (cmd, args, cwd, env) => {
  try {
    return execFileSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    const tail = value => String(value ?? '').trim().slice(-600) || '(empty)';
    error.message = `${error.message}\nexit=${error.status ?? 'none'} signal=${error.signal ?? 'none'} cwd=${cwd}\nstderr: ${tail(error.stderr)}\nstdout tail: ${tail(error.stdout)}`;
    throw error;
  }
};
const normalize = (value, root) => {
  if (typeof value === 'string') return value.startsWith(root) ? `<checkout>/${relative(root, value)}` : value;
  if (Array.isArray(value)) return value.map(item => normalize(item, root));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, root)]));
  return value;
};
function generatedIosFiles(root) {
  const directory = join(root, 'apps/mobile/ios');
  if (!existsSync(directory)) return [];
  const found = [];
  const visit = folder => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (['Pods', 'build', 'DerivedData', 'xcuserdata', 'project.xcworkspace', '.gitignore', '.DS_Store'].includes(entry.name)) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() || entry.isSymbolicLink()) found.push(path);
    }
  };
  visit(directory);
  return found.sort();
}

function localNativeResources(value, mobile, root, found = new Set()) {
  if (typeof value === 'string') {
    const localPath = !/^[a-z][a-z0-9+.-]*:/i.test(value) && (value.startsWith('./') || value.startsWith('../') ||
      /\.(?:png|jpe?g|webp|svg|wav|mp3|aiff?|caf|ttf|otf|plist|entitlements|json)$/i.test(value));
    if (localPath) {
      const absolute = resolve(mobile, value);
      if (!absolute.startsWith(root + '/') || !existsSync(absolute))
        throw new Error(`Native plugin resource is missing or outside checkout: ${value}`);
      found.add(absolute);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) localNativeResources(item, mobile, root, found);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) localNativeResources(item, mobile, root, found);
  }
  return found;
}

// The resolved graphs are authoritative. A lockfile edit to a JS-only package
// does not affect this identity; an autolinked package version or Pod does.
export function nativeIdentity(root, env = process.env, execute = command) {
  const mobile = join(root, 'apps/mobile');
  const cleanEnv = { ...Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_') || TRUSTED_GIT_SELECTORS.has(key))),
    EXPO_NO_DOTENV: '1', NODE_ENV: env.NODE_ENV || 'development', FITSY_ALLOW_MISSING_PUBLIC_ENV: '1' };
  const expo = JSON.parse(execute('node', [join(root, 'node_modules/expo/bin/cli'), 'config', '--type', 'introspect', '--json'], mobile, cleanEnv));
  const expoGraph = JSON.parse(execute('node', [join(root, 'node_modules/expo-modules-autolinking/bin/expo-modules-autolinking'), 'resolve', '--platform', 'ios', '--json'], mobile, cleanEnv));
  const rnGraph = JSON.parse(execute('node', [join(root, 'node_modules/expo-modules-autolinking/bin/expo-modules-autolinking'), 'react-native-config', '--platform', 'ios', '--json'], mobile, cleanEnv));
  const nativeConfig = { name: expo.name, slug: expo.slug, scheme: expo.scheme, version: expo.version,
    orientation: expo.orientation, icon: expo.icon, splash: expo.splash, ios: expo.ios, plugins: expo.plugins,
    updates: expo.updates, runtimeVersion: expo.runtimeVersion, mods: expo._internal?.modResults?.ios };
  const linked = [...new Set([...expoGraph.modules.map(module => module.packageName), ...Object.keys(rnGraph.dependencies)])].sort();
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const buildTools = ['@expo/config', '@expo/config-plugins', '@expo/prebuild-config', 'expo-modules-autolinking',
    '@react-native/codegen', '@react-native/community-cli-plugin'];
  const nativePackages = Object.fromEntries([...new Set([...linked, 'expo', 'react-native', ...buildTools])].sort().map(name => {
    // npm can install native packages in the mobile workspace rather than hoist
    // them. Bind every locked instance of a linked package, including nested Pods.
    const entries = Object.entries(lock.packages).filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`));
    if (!entries.length && !buildTools.includes(name)) throw new Error(`Linked native package is absent from the lockfile: ${name}`);
    return [name, Object.fromEntries(entries.map(([path, pkg]) => [path, { version: pkg.version || null,
      integrity: pkg.integrity || null, resolved: pkg.resolved || null, link: pkg.link || false }]))];
  }));
  const paths = execute('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'apps/mobile', 'patches'], root, cleanEnv)
    .split('\0').filter(nativeFile).sort();
  const files = Object.fromEntries(paths.map(path => [path, existsSync(join(root, path)) ? sha(readFileSync(join(root, path))) : '<deleted>']));
  const generatedFiles = {};
  for (const path of generatedIosFiles(root)) {
    const relativePath = relative(root, path);
    const target = lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null;
    generatedFiles[relativePath] = sha(target === null ? readFileSync(path) : `symlink:${target}`);
  }
  const visitedDirectories = new Set();
  const realRoot = realpathSync(root);
  const includeResource = path => {
    const actual = realpathSync(path);
    if (!actual.startsWith(realRoot + '/')) throw new Error(`Native plugin resource resolves outside checkout: ${path}`);
    if (statSync(path).isDirectory()) {
      if (visitedDirectories.has(actual)) return;
      visitedDirectories.add(actual);
      for (const entry of readdirSync(path)) includeResource(join(path, entry));
    } else files[relative(root, path)] = sha(readFileSync(path));
  };
  for (const path of localNativeResources(nativeConfig, mobile, root)) includeResource(path);
  const inputs = normalize({ nativeConfig, expoGraph, rnGraph, nativePackages, files, generatedFiles }, root);
  return { hash: sha(stable(inputs)), inputs };
}

export const nativeSourceIdentityHash = native => identityHash(Object.fromEntries(
  Object.entries(native.inputs).filter(([key]) => key !== 'generatedFiles')));

// Parts of the identity that do not depend on the generated project. `expo config --type introspect` (nativeConfig) reads the existing
// apps/mobile/ios, so it differs before and after the first prebuild even though no source changed.
const independentOfGeneratedProject = native => identityHash(Object.fromEntries(
  Object.entries(native.inputs).filter(([key]) => !['generatedFiles', 'nativeConfig'].includes(key))));

// #1088: take the preparation baseline from a checkout that already has its generated native project. With no apps/mobile/ios the
// early identity can never equal the identity after prebuild, so a fresh worktree failed its first build with "Inputs changed during
// native preparation". Generating first (an idempotent prebuild) and re-taking the identity fixes that; the parts of the identity
// that do not depend on the generated project (graphs, packages, tracked native files) must still match the early identity.
export function establishPreparationBaseline({ root, early, generate, identity }) {
  if (generatedIosFiles(root).length > 0) return { native: early, generated: false };
  generate();
  const baseline = identity();
  if (independentOfGeneratedProject(early) !== independentOfGeneratedProject(baseline))
    throw new Error('Inputs changed while generating the native project baseline: native source or resolved graph; discard this artifact');
  return { native: baseline, generated: true };
}

export function buildInputDrift(before, after, includeGenerated = false) {
  const changed = [];
  const nativeHash = includeGenerated ? item => item.native.hash : item => nativeSourceIdentityHash(item.native);
  if (nativeHash(before) !== nativeHash(after)) changed.push('native source or resolved graph');
  if (before.jsHash !== after.jsHash) changed.push('JavaScript');
  if (before.configHash !== after.configHash) changed.push('public configuration');
  if (before.recipe.hash !== after.recipe.hash) changed.push('native build recipe');
  return changed;
}

export function profileIdentity(profile, device, env = process.env, execute = command) {
  const xcode = execute('xcodebuild', ['-version'], process.cwd(), env);
  const sdk = execute('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version'], process.cwd(), env);
  const sdkBuild = execute('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-build-version'], process.cwd(), env);
  const developerDirectory = env.DEVELOPER_DIR || execute('xcode-select', ['-p'], process.cwd(), env);
  const cocoapods = execute('pod', ['--version'], process.cwd(), env);
  const inputs = { target: 'iphonesimulator', os: device.os, architecture: device.architecture || process.arch,
    configuration: profile.configuration,
    storeCapability: profile.storeMode === 'test-store' ? 'test-store' : 'apple-native', buildMode: profile.buildMode,
    metroPort: profile.metroPort || null,
    flags: ['ONLY_ACTIVE_ARCH=YES', 'CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-', 'FORCE_BUNDLING=1'],
    xcode, sdk, sdkBuild, developerDirectory, cocoapods, node: process.version,
    buildEnvironment: Object.fromEntries(['RCT_NEW_ARCH_ENABLED', 'USE_FRAMEWORKS', 'EXPO_USE_COMMUNITY_AUTOLINKING',
      'CC', 'CXX', 'OTHER_CFLAGS', 'OTHER_LDFLAGS', 'SWIFT_VERSION', 'SDKROOT', 'TOOLCHAINS', 'ARCHS']
      .map(key => [key, env[key] || null])) };
  return { hash: sha(stable(inputs)), inputs };
}

export function compareNativeInputs(previous, current, prefix = '') {
  if (stable(previous) === stable(current)) return [];
  if (!previous || !current || typeof previous !== 'object' || typeof current !== 'object') return [prefix || 'native identity'];
  const keys = new Set([...Object.keys(previous), ...Object.keys(current)]);
  return [...keys].sort().flatMap(key => compareNativeInputs(previous[key], current[key], prefix ? `${prefix}.${key}` : key));
}

export function nativeBuildDecision({ receipt, native, profile, recipe = null, appIntact }) {
  if (!receipt) return { rebuild: true, reasons: ['initial build: no verified compatible native artifact receipt'] };
  if (receipt.receiptHash !== identityHash(Object.fromEntries(Object.entries(receipt).filter(([key]) => key !== 'receiptHash'))))
    return { rebuild: true, reasons: ['artifact receipt changed or lacks its recorded integrity hash'] };
  if (!receipt.nativeIdentity || !receipt.profileIdentity) return { rebuild: true, reasons: ['artifact receipt predates resolved native compatibility identity; provenance cannot be verified'] };
  const reasons = [];
  if (receipt.nativeIdentity.hash !== identityHash(receipt.nativeIdentity.inputs)) reasons.push('native identity inputs do not match their recorded digest');
  if (receipt.profileIdentity.hash !== identityHash(receipt.profileIdentity.inputs)) reasons.push('profile identity inputs do not match their recorded digest');
  if (recipe && (!receipt.recipeIdentity || receipt.recipeIdentity.hash !== identityHash(receipt.recipeIdentity.inputs)))
    reasons.push('native build recipe receipt is missing or changed');
  if (!appIntact) reasons.push('artifact missing or changed: recorded app tree hash does not match');
  if (receipt.nativeIdentity.hash !== native.hash) {
    const paths = compareNativeInputs(receipt.nativeIdentity.inputs, native.inputs);
    reasons.push(...(paths.length ? paths : ['identity digest differs from recorded inputs']).map(path => `native input changed: ${path}`));
  }
  if (receipt.profileIdentity.hash !== profile.hash) {
    const paths = compareNativeInputs(receipt.profileIdentity.inputs, profile.inputs);
    reasons.push(...(paths.length ? paths : ['identity digest differs from recorded inputs']).map(path => `binary profile changed: ${path}`));
  }
  if (recipe && receipt.recipeIdentity?.hash !== recipe.hash)
    reasons.push(...compareNativeInputs(receipt.recipeIdentity?.inputs, recipe.inputs).map(path => `native build recipe changed: ${path}`));
  return { rebuild: reasons.length > 0, reasons: [...new Set(reasons)] };
}

// Generated iOS files can reflect the most recently prepared profile while an
// older profile's intact app remains reusable. Accept that difference only
// when another sealed, intact receipt attests the exact current generated tree.
// importedTree: the caller's generated tree was produced for this checkout by an earlier import (or just now, from no tree) and is
// unchanged since, so it stands in for a fresh tree for an imported artifact only.
export function reusableNativeReceipt(receipts, native, profile, recipe, appIntact, { importedTree = false } = {}) {
  const valid = receipt => !nativeBuildDecision({ receipt, native: receipt.nativeIdentity,
    profile: receipt.profileIdentity, recipe: receipt.recipeIdentity, appIntact: appIntact(receipt) }).rebuild;
  const currentTreeAttested = receipts.some(receipt => receipt?.nativeIdentity?.hash === native.hash && valid(receipt));
  for (const receipt of receipts) {
    if (!receipt?.nativeIdentity?.inputs) continue;
    let decision = nativeBuildDecision({ receipt, native, profile, recipe, appIntact: appIntact(receipt) });
    // A fresh checkout's generated iOS project differs from the artifact's only by checkout path, so an import may stand in for it
    // when the caller attests that tree (importedTree) or no tree is present. A present, edited tree still needs an intact
    // attestation or a real rebuild.
    const importedIntoFreshTree = receipt.sharedNativeArtifact &&
      (importedTree || Object.keys(native.inputs.generatedFiles || {}).length === 0);
    if (decision.rebuild && (currentTreeAttested || importedIntoFreshTree) &&
        nativeSourceIdentityHash(receipt.nativeIdentity) === nativeSourceIdentityHash(native)) {
      const inputs = { ...native.inputs, generatedFiles: receipt.nativeIdentity.inputs.generatedFiles };
      decision = nativeBuildDecision({ receipt, native: { inputs, hash: identityHash(inputs) },
        profile, recipe, appIntact: appIntact(receipt) });
    }
    if (!decision.rebuild) return receipt;
  }
  return null;
}
