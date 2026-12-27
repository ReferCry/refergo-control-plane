-- Pre-migration least-privilege role setup for p1_app (runtime) and p1_backup (pg_dump).
-- Invoke with psql variables (never hardcode passwords in git):
--   psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 \
--     -v app_password='...' -v backup_password='...' \
--     -f sql/01-init-p1-app-role.sql

\if :{?app_password}
\else
  \echo 'ERROR: psql variable app_password is required'
  \quit 1
\endif

\if :{?backup_password}
\else
  \echo 'ERROR: psql variable backup_password is required'
  \quit 1
\endif

SELECT format('CREATE ROLE p1_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p1_app')
\gexec

SELECT format('ALTER ROLE p1_app WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', :'app_password')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p1_app')
\gexec

SELECT format('CREATE ROLE p1_backup LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', :'backup_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p1_backup')
\gexec

SELECT format('ALTER ROLE p1_backup WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', :'backup_password')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p1_backup')
\gexec

-- Role-scoped timeouts prevent global postgresql.conf from aborting pg_dump or DDL migrations.
ALTER ROLE p1_app SET statement_timeout = '5s';
ALTER ROLE p1_app SET lock_timeout = '2s';
ALTER ROLE p1_app SET idle_in_transaction_session_timeout = '5s';

-- Read-only access to refergo_bot baseline for p1_app.
REVOKE ALL ON SCHEMA refergo_bot FROM PUBLIC;
GRANT USAGE ON SCHEMA refergo_bot TO p1_app;
REVOKE ALL ON ALL TABLES IN SCHEMA refergo_bot FROM PUBLIC, p1_app;
GRANT SELECT ON ALL TABLES IN SCHEMA refergo_bot TO p1_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA refergo_bot GRANT SELECT ON TABLES TO p1_app;

-- Explicitly block chat history table from PUBLIC and p1_app.
REVOKE ALL ON TABLE public.refergo_bot_ai_chat_histories FROM PUBLIC, p1_app;

-- Read-only backup access to refergo_bot and public.refergo_bot_ai_chat_histories (incl. sequences for pg_dump).
GRANT USAGE ON SCHEMA refergo_bot TO p1_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA refergo_bot TO p1_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA refergo_bot TO p1_backup;
GRANT SELECT ON TABLE public.refergo_bot_ai_chat_histories TO p1_backup;
GRANT SELECT ON SEQUENCE public.refergo_bot_ai_chat_histories_id_seq TO p1_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA refergo_bot GRANT SELECT ON TABLES TO p1_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA refergo_bot GRANT SELECT ON SEQUENCES TO p1_backup;
