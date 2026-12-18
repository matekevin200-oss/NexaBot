'use strict';

const {createHash} = require('node:crypto');
const {EmbedBuilder, Events, escapeMarkdown} = require('discord.js');
const {getGuildConfig, dashboardUrl} = require('./config');
const {query, fail} = require('./platform-core');
const {ticketResponse} = require('./next-analytics');
const power = require('./next-power');
const {recordError} = require('./telemetry');

const localHour = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Budapest',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
const day = date => date.toISOString().slice(0,10);

// Use the same calendar days as Analytics. Delivery time follows Budapest DST.
function period(now, offset = -1) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()+offset, 1));
  const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth()+1, 0));
  return {start:day(start), end:day(offset === 0 ? now : last)};
}

// Compare equal numbers of Mondays, Tuesdays etc. Omit today's unfinished day.
function weekdayPattern(rows, end) {
  const first=Date.parse(end)-27*86400000;
  const days=Array.from({length:7},()=>({total:0,observations:0}));
  for (const row of rows) {
    if (row.event!=='message'|| Date.parse(row.day)<first || row.day>end || Number(row.count)<=0) continue;
    const bucket=days[(new Date(row.day).getUTCDay()+6)%7];
    bucket.total+=Number(row.count);
    bucket.observations++;
  }
  const max=Math.max(...days.map(item=>item.total));
  const top=days.findIndex(item=>item.total===max);
  const confident=days[top].observations>=2 && days.filter(item=>item.total===max).length===1 &&
    days.reduce((sum,item)=>sum+item.observations,0)>=7;
  return {days,max,top:confident?top:null,end,start:day(new Date(first))};
}

async function summary(guildId, dates, preview=false) {
  const prior = period(new Date(dates.start));
  const [activity, tickets] = await Promise.all([
    query(`SELECT day::text, event, count FROM nexabot_activity_counts
      WHERE guild_id=$1 AND day BETWEEN $2::date AND $3::date AND event IN ('message','join','leave')
      ORDER BY day`,[guildId,prior.start,dates.end]),
    ticketResponse(guildId,dates)
  ]);
  const totals = {message:0,join:0,leave:0};
  let previous=0, peak=null;
  for (const row of activity.rows) {
    const count=Number(row.count);
    if (row.day<dates.start) {
      if (row.event==='message') previous+=count;
      continue;
    }
    totals[row.event]+=count;
    if (row.event==='message' && count>(peak?.count||0)) peak={day:row.day,count};
  }
  const pattern=weekdayPattern(activity.rows,preview?day(new Date(Date.parse(dates.end)-86400000)):dates.end);
  return {...dates,...totals,peak,previous,tickets,pattern};
}

function eventIdea(pattern,en) {
  if (pattern.top===null) return en?'There is no clear favourite yet.':'Még nincs elég adat egy egyértelmű ajánláshoz.';
  const name=(en?['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']:
    ['hétfőn','kedden','szerdán','csütörtökön','pénteken','szombaton','vasárnap'])[pattern.top];
  return en?`Try a ${name} event. This weekday had the most recorded messages over the last four weeks.`:
    `Az elmúlt négy hétben **${name}** érkezett a legtöbb üzenet. Próbáljatok ki ekkor egy közös játékot!`;
}

function weekdayChart(pattern,en,esc) {
  const names=en?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:['H','K','Sze','Cs','P','Szo','V'];
  return `<section class="nx-week"><h3>${en?'When should you host an event?':'Melyik napra szervezz programot?'}</h3>
    <p class="help">${en?'Messages by weekday':'Üzenetek a hét napjai szerint'} · ${pattern.start} – ${pattern.end} UTC</p>
    <div class="nx-plot">${pattern.days.map(({total},i)=>`<div class="${pattern.top===i?'nx-best':''}">
      <small>${total?Intl.NumberFormat(en?'en':'hu',{notation:total<10000?'standard':'compact',maximumFractionDigits:1}).format(total):'–'}</small>
      <i title="${total}" style="height:${total?Math.max(3,Math.round(total*64/pattern.max)):1}px"></i>
      <b>${names[i]}</b></div>`).join('')}</div>
    <p>${esc(eventIdea(pattern,en).replaceAll('**',''))}</p></section>`;
}

function describe(data, en, preview) {
  const t=(hu,english)=>en?english:hu;
  const number=n=>n.toLocaleString(en?'en-US':'hu-HU');
  const date=d=>new Date(d).toLocaleDateString(en?'en-GB':'hu-HU',{month:'short',day:'numeric',timeZone:'UTC'});
  const {message,join,leave,previous,peak,tickets}=data;
  const delta=previous ? Math.round((message/previous-1)*100) : null;
  const net=join-leave;
  const rows=[
    [t('Üzenetek','Messages'),number(message)],
    [t('Belépések / távozások','Joins / leaves'),number(join)+' / '+number(leave)+' ('+(net>0?'+':'')+number(net)+')'],
    [t('Új ticketek','Tickets created'),number(tickets.opened)],
    [t('Első válasz mediánja','Median first reply'),tickets.recorded
      ? (tickets.medianSeconds<60 ? number(tickets.medianSeconds)+' '+t('mp','s') : number(Math.round(tickets.medianSeconds/60))+' '+t('perc','min'))+' · '+tickets.recorded+'/'+tickets.opened
      : '—'],
    [t('Legaktívabb nap','Busiest day'),peak?date(peak.day)+' · '+number(peak.count)+t(' üzenet',' messages'):'—']
  ];
  if (!preview && delta!==null) rows.push([t('Üzenetek az előző hónaphoz képest','Messages vs previous month'),(delta>0?'+':'')+number(delta)+'%']);
  const tip=tickets.recorded>0 && tickets.medianSeconds>=3600
    ? t('Az első válaszra jellemzően legalább egy órát várnak. Jelöljetek ki egy ügyintézőt a beérkező ticketekre.','The median first reply took at least an hour. Assign a team member to triage incoming tickets.')
    : leave>join ? t('Többen távoztak, mint ahányan beléptek. Kérdezd meg az új tagokat, mit volt nehéz megtalálni.','More members left than joined. Ask new members what was hard to find.')
    : peak ? t('Nézd meg, mi indította be a beszélgetést a legaktívabb napon, és próbáljátok ki újra.','Check what sparked conversation on the busiest day and try it again.')
    : t('Nincs rögzített üzenet. Ellenőrizd a NEXA csatornajogait, majd indíts egy közösségi szavazást.','No messages recorded. Check channel visibility and try a community poll.');
  return {rows,tip};
}

function payload(guild,data,en) {
  const {rows,tip}=describe(data,en,false);
  const title=data.start.slice(0,7)+' · '+(en?'Monthly server report':'Havi szerverösszesítő');
  const url=dashboardUrl(guild.id)+'/next/analytics';
  const embed=new EmbedBuilder().setColor(0x7365ed).setTitle(title)
    .setAuthor({name:'NEXA · '+escapeMarkdown(guild.name).slice(0,220)})
    .setDescription(data.start+' – '+data.end+' · UTC')
    .addFields(...rows.map(([name,value])=>({name,value,inline:true})),
      {name:en?'One thing to try':'Ötlet a következő hónapra',value:tip})
    .setFooter({text:en?'Recorded events only · Missing data is possible':'Csak rögzített események · Az adatok hiányosak lehetnek'});
  if (data.pattern.top!==null) embed.addFields({name:en?'Community event':'Közös program',value:eventIdea(data.pattern,en)});
  if (/^https:\/\//.test(url)) embed.addFields({name:en?'Dashboard':'Kezelőfelület',
    value:'['+(en?'Analytics and monthly DM settings':'Statisztikák és a havi privát üzenet beállításai')+']('+url+')'});
  const nonce=createHash('sha256').update('monthly:'+guild.id+':'+data.start).digest('hex').slice(0,24);
  return {embeds:[embed],allowedMentions:{parse:[]},nonce,enforceNonce:true};
}

async function changePreference(guild,actor,enabled) {
  if (!actor || actor!==guild.ownerId) fail(403,'Only the server owner can change delivery / Csak a szerver tulajdonosa módosíthatja a küldést.');
  if (!['yes','no'].includes(enabled)) fail(400,'Invalid setting / Hibás beállítás.');
  await query(`INSERT INTO nexabot_monthly_settings(guild_id,first_month,muted_by) VALUES($1,$2,$3)
    ON CONFLICT(guild_id) DO UPDATE SET muted_by=EXCLUDED.muted_by`,
    [guild.id,period(new Date(),0).start,enabled==='yes'?null:actor]);
}

async function card(guild, session, esc, now=new Date()) {
  const en=session.language!=='hu', t=(hu,english)=>en?english:hu;
  const info=await summary(guild.id,period(now,0),true);
  const {rows,tip}=describe(info,en,true);
  let form='';
  if (guild.ownerId===session.user.id) {
    const setting=(await query(`SELECT muted_by FROM nexabot_monthly_settings WHERE guild_id=$1`,[guild.id])).rows[0];
    const off=setting?.muted_by===session.user.id;
    form=`<form method="post" class="n5-tools"><input type="hidden" name="csrf" value="${esc(session.csrf)}">
      <input type="hidden" name="action" value="monthly-report">
      <span>${t('Havi privát üzenet','Monthly direct message')} · <strong>${off?t('Kikapcsolva','Off'):t('Bekapcsolva','On')}</strong></span>
      <button class="btn secondary" name="enabled" value="${off?'yes':'no'}">${off?t('Bekapcsolás','Turn on'):t('Kikapcsolás','Turn off')}</button></form>
      <p class="help">${t('A lezárt hónap összesítőjét minden hónap első napján 9 órától küldjük Discordon, budapesti idő szerint.','The previous month’s report is sent via Discord on the first of each month from 09:00 Budapest time.')}</p>`;
  }
  return `<style>
    .nexa-v153 [data-next-view="analytics"] .n5-tabs{position:static!important}
    [data-next-view="analytics"] .n5-grid>.n5-card{min-width:0}
    [data-next-view="analytics"] .n5-bars{overflow-x:auto;max-width:100%}
    [data-monthly-report]::before{display:none}
    [data-monthly-report] dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(158px,100%),1fr));gap:10px}
    [data-monthly-report] dl>div{background:#122139;padding:12px;border:1px solid #304369;border-radius:12px;min-width:0}
    [data-monthly-report] dt{font-size:13px;line-height:1.3}
    [data-monthly-report] dd{margin:8px 0 0;font-size:17px;font-weight:700;color:#e8f2ff}
    [data-monthly-report] .nx-week{margin:18px 0;border-block:1px solid #304369;padding:14px 0}
    [data-monthly-report] .nx-week h3{margin:0 0 4px;font-size:17px}
    [data-monthly-report] .nx-week p{margin:4px 0 0;font-size:14px}
    [data-monthly-report] .nx-plot{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;align-items:end;margin:14px auto;max-width:680px;text-align:center;color:#bccce5;font-size:12px}
    [data-monthly-report] .nx-plot i{display:block;width:70%;margin:5px auto;border-radius:5px 5px 0 0;background:#897ff4}
    [data-monthly-report] .nx-plot .nx-best{color:#61e5ca}
    [data-monthly-report] .nx-plot .nx-best i{background:#48cfb5}
    @media(max-width:540px){[data-monthly-report] dl{grid-template-columns:repeat(2,minmax(0,1fr))}[data-monthly-report] dl>div:last-child{grid-column:1/-1}}
  </style><section class="card section" data-monthly-report>
    <div class="n5-eyebrow">NEXA · ${info.start} – ${info.end} UTC</div>
    <h2>${t('Így alakul a hónap','This month so far')}</h2>
    <dl>${rows.map(([name,value])=>`<div><dt class="muted">${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    ${weekdayChart(info.pattern,en,esc)}
    <p class="n5-banner">${esc(tip)}</p>
    <p class="help">${t('Az előnézet az aktuális hónap rögzített eseményeit mutatja. Az alábbi dátumszűrő a részletes statisztikákra vonatkozik.','This preview uses events recorded this month. The date filter below applies to the detailed statistics.')}</p>
    ${form}</section>`;
}

async function deliver(client, guild, dates, stopped) {
  const id=guild.id;
  const data=await summary(id,dates);
  // A transfer, an unavailable guild or a stale cache must never route a DM to a former owner.
  const current=await client.guilds.fetch({guild:id,force:true,cache:false,withCounts:false});
  if (current.id!==id || !current.ownerId || current.ownerId!==guild.ownerId || current.available===false) return;
  const owner=await current.fetchOwner({force:true});
  if (owner?.id!==current.ownerId || owner.user?.bot) return;
  const message=payload(guild,data,getGuildConfig(id).language!=='hu');
  const valid=()=>!stopped() && !power.isPaused() && client.isReady() && client.guilds.cache.get(id)===guild &&
    guild.available!==false && guild.ownerId===owner.id;
  if (!valid()) return;
  // Do not reclaim an ambiguous send, including after a worker crash. Only a
  // definite rate-limit rejection can be retried, with the same Discord nonce.
  const claim=await query(`INSERT INTO nexabot_monthly_reports AS r(guild_id,month_start,status)
    SELECT guild_id,$2::date,'sending' FROM nexabot_monthly_settings
    WHERE guild_id=$1 AND first_month<=$2::date AND muted_by IS DISTINCT FROM $3
    ON CONFLICT(guild_id,month_start) DO UPDATE SET status='sending',attempts=r.attempts+1,updated_at=NOW()
    WHERE r.status='retry' AND r.attempts<3 AND r.updated_at<NOW()-INTERVAL '15 minutes'
    RETURNING attempts`,[id,dates.start,owner.id]);
  if (!claim.rows.length) return;
  const finish=status=>query(`UPDATE nexabot_monthly_reports SET status=$3,updated_at=NOW()
    WHERE guild_id=$1 AND month_start=$2 AND status='sending'`,[id,dates.start,status]);
  if (!valid()) return finish('retry');
  try {
    await owner.send(message);
  } catch (error) {
    if ([50007,50278].includes(Number(error.code))) return finish('blocked');
    if (Number(error.status)===429 && claim.rows[0].attempts<3) return finish('retry');
    await finish('uncertain');
    throw error;
  }
  await finish('sent');
}

async function tick(client,now=new Date(),stopped=()=>false) {
  const active=()=>client.isReady() && !power.isPaused() && !stopped();
  if (!active()) return;
  const dates=period(now), current=period(now,0);
  const guilds=[...client.guilds.cache.values()].filter(g=>g.available!==false);
  if (!guilds.length) return;
  // Enrol on the first observation. Never send a historical batch on deployment.
  await query(`INSERT INTO nexabot_monthly_settings(guild_id,first_month)
    SELECT id,$2::date FROM unnest($1::text[]) id ON CONFLICT DO NOTHING`,[guilds.map(g=>g.id),current.start]);
  const local=Object.fromEntries(localHour.formatToParts(now).map(item=>[item.type,item.value]));
  if (local.day==='01' && Number(local.hour)<9) return;
  const ids=guilds.filter(g=>g.ownerId && (!g.joinedTimestamp || g.joinedTimestamp<Date.parse(current.start)));
  if (!ids.length) return;
  const due=await query(`SELECT s.guild_id FROM nexabot_monthly_settings s
    JOIN unnest($1::text[],$2::text[]) AS live(id,owner_id) ON s.guild_id=live.id
    LEFT JOIN nexabot_monthly_reports r ON s.guild_id=r.guild_id AND r.month_start=$3
    WHERE s.first_month<=$3 AND s.muted_by IS DISTINCT FROM live.owner_id AND
    (r.status IS NULL OR (r.status='retry' AND r.attempts<3 AND r.updated_at<NOW()-INTERVAL '15 minutes'))`,
    [ids.map(g=>g.id),ids.map(g=>g.ownerId),dates.start]);
  for (const row of due.rows) {
    if (!active()) break;
    const guild=ids.find(g=>g.id===row.guild_id);
    if (!guild || client.guilds.cache.get(guild.id)!==guild) continue;
    try { await deliver(client,guild,dates,stopped); }
    catch (error) { await recordError(error,{command:'monthly_owner_report',guildId:guild.id}).catch(()=>{}); }
  }
}

function start(client) {
  let stopped=false, busy=false;
  async function cycle() {
    if (busy || stopped) return;
    busy=true;
    try { await tick(client,new Date(),()=>stopped); }
    catch (error) { await recordError(error,{command:'monthly_report_worker'}).catch(()=>{}); }
    finally { busy=false; }
  }
  const timer=setInterval(cycle,5*60_000);
  timer.unref();
  if (client.isReady()) void cycle();
  else client.once(Events.ClientReady,cycle);
  return {stop(){stopped=true;clearInterval(timer);client.off(Events.ClientReady,cycle);}};
}

module.exports={start,tick,period,summary,describe,weekdayPattern,changePreference,card};
