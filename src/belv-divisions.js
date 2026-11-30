'use strict';

const {
  ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, ButtonStyle
} = require('discord.js');
const { dbQuery, isPersistentStore, isBotOwner } = require('./config');
const { classifyBelvRole, normalize } = require('./belv-roster-rules');
const KIO = require('./belv-kio');
const { ROLE_SPECS: BOMO_RANKS } = require('./bomo');
const { CLASS_ROLES: LEGAL_ROLES } = require('./belv-legal');
const { recordAudit, recordError } = require('./telemetry');

const BELV_GUILD_ID = '1517509643734221030';
const TOP_BELV_ROLE_NAMES = new Set(['foigazgato', 'foigazgato-helyettes']);
const RANK_STYLE_ICONS = Object.freeze({belv:'🕯️',belvLeadership:'👑',belvTrainer:'🎓',belvRoster:'🕯️',kio:'🚘',ria:'🚨',bomo:'🕵️',szka:'🏛️',legal:'⚖️',arfk:'🚔'});
const RANK_STYLE_COLORS = Object.freeze({belv:0x22c55e,belvLeadership:0x15803d,belvTrainer:0x16a34a,belvRoster:0x4ade80,kio:0x2a9d8f,ria:0x8b1e2d,bomo:0x6b213a,szka:0x17365d,legal:0x244f7a,arfk:0x555b66});
const KIO_ROLE_ALIASES = Object.freeze(['Közúti főigazgató','Közúti főigazgató-helyettes','Igazgatósági igazgató','Igazgatósági igazgatóhelyettes','Osztályvezető','Osztályvezető-helyettes','Főfelügyelő','KIO állomány tag']);
const KIO_ROLE_ORDER = Object.freeze([...KIO_ROLE_ALIASES,...KIO.RANKS]);
const BELV_LEADERSHIP_ROLE_NAMES = Object.freeze(['BELVÉDELMI VEZETŐSÉG']);
const BELV_ROSTER_ROLE_NAMES = Object.freeze(['Belvédelmi Állomány']);
const BELV_TRAINER_ROLE_NAMES = Object.freeze(['KIKÉPZŐ TISZT']);
const DIVIDER_SPECS = Object.freeze([
  {key:'kio',name:'🚘 | KIO • KÖZÚTI IGAZGATÓSÁGI OSZTÁLY',color:0x2a9d8f},
  {key:'ria',name:'🚨 | RIA • RENDKÍVÜLI INTÉZKEDÉSI ALOSZTÁLY',color:0x8b1e2d},
  {key:'bomo',name:'🕵️ | BOMO • OPERATÍV OSZTÁLY',color:0x6b213a},
  {key:'szka',name:'🏛️ | SZKA • SZERVEZETI ÉS KOORDINÁCIÓS ALOSZTÁLY',color:0x17365d},
  {key:'legal',name:'⚖️ | BELV JOGI OSZTÁLY',color:0x244f7a},
  {key:'arfk',name:'🚔 | ARFK',color:0x555b66},
  {key:'other',name:'⚪ | EGYÉB SZEREPEK',color:0x666666}
]);
const isRedundantSeparatorName = (name) => /^[-—_─━\s]{5,}(?:\s+másolata(?:\s+másolata)?)?$/iu.test(String(name||''));
const UNITS = Object.freeze({
  szka: {
    code: 'SZKA', title: 'Szervezeti és Koordinációs Alosztály', category: '🏛️・SZERVEZETI ÉS KOORDINÁCIÓS ALOSZTÁLY', color: 0x17365d,
    motto: 'Egységes irányelvek, összehangolt működés, közös felelősség.', minRank: 59, minLabel: 'Vezető Ügynök',
    mission: 'Valamennyi legális frakció működésének ellenőrzése; a frakcióvezetők és állományi tagok felügyelete; panaszok kivizsgálása; szervezeti visszaélések feltárása; konfliktuskezelés; vezetőségi egyeztetések és fegyelmi eljárások előkészítése. A hatáskör minden legális frakcióra kiterjed.',
    roles: ['👑┃SZKA・Alosztályvezető','💎┃SZKA・Alosztályvezető-helyettes','🛡️┃SZKA・Főfelügyelő','🔎┃SZKA・Szervezeti Felügyelő','📋┃SZKA・Koordinátor','🎓┃SZKA・Jelölt','🏛️┃SZKA・Állomány'],
    texts: [
      ['announcements','📢┃szka-közlemények','internal'],['intro','📖┃szka-bemutatkozás','public'],['rules','📜┃szka-szabályzat','public'],['roster','👥┃szka-állomány','internal'],['chat','💬┃szka-beszélgetés','internal'],['factions','📋┃frakció-nyilvántartás','internal'],['inspections','🔎┃frakció-ellenőrzések','internal'],['reports','📂┃ellenőrzési-jelentések','internal'],['complaints','⚠️┃panaszok-és-vizsgálatok','internal'],['coordination','🤝┃frakció-koordináció','internal'],['application','📝┃szka-jelentkezés','public'],['leadership','👑┃szka-vezetőség','leaders'],['logs','🔒┃szka-naplózás','logs']
    ],
    voices: [['office','🔊┃SZKA Iroda','internal'],['faction-meet','🤝┃Frakcióvezetői egyeztetés','internal'],['hearing','🔎┃Meghallgató','internal'],['leadership-voice','👑┃SZKA Vezetőségi iroda','leaders']],
    questions: ['Mi a Roblox-neved és a jelenlegi BELV-rendfokozatod?','Milyen legális frakciókat ismersz, és milyen ellenőrzési tapasztalatod van?','Hogyan vizsgálnál ki pártatlanul egy frakcióvezető elleni panaszt?','Írj le egy konfliktuskezelési helyzetet és a javasolt, szabályos lépéseket.','Miért szeretnél az SZKA tagja lenni?'],
    modalLabels: ['Roblox-név és BELV-rendfokozat','Frakcióismeret és ellenőrzési tapasztalat','Panasz pártatlan kivizsgálása','Konfliktushelyzet és szabályos megoldás','Miért csatlakoznál az SZKA-hoz?']
  },
  ria: {
    code: 'RIA', title: 'Rendkívüli Intézkedési Alosztály', category: '🚨・RENDKÍVÜLI INTÉZKEDÉSI ALOSZTÁLY', color: 0x701f32,
    motto: 'Határozott fellépés, felelősségteljes intézkedés.', minRank: 89, minLabel: 'Belvédelmi Ügynök',
    mission: 'Gyors reagálású BELV-egység súlyos szolgálati incidensek kezelésére, rendkívüli helyzetek felmérésére, kiemelt intézkedések koordinálására, veszélyeztetett személyek biztonságának elősegítésére, más rendvédelmi egységek támogatására és az események dokumentálására. Más frakció egysége kizárólag kifejezett felhatalmazás alapján irányítható.',
    roles: ['👑┃RIA・Alosztályparancsnok','💎┃RIA・Parancsnokhelyettes','🛡️┃RIA・Műveleti Vezető','🎖️┃RIA・Vezető Intézkedési Tiszt','🚨┃RIA・Intézkedési Ügynök','🎓┃RIA・Jelölt','🚨┃RIA・Állomány'],
    texts: [
      ['announcements','📢┃ria-közlemények','internal'],['intro','📖┃ria-bemutatkozás','public'],['rules','📜┃ria-szabályzat','public'],['roster','👥┃ria-állomány','internal'],['chat','💬┃ria-beszélgetés','internal'],['alerts','🚨┃rendkívüli-riasztások','internal'],['coordination','📡┃műveleti-koordináció','internal'],['reports','📋┃intézkedési-jelentések','internal'],['registry','📂┃műveleti-nyilvántartás','internal'],['training','🎯┃képzések-és-gyakorlatok','internal'],['application','📝┃ria-jelentkezés','public'],['leadership','👑┃ria-vezetőség','leaders'],['logs','🔒┃ria-naplózás','logs']
    ],
    voices: [['office','🔊┃RIA Iroda','internal'],['unit-01','🚨┃Műveleti egység 01','internal'],['unit-02','🚨┃Műveleti egység 02','internal'],['command','📡┃Műveleti irányítás','internal'],['leadership-voice','👑┃RIA Vezetőségi iroda','leaders']],
    questions: ['Mi a Roblox-neved és a jelenlegi BELV-rendfokozatod?','Milyen szolgálati tapasztalatod van rendkívüli helyzetek kezelésében?','Hogyan mérnéd fel és dokumentálnád egy súlyos szolgálati incidens helyzetét?','Mit tennél, ha egy másik frakció egységének támogatása vagy irányítása merülne fel?','Miért szeretnél a RIA tagja lenni?'],
    modalLabels: ['Roblox-név és BELV-rendfokozat','Tapasztalat rendkívüli helyzetekben','Incidens felmérése és dokumentálása','Másik frakció támogatása vagy irányítása','Miért csatlakoznál a RIA-hoz?']
  }
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_belv_division_resources(guild_id TEXT NOT NULL,unit TEXT NOT NULL,resource_key TEXT NOT NULL,resource_id TEXT NOT NULL,resource_type TEXT NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(guild_id,unit,resource_key),UNIQUE(guild_id,resource_id));
CREATE TABLE IF NOT EXISTS nexabot_belv_division_settings(guild_id TEXT NOT NULL,unit TEXT NOT NULL,applications_open BOOLEAN NOT NULL DEFAULT FALSE,updated_by TEXT,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(guild_id,unit));
CREATE TABLE IF NOT EXISTS nexabot_belv_division_applications(id UUID PRIMARY KEY,guild_id TEXT NOT NULL,unit TEXT NOT NULL,applicant_id TEXT NOT NULL,answers JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','interview','accepted','rejected')),reviewer_id TEXT,review_note TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS nexabot_belv_division_apps ON nexabot_belv_division_applications(guild_id,unit,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_belv_division_pending_app ON nexabot_belv_division_applications(guild_id,unit,applicant_id) WHERE status IN('pending','interview');
CREATE TABLE IF NOT EXISTS nexabot_belv_division_cases(id UUID PRIMARY KEY,guild_id TEXT NOT NULL,unit TEXT NOT NULL,kind TEXT NOT NULL,actor_id TEXT NOT NULL,payload JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','closed')),reviewer_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS nexabot_belv_division_cases_history ON nexabot_belv_division_cases(guild_id,unit,kind,created_at DESC);
CREATE TABLE IF NOT EXISTS nexabot_belv_division_log(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,unit TEXT NOT NULL,actor_id TEXT NOT NULL,action TEXT NOT NULL,subject_id TEXT,details JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
`;
let schemaPromise;
let liveDividerSyncContext=null;
async function ensureSchema() { if (!schemaPromise) schemaPromise = dbQuery(SCHEMA).then(() => true).catch((error) => { schemaPromise = null; throw error; }); return schemaPromise; }
const norm = (v) => normalize(v).replace(/-/g,'');
function memberBelvRank(member) {
  return [...(member?.roles?.cache?.values?.() || [])].map((r) => classifyPrimaryBelvRole(r)).filter(Boolean).sort((a,b) => a.min-b.min)[0] || null;
}
function isTopBelv(member) {
  return member?.id === member?.guild?.ownerId || Boolean(member?.roles?.cache?.some((role) => TOP_BELV_ROLE_NAMES.has(norm(role.name)) || (classifyPrimaryBelvRole(role)?.min||100)<=2));
}
function classifyPrimaryBelvRole(role) {
  if(KIO_ROLE_ALIASES.some(name=>norm(name)===norm(role?.name))) return null;
  return classifyBelvRole(role);
}
function unitRoles(member, unit) { const spec=UNITS[unit]; return Boolean(spec && member?.roles?.cache?.some((role) => spec.roles.some((name) => norm(name)===norm(role.name)))); }
function isLeader(member, unit) { return isTopBelv(member) || Boolean(member?.roles?.cache?.some((role) => UNITS[unit]?.roles.slice(0,2).some((name) => norm(name)===norm(role.name)))); }
function buildCommand() {
  return new SlashCommandBuilder().setName('belv-alosztaly').setDescription('SZKA és RIA alosztályok kezelése a BELV szerveren.').setDMPermission(false).setDefaultMemberPermissions(null)
    .addSubcommand(s=>s.setName('telepites').setDescription('A két BELV-alosztály hiányzó elemeinek létrehozása.'))
    .addSubcommand(s=>s.setName('ellenorzes').setDescription('Ellenőrzi a kategóriákat, rangokat és csatornákat.'))
    .addSubcommand(s=>s.setName('tgf').setDescription('Alosztályi TGF megnyitása vagy lezárása.').addStringOption(o=>o.setName('alosztaly').setDescription('Érintett alosztály').setRequired(true).addChoices({name:'SZKA',value:'szka'},{name:'RIA',value:'ria'})).addStringOption(o=>o.setName('allapot').setDescription('Jelentkezés állapota').setRequired(true).addChoices({name:'Megnyitás',value:'open'},{name:'Lezárás',value:'close'})))
    .addSubcommand(s=>s.setName('elozmenyek').setDescription('Az alosztály jelentkezéseinek megtekintése.').addStringOption(o=>o.setName('alosztaly').setDescription('Érintett alosztály').setRequired(true).addChoices({name:'SZKA',value:'szka'},{name:'RIA',value:'ria'})));
}
async function getResource(guildId,unit,key) { const r=await dbQuery('SELECT resource_id FROM nexabot_belv_division_resources WHERE guild_id=$1 AND unit=$2 AND resource_key=$3',[guildId,unit,key]); return r?.rows?.[0]?.resource_id||null; }
async function saveResource(guildId,unit,key,id,type) { await dbQuery(`INSERT INTO nexabot_belv_division_resources(guild_id,unit,resource_key,resource_id,resource_type) VALUES($1,$2,$3,$4,$5) ON CONFLICT(guild_id,unit,resource_key) DO UPDATE SET resource_id=EXCLUDED.resource_id,resource_type=EXCLUDED.resource_type,updated_at=NOW()`,[guildId,unit,key,id,type]); }
async function resolveExisting(guild,unit,key,name,type,opts={}) {
  const saved=await getResource(guild.id,unit,key);
  if(saved) {
    const obj=type==='role'?guild.roles.cache.get(saved):guild.channels.cache.get(saved);
    if(obj) return obj;
    throw new Error(`${unit.toUpperCase()} • ${key}: az elmentett Discord-azonosító (${saved}) nem található; automatikus duplikálás helyett telepítés leállítva.`);
  }
  const found=type==='role'?[...guild.roles.cache.values()].filter(x=>x.name===name):[...guild.channels.cache.values()].filter(x=>x.name===name);
  if(type==='channel') {
    const inTarget=found.filter(channel=>channel.parentId===opts.parent);
    if(inTarget.length>1) throw new Error(`A „${name}” csatornából több is van a célkategóriában; telepítés leállítva.`);
    if(inTarget.length===1) return inTarget[0];
    return null; // Same-name channels elsewhere are preserved; Discord permits a new channel inside this new category.
  }
  if(found.length) throw new Error(`Névütközés: „${name}” nevű meglévő Discord-elem található, de nincs a NEXA telepítési nyilvántartásában. Semmit nem módosítottam.`);
  return null;
}
function rankRoles(guild,unit) { const spec=UNITS[unit]; return spec.roles.map((name,i)=>({name,role:guild.roles.cache.find(r=>r.name===name)||null,leader:i<2,member:true})); }
function divisionRolePositionPlan(roles,topPosition) {
  if(!Array.isArray(roles)||!roles.length||!Number.isInteger(topPosition)||topPosition-roles.length+1<1) return null;
  return roles.map((role,index)=>({role:role.id,position:topPosition-index}));
}
function completeRolePositionPlan(rankRoles,otherRoles,topPosition) {
  if(!Array.isArray(rankRoles)||!rankRoles.length||!Array.isArray(otherRoles)) return null;
  return divisionRolePositionPlan([...rankRoles,...otherRoles],topPosition);
}
function divisionRoleBlockIsOrdered(groups) {
  const all=Object.values(groups||{}).flat();
  if(all.length!==Object.values(UNITS).reduce((sum,unit)=>sum+unit.roles.length,0)) return false;
  const positions=all.map(role=>Number(role.position));
  if(positions.some(position=>!Number.isInteger(position))||new Set(positions).size!==all.length||Math.max(...positions)-Math.min(...positions)+1!==all.length) return false;
  return Object.entries(groups).every(([unit,roles])=>roles.every((role,index)=>index===roles.length-1||role.position===roles[index+1].position+1));
}
function recognizedRankGroups(guild) {
  const all=[...guild.roles.cache.values()].filter(role=>role.id!==guild.id&&!role.managed);
  const byName=new Map(all.map(role=>[norm(role.name),role]));
  const matchNames=names=>names.map(name=>byName.get(norm(name))).filter(Boolean);
  const szka=matchNames(UNITS.szka.roles),ria=matchNames(UNITS.ria.roles),kio=matchNames([...KIO_ROLE_ALIASES,...KIO.RANKS]),bomo=matchNames(BOMO_RANKS.map(item=>item.name));
  const belvLeadership=matchNames(BELV_LEADERSHIP_ROLE_NAMES),belvRoster=matchNames(BELV_ROSTER_ROLE_NAMES),belvTrainer=matchNames(BELV_TRAINER_ROLE_NAMES);
  const legal=matchNames([...LEGAL_ROLES.map(item=>item.name),'Ügyvédek']);
  const dividerNames=new Set(DIVIDER_SPECS.map(spec=>norm(spec.name)));
  const arfk=all.filter(role=>norm(role.name).startsWith('arfk')&&!dividerNames.has(norm(role.name)));
  const otherIds=new Set([...szka,...ria,...kio,...bomo,...belvLeadership,...belvRoster,...belvTrainer,...legal,...arfk].map(role=>role.id));
  const belv=all.filter(role=>!otherIds.has(role.id)).map(role=>({role,rank:classifyPrimaryBelvRole(role)})).filter(item=>item.rank)
    .sort((a,b)=>a.rank.min-b.rank.min||a.rank.max-b.rank.max||norm(a.role.name).localeCompare(norm(b.role.name))).map(item=>item.role);
  const kioOrder=new Map(KIO_ROLE_ORDER.map((name,index)=>[norm(name),index]));
  kio.sort((a,b)=>(kioOrder.get(norm(a.name))??999)-(kioOrder.get(norm(b.name))??999)||norm(a.name).localeCompare(norm(b.name)));
  return {belvLeadership,belv,belvTrainer,belvRoster,kio,ria,bomo,szka,legal,arfk};
}
function styledRankName(role,group) {
  const name=String(role?.name||'').trim(),divider=name.match(/^(.*?)\s*[┃|│]\s*(.+)$/u);
  const keepsIcon=Boolean(divider&&divider[1].trim()&&!normalize(divider[1]));
  const icon=keepsIcon?divider[1].trim():(RANK_STYLE_ICONS[group]||'🏅');
  const label=(divider?divider[2]:name).trim();
  const maxLabel=Math.max(1,100-icon.length-3);
  return `${icon} | ${label.slice(0,maxLabel)}`;
}
async function styleRankRoles(groups) {
  const result={styled:0,skipped:[]};
  for(const [group,roles] of Object.entries(groups)) for(const role of roles) {
    const name=styledRankName(role,group);
    const color=RANK_STYLE_COLORS[group];
    const changeColor=Number.isInteger(color)&&role.color!==color;
    if(name===role.name&&!changeColor) continue;
    if(role.editable!==true) { result.skipped.push(role.name); continue; }
    try { await role.edit({name,...(changeColor?{color}:{}),...(!role.hoist?{hoist:true}:{}),reason:'NEXA: csoportonként megkülönböztetett szín és elkülönített rangmegjelenítés'}); result.styled++; }
    catch(error) { result.skipped.push(role.name); await recordError(error,{command:'belv_rank_style',guildId:role.guild?.id,roleId:role.id}).catch(()=>{}); }
  }
  return result;
}
async function ensureRoleDivider(guild,spec) {
  const saved=await getResource(guild.id,'rank-divider',spec.key);
  let savedRole=saved?guild.roles.cache.get(saved):null;
  if(saved&&!savedRole) throw new Error(`A mentett „${spec.name}” elválasztó rang (${saved}) nem található; nem hozok létre másolatot.`);
  let role=savedRole;
  // Reuse the server's unused dashed separators so adding headers does not exceed
  // the available positions beneath NEXA's managed role.
  const savedDividerIds=new Set();
  for(const item of DIVIDER_SPECS) { const id=await getResource(guild.id,'rank-divider',item.key); if(id) savedDividerIds.add(id); }
  const existingNamed=[...guild.roles.cache.values()].filter(item=>norm(item.name)===norm(spec.name));
  if(existingNamed.length>1) throw new Error(`Több „${spec.name}” nevű elválasztó rang van; semmit nem módosítottam.`);
  const existingSeparator=existingNamed[0]||null;
  if(savedRole?.name===spec.name&&!(savedRole.members?.size>0)) {
    const spare=[...guild.roles.cache.values()].filter(item=>item.id!==guild.id&&!item.managed&&!savedDividerIds.has(item.id)&&/^[-—_─━\s]{5,}$/.test(item.name)&&item.permissions.bitfield===0n&&!(item.members?.size>0)).sort((a,b)=>a.position-b.position);
    if(spare.length) role=spare[0];
  } else if(!savedRole) {
    const spare=[...guild.roles.cache.values()].filter(item=>item.id!==guild.id&&!item.managed&&!savedDividerIds.has(item.id)&&/^[-—_─━\s]{5,}$/.test(item.name)&&item.permissions.bitfield===0n&&!(item.members?.size>0)).sort((a,b)=>a.position-b.position);
    role=existingSeparator||spare[0]||null;
  } else if(existingSeparator&&existingSeparator.id!==savedRole.id) {
    throw new Error(`A „${spec.name}” névütközés miatt nem rendelhető biztonságosan az elválasztó ranghoz.`);
  }
  if(!role) {
    role=await guild.roles.create({name:spec.name,color:spec.color,permissions:[],hoist:true,mentionable:false,reason:'NEXA BELV rangcsoport-elválasztó'});
  }
  if(role.managed||role.permissions.bitfield!==0n||role.members?.size>0) throw new Error(`A „${role.name}” rang nem üres; biztonsági okból nem alakítom át elválasztóvá.`);
  if(role.name!==spec.name||role.color!==spec.color||!role.hoist||role.permissions.bitfield!==0n) role=await role.edit({name:spec.name,color:spec.color,permissions:[],hoist:true,mentionable:false,reason:'NEXA BELV rangcsoport-elválasztó frissítése'});
  if(!saved||savedRole?.id!==role.id) await saveResource(guild.id,'rank-divider',spec.key,role.id,'role');
  if(savedRole&&savedRole.id!==role.id&&savedRole.name===spec.name&&!savedRole.managed&&savedRole.permissions.bitfield===0n&&!(savedRole.members?.size>0)) await savedRole.delete('NEXA: üres, korábban létrehozott duplikált rangelválasztó eltávolítása').catch(()=>{});
  return role;
}
async function cleanupObsoleteRoleDividers(guild) {
  for(const [key,name] of [['belv-leadership','👑 | BELV VEZETŐSÉG'],['belv-roster','🕯️ | BELV ÁLLOMÁNY']]) {
    const saved=await getResource(guild.id,'rank-divider',key);
    if(saved) {
      const role=guild.roles.cache.get(saved);
      if(role&&role.name===name&&!role.managed&&role.permissions.bitfield===0n&&!(role.members?.size>0)) {
        await role.edit({name:'---------------------------',color:0xffffff,hoist:false,mentionable:false,reason:'NEXA: a BELV meglévő vezetőségi/állományi rangja veszi át a fejléc szerepét'}).catch(()=>{});
      }
      await dbQuery('DELETE FROM nexabot_belv_division_resources WHERE guild_id=$1 AND unit=$2 AND resource_key=$3',[guild.id,'rank-divider',key]);
    }
  }
}
const DIVIDER_GROUPS=Object.freeze(['kio','ria','bomo','szka','legal','arfk']);
function desiredDividerRoleIds(member,groups,dividers) {
  const memberRoleIds=new Set([...(member?.roles?.cache?.keys?.()||[])].map(String));
  return DIVIDER_GROUPS.filter(group=>dividers?.[group]?.permissions?.bitfield===0n&&groups?.[group]?.some(role=>memberRoleIds.has(String(role.id)))).map(group=>String(dividers?.[group]?.id)).filter(id=>id&&id!=='undefined');
}
async function syncDividerMember(member,context) {
  if(!member||member.user?.bot||member.guild?.id!==BELV_GUILD_ID) return {added:0,removed:0};
  const headers=Object.fromEntries(DIVIDER_GROUPS.map(group=>[group,context?.dividers?.[group]]).filter(([,role])=>role?.permissions?.bitfield===0n));
  const trackedIds=new Set(Object.values(headers).map(role=>String(role.id)));
  const desired=new Set(desiredDividerRoleIds(member,context?.groups,headers));
  const current=new Set([...member.roles.cache.keys()].map(String).filter(roleId=>trackedIds.has(roleId)));
  const add=[...desired].filter(roleId=>!current.has(roleId));
  const remove=[...current].filter(roleId=>!desired.has(roleId));
  if(add.length) await member.roles.add(add,'NEXA: csoportcímsor megjelenítési rang szinkronizálása');
  if(remove.length) await member.roles.remove(remove,'NEXA: elavult csoportcímsor megjelenítési rang eltávolítása');
  return {added:add.length,removed:remove.length};
}
async function syncDividerRoleMembers(guild,groups,dividers) {
  const groupHeaders=Object.fromEntries(DIVIDER_GROUPS.map(group=>[group,dividers[group]]).filter(([,role])=>role?.permissions?.bitfield===0n));
  const trackedIds=new Set(Object.values(groupHeaders).map(role=>String(role.id)));
  const members=await guild.members.fetch();
  const candidateIds=new Set();
  for(const group of DIVIDER_GROUPS) for(const role of groups[group]||[]) for(const id of role.members?.keys?.()||[]) candidateIds.add(String(id));
  for(const role of Object.values(groupHeaders)) for(const id of role.members?.keys?.()||[]) candidateIds.add(String(id));
  let updated=0,added=0,removed=0;
  for(const id of candidateIds) {
    const member=members.get(id);
    if(!member||member.user?.bot) continue;
    const desired=new Set(desiredDividerRoleIds(member,groups,groupHeaders));
    const current=new Set([...member.roles.cache.keys()].map(String).filter(roleId=>trackedIds.has(roleId)));
    const add=[...desired].filter(roleId=>!current.has(roleId));
    const remove=[...current].filter(roleId=>!desired.has(roleId));
    if(add.length) { await member.roles.add(add,'NEXA: csoportcímsor megjelenítési rang szinkronizálása'); added+=add.length; }
    if(remove.length) { await member.roles.remove(remove,'NEXA: elavult csoportcímsor megjelenítési rang eltávolítása'); removed+=remove.length; }
    if(add.length||remove.length) updated++;
  }
  return {updated,added,removed};
}
function roleLayoutSequence(groups,dividers,otherRoles) {
  const belvLeadershipRanks=groups.belv.filter(role=>(classifyPrimaryBelvRole(role)?.min||100)<=24);
  const belvStaffRanks=groups.belv.filter(role=>(classifyPrimaryBelvRole(role)?.min||100)>24);
  const rows=[];
  const add=(divider,...roles)=>{rows.push(divider,...roles.filter(Boolean));};
  add(groups.belvLeadership[0],...groups.belvLeadership.slice(1),...belvLeadershipRanks);
  add(groups.belvRoster[0],...belvStaffRanks,...groups.belvTrainer,...groups.belvRoster.slice(1));
  add(dividers.kio,...groups.kio);
  add(dividers.ria,...groups.ria);
  add(dividers.bomo,...groups.bomo);
  add(dividers.szka,...groups.szka);
  add(dividers.legal,...groups.legal);
  add(dividers.arfk,...groups.arfk);
  add(dividers.other,...otherRoles);
  return rows;
}
function roleSequencePositionPlan(roles,topPosition,anchors=[]) {
  if(!Array.isArray(roles)||!roles.length||!Number.isInteger(topPosition)||topPosition<1) return null;
  const reserved=new Set(anchors.map(role=>Number(role.position)).filter(position=>Number.isInteger(position)&&position>0&&position<=topPosition));
  const positions=[];
  for(let position=topPosition;position>=1&&positions.length<roles.length;position--) if(!reserved.has(position)) positions.push(position);
  if(positions.length!==roles.length) return null;
  return roles.map((role,index)=>({role:role.id,position:positions[index]}));
}
function roleSequenceIsOrdered(roles) {
  if(!Array.isArray(roles)||!roles.length) return false;
  const positions=roles.map(role=>Number(role.position));
  return positions.every(Number.isInteger)&&new Set(positions).size===positions.length&&positions.every((position,index)=>index===0||positions[index-1]>position);
}
function roleSequenceMatchesPlan(roles,plan) {
  if(!Array.isArray(roles)||!Array.isArray(plan)||roles.length!==plan.length) return false;
  const byId=new Map(roles.map(role=>[role.id,Number(role.position)]));
  return plan.every(item=>byId.get(item.role)===item.position);
}
function rankHierarchyIsOrdered(roles) {
  if(!Array.isArray(roles)||!roles.length) return false;
  const positions=roles.map(role=>Number(role.position));
  return positions.every(Number.isInteger)&&new Set(positions).size===positions.length&&positions.every((position,index)=>index===0||positions[index-1]===position+1);
}
function completeRoleHierarchyIsOrdered(rankRoles,otherRoles) {
  if(!rankHierarchyIsOrdered(rankRoles)) return false;
  const rankPositions=rankRoles.map(role=>Number(role.position));
  const otherPositions=(otherRoles||[]).map(role=>Number(role.position));
  return otherPositions.every(Number.isInteger)&&(!otherPositions.length||Math.max(...otherPositions)<Math.min(...rankPositions));
}
function belvRoles(guild) { return [...guild.roles.cache.values()].filter(r=>classifyPrimaryBelvRole(r)); }
function overwrites(guild,bot,unit,kind,leaderRoles,allUnitRoles,isVoice=false) {
  const botRole=bot.roles.highest;
  const deny=[PermissionFlagsBits.ViewChannel];
  const allowRead=[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory];
  const allowWrite=[...allowRead,PermissionFlagsBits.SendMessages,PermissionFlagsBits.EmbedLinks,PermissionFlagsBits.AttachFiles,...(isVoice?[PermissionFlagsBits.Connect,PermissionFlagsBits.Speak,PermissionFlagsBits.UseVAD,PermissionFlagsBits.Stream]:[])];
  const rows=[{id:guild.roles.everyone,deny}];
  const belt=belvRoles(guild);
  if(kind==='public') {
    for(const role of belt) rows.push({id:role.id,allow:allowRead});
    if(!belt.length) throw new Error('Nem található felismerhető BELV-rendfokozat. Nem tudom a nyilvános alosztályi csatornákat biztonságosan beállítani.');
    rows.push({id:botRole,allow:[...allowWrite,PermissionFlagsBits.ManageMessages]});
    return rows;
  }
  for(const role of [...allUnitRoles,...belt.filter(r=>TOP_BELV_ROLE_NAMES.has(norm(r.name)) || (classifyPrimaryBelvRole(r)?.min||100)<=2)]) {
    if(leaderRoles.some(leader=>leader.id===role.id)) continue;
    rows.push({id:role,allow:allowWrite});
  }
  for(const role of leaderRoles) rows.push({id:role,allow:allowWrite});
  if(kind==='leaders') {
    return [{id:guild.roles.everyone,deny},...leaderRoles.map(role=>({id:role,allow:allowWrite})),...belt.filter(r=>TOP_BELV_ROLE_NAMES.has(norm(r.name)) || (classifyPrimaryBelvRole(r)?.min||100)<=2).map(role=>({id:role,allow:allowWrite})),{id:botRole,allow:[...allowWrite,PermissionFlagsBits.ManageMessages]}];
  }
  if(kind==='logs') {
    const roles=new Map(rows.filter(r=>r.id!==guild.roles.everyone&&r.id!==botRole).map(r=>[r.id.id,r.id]));
    for(const role of roles.values()) rows.push({id:role,deny:[PermissionFlagsBits.SendMessages,PermissionFlagsBits.AddReactions,PermissionFlagsBits.CreatePublicThreads,PermissionFlagsBits.CreatePrivateThreads]});
  }
  rows.push({id:botRole,allow:[...allowWrite,PermissionFlagsBits.ManageMessages]});
  return rows;
}
async function createOrFind(guild,unit,key,name,type,opts={}) {
  let obj=await resolveExisting(guild,unit,key,name,type,opts);
  if(!obj) {
    if(type==='role') obj=await guild.roles.create({name,permissions:[],hoist:false,mentionable:false,reason:`NEXA ${unit.toUpperCase()} alosztály telepítése`});
    else obj=await guild.channels.create({name,type:opts.channelType,parent:opts.parent,topic:opts.topic,permissionOverwrites:opts.overwrites,reason:`NEXA ${unit.toUpperCase()} alosztály telepítése`});
    await saveResource(guild.id,unit,key,obj.id,type);
  }
  if(type==='channel'&&!(await getResource(guild.id,unit,key))) await saveResource(guild.id,unit,key,obj.id,type);
  return obj;
}
function welcomeEmbed(unit,kind) {
  const s=UNITS[unit];
  const descriptions={
    intro:`**Feladatkör**\n${s.mission}\n\n**Minimum jelentkezési rendfokozat:** ${s.minLabel}\n\n**Jelmondat:** „${s.motto}”`,
    rules:`**Alapelvek**\n• A BELV szabályzata és vezetői utasításai minden alosztályi feladatnál irányadók.\n• Minden intézkedést tárgyilagosan, arányosan és dokumentálhatóan kell végrehajtani.\n• Bizalmas adatot csak jogosult személlyel szabad megosztani.\n• Az alosztályi rang nem helyettesíti és nem módosítja az alap BELV-rendfokozatot.\n• Hatáskörön túli intézkedéshez előzetes felhatalmazás kell.\n\n**${s.code} – ${s.title}**`,
    application:`**${s.code} jelentkezés**\nMinimum rendfokozat: **${s.minLabel}**. A NEXA ellenőrzi a BELV-rangodat, a válaszokat pedig az alosztály vezetősége bírálja el.\n\nA jelentkezés megnyitásához használd az alábbi gombot. A TGF állapotáról a bot visszajelzést ad.`
  };
  return new EmbedBuilder().setColor(s.color).setTitle(`${unit==='szka'?'🏛️':'🚨'} ${s.code} • ${kind==='intro'?'Bemutatkozás':kind==='rules'?'Szabályzat':'Jelentkezés'}`).setDescription(descriptions[kind]).setFooter({text:`NEXA • BELV ${s.code} • Alosztályi rendszer`});
}
async function upsertPanel(channel,client,unit,kind) {
  if(!channel?.isTextBased()) return;
  const footer=`NEXA-BELV-DIVISION:${unit}:${kind}`;
  let components=[];
  if(kind==='application') components=[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`belv_div:apply:${unit}`).setLabel(`${UNITS[unit].code} jelentkezés`).setEmoji('📝').setStyle(ButtonStyle.Primary))];
  const caseForms={szka:{inspections:{kind:'inspection',title:'SZKA ellenőrzési jelentés',emoji:'🔎'},complaints:{kind:'complaint',title:'SZKA panasz és vizsgálat',emoji:'⚠️'}},ria:{alerts:{kind:'alert',title:'RIA rendkívüli riasztás',emoji:'🚨'},reports:{kind:'action-report',title:'RIA intézkedési jelentés',emoji:'📋'}}};
  const form=caseForms[unit]?.[kind];
  if(form) {
    const formEmbed=new EmbedBuilder().setColor(UNITS[unit].color).setTitle(`${form.emoji} ${form.title}`).setDescription(`A kitöltött űrlap az illetékes ${UNITS[unit].code} belső csatornába kerül, tartósan rögzül, és a vezetőség lezárhatja.`).setFooter({text:`NEXA-BELV-DIVISION:${unit}:${kind}`});
    const formRow=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`belv_div:case:${unit}:${form.kind}`).setLabel(form.title).setEmoji(form.emoji).setStyle(unit==='ria'&&form.kind==='alert'?ButtonStyle.Danger:ButtonStyle.Primary));
    const messages=await channel.messages.fetch({limit:50});
    const previous=messages.find(m=>m.author.id===client.user.id&&m.embeds.some(e=>e.footer?.text===`NEXA-BELV-DIVISION:${unit}:${kind}`));
    if(previous) await previous.edit({embeds:[formEmbed],components:[formRow]}); else await channel.send({embeds:[formEmbed],components:[formRow]});
    return;
  }
  const embed=welcomeEmbed(unit,kind).setFooter({text:footer});
  const messages=await channel.messages.fetch({limit:50});
  const previous=messages.find(m=>m.author.id===client.user.id&&m.embeds.some(e=>e.footer?.text===footer));
  if(previous) await previous.edit({embeds:[embed],components}); else await channel.send({embeds:[embed],components});
}
async function provision(guild,client) {
  if(guild.id!==BELV_GUILD_ID) throw new Error('Ez az automatikus telepítés kizárólag a BELV szerverre vonatkozik.');
  if(!isPersistentStore()) throw new Error('A tartós adatbázis nem elérhető, ezért a szerverelemeket nem hoztam létre azonosító-mentés nélkül.');
  await ensureSchema(); await guild.roles.fetch(); await guild.channels.fetch();
  const bot=guild.members.me||await guild.members.fetchMe();
  if(!bot.permissions.has(PermissionFlagsBits.ManageChannels)||!bot.permissions.has(PermissionFlagsBits.ManageRoles)) throw new Error('A NEXA Botnak Csatornák kezelése és Rangok kezelése jogosultság kell.');
  if(!belvRoles(guild).length) throw new Error('Nem található felismerhető BELV-rang. Az alosztályi csatornák hozzáférését emiatt nem állítottam be.');
  const result={categories:[],channels:[],roles:[],panels:[]},orderedRolesByUnit={};
  for(const [unit,s] of Object.entries(UNITS)) {
    const category=await createOrFind(guild,unit,'category',s.category,'channel',{channelType:ChannelType.GuildCategory,overwrites:[{id:guild.roles.everyone,deny:[PermissionFlagsBits.ViewChannel]},{id:bot.roles.highest,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ManageChannels]}]});
    result.categories.push(category.name);
    const roles=Array(s.roles.length);
    for(let i=s.roles.length-1;i>=0;i--) { roles[i]=await createOrFind(guild,unit,`role:${i}`,s.roles[i],'role'); result.roles.push(roles[i].name); }
    orderedRolesByUnit[unit]=roles;
    await guild.roles.fetch();
    const allUnitRoles=roles, leaderRoles=roles.slice(0,2);
    const channels=new Map();
    for(const [key,name,scope] of [...s.texts,...s.voices]) {
      const channelType=s.texts.some(x=>x[0]===key)?ChannelType.GuildText:ChannelType.GuildVoice;
      const channel=await createOrFind(guild,unit,`channel:${key}`,name,'channel',{channelType,parent:category.id,topic:channelType===ChannelType.GuildText?`NEXA • BELV ${s.code} • ${s.title}`:undefined,overwrites:overwrites(guild,bot,unit,scope,leaderRoles,allUnitRoles,channelType===ChannelType.GuildVoice)});
      channels.set(key,channel); result.channels.push(channel.name);
    }
    const panels=unit==='szka'?['intro','rules','application','inspections','complaints']:['intro','rules','application','alerts','reports'];
    for(const kind of panels) { await upsertPanel(channels.get(kind),client,unit,kind); result.panels.push(channels.get(kind).name); }
    await dbQuery(`INSERT INTO nexabot_belv_division_settings(guild_id,unit,applications_open) VALUES($1,$2,FALSE) ON CONFLICT(guild_id,unit) DO NOTHING`,[guild.id,unit]);
  }
  await guild.roles.fetch();
  const currentRankGroups=recognizedRankGroups(guild);
  const roleStyle=await styleRankRoles(currentRankGroups);
  await guild.roles.fetch();
  await cleanupObsoleteRoleDividers(guild);
  const dividerRoles={};
  for(const spec of DIVIDER_SPECS) dividerRoles[spec.key]=await ensureRoleDivider(guild,spec);
  await guild.roles.fetch();
  const refreshedBot=await guild.members.fetchMe();
  const rankGroups=recognizedRankGroups(guild),allRankRoles=Object.values(rankGroups).flat();
  result.rankRolesStyled=roleStyle.styled;
  result.rankStylesSkipped=roleStyle.skipped;
  const dividerIds=new Set(Object.values(dividerRoles).map(role=>role.id));
  const rankIds=new Set(allRankRoles.map(role=>role.id));
  let otherRoles=[...guild.roles.cache.values()].filter(role=>role.id!==guild.id&&!role.managed&&role.editable===true&&!rankIds.has(role.id)&&!dividerIds.has(role.id)).sort((a,b)=>b.position-a.position||norm(a.name).localeCompare(norm(b.name)));
  const skippedOtherRoles=[...guild.roles.cache.values()].filter(role=>role.id!==guild.id&&!role.managed&&role.editable!==true&&!rankIds.has(role.id)&&!dividerIds.has(role.id));
  let completeRoleOrder=roleLayoutSequence(rankGroups,dividerRoles,otherRoles).filter(role=>role?.editable===true);
  result.rankGroups=Object.fromEntries(Object.entries(rankGroups).map(([name,roles])=>[name,roles.length]));
  result.rankRolesTotal=allRankRoles.length;
  result.rankRolesSkipped=allRankRoles.filter(role=>role.editable!==true).map(role=>role.name);
  result.otherRolesMovedToBottom=otherRoles.length;
  result.otherRolesSkipped=skippedOtherRoles.map(role=>role.name);
  result.separatorRoles=Object.fromEntries(Object.entries(dividerRoles).map(([key,role])=>[key,{id:role.id,name:role.name}]));
  result.separatorRolesSkipped=Object.values(dividerRoles).filter(role=>role.editable!==true).map(role=>role.name);
  const roleGroupById=new Map([...Object.entries(rankGroups).flatMap(([group,roles])=>roles.map(role=>[role.id,group])),...Object.entries(dividerRoles).map(([key,role])=>[role.id,`divider:${key}`])]);
  result.roleInventory=[...guild.roles.cache.values()].filter(role=>role.id!==guild.id).sort((a,b)=>b.position-a.position).map(role=>({name:role.name,position:role.position,managed:Boolean(role.managed),editable:role.editable===true,color:role.hexColor,group:roleGroupById.get(role.id)||'other'}));
  if(!allRankRoles.some(role=>role.editable===true)||!completeRoleOrder.length) {
    result.ranksOrdered=false;
    result.rankOrderError='A rangok a NEXA legmagasabb rangja fölött vannak, ezért a bot nem rendezheti át őket.';
  } else if(roleSequenceIsOrdered(completeRoleOrder)) {
    result.ranksOrdered=result.rankRolesSkipped.length===0&&result.otherRolesSkipped.length===0&&result.separatorRolesSkipped.length===0;
  } else {
    const roleBlockTop=refreshedBot.roles.highest.position-1;
    const anchors=[...guild.roles.cache.values()].filter(role=>role.id!==guild.id&&role.editable!==true&&role.position<=roleBlockTop);
    let positionPlan=roleSequencePositionPlan(completeRoleOrder,roleBlockTop,anchors);
    if(!positionPlan) {
      positionPlan=roleSequencePositionPlan(completeRoleOrder,roleBlockTop,[]);
      if(positionPlan) result.rolePositionPlanUsesManagedRoleSlot=true;
    }
    while(!positionPlan) {
      const redundantSeparator=otherRoles.filter(role=>isRedundantSeparatorName(role.name)&&role.permissions.bitfield===0n&&(role.members?.size??0)===0).sort((a,b)=>a.position-b.position)[0];
      if(!redundantSeparator) break;
      await redundantSeparator.delete('NEXA: üres, jogosultság nélküli duplikált elválasztó eltávolítása a rangsor helyhiánya miatt');
      otherRoles=otherRoles.filter(role=>role.id!==redundantSeparator.id);
      await guild.roles.fetch();
      completeRoleOrder=roleLayoutSequence(rankGroups,dividerRoles,otherRoles).filter(role=>role?.editable===true);
      const refreshedAnchors=[...guild.roles.cache.values()].filter(role=>role.id!==guild.id&&role.editable!==true&&role.position<=roleBlockTop);
      positionPlan=roleSequencePositionPlan(completeRoleOrder,roleBlockTop,refreshedAnchors);
      result.redundantEmptySeparatorsRemoved=(result.redundantEmptySeparatorsRemoved||0)+1;
    }
    if(!positionPlan) {
      const capacity={roles:completeRoleOrder.length,topPosition:roleBlockTop,anchors:[...new Set(anchors.map(role=>Number(role.position)))],separators:otherRoles.filter(role=>isRedundantSeparatorName(role.name)).map(role=>({name:role.name,position:role.position,permissions:role.permissions.bitfield.toString(),members:role.members?.size??null}))};
      console.log('BELV role position capacity:',JSON.stringify(capacity));
      throw new Error(`A NEXA rangja alatt nincs elég biztonságos pozíció: ${completeRoleOrder.length} rendezendő szerep, felső pozíció ${roleBlockTop}, ${new Set(anchors.map(role=>Number(role.position))).size} fenntartott hely.`);
    }
    try {
      await guild.roles.setPositions(positionPlan);
      await guild.roles.fetch();
      result.otherRolesMovedToBottom=otherRoles.length;
      const verified=completeRoleOrder.map(role=>guild.roles.cache.get(role.id)).filter(Boolean);
      result.rankOrderPlanExact=verified.length===completeRoleOrder.length&&roleSequenceMatchesPlan(verified,positionPlan);
      result.ranksOrdered=result.rankRolesSkipped.length===0&&result.otherRolesSkipped.length===0&&result.separatorRolesSkipped.length===0&&verified.length===completeRoleOrder.length&&roleSequenceIsOrdered(verified);
      result.roleInventory=[...guild.roles.cache.values()].filter(role=>role.id!==guild.id).sort((a,b)=>b.position-a.position).map(role=>({name:role.name,position:role.position,managed:Boolean(role.managed),editable:role.editable===true,color:role.hexColor,group:roleGroupById.get(role.id)||'other'}));
      if(!result.ranksOrdered) result.rankOrderError='A Discord elfogadta a rendezést, de a visszaolvasott rangok sorrendje nem lett teljes.';
    }
    catch(error) { result.ranksOrdered=false; result.rankOrderError=String(error.message||error); await recordError(error,{command:'belv_division_role_order',guildId:guild.id}); }
  }
  await guild.roles.fetch();
  const memberSyncGroups=recognizedRankGroups(guild);
  const memberSyncDividers=Object.fromEntries(Object.entries(dividerRoles).map(([key,role])=>[key,guild.roles.cache.get(role.id)||role]));
  liveDividerSyncContext={guildId:guild.id,groups:memberSyncGroups,dividers:memberSyncDividers};
  try {
    const synced=await syncDividerRoleMembers(guild,memberSyncGroups,memberSyncDividers);
    result.separatorMembersUpdated=synced.updated;
    result.separatorRoleAssignmentsAdded=synced.added;
    result.separatorRoleAssignmentsRemoved=synced.removed;
  } catch(error) {
    result.separatorMemberSyncError=String(error.message||error);
    await recordError(error,{command:'belv_rank_divider_members',guildId:guild.id}).catch(()=>{});
  }
  const finalRoles=completeRoleOrder.map(role=>guild.roles.cache.get(role.id)).filter(Boolean);
  const finalRankRoles=allRankRoles.map(role=>guild.roles.cache.get(role.id)).filter(Boolean);
  const finalOtherRoles=otherRoles.map(role=>guild.roles.cache.get(role.id)).filter(Boolean);
  if(finalRankRoles.length) result.rankPositionRange=`${Math.max(...finalRankRoles.map(role=>role.position))}–${Math.min(...finalRankRoles.map(role=>role.position))}`;
  if(finalOtherRoles.length) result.otherRolePositionRange=`${Math.max(...finalOtherRoles.map(role=>role.position))}–${Math.min(...finalOtherRoles.map(role=>role.position))}`;
  result.roleOrderVerified=result.ranksOrdered&&roleSequenceIsOrdered(finalRoles);
  await recordAudit('belv_divisions_provision',{guildId:guild.id,metadata:result}).catch(()=>{});
  return result;
}
function hasMinimum(member,unit) { const r=memberBelvRank(member); return Boolean(r&&r.min>=1&&r.min<=UNITS[unit].minRank); }
function statusKey(unit) { return 'belv_division_'+unit; }
async function appState(guildId,unit) { const r=await dbQuery('SELECT applications_open FROM nexabot_belv_division_settings WHERE guild_id=$1 AND unit=$2',[guildId,unit]); return Boolean(r?.rows?.[0]?.applications_open); }
async function openTgf(guild,unit,open,actor) {
  if(!isLeader(actor,unit)) throw new Error('Ezt csak az alosztály vezetője, a BELV vezetősége vagy a szervertulajdonos kezelheti.');
  await ensureSchema();
  await dbQuery(`INSERT INTO nexabot_belv_division_settings(guild_id,unit,applications_open,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(guild_id,unit) DO UPDATE SET applications_open=EXCLUDED.applications_open,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,[guild.id,unit,open,actor.id]);
  await dbQuery('INSERT INTO nexabot_belv_division_log(guild_id,unit,actor_id,action) VALUES($1,$2,$3,$4)',[guild.id,unit,actor.id,open?'tgf_open':'tgf_close']);
}
function buildApplicationModal(unit) {
  const s=UNITS[unit],modal=new ModalBuilder().setCustomId(`belv_div:submit:${unit}`).setTitle(`${s.code} jelentkezési lap`);
  const fields=[new TextInputBuilder().setCustomId('roblox').setLabel(s.modalLabels[0]).setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true)];
  for(let i=1;i<5;i++) fields.push(new TextInputBuilder().setCustomId(`q${i}`).setLabel(s.modalLabels[i]).setStyle(TextInputStyle.Paragraph).setMaxLength(800).setRequired(true));
  for(const f of fields) modal.addComponents(new ActionRowBuilder().addComponents(f));
  return modal;
}
async function openApplication(interaction,unit) {
  const member=await interaction.guild.members.fetch(interaction.user.id);
  if(!await appState(interaction.guildId,unit)) return interaction.reply({content:'A jelentkezés jelenleg zárva van.',flags:MessageFlags.Ephemeral});
  if(!hasMinimum(member,unit)) return interaction.reply({content:`A jelentkezéshez legalább **${UNITS[unit].minLabel}** rendfokozat szükséges.`,flags:MessageFlags.Ephemeral});
  await interaction.showModal(buildApplicationModal(unit));
}
async function submitApplication(interaction,unit) {
  await ensureSchema(); const member=await interaction.guild.members.fetch(interaction.user.id);
  if(!await appState(interaction.guildId,unit)) return interaction.reply({content:'A jelentkezés közben lezárult. Kérd az alosztály vezetőségét, hogy nyissa meg újra.',flags:MessageFlags.Ephemeral});
  if(!hasMinimum(member,unit)) return interaction.reply({content:'A jelentkezés leadásakor már nem felelsz meg a minimális rendfokozatnak.',flags:MessageFlags.Ephemeral});
  const answers={roblox:interaction.fields.getTextInputValue('roblox').trim(),...Object.fromEntries([1,2,3,4].map(i=>[`q${i}`,interaction.fields.getTextInputValue(`q${i}`).trim()]))};
  const id=require('node:crypto').randomUUID();
  const result=await dbQuery(`INSERT INTO nexabot_belv_division_applications(id,guild_id,unit,applicant_id,answers) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT DO NOTHING RETURNING id`,[id,interaction.guildId,unit,interaction.user.id,JSON.stringify(answers)]);
  if(!result?.rowCount) return interaction.reply({content:'Már van függőben lévő jelentkezésed ennél az alosztálynál.',flags:MessageFlags.Ephemeral});
  const spec=UNITS[unit], reviewChannelId=await getResource(interaction.guildId,unit,'channel:leadership');
  const reviewChannel=interaction.guild.channels.cache.get(reviewChannelId);
  if(!reviewChannel) return interaction.reply({content:'A jelentkezést rögzítettem, de a vezetőségi csatorna nem érhető el. Értesíts egy vezetőt.',flags:MessageFlags.Ephemeral});
  const desc=spec.questions.map((q,i)=>`**${i+1}. ${q}**\n${answers[i===0?'roblox':`q${i}`]}`).join('\n\n');
  const e=new EmbedBuilder().setColor(spec.color).setTitle(`${spec.code} • Új jelentkezés`).setDescription(`Jelentkező: <@${interaction.user.id}>\nJelenlegi BELV-rang: ${memberBelvRank(member)?.rank||'ismeretlen'}\nÜgyazonosító: ${id}`).addFields(spec.questions.map((question,i)=>({name:`${i+1}. ${question}`.slice(0,256),value:answers[i===0?'roblox':`q${i}`].slice(0,1024)}))).setTimestamp();
  const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`belv_div:review:${unit}:interview:${id}`).setLabel('Szóbeli behívás').setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId(`belv_div:review:${unit}:accept:${id}`).setLabel('Elfogadás').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId(`belv_div:review:${unit}:reject:${id}`).setLabel('Elutasítás').setStyle(ButtonStyle.Danger));
  await reviewChannel.send({embeds:[e],components:[row]});
  await dbQuery('INSERT INTO nexabot_belv_division_log(guild_id,unit,actor_id,action,subject_id,details) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[interaction.guildId,unit,interaction.user.id,'application_submitted',id,JSON.stringify({roblox:answers.roblox})]);
  return interaction.reply({content:`✅ A ${spec.code} jelentkezésedet továbbítottam a vezetőségnek. Azonosító: ${id}.`,flags:MessageFlags.Ephemeral});
}
async function reviewApplication(interaction,unit,action,id) {
  await ensureSchema(); if(!isLeader(await interaction.guild.members.fetch(interaction.user.id),unit)) return interaction.reply({content:'Ehhez a művelethez alosztályi vezetői jogosultság kell.',flags:MessageFlags.Ephemeral});
  const appRes=await dbQuery('SELECT * FROM nexabot_belv_division_applications WHERE id=$1 AND guild_id=$2 AND unit=$3',[id,interaction.guildId,unit]);
  const app=appRes?.rows?.[0]; if(!app||!['pending','interview'].includes(app.status)) return interaction.reply({content:'A jelentkezés nem található, vagy már elbírálták.',flags:MessageFlags.Ephemeral});
  const next=action==='interview'?'interview':action==='accept'?'accepted':'rejected';
  await dbQuery('UPDATE nexabot_belv_division_applications SET status=$2,reviewer_id=$3,updated_at=NOW() WHERE id=$1',[id,next,interaction.user.id]);
  const applicant=await interaction.guild.members.fetch(app.applicant_id).catch(()=>null);
  let roleResult='';
  if(next==='accepted'&&applicant) {
    const shared=await getResource(interaction.guildId,unit,'role:6'), candidate=await getResource(interaction.guildId,unit,'role:5');
    try { await applicant.roles.add([shared,candidate].filter(Boolean),'NEXA alosztályi jelentkezés elfogadva'); roleResult=' A Jelölt és Állomány rang kiosztva.'; } catch(error) { roleResult=' A rangkiosztás sikertelen, vezetői ellenőrzés szükséges.'; await recordError(error,{command:'belv_division_role_assign',guildId:interaction.guildId,userId:app.applicant_id}); }
  }
  if(applicant) await applicant.send(`A ${UNITS[unit].code} jelentkezésed állapota: ${next==='interview'?'szóbeli felvételire behívva':next==='accepted'?'elfogadva':'elutasítva'}.${roleResult}`).catch(()=>{});
  await dbQuery('INSERT INTO nexabot_belv_division_log(guild_id,unit,actor_id,action,subject_id,details) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[interaction.guildId,unit,interaction.user.id,`application_${next}`,id,JSON.stringify({applicantId:app.applicant_id})]);
  const components=next==='interview'?[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`belv_div:review:${unit}:interview:${id}`).setLabel('Szóbeli behívva').setStyle(ButtonStyle.Secondary).setDisabled(true),new ButtonBuilder().setCustomId(`belv_div:review:${unit}:accept:${id}`).setLabel('Elfogadás').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId(`belv_div:review:${unit}:reject:${id}`).setLabel('Elutasítás').setStyle(ButtonStyle.Danger))]:[];
  await interaction.update({components,embeds:[EmbedBuilder.from(interaction.message.embeds[0]).setFooter({text:`Elbírálta: ${interaction.user.tag} • ${next}`})]});
}
const CASE_FORMS={
  inspection:{title:'SZKA frakció-ellenőrzési jelentés',channel:'channel:inspections',labels:['Érintett frakció','Helyszín / időpont','Ellenőrzés megállapításai','Bizonyítékok / hivatkozások']},
  complaint:{title:'SZKA panasz és vizsgálati kérelem',channel:'channel:complaints',labels:['Érintett személy / frakció','Esemény helye / ideje','Panasz és kért intézkedés','Bizonyítékok / hivatkozások']},
  alert:{title:'RIA rendkívüli riasztás',channel:'channel:alerts',labels:['Riasztás rövid címe','Helyszín / érintettek','Mi történt és milyen segítség kell?','Veszély / engedély / további információ']},
  'action-report':{title:'RIA intézkedési jelentés',channel:'channel:reports',labels:['Intézkedés megnevezése','Helyszín / időpont','Végrehajtás és eredmény','Felhatalmazás / bizonyítékok']}
};
function buildCaseModal(unit,kind) {
  const form=CASE_FORMS[kind];
  const modal=new ModalBuilder().setCustomId(`belv_div:case_submit:${unit}:${kind}`).setTitle(form.title.slice(0,45));
  form.labels.forEach((label,i)=>modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(`f${i}`).setLabel(label.slice(0,45)).setStyle(i<2?TextInputStyle.Short:TextInputStyle.Paragraph).setMaxLength(i<2?120:900).setRequired(true))));
  return modal;
}
async function openCaseForm(interaction,unit,kind) {
  const form=CASE_FORMS[kind];
  if(!form||((kind==='complaint')?unit!=='szka':(unit==='szka'?!['inspection'].includes(kind):!['alert','action-report'].includes(kind)))) return interaction.reply({content:'Ez az űrlap nem tartozik ehhez az alosztályhoz.',flags:MessageFlags.Ephemeral});
  const member=await interaction.guild.members.fetch(interaction.user.id);
  if(kind==='complaint') {
    if(!memberBelvRank(member)&&!isTopBelv(member)) return interaction.reply({content:'Panaszt csak a BELV állomány tagjai rögzíthetnek.',flags:MessageFlags.Ephemeral});
  } else if(!unitRoles(member,unit)&&!isTopBelv(member)) return interaction.reply({content:`Ezt az űrlapot csak a ${UNITS[unit].code} állománya használhatja.`,flags:MessageFlags.Ephemeral});
  return interaction.showModal(buildCaseModal(unit,kind));
}
async function submitCase(interaction,unit,kind) {
  const form=CASE_FORMS[kind],member=await interaction.guild.members.fetch(interaction.user.id);
  if(!form) return interaction.reply({content:'Ismeretlen űrlap.',flags:MessageFlags.Ephemeral});
  if(kind==='complaint'?!memberBelvRank(member)&&!isTopBelv(member):!unitRoles(member,unit)&&!isTopBelv(member)) return interaction.reply({content:'Nincs jogosultságod ehhez az űrlaphoz.',flags:MessageFlags.Ephemeral});
  await ensureSchema();
  const payload=Object.fromEntries(form.labels.map((label,i)=>[label,interaction.fields.getTextInputValue(`f${i}`).trim()]));
  const id=require('node:crypto').randomUUID();
  await dbQuery('INSERT INTO nexabot_belv_division_cases(id,guild_id,unit,kind,actor_id,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[id,interaction.guildId,unit,kind,interaction.user.id,JSON.stringify(payload)]);
  const channelId=await getResource(interaction.guildId,unit,form.channel),channel=interaction.guild.channels.cache.get(channelId);
  if(!channel?.isTextBased()) return interaction.reply({content:`A bejelentést rögzítettem (${id}), de a célcsatorna nem érhető el. Kérd a BELV vezetőségét a telepítés ellenőrzésére.`,flags:MessageFlags.Ephemeral});
  const embed=new EmbedBuilder().setColor(kind==='alert'?0xb42335:UNITS[unit].color).setTitle(`${form.title} • ${kind==='alert'?'AKTÍV RIASZTÁS':'ÚJ BEJEGYZÉS'}`).setDescription(`Beküldte: <@${interaction.user.id}>\nÜgyazonosító: \`${id}\``).addFields(form.labels.map((name,i)=>({name,value:(payload[name]||'—').slice(0,1024)}))).setTimestamp().setFooter({text:`NEXA • ${UNITS[unit].code} • Nyitott ügy`});
  const closeRow=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`belv_div:case_close:${unit}:${id}`).setLabel('Ügy lezárása').setEmoji('🔒').setStyle(ButtonStyle.Secondary));
  await channel.send({embeds:[embed],components:[closeRow]});
  await dbQuery('INSERT INTO nexabot_belv_division_log(guild_id,unit,actor_id,action,subject_id,details) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[interaction.guildId,unit,interaction.user.id,kind==='alert'?'emergency_alert':'case_created',id,JSON.stringify({kind,channelId})]);
  return interaction.reply({content:`✅ ${kind==='alert'?'A riasztást továbbítottam a RIA-nak.':'A bejegyzést továbbítottam az illetékes alosztálynak.'}\nÜgyazonosító: ${id}`,flags:MessageFlags.Ephemeral});
}
async function closeCase(interaction,unit,id) {
  const actor=await interaction.guild.members.fetch(interaction.user.id);
  if(!isLeader(actor,unit)) return interaction.reply({content:'Ügyet csak az illetékes alosztály vezetősége vagy a BELV vezetősége zárhat le.',flags:MessageFlags.Ephemeral});
  await ensureSchema();
  const result=await dbQuery("UPDATE nexabot_belv_division_cases SET status='closed',reviewer_id=$2,updated_at=NOW() WHERE id=$1 AND guild_id=$3 AND unit=$4 AND status='open' RETURNING actor_id,kind",[id,interaction.user.id,interaction.guildId,unit]);
  if(!result?.rowCount) return interaction.reply({content:'Az ügy már le van zárva, vagy nem található.',flags:MessageFlags.Ephemeral});
  await dbQuery('INSERT INTO nexabot_belv_division_log(guild_id,unit,actor_id,action,subject_id) VALUES($1,$2,$3,$4,$5)',[interaction.guildId,unit,interaction.user.id,'case_closed',id]);
  const embed=EmbedBuilder.from(interaction.message.embeds[0]).setFooter({text:`NEXA • ${UNITS[unit].code} • Lezárta: ${interaction.user.tag}`});
  await interaction.update({embeds:[embed],components:[]});
  const submitter=await interaction.guild.members.fetch(result.rows[0].actor_id).catch(()=>null);
  if(submitter) await submitter.send(`A ${UNITS[unit].code} ügyed lezárult. Ügyazonosító: ${id}`).catch(()=>{});
}
async function handleInteraction(interaction) {
  const id=String(interaction.customId||''); const parts=id.split(':');
  if(parts[0]!=='belv_div') return false;
  const [,action,unit,decision,appId]=parts;
  if(!UNITS[unit]) { if(interaction.isRepliable()) await interaction.reply({content:'Ismeretlen alosztály.',flags:MessageFlags.Ephemeral}); return true; }
  try {
    if(action==='apply'&&interaction.isButton()) return await openApplication(interaction,unit);
    if(action==='submit'&&interaction.isModalSubmit()) return await submitApplication(interaction,unit);
    if(action==='review'&&interaction.isButton()) return await reviewApplication(interaction,unit,decision,appId);
    if(action==='case'&&interaction.isButton()) return await openCaseForm(interaction,unit,decision);
    if(action==='case_submit'&&interaction.isModalSubmit()) return await submitCase(interaction,unit,decision);
    if(action==='case_close'&&interaction.isButton()) return await closeCase(interaction,unit,decision);
    return false;
  } catch(error) { await recordError(error,{command:'belv_division_interaction',guildId:interaction.guildId,userId:interaction.user?.id}); if(!interaction.replied&&!interaction.deferred) await interaction.reply({content:'Hiba történt a művelet közben: '+String(error.message||error).slice(0,500),flags:MessageFlags.Ephemeral}).catch(()=>{}); return true; }
}
async function history(interaction,unit) {
  await ensureSchema(); const r=await dbQuery(`SELECT id::text,applicant_id AS actor_id,status,'jelentkezés' AS kind,created_at FROM nexabot_belv_division_applications WHERE guild_id=$1 AND unit=$2 UNION ALL SELECT id::text,actor_id,status,kind,created_at FROM nexabot_belv_division_cases WHERE guild_id=$1 AND unit=$2 ORDER BY created_at DESC LIMIT 10`,[interaction.guildId,unit]);
  return r?.rows||[];
}
async function handleCommand(interaction) {
  if(!interaction.deferred&&!interaction.replied) await interaction.deferReply({flags:MessageFlags.Ephemeral});
  try {
    if(interaction.guildId!==BELV_GUILD_ID) throw new Error('A rendszer kizárólag a BELV Discord-szerveren használható.');
    const sub=interaction.options.getSubcommand();
    if(sub==='telepites') {
      const member=await interaction.guild.members.fetch(interaction.user.id);
      if(!(member.id===interaction.guild.ownerId||isBotOwner(member.id)||isTopBelv(member))) throw new Error('A telepítést a BELV főigazgatója, helyettese, szervertulajdonos vagy NEXA-owner indíthatja.');
      const result=await provision(interaction.guild,interaction.client);
      return interaction.editReply(`✅ A BELV SZKA és RIA telepítése kész.\nKategóriák: ${result.categories.length}/2\nRangok: ${result.roles.length||'a korábban elmentettek újrahasználva'}\nCsatornák: ${result.channels.length||'a korábban elmentettek újrahasználva'}\nPanelek: ${result.panels.length}.`);
    }
    if(sub==='ellenorzes') {
      if(!isBotOwner(interaction.user.id)&&interaction.user.id!==interaction.guild.ownerId&&!isTopBelv(await interaction.guild.members.fetch(interaction.user.id))) throw new Error('Az ellenőrzést a BELV vezetősége indíthatja.');
      await ensureSchema(); const lines=[];
      for(const [u,s] of Object.entries(UNITS)) { const cat=await getResource(interaction.guildId,u,'category'); const counts=await dbQuery('SELECT COUNT(*)::int AS n FROM nexabot_belv_division_resources WHERE guild_id=$1 AND unit=$2',[interaction.guildId,u]); lines.push(`**${s.code}:** kategória ${cat&&interaction.guild.channels.cache.has(cat)?'✅':'❌'} • mentett elemek ${counts?.rows?.[0]?.n||0}`); }
      return interaction.editReply(lines.join('\n')+'\nAz ellenőrzés nem módosított Discord-elemeket.');
    }
    const unit=interaction.options.getString('alosztaly');
    if(sub==='tgf') { const open=interaction.options.getString('allapot')==='open'; await openTgf(interaction.guild,unit,open,await interaction.guild.members.fetch(interaction.user.id)); return interaction.editReply(`✅ ${UNITS[unit].code} TGF ${open?'megnyitva':'lezárva'}.`); }
    if(sub==='elozmenyek') { const actor=await interaction.guild.members.fetch(interaction.user.id); if(!isLeader(actor,unit)) throw new Error('Az alosztály előzményeit csak az alosztály vezetősége láthatja.'); const rows=await history(interaction,unit); return interaction.editReply(rows.length?rows.map(r=>`• ${r.kind} • ${r.id} — <@${r.actor_id}> — ${r.status} — <t:${Math.floor(new Date(r.created_at).getTime()/1000)}:R>`).join('\n'):'Nincs alosztályi előzmény.'); }
    throw new Error('Ismeretlen művelet.');
  } catch(error) { await recordError(error,{command:'belv_alosztaly',guildId:interaction.guildId,userId:interaction.user.id}); return interaction.editReply('❌ '+String(error.message||error).slice(0,1800)); }
}
async function ensureOnStartup(client) {
  const guild=client.guilds.cache.get(BELV_GUILD_ID); if(!guild) return {skipped:'BELV guild unavailable'};
  try {
    const result=await provision(guild,client);
    if(!client.__nexaBelvDividerMemberListener) {
      client.on('guildMemberUpdate',(_oldMember,newMember)=>{
        if(newMember?.guild?.id!==BELV_GUILD_ID||!liveDividerSyncContext) return;
        syncDividerMember(newMember,liveDividerSyncContext).catch(error=>recordError(error,{command:'belv_rank_divider_member_update',guildId:newMember.guild.id,userId:newMember.id}).catch(()=>{}));
      });
      client.__nexaBelvDividerMemberListener=true;
    }
    console.log(`BELV szerephierarchia ellenőrzés kész: ${result.rankRolesTotal||0} felismert rang (${Object.entries(result.rankGroups||{}).map(([group,count])=>`${group}=${count}`).join(', ')}), ${result.rankRolesStyled||0} rang megjelenése frissült, ${result.separatorRoleAssignmentsAdded||0} csoportcímsor-rang kiosztva, ${result.otherRolesMovedToBottom||0} egyéb rang alul, ${result.ranksOrdered?'minden kezelhető szerep sorrendben':'nem teljes: '+(result.rankRolesSkipped?.length||0)+' rang és '+(result.otherRolesSkipped?.length||0)+' egyéb szerep kihagyva'}, fontos rangok ${result.rankPositionRange||'—'}. SZKA/RIA: ${result.categories.length} kategória, ${result.channels.length} csatorna, ${result.panels.length} panel.`);
    return result;
  }
  catch(error) { console.error('BELV SZKA/RIA automatikus telepítés/ellenőrzés nem teljesült:',error.message); await recordError(error,{command:'belv_divisions_startup',guildId:guild.id}).catch(()=>{}); return {error:error.message}; }
}
async function syncGuildCommand(guild) {
  if(!guild?.commands) return;
  const commands=await guild.commands.fetch();
  const existing=[...commands.values()].find(command=>command.name==='belv-alosztaly');
  if(guild.id===BELV_GUILD_ID) {
    const payload=buildCommand().toJSON();
    if(existing) await existing.edit(payload); else await guild.commands.create(payload);
  } else if(existing) await existing.delete();
}
function html(value) { return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function route(client,request,response,url,session,helpers,userCanManageGuild) {
  const match=url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/belv-alosztaly$/); if(!match) return false;
  const guild=client.guilds.cache.get(match[1]);
  if(!guild||guild.id!==BELV_GUILD_ID) { helpers.sendHtml(response,404,helpers.errorPage('BELV alosztályok','A BELV szerver nincs csatlakoztatva.',session)); return true; }
  const oauthGuild=session.guilds?.find(item=>item.id===guild.id)||{id:guild.id,permissions:'0'};
  if(!(await userCanManageGuild(session,oauthGuild,guild))) { helpers.sendHtml(response,403,helpers.errorPage('Nincs hozzáférésed','A BELV webes felületét csak a szerver kezelői nyithatják meg.',session)); return true; }
  const actor=await guild.members.fetch(session.user.id).catch(()=>null);
  if(!actor||(!isBotOwner(session.user.id)&&!isLeader(actor,'szka')&&!isLeader(actor,'ria'))) { helpers.sendHtml(response,403,helpers.errorPage('Vezetői hozzáférés szükséges','A BELV-alosztályi felületet a NEXA tulajdonosa, a BELV vezetősége vagy az érintett alosztály vezetője használhatja.',session)); return true; }
  if(request.method==='POST') {
    const form=await helpers.readBody(request);
    if(form.get('csrf')!==session.csrf) { helpers.sendHtml(response,403,helpers.errorPage('Lejárt munkamenet','Frissítsd az oldalt, majd próbáld újra.',session)); return true; }
    const unit=form.get('unit'),action=form.get('action');
    if(!UNITS[unit]||!['open','close'].includes(action)) { helpers.sendHtml(response,400,helpers.errorPage('Érvénytelen művelet','Válassz alosztályt és érvényes TGF-műveletet.',session)); return true; }
    try { await openTgf(guild,unit,action==='open',actor); return helpers.redirect(response,`/dashboard/guild/${guild.id}/belv-alosztaly?saved=1`); }
    catch(error) { helpers.sendHtml(response,400,helpers.errorPage('A TGF állapotát nem sikerült menteni',error.message,session)); return true; }
  }
  if(request.method!=='GET') { helpers.sendHtml(response,405,helpers.errorPage('Nem támogatott művelet','Használd az oldal kezelőfelületét.',session)); return true; }
  await ensureSchema();
  const cards=[];
  for(const [unit,s] of Object.entries(UNITS)) {
    const [state,counts,applications,caseCounts,recentCases,resources]=await Promise.all([
      appState(guild.id,unit),
      dbQuery('SELECT COUNT(*) FILTER(WHERE status IN (\'pending\',\'interview\'))::int AS pending,COUNT(*)::int AS total FROM nexabot_belv_division_applications WHERE guild_id=$1 AND unit=$2',[guild.id,unit]),
      dbQuery('SELECT applicant_id,status,created_at FROM nexabot_belv_division_applications WHERE guild_id=$1 AND unit=$2 ORDER BY created_at DESC LIMIT 8',[guild.id,unit]),
      dbQuery("SELECT COUNT(*) FILTER(WHERE status='open')::int AS open,COUNT(*)::int AS total FROM nexabot_belv_division_cases WHERE guild_id=$1 AND unit=$2",[guild.id,unit]),
      dbQuery('SELECT id,actor_id,kind,status,created_at FROM nexabot_belv_division_cases WHERE guild_id=$1 AND unit=$2 ORDER BY created_at DESC LIMIT 5',[guild.id,unit]),
      dbQuery('SELECT resource_key,resource_id FROM nexabot_belv_division_resources WHERE guild_id=$1 AND unit=$2 ORDER BY resource_key',[guild.id,unit])
    ]);
    const rows=applications?.rows||[], count=counts?.rows?.[0]||{pending:0,total:0};
    const caseCount=caseCounts?.rows?.[0]||{open:0,total:0}, caseRows=recentCases?.rows||[];
    const categoryId=resources?.rows?.find(r=>r.resource_key==='category')?.resource_id;
    const names=(resources?.rows||[]).filter(r=>r.resource_key.startsWith('channel:')).map(r=>{const c=guild.channels.cache.get(r.resource_id);return c?`<a href="https://discord.com/channels/${guild.id}/${c.id}">#${html(c.name)}</a>`:''}).filter(Boolean);
    cards.push(`<section class="card section" style="border-top:3px solid #${s.color.toString(16).padStart(6,'0')}"><div class="section-kicker">${html(s.code)} • ${html(s.title)}</div><h2>${html(s.motto)}</h2><p>${html(s.mission)}</p><div class="stats"><div class="stat"><div class="stat-value">${state?'Nyitva':'Zárva'}</div><div class="stat-label">JELENTKEZÉS</div></div><div class="stat"><div class="stat-value">${Number(count.pending||0)}</div><div class="stat-label">FÜGGŐ KÉRELEM</div></div><div class="stat"><div class="stat-value">${Number(count.total||0)}</div><div class="stat-label">ÖSSZES JELENTKEZÉS</div></div><div class="stat"><div class="stat-value">${Number(caseCount.open||0)} / ${Number(caseCount.total||0)}</div><div class="stat-label">NYITOTT / ÖSSZES ÜGY</div></div></div><div class="grid"><form method="post"><input type="hidden" name="csrf" value="${html(session.csrf)}"><input type="hidden" name="unit" value="${unit}"><button class="btn ${state?'danger':''}" name="action" value="${state?'close':'open'}" type="submit">${state?'TGF lezárása':'TGF megnyitása'}</button> <a class="btn secondary" href="https://discord.com/channels/${guild.id}/${html(categoryId||'')}">Kategória megnyitása</a></form></div><h3>Legutóbbi jelentkezések</h3>${rows.length?`<ul>${rows.map(r=>`<li>@${html(r.applicant_id)} — ${html(r.status)} — ${html(new Date(r.created_at).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'}))}</li>`).join('')}</ul>`:'<p class="muted">Még nincs jelentkezés.</p>'}<h3>Legutóbbi alosztályi ügyek</h3>${caseRows.length?`<ul>${caseRows.map(r=>`<li>${html(r.kind)} — ${html(r.status)} — <a href="https://discord.com/channels/${guild.id}/${html(resources?.rows?.find(x=>x.resource_key===`channel:${CASE_FORMS[r.kind]?.channel?.split(':')[1]}`)?.resource_id||'')}">megnyitás Discordon</a> — ${html(new Date(r.created_at).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'}))}</li>`).join('')}</ul>`:'<p class="muted">Még nincs rögzített ügy.</p>'}<details><summary>Csatornák (${names.length})</summary><p>${names.join(' · ')||'Nincs telepített csatorna.'}</p></details></section>`);
  }
  const content=`<div class="page-head"><div><div class="section-kicker">BELV • SZERVEZETI EGYSÉGEK</div><h1>Alosztályok kezelése</h1><p class="muted">SZKA és RIA állapot, TGF-jelentkezések és a telepített Discord-csatornák.</p></div></div>${url.searchParams.get('saved')==='1'?'<div class="notice">A TGF állapota elmentve.</div>':''}<div class="grid">${cards.join('')}</div>`;
  helpers.sendHtml(response,200,helpers.layout('BELV alosztályok',content,session,null,null,'belv-alosztaly'));
  return true;
}
module.exports={BELV_GUILD_ID,UNITS,SCHEMA,buildCommand,handleCommand,handleInteraction,ensureSchema,ensureOnStartup,syncGuildCommand,provision,divisionRolePositionPlan,completeRolePositionPlan,divisionRoleBlockIsOrdered,recognizedRankGroups,rankHierarchyIsOrdered,completeRoleHierarchyIsOrdered,roleLayoutSequence,roleSequencePositionPlan,roleSequenceIsOrdered,roleSequenceMatchesPlan,styledRankName,styleRankRoles,RANK_STYLE_COLORS,KIO_ROLE_ALIASES,DIVIDER_SPECS,isRedundantSeparatorName,desiredDividerRoleIds,classifyPrimaryBelvRole,memberBelvRank,hasMinimum,isTopBelv,isLeader,route};
