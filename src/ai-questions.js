'use strict';
const {ChannelType,PermissionFlagsBits:P,ButtonStyle,ComponentType,MessageFlags}=require('discord.js');
const {randomBytes,hkdfSync,createCipheriv,createDecipheriv}=require('node:crypto');
const {query}=require('./platform-core');
const config=require('./config');
const {publicRoom}=require('./server-learning');
const {memberOf}=require('./ai-discord-context');
const {cleanBotMention}=require('./belv-roster-rules');

const snowflake=/^\d{16,22}$/;
const pageSize=10;
let schema;
function ready() {
  if (!schema) schema=query(`CREATE TABLE IF NOT EXISTS nexabot_ai_questions (
    seq bigserial PRIMARY KEY, id text UNIQUE NOT NULL, guild_id text NOT NULL,
    channel_id text, user_id text NOT NULL, asked_at timestamptz NOT NULL DEFAULT now(),
    shared text, CHECK ((channel_id IS NULL) <> (shared IS NULL))
  )`).then(()=>query('CREATE INDEX IF NOT EXISTS nexabot_ai_questions_expiry ON nexabot_ai_questions(asked_at)'))
    .catch(error=>{schema=null;throw error;});
  return schema;
}

async function prune() {
  await ready();
  await query("DELETE FROM nexabot_ai_questions WHERE asked_at <= now() - interval '7 days'");
}
function start() {
  const clean=()=>prune().catch(()=>console.warn('[AI questions] Cleanup unavailable'));
  void clean();
  setInterval(clean,3600000).unref();
}

function safeText(value) {
  return typeof value==='string' && value.trim().length>0 && value.length<=4000 &&
    !require('./ai').looksSensitive(value) &&
    !/(?:\S+@\S+\.\S+|(?:https?|postgres(?:ql)?):\/\/\S+|(?:\d[ .()+-]*){9,}|(?:bearer|password|jelsz[oó]|token|api[ _-]?(?:kulcs|key))\s+\S+)/iu.test(value);
}
function eligible(guild,channel) {
  return guild && guild.available!==false && channel && snowflake.test(guild.id) &&
    snowflake.test(channel.id) && channel.guildId===guild.id && [ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type) &&
    !config.getOwnerSettings().blacklistedGuilds.includes(guild.id) &&
    !channel.nsfw && !channel.parent?.nsfw && !/^nexabot-(?:ticket|web-support)/i.test(channel.topic||'') &&
    !ticketCategory(guild.id,channel.parentId);
}
function ticketCategory(guildId,parent) {
  if (!parent) return false;
  const {channels,tickets}=config.getGuildConfig(guildId);
  return [channels.ticketCategory,tickets?.fallbackCategoryId,...Object.values(tickets?.categoryIds||{})].includes(parent);
}
function visible(guild,channel) {
  return eligible(guild,channel) && publicRoom(guild,channel);
}

// Track only the source IDs. Neither the answer nor a snapshot of a public message is saved.
function publicReference(message,text) {
  try {
    const {id,guild,channel,author}=message;
    if (!snowflake.test(id) || !snowflake.test(author?.id) || author.bot || message.webhookId ||
        message.editedTimestamp || !visible(guild,channel) || !safeText(text)) return null;
    return {id,guildId:guild.id,channelId:channel.id,userId:author.id};
  } catch { return null; }
}

async function record({id,guildId,channelId,userId}) {
  await ready();
  await query(`INSERT INTO nexabot_ai_questions(id,guild_id,channel_id,user_id)
    VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING`,[id,guildId,channelId,userId]);
}

async function readPage(viewer,guilds,{guildId='',userId='',before=''}={}) {
  if (!config.isBotOwner(viewer)) throw new Error('Primary owner required');
  const scope=new Map(guilds.filter(g=>!guildId || g.id===guildId).map(g=>[g.id,g]));
  const empty={items:[],next:null};
  if (!scope.size || (userId && !snowflake.test(userId)) || (before && !/^[1-9]\d{0,17}$/.test(before))) return empty;
  await ready();
  const {rows}=await query(`SELECT seq::text AS cursor,id,guild_id,channel_id,user_id,asked_at,shared FROM nexabot_ai_questions
    WHERE asked_at > now() - interval '7 days' AND guild_id=ANY($1::text[])
      AND ($2::text IS NULL OR user_id=$2) AND ($3::bigint IS NULL OR seq<$3)
    ORDER BY seq DESC LIMIT $4`,[[...scope.keys()],userId||null,before||null,pageSize+1]);
  const members=new Map();
  async function resolve(row) {
    const guild=scope.get(row.guild_id);
    if (!guild || config.getOwnerSettings().blacklistedGuilds.includes(guild.id)) return null;
    if (row.shared) {
      // The author shared only this prompt. Never fetch the source channel, reply or history.
      const {username,name,text}=unseal(row,viewer);
      if (!safeText(text)) return null;
      return {id:row.id,at:row.asked_at,guildId:guild.id,guild:guild.name,shared:true,
        userId:row.user_id,username,name,text};
    }
    const channel=guild.channels.cache.get(row.channel_id);
    if (!visible(guild,channel)) return null;
    if (!members.has(guild.id)) members.set(guild.id,memberOf(guild,viewer));
    const owner=await members.get(guild.id);
    const allowed=()=>owner?.id===viewer && channel.permissionsFor(owner)?.has([P.ViewChannel,P.ReadMessageHistory]);
    if (!allowed()) return null;
    const message=await channel.messages.fetch({message:row.id,force:true,cache:false});
    const text=cleanBotMention(message.content,message.client.user.id);
    const ref=publicReference(message,text);
    if (!ref || !allowed() || ref.id!==row.id || ref.guildId!==guild.id ||
        ref.channelId!==channel.id || ref.userId!==row.user_id) return null;
    return {id:ref.id,at:row.asked_at,guildId:guild.id,guild:guild.name,channelId:channel.id,
      channel:channel.name,userId:ref.userId,username:message.author.username,name:message.author.globalName,text};
  }
  const items=await Promise.all(rows.slice(0,pageSize).map(row=>resolve(row).catch(()=>null)));
  return {items:items.filter(Boolean),next:rows.length>pageSize?rows[pageSize-1].cursor:null};
}


// Separate from personal memory. Bind the ciphertext to the intended owner and author.
function key() {
  const secret=process.env.DISCORD_CLIENT_SECRET;
  if (!secret || Buffer.byteLength(secret)<32) throw new Error('Secure storage unavailable');
  return hkdfSync('sha256',Buffer.from(secret),'NEXA','owner-question-share-v1',32);
}
function binding(owner,id,guildId,userId) {
  return Buffer.from(JSON.stringify([owner,id,guildId,userId]));
}
function seal(owner,{id,guildId,user},text) {
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key(),iv);
  cipher.setAAD(binding(owner,id,guildId,user.id));
  const data=JSON.stringify({username:user.username,name:user.globalName,text});
  const encrypted=Buffer.concat([cipher.update(data,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
}
function unseal(row,owner) {
  const bytes=Buffer.from(row.shared,'base64url');
  const decipher=createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));
  decipher.setAAD(binding(owner,row.id,row.guild_id,row.user_id));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
}

async function share(interaction) {
  const {id,user,guildId,guild,channel,options}=interaction;
  const owner=config.getBotOwnerId();
  if (!owner || interaction.commandName!=='nexa' || options.getSubcommand()!=='kerdes' ||
      options.getBoolean?.('megosztas')!==true || guild?.id!==guildId || !eligible(guild,channel) ||
      !snowflake.test(id) || !snowflake.test(user.id) || user.bot || !config.isAiAllowedUser(user.id,guildId) ||
      !config.moduleEnabled(guildId,'ai')) return false;
  const text=options.getString('szoveg',true);
  if (!safeText(text) || text.length>1500) return false;
  const encrypted=seal(owner,interaction,text);
  await ready();
  const result=await query(`INSERT INTO nexabot_ai_questions(id,guild_id,user_id,shared)
    VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id`,[id,guildId,user.id,encrypted]);
  return result.rows.length===1;
}

async function remove(guildId,userId,id=null) {
  await ready();
  await query(`DELETE FROM nexabot_ai_questions WHERE guild_id=$1 AND user_id=$2
    AND shared IS NOT NULL AND ($3::text IS NULL OR id=$3)`,[guildId,userId,id]);
}
function button(id,en,removed=false) {
  const label=removed?(en?'Sharing withdrawn':'Megosztás visszavonva'):
    (en?'Withdraw sharing':'Megosztás visszavonása');
  return [{type:ComponentType.ActionRow,components:[{type:ComponentType.Button,
    style:ButtonStyle.Secondary,custom_id:'ai-question:revoke:'+id,label,disabled:removed}]}];
}
async function withdraw(i) {
  const id=i.customId.slice('ai-question:revoke:'.length);
  if (!snowflake.test(id) || !i.guildId) return;
  await i.deferUpdate();
  const en=i.locale?.startsWith('en');
  try {
    await remove(i.guildId,i.user.id,id);
  } catch {
    return i.followUp({flags:MessageFlags.Ephemeral,content:en?'Please retry withdrawal.':'Próbáld újra a visszavonást.'});
  }
  return i.editReply({components:button(id,en,true)});
}

module.exports={start,prune,publicReference,record,readPage,share,button,withdraw,remove};
