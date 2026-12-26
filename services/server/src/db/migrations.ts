/**
 * Versioned SQL migrations. Append only — never edit a released migration.
 * Times are ISO-8601 UTC strings; booleans are 0/1; JSON columns are TEXT.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "accounts, library, documents, search",
    sql: /* sql */ `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  region TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  locale TEXT NOT NULL,
  plan TEXT NOT NULL,
  trial_ends_at TEXT,
  trial_used INTEGER NOT NULL DEFAULT 0,
  use_profile TEXT,
  personal_library_id TEXT NOT NULL,
  ai_topup_pages INTEGER NOT NULL DEFAULT 0,
  feed_secret TEXT NOT NULL,
  plan_renews_at TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  renew_notice_for TEXT,
  last_active_at TEXT NOT NULL,
  cold_storage_at TEXT,
  cold_warnings TEXT NOT NULL DEFAULT '[]',
  deletion_scheduled_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX accounts_email ON accounts(email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX accounts_phone ON accounts(phone) WHERE phone IS NOT NULL;

CREATE TABLE verification_codes (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  data TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX verification_codes_lookup ON verification_codes(purpose, target_hash, created_at);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX devices_account ON devices(account_id);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'app',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);

CREATE TABLE libraries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  owner_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sensitive INTEGER NOT NULL DEFAULT 0,
  system_key TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX folders_sibling_name ON folders(library_id, ifnull(parent_id, ''), lower(name));
CREATE INDEX folders_library ON folders(library_id);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  owner_account_id TEXT NOT NULL,
  folder_id TEXT NOT NULL REFERENCES folders(id),
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  document_date TEXT,
  captured_at TEXT NOT NULL,
  pages INTEGER NOT NULL,
  sensitivity TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  needs_review INTEGER NOT NULL DEFAULT 0,
  current_version INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  content_sha256 TEXT NOT NULL,
  language TEXT,
  type_confidence REAL,
  trashed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX documents_library ON documents(library_id, trashed_at);
CREATE INDEX documents_folder ON documents(folder_id, trashed_at);
CREATE INDEX documents_owner ON documents(owner_account_id);
CREATE INDEX documents_sha ON documents(owner_account_id, content_sha256);

CREATE TABLE document_versions (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  meta TEXT NOT NULL,
  author TEXT NOT NULL,
  reason TEXT,
  parent_number INTEGER,
  label TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (document_id, number)
);
CREATE INDEX document_versions_blob ON document_versions(blob_key);

CREATE TABLE document_tags (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (document_id, tag)
);
CREATE INDEX document_tags_tag ON document_tags(tag);

CREATE TABLE document_fields (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  key TEXT NOT NULL,
  value_text TEXT,
  value_num REAL,
  value_date TEXT,
  PRIMARY KEY (document_id, idx)
);
CREATE INDEX document_fields_key ON document_fields(key, document_id);

-- page 0 = metadata line (title, type, folder, tags, field values); 1..n = page text
CREATE TABLE document_pages (
  id INTEGER PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  text TEXT NOT NULL,
  norm TEXT NOT NULL
);
CREATE INDEX document_pages_doc ON document_pages(document_id, page);

CREATE TABLE sync_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id TEXT NOT NULL,
  folder_id TEXT,
  document_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  version_number INTEGER NOT NULL,
  folder_path TEXT NOT NULL,
  title TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX sync_changes_library ON sync_changes(library_id, seq);
CREATE INDEX sync_changes_folder ON sync_changes(folder_id, seq);

CREATE TABLE smart_folders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE filing_rules (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  rules TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE temp_blobs (
  key TEXT PRIMARY KEY,
  account_id TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX temp_blobs_expiry ON temp_blobs(expires_at);
`,
  },
  {
    version: 2,
    name: "reminders, notifications, profile cards, mistakes, packets, storage targets, exports",
    sql: /* sql */ `
CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  mistake_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  field_key TEXT,
  due_date TEXT NOT NULL,
  lead_times TEXT NOT NULL,
  next_fire_at TEXT,
  enabled INTEGER NOT NULL,
  assignees TEXT,
  user_modified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX reminders_account ON reminders(account_id, due_date);
CREATE INDEX reminders_fire ON reminders(enabled, next_fire_at);
CREATE INDEX reminders_document ON reminders(document_id);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  channels TEXT NOT NULL,
  link TEXT,
  dedupe_key TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX notifications_account ON notifications(account_id, created_at);
CREATE UNIQUE INDEX notifications_dedupe ON notifications(account_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE notification_deliveries (
  id INTEGER PRIMARY KEY,
  notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX notification_deliveries_pending ON notification_deliveries(status, next_attempt_at);

CREATE TABLE push_tokens (
  token TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX push_tokens_account ON push_tokens(account_id);

CREATE TABLE profile_cards (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  relation TEXT NOT NULL,
  display_name_enc TEXT NOT NULL,
  values_enc TEXT NOT NULL,
  sensitive_consent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX profile_cards_account ON profile_cards(account_id);

CREATE TABLE mistakes (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL,
  page INTEGER NOT NULL,
  box TEXT NOT NULL,
  subject TEXT NOT NULL,
  knowledge_point TEXT,
  cause TEXT,
  difficulty INTEGER,
  status TEXT NOT NULL,
  step INTEGER NOT NULL,
  next_review_date TEXT,
  image_url TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX mistakes_account ON mistakes(account_id, next_review_date);

CREATE TABLE packets (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  template_id TEXT,
  purpose TEXT,
  items TEXT NOT NULL,
  destination_preset_id TEXT,
  outputs TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX packets_account ON packets(account_id);

CREATE TABLE storage_targets (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  account_label TEXT,
  root_path TEXT NOT NULL,
  scope TEXT,
  sync_state TEXT NOT NULL,
  last_synced_at TEXT,
  remote_access INTEGER NOT NULL DEFAULT 0,
  write_sidecars INTEGER NOT NULL DEFAULT 0,
  version_retention TEXT,
  credentials_enc TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX storage_targets_account ON storage_targets(account_id);

CREATE TABLE exports (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  blob_key TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  expires_at TEXT NOT NULL
);

CREATE TABLE ai_usage (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  pages INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, period)
);

CREATE TABLE mcp_usage (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);
`,
  },
  {
    version: 3,
    name: "share links, inbox links, family, hand-off",
    sql: /* sql */ `
CREATE TABLE share_links (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT NOT NULL,
  document_ids TEXT NOT NULL,
  pages TEXT,
  expires_at TEXT NOT NULL,
  password_hash TEXT,
  extraction_code_enc TEXT,
  allow_download INTEGER NOT NULL,
  watermark_text TEXT,
  require_email INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by_client_id TEXT,
  failed_unlocks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  view_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX share_links_account ON share_links(account_id);

CREATE TABLE share_access (
  id INTEGER PRIMARY KEY,
  share_link_id TEXT NOT NULL REFERENCES share_links(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  approx_region TEXT,
  verified_email TEXT
);
CREATE INDEX share_access_link ON share_access(share_link_id, at);

CREATE TABLE share_reports (
  id TEXT PRIMARY KEY,
  share_link_id TEXT NOT NULL REFERENCES share_links(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE inbox_links (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT NOT NULL,
  name TEXT NOT NULL,
  items TEXT NOT NULL,
  destination_folder_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  max_submissions INTEGER,
  verification TEXT NOT NULL,
  notify INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX inbox_links_account ON inbox_links(account_id);

CREATE TABLE inbox_submissions (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL REFERENCES inbox_links(id) ON DELETE CASCADE,
  sender_name TEXT NOT NULL,
  sender_email TEXT,
  sender_phone TEXT,
  verified INTEGER NOT NULL,
  status TEXT NOT NULL,
  upload_token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  submitted_at TEXT
);
CREATE INDEX inbox_submissions_link ON inbox_submissions(link_id, status);

CREATE TABLE inbox_files (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES inbox_submissions(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  pages INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  blob_key TEXT,
  document_id TEXT,
  scan_status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX inbox_files_submission ON inbox_files(submission_id);

CREATE TABLE families (
  id TEXT PRIMARY KEY,
  library_id TEXT NOT NULL REFERENCES libraries(id),
  owner_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE family_members (
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  managed_child INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (family_id, account_id)
);

CREATE TABLE family_invites (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  target TEXT NOT NULL,
  role TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT
);

CREATE TABLE family_shared_folders (
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  PRIMARY KEY (family_id, folder_id)
);

CREATE TABLE emergency_access (
  owner_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  trustee_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  folder_ids TEXT NOT NULL,
  waiting_days INTEGER NOT NULL,
  requested_at TEXT,
  status TEXT,
  grants_at TEXT,
  decided_at TEXT,
  PRIMARY KEY (owner_account_id, trustee_account_id)
);

CREATE TABLE handoffs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  secret_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  connected_at TEXT,
  done_at TEXT
);

CREATE TABLE handoff_events (
  id INTEGER PRIMARY KEY,
  handoff_id TEXT NOT NULL REFERENCES handoffs(id) ON DELETE CASCADE,
  event TEXT NOT NULL
);

CREATE TABLE handoff_files (
  id TEXT PRIMARY KEY,
  handoff_id TEXT NOT NULL REFERENCES handoffs(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  pages INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`,
  },
  {
    version: 4,
    name: "AI clients, OAuth, audit, proposals",
    sql: /* sql */ `
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  secret_hash TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  auth_method TEXT NOT NULL,
  client_uri TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_requests (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  state TEXT,
  code_challenge TEXT NOT NULL,
  resource TEXT,
  scope TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE ai_clients (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  oauth_client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  connected_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX ai_clients_account ON ai_clients(account_id);

CREATE TABLE ai_grants (
  client_id TEXT PRIMARY KEY REFERENCES ai_clients(id) ON DELETE CASCADE,
  folders TEXT NOT NULL,
  default_level TEXT NOT NULL,
  profile_cards INTEGER NOT NULL DEFAULT 0,
  share_links INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ai_client_id TEXT NOT NULL REFERENCES ai_clients(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  resource TEXT,
  scope TEXT,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE oauth_tokens (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  client_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ai_client_id TEXT NOT NULL REFERENCES ai_clients(id) ON DELETE CASCADE,
  chain_id TEXT NOT NULL,
  scope TEXT,
  resource TEXT,
  expires_at TEXT,
  used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX oauth_tokens_chain ON oauth_tokens(chain_id);
CREATE INDEX oauth_tokens_client ON oauth_tokens(ai_client_id);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  client_id TEXT,
  action TEXT NOT NULL,
  document_ids TEXT NOT NULL,
  folder_ids TEXT NOT NULL,
  detail TEXT,
  outcome TEXT NOT NULL
);
CREATE INDEX audit_events_account ON audit_events(account_id, at);
CREATE INDEX audit_events_client ON audit_events(client_id, at);

CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  document_id TEXT,
  target_folder_id TEXT,
  diff TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  result_version INTEGER
);
CREATE INDEX proposals_account ON proposals(account_id, status);
`,
  },
  {
    version: 5,
    name: "anonymous one-time hand-off sessions",
    // Hand-off sessions live minutes, so the tables are recreated (account_id becomes nullable)
    // instead of copied; children are dropped first so no cascade runs.
    sql: /* sql */ `
DROP TABLE handoff_files;
DROP TABLE handoff_events;
DROP TABLE handoffs;

CREATE TABLE handoffs (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  secret_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  connected_at TEXT,
  done_at TEXT,
  purged_at TEXT
);
CREATE INDEX handoffs_expiry ON handoffs(expires_at);

CREATE TABLE handoff_events (
  id INTEGER PRIMARY KEY,
  handoff_id TEXT NOT NULL REFERENCES handoffs(id) ON DELETE CASCADE,
  event TEXT NOT NULL
);
CREATE INDEX handoff_events_handoff ON handoff_events(handoff_id, id);

CREATE TABLE handoff_files (
  id TEXT PRIMARY KEY,
  handoff_id TEXT NOT NULL REFERENCES handoffs(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  pages INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX handoff_files_handoff ON handoff_files(handoff_id);
`,
  },
  {
    version: 6,
    name: "proposals: the document that came out",
    sql: /* sql */ `ALTER TABLE proposals ADD COLUMN result_document_id TEXT;`,
  },
  {
    version: 7,
    name: "the text of every version",
    // Written only by versions whose text is new; text_version names the one it was written with.
    sql: /* sql */ `
ALTER TABLE document_versions ADD COLUMN text_version INTEGER;
CREATE TABLE version_texts (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  pages TEXT NOT NULL,
  PRIMARY KEY (document_id, number)
);
`,
  },
  {
    version: 8,
    name: "the file as it arrived",
    // Storing a PDF embeds document.json: by its own hash nobody would know the same file again.
    sql: /* sql */ `
ALTER TABLE documents ADD COLUMN source_sha256 TEXT;
CREATE INDEX documents_source_sha ON documents(owner_account_id, source_sha256);
`,
  },
  {
    version: 9,
    name: "whose pages a version has",
    // A new name or a tag is a new version, too, with the pages of the one before.
    sql: /* sql */ `ALTER TABLE document_versions ADD COLUMN pages_version INTEGER;`,
  },
  {
    version: 10,
    name: "the same file sent twice",
    // A phone that lost the answer sends the file again.
    sql: /* sql */ `
ALTER TABLE inbox_files ADD COLUMN sha256 TEXT;
ALTER TABLE handoff_files ADD COLUMN sha256 TEXT;
`,
  },
  {
    version: 11,
    name: "what the files of the versions take",
    // One row for each file of a document that is stored. base_key: the file it is built on (storage/packed.ts); null: whole.
    // looked = 0: from before this table, and one of several versions: packOldVersions (services/stored.ts) goes over it.
    sql: /* sql */ `
CREATE TABLE stored_files (
  key TEXT PRIMARY KEY,
  base_key TEXT,
  bytes INTEGER NOT NULL,
  looked INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX stored_files_base ON stored_files(base_key) WHERE base_key IS NOT NULL;
CREATE INDEX stored_files_new ON stored_files(looked) WHERE looked = 0;
INSERT INTO stored_files (key, base_key, bytes, looked)
  SELECT v.blob_key, NULL, MAX(v.size_bytes),
    COUNT(*) = 1 AND NOT EXISTS (SELECT 1 FROM document_versions o WHERE o.document_id = v.document_id AND o.number <> v.number)
  FROM document_versions v GROUP BY v.blob_key;
`,
  },
  {
    version: 12,
    name: "what changed in the list",
    // listChanges (services/documents.ts) looks up where a document has been.
    sql: /* sql */ `CREATE INDEX sync_changes_document ON sync_changes(document_id, folder_id);`,
  },
  {
    version: 13,
    name: "small pictures of the first pages",
    // services/pictures.ts. The picture itself lies beside the files; drawn = 0: this server can't make one.
    sql: /* sql */ `
ALTER TABLE documents ADD COLUMN pages_version INTEGER;
UPDATE documents SET pages_version = COALESCE((SELECT v.pages_version FROM document_versions v WHERE v.document_id = documents.id AND v.number = documents.current_version), current_version);
CREATE TABLE document_pictures (
  document_id TEXT PRIMARY KEY,
  pages_version INTEGER,
  drawn INTEGER NOT NULL DEFAULT 0
);
`,
  },
  {
    version: 14,
    name: "messages that wait to go out",
    // Mails and text messages to somebody who has no account here, or about the account itself: kept until they are out,
    // tried again like those of a notification (services/notifications.ts). Every notification leads somewhere now.
    sql: /* sql */ `
CREATE TABLE outgoing_messages (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  address TEXT NOT NULL,
  subject TEXT NOT NULL,
  text TEXT NOT NULL,
  link TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL
);
CREATE INDEX outgoing_messages_due ON outgoing_messages(next_attempt_at);
CREATE INDEX notifications_link ON notifications(link);
UPDATE notifications SET link = '/reminders' WHERE link IS NULL AND kind = 'reminder_due';
UPDATE notifications SET link = '/settings/plans' WHERE link IS NULL AND kind = 'auto_renew_notice';
`,
  },
  {
    version: 15,
    name: "where somebody lives",
    // A name like Asia/Taipei. NULL: neither browser nor phone has said yet, and the server's own clock counts (services/days.ts).
    sql: /* sql */ `
ALTER TABLE accounts ADD COLUMN time_zone TEXT;
`,
  },
  {
    version: 16,
    name: "papers that nobody has read yet",
    // Came by link, and the server can't read pictures: an app does (services/inbox.ts). Those that came before are all
    // still "other", with text or without.
    sql: /* sql */ `
ALTER TABLE documents ADD COLUMN needs_reading INTEGER NOT NULL DEFAULT 0;
UPDATE documents SET needs_reading = 1 WHERE type = 'other' AND pages > 0 AND EXISTS (
  SELECT 1 FROM document_versions v WHERE v.document_id = documents.id AND v.number = documents.current_version
    AND json_valid(v.meta) AND json_extract(v.meta, '$.source.kind') = 'inbox_link');
`,
  },
];

/** Optional full-text index (FTS5 trigram, contentless) kept in sync with document_pages by triggers. */
export const FTS_MIGRATION = /* sql */ `
CREATE VIRTUAL TABLE search_fts USING fts5(norm, tokenize='trigram', content='', contentless_delete=1);
CREATE TRIGGER document_pages_ai AFTER INSERT ON document_pages BEGIN
  INSERT INTO search_fts(rowid, norm) VALUES (new.id, new.norm);
END;
CREATE TRIGGER document_pages_ad AFTER DELETE ON document_pages BEGIN
  DELETE FROM search_fts WHERE rowid = old.id;
END;
`;
