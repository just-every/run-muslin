CREATE TABLE IF NOT EXISTS ik_door_revoked_keys (
 installation_id TEXT NOT NULL, kid TEXT NOT NULL, PRIMARY KEY(installation_id,kid)
);
