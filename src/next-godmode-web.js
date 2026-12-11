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
        case 'propose-edits':
          await godmode.propose(guild,actor,{prompt:body.get('prompt'),resourceIds:body.get('resourceIds') || '',
            accessRole:body.get('accessRole'),previousId:body.get('previousId'),consent:body.get('consent')==='true',requestKey:body.get('requestKey')});
          break;
        case 'propose-topic':
          await godmode.propose(guild,actor,{prompt:body.get('prompt'),channelId:body.get('channelId') || '',
            consent:body.get('consent')==='true',requestKey:body.get('requestKey')});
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
    const review=url.searchParams.get('audit')==='1'?await godmode.audit(guild,session.user.id):null;
    const en=session.language!=='hu';
    const t=(english,hungarian)=>en?english:hungarian;
    const health=review?`<dl>
      <dt>${t('Roles with Administrator','Adminisztrátori jogú rangok')}</dt>
      <dd>${esc(review.administratorCount)}${review.administrators.length?' · '+esc(review.administrators.join(', ')):''}</dd>
      <dt>${t('Duplicate role names','Ismétlődő rangnevek')}</dt><dd>${esc(review.duplicateRoles.join(', ')||'—')}</dd>
      <dt>${t('Visible text channels without a topic','Látható szöveges csatornák téma nélkül')}</dt><dd>${esc(review.topicMissing)}</dd>
      <dt>${t('Visible text channels the bot cannot edit','Látható szöveges csatornák szerkesztési jog nélkül')}</dt><dd>${esc(review.cannotManage)}</dd>
    </dl>`:'';
    const token=`<input type="hidden" name="csrf" value="${esc(session.csrf)}">`;
    const form=(action,id)=>`<form method="post" action="${base}" data-no-draft>${token}
      <input type="hidden" name="action" value="${action}"><input type="hidden" name="id" value="${esc(id)}">`;
    const statuses={proposed:t('Proposed','Tervezet'),applying:t('Applying','Folyamatban'),applied:t('Applied','Alkalmazva'),
      incomplete:t('Incomplete','Megszakadt'),undoing:t('Rolling back','Visszavonás alatt'),undone:t('Rolled back','Visszavonva'),
      partially_undone:t('Partly rolled back','Részben visszavonva')};
    const fields={name:t('Name','Név'),topic:t('Topic','Téma'),parent:t('Category','Kategória'),
      view:t('View channel','Csatorna megtekintése'),send:t('Send messages','Üzenetküldés'),connect:t('Connect','Csatlakozás')};
    const states={allow:t('Allow','Engedélyezés'),deny:t('Deny','Tiltás'),inherit:t('Inherit','Öröklés')};
    const format=(edit,value)=>esc(edit.field==='parent' && value==='none' ? t('No category','Kategórián kívül')
      : ['view','send','connect'].includes(edit.field)?states[value]:value||'—');
    const cards=rows.map(item=>{
      const edit=item.plan.topicEdit;
      const batch=item.plan.edits;
      const batchPreview=batch?.length?`<table><thead><tr><th>${t('Resource','Elem')}</th>
        <th>${t('Field','Beállítás')}</th><th>${t('Before','Előtte')}</th><th>${t('After','Utána')}</th></tr></thead><tbody>
        ${batch.map(change=>`<tr><th scope="row">${esc(change.name)} · ${esc(change.id)}${change.roleName ? ' · '+esc(change.roleName):''}</th>
          <td>${esc(fields[change.field])}</td><td>${format(change,change.beforeLabel||change.before)}</td><td>${format(change,change.afterLabel||change.after)}</td></tr>`).join('')}
        </tbody></table>`:'';

      const check=String(item.id)===selected&&checked?`<p>${edit||batch
        ? (checked.length ? t('The channel changed after the preview.','A csatorna az előnézet óta megváltozott.')
          : t('The channel matches the preview.','A csatorna egyezik az előnézettel.'))
        : (checked.length ? t('Name conflicts','Névütközések')+' · '+esc(checked.join(', '))
          : t('No name conflicts found','Nincs névütközés'))}</p>`:'';
      const topicPreview=edit?`<h3>#${esc(edit.name)}</h3><dl>
        <dt>${t('Current topic','Jelenlegi téma')}</dt><dd>${esc(edit.before || '—')}</dd>
        <dt>${t('Proposed topic','Javasolt téma')}</dt><dd>${esc(edit.after || '—')}</dd></dl>`:'';

      const apply=item.status==='proposed'&&item.fresh&&(!batch||batch.length)?`
        <p><a class="btn secondary" href="?check=${esc(item.id)}#plan-${esc(item.id)}">${t('Run preflight','Próbaüzem futtatása')}</a></p>
        ${check}${form('apply',item.id)}<label><input type="checkbox" name="approved" value="true" required>
        ${batch ? t('I approve the listed changes.','Jóváhagyom a felsorolt módosításokat.') : edit ? t('I approve changing this channel topic.','Jóváhagyom a csatornatéma módosítását.')
          : t('I approve creating these roles and channels.','Jóváhagyom ezeknek a rangoknak és csatornáknak a létrehozását.')}</label>
        <button class="btn" type="submit">${t('Apply plan','Terv alkalmazása')}</button></form>`:'';
      const undo=['applied','incomplete','partially_undone'].includes(item.status)&&item.resources.length?`
        <details><summary>${t('Rollback','Visszavonás')}</summary>${form('undo',item.id)}
        <label><input type="checkbox" name="approved" value="true" required>
        ${batch ? t('I approve restoring the previous values where the settings still match the plan.','Jóváhagyom az előző értékek visszaállítását, ahol a beállítások még egyeznek a tervvel.') : edit ? t('I approve restoring the previous topic.','Jóváhagyom a korábbi csatornatéma visszaállítását.')
          : t('I approve deleting the unchanged, empty resources that this plan created.','Jóváhagyom a terv által létrehozott üres és változatlan elemek törlését.')}</label>
        <button class="btn secondary" type="submit">${t('Roll back','Visszavonás')}</button></form></details>`:'';
      return `<section class="card section" id="plan-${esc(item.id)}"><h2>#${esc(item.id)} · ${esc(statuses[item.status]||item.status)}</h2>
      <p>${esc(item.plan.explanation)}</p>${item.plan.previousId?`<p>${t('Previous plan','Előző terv')} #${esc(item.plan.previousId)}</p>`:''}${topicPreview}${batchPreview}${edit||batch ? '' : `<p>${t('New roles without server permissions','Új rangok szerverjog nélkül')} · ${esc(item.plan.roles.join(', ')||'—')}</p>`}
      ${item.plan.categories.map(category=>`<details><summary>${esc(category.name)} · ${esc(category.audience||t('Public','Nyilvános'))}</summary>
        <ul>${category.channels.map(channel=>`<li>${esc(channel.name)} · ${esc(channel.type)}${channel.topic?' · '+esc(channel.topic):''}</li>`).join('')}</ul></details>`).join('')}
      ${edit||batch?'':`<p>${t('Recorded created resources','Naplózott létrehozott elemek')} · ${esc(item.resources.length)}</p>`}
      ${item.error?`<p class="notice warn">${t('The plan was interrupted. Check the changes in Discord.','A terv megszakadt. Ellenőrizd a változásokat a Discordon.')}</p>`:''}
      ${apply}${undo}</section>`;
    }).join('');
    sendHtml(response,200,layout('NEXA Godmode',`<div class="page-head"><div><h1>NEXA Godmode</h1>
      <p>${esc(guild.name)}</p></div><a class="btn secondary" href="/owner/architect/${guild.id}">OS Studio</a></div>
      <section class="card section"><h2>${t('Server checks','Szerverellenőrzés')}</h2>
      <a class="btn secondary" href="?audit=1">${t('Run checks','Ellenőrzés futtatása')}</a>${health}</section>
      <section class="card section">${form('propose','')}<input type="hidden" name="requestKey" value="${randomUUID()}">
      <label>${t('Describe the Discord structure','Írd le a Discord-szerver felépítését')}<textarea name="prompt" minlength="15" maxlength="2000" required></textarea></label>
      <label><input type="checkbox" name="consent" value="true" required>
      ${t('I approve sending the description to the configured AI provider.','Hozzájárulok a leírás továbbításához az AI-szolgáltatónak.')}</label>
      <button class="btn" type="submit">${t('Prepare structure','Szerverterv készítése')}</button></form></section>
      <section class="card section"><h2>${t('Edit a channel topic','Csatornatéma szerkesztése')}</h2>
      ${form('propose-topic','')}<input type="hidden" name="requestKey" value="${randomUUID()}">
      <label>${t('Text channel ID','Szöveges csatorna azonosítója')}
        <input name="channelId" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22" required>
      </label>
      <label>${t('Describe the topic you want','Írd le, milyen témát szeretnél')}
        <textarea name="prompt" minlength="15" maxlength="2000" required></textarea>
      </label>
      <label><input type="checkbox" name="consent" value="true" required>
        ${t('I approve sending the channel name and request to the configured AI provider.',
          'Hozzájárulok a csatornanév és a kérés továbbításához az AI-szolgáltatónak.')}
      </label><button class="btn" type="submit">${t('Preview topic','Téma előnézete')}</button></form></section>
      <section class="card section"><h2>${t('Edit selected server resources','Kijelölt szerverelemek szerkesztése')}</h2>
      ${form('propose-edits','')}<input type="hidden" name="requestKey" value="${randomUUID()}">
      <label>${t('Channel, category or role IDs (up to 8, one per line)','Csatorna-, kategória- vagy rangazonosítók (legfeljebb 8, soronként egy)')}
        <textarea name="resourceIds" maxlength="210" required></textarea>
      </label>
      <label>${t('Role ID for channel permissions (optional)','Rangazonosító a csatornajogosultságokhoz (opcionális)')}
        <input name="accessRole" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22">
      </label>
      ${rows.length?`<label>${t('Continue from an earlier plan (optional)','Korábbi terv folytatása (opcionális)')}
        <select name="previousId"><option value="">—</option>
          ${rows.map(item=>`<option value="${esc(item.id)}">#${esc(item.id)} · ${esc(item.plan.explanation.slice(0,80))}</option>`).join('')}
        </select></label>`:''}
      <label>${t('Describe the changes','Írd le a kért módosításokat')}
        <textarea name="prompt" minlength="15" maxlength="2000" required></textarea>
      </label>
      <label><input type="checkbox" name="consent" value="true" required>
        ${t('I approve sending the selected resource details, request and any selected prior plan summary to the configured AI provider.',
          'Hozzájárulok a kiválasztott elemek adatainak, a kérésnek és a kiválasztott korábbi terv összefoglalójának az AI-szolgáltatóhoz továbbításához.')}
      </label><button class="btn" type="submit">${t('Prepare change preview','Módosítások előnézete')}</button></form></section>${cards}`,session));
  } catch(error) {
    if(!error.status)await require('./telemetry').recordError(error,{guildId:guild.id,command:'godmode_web'});
    sendHtml(response,error.status||503,errorPage('NEXA Godmode',error.status?error.message:'A Godmode művelet jelenleg nem érhető el.',session));
  }
}

module.exports={route};
