'use strict';
(()=>{
  const root=document.getElementById('orbit');
  if (!root) return;
  const trial=window.OrbitTrial;
  const {paint,passport,names}=window.OrbitSky;
  const hu=document.documentElement.lang==='hu',t=(h,e)=>hu?h:e;
  const esc=v=>String(v??'').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const time=ms=>new Date(ms).toLocaleString(hu?'hu-HU':'en-GB',{timeZone:'Europe/Budapest',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const notice=root.querySelector('#ob-live'),view=root.querySelector('#ob-view');
  const dialog=document.createElement('dialog');dialog.className='ob-confirm';root.append(dialog);
  const api='/orbit/'+root.dataset.gid+'/state';
  const missionNames={signal:t('Napi jeladás','Daily beacon'),message:t('Üzenet','Message'),reaction:t('Kapott reakció','Reaction received'),voice:t('Hangcsatorna','Voice chat'),stream:t('Képernyőmegosztás','Screen share')};
  const titles={first:t('Első jel','First light'),streak:t('3 napos sorozat','3 day streak'),pilot:t('25 saját pont','25 points'),prime:t('Célba értem','Made it home')};
  let state,busy=false,observer,selected,idea='',secret='',timer,signature='';
  function note(text,error=false) {
    clearTimeout(timer);
    notice.textContent=text;notice.toggleAttribute('data-error',error);
    if(text)timer=setTimeout(()=>{notice.textContent='';},7000);
  }
  const action=(id,label,style='',extra='')=>`<button type="button" class="${style}" data-action="${id}" ${extra}>${label}</button>`;
  const number=n=>Number(n).toLocaleString(hu?'hu-HU':'en-GB');
  const pct=s=>Math.min(100,Math.floor(100*s.points/s.goal));
  const tag=title=>`<div class="ob-label">${title}</div>`;
  const currentTime=()=>trial?trial.clock():Date.now();
  function map(r) {
    const n=r.log.length;
    return `<section class="ob-map" aria-label="${t('Csillagtérkép','Star map')}">
      <canvas aria-hidden="true"></canvas>
      <div class="ob-route">${tag('ORBIT &nbsp; / &nbsp; '+t('CSILLAGTÉRKÉP','STAR MAP'))}
        <span>${n} / 5　${t('felfedezve','explored')}</span></div>
      ${names.map((name,i)=>`<button type="button" data-planet="${i}" class="ob-point ${i===n?'current':i<n?'done':'future'}"
        aria-label="${name} · ${Math.ceil(r.goal*(i+1)/5)}"><span>${i<n?'✓ ':''}${name}</span></button>`).join('')}
      <div class="ob-detail" aria-live="polite"></div>
    </section>`;
  }
  function detail(r) {
    const i=selected??Math.min(4,r.log.length),point=r.log[i];
    const goal=Math.ceil(r.goal*(i+1)/5);
    const desc=point?time(point.at)+' · '+point.points+' ⚡'+(point.route?' · '+(point.route==='solar'?t('Napút','Solar'):t('Holdút','Lunar')):''):
      t('Még ','')+number(goal-r.points)+t(' energia',' energy left');
    view.querySelector('.ob-detail').innerHTML=`<b>0${i+1}　${names[i]}</b><span>${desc}</span>`;
    for(const node of view.querySelectorAll('[data-planet]')) node.setAttribute('aria-pressed',String(+node.dataset.planet===i));
  }
  function crew(r) {
    const m=r.me,first=r.missions[0],joined=m?.joined;
    const next=3-r.chain%3;
    return `<section class="ob-card ob-daily">${tag(t('SAJÁT KÜLDETÉS','YOUR MISSION'))}
      <h2>${joined?t('Napi jeladás','Daily beacon'):t('Szállj fedélzetre!','Join the crew')}</h2>
      <p>${r.other?t('A szövetséges szerveren csatlakoztál.','You joined on the allied server.'):joined?
        t(`Még ${next} jel és a csapat kap +3 energiát. A jeladás éjfélkor újra elérhető, budapesti idő szerint.`,
          `${next} more to earn 3 extra team points. Resets at midnight in Budapest.`):
        t('Jelzéseiddel és szavazataiddal halad a csapat. Az XP-követés külön kapcsolható be.','Send beacons and vote to help the crew. XP tracking is optional.')}</p>
      <div class="ob-chain">${[0,1,2].map(i=>`<i class="${i<r.chain%3?'on':''}"></i>`).join('')}<b>+3</b></div>
      ${r.other?'':joined?action('signal',first.done?t('✓ Ma már jeleztél','✓ Sent today'):t('Jeladás','Light beacon')+'　+'+first.value+' ⚡','primary ob-wide',first.done?'disabled':''):
        action('join',t('Csatlakozom','Join expedition')+'　→','primary ob-wide')}
      ${joined?`<div class="ob-line ob-me"><span>${t('Saját energia','Your energy')} <b>${m.score}</b></span><span>${m.streak} ${t('nap zsinórban','days in a row')}</span></div>`:''}
    </section>`;
  }
  function vote(r) {
    const n=r.log.length;
    const options=[['solar','☀',t('Napút','Solar'),t('+2 minden napi jelhez','+2 per beacon')],['lunar','☾',t('Holdút','Lunar'),t('+2 minden XP-feladathoz','+2 per XP mission')]];
    const count=r.votes.solar+r.votes.lunar;
    return `<section class="ob-card">${tag(t('ÚTVONALSZAVAZÁS','ROUTE VOTE'))}
      <h2>${n<4?t('Merre tovább?','Which way next?'):t('Az utolsó szakasz','Final approach')}</h2>
      <p>${r.bonus?t('Aktív bónusz','Active bonus')+' · '+options.find(o=>o[0]===r.bonus)[3]+'. ':''}
      ${n<4?t('A következő bolygónál a többség választ bónuszt a következő szakaszra. Döntetlennél a Napút nyer.','The majority chooses the next sector’s bonus when you arrive. Ties favor Solar.'):
        t('A közös cél már közel van. Még egy utolsó összefogás kell!','One last push to reach NEXA Prime!')}</p>
      ${n<4?options.map(([key,symbol,title,bonus])=>`<button data-action="${key}" class="ob-vote" aria-pressed="${r.me?.vote===key}" ${r.me?.joined?'':'disabled'}>
        <span>${symbol}</span><strong>${title}<small>${bonus}</small></strong><b>${r.votes[key]}</b>
        <i style="width:${count?r.votes[key]*100/count:0}%"></i></button>`).join(''):''}
      <small>${n<4?t('A voksod érkezésig módosítható.','Change your vote until arrival.'):''}</small>
    </section>`;
  }
  function missions(r) {
    const m=r.me;
    return `<section class="ob-card">${tag(t('MAI FELADATOK','DAILY MISSIONS'))}<h2>${t('Energiaforrások','Energy sources')}</h2>
      ${r.missions.filter(o=>o.key==='signal'||state.sources.includes(o.key)).map(o=>`<div class="ob-line ob-task ${o.done?'earned':''}">
      <span>${o.done?'✓':'○'}　${missionNames[o.key]}</span><b>+${o.value} ⚡</b></div>`).join('')}
      <p>${state.sources.length?t('A bekapcsolás után forrásonként az első nyilvános XP-jóváírás számít naponta. Nem költöd el az XP-det.',
        'Opt in to count the first public XP award per source each day. This never spends your XP.'):
        t('Az XP-küldetésekhez a szerveren aktív szintrendszer kell.','XP missions require leveling on this server.')}</p>
      ${m?.joined&&(state.sources.length||m.tracking)?action('track',m.tracking?t('XP-követés kikapcsolása','Stop XP tracking'):t('XP-követés bekapcsolása','Enable XP tracking'),'ob-wide'):''}
    </section>`;
  }
  function passportPanel(r) {
    const m=r.me;
    return `<section class="ob-card">${tag(t('CSILLAGÚTLEVÉL','STAR PASSPORT'))}
      <h2>${m?.badges.length||0} / 4 ${t('jelvény','badges')}</h2>
      <div class="ob-badges">${Object.entries(titles).map(([k,label],i)=>`<div class="${m?.badges.includes(k)?'got':''}"><span>${['✦','☄','✧','♛'][i]}</span>${label}</div>`).join('')}</div>
      ${m?action('save',t('Útlevél letöltése','Download passport')+' ↓','ob-wide'):''}
      ${m?.joined?action('leave',t('Kilépés az expedícióból','Leave expedition'),'ob-quiet ob-wide'):''}
    </section>`;
  }
  function forecasts(r) {
    const left=Math.max(1,Math.ceil((r.end-currentTime())/86400000));
    const pace=Math.ceil((r.goal-r.points)/left);
    return `<section class="ob-card">${tag(t('NAVIGÁTOR','NAVIGATOR'))}
      <h2>${pace} ⚡ / ${t('nap','day')}</h2>
      <p>${t(`Ennyi kell átlagosan a célhoz a hátralévő ${left} napban. A jelenlegi bónusszal naponta ${Math.ceil(pace/r.missions[0].value)} jel önmagában is elég lenne.`,
        `Daily pace for the remaining ${left} days. At the current bonus, ${Math.ceil(pace/r.missions[0].value)} beacons a day would cover this.`)}</p>
      ${state.ai && r.me?.joined?`${action('plan','✦　'+t('Programötlet a NEXA AI-tól','Ask NEXA AI for an event'),'ob-wide')}
        <small>${t('A Gemini csak a játék összesített számait kapja meg.','Gemini only receives aggregate game numbers.')}</small>`:''}
      ${idea?`<p class="ob-idea">${esc(idea)}</p>`:''}
    </section>`;
  }
  function alliance(r) {
    const allowed=state.manager && r.host && !r.detached && state.canPartner;
    const name=esc(r.ally||t('Második legénység','Second crew'));
    return `<section class="ob-card">${tag(t('SZÖVETSÉG','ALLIANCE'))}<h2>${r.ally?name:r.detached?t('Lezárult','Ended'):t('Két szerver, egy cél','Two servers, one goal')}</h2>
      ${r.ally?`<div class="ob-line"><b>${esc(state.guild)}</b><span>${r.host?r.points-r.guestPoints:r.guestPoints} ⚡</span></div>
        <div class="ob-line"><b>${name}</b><span>${r.host?r.guestPoints:r.points-r.guestPoints} ⚡</span></div>`:`<p>${t('A két szerver kezelői együtt dönthetnek a társulásról.','Managers on both servers decide whether to team up.')}</p>`}
      <p>${t('Csak a szerver neve és a közös játék összesített adatai láthatók.','Only the server name and aggregate game data are shared.')}</p>
      ${allowed&&!r.ally?r.request?`<p><b>${esc(r.request.name)}</b> · ${esc(r.request.guild)}</p>
        ${action('accept',t('Jóváhagyás','Approve'),'primary')} ${action('cancel',t('Elutasítás','Decline'))}`:
        `${action('invite',t('Egyszeri kód létrehozása','Create single-use code'),'ob-wide')}
        ${r.inviteUntil?`${secret?' <code>'+esc(secret)+'</code>':''}<small>${t('Csak a partner kezelőjének add át! Lejárat','Share only with the other manager. Expires')} · ${time(r.inviteUntil)}</small>
        ${action('cancel',t('Kód visszavonása','Revoke code'))}`:''}`:''}
    </section>`;
  }
  function lobby() {
    if (trial) return '';
    if (!state.manager) return `<section class="ob-card"><h2>${t('Várakozás az indulásra','Waiting for launch')}</h2><p>${t('A szerver kezelője indíthat új expedíciót.','A server manager can start a new expedition.')}</p></section>`;
    return `<div class="ob-grid ob-setup">
      <form class="ob-card" data-form="create">${tag(t('SZERVERKEZELŐ','SERVER MANAGER'))}<h2>${t('Új expedíció','New expedition')}</h2>
      <label>${t('Az út neve','Expedition name')}<input name="title" maxlength="48" required value="Horizont 2027"></label>
      <div class="ob-line"><label>${t('Energiacél','Energy goal')}<input type="number" name="goal" value="150" min="50" max="50000" required></label>
      <label>${t('Időtartam','Duration')}<select name="days">${[7,14,28].map(n=>`<option value="${n}" ${n===14?'selected':''}>${n} ${t('nap','days')}</option>`).join('')}</select></label></div>
      <p class="ob-hint"></p><button class="primary">${t('Indítás','Launch')}　↗</button></form>
      ${state.canPartner?`<form class="ob-card" data-form="request">${tag(t('SZÖVETSÉG','ALLIANCE'))}
      <h2>${t('Van meghívód?','Have an invite?')}</h2>
      <p>${t('Kérj kódot a másik szerver kezelőjétől. A jóváhagyásra a kód létrehozásától tíz perc van.','Ask the other manager for a code. Approval is due within ten minutes of issue.')}</p>
      <label>${t('Egyszeri kód','Single-use code')}<input name="code" autocomplete="off" spellcheck="false" required pattern="[a-f0-9]{24}" maxlength="24"></label>
      <button>${t('Csatlakozási kérelem','Request alliance')}</button></form>`:''}</div>`;
  }
  function hint() {
    const f=view.querySelector('[data-form="create"]');
    if (!f) return;
    const n=Math.ceil(f.elements.goal.value/3/f.elements.days.value);
    f.querySelector('.ob-hint').textContent=t(`Bónuszok nélkül napi ${n} jeladás elég a célhoz.`,`${n} daily beacons will reach the goal without bonuses.`);
  }
  function archive() {
    const reasons={left:t('Kiváltatok','Withdrew'),stopped:t('Leállítva','Stopped'),win:'✦ NEXA Prime',timeout:t('Lejárt','Expired')};
    return !state.archive.length?'':`<section class="ob-history">${tag(t('ÚTINAPLÓ　 /　 30 NAP','FLIGHT LOG　 /　 30 DAYS'))}
      ${state.archive.map((item,i)=>`<div class="ob-line"><strong>${esc(item.title)}</strong><span>${time(item.end)} · ${reasons[item.reason]}</span>
      <span>${item.worlds}/5　${item.points} / ${item.goal} ⚡</span>
      ${item.log.length?action('replay',t('Út visszajátszása','Replay voyage'),'','data-pos="'+i+'"'):''}
      ${item.score?action('saved',t('Útlevél','Passport')+' · '+item.score+' ↓','','data-pos="'+i+'"'):''}</div>`).join('')}</section>`;
  }
  function replay(item) {
    // Replay the real votes and milestones locally. No new scores or messages.
    let index=0,interval;
    const count=item.log.length;
    dialog.classList.add('ob-replay');
    dialog.innerHTML=`<div class="ob-line"><div>${tag('ORBIT　 /　 REPLAY')}<h2>${esc(item.title)}</h2></div>
      <button data-close>${t('Bezárás','Close')}</button></div>
      <div class="ob-map"><canvas aria-hidden="true"></canvas></div>
      <div class="ob-controls">${names.slice(0,count).map((name,i)=>`<button data-step="${i}">${name}</button>`).join('')}</div>
      <div role="status" class="ob-scene"></div>`;
    const canvas=dialog.querySelector('canvas'),buttons=dialog.querySelectorAll('[data-step]');
    const show=i=>{
      index=i;
      const at=item.log[i];
      paint(canvas,{log:item.log.slice(0,i+1),goal:item.goal,points:at.points,next:Math.ceil(item.goal*(i+2)/5)});
      buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));
      dialog.querySelector('.ob-scene').innerHTML=`<h2>0${i+1}　${names[i]}</h2><p>${time(at.at)}　·　${at.points} ⚡</p>
        ${i===4?t('Mind az öt bolygót elértétek!','All five planets reached!'):
          `☀ ${at.solar}　 ☾ ${at.lunar}　 ·　${at.route==='lunar'?t('Holdút','Lunar'):at.route==='solar'?t('Napút','Solar'):t('Bónusz nélkül','No bonus')}`}`;
      if (i===count-1) clearInterval(interval);
    };
    buttons.forEach((b,i)=>b.onclick=()=>{clearInterval(interval);show(i);});
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    const resize=new ResizeObserver(()=>show(index));
    dialog.onclose=()=>{clearInterval(interval);resize.disconnect();dialog.classList.remove('ob-replay');};
    dialog.showModal();
    resize.observe(canvas);
    if (count>1 && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      interval=setInterval(()=>show(index+1),2800);
  }
  function render() {
    observer?.disconnect();
    const r=state.run,win=!r&&state.archive[0]?.reason==='win';
    view.innerHTML=`<header class="ob-top">
      <div class="ob-brand"><i></i>NEXA　<span>ORBIT</span><small>2027</small></div>
      ${trial?`<div class="ob-controls"><b>DEMÓ</b>${r?action('wave','+ Csapatjelek')+action('nextDay','Következő nap →'):''}${action('restart','↺ Újrakezdés')}</div>`:
        `<div class="ob-controls"><a href="/orbit">${t('Szerverváltás','Change server')}</a>${action('refresh','↻ '+t('Frissítés','Refresh'))}</div>`}</header>
      <div class="ob-hero"><div>${tag(esc(state.guild)+(r?.ally?'　 ×　 '+esc(r.ally):''))}
        <h1>${r?esc(r.title):win?t('Célba értünk!','We made it!'):t('Irány a NEXA Prime','Set course for NEXA Prime')}</h1>
        ${r?`<div class="ob-sub"><span>${r.count} ${t('pilóta','pilots')}</span>　·　${t('Határidő','Ends')}　${time(r.end)} (Budapest)</div>`:
          `<p>${win?t('Mind az öt bolygót elértétek. Töltsd le az útleveled az útinaplóból!','You reached all five worlds. Get your passport from the flight log!'):
            t('Öt bolygó, közös döntések. A napi jeladás XP nélkül is működik.','Five planets, shared decisions. No XP needed for daily beacons.')}</p>`}
      </div>${r?`<div class="ob-energy">${tag(t('KÖZÖS ENERGIA','CREW ENERGY'))}
        <div class="ob-line"><b>${number(r.points)} <small>/ ${number(r.goal)} ⚡</small></b><span>${pct(r)}%</span></div>
        <div class="ob-bar"><i style="width:${pct(r)}%"></i></div></div>`:''}</div>
      ${r?map(r):win?map(state.archive[0]):''}
      ${r?`<div class="ob-grid">${crew(r)+vote(r)+missions(r)+passportPanel(r)+forecasts(r)+alliance(r)}</div>`:''}
      ${archive()}${r?state.manager?action('end',r.host?t('Expedíció lezárása','End expedition'):t('Kilépés a szövetségből','Leave alliance'),'ob-quiet'):'' :lobby()}
      ${trial?'<small class="ob-foot">Interaktív előnézet · A demó adatai a böngészőben maradnak és újratöltéskor törlődnek.</small>':''}`;
    hint();
    if (r||win) {
      const canvas=view.querySelector('canvas'),s=r||state.archive[0];
      detail(s);
      observer=new ResizeObserver(()=>paint(canvas,s));
      observer.observe(canvas);
    }
  }
  function confirmAction(type,params,send) {
    const r=state.run;
    const share=t('A két szerver látja egymás nevét, a közös expedíció nevét és összesített eredményeit.',
      'Both servers will see each other’s names, the shared expedition title and aggregate progress.');
    const text={
      create:t('Induljon az expedíció ezen a szerveren?','Launch on this server?')+` ${params.title} · ${params.goal} ⚡ · ${params.days} ${t('nap','days')}`,
      leave:t('Kilépsz? A szavazatod törlődik, az XP-követés leáll. A megszerzett energia megmarad.','Leave? Your vote is removed and XP tracking stops. Earned energy stays.'),
      end:r?.host?t('Lezárod ezt az expedíciót minden résztvevő szerveren? Nem folytatható.','End the expedition for all participating servers? This cannot be undone.'):
        t('A szervered kilép a szövetségből. A másik csapat folytathatja az utat.','Your server will leave the alliance. The host can continue alone.'),
      request:t('Elküldöd a szerver nevét és azonosítóját a meghívónak? ','Share the server name and ID with the host? ')+share,
      invite:t('Új kódot készítesz? Ez felülírja az előzőt. A csatlakozást neked kell jóváhagynod.','Issue a new code? This replaces the previous one. You must still approve the request.'),
      accept:`${r?.request?.name} · ${r?.request?.guild} — ${share}`
    }[type];
    if (!text) return send();
    dialog.innerHTML=`<form method="dialog"><h2>NEXA ORBIT</h2><p>${esc(text)}</p>
      <div class="ob-controls"><button value="cancel" autofocus>${t('Mégse','Cancel')}</button><button class="primary" value="ok">${t('Megerősítés','Confirm')}</button></div></form>`;
    dialog.returnValue='';
    dialog.onclose=()=>{if(dialog.returnValue==='ok')send();};
    dialog.showModal();
  }
  async function load(type='',params={},silent=false) {
    if (busy||dialog.open) return;
    busy=true;
    if (!silent) view.setAttribute('aria-busy','true');
    let retry=false;
    try {
      let data;
      if (trial) data=trial.request(type,params);
      else {
        const response=await fetch(api,{method:type?'POST':'GET',credentials:'same-origin',cache:'no-store',
          signal:AbortSignal.timeout(25000),body:type?new URLSearchParams({csrf:root.dataset.csrf,action:type,...params}):undefined});
        if ([401,403,404].includes(response.status)) {
          state=null;idea=secret=signature='';observer?.disconnect();
          view.innerHTML=`<a href="/orbit">${t('Vissza a szerverválasztáshoz','Back to servers')} →</a>`;
        }
        data=await response.json();
        if (!response.ok) {
          retry=response.status===409 && !!type && !!state?.run;
          note(response.status===401?t('Jelentkezz be újra.','Sign in again.'):data.error,true);
          return;
        }
      }
      const {state:updated,result}=data;
      const sig=JSON.stringify(updated);
      if (silent && (sig===signature||view.querySelector('form:focus-within'))) return;
      const before=state?.run,after=updated.run;
      if (before?.id!==after?.id || type==='restart') {idea=secret='';selected=null;}
      if (before?.log.length!==after?.log.length) {
        selected=null;idea='';
        if (after?.log.length && before) note('✦　'+names[after.log.length-1]+' '+t('elérve!','reached!'));
      } else if (result.base) note('+'+result.base+' ⚡'+(result.extra?t('　+3 közös bónusz','　+3 team bonus'):''));
      if (result.requested) note(t('Kérelem elküldve. Várj a másik szerver jóváhagyására.','Request sent. Waiting for the host to approve.'));
      if (before?.inviteUntil!==after?.inviteUntil) secret='';
      if (result.code) secret=result.code;
      if (!updated.manager||after?.request||after?.ally||type==='cancel') secret='';
      if (!updated.ai || !after?.me?.joined) idea='';
      else if (result.idea) idea=result.idea;
      state=updated;signature=sig;
      const focus=document.activeElement?.dataset.action;
      render();
      if (focus) [...view.querySelectorAll('[data-action]')].find(btn=>btn.dataset.action===focus)?.focus({preventScroll:true});
      if (before && !after) root.scrollIntoView();
    } catch {
      note(t('Nem sikerült frissíteni a térképet. Próbáld újra.','Could not update the map. Try again.'),true);
      if (!state) view.innerHTML=action('refresh',t('Újra','Retry'));
    } finally {
      busy=false;view.removeAttribute('aria-busy');
      if (retry) void load();
    }
  }
  function perform(type,values={}) {
    const r=state.run;
    const params={id:r?.id||'',...values,confirm:true};
    if (type==='track') params.enabled=!r.me.tracking;
    if (type==='accept') Object.assign(params,{request:r.request.id,guild:r.request.guild});
    if (type==='solar'||type==='lunar') {params.sector=r.log.length;params.route=type;type='vote';}
    confirmAction(type,params,()=>void load(type,params));
  }
  view.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if (!btn || busy) return;
    if (btn.hasAttribute('data-planet')) {selected=Number(btn.dataset.planet);detail(state.run||state.archive[0]);return;}
    const type=btn.dataset.action;
    if (!type) return;
    if (type==='refresh') return void load();
    if (type==='replay') return replay(state.archive[Number(btn.dataset.pos)]);
    if (type==='saved'||type==='save') return passport(type==='saved'?state.archive[Number(btn.dataset.pos)]:state.run,hu);
    perform(type);
  });
  view.addEventListener('input',hint);
  view.addEventListener('submit',e=>{
    e.preventDefault();
    if (!busy) perform(e.target.dataset.form,Object.fromEntries(new FormData(e.target)));
  });
  void load();
  if (!trial) setInterval(()=>{
    if (state && !document.hidden && !view.querySelector('form:focus-within')) void load('',{},true);
  },25000);
})();
