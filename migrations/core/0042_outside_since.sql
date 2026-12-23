-- muslin.outside.list asks every few minutes what customers did since a time.
CREATE INDEX proof_answers_since ON proof_answers(created_at);
CREATE INDEX proof_withdrawals_since ON proof_withdrawals(created_at);
