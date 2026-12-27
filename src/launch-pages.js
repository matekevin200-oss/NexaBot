'use strict';
const fs=require('node:fs');
const {catalog,feature}=require('./launch-catalog');
const engine=require('./launch-games');
const {roles,skills,topics,params,palette}=engine;
const esc=v=>String(v??'').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tFor=hu=>(h,e)=>hu?h:e;
const fmt=(ms,hu)=>new Date(ms).toLocaleString(hu?'hu-HU':'en-GB',{timeZone:'Europe/Budapest',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const link=(href,label,style='')=>`<a href="${esc(href)}" class="button ${style}">${esc(label)}</a>`;
const hidden=(key,v)=>`<input type="hidden" name="${key}" value="${esc(v)}">`;
const badge=(label,live)=>`<span class="lc-status ${live?'lc-on':''}">${esc(label)}</span>`;
const paths=[
 'M5 5h22v22H5zM10 3v5m12-5v5M5 12h22m-15 7 3 3 6-6',
 'M16 4v23m-6 0h12M4 10l12-3 12 3M6 10l-4 9h8zm20 0-4 9h8z',
 'M4 25v-3a7 7 0 0 1 14 0v3M7 10a4 4 0 1 0 8 0 4 4 0 1 0-8 0M22 7a4 4 0 0 1 0 8m1 3q5 1 5 7',
 'M6 28V4q6-3 11 0t10 0v14q-5 3-10 0t-11 0',
 'M2 16h7l4-10 6 20 4-10h7M6 9a12 12 0 0 1 20 0M6 23a12 12 0 0 0 20 0',
 'M4 9h3m5 0h16M4 16h3m5 0h12M4 23h3m5 0h8',
 'M2 12l14-7 14 7-14 7zM7 15v7q9 7 18 0v-7m4-2v10',
 'M4 4h10v10H4zM18 18h10v10H18zM18 4h10v10H18zM4 18h10v10H4z',
 'M16 27Q10 22 3 24V6q7-2 13 3 6-5 13-3v18q-7-2-13 3V9',
 'M6 14h20v14H6zM10 14V9a6 6 0 0 1 12 0M16 19v4',
 'M6 16a10 10 0 1 0 20 0 10 10 0 1 0-20 0M6 17Q-5 33 16 21T26 12'
];
function icon(f) {
  return `<span class="lc-icon"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="${paths[+f.num-1]}"/></svg></span>`;
}
const kicker=v=>`<div class="lc-kicker">${esc(v)}</div>`;
let css;
function shell(body) {
  css??=fs.readFileSync('assets/nexa-launch.css','utf8');
  return `<style>${css}</style><div class="lc">${body}</div><script src="/assets/nexa-launch.js" defer></script>`;
}
function cards(rows,hu,options={}) {
  const t=tFor(hu);
  return `<div class="lc-grid">${rows.map(f=>{
    const locked=!f.live,owner=options.owner;
    const label=owner?(locked?t('Zárva','Locked'):t('Éles','Live')):f.closed?t('Lezárva','Closed'):f.title?t('Folyamatban','In progress'):t('Indításra vár','Awaiting setup');
    return `<article class="lc-tile" data-release="${f.id}" data-mode="${locked?'locked':'live'}" style="--hue:${f.color}">
      <div class="lc-row">${icon(f)}${badge(label,owner?!locked:!!f.title&&!f.closed)}</div>
      ${kicker('NEXA　 /　 '+f.name+'　 ·　 '+f.num)}
      <h2>${esc(t(f.hu,f.en))}</h2><p>${esc(t(f.detail,f.info))}</p>
      ${!owner&&f.title?`<strong>${esc(f.title)}</strong>`:''}
      <div class="lc-actions">${owner?
        link('/owner/launch/preview/'+f.id,t('Kipróbálom','Preview'))+
        link('/owner/launch/'+f.id,locked?t('Kiadás →','Publish →'):t('Visszavonás','Withdraw'),locked?'lc-solid':'lc-danger'):
        link('/community/'+options.gid+'/'+f.id,t('Megnyitás →','Open →'),'lc-solid')}</div>
      ${owner&&f.changed_at?`<small>${t('Módosítva','Changed')} · ${fmt(f.changed_at,hu)}</small>`:''}
    </article>`;
  }).join('')}</div>`;
}
function board(session,data,notice) {
  const hu=session.language==='hu',t=tFor(hu);
  const items=catalog.map(f=>({...f,...data.rows.find(r=>r.feature===f.id)}));
  const live=items.filter(f=>f.live).length;
  return shell(`<a class="lc-back" href="/owner">← Owner Center</a>
    <div class="lc-banner"><div>${kicker(t('FŐ TULAJDONOS　 /　 2027','PRIMARY OWNER　 /　 2027'))}
      <h1>${t('Kiadási központ','Release center')}</h1>
      <p>${t('Próbáld ki az újdonságokat mintaadatokkal. Csak a külön megerősített kiadások érhetők el a tagoknak.',
        'Try updates with sample data. Members can use only the releases you individually confirm.')}</p></div>
      <div class="lc-ring" style="--portion:${live*100/items.length}%"><b>${live} / ${items.length}</b><small>${t('éles','live')}</small></div>
    </div>
    ${notice?`<div role="status" class="lc-alert">${esc(notice)}</div>`:''}
    <div class="lc-tools"><div class="lc-actions">
      ${[['all',t('Mind','All'),items.length],['locked',t('Zárva','Locked'),items.length-live],['live',t('Éles','Live'),live]].map(([k,v,n])=>
        `<button type="button" aria-pressed="${k==='all'}" data-scope="${k}">${v}　${n}</button>`).join('')}</div>
      <input type="search" data-find aria-label="${t('Keresés','Search')}" placeholder="${t('Keresés a kiadások között…','Search releases…')}"></div>
    <p data-empty hidden>${t('Nincs találat.','No matches.')}</p>
    ${cards(items,hu,{owner:true})}
    <section class="lc-panel"><h2>${t('Kiadási napló','Release log')}</h2>
      ${data.events.map(e=>`<div class="lc-row"><b>${esc(feature(e.feature)?.name)}</b> ${badge(e.live?t('Kiadva','Published'):t('Visszavonva','Withdrawn'),e.live)}
        <small>${fmt(e.changed_at,hu)} · ${esc(e.actor)} · #${e.revision}</small></div>`).join('')||t('Még nem adtál ki frissítést.','No releases yet.')}</section>`);
}
function confirmation(session,f,row) {
  const t=tFor(session.language==='hu'),release=!row.live;
  const word=(release?'PUBLISH ':'HIDE ')+f.name;
  return shell(`<a class="lc-back" href="/owner/launch">← ${t('Kiadási központ','Release center')}</a>
    <section class="lc-confirm lc-panel" style="--hue:${f.color}">${icon(f)}${kicker('NEXA　 /　 '+f.name)}
    <h1>${esc(t(f.hu,f.en))}</h1><p>${esc(t(f.detail,f.info))}</p>
    <div class="lc-alert">${release?t('Megerősítés után minden jogosult szerver eléri a webes funkciót. A szerverkezelők indíthatnak programot.','Confirming unlocks this tool for eligible servers. Server managers can start activities.'):
      t('A funkció minden szerveren leáll. A korábbi adatok a megőrzési időn belül újra elérhetők. A határidők tovább telnek.','Access will stop across servers. Saved data stays until expiry. Timers continue.')}
      ${t('A Discord-parancsok frissítése késhet. Automatikus üzenet nem megy ki.','Discord command updates may take time. No announcements are sent.')}</div>
    <form method="post" autocomplete="off">
      ${hidden('csrf',session.csrf)+hidden('revision',row.revision)+hidden('intent',release?'publish':'hide')}
      <label>${t('Írd be pontosan','Type exactly')}　<code>${word}</code>
      <input name="confirm" spellcheck="false" required maxlength="36" pattern="${word}"></label>
      <div class="lc-actions"><button class="${release?'lc-solid':'lc-danger'}">${release?t('Kiadás élesben','Publish now'):t('Visszavonás most','Withdraw now')}</button>
      ${link('/owner/launch',t('Mégse','Cancel'))}</div>
    </form></section>`);
}
function lobby(session,servers,guild,rows) {
  const hu=session.language==='hu',t=tFor(hu);
  return shell(`<a href="${guild?'/community':'/dashboard'}" class="lc-back">← ${guild?t('Szerverváltás','Change server'):t('Kezelőfelület','Dashboard')}</a>
    <div class="lc-banner"> <div>${kicker('NEXA　 /　 COMMUNITY')}<h1>${guild?esc(guild.name):t('Közösség','Community')}</h1>
    <p>${guild?t('Válassz programot a szervereden.','Choose an activity on your server.'):t('Melyik szerverrel tartasz?','Choose a server to join.')}</p></div></div>
    ${guild?cards(rows,hu,{gid:guild.id}):`<div class="lc-grid">${servers.map(g=>link('/community/'+g.id,g.name+' ↗')).join('')||t('Nincs elérhető szerver.','No available servers.')}</div>`}`);
}

function game(session,f,{r,ctx,revision},url) {
  const hu=session.language==='hu',t=tFor(hu),k=f.id,now=Date.now();
  const pick=(options,i)=>options[i][hu?0:1];
  const base=hidden('csrf',session.csrf)+hidden('revision',revision)+hidden('room',r?.id||'');
  const form=(action,body,label='',style='')=>`<form method="post" class="${style}">${base+hidden('action',action)+body}${label?`<button class="${style==='lc-delete'?'lc-danger':'lc-solid'}">${esc(label)}</button>`:''}</form>`;
  const field=(label,html)=>`<label>${esc(label)}${html}</label>`;
  const option=(i,title,chosen)=>`<option value="${i}" ${chosen?'selected':''}>${esc(title)}</option>`;
  const select=(key,values,selected)=>`<select name="${key}">${values.map((v,i)=>option(i,v,selected===i)).join('')}</select>`;
  const p=text=>`<p>${esc(text)}</p>`;
  const h=text=>`<h2>${esc(text)}</h2>`;
  const row=(title,value)=>`<div class="lc-row"><span>${esc(title)}</span><b>${esc(value)}</b></div>`;
  const bar=(title,n,total)=>row(title,n)+`<progress value="${n}" max="${Math.max(n,total,1)}"></progress>`;
  const panel=content=>`<section class="lc-panel">${content}</section>`;
  const back=ctx.preview?'/owner/launch':'/community/'+ctx.gid;
  const header=`<a href="${back}" class="lc-back">← ${ctx.preview?t('Kiadási központ','Release center'):esc(ctx.guild)}</a>
    ${ctx.preview?`<div class="lc-alert lc-row">${t('Privát próba · csak mintaadatok','Private preview · sample data only')}${form('reset','',t('Próba újraindítása','Reset demo'))}</div>`:''}
    <div class="lc-banner"><div>${kicker('NEXA　 /　 '+f.name)}<h1>${esc(r?.title||t(f.hu,f.en))}</h1>
    <p>${esc(t(f.detail,f.info))}</p></div>${icon(f)}</div>`;
  const wrap=body=>shell(`<div style="--hue:${f.color}">${header+body}</div>`);
  if (!r) {
    if (!ctx.manager) return wrap(panel(p(t('A szerver kezelője indíthat programot.','A server manager can start an activity.'))));
    const d=engine.defaults(k,hu);
    const labels={sync:t('Időablakok napokban (3–7 nap, naponta 3 alkalom)','Days of time slots (3–7 days, 3 slots daily)'),balance:t('Csapatok száma','Teams'),
      quest:t('Közös lépésszám','Shared goal in steps'),academy:t('Sikerhatár (%)','Pass mark (%)'),mosaic:t('Várakozás képpontonként (mp)','Cooldown per pixel (s)'),escape:t('Játékidő (perc)','Duration (minutes)')};
    const hints={quest:t('Soronként egy feladat, 2–12 sor. Legfeljebb 500 fő, fejenként minden feladat egyszer számít.','One task per line, 2–12 lines. Up to 500 people, each task counts once per person.'),council:t('Soronként egy lehetőség, 3–6 sor','One choice per line, 3–6 lines'),
      escape:t('2–12 sor · Rejtvény | Megoldás | Segítség','2–12 lines · Riddle | Answer | Hint'),
      academy:t('2–12 sor · Kérdés | Helyes | Téves | Téves','2–12 lines · Question | Correct | Wrong | Wrong')};
    return wrap(panel(h(t('Új program','New activity'))+form('start',
      field(t('Név','Name'),`<input name="title" value="${esc(d.title)}" maxlength="66" required>`)+
      (params[k]?field(labels[k]+' · '+params[k][1]+'–'+params[k][2],`<input type="number" name="value" min="${params[k][1]}" max="${params[k][2]}" value="${d.value}" required>`):'')+
      (d.text?field(hints[k],`<textarea rows="7" name="text" required maxlength="6000">${esc(d.text)}</textarea>`):'')+
      p(t('Indításkor a szerver tagjai látják a programot a weben. Ne írj be személyes adatot, linket vagy jelszót.','Members can see the activity on the web once started. Avoid personal information, links and passwords.')),
      t('Indítás ezen a szerveren','Start on this server'))));
  }
  const me=r.users[ctx.user],users=Object.values(r.users),open=!r.closed;
  const save=(html,label=t('Mentés','Save'))=>form('save',html,label);
  const leave=me && open?form('leave','',t('Visszavonom','Withdraw'),'lc-delete'):'';
  const exportLink=label=>link(url+'/export',label+' ↓');
  const checks=label=>r.items.map((v,i)=>`<label class="lc-check"><input type="checkbox" name="pick" value="${i}" ${me?.selected.includes(i)?'checked':''} ${k==='sync'&&v<=now?'disabled':''}>${esc(label(v,i))}</label>`).join('');
  let left='',right='';
  if (k==='sync') {
    const scores=engine.totals(r),available=r.items.map((at,i)=>({i,at,count:scores[i]})).filter(x=>x.at>now && x.count).sort((a,b)=>b.count-a.count);
    left=h(t('Mikor érsz rá?','When are you free?'))+p(t('Budapesti idő · több időpontot is jelölhetsz.','Budapest time · select all suitable slots.'))+
      (open?save(checks(ms=>fmt(ms,hu)))+leave:r.selected!=null?h(fmt(r.items[r.selected],hu))+exportLink(t('Naptárba mentés','Save to calendar')):p(t('Nem lett időpont kiválasztva.','No date was selected.')));
    right=h(t('Közös időpontok','Best overlaps'))+row(t('Válaszok','Responses'),users.length)+
      (open?available:r.items.map((at,i)=>({at,count:scores[i]}))).map(o=>bar(fmt(o.at,hu),o.count,users.length)).join('');
    if(open&&ctx.manager&&available.length)right+=form('final',field(t('Végleges időpont','Final time'),`<select name="index">${available.map(o=>option(o.i,fmt(o.at,hu))).join('')}</select>`),t('Időpont véglegesítése','Finalize date'));
  } else if (k==='balance') {
    left=h(t('Nevezés','Sign up'))+p(t('A neved, szereped és szinted megjelenik a csapatlistán. A beosztás lezárásig változhat.','Your name, role and level appear on the roster. Teams can change until closing.'))+
      (open?save(field(t('Tapasztalat','Experience'),`<input type="number" name="level" min="1" max="5" required value="${me?.level||3}">`)+
        field(t('Szerep','Role'),select('role',roles.map((_,i)=>pick(roles,i)),me?.role)),t('Nevezés mentése','Save entry'))+leave:'');
    right=engine.draft(r).map(g=>h(t('Csapat ','Team ')+(g.i+1)+' · '+g.score+' ★')+g.people.map(v=>row(v.name,pick(roles,v.role)+' · '+v.level)).join('')).join('');
  } else if(k==='mentor') {
    left=h(t('Mit szeretnél?','What are you looking for?'))+p(t('A jelentkezők látják egymás nevét és témáját. A választásod csak az érintettnek látható.','Participants see names and interests. Only the person you select sees your invitation.'));
    if (open&&!me)left+=save(field(t('Szerep','Role'),`<select name="side">${option('student',t('Tanulnék','Learn'))+option('coach',t('Segítenék','Teach'))}</select>`)+
      field(t('Téma','Topic'),select('skill',skills.map((_,i)=>pick(skills,i)))),t('Csatlakozom','Join'));
    if(me){
      const peers=users.filter(v=>v.skill===me.skill&&v.side!==me.side);
      const peer=peers.find(v=>v.id===me.choice&&v.choice===me.id);
      left+=row(me.name,pick(skills,me.skill))+leave;
      if(peer)right+=h(t('Megvan a párod!','You matched!'))+row(me.name,peer.name);
      else {
        right+=h(t('Ajánlott párok','Matches'));
        for(const v of peers) {
          if(users.some(w=>w.id===v.choice&&w.choice===v.id))continue;
          right+=row(v.name,v.choice===me.id?t('Téged választott','Chose you'):me.choice===v.id?t('Válaszra vár','Pending'):'');
          if(open&&v.id!==me.choice)right+=form('match',hidden('target',v.id),v.choice===me.id?t('Elfogadás','Accept'):t('Őt választom','Choose'));
        }
      }
      if(open&&me.choice) right+=form('cancel','',t('Választás törlése','Cancel choice'),'lc-delete');
    }
    right+=row(t('Mentorok','Mentors'),users.filter(v=>v.side==='coach').length)+row(t('Tanulók','Learners'),users.filter(v=>v.side==='student').length);
  } else if(k==='quest') {
    const scores=engine.totals(r),sum=scores.reduce((a,b)=>a+b,0);
    left=h(t('Feladataim','My tasks'))+(open?save(checks(v=>v),t('Haladás mentése','Save progress'))+leave:row(t('Teljesítve','Completed'),me?.selected.length||0));
    right=h(sum>=r.value?t('Elértétek a célt!','Goal reached!'):t('Közös haladás','Shared progress'))+bar(sum+' / '+r.value,sum,r.value)+
      r.items.map((v,i)=>bar(v,scores[i],users.length)).join('');
  } else if(k==='radar') {
    left=h(t('Visszajelzésem','My feedback'))+p(t('A bot az ismétlések kiszűrésére tárolja az azonosítódat. Mások csak a lezárt, legalább öt válaszos összesítést látják.','The bot stores your ID to prevent duplicates. Others see only closed aggregates with five or more responses.'))+
      (open?save(field(t('Értékelés','Rating'),`<select name="score">${[1,2,3,4,5].map(i=>option(i,'★'.repeat(i),i===(me?.score||4))).join('')}</select>`)+
      field(t('Min javítsunk?','What needs work?'),select('topic',topics.map((_,i)=>pick(topics,i)),me?.topic)),t('Válasz mentése','Save response'))+leave:'');
    right=h(t('Összesítés','Results'))+row(t('Válaszok','Responses'),users.length);
    if(!open&&users.length>=5)right+=h((users.reduce((n,u)=>n+u.score,0)/users.length).toFixed(1)+' / 5')+
      topics.map((v,i)=>bar(pick(topics,i),users.filter(p=>p.topic===i).length,users.length)).join('');
  } else if(k==='council') {
    left=h(t('Saját sorrend','My ranking'))+p(t('Minden ötletet egyszer válassz. Az utolsó helyen holtversenynél a később felsorolt esik ki. Teljes döntetlennél közös győzelem van.','Use each idea once. A last-place tie eliminates the later listed idea. An all-way tie is shared.'))+
      (open?save(r.items.map((v,i)=>field('#'+(i+1),select('rank',r.items,me?.rank[i]??i))).join(''),t('Szavazat mentése','Save vote'))+leave:'');
    right=row(t('Szavazatok','Votes'),users.length);
    if(!open)right+=engine.runoff(r).map((round,n)=>h(t('Forduló ','Round ')+(n+1))+round.alive.map(i=>bar(r.items[i],round.scores[i],users.length)).join('')+
      (round.winners?h('★ '+round.winners.map(i=>r.items[i]).join(' · ')):p(t('Kiesett · ','Eliminated · ')+r.items[round.out]))).join('');
    else right+=p(t('Az eredményt a lezárás után látod.','Results appear after closing.'));
  }
  else if(k==='academy') {
    left=h(t('Kérdések','Quiz'))+(open?save(r.items.map((v,i)=>field(`${i+1}. ${v.q}`,
      `<select required name="answer"><option value="">${t('Válassz','Select')}</option>${v.choices.map((c,j)=>option(j,c)).join('')}</select>`)).join(''),t('Kiértékelés','Check answers')):'');
    right=h(t('Eredményem','My result'))+row(t('Sikerhatár','Pass mark'),r.value+'%');
    if(me){
      right+=row(t('Legjobb','Best'),me.best+'%')+row(t('Próbák','Attempts'),me.tries)+
        me.marks.map((v,i)=>row(r.items[i].q,v?'✓':t('Nézd át','Review'))).join('');
      if(me.best>=r.value)right+=exportLink(t('Oklevél','Certificate'));
    }
    if(ctx.manager)right+=row(t('Sikeres vizsgák','Passes'),users.filter(v=>v.best>=r.value).length+' / '+users.length);
  } else if(k==='mosaic') {
    const pixels=r.items.map((v,i)=>`<button name="index" value="${i}" style="background:${palette[v]}" aria-label="${i%16+1} × ${1+Math.floor(i/16)}" ${open?'':'disabled'}></button>`).join('');
    left=form('save',`<div class="lc-pixels">${pixels}</div>`+(open?`<div class="lc-colors">${palette.map((v,i)=>`<label style="background:${v}"><input type="radio" name="color" aria-label="${v}" value="${i}" ${i===2?'checked':''}></label>`).join('')}</div>`:''));
    right=h(t('16 × 16 képpont','16 × 16 pixels'))+p(t(`Válassz színt, majd egy mezőt. Két rajzolás között ${r.value} másodpercet kell várni.`,
      `Choose a color and select a pixel. Cooldown is ${r.value} seconds.`))+row(t('Alkotók','Artists'),users.length)+row(t('Saját ecsetvonások','Your edits'),me?.edits||0)+exportLink('PNG');
  } else if (k==='chronicle') {
    const day=new Date().toISOString().slice(0,10);
    left=h(t('Új emlék','A new memory'))+p(t('A bejegyzés jóváhagyás után név nélkül jelenik meg. Személyes adatot ne adj meg.','After review, your entry appears without a name. Leave out personal details.'));
    if(open) left+=save(field(t('Dátum','Date'),`<input type="date" name="day" required min="2015-05-13" max="${day}" value="${day}">`)+
      field(t('Mi történt?','What happened?'),'<textarea name="entry" required maxlength="200"></textarea>'),t('Beküldés','Submit'));
    right=h(t('Idővonal','Timeline'));
    for (const item of r.items.slice().sort((a,b)=>b.day.localeCompare(a.day))) {
      const mine=item.user===ctx.user;
      if(!mine&&!item.approved&&!ctx.manager)continue;
      let part=`<article class="lc-memory"><b>${esc(item.day)}</b>${p(item.text)}`;
      if(ctx.manager)part+=form('moderate',hidden('entry',item.id)+(!item.approved&&open?`<button class="lc-solid" name="decision" value="approve">${t('Jóváhagyás','Approve')}</button>`:'')+
        `<button class="lc-danger" name="decision" value="delete">${t('Törlés','Delete')}</button>`);
      else if(mine)part+=form('remove',hidden('entry',item.id),t('Törlés','Delete'),'lc-delete');
      if(item.approved)right+=part+'</article>';
      else left+=part+badge(t('Ellenőrzésre vár','Pending'))+'</article>';
    }
  } else if(k==='escape') {
    const n=r.solved.length,limit=r.start+r.value*60000,win=n===r.items.length;
    left=h(win?t('Kijutottatok!','You escaped!'):open&&now<limit?t('Zár ','Lock ')+(n+1):t('Véget ért','Game over'));
    if(open&&now<limit) {
      left+=p(r.items[n].q)+`<details><summary>${t('Segítség','Hint')}</summary>${p(r.items[n].hint)}</details>`;
      if(me?.index===n&&!me.ok)left+=p(t('Ez a megfejtés nem nyitotta ki. 5 másodperc múlva próbáld újra.','Still locked. Try again after five seconds.'));
      left+=save(hidden('index',n)+field(t('Megfejtés','Answer'),'<input name="answer" required maxlength="150" autocomplete="off">'),t('Nyitás','Unlock'));
    }
    right=bar(t('Kinyitott zárak','Locks opened'),n,r.items.length)+row(t('Határidő','Deadline'),fmt(limit,hu))+
      r.solved.map((v,i)=>row('#'+(i+1),Math.floor((v-r.start)/1000)+' s')).join('');
  }
  const admin=ctx.manager?`<details class="lc-manage"><summary>${t('Szerverkezelés','Manage activity')}</summary>
    ${form(open?'close':'clear',`<label class="lc-check"><input type="checkbox" name="sure" value="yes" required>${open?
      t('A program lezárul, új válaszokat nem fogad.','Close this activity to new responses.'):
      t('Végleg törlöm ezt a programot és az eredményeit.','Permanently delete this activity and its results.')}</label>`,
      open?t('Lezárás','Close activity'):t('Törlés és újrakezdés','Delete and start over'),'lc-delete')}</details>`:'';
  return wrap(`<div class="lc-tools">${badge(open?t('Folyamatban','Open'):t('Lezárva','Closed'),open)}${link(url,t('Frissítés ↻','Refresh ↻'))}</div>
    <div class="lc-split">${panel(left)+panel(right)}</div>${admin}<small>${t('Az időpontok budapesti idő szerint értendők. Az adatokat 90 nap inaktivitás után töröljük.','Times use Budapest time. Data expires after 90 days of inactivity.')}</small>`);
}
function download(k,{ctx,r},hu) {
  if (!r) return null;
  if (k==='sync' && r.selected!=null) {
    const at=r.items[r.selected];
    const stamp=ms=>new Date(ms).toISOString().replace(/[-:]|\.\d+/g,'');
    const title=r.title.replace(/[\\,;]/g,v=>'\\'+v);
    const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//NEXA//SYNC//EN','BEGIN:VEVENT','UID:'+r.id+'@nexa',
      'DTSTAMP:'+stamp(r.closed),'DTSTART:'+stamp(at),'DTEND:'+stamp(at+3600000),'SUMMARY:'+title,'END:VEVENT','END:VCALENDAR',''];
    return ['sync.ics','text/calendar; charset=utf-8',Buffer.from(lines.join('\r\n'))];
  }
  if (k==='mosaic') {
    const {PNG}=require('pngjs');
    const png=new PNG({width:512,height:512});
    for(let i=0;i<256;i++){
      const color=parseInt(palette[r.items[i]].slice(1),16)*256+255;
      const origin=32*(i%16+Math.floor(i/16)*512)*4;
      for(let y=0;y<32;y++)for(let x=0;x<32;x++)png.data.writeUInt32BE(color,origin+4*(512*y+x));
    }
    return ['mosaic.png','image/png',PNG.sync.write(png)];
  }
  if(k==='academy' && r.users[ctx.user]?.best>=r.value) {
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="660">
      <rect width="100%" height="100%" fill="#061431"/><rect x="28" y="28" width="1144" height="604" rx="26" fill="#0d2248" stroke="#52ceff" stroke-width="2"/>
      <g text-anchor="middle" fill="#ebf6ff" font-family="sans-serif"><text x="600" y="122" font-size="29" fill="#6fd9ff">N E X A　 /　 A C A D E M Y</text>
      <text x="600" y="224" font-size="67" font-weight="bold">${hu?'Oklevél':'Certificate'}</text>
      <text x="600" y="330" font-size="${Math.min(58,Math.floor(1080/Math.max(1,ctx.name.length)))}">${esc(ctx.name)}</text>
      <text x="600" y="410" font-size="${Math.min(34,Math.floor(1080/r.title.length))}">${esc(r.title)}</text>
      <text x="600" y="540" font-size="79" fill="#70ffce">${r.users[ctx.user].best}%</text></g></svg>`;
    return ['academy.svg','image/svg+xml',Buffer.from(svg)];
  }
  return null;
}
module.exports={board,confirmation,lobby,game,download,esc,shell};
