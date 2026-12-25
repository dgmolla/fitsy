import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

// Expo 54's development transform (@expo/metro-config transform-worker) compiles
// expo/virtual/env to `{ ...process.env, ...files }`, merging these apps/mobile
// files in this order and dropping empty values. EXPO_NO_DOTENV does not reach
// it, so in the Debug bundle a file value beats Metro's environment, while
// `node --env-file` lets the shell beat the file in the runner.
const bundleEnvFiles = ['.env', '.env.development', '.env.local', '.env.development.local'];
export function assertBundleOrigin(env, mobileDirectory) {
  const shell = env.EXPO_PUBLIC_API_URL;
  if (shell === undefined) return;
  let file, bundled;
  for (const name of bundleEnvFiles) {
    const path = join(mobileDirectory, name);
    const value = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')).EXPO_PUBLIC_API_URL : undefined;
    if (value) [file, bundled] = [name, value];
  }
  if (bundled !== undefined && bundled !== shell) {
    throw new Error(`The Debug app bundle calls ${bundled} from apps/mobile/${file}, which overrides EXPO_PUBLIC_API_URL=${shell} in the shell; ` +
      `give apps/mobile/${file} and the shell the same EXPO_PUBLIC_API_URL`);
  }
}

// Vercel Git builds and clean CLI uploads expose the same revision differently.
// Local writers are trusted, as with simulator receipts; metadata is not a
// cryptographic attestation against a repository administrator.
export function backendOrigin(value) {
  if (typeof value !== 'string' || !/^https:\/\/(?:dev\.fitsy\.org|fitsy-[a-z0-9-]+-dawits-projects-74b6e00f\.vercel\.app)$/.test(value)) {
    throw new Error('Load the dev API or this project\'s Vercel preview; this runner refuses production and unrelated origins');
  }
  return value;
}

export function maestroApiArgs(env = process.env, { includeLogin = true } = {}) {
  const args = ['-e', `EXPO_PUBLIC_API_URL=${backendOrigin(env.EXPO_PUBLIC_API_URL)}`];
  if (!includeLogin) return args;
  const email = env.EXPO_PUBLIC_DEV_LOGIN_EMAIL, password = env.EXPO_PUBLIC_DEV_LOGIN_PASSWORD;
  if (Boolean(email?.trim()) !== Boolean(password?.trim())) throw new Error('Supply both fixture login credentials to Maestro');
  if (email?.trim()) args.push('-e', `EXPO_PUBLIC_DEV_LOGIN_EMAIL=${email}`, '-e', `EXPO_PUBLIC_DEV_LOGIN_PASSWORD=${password}`);
  return args;
}

export function backendRevision(deployment, origin) {
  if (origin !== undefined) {
    backendOrigin(origin);
    if (deployment.name !== 'fitsy-api') throw new Error('Simulator backend must belong to fitsy-api');
  }
  if (deployment.readyState !== 'READY' || deployment.target === 'production') {
    throw new Error('Dev deployment must be ready and non-production');
  }
  const dirty = deployment.meta?.gitDirty;
  if (deployment.source === 'cli' && dirty !== undefined && ![false, 'false', '0'].includes(dirty)) {
    throw new Error('Dev CLI deployment contains uncommitted changes');
  }
  const revision = deployment.gitSource
    ? deployment.gitSource.sha
    : deployment.source === 'cli' ? deployment.meta?.gitCommitSha : undefined;
  if (typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision)) {
    throw new Error('Dev deployment has no verified Git identity');
  }
  return revision;
}
