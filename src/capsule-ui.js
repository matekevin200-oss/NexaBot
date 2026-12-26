'use strict';
const {SlashCommandBuilder,MessageFlags,escapeMarkdown}=require('discord.js');
const {esc}=require('./platform-web');
const {CapsuleError,store,options,newYear}=require('./time-capsule');
const config=require('./config');
const actions=require('./rate-limit').createWindowLimiter({limit:12,windowMs:60000});
const path='/idokapszula';
const terms=['newyear','week','month','hundred'];
const kind=hu=>(a,b)=>hu?a:b;
function buildCommand(){
  return new SlashCommandBuilder().setName('idokapszula')
    .setDescription('Privát leveleid megnyitása. Új levélhez válassz időpontot.').setDMPermission(false)
    .addStringOption(o=>o.setName('mikor').setDescription('Mikor nyíljon ki az új leveled?').addChoices(
      ...terms.map((value,i)=>({name:['Újév éjfélkor','7 nap múlva','30 nap múlva','100 nap múlva'][i],value,
        name_localizations:{'en-US':['New Year at midnight','In 7 days','In 30 days','In 100 days'][i],
          'en-GB':['New Year at midnight','In 7 days','In 30 days','In 100 days'][i]}}))));
}
function errorText(e,hu) {
  const t=kind(hu);
  if(e instanceof CapsuleError)return t(e.hu,e.message);
  if(e.status===403)return t('Nincs hozzáférésed az időkapszulához.','You cannot access the time capsule.');
  return t('A művelet nem sikerült. Próbáld újra később.','Unable to complete the request. Try again later.');
}
const privatePayload={flags:MessageFlags.Ephemeral,allowedMentions:{parse:[]}};
async function handle(i) {
  const hu=require('./i18n').localeFor(i.guildId)==='hu',t=kind(hu),uid=i.user.id;
  const slash=i.isChatInputCommand(),when=slash?i.options.getString('mikor'):null;
  if(!slash || !when)await i.deferReply({flags:MessageFlags.Ephemeral});
  try {
    await require('./platform-moderation').commandAccess({guild:i.guild,guildId:i.guildId,user:i.user,commandName:'idokapszula'});
    if(when && terms.includes(when)){
      const now=Date.now();
      return await i.showModal({custom_id:'capsule:write:'+when+':'+uid+':'+newYear(now),title:t('Levél a jövőbe','Letter to the future'),
        components:[{type:1,components:[{type:4,custom_id:'letter',style:2,required:true,min_length:1,max_length:750,
          label:options(hu,now)[when],placeholder:t('Mit szeretnél felidézni? Ne írj jelszót vagy titkot.','What should you remember? Leave out secrets.') }]}]});
    }
    const [,action,id,owner,expected]=String(i.customId||'').split(':');
    if(!slash && uid!==owner)throw new CapsuleError(403,'Ezt csak a szerző használhatja.','Only the author can do that.');
    const reply=payload=>i.editReply({...payload,allowedMentions:{parse:[]}});
    const stamp=at=>'<t:'+Math.floor(new Date(at).getTime()/1000)+':F>';
    if(action==='write' && i.isModalSubmit()){
      const saved=await store.save(uid,id,i.fields.getTextInputValue('letter'),expected);
      return reply({content:t('Leveled lezárva. Megnyithatod ekkor','Your letter is sealed. Opens')+' '+stamp(saved.opens_at)+'. '+t('Megtalálod az `/idokapszula` paranccsal.','Use `/time-capsule` to find it.')});
    }
    if(action==='read' && i.isButton()){
      const text=await store.open(uid,id);
      return reply({embeds:[{title:t('Levél a múltból','Letter from the past'),color:0x5dcaff,
        description:escapeMarkdown(text).replace(/</g,'‹').replace(/@/g,'＠')}]});
    }
    if(!slash)throw new CapsuleError(400,'Érvénytelen művelet.','Invalid action.');
    const list=await store.list(uid),buttons=[];
    const lines=list.map((item,n)=>{
      if(item.ready)buttons.push({type:2,style:1,custom_id:'capsule:read:'+item.id+':'+uid,label:t('Megnyitás','Open')+' #'+(n+1)});
      return (item.ready?'✉️':'🔒')+' **#'+(n+1)+'**  '+stamp(item.opens_at);
    });
    const target=new URL(path,config.dashboardUrl());
    if(target.protocol==='https:')buttons.push({type:2,style:5,url:target.href,label:t('Leveleim a weben','My letters online')});
    return reply({embeds:[{title:t('NEXA  /  Időkapszula','NEXA  /  Time capsule'),color:0x409aff,
      description:[...lines,t('Írj magadnak az `/idokapszula` paranccsal, és válaszd ki a `mikor` mezőt. A levél a nyitás után 30 napig érhető el.',
        'Use `/time-capsule` with the `when` option to write to yourself. Letters expire 30 days after unlocking.')].join('\n\n')}],
      components:buttons.length?[{type:1,components:buttons}]:[]});
  }catch(e){
    const content=errorText(e,hu);
    if(i.deferred)return i.editReply({content,allowedMentions:{parse:[]}});
    if(!i.replied)return i.reply({...privatePayload,content});
  }
}

function render(session,rows,view={}) {
  const hu=session.language==='hu',t=kind(hu);
  const date=v=>new Intl.DateTimeFormat(hu?'hu-HU':'en-GB',{timeZone:'Europe/Budapest',dateStyle:'long',timeStyle:'short'}).format(new Date(v));
  const form=(action,id='')=>`<form method="post" action="${path}"><input type="hidden" name="action" value="${action}"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><input type="hidden" name="id" value="${esc(id)}">`;
  const action=(op,id,text)=>form(op,id)+`<button type="submit">${text}</button></form>`;
  const now=Date.now();
  const compose=rows.length<3?`${form('write')}
    <input type="hidden" name="expected" value="${newYear(now)}">
    <label>${t('Üzenet magadnak','Message to yourself')}
      <textarea name="letter" rows="6" required maxlength="750" autocomplete="off" placeholder="${t('Mi az, amire most büszke vagy?','What are you proud of today?')}"></textarea></label>
    <label>${t('Mikor nyíljon ki?','When should it open?')}<select name="when">${Object.entries(options(hu,now)).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
    <p>${t('Legfeljebb 750 karakter. Ne írj jelszót vagy más érzékeny adatot. Lezárás után a levelet csak törölheted a megnyitásig.',
      'Up to 750 characters. Leave out passwords and sensitive information. Once sealed you can only delete it until it opens.')}</p>
    <button class="primary" type="submit">${t('Levél lezárása','Seal letter')}  ↗</button></form>`:
    `<p>${t('Mindhárom hely foglalt. Új levélhez szabadíts fel egy helyet.','All three slots are full. Delete a letter to free up space.')}</p>`;
  const letters=rows.map((entry,i)=>`<article>
    <strong>${entry.ready?'✉':'🔒'}　${t('Levél','Letter')} 0${i+1}</strong>
    <p>${entry.ready?t('Megnyitható','Ready to open'):t('Megnyílik','Opens')} · ${date(entry.opens_at)}</p>
    ${view.id===entry.id&&view.letter?`<blockquote>${esc(view.letter)}</blockquote>`:''}
    ${view.confirm===entry.id?`<p>${t('Végleg törlöd ezt a levelet?','Permanently delete this letter?')}</p>
    <div class="cp-row">${action('delete',entry.id,t('Végleges törlés','Delete permanently'))}<a href="${path}">${t('Mégse','Cancel')}</a></div>`:
      `<div class="cp-row">${entry.ready?action('read',entry.id,t('Megnyitás','Open')):''}${action('confirm',entry.id,t('Törlés','Delete'))}</div>`}
    </article>`).join('');
  return `<style>
    .capsules{max-width:1060px;margin:36px auto 60px}.capsules .cp-lead{font-size:clamp(34px,6vw,68px);line-height:1.04;letter-spacing:-.05em;margin:10px 0 16px}
    .cp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(345px,100%),1fr));gap:18px;margin:30px 0}
    .cp-pane{min-width:0;background:linear-gradient(145deg,#10264a,#08132c 70%);padding:clamp(18px,3vw,30px);border:1px solid #264674;border-radius:22px}
    .capsules p{font-size:15px;line-height:1.6;color:#b1c8e6;margin:12px 0 20px}
    .capsules .cp-pane h2{color:#f0f7ff;margin:0 0 20px;font-size:23px}
    .cp-pane article{padding:18px 0;border-top:1px solid #294361}
    .cp-pane textarea,.cp-pane select{resize:vertical;display:block;width:100%;margin:8px 0 18px;font:inherit;border:1px solid #42658e;border-radius:12px;color:#eef6ff;background:#06132b;padding:12px}
    .cp-pane blockquote{margin:12px 0 20px;padding:12px 16px;white-space:pre-wrap;overflow-wrap:anywhere;border-left:3px solid #8ae5ff;background:#06132b;color:#eff8ff}
    .cp-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.capsules .cp-info{color:#95e4ff}
  </style><section class="capsules"><div class="label">NEXA　 /　 ${t('IDŐKAPSZULA','TIME CAPSULE')}</div>
    <h1 class="cp-lead">${t('Levél a jövőbe','Letter to the future')}</h1>
    <p>${t('A leveleidet a saját Discord-fiókoddal nyithatod meg. Az időpontok budapesti idő szerint jelennek meg.',
      'Open your letters with your own Discord account. Times are shown in Budapest time.')}</p>
    ${view.notice?`<p class="cp-info" role="status">${esc(view.notice)}</p>`:''}
    <div class="cp-grid"><section class="cp-pane"><h2>${t('Új levél','New letter')}</h2>${compose}</section>
    <section class="cp-pane"><h2>${t('Leveleim','My letters')}　${rows.length} / 3</h2>${letters||`<p>${t('Még nincs elmentett leveled.','No saved letters yet.')}</p>`}
    <p>${t('A nyitás után 30 napig olvasható. A bot nem küld automatikus üzenetet.','Available for 30 days after unlocking. No automated messages.')}</p>
    <a class="text-link" href="${path}">${t('Lista frissítése','Refresh list')} ↻</a></section></div></section>`;
}
async function route(request,response,url,session,h){
  const t=kind(session?.language==='hu'), uid=session?.user.id;
  if(!uid)return h.redirect(response,'/login?returnTo='+encodeURIComponent(path));
  const state=config.getOwnerSettings();
  const fail=(status,text)=>h.sendHtml(response,status,h.errorPage('NEXA',text,session));
  if(!config.isOwnerUser(uid)&&(state.maintenance||state.blacklistedUsers.includes(uid)))return fail(403,t('Nincs hozzáférés.','Access denied.'));
  const view={};
  try {
    if(request.method==='POST'){
      const form=await h.readBody(request);
      if(!session.csrf || form.get('csrf')!==session.csrf)return fail(403,t('Lejárt űrlap.','Expired form.'));
      if(!actions.consume(uid).allowed)return fail(429,t('Próbáld újra egy perc múlva.','Try again in one minute.'));
      const id=form.get('id'), action=form.get('action');
      if(action==='write'){
        await store.save(uid,form.get('when'),form.get('letter'),form.get('expected'));
        return h.redirect(response,path+'?saved=1',null,303);
      }
      if(!/^[a-f0-9]{24}$/.test(id||''))return fail(400,t('Érvénytelen levél.','Invalid letter.'));
      if(action==='read'){view.letter=await store.open(uid,id);view.id=id;}
      else if(action==='confirm')view.confirm=id;
      else if(action==='delete'){
        await store.remove(uid,id);
        return h.redirect(response,path+'?deleted=1',null,303);
      }else return fail(400,t('Hibás művelet.','Invalid action.'));
    } else if(request.method!=='GET')return fail(405,'GET / POST');
    if(url.searchParams.has('saved'))view.notice=t('Leveledet lezártam.','Your letter is sealed.');
    if(url.searchParams.has('deleted'))view.notice=t('A leveled törölve.','Letter deleted.');
    const rows=await store.list(uid);
    return h.sendHtml(response,200,require('./evolution-web').page(session.language,path,session,t('Időkapszula','Time capsule'),render(session,rows,view)));
  } catch(e){return fail(e instanceof CapsuleError?e.status:503,errorText(e,session.language==='hu'));}
}
module.exports={buildCommand,handle,route,render,path};
