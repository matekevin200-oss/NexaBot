'use strict';
const {randomUUID}=require('node:crypto');
const core=require('./platform-core');
const config=require('./config');
const {themeAccess,themeActions,ownerCanSeeGuild}=require('./access-policy');

const enabled=()=>process.env.NEXA_EVOLUTION_ENABLED==='1';
const presets=[
  ['original','NEXA Blue','#53caff','#030b21','lines'],
  ['christmas','Christmas','#8ff0b2','#092822','snow'],
  ['halloween','Halloween','#ffac54','#20162c','mist'],
  ['newyear','New Year','#f8d887','#16192e','sparks'],
  ['easter','Easter','#fbb9df','#26203a','bloom'],
  ['summer','Summer','#5eddf4','#08273b','waves'],
  ['winter','Winter','#a6dcff','#102844','aurora'],
  ['cyberpunk','Cyberpunk','#53f8ec','#20133d','neon'],
  ['midnight','Midnight','#b5c3e2','#0c1120','none'],
  ['anniversary','Anniversary','#f7d992','#231c32','sparks'],
  ['custom','Custom','#8aaefa','#12233b','lines']
].map(([key,name,accent,background,effect])=>({key,name,accent,background,effect,intensity:45,activity:''}));
const effects=[...new Set(presets.map(p=>p.effect))];
const empty=()=>({drafts:{},base:null,manual:null,calendar:[],tests:{}});
let cached={revision:-1,settings:empty()};
const formatters=new Map();
function bad(field,code='invalid',status=400){
  throw Object.assign(new Error(code),{status,field,reason:code});
}
function preset(key) {
  return presets.find(p=>p.key===key) || bad('theme');
}
function luminance(hex){
  const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
  return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
}
function parseStyle(input) {
  const {key,name}=preset(input.theme);
  for (const field of ['accent','background']) if(!/^#[a-f0-9]{6}$/i.test(input[field])) bad(field);
  const background=luminance(input.background);
  if (background>0.1) bad('background','dark');
  if ((luminance(input.accent)+0.05)/(background+0.05)<4.5) bad('accent','contrast');
  const intensity=Number(input.intensity);
  if (!Number.isInteger(intensity)||intensity<0||intensity>100) bad('intensity');
  if (!effects.includes(input.effect)) bad('effect');
  const activity=String(input.activity||'').trim();
  if (activity.length>100 || /[\u0000-\u001f@]/.test(activity)) bad('activity');
  return {key,name,accent:input.accent,background:input.background,effect:input.effect,intensity,activity};
}

function localMinute(at,zone) {
  if (!formatters.has(zone)) {
    if (!zone || zone.length>64) bad('zone');
    try {
      const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',
        day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
      if(formatters.size>100) formatters.clear();
      formatters.set(zone,fmt);
    } catch { bad('zone'); }
  }
  return formatters.get(zone).format(at).replace(' ','T');
}
function validDate(value,field) {
  if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value) || !Number.isFinite(Date.parse(value+'Z')) ||
      new Date(value+'Z').toISOString().slice(0,16)!==value) bad(field);
}
// All windows in a calendar use the same local clock. Start is inclusive,
// end is exclusive. An annual interval may cross New Year's Eve.
function interval(slot,year) {
  const first=Number(slot.start.slice(0,4));
  if (year<first || (!slot.annual && year!==first)) return null;
  const suffix=slot.start.slice(4), endSuffix=slot.end.slice(4);
  return [year+suffix,(year+Number(slot.end.slice(0,4))-first)+endSuffix];
}
function overlaps(a,b) {
  const year=Math.max(+a.start.slice(0,4),+b.start.slice(0,4));
  for (const i of [year-1,year,year+1]) for (const j of [year-1,year,year+1]) {
    const x=interval(a,i),y=interval(b,j);
    if (x && y && x[0]<y[1] && y[0]<x[1]) return true;
  }
  return false;
}
function schedule(input,theme,calendar) {
  const {start,end,zone}=input;
  validDate(start,'start');validDate(end,'end');
  localMinute(Date.now(),zone);
  const annual=input.annual==='1';
  if(end<=start || end>String(+start.slice(0,4)+1)+start.slice(4)) bad('end','period');
  if(annual && [start,end].some(v=>v.slice(5,10)==='02-29')) bad('annual','leap');
  if(calendar.length>=32) bad('start','limit');
  if(calendar.length && calendar[0].zone!==zone) bad('zone','sameZone');
  const entry={id:randomUUID(),theme,start,end,zone,annual};
  if(calendar.some(slot=>overlaps(entry,slot))) bad('start','conflict',409);
  return entry;
}
function resolve(settings,at=Date.now(),guildId=null) {
  if (guildId && settings.tests?.[guildId]) return settings.tests[guildId];
  if (settings.manual) return settings.manual;
  if (settings.calendar?.length) {
    const now=localMinute(at,settings.calendar[0].zone), year=+now.slice(0,4);
    for(const slot of settings.calendar) {
      for(const y of [year-1,year]) {
        const bounds=interval(slot,y);
        if (bounds && now>=bounds[0] && now<bounds[1]) return slot.theme;
      }
    }
  }
  return settings.base || null;
}
function current(guildId=null) {
  return enabled()?resolve(cached.settings,Date.now(),guildId):null;
}
// Old installations can have a Discord override. Give the web its own default
// without writing to that override, panel jobs, guild trials or the calendar.
function webTheme(settings=cached.settings) {
  if(settings.web===null)return resolve(settings)||presets[0];
  return settings.web||presets[0];
}
function remember(row) {
  const state={revision:row.revision,settings:{...empty(),...row.settings}};
  if (state.revision>=cached.revision) cached=state;
  return state;
}
async function refresh() {
  const row=(await core.query('SELECT revision,settings FROM nexa6_theme WHERE singleton')).rows[0];
  if (!row) bad('','unavailable',503);
  return remember(row);
}
function permissions(actor) {
  const rights=themeActions(actor);
  if (!enabled() || !rights.length) bad('','forbidden',403);
  return rights;
}
function testGuilds(client,actor) {
  const settings=config.getOwnerSettings();
  return [...client.guilds.cache.values()].filter(g=>g.available!==false && ownerCanSeeGuild(actor,g.id,settings,g.ownerId));
}
async function read(client,actor) {
  const rights=permissions(actor);
  const {revision,settings}=await refresh();
  const guilds=rights.includes('test')?testGuilds(client,actor).map(g=>({id:g.id,name:g.name,test:settings.tests[g.id]?.name})):[];
  let jobs=[],history=[],failures=[];
  if (rights.includes('publish')) {
    jobs=(await core.query('SELECT state,count(*)::int AS count FROM nexa6_panel_jobs GROUP BY state')).rows;
    const visible=testGuilds(client,actor).map(g=>g.id);
    if(visible.length) {
      const rows=(await core.query(`SELECT guild_id,channel_id,message_id,last_error
        FROM nexa6_panel_jobs WHERE state='failed' AND guild_id=ANY($1::text[])
        ORDER BY updated_at DESC LIMIT 20`,[visible])).rows;
      failures=rows.map(({guild_id,channel_id,message_id,last_error})=>{
        const guild=client.guilds.cache.get(guild_id);
        return {guild:guild?.name||guild_id,channel:guild?.channels.cache.get(channel_id)?.name||channel_id,
          message:message_id,error:last_error};
      });
    }
    history=(await core.query(`SELECT revision,operation,changed_at FROM nexa6_theme_history
      ORDER BY revision DESC LIMIT 10`)).rows;
  }
  return {revision,rights,guilds,jobs,failures,history,active:resolve(settings),manual:!!settings.manual,
    web:webTheme(settings),followsGlobal:settings.web===null,calendar:settings.calendar,base:settings.base,styles:presets.map(p=>settings.drafts[p.key]||p),presets,effects};
}
const rightsByAction={
  web:'publish',follow:'publish',save:'edit',copy:'edit',reset:'edit',test:'test',untest:'test',publish:'publish',manual:'publish',
  resume:'publish',schedule:'publish',remove:'publish',restore:'publish',rollback:'publish',retry:'publish'
};
async function change(client,actor,input) {
  const operation=input.action;
  if (!Object.hasOwn(rightsByAction,operation) || !permissions(actor).includes(rightsByAction[operation])) bad('','forbidden',403);
  const {revision,settings}=await refresh();
  if (String(revision)!==input.revision) bad('','stale',409);
  let next=structuredClone(settings);
  const base=preset(input.theme);
  // Publish a saved snapshot, never a draft pointer. Editors cannot mutate
  // a live theme, a trial, or a schedule through a subsequent save.
  const snapshot=settings.drafts[base.key]||base;
  switch (operation) {
    case 'save': {
      const updated=parseStyle(input);
      const artwork=await require('./evolution-art').references(input,snapshot.artwork);
      next.drafts[base.key]={...updated,artwork};
      break;
    }
    case 'copy': next.drafts.custom={...snapshot,key:'custom',name:'Custom'};break;
    case 'reset': delete next.drafts[base.key];break;
    case 'test':case 'untest':
      if (!testGuilds(client,actor).some(g=>g.id===input.guild)) bad('guild','forbidden',403);
      if (operation==='test') next.tests[input.guild]=snapshot;
      else delete next.tests[input.guild];
      break;
    case 'web': next.web=snapshot;break;
    case 'follow': next.web=null;break;
    case 'publish': next.base=snapshot;next.manual=null;next.web=null;break;
    case 'manual': next.manual=snapshot;next.web=null;break;
    case 'resume': next.manual=null;break;
    case 'schedule': next.calendar.push(schedule(input,snapshot,next.calendar));break;
    case 'remove':
      if (!next.calendar.some(slot=>slot.id===input.slot)) bad('slot');
      next.calendar=next.calendar.filter(slot=>slot.id!==input.slot);break;
    case 'restore':
      if(!config.isBotOwner(actor)) bad('','forbidden',403);
      next={...empty(),drafts:settings.drafts};break;
    case 'rollback': {
      if(!config.isBotOwner(actor)) bad('','forbidden',403);
      if (!/^[1-9]\d{0,8}$/.test(input.target)) bad('target');
      const old=(await core.query('SELECT previous FROM nexa6_theme_history WHERE revision=$1',[input.target])).rows[0];
      if(!old) bad('target');
      next={...empty(),...old.previous};break;
    }
  }
  if (!themeAccess(actor,rightsByAction[operation])) bad('','forbidden',403);
  const saved=await core.query(`WITH changed AS (
    UPDATE nexa6_theme SET revision=revision+1,settings=$1::jsonb
    WHERE singleton AND revision=$2 RETURNING revision,settings
  ), journal AS (
    INSERT INTO nexa6_theme_history(revision,actor_id,operation,previous)
    SELECT revision,$3,$4,$5::jsonb FROM changed
  ), audit AS (
    INSERT INTO nexabot_audit_logs(action,actor_id,metadata)
    SELECT 'evolution_theme_' || $4,$3,jsonb_build_object('revision',revision,'theme',$6::text,'guild',$7::text) FROM changed
  ), retried AS (
    UPDATE nexa6_panel_jobs SET state='pending',last_error=NULL,updated_at=now()
    WHERE $4='retry' AND state='failed' AND EXISTS (SELECT 1 FROM changed)
  ) SELECT * FROM changed`,[JSON.stringify(next),revision,actor,operation,JSON.stringify(settings),base.key,
    ['test','untest'].includes(operation)?input.guild:null]);
  if(!saved.rows.length) bad('','stale',409);
  remember(saved.rows[0]);
  return read(client,actor);
}
function start(client) {
  if (!enabled()) return;
  let busy=false;
  async function cycle(){
    if (busy || !client.isReady() || require('./next-power').isPaused()) return;
    busy=true;
    try {
      await refresh();
      await require('./evolution-panels').sync(client,cached.settings);
    } catch {
      console.warn('NEXA Evolution theme sync unavailable. Check the migration and database connection.');
    } finally {busy=false;}
  }
  void cycle();
  const timer=setInterval(cycle,15000);
  timer.unref();
  return timer;
}
module.exports={webTheme,enabled,presets,effects,schedule,resolve,current,refresh,read,change,start};
