#!/usr/bin/env bash
# Writes the git-ignored dev mobile env from the kept dev Supabase URL, dev anon key and RevenueCat test key.
# Run only through infinitary-secrets-axi inject from the checkout root, which passes the three values as
# environment variables and prints none. Keep this file fixed: its content is the fingerprint an Always allow covers.
set -euo pipefail
exec bash scripts/dev/write-mobile-dev-env.sh
