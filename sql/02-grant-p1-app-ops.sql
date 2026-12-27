-- Post-migration least-privilege grants on refergo_ops (run AFTER Drizzle migrate.ts).
-- Invoke with:
--   psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -f sql/02-grant-p1-app-ops.sql

REVOKE ALL ON SCHEMA refergo_ops FROM PUBLIC;
GRANT USAGE ON SCHEMA refergo_ops TO p1_app, p1_backup;

REVOKE ALL ON ALL TABLES IN SCHEMA refergo_ops FROM PUBLIC, p1_app, p1_backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA refergo_ops FROM PUBLIC, p1_app, p1_backup;

-- Explicit per-table DML for p1_app (no UPDATE on append-only audit_log;
-- demo_sessions requires UPDATE for SELECT ... FOR UPDATE row locks;
-- ip_session_limits requires UPDATE for INSERT ... ON CONFLICT DO UPDATE).
GRANT SELECT, INSERT, DELETE ON TABLE
    refergo_ops.audit_log
TO p1_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    refergo_ops.demo_sessions,
    refergo_ops.ip_session_limits,
    refergo_ops.session_takeover_overrides,
    refergo_ops.escalation_triage_overrides,
    refergo_ops.delivery_resolution_overrides,
    refergo_ops.payment_reviews
TO p1_app;

-- Required sequence grants for INSERTs into BIGSERIAL columns.
GRANT USAGE, SELECT ON SEQUENCE
    refergo_ops.payment_reviews_id_seq,
    refergo_ops.audit_log_id_seq
TO p1_app;

-- Read-only backup access across all refergo_ops tables and sequences.
GRANT SELECT ON ALL TABLES IN SCHEMA refergo_ops TO p1_backup;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA refergo_ops TO p1_backup;
