-- Stop the worker and restore applied colors from the Theme Center first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM nexa6_panel_jobs WHERE desired IS NOT NULL OR state <> 'done') THEN
    RAISE EXCEPTION 'Restore panel styles and wait for synchronization before rollback';
  END IF;
  IF EXISTS (SELECT 1 FROM nexa6_theme WHERE settings->>'web' IS NOT NULL OR settings->>'base' IS NOT NULL OR settings->>'manual' IS NOT NULL
    OR coalesce(settings->'tests','{}'::jsonb) <> '{}'::jsonb
    OR coalesce(settings->'calendar','[]'::jsonb) <> '[]'::jsonb) THEN
    RAISE EXCEPTION 'Clear live themes, trials and schedules before rollback';
  END IF;
END $$;
UPDATE nexabot_owner_settings SET settings=settings-'themeGrants'
  WHERE settings_key='global' AND settings ? 'themeGrants';
DROP VIEW nexa6_panel_sources;
DROP TABLE nexa6_assets, nexa6_panel_refs, nexa6_panel_jobs, nexa6_server_preferences, nexa6_theme_history, nexa6_theme;
DROP TABLE IF EXISTS nexa6_install_snapshot;
