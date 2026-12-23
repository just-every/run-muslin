-- muslin.outside.list asks every few minutes what customers did since a time.
CREATE INDEX proof_answers_since ON proof_answers(created_at);
CREATE INDEX proof_withdrawals_since ON proof_withdrawals(created_at);
CREATE INDEX proof_grants_since ON proof_grants(created_at);
CREATE INDEX proof_grants_ends ON proof_grants(json_extract(evidence,'$.scope.endsAt')) WHERE json_extract(evidence,'$.outcome')='granted';
CREATE INDEX studio_library_source ON studio_library_assets(source);

-- When this studio learned that an imported record says no. An import from before has no row: its time is not known.
-- No foreign key: an older version refuses to erase a record whose table has a dependent it does not know.
CREATE TABLE studio_import_noes (
  record_id TEXT PRIMARY KEY NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX studio_import_noes_since ON studio_import_noes(at);
CREATE TRIGGER studio_import_noes_forget AFTER DELETE ON studio_import
BEGIN DELETE FROM studio_import_noes WHERE record_id=OLD.id; END;
