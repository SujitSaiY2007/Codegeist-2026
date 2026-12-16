import { migrationRunner } from '@forge/sql';

/**
 * Specmoor schema. Every statement is idempotent. Migrations run on install,
 * on upgrade and once a day, and a query that hits a missing table or column
 * applies them on the spot (see db/repo.js), so the app works the moment it is
 * installed without spending two SQL requests on every cold start.
 */

export const CREATE_LOCK = `
CREATE TABLE IF NOT EXISTS cl_lock (
  issue_key VARCHAR(64) NOT NULL PRIMARY KEY,
  issue_id VARCHAR(32),
  project_key VARCHAR(32),
  summary VARCHAR(512),
  state VARCHAR(16) NOT NULL DEFAULT 'active',
  locked_at BIGINT NOT NULL,
  locked_by VARCHAR(128),
  locked_reason VARCHAR(32),
  closed_at BIGINT,
  updated_at BIGINT NOT NULL,
  KEY ix_lock_project (project_key)
)`;

export const CREATE_PIN = `
CREATE TABLE IF NOT EXISTS cl_pin (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  issue_key VARCHAR(64) NOT NULL,
  source_type VARCHAR(16) NOT NULL,
  source_id VARCHAR(64) NOT NULL,
  source_title VARCHAR(512),
  source_link VARCHAR(1024),
  relation VARCHAR(32) NOT NULL,
  section_key VARCHAR(255) NOT NULL,
  section_title VARCHAR(512),
  version INT,
  version_label VARCHAR(64),
  content_hash CHAR(64) NOT NULL,
  content_text MEDIUMTEXT,
  pinned_at BIGINT NOT NULL,
  UNIQUE KEY uq_pin (issue_key, source_type, source_id, section_key),
  KEY ix_pin_source (source_type, source_id)
)`;

export const CREATE_DRIFT = `
CREATE TABLE IF NOT EXISTS cl_drift (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  issue_key VARCHAR(64) NOT NULL,
  source_type VARCHAR(16) NOT NULL,
  source_id VARCHAR(64) NOT NULL,
  source_title VARCHAR(512),
  source_link VARCHAR(1024),
  relation VARCHAR(32),
  section_key VARCHAR(255) NOT NULL,
  section_title VARCHAR(512),
  change_type VARCHAR(16) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'material',
  change_markers VARCHAR(128),
  severity_reason VARCHAR(255),
  from_version INT,
  to_version INT,
  from_label VARCHAR(64),
  to_label VARCHAR(64),
  to_hash CHAR(64),
  before_text MEDIUMTEXT,
  after_text MEDIUMTEXT,
  changed_by VARCHAR(128),
  after_done TINYINT NOT NULL DEFAULT 0,
  detected_at BIGINT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  resolution VARCHAR(32),
  resolution_ref VARCHAR(512),
  reviewed_by VARCHAR(128),
  review_note VARCHAR(1024),
  reviewed_at BIGINT,
  KEY ix_drift_issue (issue_key, status),
  KEY ix_drift_source (source_type, source_id)
)`;

export const CREATE_RECEIPT = `
CREATE TABLE IF NOT EXISTS cl_receipt (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  issue_key VARCHAR(64) NOT NULL,
  source_type VARCHAR(16) NOT NULL,
  source_id VARCHAR(64) NOT NULL,
  section_key VARCHAR(255) NOT NULL,
  version INT,
  version_label VARCHAR(64),
  content_hash CHAR(64),
  reader_kind VARCHAR(16) NOT NULL,
  reader_name VARCHAR(128),
  account_id VARCHAR(128),
  read_at BIGINT NOT NULL,
  KEY ix_receipt_issue (issue_key, source_type, source_id, section_key)
)`;

/**
 * Append-only, hash-chained event log. Each event stores the SHA-256 of the
 * previous event of the same work item, so any later edit or deletion breaks
 * the chain and "Verify log" finds it. (seq is unique per work item, so two
 * concurrent writers cannot fork the chain.)
 */
export const CREATE_EVENT = `
CREATE TABLE IF NOT EXISTS cl_event (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  issue_key VARCHAR(64) NOT NULL,
  seq INT NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  actor_kind VARCHAR(16) NOT NULL,
  actor_name VARCHAR(128),
  account_id VARCHAR(128),
  data MEDIUMTEXT,
  created_at BIGINT NOT NULL,
  prev_hash CHAR(64) NOT NULL,
  hash CHAR(64) NOT NULL,
  UNIQUE KEY uq_event_seq (issue_key, seq)
)`;

/**
 * Assumptions: the spec sentences an agent says its work relies on, each
 * tied to the section (and the version of it) it was copied from.
 */
export const CREATE_ASSUMPTION = `
CREATE TABLE IF NOT EXISTS sm_assumption (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  issue_key VARCHAR(64) NOT NULL,
  reader_name VARCHAR(128) NOT NULL,
  source_type VARCHAR(16) NOT NULL,
  source_id VARCHAR(64) NOT NULL,
  section_key VARCHAR(255) NOT NULL,
  section_title VARCHAR(512),
  quote VARCHAR(1024) NOT NULL,
  read_version VARCHAR(64),
  account_id VARCHAR(128),
  created_at BIGINT NOT NULL,
  KEY ix_assumption_issue (issue_key, reader_name)
)`;

const runner = migrationRunner
  .enqueue('v001_create_lock', CREATE_LOCK)
  .enqueue('v002_create_pin', CREATE_PIN)
  .enqueue('v003_create_drift', CREATE_DRIFT)
  .enqueue('v004_create_receipt', CREATE_RECEIPT)
  .enqueue('v005_create_event', CREATE_EVENT)
  // Renamed from ContextLock to Specmoor: move the original cl_ tables to sm_
  // so existing installs keep their data and new installs end up the same.
  .enqueue('v006_rename_lock', 'RENAME TABLE cl_lock TO sm_lock')
  .enqueue('v007_rename_pin', 'RENAME TABLE cl_pin TO sm_pin')
  .enqueue('v008_rename_drift', 'RENAME TABLE cl_drift TO sm_drift')
  .enqueue('v009_rename_receipt', 'RENAME TABLE cl_receipt TO sm_receipt')
  .enqueue('v010_rename_event', 'RENAME TABLE cl_event TO sm_event')
  .enqueue('v011_create_assumption', CREATE_ASSUMPTION)
  // Ship check's Email alerts line looks up the latest email event across the site: index it
  // so that lookup stays a short read instead of a scan of the whole log.
  .enqueue('v012_index_event_type', 'CREATE INDEX ix_event_type ON sm_event (event_type, created_at)');

let ready = null;
let checked = false;

/** True once this container has applied (or confirmed) every migration. */
export function schemaChecked() {
  return checked;
}

export function ensureSchema() {
  if (!ready) {
    ready = runner.run().then((applied) => {
      checked = true;
      return applied;
    }, (error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

/** Daily trigger and install/upgrade hook: applies pending migrations. */
export async function applyMigrations() {
  const applied = await ensureSchema();
  console.log('Specmoor migrations applied:', applied);
  return applied;
}
