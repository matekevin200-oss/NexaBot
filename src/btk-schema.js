'use strict';

module.exports = `
CREATE TABLE IF NOT EXISTS nexabot_btk_articles(
  paragraph SMALLINT PRIMARY KEY CHECK(paragraph BETWEEN 0 AND 149),
  article JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_btk_articles_category ON nexabot_btk_articles((article->>'category'), paragraph) WHERE active=TRUE;
CREATE TABLE IF NOT EXISTS nexabot_btk_article_versions(
  paragraph SMALLINT NOT NULL CHECK(paragraph BETWEEN 0 AND 149),
  version INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(paragraph,version)
);
CREATE TABLE IF NOT EXISTS nexabot_btk_settings(
  guild_id TEXT PRIMARY KEY,
  settings JSONB NOT NULL DEFAULT '{}',
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexabot_btk_panels(
  guild_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexabot_btk_installations(
  guild_id TEXT PRIMARY KEY
);
-- Keep installation scope after removing old public panel messages.
INSERT INTO nexabot_btk_installations(guild_id)
SELECT guild_id FROM nexabot_btk_panels
UNION
SELECT guild_id FROM nexabot_audit_logs
WHERE action='btk_panel_published' AND guild_id IS NOT NULL AND target_id IS NOT NULL
ON CONFLICT(guild_id) DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_btk_calculations(
  id UUID PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  paragraphs JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_btk_calculations_expiry ON nexabot_btk_calculations(expires_at);
CREATE TABLE IF NOT EXISTS nexabot_btk_search_sessions(
  id UUID PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  query TEXT NOT NULL,
  category TEXT,
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE nexabot_btk_search_sessions ADD COLUMN IF NOT EXISTS filters JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS nexabot_btk_search_sessions_expiry ON nexabot_btk_search_sessions(expires_at);
CREATE SEQUENCE IF NOT EXISTS nexabot_btk_case_seq;
CREATE TABLE IF NOT EXISTS nexabot_btk_sentences(
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  offender_roblox TEXT NOT NULL,
  offender_discord TEXT,
  officer_name TEXT NOT NULL,
  officer_discord_id TEXT NOT NULL,
  badge_number TEXT NOT NULL,
  faction TEXT NOT NULL,
  paragraphs JSONB NOT NULL,
  penalty_snapshot JSONB NOT NULL,
  reason TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '[]',
  report_channel_id TEXT,
  report_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(guild_id,request_key)
);
CREATE INDEX IF NOT EXISTS nexabot_btk_sentences_history ON nexabot_btk_sentences(guild_id,created_at DESC);
CREATE INDEX IF NOT EXISTS nexabot_btk_sentences_offender ON nexabot_btk_sentences(guild_id,offender_roblox);
CREATE TABLE IF NOT EXISTS nexabot_btk_audit(
  id BIGSERIAL PRIMARY KEY,
  paragraph SMALLINT,
  actor_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  previous JSONB,
  next_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(29,'nexa_unified_btk') ON CONFLICT DO NOTHING;
`;
