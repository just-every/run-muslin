-- Whether the person who asked was mailed that a customer answered. One row per answer keeps it to one mail.
-- It names the answer alone, never a customer or what they said.
-- No foreign key: an older version refuses to erase a record whose table has a dependent it does not know. The trigger
-- takes the row away with the answer, also under an earlier Worker.
CREATE TABLE studio_answer_notices (
  answer_id TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL DEFAULT 'due' CHECK (state IN ('before', 'due', 'sending', 'sent', 'uncertain')),
  attempts INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  reason TEXT
) STRICT;
CREATE TRIGGER studio_answer_notices_forget AFTER DELETE ON proof_answers
BEGIN DELETE FROM studio_answer_notices WHERE answer_id=OLD.id; END;

-- What was answered before this update is no news. Nobody is mailed about it.
INSERT INTO studio_answer_notices(answer_id, state, at) SELECT id, 'before', created_at FROM proof_answers;

-- A cancelled request keeps one record in studio_records, beside the withdrawals and removals. It goes with the request
-- when a person is erased, also under an earlier Worker.
CREATE TRIGGER studio_cancellation_forget AFTER DELETE ON proof_requests
BEGIN DELETE FROM studio_records WHERE id='cancelled_'||OLD.id AND kind='cancellation'; END;
