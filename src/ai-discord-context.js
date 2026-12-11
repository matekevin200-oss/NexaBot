const {ChannelType,PermissionFlagsBits}=require('discord.js');

const CONTEXT_INTERVAL=60_000;
const sharedLists=new Map();
const normalize=value=>String(value||'').trim().normalize('NFKC').toLowerCase();

async function memberOf(guild,userId) {
  if (!guild || guild.available===false) return null;
  try { return await guild.members.fetch({user:userId,force:true}) || null; }
  catch { return null; }
}

async function sharedGuilds(client,userId) {
  const now=Date.now();
  const cached=sharedLists.get(userId);
  if (cached?.expiresAt>now) return cached.promise;
  for (const [id,entry] of sharedLists) if (entry.expiresAt<=now) sharedLists.delete(id);
  if (sharedLists.size>=200) sharedLists.delete(sharedLists.keys().next().value);
  const candidates=[...client.guilds.cache.values()];
  const promise=(async()=>{
    const result=[];
    for (let i=0;i<candidates.length;i+=5) {
      const confirmed=await Promise.all(candidates.slice(i,i+5).map(async guild=>await memberOf(guild,userId)?guild:null));
      result.push(...confirmed.filter(Boolean));
    }
    return result.sort((a,b)=>a.name.localeCompare(b.name,'hu'));
  })();
  sharedLists.set(userId,{expiresAt:now+CONTEXT_INTERVAL,promise});
  return promise;
}

async function findGuild(client,userId,selector) {
  if (/^\d{16,22}$/.test(selector)) {
    const guild=client.guilds.cache.get(selector);
    return await memberOf(guild,userId)?[guild]:[];
  }
  const matches=[...client.guilds.cache.values()].filter(guild=>normalize(guild.name)===normalize(selector));
  const results=await Promise.all(matches.map(async guild=>await memberOf(guild,userId)?guild:null));
  return results.filter(Boolean);
}

function namedGuilds(client,question) {
  const text=' '+normalize(question).replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
  return [...client.guilds.cache.values()].filter(guild=>{
    const name=normalize(guild.name).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    return name.length>=4 && text.includes(' '+name+' ');
  });
}

function asksAboutCurrentGuild(text) {
  return /(?:a szerveren|ezen a szerveren|a szerverünk|itt a szerver|szerver csatornái|milyen csatornák vannak|this server|our server|which channels are (?:there|available))/iu.test(text);
}

function guildContext(guild,member) {
  if (!guild || !member) return null;
  const visible=new Set([ChannelType.GuildText,ChannelType.GuildVoice,ChannelType.GuildAnnouncement,ChannelType.GuildForum]);
  const everyone=guild.roles?.everyone;
  const channels=[...(guild.channels?.cache?.values() || [])].filter(ch=>
    visible.has(ch.type) && !ch.nsfw && !ch.parent?.nsfw && !/^nexabot-(?:ticket|web-support)/i.test(ch.topic||'') &&
    everyone && ch.permissionsFor?.(everyone)?.has(PermissionFlagsBits.ViewChannel) &&
    ch.permissionsFor?.(member)?.has(PermissionFlagsBits.ViewChannel)
  ).sort((a,b)=>a.rawPosition-b.rawPosition).slice(0,30);
  return {id:guild.id,name:guild.name,channels:channels.map(ch=>({id:ch.id,name:ch.name,type:ch.type}))};
}

module.exports={memberOf,sharedGuilds,findGuild,namedGuilds,asksAboutCurrentGuild,guildContext};
