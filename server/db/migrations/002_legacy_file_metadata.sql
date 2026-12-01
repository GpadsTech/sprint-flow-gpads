-- Metadata for files migrated from the legacy download manifest.
-- The original source URL is deliberately not stored: only the stable API URL
-- is persisted in user/task references. Legacy downloads remain read-only in
-- data/legacy-files and are never modified by the importer.

ALTER TABLE files
  ADD COLUMN IF NOT EXISTS sha256 char(64);

ALTER TABLE files
  ADD COLUMN IF NOT EXISTS legacy_manifest_path text;

ALTER TABLE files
  ADD COLUMN IF NOT EXISTS legacy_source_kind text
    CHECK (legacy_source_kind IS NULL OR legacy_source_kind IN ('task_attachment', 'profile_photo'));

CREATE UNIQUE INDEX IF NOT EXISTS files_sha256_unique
  ON files (sha256)
  WHERE sha256 IS NOT NULL;
