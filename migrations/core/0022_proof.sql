CREATE TABLE proof_requests (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  client_key TEXT NOT NULL,
  specification TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (owner, client_key)
);

CREATE TABLE proof_revisions (
  id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  kind TEXT NOT NULL CHECK (kind IN ('quote', 'clip', 'story')),
  body TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (id, version)
);

CREATE TABLE proof_reviews (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  client_key TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  terms TEXT NOT NULL,
  material TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (revision_id, version) REFERENCES proof_revisions(id, version),
  UNIQUE (request_id, client_key)
);

CREATE TABLE proof_links (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  review_id TEXT REFERENCES proof_reviews(id),
  token_hash TEXT NOT NULL,
  packet TEXT NOT NULL,
  packet_digest TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > issued_at),
  revoked_at INTEGER,
  opened_at INTEGER
);
CREATE UNIQUE INDEX proof_active_contribution ON proof_links (request_id)
  WHERE review_id IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX proof_active_review ON proof_links (review_id)
  WHERE review_id IS NOT NULL AND revoked_at IS NULL;

CREATE TABLE proof_transport (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  link_id TEXT NOT NULL REFERENCES proof_links(id),
  client_key TEXT NOT NULL,
  intent TEXT NOT NULL CHECK (intent IN ('initial', 'follow_up')),
  transport TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'uncertain', 'sent', 'not_sent')),
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (request_id, client_key)
);
CREATE UNIQUE INDEX proof_unresolved_transport ON proof_transport (request_id)
  WHERE state IN ('pending', 'uncertain');

CREATE TABLE proof_transport_receipts (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES proof_transport(id),
  client_key TEXT NOT NULL,
  observation TEXT NOT NULL CHECK (observation IN ('uncertain', 'sent', 'not_sent')),
  actual_sender TEXT,
  reference TEXT NOT NULL,
  evidence TEXT NOT NULL,
  actor TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  UNIQUE (attempt_id, client_key),
  CHECK (observation <> 'sent' OR actual_sender IS NOT NULL)
);
CREATE TRIGGER proof_transport_observed AFTER INSERT ON proof_transport_receipts
BEGIN
  UPDATE proof_transport SET state = NEW.observation WHERE id = NEW.attempt_id;
END;

CREATE TABLE proof_answers (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  link_id TEXT NOT NULL REFERENCES proof_links(id),
  review_id TEXT REFERENCES proof_reviews(id),
  fingerprint TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('returned', 'confirmed', 'declined', 'changes_requested')),
  evidence TEXT NOT NULL,
  original TEXT,
  created_at INTEGER NOT NULL,
  CHECK (original IS NULL OR (review_id IS NULL AND outcome = 'returned'))
);
CREATE UNIQUE INDEX proof_contribution_answer ON proof_answers (request_id) WHERE review_id IS NULL;
CREATE UNIQUE INDEX proof_review_answer ON proof_answers (review_id) WHERE review_id IS NOT NULL;

CREATE TABLE proof_withdrawals (
  id TEXT PRIMARY KEY,
  answer_id TEXT NOT NULL REFERENCES proof_answers(id),
  link_id TEXT NOT NULL REFERENCES proof_links(id),
  client_key TEXT NOT NULL,
  choice TEXT NOT NULL,
  request TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (answer_id, client_key)
);

CREATE TABLE proof_sources (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  answer_id TEXT UNIQUE REFERENCES proof_answers(id),
  client_key TEXT NOT NULL,
  evidence TEXT NOT NULL,
  original TEXT,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (request_id, client_key)
);

CREATE TABLE proof_grants (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  client_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  evidence TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (request_id, client_key),
  UNIQUE (request_id, subject, version)
);

CREATE TABLE proof_original_objects (
  object_key TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES proof_requests(id),
  staged_at INTEGER NOT NULL,
  committed_at INTEGER
);
CREATE INDEX proof_original_request ON proof_original_objects (request_id, committed_at);

CREATE TRIGGER proof_answer_original AFTER INSERT ON proof_answers WHEN NEW.original IS NOT NULL
BEGIN
  UPDATE proof_original_objects SET committed_at = NEW.created_at
    WHERE object_key = json_extract(NEW.original, '$.objectKey') AND committed_at IS NULL;
END;

CREATE TRIGGER proof_source_original AFTER INSERT ON proof_sources WHEN NEW.original IS NOT NULL
BEGIN
  UPDATE proof_original_objects SET committed_at = NEW.created_at
    WHERE object_key = json_extract(NEW.original, '$.objectKey') AND committed_at IS NULL;
END;

CREATE INDEX proof_transport_link ON proof_transport (link_id, state);
CREATE INDEX proof_link_request ON proof_links (request_id, issued_at);
CREATE INDEX proof_revision_request ON proof_revisions (request_id, id, version);
CREATE INDEX proof_grant_scope ON proof_grants (request_id, subject, scope_key, version DESC);

CREATE TABLE proof_transcripts (
  source_id TEXT NOT NULL REFERENCES proof_sources(id),
  version INTEGER NOT NULL CHECK (version >= 1),
  segments TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, version)
);

CREATE TABLE proof_chunks (
  object_key TEXT NOT NULL REFERENCES proof_original_objects(object_key) ON DELETE CASCADE,
  offset_bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY(object_key,offset_bytes)
);
