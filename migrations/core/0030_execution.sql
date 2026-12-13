CREATE TABLE studio_delivery(id TEXT PRIMARY KEY,body TEXT NOT NULL CHECK(json_valid(body)),cut_id TEXT NOT NULL REFERENCES studio_records(id) ON DELETE CASCADE);
CREATE TABLE studio_delivery_events(id TEXT NOT NULL REFERENCES studio_delivery(id) ON DELETE CASCADE,body TEXT NOT NULL);
CREATE TABLE studio_locks(id TEXT PRIMARY KEY, holder TEXT NOT NULL, until_at INTEGER NOT NULL);
CREATE TABLE studio_import(id TEXT PRIMARY KEY, revision TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)));
CREATE TABLE studio_files(digest TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(digest,part));
