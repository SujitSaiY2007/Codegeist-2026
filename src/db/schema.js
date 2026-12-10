import { migrationRunner } from '@forge/sql';

/**
 * ContextLock schema. Every statement is idempotent, and migrations are
 * applied lazily by the first function that touches storage, so the app works
 * the moment it is installed instead of waiting for the hourly trigger.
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

const runner = migrationRunner
  .enqueue('v001_create_lock', CREATE_LOCK)
  .enqueue('v002_create_pin', CREATE_PIN)
  .enqueue('v003_create_drift', CREATE_DRIFT)
  .enqueue('v004_create_receipt', CREATE_RECEIPT);

let ready = null;

export function ensureSchema() {
  if (!ready) {
    ready = runner.run().catch((error) => {
      ready = null;
      throw error;
    });
  }
  return ready;
}

/** Scheduled trigger and install hook: applies pending migrations. */
export async function applyMigrations() {
  const applied = await ensureSchema();
  console.log('ContextLock migrations applied:', applied);
  return applied;
}
