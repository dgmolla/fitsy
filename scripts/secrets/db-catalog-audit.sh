#!/usr/bin/env bash
# Runs Fitsy's read-only Supabase catalog audit with a kept fitsy_audit_readonly URL, which only infinitary-secrets-axi injects.
# Usage, from the checkout root: bash scripts/secrets/db-catalog-audit.sh <prod|dev>
# It refuses any other project or role, reads catalogs only (never application rows) inside a READ ONLY transaction,
# and writes .evidence/security-audit/<target>.json (gitignored). Keep this file fixed: its content is the fingerprint an Always allow covers.
set -euo pipefail
case "${1:-}" in
  prod|dev) target="$1" ;;
  *) echo "db-catalog-audit: use prod or dev" >&2; exit 2 ;;
esac
: "${SECURITY_AUDIT_DATABASE_URL:?read-only audit URL must be injected}"
mkdir -p .evidence/security-audit
exec node --input-type=module - "$target" <<'NODE'
import { createRequire } from 'node:module';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const target = process.argv[2];
const refs = { prod: 'zaxkmjqozvmbifiwbxps', dev: 'kegycybiruksmrzvniha' };
const ROLE = 'fitsy_audit_readonly';
const out = `.evidence/security-audit/${target}.json`;
const report = { target, ref: refs[target], startedAt: new Date().toISOString(), stage: 'target', sections: {} };
const save = () => {
  const text = JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? value.toString() : value, 2);
  writeFileSync(`${out}.tmp`, text + '\n', { mode: 0o600 });
  renameSync(`${out}.tmp`, out);
};
const fail = (code, reason) => { report.failed = reason; save(); process.exit(code); };

// Target identity, without ever writing the URL: exact project and the audit role only.
const raw = process.env.SECURITY_AUDIT_DATABASE_URL;
delete process.env.SECURITY_AUDIT_DATABASE_URL;
let url;
try { url = new URL(raw); } catch { fail(3, 'invalid URL'); }
const user = decodeURIComponent(url.username);
const hostRef = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname)?.[1];
const userRef = /\.([a-z0-9]{20})$/.exec(user)?.[1];
const optionRef = /^reference=([a-z0-9]{20})$/.exec(url.searchParams.get('options') ?? '')?.[1];
const routed = [hostRef, userRef, optionRef].filter(Boolean);
const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname);
const roleName = userRef ? user.slice(0, -(userRef.length + 1)) : user;
if (!['postgres:', 'postgresql:'].includes(url.protocol) || !(hostRef || (pooler && (userRef || optionRef))) ||
    routed.length === 0 || routed.some(ref => ref !== refs[target])) fail(3, 'URL is not the exact project for this target');
if (roleName !== ROLE) fail(3, 'URL does not use the read-only audit role');
url.searchParams.set('sslmode', 'require');
url.searchParams.set('connection_limit', '1');
url.searchParams.set('connect_timeout', '10');
url.searchParams.set('pool_timeout', '10');
if (pooler && url.port === '6543') url.searchParams.set('pgbouncer', 'true');

const require = createRequire(`${process.cwd()}/package.json`);
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient({ datasourceUrl: url.toString() });

// The repository's sanctioned audit file, SELECT statements only.
const auditSql = readFileSync('scripts/security/supabase-audit.sql', 'utf8')
  .split('\n').filter(line => !line.trim().startsWith('--')).join('\n')
  .split(';').map(part => part.trim()).filter(part => /^select\b/i.test(part));
const auditNames = ['public_tables_rls', 'public_client_acls', 'postgis_metadata_effective', 'policies', 'default_acls', 'storage_buckets'];
const clients = `r.rolname IN ('anon', 'authenticated')`;
const system = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_toast%' AND n.nspname NOT LIKE 'pg\\_temp%'`;
const extra = {
  migrations: `SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back
    FROM public._prisma_migrations WHERE migration_name IN ('20261027170000_server_only_data_access',
      '20261028120000_pipeline_writer_roles', '20261029000000_private_public_schema',
      '20261029010000_widget_search_tokens', '20261117080000_feedback_report_block') ORDER BY 1`,
  latest_migration: `SELECT max(migration_name) AS latest, count(*)::int AS applied
    FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
  client_schema_usage: `SELECT n.nspname AS schema_name, pg_get_userbyid(n.nspowner) AS schema_owner, r.rolname AS client_role,
      has_schema_privilege(r.oid, n.oid, 'USAGE') AS usage,
      EXISTS (SELECT 1 FROM aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'USAGE') AS public_pseudo_role_usage
    FROM pg_namespace n CROSS JOIN pg_roles r WHERE ${clients} AND ${system} ORDER BY 1, 3`,
  client_reachable_without_rls: `SELECT n.nspname AS schema_name, c.relname AS name, c.relkind::text AS kind,
      c.relrowsecurity AS rls_enabled, pg_get_userbyid(c.relowner) AS owner, e.extname AS extension, r.rolname AS client_role,
      has_schema_privilege(r.oid, n.oid, 'USAGE') AS schema_usage,
      has_table_privilege(r.oid, c.oid, 'SELECT') AS table_select,
      has_any_column_privilege(r.oid, c.oid, 'SELECT') AS any_column_select,
      (has_table_privilege(r.oid, c.oid, 'INSERT') OR has_table_privilege(r.oid, c.oid, 'UPDATE') OR
       has_table_privilege(r.oid, c.oid, 'DELETE')) AS table_write
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN pg_roles r
    LEFT JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
      AND d.refclassid = 'pg_extension'::regclass
    LEFT JOIN pg_extension e ON e.oid = d.refobjid
    WHERE ${clients} AND ${system} AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND (NOT c.relrowsecurity OR c.relkind IN ('v', 'm', 'f'))
      AND (has_any_column_privilege(r.oid, c.oid, 'SELECT') OR has_table_privilege(r.oid, c.oid, 'INSERT') OR
           has_any_column_privilege(r.oid, c.oid, 'UPDATE') OR has_table_privilege(r.oid, c.oid, 'DELETE'))
    ORDER BY 1, 2, 7`,
  // Supabase splinter lint 0013, which raises the rls_disabled_in_public alert.
  lint_0013_rls_disabled_in_public: `SELECT n.nspname AS schema_name, c.relname AS name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON c.relnamespace = n.oid
    WHERE c.relkind = 'r' AND NOT c.relrowsecurity
      AND (pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') OR pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT'))
      AND n.nspname = any(array(select trim(unnest(string_to_array(coalesce(current_setting('pgrst.db_schemas', 't'), 'public'), ',')))))
      AND n.nspname NOT IN ('_timescaledb_cache', '_timescaledb_catalog', '_timescaledb_config', '_timescaledb_internal', 'auth', 'cron',
        'extensions', 'graphql', 'graphql_public', 'information_schema', 'net', 'pgmq', 'pgroonga', 'pgsodium', 'pgsodium_masks', 'pgtle',
        'pgbouncer', 'pg_catalog', 'realtime', 'repack', 'storage', 'supabase_functions', 'supabase_migrations', 'tiger', 'topology', 'vault')
    ORDER BY 1, 2`,
  pgrst_db_schemas_setting: `SELECT current_setting('pgrst.db_schemas', true) AS db_schemas`,
  // Only exposed-schema settings: database and role settings can also hold unrelated secrets.
  pgrst_role_settings: `SELECT coalesce(r.rolname, '(all roles)') AS role_name, cfg AS setting
    FROM pg_db_role_setting s LEFT JOIN pg_roles r ON r.oid = s.setrole CROSS JOIN LATERAL unnest(s.setconfig) cfg
    WHERE cfg LIKE 'pgrst.db\\_schemas=%' OR cfg LIKE 'pgrst.db\\_extra\\_search\\_path=%' ORDER BY 1, 2`,
  // Supabase's knowledge-base diagnostics for PostGIS in public.
  postgis_kb_schema: `SELECT extnamespace::regnamespace::text AS postgis_schema, extversion,
      has_table_privilege('anon', extnamespace::regnamespace || '.spatial_ref_sys', 'insert, update, delete') AS anon_can_write
    FROM pg_extension WHERE extname = 'postgis'`,
  postgis_kb_changes: `SELECT n_tup_upd AS rows_updated, n_tup_del AS rows_deleted,
      (SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()) AS stats_reset
    FROM pg_stat_user_tables WHERE relname = 'spatial_ref_sys'`,
  spatial_ref_sys_reference_rows: `SELECT count(*)::int AS rows, count(*) FILTER (WHERE srid IN (4326, 3857))::int AS core_srids,
      count(*) FILTER (WHERE srid > 900000)::int AS high_srids FROM public.spatial_ref_sys`,
  security_definer_functions_in_public: `SELECT p.oid::regprocedure::text AS function_name, r.rolname AS client_role,
      has_function_privilege(r.oid, p.oid, 'EXECUTE') AS can_execute,
      has_schema_privilege(r.oid, p.pronamespace, 'USAGE') AS schema_usage
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace CROSS JOIN pg_roles r
    WHERE n.nspname = 'public' AND p.prosecdef AND ${clients} ORDER BY 1, 2`,
  client_role_memberships: `SELECT r.rolname AS client_role, m.roleid::regrole::text AS member_of
    FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE ${clients} ORDER BY 1, 2`,
  extensions: `SELECT extname, extnamespace::regnamespace::text AS schema_name, extversion, pg_get_userbyid(extowner) AS owner
    FROM pg_extension ORDER BY 1`,
  // What a PostGIS move or removal would touch: names only, never rows or function bodies.
  postgis_typed_columns: `SELECT n.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name,
      format_type(a.atttypid, a.atttypmod) AS column_type
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_type t ON t.oid = a.atttypid
    WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND t.typname IN ('geometry', 'geography', 'box2d', 'box3d', 'raster')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    ORDER BY 1, 2, 3`,
  // Objects outside any extension that a DROP EXTENSION postgis CASCADE would remove.
  postgis_dependents: `WITH members AS (SELECT classid, objid FROM pg_depend
        WHERE refclassid = 'pg_extension'::regclass AND deptype = 'e'),
      postgis AS (SELECT d.classid, d.objid FROM pg_depend d JOIN pg_extension e ON e.oid = d.refobjid
        WHERE d.refclassid = 'pg_extension'::regclass AND e.extname = 'postgis' AND d.deptype = 'e'),
      dep AS (SELECT d.classid, d.objid, CASE d.classid
          WHEN 'pg_class'::regclass THEN d.objid
          WHEN 'pg_rewrite'::regclass THEN (SELECT ev_class FROM pg_rewrite WHERE oid = d.objid)
          WHEN 'pg_attrdef'::regclass THEN (SELECT adrelid FROM pg_attrdef WHERE oid = d.objid)
          WHEN 'pg_constraint'::regclass THEN (SELECT nullif(conrelid, 0) FROM pg_constraint WHERE oid = d.objid)
          WHEN 'pg_trigger'::regclass THEN (SELECT tgrelid FROM pg_trigger WHERE oid = d.objid) END AS relid
        FROM pg_depend d JOIN postgis p ON p.classid = d.refclassid AND p.objid = d.refobjid
        WHERE d.deptype IN ('n', 'a') AND d.classid IN ('pg_class'::regclass, 'pg_rewrite'::regclass,
          'pg_attrdef'::regclass, 'pg_constraint'::regclass, 'pg_trigger'::regclass, 'pg_proc'::regclass))
    SELECT DISTINCT pg_describe_object(dep.classid, dep.objid, 0) AS dependent, dep.relid::regclass::text AS on_relation
    FROM dep
    WHERE NOT EXISTS (SELECT 1 FROM members m WHERE m.classid = dep.classid AND m.objid = dep.objid)
      AND (dep.relid IS NULL OR NOT EXISTS (SELECT 1 FROM members m WHERE m.classid = 'pg_class'::regclass AND m.objid = dep.relid))
      AND (dep.relid IS NULL OR (SELECT relkind FROM pg_class WHERE oid = dep.relid) <> 'c')
    ORDER BY 1 LIMIT 200`,
  postgis_named_in_functions: `SELECT p.oid::regprocedure::text AS function_name,
      EXISTS (SELECT 1 FROM unnest(p.proconfig) s WHERE s LIKE 'search\\_path=%') AS pins_search_path
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.prosrc ~* '\\m(st_\\w+|geometry|geography)\\M'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    ORDER BY 1`,
  login_role_search_paths: `SELECT r.rolname AS role_name, cfg AS setting
    FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole CROSS JOIN LATERAL unnest(s.setconfig) cfg
    WHERE r.rolname IN ('fitsy_app', 'pipeline_writer', 'fitsy_audit_readonly', 'postgres', 'authenticator')
      AND cfg LIKE 'search\\_path=%' ORDER BY 1`,
  rls_event_triggers: `SELECT evtname, evtevent, evtenabled::text AS enabled, evtfoid::regproc::text AS function_name,
      pg_get_userbyid(evtowner) AS owner, evttags FROM pg_event_trigger ORDER BY 1`,
};

const queries = [...auditSql.map((sql, index) => [auditNames[index] ?? `audit_${index}`, sql]), ...Object.entries(extra)];
const errorOf = error => ({ code: error?.meta?.code ?? error?.code ?? 'unknown',
  message: String(error?.meta?.message ?? '').slice(0, 300) });

try {
  report.stage = 'connect';
  await prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '10s'");
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '2s'");
    report.stage = 'identity';
    const [identity] = await tx.$queryRawUnsafe(`SELECT current_user AS name, current_database() AS database_name,
        current_setting('server_version') AS server_version,
        current_setting('default_transaction_read_only') AS default_read_only,
        current_setting('transaction_read_only') AS transaction_read_only,
        NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS safe_attributes
      FROM pg_roles WHERE rolname = current_user`);
    report.identity = identity;
    if (identity?.name !== ROLE || identity.transaction_read_only !== 'on' || !identity.safe_attributes) {
      throw Object.assign(new Error('identity'), { code: 'IDENTITY_REFUSED' });
    }
    report.stage = 'audit';
    report.auditFileStatements = auditSql.length;
    for (const [name, sql] of queries) {
      await tx.$executeRawUnsafe('SAVEPOINT audit_query');
      try {
        const rows = await tx.$queryRawUnsafe(`SELECT to_jsonb(q) AS row FROM (${sql}) q`);
        report.sections[name] = rows.map(row => row.row);
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT audit_query');
      } catch (error) {
        report.sections[name] = { error: errorOf(error) };
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT audit_query');
      }
    }
  }, { maxWait: 20_000, timeout: 120_000 });
  report.stage = 'done';
  report.finishedAt = new Date().toISOString();
  save();
} catch (error) {
  const code = error?.code === 'IDENTITY_REFUSED' ? 5 : report.stage === 'connect' ? 4 : 6;
  report.error = report.stage === 'connect' ? { code: error?.errorCode ?? error?.code ?? 'unknown' } : errorOf(error);
  fail(code, `stopped at ${report.stage}`);
} finally {
  await prisma.$disconnect().catch(() => {});
}
NODE
