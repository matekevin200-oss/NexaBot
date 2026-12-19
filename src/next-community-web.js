const crypto=require('node:crypto'),core=require('./platform-core'),community=require('./next-community'),esc=require('./platform-web').esc;
const t=(s,a,b)=>s.language==='hu'?b:a;
const form=(s,a)=>`<form method="post"><input type="hidden" name="csrf" value="${esc(s.csrf)}"><input type="hidden" name="requestKey" value="${crypto.randomUUID()}"><input type="hidden" name="action" value="${a}">`;
const input=(name,label,type='text',required=true)=>`<label>${esc(label)}<input name="${name}" type="${type}" ${required?'required':''}></label>`;
const button=label=>`<button class="btn" type="submit">${esc(label)}</button>`;
async function workspace(guild,s,view){if(view==='events'){const rows=await community.events(guild,s.user.id,true);return`<section class="card section"><h2>NEXA Event Hub</h2><a class="btn secondary" href="/community/${guild.id}">${t(s,'Open member portal','Tagi felület megnyitása')}</a><p>${t(s,'Events are also created as Discord scheduled events. Dates use UTC. Web and /nexa events share signups and the waitlist. Discord interest is tracked separately.','Az esemény Discord tervezett eseményként is létrejön. Az időpont UTC. A web és a /nexa esemeny közös létszámot és várólistát használ. A Discord saját érdeklődőlistája külön működik.')}</p>${form(s,'event-create')}${input('title',t(s,'Title','Cím'))}${input('description',t(s,'Description','Leírás'))}${input('startsAt',t(s,'Start (UTC)','Kezdés (UTC)'),'datetime-local')}${input('endsAt',t(s,'End (UTC)','Befejezés (UTC)'),'datetime-local')}${input('capacity',t(s,'Capacity','Résztvevőlimit'),'number')}${input('channelId',t(s,'Reminder channel ID (optional)','Emlékeztető csatorna ID (opcionális)'),'text',false)}${button(t(s,'Create Discord event','Discord-esemény létrehozása'))}</form></section>${rows.map(e=>`<section class="card section"><h2>#${e.id} · ${esc(e.title)}</h2><p>${esc(e.description)}</p><p>${esc(e.starts_at)} · ${e.signed_up}/${e.capacity} · ${t(s,'Waitlist','Várólista')} ${e.waiting} · Discord: ${esc(e.discord_state)}</p>${form(s,'event-attendance')}<input type="hidden" name="eventId" value="${e.id}">${input('targetId',t(s,'Participant ID','Résztvevő ID'))}<select name="attended"><option value="true">${t(s,'Attended','Jelen volt')}</option><option value="false">${t(s,'Absent','Nem volt jelen')}</option></select>${button(t(s,'Save attendance','Jelenlét mentése'))}</form></section>`).join('')}`;}
 const forms=await community.forms(guild,s.user.id,true),entries=await community.entries(guild,s.user.id,true);return`<section class="card section"><h2>Application Center</h2><a class="btn secondary" href="/community/${guild.id}">${t(s,'Open member portal','Tagi felület')}</a>${form(s,'application-form')}${input('title',t(s,'Form title','Űrlap címe'))}${input('roleId',t(s,'Role granted on acceptance (optional ID)','Elfogadáskor kiosztandó rang (opcionális ID)'),'text',false)}${input('closesAt',t(s,'Deadline (UTC, optional)','Határidő (UTC, opcionális)'),'datetime-local',false)}<div data-question-editor><textarea name="questions">[{"id":"motivation","type":"paragraph","label":"Motivation / Motiváció","required":true}]</textarea><div data-question-list></div><button type="button" class="btn secondary" data-add-question>+ ${t(s,'Question','Kérdés')}</button></div>${button(t(s,'Create form','Űrlap létrehozása'))}</form></section><section class="card section"><h2>${t(s,'Forms','Űrlapok')}</h2>${forms.map(f=>`<p><a href="/community/${guild.id}/apply/${f.id}">${esc(f.title)}</a> · ${esc(f.closes_at||'—')}</p>`).join('')||'<p>—</p>'}</section>${entries.map(e=>`<section class="card section"><h2>#${e.id} · ${esc(e.title)}</h2><p>${e.user_id} · ${esc(e.status)}</p>${e.questions.map(q=>Object.hasOwn(e.answers,q.id)?`<h3>${esc(q.label)}</h3><p style="white-space:pre-wrap">${esc(e.answers[q.id])}</p>`:'').join('')}${['pending','interview'].includes(e.status)?`${form(s,'application-review')}<input type="hidden" name="id" value="${e.id}"><select name="status"><option value="accepted">${t(s,'Accept','Elfogadás')}</option><option value="rejected">${t(s,'Reject','Elutasítás')}</option><option value="interview">${t(s,'Interview','Interjú')}</option></select>${input('note',t(s,'Review note','Értékelés'),'text',false)}${input('interviewAt',t(s,'Interview time (UTC)','Interjúidőpont (UTC)'),'datetime-local',false)}${button(t(s,'Record decision','Döntés rögzítése'))}</form>`:''}</section>`).join('')}`;}
async function post(guild,s,b){const raw=Object.fromEntries(b),utc=v=>v&&!v.endsWith('Z')?v+'Z':v;switch(raw.action){case'event-create':return community.createEvent(guild,s.user.id,{...raw,startsAt:utc(raw.startsAt),endsAt:utc(raw.endsAt)});case'event-attendance':return community.eventMember(guild,s.user.id,{...raw,attended:raw.attended==='true'});case'application-form':{let questions;try{questions=JSON.parse(raw.questions);}catch{core.fail(400,'Invalid questions.');}return community.createForm(guild,s.user.id,{...raw,closesAt:utc(raw.closesAt),questions});}case'application-review':return community.review(guild,s.user.id,{...raw,interviewAt:utc(raw.interviewAt)});default:core.fail(400,'Unknown community operation.');}}
async function route(client,request,response,url,s,h){const m=url.pathname.match(/^\/community\/(\d{16,22})(?:\/apply\/(\d+))?$/);if(!m)return false;if(!s){h.redirect(response,'/login');return true;}try{const guild=client.guilds.cache.get(m[1]);if(!guild)core.fail(404,'Server not found.');await core.member(guild,s.user.id);let error='',values=null;if(request.method==='POST'){values=await h.readBody(request);if(values.get('csrf')!==s.csrf)core.fail(403,'Session expired.');try{if(m[2])await community.apply(guild,s.user.id,m[2],Object.fromEntries(values),values.get('requestKey'));else if(values.get('action')==='rating')await community.eventMember(guild,s.user.id,{eventId:values.get('eventId'),rating:values.get('rating')});else if(['join','leave'].includes(values.get('action')))await community.rsvp(guild,s.user.id,values.get('eventId'),values.get('action')==='join');else core.fail(400,'Unknown event action / Ismeretlen művelet.');h.redirect(response,'/community/'+guild.id+'?saved=1',null,303);return true;}catch(e){if(!e.status)throw e;error=e.message;}}else if(request.method!=='GET')core.fail(405,'Method not allowed.');let body='';if(m[2]){const f=(await community.forms(guild,s.user.id)).find(f=>String(f.id)===m[2]);if(!f)core.fail(404,'Form unavailable.');body=`<section class="card section"><h1>${esc(f.title)}</h1>${form(s,'apply')}${f.questions.map(q=>{const value=values?.get(q.id)||'',attrs=`name="${q.id}" ${q.required?'required':''} maxlength="${q.type==='paragraph'?2000:500}"`;return`<label ${q.when?`data-question-condition="${esc(JSON.stringify(q.when))}"`:''}>${esc(q.label)}${q.type==='paragraph'?`<textarea ${attrs}>${esc(value)}</textarea>`:q.type==='select'?`<select ${attrs}><option value=""></option>${q.options.map(v=>`<option ${v===value?'selected':''}>${esc(v)}</option>`).join('')}</select>`:`<input ${attrs} type="${q.type==='number'?'number':'text'}" value="${esc(value)}">`}</label>`;}).join('')}${button(t(s,'Submit application','Jelentkezés beküldése'))}</form></section>`;}else{const forms=await community.forms(guild,s.user.id),events=await community.events(guild,s.user.id),entries=await community.entries(guild,s.user.id);body=`<h1>${esc(guild.name)} · ${t(s,'Community','Közösség')}</h1>${eventList(guild,s,events)}<section class="card section"><h2>${t(s,'Applications','Jelentkezések')}</h2>${forms.map(f=>`<p><a class="btn secondary" href="/community/${guild.id}/apply/${f.id}">${esc(f.title)}</a></p>`).join('')||'<p>—</p>'}</section><section class="card section"><h2>${t(s,'My application history','Jelentkezési előzményeim')}</h2>${entries.map(e=>`<p>#${e.id} · ${esc(e.title)} · ${esc(e.status)} · ${esc(e.review_note||'')} ${esc(e.interview_at||'')}</p>`).join('')||'<p>—</p>'}</section>`;}
 h.sendHtml(response,error?400:200,h.layout('NEXA Community',`${error?'<div class="notice warn">'+esc(error)+'</div>':''}${body}`,s));}catch(e){h.sendHtml(response,e.status||503,h.errorPage('NEXA Community',e.status?e.message:'Community portal unavailable.',s));}return true;}
function eventList(guild,session,events,now=Date.now()) {
  const hu=session.language==='hu', tr=(a,b)=>hu?a:b, locale=hu?'hu-HU':'en-GB';
  const date=(value,options)=>new Intl.DateTimeFormat(locale,{timeZone:'Europe/Budapest',...options}).format(value);
  function eventCard(e) {
    const start=new Date(e.starts_at),end=new Date(e.ends_at);
    const joined=e.participation==='joined', waiting=e.participation==='waiting';
    const full=e.signed_up>=e.capacity, active=start>now;
    const label=!active ? (end>now?tr('Folyamatban','In progress'):tr('Véget ért','Ended')) :
      joined ? tr('✓ Biztos helyed van','✓ Registered') :
      waiting ? tr('Várólistán vagy','Waitlist position')+' · #'+e.wait_position :
      full ? tr('Betelt · várólista','Full · waitlist') : tr('Szabad hely','Available')+' · '+(e.capacity-e.signed_up);
    const timeFormat={hour:'2-digit',minute:'2-digit',hourCycle:'h23'};
    const dateLine=date(start,{year:'numeric',month:'long',day:'numeric',weekday:'long',...timeFormat})+
      ' – '+date(end,date(start,{dateStyle:'short'})===date(end,{dateStyle:'short'})?timeFormat:{month:'long',day:'numeric',...timeFormat});
    const id=`<input type="hidden" name="eventId" value="${esc(e.id)}">`;
    let controls='';
    if (active) {
      const leaving=joined||waiting;
      const text=joined?tr('Lemondom a helyem','Cancel my place'):waiting?tr('Leiratkozom','Leave waitlist'):
        full?tr('Feliratkozom a várólistára','Join waitlist'):tr('Jelentkezem','Sign up');
      controls=form(session,leaving?'leave':'join')+id+
        `<button type="submit" class="btn${leaving?' secondary':''}">${text}</button></form>`;
    } else if (joined && end<now) {
      controls=form(session,'rating')+id+`<label>${tr('Értékelés','Rating')}<select name="rating">${[1,2,3,4,5].map(n=>
        `<option value="${n}" ${e.rating===n?'selected':''}>${n} ★</option>`).join('')}</select></label>`+
        button(tr('Értékelés mentése','Save rating'))+'</form>';
    }
    const progress=tr('Foglalt helyek','Registered');
    const discord=/^\d{16,22}$/.test(e.discord_event_id) ?
      `<a href="https://discord.com/events/${guild.id}/${e.discord_event_id}" target="_blank" rel="noopener noreferrer">${tr('Megnyitás Discordon','Open in Discord')}</a>` : '';
    return `<article class="nx-date-card">
      <div class="nx-date-stamp" aria-hidden="true">${date(start,{month:'short'})}<strong>${date(start,{day:'2-digit'})}</strong></div>
      <div class="nx-date-detail"><span class="nx-date-status ${active?(joined?'yes':waiting||full?'wait':''):''}">${label}</span>
      <h3>${esc(e.title)}</h3><time datetime="${start.toISOString()}">${esc(dateLine)}</time>
      <p>${esc(e.description)}</p>
      <div class="nx-date-tally"><b>${progress} · ${e.signed_up}/${e.capacity}</b><span>${tr('Várólista','Waitlist')} · ${e.waiting}</span></div>
      <progress max="${e.capacity}" value="${e.signed_up}" aria-label="${progress}"></progress>
      <div class="nx-date-actions">${controls}${discord}</div></div></article>`;
  }
  const current=events.filter(e=>new Date(e.ends_at)>now), past=events.filter(e=>new Date(e.ends_at)<=now);
  return `<style>
    .nx-dates{margin:22px 0 30px}
    .nx-dates .nx-date-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,395px),1fr));gap:16px;margin:17px 0}
    .nx-dates .nx-date-card{display:flex;align-items:flex-start;gap:18px;border:1px solid #354769;border-radius:18px;padding:22px;background:#111c32;color:#e5eefe;min-width:0}
    .nx-date-stamp{flex:none;text-align:center;padding:11px;width:62px;background:#223457;color:#a6c5ff;font-size:12px;font-weight:750;text-transform:uppercase;border-radius:14px}
    .nx-date-stamp strong{display:block;color:white;font-size:26px;line-height:1.2}
    .nx-date-detail{flex:1;min-width:0;overflow-wrap:anywhere}
    .nx-dates .nx-date-card h3{margin:8px 0 4px;color:#fff;font-size:21px;line-height:1.22}
    .nx-dates .nx-date-card p{color:#c3cee4;white-space:pre-line;font-size:15px;margin:13px 0 18px}
    .nx-date-status{color:#b9cbff;font-size:13px;font-weight:700}
    .nx-date-status.yes{color:#76e3bb}.nx-date-status.wait{color:#fac683}
    .nx-date-detail time,.nx-date-tally{font-size:13px;color:#b9c9e6}
    .nx-date-tally,.nx-date-actions,.nx-date-actions form{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
    .nx-date-tally{justify-content:space-between}
    .nx-dates progress{width:100%;height:7px;display:block;margin:7px 0 17px;border:none;border-radius:6px;overflow:hidden;background:#304267;accent-color:#88aaff}
    .nx-dates progress::-webkit-progress-bar{background:#304267}.nx-dates progress::-webkit-progress-value{background:#88aaff}
    .nx-dates .nx-date-actions a{color:#b3cbff;font-weight:650;font-size:14px}
    .nx-dates .nx-date-actions form{margin:0}.nx-dates .nx-date-actions .btn{width:auto;white-space:normal}
    .nx-dates summary{cursor:pointer;font-weight:700}
    @media(max-width:520px){.nx-dates .nx-date-card{padding:16px;gap:10px}.nx-date-stamp{font-size:10px;width:44px;padding:8px 3px}.nx-date-stamp strong{font-size:20px}.nx-dates .nx-date-card h3{font-size:18px}}
  </style>
  <section class="nx-dates"><h2>📅 ${tr('Közösségi események','Community events')}</h2>
  <p>${tr('Budapesti idő szerint. Lemondáskor az első várakozó automatikusan megkapja a helyet. A Discord „Érdekel” gombja nem foglal helyet.',
    'Times are in Budapest time. The first person on the waitlist gets the next available place. Discord’s Interested button does not reserve a place.')}</p>
  ${current.length?`<div class="nx-date-grid">${current.map(eventCard).join('')}</div>`:
    `<p>${tr('Még nincs közelgő esemény. Próbáld ki a /nexa program parancsot a szerveren.','No upcoming events. Try /nexa event on the server.')}</p>`}
  ${past.length?`<details><summary>${tr('Korábbi események','Past events')} · ${past.length}</summary><div class="nx-date-grid">${past.map(eventCard).join('')}</div></details>`:''}</section>`;
}

module.exports={workspace,post,route,eventList};
