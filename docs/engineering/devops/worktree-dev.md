# Developing across git worktrees

We commonly work in several git worktrees at once (one per branch).
A worktree checks out tracked files only, so it is missing the two gitignored things the app needs to run.
Set them up once and the worktree behaves exactly like the primary clone, simulator included.

## TL;DR

Run this once in a new worktree:

```bash
bash scripts/worktree-setup.sh
```

It clones `node_modules` from a per-lockfile cache and copies the `.env*` files.
Then `npm run dev:mobile` (on a free port) runs the app in the simulator normally.

Copying local dotenv files does not update EAS environments.
For an authorized EAS configuration change, use the [explicit-source uploader](staging-environment.md#eas-public-configuration) and review its dry run for one target before applying.

## The gotcha that cost hours: missing `.env*`

A fresh worktree has no `.env.local`.
Without `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `apps/mobile/lib/supabase.ts` calls `createClient()` at module load and throws `supabaseUrl is required`.
That throw takes down every module that imports it (`usePurchases` -> `(tabs)/_layout` -> ...), so those routes fail to register, the router can't resolve `/`, it falls through to `+not-found`, redirects to `/`, and loops forever ("Maximum update depth exceeded") on a blank screen.

The symptom looks like a native, path, or dependency problem.
It is not.
It is just missing environment variables, because `.env*` is gitignored and therefore absent from the worktree checkout.
`scripts/worktree-setup.sh` copies them, which fixes it.

## node_modules

`scripts/worktree-node-modules.sh` (run by the setup script) keeps one installed copy per `package-lock.json` hash, Node major and CPU architecture in `fitsy-node-modules-cache` under the git common directory, beside `fitsy-native-binary-cache`.
A new worktree gets APFS clones of it (one `clonefile` per tree), so a second worktree costs about 0.05 GiB instead of 1.4 GiB.
It falls back to `npm ci` when there is no matching copy, the clone fails or the volume is not APFS, and a fallback install seeds the cache.
The two newest entries are kept.
Do not move the cache under `~/Library/Caches`; the disk job empties it.
A worktree that already has a real `node_modules` is left alone.

### Why not a symlink to the shared copy

A symlinked `node_modules` was tried and rejected, so clones stay the default.
A link keeps setup to about 760 new paths against about 110,800 for a clone, which matters while macOS `fseventsd` leaks memory on every new path.
Jest results through the link matched a real install once four timed-out suites were rerun.
An Expo bundle fails, the same failure as gotcha 1 under "Metro in a worktree" below: Metro resolves `expo-router/entry` to its real path inside the cache, which lies outside the worktree and under `.git`, so Metro cannot find it, even with the cache added to `watchFolders`.
The same bundle from a cloned worktree exports.
A link would also leave the root `node_modules` unusable as one link, because its workspace links (`@fitsy/shared -> ../../packages/shared`) are relative and would resolve inside the cache.
Two more refusals are recorded and were not tested through the link: `next dev --turbopack` (gotcha 3 below) and the product-flow publishers in `shipping-lessons.md`.
Revisit it only with a cache outside `.git`, a Metro config that watches it, and Turbopack and publisher support.

## When you still need a fresh dev-client build

Rarely.
A dev client is a native binary, so rebuild it only when native dependencies or the Expo SDK change.
JS-only changes (the vast majority) hot-reload over Metro on the existing dev client with no rebuild.

## Metro in a worktree: three gotchas found 2026-09-07

1. The `node_modules` symlink is enough for `tsc`, jest and `next dev`, but Metro resolves the Expo Router entry through the symlink to `../fitsy/node_modules/expo-router/entry`, which is outside its watch folders, and the dev client shows "Unable to resolve module".
   The setup script now clones instead of symlinking, which avoids this.
2. Expo SDK 54 merges the `.env*` files over `process.env` at bundle time, with `.env.development.local` applied last, so a shell `EXPO_PUBLIC_API_URL=...` does NOT win in dev mode.
   To point the simulator at a local API, edit the gitignored `apps/mobile/.env.development.local` and restore it afterwards.
3. A production-mode bundle (`expo start --no-dev --minify`) loads `.env.local`, which carries the PRODUCTION Supabase project and API URL.
   Before a prod-mode walkthrough, export the dev Supabase URL and anon key and the dev API URL in the shell (the shell wins in that mode) and start Metro with `--clear`, because the transform cache does not key on env and will keep serving the previous bundle.
   `next dev --turbopack` also refuses a symlinked `node_modules`; run the worktree API with plain `next dev -p <port>`.
