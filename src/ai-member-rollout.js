'use strict';

// One approved change to the live NEXA installation. Only the gateway knows
// which guilds are still connected. Never infer that list from old configs.
const CUTOFF=Date.parse('2026-12-26T19:42:00Z');
const END=CUTOFF+86400000;
const HOST='nexabot-25vo.onrender.com';
const VERSION=45;
function targets(client,owner,env,now){
  if(now<CUTOFF || now>=END || env.RENDER!=='true' ||
    !(env.RENDER_EXTERNAL_HOSTNAME===HOST || env.RENDER_EXTERNAL_URL==='https://'+HOST) ||
    !client.user?.id || client.user.id!==env.CLIENT_ID || !owner.aiGlobalAccess ||
    owner.maintenance || owner.remoteDisabledModules.includes('ai'))return [];
  const blocked=new Set(owner.blacklistedGuilds);
  const ids=[];
  for(const g of client.guilds.cache.values()){
    const joined=g.joinedTimestamp||g.members?.me?.joinedTimestamp;
    if(/^\d{16,22}$/.test(g.id)&&!blocked.has(g.id)&&joined>0&&joined<=CUTOFF)ids.push(g.id);
  }
  return ids.sort();
}

// Claim, backup and module changes commit together. Hold the owner row while
// checking the latest blocklist. Never replace an unrelated setting.
const SQL=`WITH owner_policy AS MATERIALIZED (
  SELECT settings FROM nexabot_owner_settings WHERE settings_key='global' FOR SHARE
), approved AS MATERIALIZED (
  SELECT target.guild_id FROM unnest($1::text[]) AS target(guild_id), owner_policy p
  WHERE NOT coalesce((p.settings->'blacklistedGuilds') ? target.guild_id,false)
    AND NOT coalesce((p.settings->'remoteDisabledModules') ? 'ai',false)
    AND coalesce(p.settings->'aiGlobalAccess','true'::jsonb)='true'::jsonb
    AND coalesce(p.settings->'maintenance','false'::jsonb)='false'::jsonb
), claim AS (
  INSERT INTO nexabot_schema_migrations(version,name)
    SELECT $2::integer,'ai_members_connected_20261226' WHERE EXISTS (SELECT 1 FROM approved)
    ON CONFLICT(version) DO NOTHING RETURNING version
), prior AS MATERIALIZED (
  SELECT g.guild_id,g.config FROM nexabot_guild_configs g JOIN approved a USING(guild_id),claim
  ORDER BY g.guild_id FOR UPDATE OF g
), saved AS (
  INSERT INTO nexabot_guild_configs AS live (guild_id,config,updated_at)
  SELECT a.guild_id, '{"modules":{"ai":true}}'::jsonb,now()
  FROM approved a CROSS JOIN claim LEFT JOIN prior p ON p.guild_id=a.guild_id
  WHERE p.config#>'{modules,ai}' IS DISTINCT FROM 'true'::jsonb
    AND (p.config->'modules' IS NULL OR jsonb_typeof(p.config->'modules')='object')
  ORDER BY a.guild_id
  ON CONFLICT(guild_id) DO UPDATE SET
    config=jsonb_set(live.config,'{modules}',coalesce(live.config->'modules','{}'::jsonb)||'{"ai":true}'::jsonb),
    updated_at=now()
  WHERE live.guild_id IN (SELECT guild_id FROM prior)
  RETURNING guild_id,config
), archived AS (
  INSERT INTO nexabot_config_versions(guild_id,config,previous,actor_id)
  SELECT s.guild_id,s.config,p.config,$3::text FROM saved s LEFT JOIN prior p USING(guild_id)
  RETURNING guild_id
) SELECT guild_id FROM archived`;

async function activate(client,config,env=process.env,now=Date.now()){
  const ids=targets(client,config.getOwnerSettings(),env,now);
  if(!ids.length)return 0;
  const result=await config.dbQuery(SQL,[ids,VERSION,config.getBotOwnerId()]);
  if(!result)throw new Error('Persistent AI module configuration unavailable');
  // The cache already contains the merged defaults for each server.
  for(const row of result.rows)config.getGuildConfig(row.guild_id).modules.ai=true;
  return result.rows.length;
}
module.exports={targets,activate,CUTOFF,VERSION};
