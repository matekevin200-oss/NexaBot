'use strict';
const {ChannelType:T,PermissionFlagsBits:P}=require('discord.js');
const {SUPPORT_GUILD_ID}=require('./constants');
const {layout,roleDesign,privateNames,directory}=require('./support-directory');
const config=require('./config');
const {recordAudit}=require('./telemetry');
const crypto=require('node:crypto');
const reason='NEXA Support • 2026 directory';
const active=new Map();
const live=new Map();
const legacyGate='1556226970982023201';
const privateKeys=['owner','staff','tickets'];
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

const {query}=require('./platform-core');
const roleKeys=['owner','management','developer','support'];
const privateTopic=ch=>/^nexabot-(?:ticket|web-support)/i.test(ch.topic||'');
const visible=(ch,role)=>Boolean(ch.permissionsFor(role,false)?.has(P.ViewChannel,false));
const keyOf=ch=>({id:ch.id,name:ch.name,type:ch.type,parent:ch.parentId||null});
const viewable=(ch,guild,roles)=>[guild.roles.everyone,roles.hungarian,roles.english,roles.verified].some(role=>visible(ch,role));
const legacyName=(name,aliases=[])=>ch=>[name,...aliases].includes(ch.name);
const texts=mode=>mode==='voice'?T.GuildVoice:T.GuildText;
const byIds=(mapping,cache)=>Object.fromEntries(Object.entries(mapping).map(([k,id])=>[k,cache.get(id)]));
const requireOk=(ok,label)=>{if(!ok)throw new Error('Support hub • '+label);};
function current(guild) { return guild?.id===SUPPORT_GUILD_ID ? live.get(guild.id) : null; }
function invite() { return live.get(SUPPORT_GUILD_ID)?.invite || 'https://discord.gg/EexvactFyK'; }

function one(items,test,label) {
  const found=[...items.values()].filter(test);
  requireOk(found.length===1,'expected one '+label+', found '+found.length);
  return found[0];
}
function inventory(guild) {
  const {SUPPORT_CATEGORIES,SUPPORT_ROLES}=require('./support-server');
  const channels=guild.channels.cache;
  requireOk(guild.id===SUPPORT_GUILD_ID && channels.has(legacyGate),'original selector missing');
  const state={roles:{},private:{},legacy:[],rooms:{},panels:{},complete:false};
  for (const spec of SUPPORT_ROLES) {
    const role=one(guild.roles.cache,r=>!r.managed && legacyName(spec.name,spec.legacyNames)(r),spec.key);
    state.roles[spec.key]=role.id;
  }
  const settings=config.getGuildConfig(guild.id);
  requireOk(settings.roles.staff===state.roles.support && settings.roles.dashboard===state.roles.management,'staff configuration changed');
  const record=ch=>state.legacy.push(keyOf(ch));
  for (const spec of SUPPORT_CATEGORIES) {
    const parent=one(channels,ch=>ch.type===T.GuildCategory && legacyName(spec.name,spec.legacyNames)(ch),spec.key);
    const internal=privateKeys.includes(spec.key);
    if(internal)state.private[spec.key]=parent.id;else record(parent);
    for(const [key,name,mode,aliases] of spec.channels) {
      if(key==='hungarianChat')continue;
      const ch=one(channels,ch=>ch.type===texts(mode) && legacyName(name,aliases)(ch) &&
        (key==='language'?ch.id===legacyGate:ch.parentId===parent.id),key);
      if(internal)state.private[key]=ch.id;else record(ch);
    }
  }
  for(const [name,children] of huSections) {
    const parent=one(channels,ch=>ch.type===T.GuildCategory && ch.name===name,name);
    record(parent);
    for(const [key,title,mode] of children) {
      record(one(channels,ch=>ch.type===texts(mode) && ch.name===title && ch.parentId===parent.id,key));
    }
  }
  requireOk(state.private.tickets===settings.channels.ticketCategory && state.legacy.length===46,'legacy inventory incomplete');
  return state;
}
async function checkpoint(state) {
  await query(`INSERT INTO nexabot_support_directory(guild_id,data) VALUES($1,$2::jsonb)
    ON CONFLICT(guild_id) DO UPDATE SET data=excluded.data,updated_at=now()`,[SUPPORT_GUILD_ID,JSON.stringify(state)]);
}
function protectedChannels(guild,state,registered) {
  const ids=new Set([...Object.values(state.private),...registered]);
  const categoryIds=privateKeys.map(key=>state.private[key]);
  for(const ch of guild.channels.cache.values()) {
    if(privateTopic(ch)||categoryIds.includes(ch.parentId))ids.add(ch.id);
  }
  return ids;
}
async function registeredTickets(guild) {
  const result=await query(`SELECT channel_id FROM nexabot_tickets WHERE guild_id=$1
    UNION SELECT channel_id FROM nexabot_web_support_tickets WHERE channel_id IS NOT NULL`,[guild.id]);
  return result.rows.map(row=>row.channel_id);
}
function verifyLegacy(guild,state,roles,protectedIds) {
  const retained=new Set([...Object.values(state.rooms),...protectedIds]);
  for(const original of state.legacy) {
    const ch=guild.channels.cache.get(original.id);
    if(!ch)continue;
    requireOk(ch.guild.id===SUPPORT_GUILD_ID && !retained.has(ch.id) && !privateTopic(ch) && !ch.nsfw &&
      ch.type===original.type && ch.name===original.name && (ch.parentId||null)===original.parent &&
      viewable(ch,guild,roles),'protected or changed room '+ch.id);
  }
}
function signature(ch) {
  return JSON.stringify([...ch.permissionOverwrites.cache.entries()].map(([id,e])=>[id,String(e.allow.bitfield),String(e.deny.bitfield)]).sort());
}
async function arrangeTeam(guild,state,roles,report) {
  for(const [key,role] of Object.entries(roles)) {
    const [name,color]=roleDesign[key],hoist=roleKeys.includes(key);
    requireOk(role && !role.managed && role.id!==guild.id,'unavailable role '+key);
    if(!role.editable){report.skippedRoles.push(key);continue;}
    if(role.name!==name || role.colors?.primaryColor!==color || role.hoist!==hoist) {
      const updated=await role.edit({name,colors:{primaryColor:color},hoist,reason});
      requireOk(updated.permissions.bitfield===role.permissions.bitfield,'role permission drift '+key);
      roles[key]=updated;
      report.rolesUpdated++;
    }
  }
  // Retain every existing role ID and the positions of all privileged or external roles.
  const team=Object.keys(roleDesign).filter(k=>!roleKeys.includes(k)).map(k=>roles[k])
    .filter(r=>r.editable && r.permissions.bitfield===0n);
  const slots=team.map(r=>r.position).sort((a,b)=>b-a);
  if(team.some((r,i)=>r.position!==slots[i]))await guild.roles.setPositions(team.map((r,i)=>({role:r.id,position:slots[i]})));
  for(const [key,id] of Object.entries(state.private)) {
    const ch=guild.channels.cache.get(id);
    requireOk(ch && !privateTopic(ch),'missing internal area '+key);
    if(ch.name!==privateNames[key]) {
      await ch.setName(privateNames[key],reason);
      report.internalRenamed++;
    }
  }
}
async function provision(guild,state,roles,report) {
  const {permissions,matches}=require('./support-languages');
  const c={};
  for(const spec of layout) {
    const entries=permissions(guild,roles,spec.lang,spec.mode==='category'?'readonly':spec.mode);
    const parent=spec.parent?c[spec.parent].id:null;
    let ch=guild.channels.cache.get(state.rooms[spec.key]);
    if(!ch) {
      // Only resume a lost create response if the unique name, parent and complete ACL match.
      const collision=[...guild.channels.cache.values()].filter(r=>r.name===spec.name && r.type===spec.type && (r.parentId||null)===parent);
      requireOk(!collision.length || (collision.length===1 && matches(collision[0],entries) && !state.complete && !privateTopic(collision[0])),'name conflict '+spec.key);
      ch=collision[0] || await guild.channels.create({name:spec.name,type:spec.type,parent:parent||undefined,topic:spec.topic,
        permissionOverwrites:entries,rateLimitPerUser:spec.mode==='chat'?3:undefined,reason});
      state.rooms[spec.key]=ch.id;
      await checkpoint(state);
      report.created++;
    }
    requireOk(ch.type===spec.type && !privateTopic(ch) && !ch.nsfw && (ch.parentId||null)===parent,'unexpected channel '+spec.key);
    if (ch.name!==spec.name) {
      ch=await ch.setName(spec.name,reason);
      report.publicRenamed++;
    }
    if(!matches(ch,entries))await ch.permissionOverwrites.set(entries,reason);
    c[spec.key]=ch;
  }
  const positions=[];
  for(const type of [T.GuildCategory,T.GuildText,T.GuildVoice]) {
    const ordered=layout.filter(spec=>spec.type===type).map(spec=>c[spec.key]);
    if(type===T.GuildCategory)ordered.push(...['tickets','staff','owner'].map(k=>guild.channels.cache.get(state.private[k])));
    ordered.forEach((ch,position)=>positions.push({channel:ch.id,position}));
  }
  if(report.created || !state.complete)await guild.channels.setPositions(positions);
  await guild.channels.fetch();
  return byIds(state.rooms,guild.channels.cache);
}
function checkAccess(guild,c,roles) {
  const {permissions,matches}=require('./support-languages');
  for(const spec of layout) {
    const ch=c[spec.key],lang=spec.lang;
    requireOk(ch && matches(ch,permissions(guild,roles,lang,spec.mode==='category'?'readonly':spec.mode))
      && visible(ch,guild.roles.everyone)===!lang && visible(ch,roles.verified)===!lang
      && visible(ch,roles.hungarian)===(lang!=='en') && visible(ch,roles.english)===(lang!=='hu')
      && roleKeys.every(k=>visible(ch,roles[k])),'visibility check failed '+spec.key);
  }
}
async function publish(guild,state,c,report) {
  for(const [key,payload] of Object.entries(directory(c))) {
    const ch=c[key],old=state.panels[key];
    const hash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    let message=old?.channel===ch.id ? await ch.messages.fetch({message:old.id,force:true}).catch(error=>{
      if(Number(error.code)!==10008)throw error;
    }):null;
    if(message) {
      requireOk(message.author.id===guild.client.user.id,'foreign panel '+key);
      if(old.hash!==hash) {message=await message.edit(payload);report.published++;}
    } else {
      message=await ch.send({...payload,nonce:crypto.createHash('sha256').update('nexa-directory:'+ch.id+':'+(old?.id||'new')).digest('hex').slice(0,24),enforceNonce:true});
      report.published++;
    }
    state.panels[key]={id:message.id,hash,channel:ch.id};
    if(old?.id!==message.id || old?.hash!==hash)await checkpoint(state);
    if(['huTickets','ticketPanel'].includes(key))await require('./platform-panels').register(ch,message,payload);
  }
}
async function wire(guild,state,c,roles,report) {
  const raw=(await query('SELECT config FROM nexabot_guild_configs WHERE guild_id=$1',[guild.id])).rows[0]?.config;
  requireOk(raw,'settings unavailable');
  const previous=config.sanitizeConfig(guild.id,raw);
  const updated=JSON.parse(JSON.stringify(previous));
  Object.assign(updated.channels,{announcements:c.announcements.id,verification:c.verification.id,welcome:c.welcome.id,
    ticketPanel:c.ticketPanel.id,suggestions:c.suggestions.id,starboard:null});
  Object.assign(updated.modules,{starboard:false,protection:true,moderation:true,logging:true,
    suggestions:true,verification:true,reactionRoles:true,tickets:true,welcome:true});
  Object.assign(updated.channels,{securityLogs:state.private.securityLogs,logs:state.private.moderationLogs,
    warnings:state.private.moderationLogs,controlCenter:state.private.ownerCenter,moderationPanel:state.private.staffChat,
    goodbye:state.private.memberLogs,ticketCategory:state.private.tickets});
  Object.assign(updated.roles,{staff:roles.support.id,dashboard:roles.management.id,
    verified:roles.verified.id,auto:roles.verified.id,human:roles.verified.id});
  const types=['support','report','partnership','other'];
  Object.assign(updated.tickets,{enabledTypes:types,maxOpenPerUser:1,allowCreatorClose:true,
    requireCloseReason:true,transcriptOnClose:true,ratingEnabled:true,
    categoryIds:Object.fromEntries(types.map(key=>[key,state.private.tickets])),
    categoryRoleIds:Object.fromEntries(types.map(key=>[key,[roles.support.id]])),
    slaHours:{urgent:1,high:4,normal:24,low:48}});
  updated.messages.welcome='Welcome, {tag}! Choose a language in <#'+c.language.id+'>.';
  updated.messages.goodbye='👋 {username} left the NEXA Support community.';
  updated.tickets.panelChannelIds=[c.ticketPanel.id,c.huTickets.id];
  updated.tickets.panelChannelTypes={[c.ticketPanel.id]:types,[c.huTickets.id]:types};
  updated.tickets.panelDescriptions={};
  updated.community.selfRoles=[roles.announcements.id,roles.beta.id];
  if(JSON.stringify(previous)!==JSON.stringify(updated))await config.setGuildConfig(guild.id,updated,{expectedConfig:raw});
  const saved=config.getGuildConfig(guild.id);
  requireOk(saved.channels.ticketPanel===c.ticketPanel.id && saved.channels.ticketCategory===state.private.tickets && saved.roles.staff===roles.support.id,'settings verification failed');
  const oldIds=new Set([...state.legacy,...remainingPublic].map(x=>x.id));
  const options={};
  if(guild.name!=='NEXA Support')options.name='NEXA Support';
  if(oldIds.has(guild.rulesChannelId))options.rulesChannel=c.language.id;
  if(oldIds.has(guild.publicUpdatesChannelId))options.publicUpdatesChannel=state.private.discordUpdates;
  if(oldIds.has(guild.safetyAlertsChannelId))options.safetyAlertsChannel=state.private.criticalAlerts;
  if(oldIds.has(guild.systemChannelId))options.systemChannel=null;
  if(oldIds.has(guild.afkChannelId))options.afkChannel=null;
  if(Object.keys(options).length)await guild.edit({...options,reason});
  const url=state.invite && !report.created ? {url:state.invite} : await c.language.createInvite({maxAge:0,maxUses:0,unique:false,reason});
  requireOk(/^https:\/\/discord\.gg\/[a-z0-9_-]+$/i.test(url.url),'invalid invite');
  await query('UPDATE nexabot_home_servers SET invite_code=$2,expires_at=NULL WHERE guild_id=$1 AND invite_code=$3',
    [guild.id,url.url.split('/').pop(),'6fjQFAVqNz']);
  state.invite=url.url;
  state.settingsVersion=2;
  await checkpoint(state);
}

// The post-cutover Discord inventory identified two more public rooms and
// their old category. Do not select any other object by its name or visibility.
const remainingPublic=[
  {id:'1580885017712656385',parent:'1556226964656881804',name:'🤝・partners',type:T.GuildText},
  {id:'1556221181051404370',parent:null,name:'rules',type:T.GuildText},
  {id:'1556226964656881804',parent:null,name:'━━━ 01 • START HERE ━━━',type:T.GuildCategory}
];
async function retire(guild,state,roles,report,cleanup=false) {
  const protectedIds=protectedChannels(guild,state,await registeredTickets(guild));
  const old=cleanup?remainingPublic:state.legacy;
  verifyLegacy(guild,{...state,legacy:old},roles,protectedIds);
  if(!cleanup)requireOk(new Set(old.map(x=>x.id)).size===46 && old.some(x=>x.id===legacyGate),'invalid legacy selection');
  const rooms=old.filter(item=>item.type!==T.GuildCategory);
  const categories=old.filter(item=>item.type===T.GuildCategory);
  for(const entry of [...rooms,...categories]) {
    const ch=guild.channels.cache.get(entry.id);
    if(!ch)continue;
    if(ch.type===T.GuildCategory && guild.channels.cache.some(child=>child.parentId===ch.id && !child.isThread?.())) {
      report.retained.push(ch.id);continue;
    }
    // Never broaden the frozen, guild-scoped allowlist, including during retries.
    requireOk(ch.guild.id===SUPPORT_GUILD_ID && ch.name===entry.name && ch.type===entry.type &&
      (ch.parentId||null)===entry.parent && !protectedIds.has(ch.id) && !privateTopic(ch) && viewable(ch,guild,roles) &&
      ch.id!==guild.rulesChannelId && ch.id!==guild.publicUpdatesChannelId,'unexpected legacy room '+entry.id);
    await ch.delete(reason);
    report.removed++;
  }
  await query('DELETE FROM nexabot_public_panels WHERE guild_id=$1 AND channel_id=ANY($2::text[])',[guild.id,rooms.map(item=>item.id)]);
}
async function run(guild) {
  await guild.channels.fetch();
  await guild.roles.fetch();
  await query('CREATE TABLE IF NOT EXISTS nexabot_support_directory (guild_id TEXT PRIMARY KEY,data JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const saved=await query('SELECT data FROM nexabot_support_directory WHERE guild_id=$1',[guild.id]);
  const state=saved.rows[0]?.data || inventory(guild);
  const roles=byIds(state.roles,guild.roles.cache);
  requireOk(Object.values(state.rooms).every(id=>!Object.values(state.private).includes(id) && !state.legacy.some(ch=>ch.id===id)),'overlapping room assignments');
  const gate=require('./support-languages');
  gate.safeRoles(roles);
  const report={first:!state.complete,rolesUpdated:0,skippedRoles:[],publicRenamed:0,internalRenamed:0,created:0,published:0,removed:0,retained:[],
    hu:layout.filter(s=>s.lang==='hu'&&s.parent).length,en:layout.filter(s=>s.lang==='en'&&s.parent).length,roleCount:Object.keys(roles).length};
  const protectedIds=protectedChannels(guild,state,await registeredTickets(guild));
  requireOk(Object.values(state.rooms).every(id=>!protectedIds.has(id)),'reserved ticket room');
  const guard=new Map();
  for(const id of protectedIds) {
    const ch=guild.channels.cache.get(id);
    if(ch)guard.set(id,signature(ch));
  }
  if(!state.complete) {
    verifyLegacy(guild,state,roles,protectedIds);
    await checkpoint(state);
    await recordAudit('support_hub_preflight',{guildId:guild.id,metadata:{legacy:state.legacy.length,protected:guard.size}});
  }
  await arrangeTeam(guild,state,roles,report);
  const previousRooms={...state.rooms};
  const c=await provision(guild,state,roles,report);
  checkAccess(guild,c,roles);
  await publish(guild,state,c,report);
  // Adding a directory section must not reset existing server preferences or rotate the invite.
  const rewired=['language','announcements','verification','welcome','ticketPanel','huTickets','suggestions']
    .some(key=>previousRooms[key]!==c[key].id);
  if(!state.complete || rewired || !state.invite || state.settingsVersion!==2)await wire(guild,state,c,roles,report);
  const privateChannels=byIds(state.private,guild.channels.cache);
  live.set(guild.id,{channels:{...privateChannels,...c},roles,ticketCategory:privateChannels.tickets,invite:state.invite});
  report.selector=c.language.id;
  report.huDesk=c.huTickets.id;
  report.enDesk=c.ticketPanel.id;
  report.protected=guard.size;
  const assertPrivate=()=>{
    for(const [id,acl] of guard) {
      const ch=guild.channels.cache.get(id);
      requireOk(ch && signature(ch)===acl,'private permissions changed '+id);
    }
  };
  if(!state.complete) {
    await guild.channels.fetch();
    assertPrivate();
    checkAccess(guild,byIds(state.rooms,guild.channels.cache),roles);
    await recordAudit('support_hub_ready',{guildId:guild.id,metadata:{...report}});
    await retire(guild,state,roles,report);
    await guild.channels.fetch();
    assertPrivate();
    checkAccess(guild,byIds(state.rooms,guild.channels.cache),roles);
    report.legacyRemaining=state.legacy.filter(item=>guild.channels.cache.has(item.id)).map(x=>x.id);
    requireOk(report.legacyRemaining.every(id=>report.retained.includes(id)),'incomplete channel retirement');
    state.complete=true;
    await checkpoint(state);
  }
  if(!state.publicCleanup) {
    await guild.channels.fetch();
    assertPrivate();
    checkAccess(guild,byIds(state.rooms,guild.channels.cache),roles);
    await retire(guild,state,roles,report,true);
    await guild.channels.fetch();
    assertPrivate();
    state.publicCleanup=true;
    await checkpoint(state);
  }
  report.legacyRemaining=[...new Set([...state.legacy,...remainingPublic].filter(ch=>guild.channels.cache.has(ch.id)).map(ch=>ch.id))];
  report.privateAccessIntact=[...guard].every(([id,acl])=>guild.channels.cache.has(id) && signature(guild.channels.cache.get(id))===acl);
  const registered=await query("SELECT channel_id FROM nexabot_tickets WHERE guild_id=$1 AND status IN ('open','pending')",[guild.id]);
  report.openTickets=registered.rows.length;
  report.availableTickets=registered.rows.filter(r=>guild.channels.cache.has(r.channel_id)).length;
  report.panelCount=Object.keys(state.panels).length;
  report.roleIcons=Object.values(roles).filter(r=>/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(r.name)).length;
  report.roomIcons=Object.values({...c,...privateChannels}).filter(ch=>/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(ch.name)).length;
  const known=new Set([...Object.values(state.rooms),...protectedIds]);
  report.extra=[...guild.channels.cache.values()].filter(ch=>!known.has(ch.id)&&!privateTopic(ch)&&
    !ch.isThread?.() && viewable(ch,guild,roles)).map(ch=>({id:ch.id,name:ch.name,type:ch.type,parent:ch.parentId})).slice(0,20);
  await recordAudit('support_hub_sync',{guildId:guild.id,metadata:report});
  return report;
}
function sync(guild) {
  requireOk(guild?.id===SUPPORT_GUILD_ID,'official NEXA Support server only');
  if (!active.has(guild.id)) active.set(guild.id,require('./ticket-operations').withTicketLease('official-support-hub:'+guild.id,()=>run(guild))
    .finally(()=>active.delete(guild.id)));
  return active.get(guild.id);
}
module.exports={sync,current,invite,huSections};
