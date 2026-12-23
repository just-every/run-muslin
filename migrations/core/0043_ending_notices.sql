-- Whether the owner was mailed that a use is about to pass its last day. One row per use keeps it to one mail. It names
-- the answer and the choice in it, or the permission that was written down here. Never a customer.
-- No foreign key: an older version refuses to erase a record whose table has a dependent it does not know. The triggers
-- take the row away with what it is about, also under an earlier Worker.
CREATE TABLE studio_ending_notices (
  given_by TEXT NOT NULL,
  choice TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'due' CHECK (state IN ('due', 'sending', 'sent', 'uncertain')),
  attempts INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  reason TEXT,
  -- The end the mail named. A use whose last day moved since is told of again.
  ends_at TEXT,
  PRIMARY KEY (given_by, choice)
) STRICT;
CREATE TRIGGER studio_ending_notices_forget_answer AFTER DELETE ON proof_answers
BEGIN DELETE FROM studio_ending_notices WHERE given_by=OLD.id; END;
CREATE TRIGGER studio_ending_notices_forget_record AFTER DELETE ON proof_grants
BEGIN DELETE FROM studio_ending_notices WHERE given_by=OLD.id; END;
CREATE TRIGGER studio_ending_notices_forget_grant AFTER DELETE ON studio_records WHEN OLD.kind='grant'
BEGIN DELETE FROM studio_ending_notices WHERE given_by=OLD.id; END;
