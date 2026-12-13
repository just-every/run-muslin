CREATE TABLE studio_generation_jobs (
  company_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  state TEXT NOT NULL CHECK (state IN ('uncertain', 'running', 'importing', 'completed', 'failed')),
  encumbered_micros INTEGER NOT NULL CHECK (encumbered_micros >= 0),
  provider_reference TEXT,
  job TEXT NOT NULL CHECK (json_valid(job)),
  PRIMARY KEY (company_id, workspace_id, request_key),
  UNIQUE (company_id, credential_id, provider_reference)
);

CREATE INDEX studio_generation_pending
  ON studio_generation_jobs (company_id, workspace_id, fingerprint)
  WHERE state IN ('uncertain', 'running', 'importing');
