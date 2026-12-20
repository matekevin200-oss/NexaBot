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
  menu:'M3 6h18M3 12h18M3 18h18',
  list:'M4 5h16M4 12h16M4 19h12',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  music:'M9 17V5l12-2v12M9 17a3 3 0 1 1-3-3h3m12 1a3 3 0 1 1-3-3h3',
  speaker:'M3 9h5l12-5v16L8 15H3zM6 16l2 5h3l-2-5',
  sliders:'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  person:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0',
  bell:'M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zM10 21h4',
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
let workspaceStyles;
function navIcon(key){
  return icon(({control:'sliders',music:'music',announcements:'speaker',analytics:'signal',
    dashboard:'servers',owner:'shield','owner-access':'people','owner-servers':'servers',
    'owner-audit':'list','owner-activity':'signal','owner-diagnostics':'signal',
    'owner-support':'ticket','owner-partner':'people','owner-membership':'servers',
    'owner-operations':'sliders','owner-releases':'speaker','owner-system':'power'})[key]||'grid');
}
function reference(lang,kind,title,description,actions){
  const t=translate(lang);
  const heading=title.startsWith('NEXA ')?`NEXA <em>${esc(title.slice(5))}</em>`:esc(title);
  const label={commands:t('Command library','Parancstár'),guide:t('Help center','Súgó'),
    platform:t('Platform','Platform')}[kind]||t('Legal','Jogi információk');
  return `<section class="hero n6-intro"><div><div class="label"><a href="/">NEXA</a> / ${label}</div>
    <h1>${heading}</h1><p>${esc(description)}</p>
    <div class="flex wrap">${actions}</div></div>${logo()}</section>`;
}
function commandList(lang,groups){
  const t=translate(lang),label=t('Search commands','Parancs keresése');
  return `<section class="nexa-command-groups" aria-label="${t('Command groups','Parancscsoportok')}">
    <div class="n6-lookup"><label class="search">${icon('search')}<input data-command-search type="search" autocomplete="off"
      placeholder="${label}" aria-label="${label}"></label><output data-command-count aria-live="polite"></output></div>
    ${groups}<p data-no-commands hidden>${t('No matching commands.','Nincs ilyen parancs.')}</p></section>`;
}
function settingSearch(lang){
  const t=translate(lang),label=t('Find a setting','Beállítás keresése');
  return `<div class="n6-lookup n6-setting-search" hidden>
    <label class="search">${icon('search')}<input type="search" id="find-setting" autocomplete="off"
      placeholder="${label}" aria-label="${label}"></label>
    <output for="find-setting" data-setting-count aria-live="polite"></output></div>`;
}
function surface({title,content,session,lang,path,activePage,tools,guildName,ownerView,isGuildSettingsPage,parts,partner,brandLogo,productName,branding}){
  const t=translate(lang),name=ownerView?'Owner Center':guildName||t('Workspace','Munkaterület');
  const label=ownerView?'NEXA':t('Discord server','Discord-szerver');
  const search=t('Find a page','Oldal keresése');
  const sidebar=tools?`<aside id="workspace-navigation" class="sidebar" aria-label="${t('Workspace navigation','Munkaterület menü')}">
    <div class="n6-context">${brandLogo?`<img src="${esc(brandLogo)}" alt="" referrerpolicy="no-referrer">`:icon(ownerView?'shield':'servers')}
      <div><small>${label}</small><strong>${esc(name)}</strong></div>
      <button class="n6-close-menu" type="button" aria-label="${t('Close menu','Menü bezárása')}">×</button></div>
    ${tools}
    <div class="side-label">${t('Account','Fiók')}</div>
    <a class="side-link" href="/profile">${icon('person')}${t('Profile','Profil')}</a>
    <a class="side-link" href="/notifications">${icon('bell')}${t('Notifications','Értesítések')}</a>
    <a class="side-link" href="/helpdesk">${icon('ticket')}${t('Helpdesk','Ügyfélszolgálat')}</a>
    ${ownerView?'':`<a class="side-link" href="/dashboard">${icon('servers')}${t('Switch server','Szerverváltás')}</a>`}
    <div class="n6-mobile-nav"></div>
  </aside>`:'';
  const heading=/<h1(?:\s|>)/i.test(content)?'':`<div class="n6-title"><span class="label">${esc(name)}</span><h1>${esc(title)}</h1></div>`;
  const brandTitle=branding && productName!=='NexaBot Control Center'?esc(productName):'';
  const brand=brandTitle?`<div class="n6-server-label">${brandTitle}</div>`:'';
  const body=`${sidebar}<div class="n6-content workspace-content nexa-v153 ${ownerView?'owner-mode':''} ${isGuildSettingsPage?'nexa-settings-page':''} page-${esc(activePage)}">
    ${brand}${heading}${content}</div>`;
  const after=`<dialog id="n5-palette" aria-label="${search}"><div class="n5-tools"><h2>${search}</h2>
    <button type="button" aria-label="${t('Close','Bezárás')}" data-n5-search-close>×</button></div>
    <input type="search" aria-label="${search}"><div class="n5-search-results" data-search-results></div></dialog>
    <script src="/assets/nexa-dashboard.js?v=n6-workspace" defer></script>
    <script src="/assets/nexa-next.js?v=n6-workspace" defer></script>`;
  const simple=['commands','guide','terms','privacy','platform'].includes(activePage);
  const moduleCSS=simple?'':`@scope (.n6-content) {
    ${parts.base}
    ${parts.profile}
    ${require('./next-ui').style().replace(/<\/?style>/g,'')}
    ${content.includes('os-studio')?parts.studio:''}
  }
  ${content.includes('data-widget-container')?parts.widgets:''}`;
  workspaceStyles??=fs.readFileSync(resolve('assets/nexa-workspace.css'),'utf8');
  return page(lang,path,session,title,body,{sidebar:!!sidebar,after,partner,css:workspaceStyles+moduleCSS});
}
function page(lang,path,session,title,body,surface=null) {
  const t=translate(lang), other=lang==='hu'?'en':'hu', active=theme.current()||theme.presets[0];
  const home=!surface && path==='/',picker=!surface && path==='/dashboard',login=!surface && path==='/login';
  const owner=session && config.isOwnerUser(session.user.id);
  const dashboard=session?'/dashboard':'/login';
  styles??=asset('css');
  const current=link=>link===path?' aria-current="page"':'';
  const menu=surface?.sidebar?`<button class="sidebar-toggle" type="button" data-sidebar-toggle aria-controls="workspace-navigation"
    aria-expanded="false" aria-label="${t('Menu','Menü')}">${icon('menu')}</button>`:'';
  const account=session?`<a class="n6-account" href="/profile" title="${esc(session.user.global_name||session.user.username)}"
    aria-label="${t('Profile','Profil')}">${icon('person')}</a>`:'';
  return `<!doctype html><html lang="${lang}" style="--ink:${esc(active.background)};--mint:${esc(active.accent)}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="${esc(active.background)}"><title>${esc(title)} · NEXA</title>
<style>${styles}${surface?.css||''}</style><script src="/assets/nexa-evolution.js?v=site2" defer></script></head>
<body class="n6${surface?' n6-site':''}${surface?.sidebar?' n6-console':''}" data-mode="off"${session?` data-session-user="${esc(session.user.id)}"`:''}>
<a href="#main" class="skip">${t('Skip to content','Ugrás a tartalomra')}</a>
<div class="progress"></div><header class="shell mast"><div class="flex">${menu}<a class="brand" href="/">${mark}NEXA</a></div>
<nav aria-label="${t('Main navigation','Fő navigáció')}">${home?`<a href="#demo">${t('Try it','Kipróbálás')}</a><a href="#updates">${t('Updates','Frissítések')}</a>`:''}
${owner?`<a href="/owner"${path==='/owner'||path.startsWith('/owner?')?' aria-current="page"':''}>Owner Center</a>`:''}
${owner && themeActions(session.user.id).length && path!=='/owner/themes'?'<a href="/owner/themes">Theme Center</a>':''}
<a href="/commands"${current('/commands')}>${t('Commands','Parancsok')}</a>
${!home?`<a href="/tudaskozpont"${current('/tudaskozpont')}>${t('Guides','Tudásközpont')}</a>`:''}
<a href="${esc(require('./support-hub').invite())}">Support ${icon('external')}</a></nav>
<div class="flex header-end">
${surface && session?`<button class="n6-find" data-n5-search-open aria-label="${t('Search','Keresés')}" title="Ctrl + K">${icon('search')}</button>`:''}
${session && !picker?account:''}
<a href="/language?lang=${other}&amp;return=${encodeURIComponent(path)}" lang="${other}" aria-label="${other==='hu'?'Magyar':'English'}">${other.toUpperCase()}</a>
${login?'':`<a class="button small" href="${picker?'/profile':dashboard}">${picker?esc(session.user.global_name||session.user.username):session?t('Dashboard','Kezelőfelület'):t('Sign in','Belépés')} ${icon('arrow')}</a>`}</div></header>
<main id="main" class="shell">${body}</main>
<footer class="shell"><a class="brand" href="/">${mark}NEXA</a>
<a href="/privacy">${t('Privacy','Adatvédelem')}</a><a href="/terms">${t('Terms','Feltételek')}</a>
<a href="/tudaskozpont">${t('Help','Tudásközpont')}</a>${session?`<a href="/logout">${t('Sign out','Kilépés')}</a>`:''}
<label>${t('Effects','Effektek')} <select id="motion">
<option value="auto">${t('Automatic','Automatikus')}</option>
<option value="eco">${t('Power saver','Energiatakarékos')}</option>
<option value="off">${t('Off','Ki')}</option></select></label>
<div class="n6-links"><a href="/platform">Platform</a><a href="/changelog">${t('Updates','Frissítések')}</a>
<a href="/discover">NEXA Discover</a><a href="/network/events">${t('Events','Események')}</a>
${surface?.partner?`<a href="${esc(surface.partner)}" rel="noopener noreferrer">Gaming Community ${icon('external')}</a>`:''}
${session?`<a href="/notifications">${t('Notifications','Értesítések')}</a><a href="/helpdesk">${t('Helpdesk','Ügyfélszolgálat')}</a>`:''}
</div></footer>${surface?.after||''}</body></html>`;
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
module.exports={enabled,surface,navIcon,reference,commandList,settingSearch,route,login,home,picker,opened,stats,editor};
