# Security audit helpers

**TL;DR:** Run catalog audits read-only and keep security validation distinct from release acceptance.

`supabase-audit.sql` inspects public-table RLS, client grants and grantors, default grants and Storage configuration without selecting user records.
Run it against an explicitly selected target with `psql "$SECURITY_AUDIT_DATABASE_URL" --set=ON_ERROR_STOP=1 --file=scripts/security/supabase-audit.sql`.
It starts a read-only transaction and uses a bounded statement timeout.
Do not apply migrations, change policies or create fixtures on production during an audit.

```mermaid
flowchart LR
    A[Inspect source and advisory versions] --> B[Read-only live catalog audit]
    B --> C[Reproduce in isolated environment]
    C --> D[Fix and run regressions]
    D --> E[Independent review and owned DB/native acceptance]
```

The existing verifier discovers `scripts/verify/security-schema.test.ts` through the scripts workspace and `apps/api/tests/db/security.db.test.ts` through the API workspace.
The latter checks the migrated catalog against the Prisma model inventory and preserves a real server read.
It also exercises the audit's exact grant query against synthetic ACLs in a read-only transaction, including PUBLIC, anon and authenticated grants.
The audit reads catalog ACLs because `information_schema.role_table_grants` excludes PUBLIC privileges.
Its extension section follows extension membership, including an installation outside `public`, and reports schema access separately from table and column privileges.
The effective privilege functions include PUBLIC and inherited roles; a raw table grant alone does not establish Data API access.
PostgreSQL 17 and later also report the SQL-only MAINTAIN privilege.
Missing database execution is a skipped check, never evidence that a migration works.
Use the canonical owned-database verifier for that stage.

## PostGIS removal

The read-only catalog review for [#577](https://github.com/dgmolla/fitsy/issues/577) found PostGIS's `public.spatial_ref_sys` without RLS.
Migration `20261029000000_private_public_schema` closed client schema USAGE, so nothing in `public` was reachable through the Data API.
Supabase's `rls_disabled_in_public` lint still fired, because it checks table-level SELECT grants with `has_table_privilege`, which ignores schema USAGE, and those grants belong to `supabase_admin`.
Fitsy has no PostGIS columns, indexes, views or functions; distance comes from plain lat/lng columns.
Migration `20261229000000_drop_unused_postgis` therefore runs `DROP EXTENSION IF EXISTS postgis` without CASCADE, which refuses if anything comes to depend on it.
Its `down.sql` re-creates the extension in the `extensions` schema, which restores the stock coordinate rows.
After deployment, the audit's PostGIS section reports nothing and the lint no longer names a table.

`apps/api/tests/db/security.db.test.ts` asserts RLS and zero client grants for every non-extension public table, including raw-SQL tables outside `schema.prisma`.
It cannot see live drift, so use the audit below against dev and production.

`scripts/secrets/db-catalog-audit.sh <prod|dev>` is the kept read-only wrapper for that audit.
It runs only through `infinitary-secrets-axi inject` with the `fitsy_audit_readonly` URL in `SECURITY_AUDIT_DATABASE_URL`, refuses any other project or role, runs the catalog queries in a read-only transaction and writes `.evidence/security-audit/<target>.json`.
The role has no USAGE on the `storage` schema, so the `storage.buckets` statement is recorded as an error and the audit continues.

In Supabase's Monaco editor, replace the entire document using Select All and paste.
Filling its virtual textarea can insert text at the caret instead of replacing the document.
Verify the query before Run and retain any failed SQL attempt as evidence.
Do not save OAuth redirect URLs or credentials in audit artifacts.

Source scans and a keyless export do not establish that a configured release bundle or all historical secrets are clean.
Run full-history gitleaks with redaction, the live dependency advisory scan and the actual release-configuration checks before declaring those surfaces accepted.
