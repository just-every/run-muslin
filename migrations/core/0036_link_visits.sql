-- How often a placement's counted link was followed, beside how often its picture was loaded.
-- An earlier Worker names its own columns and leaves this one at zero.
ALTER TABLE studio_managed_origin ADD COLUMN visits INTEGER NOT NULL DEFAULT 0;
