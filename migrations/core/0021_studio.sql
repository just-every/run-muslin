-- A source, brief, cut and placement are immutable. Revocations are events,
-- not edits to historical grants. Each installation has its own database.
CREATE TABLE studio_records (
 id TEXT PRIMARY KEY,
 kind TEXT NOT NULL,
 actor TEXT NOT NULL,
 created_at TEXT NOT NULL,
 body TEXT NOT NULL CHECK(json_valid(body))
);
CREATE INDEX studio_by_kind ON studio_records(kind,created_at);
CREATE TABLE studio_ingredients (
 record_id TEXT NOT NULL REFERENCES studio_records(id) ON DELETE CASCADE,
 asset_id TEXT NOT NULL,
 PRIMARY KEY(record_id,asset_id)
);
CREATE INDEX studio_uses ON studio_ingredients(asset_id);
CREATE TABLE studio_outputs (
 cut_id TEXT NOT NULL REFERENCES studio_records(id) ON DELETE CASCADE,
 part INTEGER NOT NULL,
 data BLOB NOT NULL,
 PRIMARY KEY(cut_id,part)
);
CREATE TABLE studio_erased (asset_id TEXT PRIMARY KEY, erased_at TEXT NOT NULL);
CREATE TRIGGER studio_no_resurrection BEFORE INSERT ON studio_ingredients
WHEN EXISTS(SELECT 1 FROM studio_erased WHERE asset_id=NEW.asset_id)
BEGIN SELECT RAISE(ABORT,'Source erased'); END;
