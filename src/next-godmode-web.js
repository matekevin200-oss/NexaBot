const godmode=require('./next-godmode');
const {esc}=require('./platform-web');
const {randomUUID}=require('node:crypto');

async function route(guild,session,request,response,url,helpers) {
  const {sendHtml,readBody,redirect,errorPage,layout}=helpers;
  const base='/owner/architect/'+guild.id+'/godmode';
  try {
    let checked=null;
    if(request.method==='POST') {
      const body=await readBody(request);
      if(body.get('csrf')!==session.csrf) return sendHtml(response,403,errorPage('NEXA Godmode','Lejárt munkamenet.',session));
      const actor=session.user.id,id=body.get('id'),approved=body.get('approved')==='true';
      switch(body.get('action')) {
        case 'propose':
          await godmode.propose(guild,actor,{prompt:body.get('prompt'),consent:body.get('consent')==='true',requestKey:body.get('requestKey')});
          break;
        case 'apply':
          await godmode.apply(guild,actor,id,approved);
          break;
        case 'undo':
          await godmode.undo(guild,actor,id,approved);
          break;
        default: return sendHtml(response,400,errorPage('NEXA Godmode','Érvénytelen művelet.',session));
      }
      return redirect(response,base,null,303);
    }
    if(request.method!=='GET')return sendHtml(response,405,errorPage('NEXA Godmode','Nem támogatott művelet.',session));
    const selected=url.searchParams.get('check');
    if(selected) checked=await godmode.check(guild,session.user.id,selected);
    const rows=await godmode.list(guild,session.user.id);
    const en=session.language!=='hu';
    const t=(english,hungarian)=>en?english:hungarian;
    const token=`<input type="hidden" name="csrf" value="${esc(session.csrf)}">`;
    const form=(action,id)=>`<form method="post" action="${base}" data-no-draft>${token}
      <input type="hidden" name="action" value="${action}"><input type="hidden" name="id" value="${esc(id)}">`;
    const statuses={proposed:t('Proposed','Tervezet'),applying:t('Applying','Folyamatban'),applied:t('Applied','Alkalmazva'),
      incomplete:t('Incomplete','Megszakadt'),undoing:t('Rolling back','Visszavonás alatt'),undone:t('Rolled back','Visszavonva'),
      partially_undone:t('Partly rolled back','Részben visszavonva')};
    const cards=rows.map(item=>{
      const check=String(item.id)===selected&&checked?`<p>${checked.length?
        t('Name conflicts','Névütközések')+' · '+esc(checked.join(', ')):t('No name conflicts found','Nincs névütközés')}</p>`:'';
      const apply=item.status==='proposed'&&item.fresh?`
        <p><a class="btn secondary" href="?check=${esc(item.id)}#plan-${esc(item.id)}">${t('Run preflight','Próbaüzem futtatása')}</a></p>
        ${check}${form('apply',item.id)}<label><input type="checkbox" name="approved" value="true" required>
        ${t('I approve creating these roles and channels.','Jóváhagyom ezeknek a rangoknak és csatornáknak a létrehozását.')}</label>
        <button class="btn" type="submit">${t('Apply plan','Terv alkalmazása')}</button></form>`:'';
      const undo=['applied','incomplete','partially_undone'].includes(item.status)&&item.resources.length?`
        <details><summary>${t('Rollback','Visszavonás')}</summary>${form('undo',item.id)}
        <label><input type="checkbox" name="approved" value="true" required>
        ${t('I approve deleting the unchanged, empty resources that this plan created.','Jóváhagyom a terv által létrehozott üres és változatlan elemek törlését.')}</label>
        <button class="btn secondary" type="submit">${t('Roll back','Visszavonás')}</button></form></details>`:'';
      return `<section class="card section" id="plan-${esc(item.id)}"><h2>#${esc(item.id)} · ${esc(statuses[item.status]||item.status)}</h2>
      <p>${esc(item.plan.explanation)}</p><p>${t('New roles without server permissions','Új rangok szerverjog nélkül')} · ${esc(item.plan.roles.join(', ')||'—')}</p>
      ${item.plan.categories.map(category=>`<details><summary>${esc(category.name)} · ${esc(category.audience||t('Public','Nyilvános'))}</summary>
        <ul>${category.channels.map(channel=>`<li>${esc(channel.name)} · ${esc(channel.type)}${channel.topic?' · '+esc(channel.topic):''}</li>`).join('')}</ul></details>`).join('')}
      <p>${t('Recorded created resources','Naplózott létrehozott elemek')} · ${esc(item.resources.length)}</p>
      ${item.error?`<p class="notice warn">${t('The plan was interrupted. Check the created resources in Discord.','A terv megszakadt. Ellenőrizd a létrejött elemeket a Discordon.')}</p>`:''}
      ${apply}${undo}</section>`;
    }).join('');
    sendHtml(response,200,layout('NEXA Godmode',`<div class="page-head"><div><h1>NEXA Godmode</h1>
      <p>${esc(guild.name)}</p></div><a class="btn secondary" href="/owner/architect/${guild.id}">OS Studio</a></div>
      <section class="card section">${form('propose','')}<input type="hidden" name="requestKey" value="${randomUUID()}">
      <label>${t('Describe the Discord structure','Írd le a Discord-szerver felépítését')}<textarea name="prompt" minlength="15" maxlength="2000" required></textarea></label>
      <label><input type="checkbox" name="consent" value="true" required>
      ${t('I approve sending the description to the configured AI provider.','Hozzájárulok a leírás továbbításához az AI-szolgáltatónak.')}</label>
      <button class="btn" type="submit">${t('Prepare structure','Szerverterv készítése')}</button></form></section>${cards}`,session));
  } catch(error) {
    if(!error.status)await require('./telemetry').recordError(error,{guildId:guild.id,command:'godmode_web'});
    sendHtml(response,error.status||503,errorPage('NEXA Godmode',error.status?error.message:'A Godmode művelet jelenleg nem érhető el.',session));
  }
}

module.exports={route};
