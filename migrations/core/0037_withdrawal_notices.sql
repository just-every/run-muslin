-- Whether the owner was mailed about a customer's withdrawal. One row per withdrawal keeps it to one mail.
-- It names no customer and goes with the withdrawal when a person is erased, also under an earlier Worker.
CREATE TABLE studio_withdrawal_notices (
  withdrawal_id TEXT PRIMARY KEY REFERENCES proof_withdrawals(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'due' CHECK (state IN ('due', 'sending', 'sent', 'uncertain')),
  attempts INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  reason TEXT
);
