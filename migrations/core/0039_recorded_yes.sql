-- A permission somebody recorded from a mail, a letter or a call can carry a card once a person stands behind it.
-- Without a row here the record stays evidence and opens no use.
CREATE TABLE proof_grant_confirmations (
  grant_id TEXT PRIMARY KEY NOT NULL REFERENCES proof_grants(id) ON DELETE CASCADE,
  confirmed_by TEXT NOT NULL,
  confirmed_at INTEGER NOT NULL
) STRICT;

-- A no in an imported record counts against a yes that came by mail. Only the records that hold one are read for it.
CREATE INDEX studio_import_refusals ON studio_import(id) WHERE
  instr(body,'"decision":"declined"')>0 OR instr(body,'"decision":"withdrawn"')>0
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*no*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*false*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*decline*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*denied*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*refuse*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*reject*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*withdrawn*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*revoked*'
  OR lower(json_extract(body,'$.source.legacyConsent.choice')) GLOB '*opt*';

-- Words that did not come through the customer's page have no answer. Their own source ID stands in its place,
-- so a version of Muslin that does not know this finds no answer and keeps the use closed.
DROP TRIGGER studio_custody_binding;
CREATE TRIGGER studio_custody_binding BEFORE INSERT ON studio_custody_assets
WHEN EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id = NEW.request_id)
  OR EXISTS(SELECT 1 FROM proof_erased_digests WHERE digest = NEW.digest)
  OR NOT EXISTS(SELECT 1 FROM proof_sources s JOIN proof_answers a ON a.id = s.answer_id
    WHERE s.id = NEW.source_id AND s.request_id = NEW.request_id AND a.id = NEW.answer_id
      AND a.request_id = s.request_id AND a.review_id IS NULL AND a.outcome = 'returned')
  AND NOT EXISTS(SELECT 1 FROM proof_sources s
    WHERE s.id = NEW.source_id AND s.request_id = NEW.request_id AND s.answer_id IS NULL AND NEW.answer_id = NEW.source_id)
BEGIN SELECT RAISE(ABORT,'Participant evidence is unavailable'); END;
