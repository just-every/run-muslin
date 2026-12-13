CREATE TABLE studio_library_assets (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('company', 'product', 'customer', 'third-party', 'generated', 'unverified')),
  digest TEXT NOT NULL CHECK (length(digest) = 64 AND digest NOT GLOB '*[^0-9a-f]*'),
  source TEXT NOT NULL,
  rights_ref TEXT NOT NULL,
  created_at TEXT NOT NULL,
  captured_at TEXT,
  actor TEXT NOT NULL,
  evidence TEXT,
  byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND 8388608),
  UNIQUE (source, digest)
) STRICT;

CREATE TABLE studio_library_chunks (
  asset_id TEXT NOT NULL REFERENCES studio_library_assets(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  base64 TEXT NOT NULL CHECK (length(base64) BETWEEN 4 AND 262144 AND length(base64) % 4 = 0),
  PRIMARY KEY (asset_id, ordinal)
) STRICT, WITHOUT ROWID;
