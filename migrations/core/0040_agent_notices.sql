-- Whether the agent's mailbox was told that a customer answered or withdrew. One row for each keeps it to one mail.
-- It names no customer and goes with the answer or withdrawal when a person is erased. An earlier Worker leaves it alone.
CREATE TABLE studio_agent_notices (
  answer_id TEXT UNIQUE REFERENCES proof_answers(id) ON DELETE CASCADE,
  withdrawal_id TEXT UNIQUE REFERENCES proof_withdrawals(id) ON DELETE CASCADE,
  since INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'due' CHECK (state IN ('due', 'sending', 'sent', 'uncertain')),
  attempts INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  reason TEXT,
  CHECK ((answer_id IS NULL) <> (withdrawal_id IS NULL))
);
