-- Sparse daily aggregates. A publication seeds its own day even without a GET.
CREATE TABLE studio_managed_origin (
  placement_id TEXT NOT NULL REFERENCES studio_records(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  utc_day TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  get_200 INTEGER NOT NULL DEFAULT 0,
  get_304 INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (placement_id, revision, utc_day)
);
