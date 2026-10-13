-- Staging is persistent so a killed process cannot affect the production tables.
-- The next run clears it only after obtaining the sync advisory lock.
CREATE TABLE IF NOT EXISTS climer.clients_staging
  (LIKE climer.clients INCLUDING ALL);
CREATE TABLE IF NOT EXISTS climer.client_phones_staging
  (LIKE climer.client_phones INCLUDING ALL);
CREATE TABLE IF NOT EXISTS climer.client_emails_staging
  (LIKE climer.client_emails INCLUDING ALL);

ALTER TABLE climer.sync_runs
  ADD COLUMN IF NOT EXISTS duration_ms BIGINT,
  ADD COLUMN IF NOT EXISTS table_counts JSONB;
