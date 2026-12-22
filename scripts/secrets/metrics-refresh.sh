#!/usr/bin/env bash
# Refreshes the Fitsy metrics snapshot with the kept Axiom token, which only infinitary-secrets-axi injects.
# Run from the checkout root through infinitary-secrets-axi inject. Keep this file fixed: its content is the fingerprint an Always allow covers.
set -euo pipefail
: "${AXIOM_TOKEN:?Axiom query token must be injected}"
exec node scripts/metrics/refresh.mjs
