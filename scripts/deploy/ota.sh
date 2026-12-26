#!/usr/bin/env bash
# Publish the mobile JS bundle to the policy-selected iOS OTA channel.
# Hard-won invariants baked in (see memory/incidents 2026-09-01):
#   - ALWAYS --environment production, or the bundle ships keyless and the
#     paywall breaks ("Plans are still loading")
#   - verify the newest production update group matches what we just published
#     (group-id check; the keyless-bundle class is prevented by the hardcoded
#     --environment flag above, not detected after the fact)
# Usage: scripts/deploy/ota.sh [--manual-production] "<message>"
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$REPO_ROOT/apps/mobile"
TARGET_ARGS=()
if [ "${1:-}" = --manual-production ]; then TARGET_ARGS+=(--manual-production); shift; fi
TARGET="$(node "$REPO_ROOT/scripts/deploy/ota-target.mjs" "${TARGET_ARGS[@]}")"
CHANNEL="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["channel"])' "$TARGET")"
BASELINE="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["baseline_file"])' "$TARGET")"
if [ "${#TARGET_ARGS[@]}" -gt 0 ]; then
  [ "$(git rev-parse HEAD)" = "${GITHUB_SHA:?missing approved dispatch source}" ] || {
    echo "Production OTA source differs from Dawit's approved dispatch" >&2; exit 1;
  }
fi
MSG="${1:-$(git log -1 --format='%h: %s')}"
# Source checks run before export. Production env checks also compare the
# environment-dependent Google scheme to the actual processed iOS binary.
# A queued mobile push remains publishable when a later API-only push advances
# main. Require a main-line commit, excluding unmerged feature-branch parents,
# rather than equality with a remote ref that can advance during deployment.
# Local and CI writers share the same durable lease with rollback.
# shellcheck source=scripts/deploy/ota-lock.sh
source "$REPO_ROOT/scripts/deploy/ota-lock.sh"
acquire_ota_lock
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' fetch origin main
HEAD_SHA="$(git rev-parse HEAD)"
[ -z "$(git -C "$REPO_ROOT" diff --name-only HEAD origin/main -- apps/mobile packages package.json package-lock.json .npmrc 'babel.config.*' 'metro.config.*')" ] || { echo "Newer mobile inputs exist on main; publish current approved source" >&2; exit 1; }
git rev-list --first-parent origin/main | python3 -c 'import sys; sys.exit(0 if sys.argv[1] in sys.stdin.read().splitlines() else 1)' "$HEAD_SHA" || { echo "Publish only an integrated main-line commit" >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Publish only a clean checkout" >&2; exit 1; }
# A rollback holds both local and CI publication until explicit release approval.
HOLD_STATUS=0
bash "$REPO_ROOT/scripts/deploy/ota-hold.sh" check || HOLD_STATUS=$?
if [ "$HOLD_STATUS" -eq 2 ]; then echo "OTA skipped: rollback recovery hold"; exit 0; fi
[ "$HOLD_STATUS" -eq 0 ] || exit "$HOLD_STATUS"
node "$REPO_ROOT/scripts/deploy/native-compatibility.mjs" "--channel=$CHANNEL"
# Refuse remapped or shared rollout branches. In particular, an automatic
# TestFlight update must never land on a branch serving App Store production.
verify_channel_mapping() {
  local mapping_channel
  local channels=("$CHANNEL")
  if [ "$CHANNEL" = testflight ]; then channels+=(production); fi
  for mapping_channel in "${channels[@]}"; do
    env -u GH_TOKEN -u GITHUB_TOKEN npx eas-cli@18 channel:view "$mapping_channel" --json --non-interactive |
      python3 -c 'import json,sys
value=json.load(sys.stdin)
channel=value["currentPage"] if "currentPage" in value else value
branches=channel["updateBranches"]
mapping=json.loads(channel["branchMapping"])
assert channel["name"]==sys.argv[1] and len(branches)==1 and branches[0]["name"]==sys.argv[1], "Channel must point only to its own branch"
assert mapping=={"version":0,"data":[{"branchId":branches[0]["id"],"branchMappingLogic":"true"}]}, "Channel rollout mapping is unsafe for OTA"
' "$mapping_channel"
  done
}
verify_channel_mapping
# Reconcile against the actual channel iOS update the verified build loads, not
# this push's diff or the Vercel source. API-only survivors can carry an earlier
# unapplied mobile change, while unchanged mobile inputs must not create duplicate OTAs.
# A build loads only its own runtime's updates, so a newer group on another
# runtime (a leftover mismatch, or OTAs to the build this one replaced) says
# nothing about what the verified build runs.
COMMAND_TMP="${TMPDIR:-${RUNNER_TEMP:?owned command temporary directory required}}"
APPLIED_LIST="$(mktemp "$COMMAND_TMP/fitsy-ota-applied-list.XXXXXX")"
APPLIED_VIEW="$(mktemp "$COMMAND_TMP/fitsy-ota-applied-view.XXXXXX")"
VERIFIED_RUNTIME="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["runtime_version"])' "$REPO_ROOT/$BASELINE")"
env -u GH_TOKEN -u GITHUB_TOKEN npx eas-cli@18 update:list --branch "$CHANNEL" --runtime-version "$VERIFIED_RUNTIME" --limit 1 --json --non-interactive > "$APPLIED_LIST"
APPLIED_GROUP="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); rows=(d["currentPage"] if "currentPage" in d else d["updates"]) if isinstance(d,dict) else d; assert isinstance(rows,list) and len(rows)<=1; print(rows[0]["group"] if rows else "")' "$APPLIED_LIST")"
if [ -n "$APPLIED_GROUP" ]; then
  env -u GH_TOKEN -u GITHUB_TOKEN npx eas-cli@18 update:view "$APPLIED_GROUP" --json > "$APPLIED_VIEW"
else
  # With no update on its runtime yet, the verified build runs its embedded source.
  printf '[]' > "$APPLIED_VIEW"
fi
APPLICABLE=0
python3 - "$APPLIED_VIEW" "$APPLIED_GROUP" "$HEAD_SHA" "$REPO_ROOT" "$BASELINE" "$CHANNEL" <<'PYCODE' || APPLICABLE=$?
import json, re, subprocess, sys
updates = json.load(open(sys.argv[1]))
baseline = json.load(open(sys.argv[4] + '/' + sys.argv[5]))
if sys.argv[2]:
    ios = [row for row in updates if row['platform'] == 'ios' and row['group'] == sys.argv[2]]
    assert len(ios) == 1 and not ios[0].get('isRollBackToEmbedded'), 'missing actual channel iOS source'
    # EAS applies the runtime filter server-side; the build matches this iOS update's own runtime, so check it here too.
    assert ios[0]['runtimeVersion'] == baseline['runtime_version'], 'channel iOS source runs another runtime'
    source = ios[0]['gitCommitHash']
else:
    # A local-only build-number commit is not in main's history; its integrated parent is.
    source = baseline.get('integrated_source_sha') or baseline['source_sha']
assert re.fullmatch('[0-9a-f]{40}', source), 'missing full channel update commit'
# A feature parent or absent source cannot establish the currently applied inputs.
main = subprocess.check_output(['git', 'rev-list', '--first-parent', 'origin/main'], text=True, cwd=sys.argv[4]).splitlines()
assert source in main, 'channel update source is not known integrated main history'
paths = ['apps/mobile', 'packages', 'package.json', 'package-lock.json', '.npmrc', 'babel.config.*', 'metro.config.*']
changed = subprocess.check_output(['git', 'diff', '--name-only', source, sys.argv[3], '--', *paths], text=True, cwd=sys.argv[4])
if not changed.strip():
    print(f'OTA not applicable: verified {sys.argv[6]} iOS source already has these mobile inputs')
    sys.exit(3)
print('Unapplied mobile inputs:\n' + changed)
PYCODE
rm -f "$APPLIED_LIST" "$APPLIED_VIEW"
[ "$APPLICABLE" -ne 3 ] || exit 0
[ "$APPLICABLE" -eq 0 ] || { echo "Cannot establish $CHANNEL iOS update source; reconcile before publishing" >&2; exit 1; }
env -u GH_TOKEN -u GITHUB_TOKEN npx eas-cli@18 env:exec production "node ../../scripts/deploy/native-compatibility.mjs --production-env --channel=$CHANNEL" --non-interactive
# No Android production binary has been verified. Never publish Android using
# the iOS proof or infer safety merely from an unchanged appVersion runtime.
mkdir -p "$REPO_ROOT/.evidence/ota"
RESULT="$(mktemp "$REPO_ROOT/.evidence/ota/result.XXXXXX")"
OTA_MUTATION_IN_PROGRESS=1
env -u GH_TOKEN -u GITHUB_TOKEN npx eas-cli@18 update --platform ios --branch "$CHANNEL" --environment production --non-interactive --message "$MSG" --json > "$RESULT"
GROUP="$(python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));d=d[0] if isinstance(d,list) else d;print(d.get("group") or d.get("id",""))' "$RESULT")"
[ -n "$GROUP" ] || { echo "eas update returned no group id" >&2; exit 1; }
echo "update group: $GROUP"
# eas update resolves the runtime itself, so the fingerprint comparison before export cannot prove what it published.
# A build loads only updates for its own runtime. Check before anything else, so no later failure can hide a mismatch;
# a failure here keeps the release lease, because the published group needs reconciling.
python3 - "$RESULT" "$REPO_ROOT/$BASELINE" "$GROUP" "$CHANNEL" <<'PUBLISHED_RUNTIME'
import json, sys
published = json.load(open(sys.argv[1]))
binary = json.load(open(sys.argv[2]))
group, channel, expected = sys.argv[3], sys.argv[4], binary['runtime_version']
rows = published if isinstance(published, list) else [published]
found = sorted({f"{row.get('platform')} runtime {row.get('runtimeVersion')}" for row in rows})
if found == [f'ios runtime {expected}']:
    print(f"published runtime {expected} matches verified {channel} build {binary['build_number']}")
    sys.exit(0)
got = ', '.join(found) or 'no update'
print(f"::error title=OTA runtime mismatch::{channel} group {group} was published as {got}, but verified build {binary['build_number']} runs {expected}. No verified build loads it.", file=sys.stderr)
print(f"OTA RUNTIME MISMATCH: {channel} group {group} was published as {got}.", file=sys.stderr)
print(f"The verified {channel} build {binary['build_number']} (EAS build {binary['eas_build_id']}) runs {expected}, so it never loads this update; an older build on that runtime could.", file=sys.stderr)
print("Find why EAS resolved a different runtime, then delete this group or republish a verified earlier group over it before deleting the lease (docs/engineering/devops/ios-ota-baseline.md).", file=sys.stderr)
sys.exit(1)
PUBLISHED_RUNTIME
# Sentry source-map upload runs with EAS's non-public build environment.
# Keep provider output private; a failed upload leaves the existing release lease
# held because the group is already published and needs reconciliation.
SENTRY_LOG="$(mktemp "$REPO_ROOT/.evidence/ota/sentry.XXXXXX")"
SENTRY_UPLOAD_COMMAND="$(cat <<'SENTRY_UPLOAD'
# EAS env:exec uses the system /bin/sh, including Dash on Ubuntu.
set -eu
if [ -z "${EXPO_PUBLIC_SENTRY_DSN:-}" ]; then
  echo 'Sentry inactive: no mobile DSN configured'
  exit 0
fi
: "${SENTRY_ORG:?Sentry organization missing}"
: "${SENTRY_PROJECT:?Sentry project missing}"
: "${SENTRY_AUTH_TOKEN:?Sentry build upload token missing}"
# The vendor uploader warns but exits successfully when no maps are found.
# Require the exact exported iOS bundle/map and its injected debug ID first.
python3 - <<'MAP_CHECK'
import json, pathlib, uuid
root = pathlib.Path('dist').resolve()
metadata = json.loads((root / 'metadata.json').read_text())
bundle = (root / metadata['fileMetadata']['ios']['bundle']).resolve()
assert bundle.is_relative_to(root) and bundle.is_file(), 'missing exported iOS bundle'
source_map = json.loads(pathlib.Path(str(bundle) + '.map').read_text())
uuid.UUID(source_map.get('debugId') or source_map['debug_id'])
assert source_map.get('sources'), 'empty iOS source map'
MAP_CHECK
npx --no-install sentry-expo-upload-sourcemaps dist
SENTRY_UPLOAD
)"
if ! env -u GH_TOKEN -u GITHUB_TOKEN python3 - "$SENTRY_LOG" "$SENTRY_UPLOAD_COMMAND" <<'SENTRY_EXEC'
import os, signal, subprocess, sys
with open(sys.argv[1], 'wb') as output:
    child = subprocess.Popen(['npx', 'eas-cli@18', 'env:exec', 'production', sys.argv[2], '--non-interactive'],
                             stdout=output, stderr=output, start_new_session=True)
    try:
        sys.exit(child.wait(timeout=120))
    except subprocess.TimeoutExpired:
        os.killpg(child.pid, signal.SIGTERM)
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
        sys.exit(1)
SENTRY_EXEC
then
  echo "Sentry source-map upload failed for published group $GROUP; reconcile the retained release lease. Private log: $SENTRY_LOG" >&2
  exit 1
fi
# Verify: the newest update on the selected branch must be OUR group.
sleep 5
LATEST="$(env -u GH_TOKEN -u GITHUB_TOKEN npx eas-cli@18 update:list --branch "$CHANNEL" --limit 1 --json --non-interactive | python3 -c 'import json,sys;d=json.load(sys.stdin);u=(d.get("currentPage") or d.get("updates") or d or [{}])[0];print(u.get("group") or u.get("id",""))')"
if [ "$LATEST" != "$GROUP" ]; then
  echo "VERIFY FAILED: newest $CHANNEL update is $LATEST, expected $GROUP" >&2
  exit 1
fi
BUNDLE_RECEIPT="$(mktemp "$REPO_ROOT/.evidence/ota/bundle.XXXXXX")"
python3 "$REPO_ROOT/scripts/deploy/ota-bundle-identity.py" "$GROUP" --baseline "$REPO_ROOT/$BASELINE" > "$BUNDLE_RECEIPT"
verify_channel_mapping
OTA_MUTATION_IN_PROGRESS=0
echo "verified: $CHANNEL branch serves group $GROUP. See ios-ota-baseline.md for channel-specific recovery."
