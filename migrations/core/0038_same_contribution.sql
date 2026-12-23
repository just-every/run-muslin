-- Two people can give the same sentence or send the same file. Each contribution is bound to its own request, and
-- erasing one leaves the other. Only what was erased stays refused.
DROP TRIGGER studio_custody_binding;
CREATE TRIGGER studio_custody_binding BEFORE INSERT ON studio_custody_assets
WHEN EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id = NEW.request_id)
  OR EXISTS(SELECT 1 FROM proof_erased_digests WHERE digest = NEW.digest)
  OR NOT EXISTS(SELECT 1 FROM proof_sources s JOIN proof_answers a ON a.id = s.answer_id
    WHERE s.id = NEW.source_id AND s.request_id = NEW.request_id AND a.id = NEW.answer_id
      AND a.request_id = s.request_id AND a.review_id IS NULL AND a.outcome = 'returned')
BEGIN SELECT RAISE(ABORT,'Participant evidence is unavailable'); END;
