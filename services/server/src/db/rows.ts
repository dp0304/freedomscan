/** Row shapes as stored in SQLite (snake_case; booleans 0/1; JSON as TEXT). */

export interface AccountRow {
  id: string;
  region: string;
  display_name: string;
  email: string | null;
  phone: string | null;
  locale: string;
  time_zone: string | null;
  plan: string;
  trial_ends_at: string | null;
  trial_used: number;
  use_profile: string | null;
  personal_library_id: string;
  ai_topup_pages: number;
  feed_secret: string;
  plan_renews_at: string | null;
  auto_renew: number;
  renew_notice_for: string | null;
  last_active_at: string;
  cold_storage_at: string | null;
  cold_warnings: string;
  deletion_scheduled_at: string | null;
  created_at: string;
}

export interface SessionRow {
  token_hash: string;
  account_id: string;
  device_id: string;
  kind: string;
  created_at: string;
  expires_at: string;
  last_used_at: string;
}

export interface DeviceRow {
  id: string;
  account_id: string;
  name: string;
  platform: string;
  created_at: string;
  last_seen_at: string;
  revoked_at: string | null;
}

export interface LibraryRow {
  id: string;
  kind: "personal" | "family";
  owner_account_id: string;
  created_at: string;
}

export interface FolderRow {
  id: string;
  library_id: string;
  parent_id: string | null;
  name: string;
  sensitive: number;
  system_key: string | null;
  created_at: string;
}

export interface DocumentRow {
  id: string;
  library_id: string;
  owner_account_id: string;
  folder_id: string;
  title: string;
  type: string;
  document_date: string | null;
  captured_at: string;
  pages: number;
  sensitivity: string;
  tags: string;
  needs_review: number;
  /** Came by link with pages that are only pictures, and no app has read them yet. */
  needs_reading: number;
  current_version: number;
  /** The version whose pages the current one has: goes up when they change, not with a new title. */
  pages_version: number;
  size_bytes: number;
  content_sha256: string;
  /** Of the PDF as it was uploaded. Null in documents from before this column. */
  source_sha256: string | null;
  language: string | null;
  type_confidence: number | null;
  trashed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface VersionRow {
  document_id: string;
  number: number;
  blob_key: string;
  size_bytes: number;
  sha256: string;
  meta: string;
  author: string;
  reason: string | null;
  parent_number: number | null;
  label: string | null;
  created_at: string;
  /** The version whose text (version_texts) is also that of this one. Null in versions older than this column. */
  text_version: number | null;
  /** The version whose pages are also those of this one. Null in versions older than this column. */
  pages_version: number | null;
}

export interface ReminderRow {
  id: string;
  account_id: string;
  document_id: string | null;
  mistake_id: string | null;
  kind: string;
  title: string;
  field_key: string | null;
  due_date: string;
  lead_times: string;
  next_fire_at: string | null;
  enabled: number;
  assignees: string | null;
  user_modified: number;
  created_at: string;
  updated_at: string;
}

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (s === null || s === undefined || s === "") return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
