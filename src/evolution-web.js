'use strict';
const fs=require('node:fs');
const {resolve}=require('node:path');
const core=require('./platform-core');
const config=require('./config');
const theme=require('./evolution-theme');
const {themeActions,guildHiddenFromUser,ownerCanSeeGuild}=require('./access-policy');
const esc=value=>String(value??'').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const translate=lang=>(en,hu)=>lang==='hu'?hu:en;
const asset=name=>fs.readFileSync(resolve('assets/nexa-evolution.'+name),'utf8');
const enabled=theme.enabled;
let styles;
const paths={
  n:'M3 20V4l18 16V4M3 4l18 16',
  arrow:'M4 12h16m-6-6 6 6-6 6', external:'M6 18 18 6M6 6h12v12',
  star:'m12 2 3 6.5 7 .9-5 5 1.2 7-6.2-3.3L5.8 21.4l1.2-7-5-5 7-.9Z',
  search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6',
  servers:'M3 4h18v6H3zM3 14h18v6H3zM6 7h1m-1 10h1',
  people:'M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 21a8 7 0 0 1 16 0M18 4q6 4 0 8m1 3q3 2 3 6',
  signal:'M2 12h5l3-9 4 18 3-9h5', power:'M12 2v10m-5-7a9 9 0 1 0 10 0',
  ticket:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zm12 2v1m0 3v2m0 3v1',
  shield:'M12 2 3 6v5q0 7 9 11 9-4 9-11V6zm-4 9 3 3 5-6',
  play:'M6 3l15 9-15 9Z'
};
const icon=id=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[id]}"/></svg>`;
const mark=`<svg viewBox="0 0 36 36" aria-hidden="true"><path fill="currentColor" d="M3 32V4h7l16 17V4h7v28h-7L10 15v17Z"/><path fill="#fff" opacity=".8" d="M3 4h7l16 17 7 11h-7L10 15Z"/></svg>`;
function stats(client) {
  const online=client.isReady?.()===true,settings=config.getOwnerSettings();
  const guilds=[...client.guilds.cache.values()].filter(g=>!guildHiddenFromUser(settings,g.id,null,g.ownerId));
  return {online,servers:online?guilds.length:null,
    members:online && guilds.every(g=>g.available!==false && Number.isInteger(g.memberCount))
      ?guilds.reduce((n,g)=>n+g.memberCount,0):null,
    latency:online && Number.isFinite(client.ws?.ping) && client.ws.ping>=0?Math.round(client.ws.ping):null};
}
function bridge(guildId='') {
  if(!enabled()) return '';
  return `<script defer src="/assets/nexa-evolution.js" data-legacy="1" data-guild="${esc(guildId)}"></script>`;
}
function page(lang,path,session,title,body) {
  const t=translate(lang), other=lang==='hu'?'en':'hu', active=theme.current()||theme.presets[0];
  const home=path==='/',picker=path==='/dashboard',login=path==='/login';
  const owner=session && config.isOwnerUser(session.user.id);
  const dashboard=session?'/dashboard':'/login';
  styles??=asset('css');
  return `<!doctype html><html lang="${lang}" style="--ink:${esc(active.background)};--mint:${esc(active.accent)}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · NEXA</title>
<style>${styles}</style><script src="/assets/nexa-evolution.js" defer></script></head>
<body class="n6" data-mode="off"><a href="#main" class="skip">${t('Skip to content','Ugrás a tartalomra')}</a>
<div class="progress"></div><header class="shell mast"><a class="brand" href="/">${mark}NEXA</a>
<nav>${home?`<a href="#demo">${t('Try it','Kipróbálás')}</a><a href="#updates">${t('Updates','Frissítések')}</a>`:''}
${owner?'<a href="/owner">Owner Center</a>':''}
${owner && themeActions(session.user.id).length && path!=='/owner/themes'?'<a href="/owner/themes">Theme Center</a>':''}
<a href="/commands">${t('Commands','Parancsok')}</a><a href="${esc(require('./support-hub').invite())}">Support ${icon('external')}</a></nav>
<div class="flex header-end">
<a href="/language?lang=${other}&amp;return=${encodeURIComponent(path)}" lang="${other}" aria-label="${other==='hu'?'Magyar':'English'}">${other.toUpperCase()}</a>
${login?'':`<a class="button small" href="${picker?'/profile':dashboard}">${picker?esc(session.user.global_name||session.user.username):session?t('Dashboard','Kezelőfelület'):t('Sign in','Belépés')} ${icon('arrow')}</a>`}</div></header>
<main id="main" class="shell">${body}</main>
<footer class="shell"><a class="brand" href="/">${mark}NEXA</a>
<a href="/privacy">${t('Privacy','Adatvédelem')}</a><a href="/terms">${t('Terms','Feltételek')}</a>
<a href="/tudaskozpont">${t('Help','Tudásközpont')}</a>${session?`<a href="/logout">${t('Sign out','Kilépés')}</a>`:''}
<label>${t('Effects','Effektek')} <select id="motion">
<option value="auto">${t('Automatic','Automatikus')}</option>
<option value="eco">${t('Power saver','Energiatakarékos')}</option>
<option value="off">${t('Off','Ki')}</option></select></label></footer></body></html>`;
}
function logo() {
  return `<div class="art" aria-hidden="true"><img src="/assets/nexa-start-mark.webp" alt="" width="1140" height="760"><div class="shine"></div><div class="effects"></div></div>`;
}
async function home(client,session,lang,promoted) {
  const t=translate(lang), data=stats(client);
  const num=n=>n==null?t('Unavailable','Nem elérhető'):n.toLocaleString(lang);
  const releases=await require('./next-releases').catalog().catch(()=>[]);
  const invite=config.inviteUrl();
  const promo=promoted.length?`<section class="block"><p class="label">${t('Featured servers','Kiemelt szerverek')}</p><div class="flex wrap">
    ${promoted.map(s=>`<a class="button" rel="noopener noreferrer" href="${esc(s.invite)}">${esc(s.name)} ${icon('external')}</a>`).join('')}</div></section>`:'';
  return page(lang,'/',session,t('Discord communities','Discord-közösségek'),`
    <section class="hero"><div><div class="label"><i class="dot" data-status data-online="${data.online}"></i><span id="status">${data.online?t('Online','Elérhető'):t('Offline','Nem elérhető')}</span> &nbsp; / &nbsp; DISCORD</div>
    <h1>${t('Your server, <br><em>in sync.</em>','A szervered,<br><em>összhangban.</em>')}</h1>
    <p>${t('Handle support tickets, moderate conversations and reward active members from one Discord dashboard.',
    'Kezeld a ticketeket, moderáld a beszélgetéseket és jutalmazd az aktív tagokat egyetlen felületen.')}</p>
    <div class="flex wrap">${process.env.CLIENT_ID?`<a class="button primary" href="${esc(invite)}">${t('Add to Discord','Bot meghívása')} ${icon('external')}</a>`:''}
    <a class="button" href="${session?'/dashboard':'/login'}">${t('Open dashboard','Kezelőfelület')} ${icon('arrow')}</a></div></div>${logo()}</section>
    <section class="metrics" aria-label="${t('Live statistics','Élő statisztikák')}">
    ${[['servers','servers',t('Servers','Szerverek')],['people','members',t('Server memberships','Szervertagságok')],['signal','latency',t('Gateway latency','Válaszidő')]].map(([glyph,key,label])=>
      `<div>${icon(glyph)}<div><span>${label}</span><strong id="${key}">${num(data[key])}${key==='latency' && data.latency!=null?' ms':''}</strong></div>${key==='latency'?'<svg id="trend" viewBox="0 0 160 42" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="2"/></svg>':''}</div>`).join('')}</section>
    <section class="block split" id="demo"><div><p class="label">${t('Interactive demo','Interaktív bemutató')}</p>
    <h2>${t('Try a ticket.','Próbálj ki egy ticketet.')}</h2><p>${t('Sample data only. Try the steps a member and a moderator take to resolve a request.',
    'Mintaadatokkal követheted végig, hogyan kér segítséget egy tag, és hogyan válaszol a moderátor.')}</p>
    <a class="text-link" href="/commands">${t('Explore commands','Parancsok megtekintése')} ${icon('arrow')}</a></div>
    <div class="demo"><div class="flex"><b># <span id="demo-channel">support</span></b><small>${t('Sample data','Mintaadatok')}</small></div><div class="mock">
    ${mark}<div><b>NEXA <small>APP</small></b><p id="demo-message" aria-live="polite">${t('How can we help?','Miben segíthetünk?')}</p>
    <button id="demo-go">${icon('ticket')} ${t('Open a ticket','Ticket nyitása')}</button></div></div></div></section>
    <section id="updates" class="block split"><div><p class="label">${t('Release log','Kiadási napló')}</p><h2>${t('Latest updates','Frissítések')}</h2>
      <a class="text-link" href="/changelog">${t('View all','Összes frissítés')} ${icon('arrow')}</a></div>
    <div>${releases.slice(0,3).map(item=>`<div class="release"><small>v${esc(item.version)}</small><b>${esc(lang==='en' && item.notes_en?.[0] || item.title)}</b></div>`).join('')||t('No public updates available.','Nincs elérhető nyilvános frissítés.')}</div></section>${promo}
    <section class="block flex wrap"><h2>${t('Free access','Ingyenes hozzáférés')}</h2><a class="button" href="/discover">${t('Explore servers','Szerverek felfedezése')} ${icon('arrow')}</a></section>`);
}
function login(lang) {
  const t=translate(lang);
  return page(lang,'/login',null,t('Sign in','Belépés'),`<section class="hero login"><div><p class="label">NEXA / DISCORD</p>
  <h1>${t('Choose your <em>server.</em>','Válassz <em>szervert.</em>')}</h1>
  <p>${t('Sign in on Discord to see which servers you can manage. NEXA requests your profile and server list.',
    'Jelentkezz be a Discordon. A NEXA a profilod és a szerverlistád alapján megmutatja, melyik szervert kezelheted.')}</p>
  <a class="button primary" href="/login?authorize=1">${t('Continue with Discord','Belépés Discorddal')} ${icon('external')}</a></div>${logo()}</section>`);
}
async function opened(userId,guildId) {
  return core.query(`INSERT INTO nexa6_server_preferences(user_id,guild_id,last_opened) VALUES($1,$2,now())
    ON CONFLICT(user_id,guild_id) DO UPDATE SET last_opened=excluded.last_opened`,[userId,guildId]);
}
async function preferences(userId) {
  return (await core.query('SELECT guild_id,favorite,last_opened FROM nexa6_server_preferences WHERE user_id=$1',[userId])).rows;
}
async function picker(client,session,guilds,search='') {
  const lang=session.language,t=translate(lang);
  const prefs=await preferences(session.user.id).catch(()=>null);
  const map=new Map((prefs||[]).map(row=>[row.guild_id,row]));
  const rows=guilds.map(({botGuild:g})=>{
    const row=map.get(g.id),img=g.iconURL?.({size:64}),name=esc(g.name);
    const online=client.isReady?.() && g.available!==false;
    return `<li data-server="${esc(g.id)}" data-time="${Number(row?.last_opened||0)}">
      <a href="/dashboard/guild/${esc(g.id)}/control">${img?`<img loading="lazy" src="${esc(img)}" alt="">`:`<span class="avatar">${esc(g.name.slice(0,1))}</span>`}
      <span class="grow"><b>${name}</b><small>${esc(g.id)}</small></span><span class="badge"><i class="dot" data-online="${!!online}"></i><span>${online?t('Online','Elérhető'):t('Unavailable','Nem elérhető')}</span></span>${icon('arrow')}</a>
      ${prefs?`<button data-star aria-pressed="${!!row?.favorite}" aria-label="${t('Favorite','Kedvenc')} · ${name}">${icon('star')}</button>`:''}</li>`;
  }).join('');
  return page(lang,'/dashboard',session,t('Servers','Szerverek'),`<section class="workspace" id="picker" data-csrf="${esc(session.csrf)}">
    <p class="label">${t('Dashboard','Kezelőfelület')} / DISCORD</p><h1>${t('Your servers','Szervereim')}</h1>
    <div class="toolbar"><div class="flex wrap"><button data-sort="all" aria-pressed="true">${t('All','Összes')}</button>
      ${prefs?`<button data-sort="favorite" aria-pressed="false">${t('Favorites','Kedvencek')}</button>
      <button data-sort="recent" aria-pressed="false">${t('Recent','Legutóbbiak')}</button>`:''}</div>
    <label class="search">${icon('search')}<input type="search" maxlength="100" aria-label="${t('Name or ID','Név vagy azonosító')}" placeholder="${t('Name or ID','Név vagy azonosító')}" value="${esc(String(search||'').slice(0,100))}"></label></div>
    <div id="notice" role="status">${prefs?'':t('Favorites unavailable.','A kedvencek nem érhetők el.')}</div>
    <ul class="servers">${rows}</ul><p id="empty" ${rows?'hidden':''}>${t('No matching servers.','Nincs találat.')}</p>
    </section>`);
}

function editor(session) {
  const lang=session.language,t=translate(lang),actor=session.user.id;
  const can=themeActions(actor),edit=can.includes('edit'),test=can.includes('test'),publish=can.includes('publish');
  const button=(action,en,hu,cls='')=>`<button type="button" class="${cls}" data-action="${action}">${t(en,hu)}</button>`;
  const field=(id,label,type='text',extra='')=>`<label>${label}<input type="${type}" name="${id}" ${extra}></label>`;
  return page(lang,'/owner/themes',session,'Theme Center',`<section class="workspace" id="studio" data-csrf="${esc(session.csrf)}">
    <p class="label"><a href="/owner">Owner Center</a> / NEXA</p>
    <div class="toolbar"><h1>Theme Center</h1><div class="badge"><i class="dot"></i><b id="active"></b></div></div>
    <div id="notice" role="status" aria-live="polite"></div>
    <div class="studio"><form id="edit" autocomplete="off"><fieldset id="ready" disabled>
    <div class="toolbar"><label class="grow">${t('Theme','Téma')}<select name="theme"></select></label>
    <small id="rev"></small></div>
    <fieldset ${edit?'':'disabled'}><div class="pair">${field('accent',t('Accent','Kiemelés'),'color')}${field('background',t('Background','Háttér'),'color')}</div>
    <label>${t('Effect','Effekt')}<select name="effect"></select></label>
    <label>${t('Intensity','Intenzitás')} <output></output><input type="range" min="0" max="100" name="intensity"></label>
    ${field('activity',t('Bot activity','Bot aktivitása'),'text','maxlength="100"')}
    ${edit?`<details class="artwork"><summary>${t('Brand assets','Arculati elemek')}</summary>
    <p class="hint">${t('PNG images or a WOFF2 font, up to 2 MB per file. Uploads are stored immediately. Avatar and banner are previews only.',
      'PNG-képek vagy WOFF2 betűtípus, fájlonként legfeljebb 2 MB. A feltöltést azonnal tároljuk. Az avatar és a banner csak az előnézetben látszik.')}</p>
    ${[['logo','Logo','Logó'],['background','Background','Háttér'],['avatar','Avatar','Avatar'],['banner','Banner','Banner'],['font','Font','Betűtípus']].map(([key,en,hu])=>
      `<div class="art-row"><label>${t(en,hu)}<input type="file" data-upload="${key}" accept="${key==='font'?'.woff2':'image/png'}"></label>
       <button class="small" type="button" data-clear="${key}" hidden>${t('Remove','Eltávolítás')}</button></div>`).join('')}</details>`:''}</fieldset>
    ${edit?`<div class="flex wrap">${button('save','Save draft','Piszkozat mentése','primary')}${button('copy','Copy to Custom','Másolás a Custom témába')}${button('reset','Reset draft','Piszkozat visszaállítása')}</div>`:''}
    </fieldset></form>
    <div><div class="toolbar"><span class="label">${t('Preview','Előnézet')}</span><div class="flex wrap">
    ${[['desktop','Web','Web'],['mobile','Mobile','Mobil'],['profile','Profile','Profil'],['ticket','Ticket','Ticket'],['stream','Stream','Stream']].map(([key,en,hu])=>
      `<button type="button" class="small" data-view="${key}" aria-pressed="${key==='desktop'}">${t(en,hu)}</button>`).join('')}</div></div>
    <div class="stage"><div id="preview" data-view="desktop"><div class="effects"></div>
    <div class="mock"><div class="symbol">${mark}</div><div><b>NEXA</b><p id="preview-text"></p><span id="preview-label"></span></div></div></div></div>
    <p class="hint">${t('Sample preview. Activation changes NEXA colors, web effects and bot activity. Server names and roles stay intact.',
      'Mintaelőnézet. Az aktiválás a NEXA színeit, a webes effekteket és a bot aktivitását módosítja. A szerverek nevei és rangjai megmaradnak.')}</p>
    </div></div>
    <form id="manage"><fieldset disabled id="controls">
    ${test?`<section class="block split"><div><h2>${t('Server trial','Szerverpróba')}</h2><p>${t('Apply the saved colors only to NEXA cards and registered panels on this server.',
    'A mentett színek csak a kiválasztott szerver NEXA-kártyáin és regisztrált paneljein jelennek meg.')}</p></div><div>
    <label>${t('Test server','Tesztszerver')}<select name="guild"></select></label><div class="flex wrap">${button('test','Apply trial','Próba indítása')}${button('untest','End trial','Próba befejezése')}</div></div></section>`:''}
    ${publish?`<section class="block split"><div><h2>${t('Global theme','Globális téma')}</h2>
      <p>${t('Scheduled themes replace the base temporarily. A manual override stays on until you resume the calendar.',
        'Az időzített témák átmenetileg felváltják az alaptémát. A kézi felülbírálás a naptár folytatásáig érvényes.')}</p>
      <small id="base"></small></div><div class="flex wrap">
      ${button('publish','Set global base','Globális alaptéma beállítása','primary')}
      ${button('manual','Override calendar','Naptár felülbírálása')+button('resume','Resume calendar','Naptár folytatása')}</div></section>
    <section class="block split"><div><h2>${t('Calendar','Naptár')}</h2><p>${t('All events share one local time zone. The end minute belongs to the next interval.','Az események közös helyi időzónát használnak. A záró perc már a következő időszaké.')}</p>
      <div id="slots"></div></div>
    <div>${field('start',t('Starts','Kezdés'),'datetime-local')}${field('end',t('Ends','Befejezés'),'datetime-local')}
    ${field('zone',t('Time zone','Időzóna'),'text','value="Europe/Budapest" maxlength="64"')}
    <label class="flex"><input type="checkbox" name="annual" value="1">${t('Repeat annually','Éves ismétlés')}</label>
    ${button('schedule','Schedule saved theme','Mentett téma időzítése')}</div></section>
    <section class="block split"><div><h2>${t('Panel sync','Panelszinkron')}</h2><p id="jobs"></p><div id="failures"></div>${button('retry','Retry failed edits','Hibás frissítések újrapróbálása')}</div>
      <div><h3>${t('Change history','Módosítások')}</h3><div id="history"></div>
      ${config.isBotOwner(actor)?button('restore','Restore original colors and clear trials and calendar','Eredeti színek visszaállítása, próbák és időzítések törlése'):''}</div></section>`:''}
    </fieldset></form>
    <dialog><form method="dialog"><h3 id="prompt"></h3><div class="flex"><button value="cancel">${t('Cancel','Mégse')}</button><button class="primary" value="ok">${t('Confirm','Megerősítés')}</button></div></form></dialog>
    </section>`);
}

async function route(client,request,response,url,session,h) {
  if (!enabled()) return false;
  const path=url.pathname;
  if (path.startsWith('/owner/themes/assets/') || path.startsWith('/evolution/assets/')) {
    try {return await require('./evolution-art').serve(request,response,url,session,h);}
    catch(error) {h.sendJson(response,error.status||503,{error:error.reason||'unavailable'});return true;}
  }
  if (!['/owner/themes','/owner/themes/state','/dashboard/favorites','/evolution/public'].includes(path)) return false;
  const actor=session?.user.id;
  try {
    if (path==='/evolution/public' && request.method==='GET') {
      h.sendJson(response,200,{stats:stats(client),theme:theme.current()});
      return true;
    }
    if (!actor) throw {status:401,reason:'session'};
    if (path==='/owner/themes' && request.method==='GET') {
      if(!themeActions(actor).length) throw {status:403,reason:'forbidden'};
      h.sendHtml(response,200,editor(session));return true;
    }
    if (request.method==='GET' && path==='/owner/themes/state') {
      h.sendJson(response,200,{...await theme.read(client,actor),primary:config.isBotOwner(actor)});return true;
    }
    if (path==='/dashboard/favorites' && request.method==='GET') {
      const byId=new Map((await preferences(actor)).map(p=>[p.guild_id,p]));
      const allowed=session.evolutionPicker||[],settings=config.getOwnerSettings();
      const ownerView=session.evolutionOwner || config.isOwnerUser(actor);
      h.sendJson(response,200,allowed.flatMap(id=>{
        const guild=client.guilds.cache.get(id);
        if (!guild || guildHiddenFromUser(settings,id,actor,guild.ownerId)) return [];
        if (ownerView && !ownerCanSeeGuild(actor,id,settings,guild.ownerId)) return [];
        const pref=byId.get(id);
        return [{id,favorite:!!pref?.favorite,time:Number(pref?.last_opened||0),online:client.isReady() && guild.available!==false}];
      }));
      return true;
    }
    if (request.method!=='POST' || !['/dashboard/favorites','/owner/themes'].includes(path)) throw {status:405};
    const form=await h.readBody(request);
    if (!session.csrf || form.get('csrf')!==session.csrf) throw {status:403,reason:'session'};
    if (path==='/dashboard/favorites') {
      const id=form.get('guild'),guild=client.guilds.cache.get(id),value=form.get('favorite');
      if(!guild || !['1','0'].includes(value) || !await h.userCanManageGuild(session,session.guilds.find(g=>g.id===id),guild))
        throw {status:403,reason:'forbidden'};
      await core.query(`INSERT INTO nexa6_server_preferences(user_id,guild_id,favorite) VALUES($1,$2,$3)
        ON CONFLICT(user_id,guild_id) DO UPDATE SET favorite=excluded.favorite`,[actor,id,value==='1']);
      h.sendJson(response,200,{favorite:value==='1'});
    } else {
      h.sendJson(response,200,{...await theme.change(client,actor,Object.fromEntries(form)),primary:config.isBotOwner(actor)});
    }
  } catch(error) {
    h.sendJson(response,error.status||503,{error:error.reason||'unavailable',field:error.field||''});
  }
  return true;
}
module.exports={enabled,bridge,route,login,home,picker,opened,stats,editor};
