-- A request that waits for a person who was removed can be answered by nobody. It ends with the removal, whoever
-- removes them, and access given back later does not bring it back. 0034's agent_door_approval_withdrawn ends the
-- request and the saved call with the code a yes would end with. One that runs now does not wait again.
CREATE TRIGGER studio_removed_person_requests AFTER UPDATE OF status ON oa_operators
WHEN NEW.status='inactive'
BEGIN
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','sponsor_unavailable')
    WHERE state IN ('pending','executing') AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL
      AND json_extract(saved,'$.principal.person.id')=NEW.id;
  -- Company policy can name one person to decide, by their id here or in the Business.
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_evidence_changed')
    WHERE state IN ('pending','executing') AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL
      AND EXISTS(SELECT 1 FROM json_each(saved,'$.approvers') WHERE value='person:'||NEW.id
        OR value IN (SELECT 'person:'||business_id FROM bs_team WHERE operator_id=NEW.id));
END;

-- The same for everybody removed before this update. Nothing about them changes.
UPDATE oa_operators SET status=status WHERE status='inactive';
