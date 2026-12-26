'use strict';
const {ChannelType,PermissionFlagsBits:P}=require('discord.js');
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
    channel_id text NOT NULL, user_id text NOT NULL, asked_at timestamptz NOT NULL DEFAULT now()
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
function visible(guild,channel) {
  return guild && guild.available!==false && channel && snowflake.test(guild.id) &&
    snowflake.test(channel.id) && [ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type) &&
    !config.getOwnerSettings().blacklistedGuilds.includes(guild.id) &&
    !(channel.parentId && channel.parentId===config.getGuildConfig(guild.id).channels.ticketCategory) &&
    publicRoom(guild,channel);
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
  const {rows}=await query(`SELECT seq::text AS cursor,id,guild_id,channel_id,user_id,asked_at FROM nexabot_ai_questions
    WHERE asked_at > now() - interval '7 days' AND guild_id=ANY($1::text[])
      AND ($2::text IS NULL OR user_id=$2) AND ($3::bigint IS NULL OR seq<$3)
    ORDER BY seq DESC LIMIT $4`,[[...scope.keys()],userId||null,before||null,pageSize+1]);
  const members=new Map();
  async function resolve(row) {
    const guild=scope.get(row.guild_id);
    const channel=guild?.channels.cache.get(row.channel_id);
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

module.exports={start,prune,publicReference,record,readPage};
