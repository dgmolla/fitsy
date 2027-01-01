#!/usr/bin/env bash
# Refreshes the DEV restaurant subset from PROD exactly as the monthly Dev maintenance job does, with the kept
# fitsy_audit_readonly PROD URL as PROD_DATABASE_URL and the kept DEV URL as POSTGRES_URL_NON_POOLING,
# which only infinitary-secrets-axi injects.
# Run from the checkout root through infinitary-secrets-axi inject. Injected output stays out of the caller's shell,
# so the snapshot's summary and log go to .evidence/dev-snapshot/ (gitignored), with the source route's kind and port
# but never the URL. Keep this file fixed: its content is the fingerprint an Always allow covers.
set -euo pipefail
: "${PROD_DATABASE_URL:?fitsy_audit_readonly PROD URL must be injected}"
: "${POSTGRES_URL_NON_POOLING:?DEV URL must be injected}"
out=.evidence/dev-snapshot
mkdir -p "$out"
node -e 'const u = new URL(process.env.PROD_DATABASE_URL);
console.log(JSON.stringify({ route: u.hostname.endsWith(".pooler.supabase.com") ? "supavisor-pooler" : "direct", port: u.port || "5432" }));' \
  > "$out/source-route.json"
set +e
npx tsx scripts/dev/snapshot.ts > "$out/result.json" 2> "$out/log.txt"
status=$?
set -e
echo "{\"exit\":$status}" > "$out/exit.json"
exit "$status"
