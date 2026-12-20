-- The runner backs up the database, then executes this file in a transaction.
CREATE TABLE IF NOT EXISTS nexa6_theme (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings)='object')
);
INSERT INTO nexa6_theme DEFAULT VALUES ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS nexa6_theme_history (
  revision integer PRIMARY KEY,
  actor_id text NOT NULL,
  operation text NOT NULL,
  previous jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nexa6_server_preferences (
  user_id text NOT NULL,
  guild_id text NOT NULL,
  favorite boolean NOT NULL DEFAULT false,
  last_opened timestamptz,
  PRIMARY KEY (user_id,guild_id)
);

-- One target per original message. Store only colors, never private content.
CREATE TABLE IF NOT EXISTS nexa6_panel_jobs (
  guild_id text NOT NULL,
  channel_id text NOT NULL,
  message_id text NOT NULL,
  desired text,
  original jsonb,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','working','done','failed')),
  lease text,
  lease_until timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id,channel_id,message_id)
);
CREATE INDEX IF NOT EXISTS nexa6_panel_pending ON nexa6_panel_jobs(updated_at)
  WHERE state IN ('working','pending');

CREATE TABLE IF NOT EXISTS nexa6_panel_refs (
  guild_id text NOT NULL, channel_id text NOT NULL, message_id text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('application','shift')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(guild_id,channel_id,message_id)
);
CREATE OR REPLACE VIEW nexa6_panel_sources AS
  SELECT guild_id,channel_id,message_id,'ticket'::text AS kind,updated_at
    FROM nexabot_public_panels WHERE state='synced'
  UNION ALL
  SELECT guild_id,channel_id,message_id,CASE WHEN panel_type='reaction' THEN 'reaction' ELSE 'role' END,created_at
    FROM nexabot_role_panels
  UNION ALL
  SELECT guild_id,panel_channel_id,panel_message_id,'voice',updated_at
    FROM nexabot_game_voice_settings WHERE panel_channel_id IS NOT NULL AND panel_message_id IS NOT NULL
  UNION ALL SELECT guild_id,channel_id,message_id,kind,updated_at FROM nexa6_panel_refs;

CREATE TABLE IF NOT EXISTS nexa6_assets (
  id uuid PRIMARY KEY,
  slot text NOT NULL CHECK(slot IN ('logo','background','avatar','banner','font')),
  pixels bytea NOT NULL CHECK(octet_length(pixels) BETWEEN 1 AND 2097152),
  actor_id text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
