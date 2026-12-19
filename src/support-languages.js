'use strict';
const { ChannelType, PermissionFlagsBits: P, MessageFlags, ButtonStyle } = require('discord.js');
const { SUPPORT_GUILD_ID } = require('./constants');
const { dbQuery } = require('./config');
const { recordAudit } = require('./telemetry');

const reason = 'NEXA Support • Magyar / English';
const marker = 'NEXA Support • HU / EN';
const staff = ['owner', 'management', 'developer', 'support'];
const publicSections = ['start','nexa','support','community'];
const languages = { hu: '🇭🇺 Magyar', en: '🇬🇧 English' };
const huSections = [
  ['🇭🇺 • KEZDÉS', [
    ['huWelcome','👋・hu-üdvözlünk','readonly'],
    ['huRules','📜・hu-szabályzat','readonly'],
    ['huGuide','📖・hu-útmutató','readonly'],
    ['huFaq','❓・hu-gyakori-kérdések','readonly'],
    ['huNews','📢・hu-hírek','readonly']
  ]],
  ['🇭🇺 • SEGÍTSÉG', [
    ['huTickets','🎫・hu-ticket-nyitás','readonly'],
    ['huHelp','🧩・hu-segítség','chat'],
    ['huBugs','🐞・hu-hibajelentés','chat'],
    ['huIdeas','💡・hu-ötletek','chat'],
    ['huSupport','🎧・Segítség HU','voice']
  ]],
  ['🇭🇺 • KÖZÖSSÉG', [
    ['hungarianChat','💬・hu-beszélgetés','chat'],
    ['huCommands','🤖・hu-parancsok','chat'],
    ['huVoice','🔊・Társalgó HU','voice']
  ]]
];
const pending = new Set();
const active = new Map();
const links = new Map();

function languageOf(member) {
  if (member?.guild?.id !== SUPPORT_GUILD_ID) return null;
  const names = new Set([...member.roles.cache.values()].map(role=>role.name));
  const found = Object.keys(languages).filter(key=>names.has(languages[key]));
  return found.length === 1 ? found[0] : null;
}
function selfRoles(guild, ids) {
  if (guild.id !== SUPPORT_GUILD_ID) return ids;
  return ids.filter(id=>!Object.values(languages).includes(guild.roles.cache.get(id)?.name));
}
function isStaff(member, roles) {
  return member.user.bot || member.id === member.guild.ownerId || member.permissions.has(P.Administrator)
    || staff.some(key=>member.roles.cache.has(roles[key].id));
}
function canOpen(interaction,type) {
  if (interaction.guildId !== SUPPORT_GUILD_ID || !['support','report','partnership','other'].includes(type)) return false;
  const channels = links.get(interaction.guildId);
  if (!channels) return false;
  const lang = languageOf(interaction.member);
  if (interaction.channelId !== channels.huTickets.id && interaction.channelId !== channels.ticketPanel.id) return false;
  return (lang === 'hu' && interaction.channelId === channels.huTickets.id)
    || (lang === 'en' && interaction.channelId === channels.ticketPanel.id)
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
function privateChannel(ch) {
  return Boolean(ch.nsfw || /^nexabot-(?:ticket|web-support)/i.test(ch.topic||''));
}
function gatePanel() {
  return {
    embeds:[{title:'🇭🇺 Nyelvválasztás  •  🇬🇧 Choose your language',color:0x7366e5,
      description:'**Magyar**\nKattints a Magyar gombra a szabályzathoz, a közösségi csatornákhoz és a segítségkéréshez. Itt bármikor nyelvet válthatsz.\n\n**English**\nSelect English to see the rules, community channels and support desk. Come back here to change languages at any time.',
      footer:{text:marker}}],
    components:[{type:1,components:Object.keys(languages).map(key=>({
      type:2,style:ButtonStyle.Primary,custom_id:'support_lang:'+key,
      label:key==='hu'?'Magyar':'English',emoji:{name:key==='hu'?'🇭🇺':'🇬🇧'}
    }))}]
  };
}
function info(title,description) {
  return {embeds:[{title,description,color:0x7366e5,footer:{text:marker}}],components:[]};
}
function localizedPanels(c) {
  const root = require('./config').dashboardUrl().split('/dashboard')[0];
  return {
    huWelcome:info('👋 Üdv a NEXA közösségében!',`Először olvasd el a szabályzatot itt <#${c.huRules.id}>.\n\n**Most állítod be a botot?**\nKezdd az útmutatóval <#${c.huGuide.id}>. A gyakori kérdésekre itt találsz választ <#${c.huFaq.id}>.\n\n**Segítségre van szükséged?**\nÁltalános kérdések <#${c.huHelp.id}>\nPrivát ügyek <#${c.huTickets.id}>\nKözösségi beszélgetés <#${c.hungarianChat.id}>\n\nNyelvet itt válthatsz <#${c.language.id}>.`),
    huRules:info('📜 A NEXA Support szabályzata',`**1.** Tiszteld a tagokat és a stábot. Tilos a zaklatás, a gyűlöletbeszéd és a személyeskedés.\n**2.** Kerüld a spamelést, a felesleges említéseket és a beszélgetések megzavarását.\n**3.** Reklámot, meghívót és külső hivatkozást csak a stáb engedélyével küldj.\n**4.** Tilos a káros, megtévesztő, korhatáros vagy jogellenes tartalom.\n**5.** Jelszót, tokent és API-kulcsot soha ne küldj. A stáb sem kér ilyet.\n**6.** A hibát pontosan, személyes vagy bizalmas adatok nélkül írd le.\n**7.** Egy ügyhöz egy ticketet nyiss. A visszaélés szankciót vonhat maga után.\n**8.** Tilos kijátszani a védelmet és a jogosultságokat.\n**9.** Tartsd be a Discord felhasználási feltételeit és közösségi irányelveit.\n**10.** Moderátori döntést privát ticketben, kulturáltan kérhetsz felülvizsgálni <#${c.huTickets.id}>.\n\nA szerveren maradással elfogadod a szabályokat.`),
    huGuide:info('📖 Az első öt perc',`**1.** [Hívd meg a NEXÁ-t](${require('./config').inviteUrl()}) a szerveredre.\n**2.** A Discord ranglistáján tedd a NEXA rangját a kezelendő rangok fölé.\n**3.** A [kezelőfelületen](${root}/dashboard) jelentkezz be Discorddal, és válaszd ki a szerveredet.\n**4.** Kapcsold be a kívánt funkciókat, válassz csatornákat és rangokat, majd mentsd a beállításokat.\n**5.** Próbáld ki egy normál taggal is. Ha elakadsz, írj ide <#${c.huHelp.id}>.`),
    huFaq:info('❓ Gyakori kérdések',`**Miért nem látom a szerveremet?**\nEllenőrizd, hogy a bot már bent van, és van szerverkezelési jogod.\n\n**Miért nem ad rangot?**\nA NEXA rangja legyen a jutalomrangok fölött, és legyen jogosultsága rangokat kezelni.\n\n**Hol állíthatom be az XP-t?**\nA webes szintrendszerben külön értéket adhatsz az üzeneteknek, a reakcióknak, a hangcsatornában töltött időnek és a képernyőmegosztásnak.\n\n**Hol kérhetek privát segítséget?**\nNyiss ticketet itt <#${c.huTickets.id}>.`),
    huNews:info('📢 NEXA hírek','A NEXA funkciói jelenleg ingyenesen használhatók. A nyelvválasztóban bármikor átválthatsz az angol és a magyar csatornák között.'),
    huHelp:info('🧩 Segítségkérés',`Írd meg, melyik funkciót használod, mit próbáltál, és mi történt. Bizalmas ügyben nyiss privát ticketet <#${c.huTickets.id}>.`),
    huBugs:info('🐞 Hibajelentés','Írd le röviden a hibát, a lépéseket, a várt és a tényleges eredményt. Add meg a hiba idejét és az esetleges hibaazonosítót. Képernyőképről takard ki a személyes adatokat.'),
    huIdeas:info('💡 Milyen funkciót szeretnél?', 'Írd le, mire használnád, hogyan működne, és kinek segítene. Érdemes egy konkrét példát is adni.'),
    huCommands:info('🤖 Botparancsok','A `/help` megmutatja az elérhető parancsokat. A `/beallitas` megnyitja a webes kezelőfelületet. Itt kipróbálhatod a nyilvános parancsokat.'),
    huTickets:require('./panels').supportTicketPanel('hu'),
    ticketPanel:require('./panels').supportTicketPanel('en'),
    welcome:info('👋 Welcome to NEXA Support',`Read <#${c.rules.id}> first. Start with <#${c.guide.id}> or browse <#${c.faq.id}>.\n\n**Need help?**\nAsk in <#${c.help.id}> or open a private ticket in <#${c.ticketPanel.id}>. Never share passwords or tokens.\n\n**Join the community**\nSay hello in <#${c.general.id}>. You can switch languages in <#${c.language.id}> at any time.`)
  };
}

function hasControl(message,ids) {
  return message.components?.some(c=>ids.includes(c.customId||c.custom_id) || hasControl(c,ids));
}
async function upsert(channel, key, payload) {
  const {LEGACY_MANAGED_FOOTERS}=require('./support-server');
  const controls = key==='language' ? ['community_self_roles','support_lang:hu'] :
    key==='notifications' ? [payload.components[0].components[0].data.custom_id,'community_self_roles'] :
    ['ticketPanel','huTickets'].includes(key) ? ['support_ticket_open','support_ticket_category_select'] : [];
  const recent = await channel.messages.fetch({limit:50});
  const old = recent.find(m=>m.author.id===channel.guild.client.user.id &&
    (hasControl(m,controls) || (!controls.length && m.embeds.some(e=>e.footer?.text===marker ||
      (key==='welcome' && LEGACY_MANAGED_FOOTERS.has(e.footer?.text))))));
  const body=JSON.parse(JSON.stringify({...payload,allowedMentions:{parse:[]}}));
  const identical=old && old.embeds[0]?.title===body.embeds[0]?.title &&
    old.embeds[0]?.description===body.embeds[0]?.description &&
    (!controls.length || hasControl(old,[body.components[0].components[0].custom_id])) &&
    (!key.endsWith('Tickets') && key!=='ticketPanel' ||
      old.components[0].components[0].options?.map(x=>x.value).join(',')==='support,report,partnership,other');
  const design=require('./next-design');
  const message = identical ? old : old ? await old.edit(design.prepareEdit(old,body,channel.guild.id)) : await channel.send(body);
  let changed=Number(!identical);
  if (key==='huTickets' || key==='ticketPanel') {
    const registry=require('./platform-panels');
    await registry.register(channel,message,payload);
    // Keep previous Discord messages and links intact. Superseded bot panels
    // should point to the current panel without offering obsolete categories.
    for (const previous of recent.values()) {
      if (previous.id===message.id || previous.author.id!==channel.guild.client.user.id || !registry.ticketPayload(previous)) continue;
      const link='https://discord.com/channels/'+channel.guild.id+'/'+channel.id+'/'+message.id;
      const linkPanel=key==='huTickets' ? info('🎫 Segítségkérés','[Nyisd meg az aktuális ticketpanelt]('+link+').')
        : info('🎫 Need help?', '[Open the current support panel]('+link+').');
      await previous.edit({...design.prepareEdit(previous,linkPanel,channel.guild.id),allowedMentions:{parse:[]}});
      changed++;
    }
  }
  return changed;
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
  const {roles}=require('./support-server').resolveSupportResources(member.guild);
  await clearOld(member,roles,true);
}
async function handle(interaction) {
  const {guild,user,customId}=interaction;
  const lang=/^support_lang:(hu|en)$/.exec(customId)?.[1];
  const c=links.get(guild?.id);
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

function sync(guild) {
  if (guild?.id!==SUPPORT_GUILD_ID) throw new Error('Official NEXA Support server only');
  if (!active.has(guild.id)) active.set(guild.id,install(guild).finally(()=>active.delete(guild.id)));
  return active.get(guild.id);
}
async function install(guild) {
  const {resolveSupportResources,SUPPORT_CATEGORIES}=require('./support-server');
  await guild.channels.fetch();
  await guild.roles.fetch();
  const {roles,channels:c}=resolveSupportResources(guild);
  safeRoles(roles);
  const known = new Map(), sections = new Map(), protectedParents = new Set();
  for (const spec of SUPPORT_CATEGORIES) {
    const category=guild.channels.cache.find(ch=>ch.type===ChannelType.GuildCategory && [spec.name,...(spec.legacyNames||[])].includes(ch.name));
    if (!category) throw new Error('Missing support category '+spec.key);
    if (!publicSections.includes(spec.key)) { protectedParents.add(category.id); continue; }
    sections.set(spec.key,category);
    for (const [key] of spec.channels) {
      const ch=c[key];
      const moved=key==='hungarianChat' && ch.parent?.name===huSections[2][0];
      if (privateChannel(ch) || (!moved && ch.parentId!==category.id && !(key==='language' && !ch.parentId)))
        throw new Error('Unexpected parent or protected channel '+ch.id);
    }
  }
  await dbQuery('CREATE TABLE IF NOT EXISTS nexabot_support_language_gate (guild_id TEXT PRIMARY KEY, installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
  const state=await dbQuery('SELECT guild_id FROM nexabot_support_language_gate WHERE guild_id=$1',[guild.id]);
  if (!state) throw new Error('NEXA language migration requires persistent storage');
  const first=!state.rowCount;
  const stats={first,selector:c.language.id,reset:0,created:0,changed:0,published:0,hu:0,en:0,uncovered:[],mismatches:[]};
  const policy=(lang,mode)=>permissions(guild,roles,lang,mode);
  const apply=async(ch,lang,mode)=>{
    const entries=policy(lang,mode);
    if (!matches(ch,entries)) {
      await ch.permissionOverwrites.set(entries,reason);
      stats.changed++;
    }
    known.set(ch.id,lang);
    if (lang && ch.type!==ChannelType.GuildCategory) stats[lang]++;
  };
  // Move the existing selector to the very top, retaining its message history.
  if (c.language.parentId) c.language=await c.language.setParent(null,{lockPermissions:false,reason});
  await apply(c.language,null,'readonly');
  if (first) {
    await c.language.setPosition(0,{reason});
    await c.language.setTopic('Válassz nyelvet • Choose your language',reason);
  }
  let after;
  do {
    const members=await guild.members.list({limit:1000,after});
    for (const member of members.values()) stats.reset+=await clearOld(member,roles,first);
    after=members.size===1000 ? members.last().id : null;
  } while (after);
  for (const spec of SUPPORT_CATEGORIES.filter(s=>publicSections.includes(s.key))) {
    await apply(sections.get(spec.key),'en',spec.access==='verified'?'chat':'readonly');
    for (const [key,,mode] of spec.channels) {
      if (key!=='language' && key!=='hungarianChat') await apply(c[key],'en',mode);
    }
  }
  for (const [name,items] of huSections) {
    let parent=guild.channels.cache.find(ch=>ch.type===ChannelType.GuildCategory && ch.name===name);
    const kind=items.every(item=>item[2]==='readonly')?'readonly':'chat';
    if (!parent) {
      parent=await guild.channels.create({name,type:ChannelType.GuildCategory,permissionOverwrites:policy('hu',kind),reason});
      stats.created++;
    }
    await apply(parent,'hu',kind);
    for (const [key,title,mode] of items) {
      const type=mode==='voice'?ChannelType.GuildVoice:ChannelType.GuildText;
      let ch=c[key] || guild.channels.cache.find(x=>x.name===title && x.type===type && x.parentId===parent.id);
      if (!ch) {
        ch=await guild.channels.create({name:title,type,parent:parent.id,permissionOverwrites:policy('hu',mode),reason});
        stats.created++;
      }
      if (privateChannel(ch)) throw new Error('Protected support channel '+ch.id);
      if (ch.parentId!==parent.id) ch=await ch.setParent(parent.id,{lockPermissions:false,reason});
      if (key==='hungarianChat' && ch.name!==title) ch=await ch.setName(title,reason);
      await apply(ch,'hu',mode);
      c[key]=ch;
    }
  }
  // Only restrict channels that are already generally readable. Never turn
  // a staff area, existing ticket or an unknown private room into a public room.
  for (const ch of guild.channels.cache.values()) {
    if (known.has(ch.id) || protectedParents.has(ch.id) || protectedParents.has(ch.parentId)
        || privateChannel(ch) || ch.isThread?.() || !ch.permissionsFor) continue;
    const visible=role=>ch.permissionsFor(role,false)?.has(P.ViewChannel,false);
    if (!visible(guild.roles.everyone) && !visible(roles.verified)) continue;
    const lang=known.get(ch.parentId) || (/🇭🇺|^hu[-・]/.test(ch.name)?'hu':'en');
    const entries=new Map();
    for (const perm of ch.permissionOverwrites.cache.values()) {
      entries.set(perm.id,{id:perm.id,type:perm.type,allow:perm.allow.bitfield,deny:perm.deny.bitfield});
    }
    const change=(role,show)=>{
      const entry=entries.get(role.id)||{id:role.id,type:0,allow:0n,deny:0n};
      if (show) {entry.allow|=P.ViewChannel;entry.deny&=~P.ViewChannel;}
      else {entry.deny|=P.ViewChannel;entry.allow&=~P.ViewChannel;}
      entries.set(role.id,entry);
    };
    for (const key of staff) if (visible(roles[key])) change(roles[key],true);
    change(guild.roles.everyone,false);
    change(roles.verified,false);
    change(roles.hungarian,lang==='hu');
    change(roles.english,lang==='en');
    await ch.permissionOverwrites.set([...entries.values()],reason);
    stats.changed++;
    known.set(ch.id,lang);
  }
  await guild.channels.fetch();
  for (const ch of guild.channels.cache.values()) {
    if (ch.isThread?.() || !ch.permissionsFor) continue;
    const visible=role=>Boolean(ch.permissionsFor(role,false)?.has(P.ViewChannel,false));
    if (known.has(ch.id)) {
      const lang=known.get(ch.id);
      if (visible(guild.roles.everyone)!==!lang || visible(roles.verified)!==!lang ||
          visible(roles.hungarian)!==(lang!=='en') || visible(roles.english)!==(lang!=='hu')) stats.mismatches.push(ch.id);
    } else if (!privateChannel(ch) && !protectedParents.has(ch.id) && !protectedParents.has(ch.parentId)
      && (visible(guild.roles.everyone) || visible(roles.verified))) stats.uncovered.push(ch.id);
  }
  if (stats.mismatches.length) {
    await recordAudit('support_language_mismatch',{guildId:guild.id,metadata:stats});
    throw new Error('Language visibility check failed for '+stats.mismatches.join(','));
  }
  stats.published+=await upsert(c.language,'language',gatePanel());
  if (first) await dbQuery('INSERT INTO nexabot_support_language_gate(guild_id) VALUES($1) ON CONFLICT DO NOTHING',[guild.id]);
  links.set(guild.id,c);
  await recordAudit('support_language_permissions',{guildId:guild.id,metadata:stats});
  const panels=localizedPanels(c);
  for (const [key,payload] of Object.entries(panels)) stats.published+=await upsert(c[key],key,payload);
  const rolesPanel=require('./community').rolePanel(guild,[roles.announcements.id,roles.beta.id],'button',
    {title:'🔔 Notification settings',description:'Toggle announcements or beta updates below.',instructions:'Click a button again to turn notifications off.',closing:'You can change your language in <#'+c.language.id+'>.'});
  stats.published+=await upsert(c.verification,'notifications',rolesPanel);
  stats.huTicketPanel=c.huTickets.id;
  stats.enTicketPanel=c.ticketPanel.id;
  await recordAudit('support_language_sync',{guildId:guild.id,metadata:stats});
  return stats;
}
module.exports={sync,handle,onJoin,canOpen,languageOf,selfRoles};
