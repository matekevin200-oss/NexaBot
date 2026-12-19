'use strict';
const { PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const { SUPPORT_GUILD_ID } = require('./constants');

const reason = 'NEXA Support • Magyar / English';
const {roleDesign,panel,row,faq,jump}=require('./support-directory');
const hub=require('./support-hub');
const staff=['owner','management','developer','support'];
const languages={hu:'🇭🇺 Magyar',en:'🇬🇧 English'};
const pending = new Set();


function languageOf(member) {
  if (member?.guild?.id !== SUPPORT_GUILD_ID) return null;
  const roles=hub.current(member.guild)?.roles;
  const found=['hu','en'].filter(key=>{
    const slot=key==='hu'?'hungarian':'english';
    return roles ? member.roles.cache.has(roles[slot].id) : [...member.roles.cache.values()].some(r=>[languages[key],roleDesign[slot][0]].includes(r.name));
  });
  return found.length === 1 ? found[0] : null;
}
function selfRoles(guild, ids) {
  if (guild.id !== SUPPORT_GUILD_ID) return ids;
  const roles=hub.current(guild)?.roles;
  return ids.filter(id=>![roles?.hungarian.id,roles?.english.id].includes(id)
    && ![...Object.values(languages),roleDesign.hungarian[0],roleDesign.english[0]].includes(guild.roles.cache.get(id)?.name));
}
function isStaff(member, roles) {
  return member.user.bot || member.id === member.guild.ownerId || member.permissions.has(P.Administrator)
    || staff.some(key=>member.roles.cache.has(roles[key].id));
}
function canOpen(interaction,type) {
  if (interaction.guildId !== SUPPORT_GUILD_ID || !['support','report','partnership','other'].includes(type)) return false;
  const channels = hub.current(interaction.guild)?.channels;
  if (!channels) return false;
  const lang = languageOf(interaction.member);
  const hu = [channels.huTickets.id], en = [channels.ticketPanel.id];
  if (type === 'partnership') {
    hu.push(channels.huPartnerApply.id);
    en.push(channels.partnerApply.id);
  }
  if (![...hu,...en].includes(interaction.channelId)) return false;
  return (lang === 'hu' && hu.includes(interaction.channelId))
    || (lang === 'en' && en.includes(interaction.channelId))
    || isStaff(interaction.member,require('./support-server').resolveSupportResources(interaction.guild).roles);
}
function permissions(guild,roles,language,mode) {
  const view = P.ViewChannel | P.ReadMessageHistory;
  const write = P.SendMessages | P.SendMessagesInThreads | P.EmbedLinks | P.AttachFiles | P.AddReactions | P.UseApplicationCommands;
  const readonly = P.SendMessages | P.SendMessagesInThreads | P.AddReactions | P.CreatePublicThreads | P.CreatePrivateThreads;
  const voice = P.Connect | P.Speak;
  const entries = [
    {id:guild.id,type:0,allow:language ? P.ReadMessageHistory : view,
      deny:(language ? P.ViewChannel : 0n) | (mode === 'readonly' ? readonly : 0n)},
    ...staff.map(key=>({id:roles[key].id,type:0,allow:view|write|voice|P.ManageMessages|P.ManageThreads,deny:0n})),
    {id:guild.client.user.id,type:1,allow:view|write|voice,deny:0n},
    {id:roles.muted.id,type:0,allow:0n,deny:readonly|P.Speak}
  ];
  // Chat rights at @everyone are ineffective without ViewChannel. Keeping write
  // flags off the language roles lets the muted role's deny take precedence.
  if (mode !== 'readonly') entries[0].allow |= write | (mode==='voice' ? voice : 0n);
  if (language) entries.push({id:roles[language==='hu'?'hungarian':'english'].id,type:0,allow:view,deny:0n});
  return entries;
}
function matches(channel,entries) {
  const cache=channel.permissionOverwrites.cache;
  return cache.size===entries.length && entries.every(({id,allow,deny})=>{
    const current=cache.get(id);
    return current && current.allow.bitfield===allow && current.deny.bitfield===deny;
  });
}
function safeRoles(roles) {
  for (const role of [roles.hungarian,roles.english]) {
    if (!role.editable || role.managed || role.permissions.bitfield!==0n) {
      throw new Error('Unmanageable or privileged NEXA language role '+role.id);
    }
  }
}
async function clearOld(member,roles,reset) {
  if (isStaff(member,roles)) return 0;
  const assigned=[roles.hungarian,roles.english].filter(role=>member.roles.cache.has(role.id));
  if (!assigned.length || (!reset && assigned.length===1)) return 0;
  for (const role of assigned) await member.roles.remove(role.id,reason);
  return 1;
}
async function onJoin(member) {
  if (member.guild.id!==SUPPORT_GUILD_ID || member.user.bot) return;
  const roles=hub.current(member.guild)?.roles;
  if (!roles) return;
  await clearOld(member,roles,true);
}
async function handle(interaction) {
  const {guild,user,customId}=interaction;
  if (/^support_(?:guide|pref):/.test(customId)) return handleDirectory(interaction);
  const lang=/^support_lang:(hu|en)$/.exec(customId)?.[1];
  const c=hub.current(guild)?.channels;
  if (!lang || guild?.id!==SUPPORT_GUILD_ID || !c || interaction.channelId!==c.language.id ||
      interaction.message?.author?.id!==guild.client.user.id || pending.has(user.id)) {
    return interaction.reply({flags:MessageFlags.Ephemeral,content:'Próbáld újra a nyelvválasztóban. • Please try the language selector again.'});
  }
  pending.add(user.id);
  try {
    await interaction.deferReply({flags:MessageFlags.Ephemeral});
    const {roles}=require('./support-server').resolveSupportResources(guild);
    safeRoles(roles);
    const member=await guild.members.fetch({user:user.id,force:true});
    const hu=lang==='hu', chosen=hu?roles.hungarian:roles.english, other=hu?roles.english:roles.hungarian;
    // Remove first. Never overwrite unrelated member roles with a stale snapshot.
    if (member.roles.cache.has(other.id)) await member.roles.remove(other.id,reason);
    if (!member.roles.cache.has(chosen.id)) await member.roles.add(chosen.id,reason);
    const updated=await guild.members.fetch({user:user.id,force:true});
    if (languageOf(updated)!==lang) throw new Error('Language was not applied');
    const text=hu ? `🇭🇺 **Magyar csatornák bekapcsolva**\nKezdés <#${c.huWelcome.id}> · Szabályzat <#${c.huRules.id}> · Privát ticket <#${c.huTickets.id}>` :
      `🇬🇧 **English channels enabled**\nWelcome <#${c.welcome.id}> · Rules <#${c.rules.id}> · Private ticket <#${c.ticketPanel.id}>`;
    return await interaction.editReply({embeds:[{description:text,color:hu?0x36b98a:0x5865f2}],allowedMentions:{parse:[]}});
  } finally { pending.delete(user.id); }
}

async function handleDirectory(interaction) {
  const match=/^support_(guide|pref):(hu|en)(?::(announcements|beta|verified))?$/.exec(interaction.customId);
  const resources=hub.current(interaction.guild);
  const reply=payload=>interaction.reply({...payload,flags:MessageFlags.Ephemeral});
  if (!resources || !match || interaction.message?.author?.id!==interaction.guild.client.user.id)
    return reply({content:'Nyisd meg az aktuális panelt. • Use the current panel.'});
  const [,kind,lang,key]=match,hu=lang==='hu',{channels:c,roles}=resources;
  const source=kind==='guide'?(hu?c.huFaq:c.faq):(hu?c.huPreferences:c.verification);
  const target=key==='verified'?(hu?c.huRules:c.rules):source;
  if (target.id!==interaction.channelId || (languageOf(interaction.member)!==lang && !isStaff(interaction.member,roles)))
    return reply({content:'Válassz nyelvet. • Choose your language.'});
  if (kind==='guide') {
    const item=faq(hu)[Number(interaction.values?.[0])];
    if (!item) return reply({content:'Ismeretlen téma. • Unknown topic.'});
    return reply(panel('📚  '+item[0],item[1],{components:[row(jump(hu?'Privát ügyintézés':'Private support',hu?c.huTickets:c.ticketPanel))]}));
  }
  const role=roles[key];
  if (!role?.editable || role.managed || role.permissions.bitfield!==0n) return reply({content:'Nem érhető el. • Unavailable.'});
  await interaction.deferReply({flags:MessageFlags.Ephemeral});
  const member=await interaction.guild.members.fetch({user:interaction.user.id,force:true});
  const had=member.roles.cache.has(role.id);
  if(key==='verified'){
    if(!had)await member.roles.add(role.id,reason);
    return interaction.editReply(panel(hu?'✅  Sikeres ellenőrzés':'✅  Verified',hu?'Elfogadtad a szabályzatot. A tagsági rangod aktív.':'You agreed to the rules. Your member role is active.',{
      components:[row(jump(hu?'Kezdőlap':'Start here',hu?c.huWelcome:c.welcome))]}));
  }
  if (had) await member.roles.remove(role.id,reason);
  else await member.roles.add(role.id,reason);
  const label=hu ? (key==='announcements'?'NEXA hírek':'Bétaverziók') : role.name;
  return interaction.editReply(panel(label,hu ? had?'Értesítések kikapcsolva.':'Értesítések bekapcsolva.' : had?'Notifications off.':'Notifications on.'));
}
module.exports={sync:hub.sync,handle,onJoin,canOpen,languageOf,selfRoles,permissions,matches,safeRoles,clearOld};
