const crypto=require('node:crypto');
const {PermissionFlagsBits}=require('discord.js');
const core=require('./platform-core'),ops=require('./ticket-operations');
const {getGuildConfig}=require('./config');
const {ticketOptions,BASE_TICKET_TYPES}=require('./workflow-options');
async function allowedCategories(guild,userId){const m=await core.member(guild,userId),config=getGuildConfig(guild.id),types=[...BASE_TICKET_TYPES,'order',...ticketOptions(config.tickets).customTypes.map(t=>t.key)];return{member:m,categories:types.filter(type=>ops.isTicketStaff(m,type))};}
async function get(guild,userId,ticketId,{deleted=false,self=false}={}){if(!/^\d{1,19}$/.test(String(ticketId)))core.fail(400,'Invalid ticket ID.');const t=(await core.query('SELECT * FROM nexabot_tickets WHERE id=$1 AND guild_id=$2',[ticketId,guild.id])).rows[0];if(!t||(!deleted&&['deleted','deleting'].includes(t.status)))core.fail(404,'Ticket not found / A ticket nem található.');const m=await core.member(guild,userId);if(!(self&&t.owner_id===userId)&&!(!self&&ops.isTicketStaff(m,t.category)))core.fail(403,'Ticket staff permission required / Az ügy kategóriájához staffjog kell.');return t;}
// Field names are fixed by the caller. Bind every search word as a literal,
// including punctuation that would otherwise be a SQL wildcard.
function searchTerms(search,fields,bind){
  const text=`translate(lower(concat_ws(' ',${fields.join(',')})), 'áéíóöőúüűÁÉÍÓÖŐÚÜŰ', 'aeiooouuuaeiooouuu')`;
  return String(search||'').trim().slice(0,100).replace(/^#(?=\d)/,'').toLowerCase()
    .normalize('NFD').replace(/\p{M}/gu,'').split(/\s+/).filter(Boolean)
    .map(word=>`strpos(${text},${bind(word)})>0`);
}
async function list(guild,userId,params){
  const {categories}=await allowedCategories(guild,userId);
  if(!categories.length)core.fail(403,'Ticket staff permission required.');
  const status=params.get('status')||'',before=params.get('before')||null;
  if(before&&(!/^\d{1,19}$/.test(before)||BigInt(before)>9223372036854775807n))core.fail(400,'Invalid cursor.');
  if(!['','open','pending','closed','deleted','deleting'].includes(status))core.fail(400,'Invalid status.');
  const values=[guild.id,categories];
  const bind=value=>{values.push(value);return '$'+values.length;};
  const filters=searchTerms(params.get('q'),['subject','owner_id','id::text','tags::text','claimed_by'],bind);
  const where=['guild_id=$1','category=ANY($2::text[])',...filters];
  const counts=await core.query(`SELECT status,COUNT(*)::int count FROM nexabot_tickets WHERE ${where.join(' AND ')} GROUP BY status`,[...values]);
  where.push(status?'status='+bind(status):"status<>'deleted'");
  if(before)where.push('id<'+bind(before));
  const rows=(await core.query(`SELECT * FROM nexabot_tickets WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 31`,values)).rows;
  return {rows:rows.slice(0,30),next:rows.length>30?rows[29].id:null,counts:counts.rows};
}

async function channelFor(guild,ticket){let ch;try{ch=await guild.channels.fetch(ticket.channel_id);}catch{core.fail(409,'The ticket channel is missing / A ticketcsatorna hiányzik.');}if(!ch||ch.guild?.id!==guild.id||!ch.isTextBased?.())core.fail(409,'Ticket channel unavailable.');return ch;}
async function capture(message){if(!message.guild||!String(message.channel?.topic||'').startsWith('nexabot-ticket|'))return;const t=(await core.query("SELECT id FROM nexabot_tickets WHERE guild_id=$1 AND channel_id=$2 AND status NOT IN('deleted','deleting')",[message.guild.id,message.channel.id])).rows[0];if(!t)return;const attachments=[...(message.attachments?.values?.()||[])].map(a=>a.url).filter(u=>/^https:\/\/(?:cdn|media)\.discordapp\.(?:com|net)\//.test(u)).slice(0,5);const text=String(message.content||'').slice(0,4000)+(attachments.length?'\n'+attachments.join('\n'):'');if(!text)return;await core.query('INSERT INTO nexabot_ticket_messages(ticket_id,guild_id,author_id,author_name,content,discord_message_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(guild_id,discord_message_id) DO NOTHING',[t.id,message.guild.id,message.author?.id||'unknown',String(message.author?.globalName||message.author?.username||'Discord').slice(0,100),text.slice(0,6000),message.id,message.createdAt||new Date()]);}
async function detail(guild,userId,ticketId,before=null,{self=false}={}){const ticket=await get(guild,userId,ticketId,{deleted:true,self});if(before&&!/^\d{1,19}$/.test(String(before)))core.fail(400,'Invalid message cursor.');
 if(!['deleted','deleting'].includes(ticket.status)&&!before&&(!ticket.history_synced_at||Date.now()-new Date(ticket.history_synced_at).getTime()>60000)){
  try{const ch=await channelFor(guild,ticket),messages=await ch.messages.fetch({limit:100});for(const m of [...messages.values()].sort((a,b)=>a.createdTimestamp-b.createdTimestamp))await capture(m);await core.query('UPDATE nexabot_tickets SET history_synced_at=NOW() WHERE id=$1',[ticket.id]);}catch(error){ticket.historyWarning='Discord history sync needs attention / Az előzmények Discord-szinkronja ellenőrzendő.';}
 }
 const rows=(await core.query('SELECT * FROM nexabot_ticket_messages WHERE ticket_id=$1 AND guild_id=$2 AND ($3::bigint IS NULL OR id<$3) AND ($4::boolean=FALSE OR internal=FALSE) ORDER BY id DESC LIMIT 51',[ticket.id,guild.id,before,self])).rows;const notes=self?[]:(await core.query('SELECT * FROM nexabot_ticket_notes WHERE ticket_id=$1 ORDER BY id DESC LIMIT 20',[ticket.id])).rows;return{ticket,messages:rows.slice(0,50).reverse(),previous:rows.length>50?rows[49].id:null,notes};
}
async function operate(guild,userId,ticketId,{action,revision,value='',requestKey,self=false}){if(self&&!['close','reopen'].includes(action))core.fail(403,'Customer action not allowed.');const ticket=await get(guild,userId,ticketId,{deleted:action==='delete',self});if(!Number.isInteger(Number(revision)))core.fail(400,'Missing ticket revision.');const map={close:'ticket_close_submit',reopen:'ticket_reopen',claim:'ticket_claim',unclaim:'ticket_unclaim',assign:'ticket_assign_submit',priority:'ticket_priority_submit',pending:'ticket_pending',sync:'ticket_sync',delete:'ticket_delete_submit'};if(!map[action])core.fail(400,'Unknown ticket action.');const reserved=await core.reserve(guild.id,userId,requestKey,'ticket-operation',{ticketId:String(ticketId),action,revision:Number(revision),value:String(value)});if(!reserved.fresh)return reserved.row.result;const ch=await channelFor(guild,ticket);let output;
 try{
  const actor = (await core.member(guild,userId)).user;
  const captureReply = async payload => { output = typeof payload === 'string' ? payload : payload.content || 'Saved'; };
  await ops.handleTicketOperations({
   id: requestKey, customId: map[action], expectedRevision: Number(revision),
   guild, guildId: guild.id, channel: ch, channelId: ch.id, user: actor, client: guild.client,
   fields: { getTextInputValue: () => String(value) },
   deferReply: async () => {}, deferUpdate: async () => {}, deleteReply: async () => {},
   editReply: captureReply, followUp: captureReply
  }, () => {});
  if(String(output).startsWith('❌')){await core.finish(guild.id,requestKey,'done',{saved:false,message:output});core.fail(409,output);}const result={saved:true,message:output||'Saved'};await core.finish(guild.id,requestKey,'done',result);return result;}catch(error){await core.finish(guild.id,requestKey,'uncertain',{error:error.message}).catch(()=>null);throw error;}
}
async function reply(guild,userId,ticketId,{content,requestKey,internal=false,self=false}){if(self&&internal)core.fail(403,'Internal notes are staff-only.');const ticket=await get(guild,userId,ticketId,{self});if(self&&ticket.locked)core.fail(409,'This case is locked; staff must unlock it first.');const text=String(content||'').trim();if(!text||text.length>4000)core.fail(400,'Reply must have 1–4000 characters / A válasz 1–4000 karakter lehet.','content');if(['closed','deleted','deleting'].includes(ticket.status)&&!internal)core.fail(409,'Reopen the ticket first / Előbb nyisd újra az ügyet.');const m=await core.member(guild,userId);const reserved=await core.reserve(guild.id,userId,requestKey,'ticket-reply',{ticketId:String(ticketId),content:text,internal});if(!reserved.fresh)return reserved.row.result;
 const row=(await core.query('INSERT INTO nexabot_ticket_messages(ticket_id,guild_id,author_id,author_name,content,source,internal,request_key,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(ticket_id,request_key) DO UPDATE SET request_key=EXCLUDED.request_key RETURNING *',[ticket.id,guild.id,userId,m.displayName||m.user.username,text,'web',internal,requestKey,internal?'sent':'pending'])).rows[0];
 if(internal){await core.query('INSERT INTO nexabot_ticket_notes(ticket_id,author_id,content) VALUES($1,$2,$3)',[ticket.id,userId,text]);await core.finish(guild.id,requestKey,'done',{saved:true});return{saved:true};}
 let sending=false;
 try{const ch=await channelFor(guild,ticket);await core.query("UPDATE nexabot_ticket_messages SET state='sending' WHERE id=$1",[row.id]);sending=true;const sent=await ch.send({embeds:[require('./utils').baseEmbed(String(m.displayName||m.user.username).slice(0,80)+' · NEXA web',text)],allowedMentions:{parse:[]},nonce:crypto.createHash('sha256').update('ticket-reply:'+row.id).digest('hex').slice(0,24),enforceNonce:true});await core.query("UPDATE nexabot_ticket_messages SET state='sent',discord_message_id=$1 WHERE id=$2",[sent.id,row.id]);await core.query('UPDATE nexabot_tickets SET first_response_at=COALESCE(first_response_at,NOW()) WHERE id=$1 AND owner_id<>$2',[ticket.id,userId]);if(self)await require('./next-ticket-autopilot').enqueue(guild.id,sent.id)
    .catch(error=>require('./telemetry').recordError(error,{guildId:guild.id,command:'ticket_ai_enqueue'}));await core.audit('ticket_web_reply',{guildId:guild.id,actorId:userId,targetId:String(ticket.id)});await core.finish(guild.id,requestKey,'done',{saved:true});return{saved:true};}
 catch(error){await core.query('UPDATE nexabot_ticket_messages SET state=$1,error=$2 WHERE id=$3',[sending?'uncertain':'failed',String(error.message).slice(0,300),row.id]).catch(()=>null);await core.finish(guild.id,requestKey,'uncertain',{error:error.message}).catch(()=>null);core.fail(503,'The reply is saved, delivery needs review before resending / A válasz mentve; újraküldés előtt ellenőrizd a Discord-kézbesítést.');}
}
async function edited(message){if(!message.guild||typeof message.content!=='string')return;await core.query('UPDATE nexabot_ticket_messages SET content=$1 WHERE guild_id=$2 AND discord_message_id=$3',[message.content.slice(0,6000),message.guild.id,message.id]);}
async function messageDeleted(message){if(!message.guild)return;await core.query("UPDATE nexabot_ticket_messages SET state='deleted' WHERE guild_id=$1 AND discord_message_id=$2",[message.guild.id,message.id]);}

async function policy(guild,userId,{category,roles,parentId}){await core.manager(guild,userId);const c=getGuildConfig(guild.id),p=ticketOptions(c.tickets),types=[...BASE_TICKET_TYPES,...p.customTypes.map(t=>t.key)];if(!types.includes(category))core.fail(400,'Invalid ticket category.','category');if(!Array.isArray(roles)||roles.length>10)core.fail(400,'Choose up to ten staff roles.','categoryRoles');await guild.roles.fetch();for(const roleId of roles)if(!guild.roles.cache.has(core.id(roleId))||roleId===guild.id)core.fail(400,'Invalid staff role.','categoryRoles');if(parentId){const ch=await guild.channels.fetch(core.id(parentId));if(!ch||ch.type!==require('discord.js').ChannelType.GuildCategory)core.fail(400,'Choose a Discord category.','parentId');}const categoryRoleIds={...p.categoryRoleIds},categoryIds={...p.categoryIds};if(roles.length)categoryRoleIds[category]=[...new Set(roles)];else delete categoryRoleIds[category];if(parentId)categoryIds[category]=parentId;else delete categoryIds[category];await require('./config').setGuildConfig(guild.id,{...c,tickets:{...c.tickets,categoryRoleIds,categoryIds}});await core.query("UPDATE nexabot_tickets SET discord_state='pending',sync_checked_at=NULL WHERE guild_id=$1 AND category=$2 AND status IN('open','pending','closed')",[guild.id,category]);await core.audit('ticket_category_policy',{guildId:guild.id,actorId:userId,metadata:{category,roles,parentId}});return{saved:true,message:'Saved. Existing ticket permissions queued for Discord sync / Mentve. A meglévő ticketjogosultságok Discord-szinkronra várnak.'};}
module.exports={searchTerms,get,list,detail,capture,operate,reply,allowedCategories,policy,edited,messageDeleted};
