const {randomUUID}=require('node:crypto');
const {ChannelType,PermissionFlagsBits:P}=require('discord.js');
const {getGuildConfig}=require('./config');
const {query}=require('./platform-core');
const {redact}=require('./next-autopilot');
const {normalized,isRulesChannel,interpret,passage}=require('./ticket-rules');

const PAGE=40;
const CHANNEL_WORD=/^(?:bejelentes|kiiras|kozlemeny|szabalyzat|szabaly|hirek|announcement|rules|news|updates?|vip|premium|informacio|info|tajekoztato|szerverinfo|tudnivalok|tamogatas|adomany|rangok|gyik|faq)(?:ok|ek|ak|k|s|i)?$/;
const NOISY_CHANNEL=/\b(?:log\w*|naplo\w*|welcome|koszonto|belepes\w*|tickets?|invites?|moderation|audit|activity|voice)\b/;
const GENERAL_ROLE=/^(?:member|members|tag|tagok|verified|ellenorzott|verified member|jatekos|player)$/;
const PRIVILEGED=[P.Administrator,P.ManageGuild,P.ManageChannels,P.ManageMessages,P.ManageRoles,P.KickMembers,P.BanMembers,P.ModerateMembers];
const STOP_WORDS=new Set('hogy hogyan szeretnek szeretne tudok tudom mikent melyik mit lehet miert vot csak meg vagy van ezt azt azon ebben getter nalam nekem akkor kulon nagyon lenne kerlek mondd nekunk szerver szerveren discon discord discoron nem ezt azt the and are can could have would what where how this that there about which'.split(' '));
const ACQUISITION=/\b(?:kapni|kaphat\w*|szerez\w*|igenyel\w*|vasarol\w*|jelentkez\w*|hozzajut\w*)\b/;
const COST=/\b(?:mennyibe|mennyiert|ar|ara|arak|arat|ingyen\w*|olcsobb|dragabb)\b/;
const INTENT_SIGNALS=[
  [ACQUISITION,['nyiss','nyitni','igenyl','vasarl','jelentkez','feltetel','szerezhet','kaphat']],
  [COST,['arak','csomag','ingyen','fizet','forint','eur','usd']],
  [/\b(?:elony\w*|nyujt\w*|mit ad|mire jo|jogosultsag\w*)\b/,['elony','hozzafer','jogosultsag','exkluziv']],
  [/\b(?:mikor|meddig|hanykor|idopont\w*|hatarido\w*)\b/,['datum','idopont','hatarido','kezdodik','befejezodik','lejar']],
  [/\b(?:hol|hova|merre|melyik csatorna\w*)\b/,['csatorna','elerheto','talalod','nyiss','link']]
];
const recentFetch=new Map();

function terms(value) {
  return [...new Set(normalized(value).split(' ').filter(token=>token.length>=3&&!STOP_WORDS.has(token)&&token!=='redacted'))].slice(-28);
}

function intents(question) {
  const signals=INTENT_SIGNALS.flatMap(([pattern,words])=>pattern.test(question)?words:[]);
  return [...new Set(signals)];
}

function vipPurchaseSource(question,posts) {
  const ask=normalized(question);
  if (!/\bvip\b/.test(ask) || !ACQUISITION.test(ask) || COST.test(ask) ||
      /\b(?:elony\w*|nelkul|muszaj|kotelezo)\b/.test(ask)) return null;
  return posts.find(post=>post.answer.split(/[.!?\n]/).some(line=>{
    const text=normalized(line);
    return /\b(?:nyiss(?:al)? (?:egy )?vip vasarlasi ticket(?:et)?|vip vasarlasi ticket(?:et)? (?:kell |tudsz )?nyitni)\b/.test(text) &&
      !/\b(?:ne|nem|tilos|korabban|megszunt|szunetel)\b/.test(text);
  })) || null;
}

function communityPermissions(channel,settings) {
  const guild=channel.guild;
  const roles=guild.roles;
  const ids=settings.roles||{};
  const ignored=new Set([ids.staff,ids.dashboard,ids.shift,ids.bot].filter(Boolean));
  const configured=new Set([ids.human,ids.auto,ids.verified].filter(Boolean));
  if (guild.id===require('./constants').SUPPORT_GUILD_ID) {
    for (const role of roles.cache.values()) {
      const team=require('./support-hub').current(guild)?.roles;
      if ([team?.hungarian.id,team?.english.id].includes(role.id)) configured.add(role.id);
    }
  }
  const common=[...(roles.cache?.values()||[])].filter(role=>
    !role.managed && !ignored.has(role.id) && !role.permissions?.any?.(PRIVILEGED) &&
    (configured.has(role.id) || GENERAL_ROLE.test(normalized(role.name)))
  );
  return [roles.everyone,...common].map(role=>channel.permissionsFor?.(role,false))
    .filter(permissions=>permissions?.has([P.ViewChannel,P.ReadMessageHistory],false));
}

function explicitlyOfficial(channel,config) {
  const name=normalized(channel.name);
  return isRulesChannel(channel) || channel.type===ChannelType.GuildAnnouncement || config.channels.announcements===channel.id ||
    config.branding.announcementAutoChannels.includes(channel.id) ||
    name.split(' ').some(word=>CHANNEL_WORD.test(word)) || /\bki iras(?:ok)?\b/.test(name);
}

function publicSource(channel,settings) {
  const guild=channel?.guild;
  if (!guild?.roles?.everyone || ![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type) ||
      channel.nsfw || channel.parent?.nsfw || /^nexabot-(?:ticket|web-support)\|/i.test(channel.topic||'')) return false;
  if (guild.members?.me && !memberCanRead(channel,guild.members.me)) return false;
  const config=settings||getGuildConfig(guild.id);
  const permissions=communityPermissions(channel,config);
  if (!permissions.length) return false;
  return explicitlyOfficial(channel,config) ||
    (!NOISY_CHANNEL.test(normalized(channel.name)) && permissions.every(perm=>!perm.has(P.SendMessages,false)));
}

function componentText(components,depth=0) {
  if (depth>=4) return [];
  return (components||[]).flatMap(item=>{
    const value=item?.toJSON?.()||item;
    return [
      ...(value?.type===10 && typeof value.content==='string'?[value.content]:[]),
      ...componentText(value?.components,depth+1)
    ];
  });
}

function document(message,channel=message?.channel) {
  if (!message?.author || message.partial || message.system || message.channelId && message.channelId!==channel.id) return null;
  const guild=channel.guild;
  const author=message.author;
  const settings=getGuildConfig(guild.id);
  const permissions=communityPermissions(channel,settings);
  const readOnly=permissions.length>0 && permissions.every(perm=>!perm.has(P.SendMessages,false));
  const publisher=author.id===guild.ownerId || author.id===guild.client?.user?.id ||
    message.member?.permissions?.any?.([P.Administrator,P.ManageGuild,P.ManageMessages,P.ManageChannels]);
  if (!publisher && !(readOnly && explicitlyOfficial(channel,settings))) return null;
  const content=redact([
    message.content,
    ...(message.embeds||[]).flatMap(embed=>[embed.title,embed.description,...(embed.fields||[]).flatMap(field=>[field.name,field.value])]),
    ...componentText(message.components)
  ].filter(Boolean).join('\n'),12000).replace(
    /(?:mfa\.[\w-]{20,}|[\w-]{20,}\.[\w-]{6}\.[\w-]{20,}|@everyone|@here)/gi,'[redacted]'
  ).trim();
  if (content.length<12 || !/^\d{16,22}$/.test(message.id)) return null;
  return {guild_id:guild.id,channel_id:channel.id,message_id:message.id,content,
    search_text:normalized(channel.name+' '+content),source_revision:message.editedTimestamp||message.createdTimestamp,
    posted_at:new Date(message.createdTimestamp).toISOString()};
}

async function save(rows) {
  if (!rows.length) return;
  await query("INSERT INTO nexabot_ticket_announcements(guild_id,channel_id,message_id,content,search_text,source_revision,posted_at) "+
    "SELECT guild_id,channel_id,message_id,content,search_text,source_revision,posted_at FROM jsonb_to_recordset($1::jsonb) "+
    "AS input(guild_id text,channel_id text,message_id text,content text,search_text text,source_revision bigint,posted_at timestamptz) "+
    "ON CONFLICT(guild_id,message_id) DO UPDATE SET content=EXCLUDED.content,search_text=EXCLUDED.search_text,source_revision=EXCLUDED.source_revision "+
    "WHERE EXCLUDED.source_revision>=nexabot_ticket_announcements.source_revision",[JSON.stringify(rows)]);
}

async function forget(guildId,ids) {
  await query('DELETE FROM nexabot_ticket_announcements WHERE guild_id=$1 AND message_id=ANY($2::text[])',
    [guildId,Array.isArray(ids)?ids:[ids]]);
}

async function capture(message) {
  const channel=message.channel;
  if (!publicSource(channel)) return;
  const item=document(message,channel);
  if (item) await save([item]);
  else if (!message.partial && message.editedTimestamp) await forget(channel.guild.id,message.id);
}

async function forgetChannel(guildId,channelId) {
  await query("WITH removed AS (DELETE FROM nexabot_ticket_announcement_scans WHERE guild_id=$1 AND channel_id=$2) "+
    "DELETE FROM nexabot_ticket_announcements WHERE guild_id=$1 AND channel_id=$2",[guildId,channelId]);
}

function memberCanRead(channel,member) {
  return member && channel.permissionsFor?.(member)?.has([P.ViewChannel,P.ReadMessageHistory]);
}

function sourceChannels(guild) {
  const settings=getGuildConfig(guild.id);
  return [...(guild.channels?.cache?.values()||[])].filter(ch=>ch.guild?.id===guild.id && publicSource(ch,settings));
}

async function backfill(channel,before) {
  const result=await channel.messages.fetch({limit:PAGE,cache:false,...(before?{before}:{})});
  const messages=[...result.values()];
  await save(messages.map(message=>document(message,channel)).filter(Boolean));
  const oldest=messages.reduce((min,message)=>!min||BigInt(message.id)<BigInt(min)?message.id:min,null);
  return {oldest,complete:messages.length<PAGE};
}

function recentlyScanned(id) {
  const now=Date.now();
  if ((recentFetch.get(id)||0)>now) return true;
  recentFetch.set(id,now+10*60_000);
  return false;
}

async function candidates(guildId,channelIds,keys,signals,phrases,ruleIds) {
  return (await query("SELECT entry.message_id,entry.channel_id FROM nexabot_ticket_announcements entry "+
    "CROSS JOIN LATERAL (SELECT COUNT(*) AS hits FROM unnest($3::text[]) word WHERE strpos(entry.search_text,word)>0) match "+
    "CROSS JOIN LATERAL (SELECT COUNT(*) AS hits FROM unnest($4::text[]) word WHERE strpos(entry.search_text,word)>0) intent "+
    "CROSS JOIN LATERAL (SELECT COUNT(*) AS hits FROM unnest($5::text[]) phrase WHERE strpos(entry.search_text,phrase)>0) nearby "+
    "WHERE guild_id=$1 AND channel_id=ANY($2::text[]) AND (match.hits>0 OR channel_id=ANY($6::text[])) "+
    "ORDER BY (2*match.hits+LEAST(intent.hits,5)+2*LEAST(nearby.hits,3)+CASE WHEN channel_id=ANY($6::text[]) THEN 4 ELSE 0 END) DESC,match.hits DESC,posted_at DESC,message_id DESC LIMIT 12",
  [guildId,channelIds,keys,signals,phrases,ruleIds])).rows;
}

async function matching(guild,userId,text) {
  const policy=interpret(text);
  const keys=[...new Set([...terms(text),...policy.signals,...(policy.section?[policy.section+' ']:[])])];
  if (!keys.length || !guild) return [];
  const signals=intents(normalized(text));
  const phrases=keys.filter(key=>!ACQUISITION.test(key)).slice(-5).flatMap(key=>signals.map(signal=>key+' '+signal));
  const sources=sourceChannels(guild);
  if (!sources.length) return [];
  const member=await guild.members.fetch({user:userId,force:true}).catch(()=>null);
  if (!member || member.id!==userId) return [];
  const visible=sources.filter(ch=>memberCanRead(ch,member));
  if (!visible.length) return [];
  const byId=new Map(visible.map(ch=>[ch.id,ch]));
  const ruleIds=policy.policy?visible.filter(isRulesChannel).map(ch=>ch.id):[];
  const lookup=()=>candidates(guild.id,[...byId.keys()],keys,signals,phrases,ruleIds);
  let found=await lookup();
  if (!found.length || ruleIds.length && !found.some(row=>ruleIds.includes(row.channel_id))) {
    // Serve new tickets while the background scan fills older pages.
    const likely=ruleIds.length?ruleIds.map(id=>byId.get(id)):visible.filter(ch=>keys.some(key=>normalized(ch.name).includes(key)));
    const sample=(likely.length?likely:visible).slice(0,2).filter(ch=>!recentlyScanned(ch.id));
    await Promise.allSettled(sample.map(ch=>backfill(ch,null)));
    if (sample.length) found=await lookup();
  }
  async function verify(row) {
    const channel=byId.get(row.channel_id);
    if (!publicSource(channel) || !memberCanRead(channel,member)) return null;
    try {
      const current=await channel.messages.fetch({message:row.message_id,force:true,cache:false});
      const item=document(current,channel);
      const rules=isRulesChannel(channel);
      if (!item || item.message_id!==row.message_id || (!keys.some(key=>item.search_text.includes(key)) && !(rules&&policy.policy))) return null;
      const part=passage(item.content,policy,keys);
      return {id:'discord:'+item.message_id,title:redact(channel.name,100),...part,rules,
        channelId:channel.id,revision:item.source_revision,
        url:'https://discord.com/channels/'+guild.id+'/'+channel.id+'/'+item.message_id};
    } catch (error) {
      if (Number(error.code)===10008) await forget(guild.id,row.message_id);
    }
  }
  // The index is ranked. Verify in small parallel batches, preserving order.
  const sourcesOut=[];
  for (let n=0;n<found.length && sourcesOut.length<4;) {
    const batch=found.slice(n,n+Math.min(3,4-sourcesOut.length));
    const verified=await Promise.all(batch.map(verify));
    sourcesOut.push(...verified.filter(Boolean));
    n+=batch.length;
  }
  return sourcesOut;
}

async function stillVisible(guild,userId,post) {
  const channel=guild?.channels?.cache.get(post.channelId);
  if (!channel || channel.guild?.id!==guild.id || !publicSource(channel)) return false;
  const member=await guild.members.fetch({user:userId,force:true}).catch(()=>null);
  if (member?.id!==userId || !memberCanRead(channel,member)) return false;
  const id=post.id.slice('discord:'.length);
  const current=await channel.messages.fetch({message:id,force:true,cache:false}).catch(()=>null);
  const item=current && document(current,channel);
  return !!item && item.message_id===id && item.source_revision===post.revision && item.content.includes(post.answer);
}

let lastDiscovery=0;
async function tick(client) {
  const available=[...client.guilds.cache.values()].filter(guild=>guild.available!==false);
  const byId=new Map(available.flatMap(guild=>sourceChannels(guild)).map(ch=>[ch.id,ch]));
  if (available.length && Date.now()-lastDiscovery>55_000) {
    const pairs=[...byId.values()].map(ch=>({guild_id:ch.guild.id,channel_id:ch.id}));
    await query("INSERT INTO nexabot_ticket_announcement_scans(guild_id,channel_id) "+
      "SELECT guild_id,channel_id FROM jsonb_to_recordset($1::jsonb) AS channels(guild_id text,channel_id text) "+
      "ON CONFLICT DO NOTHING",[JSON.stringify(pairs)]);
    await query("WITH removed AS (DELETE FROM nexabot_ticket_announcement_scans WHERE guild_id=ANY($1::text[]) AND channel_id<>ALL($2::text[])) "+
      "DELETE FROM nexabot_ticket_announcements WHERE guild_id=ANY($1::text[]) AND channel_id<>ALL($2::text[])",
    [available.map(guild=>guild.id),[...byId.keys()]]);
    lastDiscovery=Date.now();
  }
  if (!byId.size) return;
  const token=randomUUID();
  const claims=(await query("WITH due AS (SELECT guild_id,channel_id FROM nexabot_ticket_announcement_scans "+
    "WHERE channel_id=ANY($1::text[]) AND next_at<=NOW() AND (lease_until IS NULL OR lease_until<NOW()) "+
    "ORDER BY next_at,channel_id LIMIT 3 FOR UPDATE SKIP LOCKED) "+
    "UPDATE nexabot_ticket_announcement_scans s SET lease_token=$2,lease_until=NOW()+INTERVAL '2 minutes' "+
    "FROM due WHERE s.guild_id=due.guild_id AND s.channel_id=due.channel_id RETURNING s.*",
  [[...byId.keys()],token])).rows;
  const results=await Promise.allSettled(claims.map(claim=>scan(claim,token,byId.get(claim.channel_id))));
  const failure=results.find(result=>result.status==='rejected');
  if (failure) throw failure.reason;
}

async function scan(claim,token,channel) {
  try {
    if (!publicSource(channel)) return await forgetChannel(claim.guild_id,claim.channel_id);
    const page=await backfill(channel,claim.complete?null:claim.cursor_id);
    const complete=claim.complete||page.complete;
    await query("UPDATE nexabot_ticket_announcement_scans SET cursor_id=$4,complete=$5,lease_token=NULL,lease_until=NULL,"+
      "next_at=NOW()+CASE WHEN $5 THEN INTERVAL '2 hours' ELSE INTERVAL '20 seconds' END "+
      "WHERE guild_id=$1 AND channel_id=$2 AND lease_token=$3",
    [claim.guild_id,claim.channel_id,token,complete?null:page.oldest,complete]);
  } catch (error) {
    await query("UPDATE nexabot_ticket_announcement_scans SET lease_token=NULL,lease_until=NULL,next_at=NOW()+INTERVAL '10 minutes' "+
      "WHERE guild_id=$1 AND channel_id=$2 AND lease_token=$3",[claim.guild_id,claim.channel_id,token]);
    throw error;
  }
}

module.exports={capture,forget,forgetChannel,publicSource,matching,stillVisible,vipPurchaseSource,tick};
