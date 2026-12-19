const crypto=require('node:crypto');
const {PermissionFlagsBits}=require('discord.js');
const core=require('./platform-core');
const {SUPPORT_GUILD_ID}=require('./constants');
async function publish(client,manifest=require('./release-manifest')){
 if(manifest.visibility!=='public')return{skipped:true};if(manifest.supportAnnouncement!==true)return{skipped:true,reason:'Only releases marked as major are announced on Support.'};if(!/^\d+\.\d+\.\d+$/.test(manifest.version)||!Array.isArray(manifest.notes)||!manifest.notes.length||manifest.notes.length>12||manifest.notes.some(n=>!(typeof n==='string'&&n.length<=250)&&!(n&&typeof n==='object'&&typeof n.hu==='string'&&n.hu.length<=250&&typeof n.en==='string'&&n.en.length<=250)))core.fail(400,'Invalid public release manifest.');
 const guild=client.guilds.cache.get(SUPPORT_GUILD_ID);if(!guild)return{waiting:true};const existing=(await core.query('SELECT * FROM nexabot_public_releases WHERE version=$1',[manifest.version])).rows[0];if(existing&&existing.status!=='waiting')return{status:existing.status};if(existing?.next_attempt_at&&new Date(existing.next_attempt_at)>Date.now())return{waiting:true};
 const resources=require('./support-hub').current(guild);
 if(!resources)return{waiting:true};
 const {announcements:channel,huNews}=resources.channels;
 const bot=await guild.members.fetchMe();if(![channel,huNews].every(ch=>ch?.permissionsFor(bot)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.EmbedLinks])))return{waiting:true,reason:'Missing updates channel permissions.'};
 const hash=crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex');const row=(await core.query("INSERT INTO nexabot_public_releases(version,payload_hash,guild_id,channel_id,status) VALUES($1,$2,$3,$4,'sending') ON CONFLICT(version) DO UPDATE SET status='sending',channel_id=EXCLUDED.channel_id WHERE nexabot_public_releases.status='waiting' RETURNING *",[manifest.version,hash,guild.id,channel.id])).rows[0];if(!row)return{claimed:false};
 try{
  const post=async(ch,language)=>{
   const notes=manifest.notes.map(n=>typeof n==='string'?(language==='hu'?n:null):n[language]).filter(Boolean);
   const payload=require('./support-directory').panel('NEXA '+manifest.version,
     notes.length?notes.map(n=>'• '+n).join('\n'):'[Read the release notes]('+require('./config').dashboardUrl().replace(/\/dashboard$/,'/changelog?lang=en')+')');
   return ch.send({...payload,nonce:hash.slice(0,20)+language,enforceNonce:true});
  };
  const m=await post(channel,'en');
  await post(huNews,'hu');
  await core.query("UPDATE nexabot_public_releases SET status='sent',message_id=$1,sent_at=NOW() WHERE version=$2",[m.id,manifest.version]);return{sent:true,messageId:m.id};}
 catch(error){const definite=[50001,50013].includes(Number(error.code));await core.query("UPDATE nexabot_public_releases SET status=$3,error=$1,next_attempt_at=NOW()+INTERVAL '5 minutes' WHERE version=$2",[String(error.message).slice(0,500),manifest.version,definite?'waiting':'uncertain']).catch(()=>null);await require('./telemetry').recordError(error,{command:'public_release_announcement',guildId:guild.id});return{status:definite?'waiting':'uncertain'};}
}
module.exports={publish};
