const crypto=require('node:crypto');
const {PermissionFlagsBits}=require('discord.js');
const config=require('./config');
function fail(status,message,field=''){const e=new Error(message);e.status=status;e.field=field;throw e;}
const id=value=>{const s=String(value||'');if(!/^[1-9]\d{15,21}$/.test(s))fail(400,'Invalid Discord ID / Érvénytelen Discord-azonosító.');return s;};
async function query(sql,values=[]){const r=await config.dbQuery(sql,values);if(!r)fail(503,'Database unavailable. Nothing was saved / Az adatbázis nem elérhető, mentés nem történt.');return r;}
async function member(guild,userId){id(guild?.id);id(userId);let m;try{m=await guild.members.fetch({user:userId,force:true});}catch{fail(403,'Your current server membership cannot be verified / A jelenlegi szervertagság nem ellenőrizhető.');}if(!m||m.user?.bot)fail(403,'Human server membership required / Szervertagság szükséges.');return m;}
async function manager(guild,userId,permission=PermissionFlagsBits.ManageGuild){const m=await member(guild,userId);if(userId!==guild.ownerId&&!m.permissions?.has(permission))fail(403,'Missing server permission / Hiányzó szerverjogosultság.');return m;}
async function viewer(guild,userId){
  const access=require('./access-policy'), settings=config.getOwnerSettings();
  if(access.guildHiddenFromUser(settings,guild.id,userId,guild.ownerId))fail(404,'Server unavailable / A szerver nem elérhető.');
  if(config.isOwnerUser(userId)){
    if(!access.ownerCanSeeGuild(userId,guild.id,settings,guild.ownerId))fail(404,'Server unavailable / A szerver nem elérhető.');
    return null;
  }
  const m=await member(guild,userId),role=config.getGuildConfig(guild.id).roles.dashboard;if(userId!==guild.ownerId&&!m.permissions?.has(PermissionFlagsBits.ManageGuild)&&!(role&&m.roles.cache.has(role)))fail(403,'Dashboard access denied / Nincs kezelői hozzáférés.');return m;}
async function prefs(guildId){return(await query('SELECT config,revision FROM nexabot_platform_preferences WHERE guild_id=$1',[id(guildId)])).rows[0]||{config:{},revision:0};}
async function savePrefs(guildId,revision,next){const r=await query(`INSERT INTO nexabot_platform_preferences(guild_id,config,revision) SELECT $1,$2,1 WHERE $3::int=0 ON CONFLICT DO NOTHING RETURNING *`,[id(guildId),next,revision]);if(r.rowCount)return r.rows[0];const updated=await query('UPDATE nexabot_platform_preferences SET config=$1,revision=revision+1 WHERE guild_id=$2 AND revision=$3 RETURNING *',[next,guildId,revision]);if(!updated.rowCount)fail(409,'Settings changed; reload before saving / A beállítások megváltoztak, frissítsd az oldalt.');return updated.rows[0];}
async function reserve(guildId,actorId,key,kind,payload){if(!/^[a-zA-Z0-9:_-]{1,100}$/.test(String(key||'')))fail(400,'Missing request ID / Hiányzó kérésazonosító.','request_key');const hash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');const r=await query('INSERT INTO nexabot_platform_requests(guild_id,actor_id,request_key,kind,payload_hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *',[guildId,actorId,key,kind,hash]);if(r.rowCount)return{fresh:true,row:r.rows[0]};const row=(await query('SELECT * FROM nexabot_platform_requests WHERE guild_id=$1 AND request_key=$2',[guildId,key])).rows[0];if(!row||row.actor_id!==actorId||row.kind!==kind||row.payload_hash!==hash)fail(409,'This request ID belongs to a different operation / Más művelethez tartozó kérésazonosító.');if(row.status!=='done')fail(409,'The previous attempt needs review. Check its result before repeating / Az előző művelet eredményét előbb ellenőrizni kell.');return{fresh:false,row};}
async function finish(guildId,key,status,result={}){await query('UPDATE nexabot_platform_requests SET status=$1,result=$2 WHERE guild_id=$3 AND request_key=$4',[status,result,guildId,key]);}
async function observed(guildId,event,key){await query(`WITH receipt AS (INSERT INTO nexabot_activity_receipts(guild_id,event,event_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1) INSERT INTO nexabot_activity_counts(guild_id,day,event,count) SELECT $1,(NOW() AT TIME ZONE 'UTC')::date,$2,1 FROM receipt ON CONFLICT(guild_id,day,event) DO UPDATE SET count=nexabot_activity_counts.count+1`,[guildId,event,String(key)]);}
async function audit(action,context){const {recordAudit}=require('./telemetry');return recordAudit(action,context);}
module.exports={fail,id,query,member,manager,viewer,prefs,savePrefs,reserve,finish,observed,audit};
