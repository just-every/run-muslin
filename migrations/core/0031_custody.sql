-- The tombstone and digests retain no contact, recording, statement or terms.
CREATE TABLE proof_erased_requests (
  request_id TEXT PRIMARY KEY NOT NULL,
  erased_at TEXT NOT NULL,
  completed_at TEXT,
  unconfirmed_copies INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE proof_erased_digests (
  digest TEXT PRIMARY KEY NOT NULL CHECK(length(digest) = 64)
) STRICT;

-- Register even a staged recording so concurrent library intake cannot relabel it.
CREATE TABLE proof_recording_digests (
  object_key TEXT PRIMARY KEY NOT NULL REFERENCES proof_original_objects(object_key) ON DELETE CASCADE,
  digest TEXT NOT NULL CHECK(length(digest) = 64)
) STRICT;
CREATE INDEX proof_recording_by_digest ON proof_recording_digests(digest);

CREATE TABLE studio_custody_assets (
  asset_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  answer_id TEXT NOT NULL,
  medium TEXT NOT NULL CHECK(medium IN ('recording', 'text')),
  digest TEXT NOT NULL CHECK(length(digest) = 64),
  seal TEXT NOT NULL CHECK(length(seal) = 64),
  revision_id TEXT NOT NULL,
  revision_version INTEGER NOT NULL,
  UNIQUE(source_id, medium, revision_id, revision_version)
) STRICT;
CREATE INDEX studio_custody_request ON studio_custody_assets(request_id);

-- Include pre-migration originals, product-managed copies and the durable denial.
CREATE VIEW proof_recorded_digests AS
  SELECT digest, NULL AS request_id FROM proof_erased_digests
  UNION ALL SELECT digest, request_id FROM studio_custody_assets
  UNION ALL SELECT d.digest, o.request_id FROM proof_recording_digests d
    JOIN proof_original_objects o USING(object_key)
  UNION ALL SELECT json_extract(material,'$.sha256'),request_id FROM proof_reviews WHERE json_extract(material,'$.kind')='clip';

CREATE VIEW proof_protected_digests AS
  SELECT digest,request_id FROM proof_recorded_digests
  UNION ALL SELECT json_extract(original,'$.sha256'), request_id FROM proof_answers WHERE original IS NOT NULL
  UNION ALL SELECT json_extract(original,'$.sha256'), request_id FROM proof_sources WHERE original IS NOT NULL
  UNION ALL SELECT json_extract(r.body,'$.digest'), c.request_id FROM studio_records r
    JOIN studio_ingredients i ON i.record_id=r.id
    JOIN studio_custody_assets c ON c.asset_id=i.asset_id WHERE r.kind='cut';

CREATE INDEX proof_answer_original_digest ON proof_answers(json_extract(original,'$.sha256')) WHERE original IS NOT NULL;
CREATE INDEX proof_source_original_digest ON proof_sources(json_extract(original,'$.sha256')) WHERE original IS NOT NULL;
CREATE INDEX studio_library_digest ON studio_library_assets(digest);

CREATE TRIGGER studio_custody_intake BEFORE INSERT ON studio_library_assets
WHEN (NEW.origin = 'customer' OR NEW.source GLOB 'proof:*'
  OR EXISTS(SELECT 1 FROM proof_protected_digests WHERE digest = NEW.digest))
  AND NOT EXISTS(SELECT 1 FROM studio_custody_assets c
    WHERE c.asset_id = NEW.id AND c.digest = NEW.digest
      AND NEW.origin = 'customer' AND NEW.source = 'proof:' || c.request_id ||
        CASE WHEN c.revision_id='' THEN '' ELSE ':' || c.revision_id || ':' || c.revision_version END)
BEGIN SELECT RAISE(ABORT,'Participant evidence requires proof custody'); END;

CREATE TRIGGER studio_custody_binding BEFORE INSERT ON studio_custody_assets
WHEN EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id = NEW.request_id)
  OR EXISTS(SELECT 1 FROM proof_protected_digests WHERE digest = NEW.digest AND request_id IS NOT NEW.request_id)
  OR NOT EXISTS(SELECT 1 FROM proof_sources s JOIN proof_answers a ON a.id = s.answer_id
    WHERE s.id = NEW.source_id AND s.request_id = NEW.request_id AND a.id = NEW.answer_id
      AND a.request_id = s.request_id AND a.review_id IS NULL AND a.outcome = 'returned')
BEGIN SELECT RAISE(ABORT,'Participant evidence is unavailable'); END;

CREATE TRIGGER studio_custody_index AFTER INSERT ON studio_ingredients
WHEN EXISTS(SELECT 1 FROM studio_custody_assets WHERE asset_id = NEW.asset_id)
BEGIN
  INSERT OR IGNORE INTO studio_ingredients(record_id,asset_id)
    SELECT NEW.record_id, 'proof:' || request_id FROM studio_custody_assets WHERE asset_id = NEW.asset_id;
END;

CREATE TRIGGER proof_no_request_replay BEFORE INSERT ON proof_requests
WHEN EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id = NEW.id)
BEGIN SELECT RAISE(ABORT,'Participant evidence was erased'); END;
CREATE TRIGGER proof_no_recording_replay BEFORE INSERT ON proof_recording_digests
WHEN EXISTS(SELECT 1 FROM proof_erased_digests WHERE digest = NEW.digest)
  OR EXISTS(SELECT 1 FROM proof_original_objects o JOIN proof_erased_requests e USING(request_id)
    WHERE o.object_key = NEW.object_key)
BEGIN SELECT RAISE(ABORT,'Participant evidence was erased'); END;
CREATE TRIGGER proof_no_answer_replay BEFORE INSERT ON proof_answers
WHEN EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id = NEW.request_id)
  OR EXISTS(SELECT 1 FROM proof_erased_digests WHERE digest = json_extract(NEW.original,'$.sha256'))
BEGIN SELECT RAISE(ABORT,'Participant evidence was erased'); END;
CREATE TRIGGER proof_no_source_replay BEFORE INSERT ON proof_sources
WHEN EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id = NEW.request_id)
  OR EXISTS(SELECT 1 FROM proof_erased_digests WHERE digest = json_extract(NEW.original,'$.sha256'))
BEGIN SELECT RAISE(ABORT,'Participant evidence was erased'); END;

CREATE TABLE studio_custody_erasure_assets (
  request_id TEXT NOT NULL REFERENCES proof_erased_requests(request_id),
  asset_id TEXT NOT NULL,
  PRIMARY KEY (request_id, asset_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX studio_custody_erasure_lookup ON studio_custody_erasure_assets(asset_id);

CREATE VIEW studio_custody_erasure_records AS
  SELECT DISTINCT a.request_id, i.record_id
  FROM studio_custody_erasure_assets a JOIN studio_ingredients i USING(asset_id);

-- Permit a running provider operation to record the actual outbound outcome.
-- Only the removal workflow can operate on these records after the fence.
CREATE TRIGGER studio_custody_erasure_fence BEFORE INSERT ON studio_ingredients
WHEN EXISTS(SELECT 1 FROM studio_custody_erasure_assets WHERE asset_id = NEW.asset_id)
 AND NOT EXISTS(
  SELECT 1 FROM studio_records p
  JOIN studio_delivery d ON d.id = json_extract(p.body,'$.deliveryId')
    AND d.cut_id = json_extract(p.body,'$.cutId')
  JOIN studio_locks l ON l.id = d.id AND l.until_at > CAST(unixepoch('subsec') * 1000 AS INTEGER)
  WHERE p.id = NEW.record_id AND p.kind = 'placement'
 )
 AND NOT EXISTS(SELECT 1 FROM studio_records r JOIN studio_records p
   ON p.id=json_extract(r.body,'$.placementId') AND p.kind='placement'
   JOIN studio_ingredients i ON i.record_id=p.id AND i.asset_id=NEW.asset_id
   WHERE r.id=NEW.record_id AND r.kind='removal')
BEGIN SELECT RAISE(ABORT,'Participant evidence was erased'); END;

CREATE TRIGGER studio_no_erased_import_file BEFORE INSERT ON studio_files
WHEN EXISTS(SELECT 1 FROM proof_erased_digests WHERE digest = NEW.digest)
BEGIN SELECT RAISE(ABORT,'Participant evidence was erased'); END;

CREATE VIEW studio_custody_pending_removals AS
  SELECT e.request_id, p.id AS id, json_extract(p.body,'$.cutId') AS cut_id, 'placement' AS kind,
    json_extract(p.body,'$.destination') AS destination, json_extract(p.body,'$.controller') AS controller,
    'removal_required' AS status
  FROM studio_custody_erasure_records e JOIN studio_records p ON p.id=e.record_id
  WHERE p.kind='placement' AND json_extract(p.body,'$.kind')='external'
    AND json_extract(p.body,'$.deliveryId') IS NULL
    AND NOT EXISTS(SELECT 1 FROM studio_records r WHERE r.kind='removal' AND json_extract(r.body,'$.placementId')=p.id)
  UNION ALL
  SELECT e.request_id,d.id,d.cut_id,'delivery',
    json_extract(d.body,'$.destination.id'),json_extract(d.body,'$.destination.controllerId'),
    CASE WHEN l.id IS NULL THEN 'removal_required' ELSE 'in_flight' END
  FROM studio_custody_erasure_records e JOIN studio_delivery d ON d.cut_id=e.record_id
  LEFT JOIN studio_locks l ON l.id=d.id AND l.until_at>CAST(unixepoch('subsec') * 1000 AS INTEGER)
  WHERE l.id IS NOT NULL OR (json_type(d.body,'$.destination')='object'
    AND COALESCE(json_extract(d.body,'$.handoff.status'),'unknown') NOT IN ('prepared','absent')
    AND COALESCE(json_extract(d.body,'$.removal.status'),'pending') NOT IN ('provider_confirmed','custodian_confirmed'));
