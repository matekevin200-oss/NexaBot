'use strict';
const {PermissionFlagsBits:P}=require('discord.js');
const config=require('./config');
const {catalog,feature}=require('./launch-catalog');
const {esc,shell}=require('./launch-pages');
const gate=require('./launch-registry');

async function overview(session,guilds,errors) {
  if(!config.isBotOwner(session.user.id))return '';
  const hu=session.language==='hu',t=(a,b)=>hu?a:b;
  const data=await gate.board(session.user.id).catch(()=>null);
  const live=data?.rows.filter(v=>v.live&&feature(v.feature))||[];
  const last=data?.events[0];
  const issues=guilds.map(g=>{
    const warnings=[],bot=g.members?.me;
    if(g.available===false) warnings.push(t('Nem elérhető','Unavailable'));
    else if(bot?.permissions){
      if(!bot.permissions.has(P.SendMessages))warnings.push(t('Üzenetküldési jog hiányzik','Missing Send Messages'));
      if(config.moduleEnabled(g.id,'levels')&&config.getGuildConfig(g.id).community?.rewardRoles?.length&&!bot.permissions.has(P.ManageRoles))
        warnings.push(t('Rangkezelési jog hiányzik','Missing Manage Roles'));
    }
    const recent=errors.filter(e=>String(e.guild_id||e.guildId)===g.id && Date.now()-new Date(e.created_at||e.createdAt).getTime()<86400000).length;
    if(recent) warnings.push(recent+t(' friss hiba',' recent errors'));
    return {g,warnings};
  }).sort((a,b)=>b.warnings.length-a.warnings.length||b.g.memberCount-a.g.memberCount);
  const count=issues.filter(x=>x.warnings.length).length;
  return shell(`<div class="lc-overview">
    <section class="lc-panel lc-release">
      <div class="lc-kicker">NEXA　 /　 2027</div>
      <h2>${t('Kiadási központ','Release center')}</h2>
      ${data?`<div class="lc-scale">${catalog.map(f=>`<a href="/owner/launch/preview/${f.id}" style="--hue:${f.color}" class="${live.some(v=>v.feature===f.id)?'is-live':''}" title="${f.name}" aria-label="${f.name}">${f.name}</a>`).join('')}</div>
      <div class="lc-row"><b>${live.length} ${t('éles','live')}</b><span>${catalog.length-live.length} ${t('zárt','locked')}</span></div>`:
      `<p>${t('A kiadási állapot jelenleg nem olvasható.','Release status unavailable.')}</p>`}
      <p>${last?esc(feature(last.feature)?.name)+' · '+(last.live?t('Kiadva','Released'):t('Visszavonva','Withdrawn'))+' · '+esc(new Date(last.changed_at).toLocaleString(hu?'hu-HU':'en-GB',{timeZone:'Europe/Budapest'})):
        t('A nevére kattintva bármelyik funkciót kipróbálhatod.','Select any name to start a private preview.')}</p>
      <a class="button lc-solid" href="/owner/launch">${t('Összes kiadás','All releases')} →</a>
    </section>
    <section class="lc-panel">
      <div class="lc-kicker">${t('HÁLÓZAT　 /　 ELLENŐRZÉS','NETWORK　 /　 CHECKS')}</div>
      <div class="lc-row"><h2>${t('Szerverállapot','Server status')}</h2><span class="lc-status ${count?'lc-warn':'lc-on'}">${count} ${t('jelzett','flagged')}</span></div>
      <div class="lc-actions"><input type="search" data-server-find placeholder="${t('Név vagy szerverazonosító','Name or server ID')}" aria-label="${t('Szerverkereső','Search servers')}">
      <button type="button" data-flagged aria-pressed="false">${t('Csak jelzett','Flagged only')}</button></div>
      <div class="lc-servers">${issues.map(({g,warnings})=>`<a class="lc-row" data-server="${esc(g.id)}" data-issue="${warnings.length?'yes':'no'}" href="/dashboard/guild/${esc(g.id)}/control">
        <strong>${esc(g.name)}</strong><small>${esc(warnings.join(' · ')||t('Nincs jelzés','No flags'))} ↗</small></a>`).join('')}
        <p data-none ${issues.length?'hidden':''}>${t('Nincs találat.','No matches.')}</p></div>
      <small>${t('Elérhetőség, botjogok és a 8 legutóbbi hibából az elmúlt 24 órában rögzítettek.','Availability, bot permissions and the last 8 errors filtered to 24 hours.')}</small>
    </section></div>`);
}
module.exports={overview};
