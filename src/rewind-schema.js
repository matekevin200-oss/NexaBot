'use strict';

module.exports = `
ALTER TABLE nexabot_config_versions ADD COLUMN IF NOT EXISTS actor_id TEXT;
CREATE TABLE IF NOT EXISTS nexabot_rewind_snapshots (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  actor_id TEXT,
  source TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  state JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_rewind_snapshot_lookup ON nexabot_rewind_snapshots(guild_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_rewind_import_once
  ON nexabot_rewind_snapshots(guild_id, fingerprint) WHERE source='import';
INSERT INTO nexabot_schema_migrations(version,name) VALUES(31,'nexa_rewind_backup') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_rewind_events (
  guild_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  actor_id TEXT,
  target_id TEXT,
  action INTEGER NOT NULL,
  fields TEXT[] NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(guild_id, entry_id)
);
CREATE INDEX IF NOT EXISTS nexabot_rewind_event_lookup ON nexabot_rewind_events(guild_id, created_at DESC);
CREATE TABLE IF NOT EXISTS nexabot_rewind_plans (
  id UUID PRIMARY KEY,
  guild_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  snapshot_id BIGINT NOT NULL,
  fingerprint TEXT NOT NULL,
  selection TEXT[] NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '10 minutes',
  result JSONB
);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_rewind_one_apply ON nexabot_rewind_plans(guild_id) WHERE state='applying';
CREATE TABLE IF NOT EXISTS nexabot_rewind_replacements (
  guild_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  original_id TEXT NOT NULL,
  replacement_id TEXT NOT NULL,
  PRIMARY KEY(guild_id, kind, original_id)
);
`;
