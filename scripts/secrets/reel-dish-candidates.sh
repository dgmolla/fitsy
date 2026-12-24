#!/usr/bin/env bash
# Lists DEV restaurants and dish estimates near a point for reel planning, with the kept DEV read-only database URL.
# Run from the checkout root through infinitary-secrets-axi inject. Keep this file fixed: its content is the fingerprint an Always allow covers.
set -euo pipefail
: "${DEV_DB_READONLY_URL:?DEV read-only database URL must be injected}"
exec node scripts/reels/dish-candidates.mjs "$@"
