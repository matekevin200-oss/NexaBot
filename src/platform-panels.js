const crypto=require('node:crypto');
const core=require('./platform-core');
const {moduleEnabled}=require('./config');
function ticketPayload(payload){const body=JSON.parse(JSON.stringify({components:payload.components||[]}));const walk=o=>o&&typeof o==='object'&&((['ticket_category_select','ticket_support','support_ticket_category_select','support_ticket_open'].includes(o.custom_id)||/^ticket_type:[a-z][a-z0-9_-]{0,31}$/.test(o.custom_id))||Object.values(o).some(v=>Array.isArray(v)?v.some(walk):v&&typeof v==='object'?walk(v):false));return Boolean(walk(body));}
// Re-style only verified ticket-opening panels; never change their text or controls.
function applyTicketBanner(payload,branding){
 const value=JSON.parse(JSON.stringify(payload)),image=branding?.ticketImageUrl||'',color=parseInt(String(branding?.primary||'#5865f2').slice(1),16);
 if(!ticketPayload(value))return value;
 const gallery=image?{type:12,items:[{media:{url:image}}]}:null;
 const containsTicket=component=>ticketPayload({components:[component]});
 if(value.components?.some(c=>c.type===17)){
  for(const container of value.components){
   if(container.type!==17||!containsTicket(container))continue;
   container.accent_color=color;
   container.components=(container.components||[]).filter(c=>c.type!==12);
   if(gallery){const index=container.components.findIndex(c=>c.type===1);container.components.splice(index<0?container.components.length:index,0,gallery);}
  }
 }else if(Number(value.flags||0)&32768){
  value.components=(value.components||[]).filter(c=>c.type!==12);
  if(gallery)value.components.unshift(gallery);
 }else{
  value.embeds=value.embeds?.length?value.embeds:[{}];
  value.embeds[0].color=color;
  if(image)value.embeds[0].image={url:image};else delete value.embeds[0].image;
 }
 value.allowedMentions={parse:[]};
 return value;
}
async function refreshRegistered(guild,botId,excluded=[]){
 const config=require('./config').getGuildConfig(guild.id);
 if(!moduleEnabled(guild.id,'tickets'))return{updated:0,failed:0};
 const rows=(await core.query('SELECT channel_id,message_id,payload,state FROM nexabot_public_panels WHERE guild_id=$1',[guild.id])).rows;
 let updated=0,failed=0;
 for(const row of rows){
  if(excluded.includes(row.channel_id))continue;
  try{
   await require('./ticket-operations').withTicketLease('public-panel:'+guild.id+':'+row.channel_id,async()=>{
    const current=(await core.query('SELECT * FROM nexabot_public_panels WHERE guild_id=$1 AND channel_id=$2',[guild.id,row.channel_id])).rows[0];
    if(!current||!ticketPayload(current.payload))return;
    const payload=applyTicketBanner(current.payload,config.branding);
    await core.query('UPDATE nexabot_public_panels SET payload=$3,updated_at=NOW() WHERE guild_id=$1 AND channel_id=$2',[guild.id,row.channel_id,payload]);
    // Do not republish a deliberately removed panel; retain the recovery policy.
    if(current.state!=='synced')return;
    const channel=await guild.channels.fetch(row.channel_id);
    if(!channel?.isTextBased?.()||channel.guild.id!==guild.id)throw Error('Registered ticket channel unavailable');
    const message=await channel.messages.fetch({message:String(current.message_id),force:true}).catch(error=>{if(Number(error.code)===10008)return null;throw error;});
    if(!message||message.author?.id!==botId||!ticketPayload(message))return;
    await message.edit(require('./next-design').prepareEdit(message,payload,guild.id));updated++;
   });
  }catch(error){failed++;await require('./telemetry').recordError(error,{command:'ticket_banner_refresh',guildId:guild.id}).catch(()=>null);}
 }
 return{updated,failed};
}
async function register(channel,message,payload){if(!ticketPayload(payload))return;await core.query(`INSERT INTO nexabot_public_panels(guild_id,channel_id,message_id,payload,state) VALUES($1,$2,$3,$4,'synced') ON CONFLICT(guild_id,channel_id) DO UPDATE SET message_id=EXCLUDED.message_id,payload=EXCLUDED.payload,state='synced',error=NULL,updated_at=NOW()`,[channel.guild.id,channel.id,message.id,JSON.parse(JSON.stringify(payload))]);}
async function deleted(message){if(!message.guild)return;if(message.author?.id&&message.author.id!==message.guild.client.user.id)return;
 const t=await core.query(`UPDATE nexabot_tickets SET discord_state=CASE WHEN panel_repairs>=3 AND panel_repair_window>NOW()-INTERVAL '10 minutes' THEN 'failed' ELSE 'pending' END,panel_repairs=CASE WHEN panel_repair_window IS NULL OR panel_repair_window<NOW()-INTERVAL '10 minutes' THEN 1 ELSE panel_repairs+1 END,panel_repair_window=CASE WHEN panel_repair_window IS NULL OR panel_repair_window<NOW()-INTERVAL '10 minutes' THEN NOW() ELSE panel_repair_window END,sync_checked_at=NULL WHERE guild_id=$1 AND channel_id=$2 AND control_message_id=$3 AND status IN('open','pending','closed') RETURNING id,discord_state`,[message.guild.id,message.channel.id,message.id]);
 const p=await core.query(`UPDATE nexabot_public_panels SET state=CASE WHEN repair_count>=3 AND repair_window>NOW()-INTERVAL '10 minutes' THEN 'blocked' ELSE 'pending' END,repair_count=CASE WHEN repair_window IS NULL OR repair_window<NOW()-INTERVAL '10 minutes' THEN 1 ELSE repair_count+1 END,repair_window=CASE WHEN repair_window IS NULL OR repair_window<NOW()-INTERVAL '10 minutes' THEN NOW() ELSE repair_window END,error='Panel deleted; check other bots if this repeats',updated_at=NOW() WHERE guild_id=$1 AND channel_id=$2 AND message_id=$3 RETURNING state`,[message.guild.id,message.channel.id,message.id]);
 if(t.rows.some(r=>r.discord_state==='failed')||p.rows.some(r=>r.state==='blocked'))await require('./telemetry').recordError(new Error('Repeated NEXA ticket panel deletion; automatic repair paused after three attempts. Check server bots and permissions.'),{command:'ticket_panel_recovery_blocked',guildId:message.guild.id});
}
async function tick(client){const rows=(await core.query("SELECT * FROM nexabot_public_panels WHERE state='pending' ORDER BY updated_at LIMIT 5")).rows;for(const row of rows){const guild=client.guilds.cache.get(row.guild_id);if(!guild||!moduleEnabled(guild.id,'tickets'))continue;
 try{await require('./ticket-operations').withTicketLease('public-panel:'+row.guild_id+':'+row.channel_id,async()=>{const current=(await core.query('SELECT * FROM nexabot_public_panels WHERE guild_id=$1 AND channel_id=$2',[row.guild_id,row.channel_id])).rows[0];if(current.state!=='pending')return;current.payload=applyTicketBanner(current.payload,require('./config').getGuildConfig(guild.id).branding);const channel=await guild.channels.fetch(row.channel_id);if(!channel?.isTextBased?.()||channel.guild.id!==guild.id)throw new Error('Configured ticket panel channel unavailable.');let old;try{old=await channel.messages.fetch(current.message_id);}catch(error){if(Number(error.code)!==10008)throw error;}if(old?.author?.id===client.user.id){await old.edit(require('./next-design').prepareEdit(old,current.payload,guild.id));await core.query("UPDATE nexabot_public_panels SET state='synced',error=NULL,payload=$3 WHERE guild_id=$1 AND channel_id=$2",[row.guild_id,row.channel_id,current.payload]);return;}const nonce=crypto.createHash('sha256').update('public-panel:'+row.guild_id+':'+row.channel_id+':'+current.message_id).digest('hex').slice(0,24);await core.query("UPDATE nexabot_public_panels SET state='sending' WHERE guild_id=$1 AND channel_id=$2",[row.guild_id,row.channel_id]);try{const message=await channel.send({...current.payload,allowedMentions:{parse:[]},nonce,enforceNonce:true});await register(channel,message,current.payload);}catch(error){await core.query("UPDATE nexabot_public_panels SET state='uncertain',error=$1 WHERE guild_id=$2 AND channel_id=$3",[String(error.message).slice(0,500),row.guild_id,row.channel_id]);throw error;}});
 }catch(error){await core.query("UPDATE nexabot_public_panels SET state=CASE WHEN state='pending' THEN 'failed' ELSE state END,error=$1 WHERE guild_id=$2 AND channel_id=$3",[String(error.message).slice(0,500),row.guild_id,row.channel_id]);await require('./telemetry').recordError(error,{command:'public_ticket_panel_recovery',guildId:row.guild_id});}}
}
module.exports={ticketPayload,register,deleted,tick,applyTicketBanner,refreshRegistered};
