#!/usr/bin/env bash
# Runs one of Fitsy's PostHog scripts with the kept PostHog personal key, which only infinitary-secrets-axi injects.
# Usage: bash scripts/secrets/posthog.sh <clear-stale-test-flag|launch-dashboard> <command> [args...]
# The script name is allowlisted here, so the fixed wrapper cannot run any other program with the key.
set -euo pipefail
case "${1:-}" in
  clear-stale-test-flag|launch-dashboard) script="scripts/posthog/$1.mjs" ;;
  *) echo "posthog wrapper: unknown script '${1:-}'; use clear-stale-test-flag or launch-dashboard" >&2; exit 1 ;;
esac
shift
: "${POSTHOG_PERSONAL_API_KEY:?PostHog personal key must be injected}"
exec node "$script" "$@"
