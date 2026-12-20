'use strict';
const fs=require('node:fs');
const path=require('node:path');

const objects=['nexa6_theme','nexa6_theme_history','nexa6_assets','nexa6_server_preferences',
  'nexa6_panel_jobs','nexa6_panel_refs','nexa6_panel_sources'];

// Keep the migration on one checked-out connection. The manual runner uses the
// same advisory lock. No Discord messages or OAuth credentials are exported.
async function install(pool) {
  if(process.env.NEXA_EVOLUTION_ENABLED!=='1') return false;
  const db=await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='5s'");
    await db.query('SELECT pg_advisory_xact_lock(600105)');
    const {rows:[{present}]}=await db.query(`SELECT COUNT(*)::int AS present
      FROM unnest($1::text[]) AS names(name) WHERE to_regclass(name) IS NOT NULL`,[objects]);
    if(present!==0 && present!==objects.length) throw Error('Incomplete Evolution schema. Check the migration.');
    if(!present){
      // Capture the settings in place, without sending their contents to the app.
      await db.query('LOCK TABLE nexabot_owner_settings, nexabot_guild_configs IN SHARE MODE');
      await db.query(`CREATE TABLE nexa6_install_snapshot (
        kind text NOT NULL, source_id text NOT NULL, original jsonb NOT NULL,
        saved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(kind,source_id))`);
      await db.query('REVOKE ALL ON nexa6_install_snapshot FROM PUBLIC');
      const source=`SELECT 'owner' AS kind,settings_key AS source_id,to_jsonb(o) AS original FROM nexabot_owner_settings o
        UNION ALL SELECT 'guild',guild_id,to_jsonb(g) FROM nexabot_guild_configs g`;
      await db.query('INSERT INTO nexa6_install_snapshot(kind,source_id,original) '+source);
      const {rows:[{verified}]}=await db.query(`WITH source AS (${source})
        SELECT NOT EXISTS (SELECT * FROM source EXCEPT ALL SELECT kind,source_id,original FROM nexa6_install_snapshot)
          AND (SELECT count(*) FROM source)=(SELECT count(*) FROM nexa6_install_snapshot) AS verified`);
      if(!verified) throw Error('Evolution settings snapshot verification failed.');
      await db.query(fs.readFileSync(path.resolve('migrations','006_evolution.up.sql'),'utf8'));
    }
    const result=await db.query('SELECT revision FROM nexa6_theme WHERE singleton');
    if(result.rows.length!==1)throw Error('Missing Evolution state.');
    await db.query('COMMIT');
    return !present;
  } catch(error) {
    await db.query('ROLLBACK').catch(()=>{});
    throw error;
  } finally {db.release();}
}

module.exports={install};
