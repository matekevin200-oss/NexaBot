'use strict';
const fs=require('node:fs');
const {resolve}=require('node:path');
let styles;
const css=()=>styles??=fs.readFileSync(resolve('assets/nexa-midnight.css'),'utf8');
function banner(language,now,target,full=false,external=false) {
  const hu=language==='hu',t=(a,b)=>hu?a:b, done=now>=target;
  const labels=t(['nap','óra','perc','másodperc'],['days','hours','minutes','seconds']);
  const seconds=Math.max(0,Math.ceil((target-now)/1000));
  const digits=[Math.floor(seconds/86400),Math.floor(seconds/3600)%24,Math.floor(seconds/60)%60,seconds%60];
  const title=t('Visszaszámlálás 2027-ig','Countdown to 2027');
  const end=t('Boldog új évet!','Happy New Year!');
  const href='/ujev?lang='+language;
  const heading=full?'h1':'h2';
  return `${external?'':`<style>${css()}</style>`}
    <section class="mn-wrap${full?' mn-large':''}" data-midnight data-target="${target}" data-now="${external?0:now}" data-locale="${language}" data-done="${end}" data-title="${title}" id="nexa-newyear" aria-label="${title}">
      <div class="mn-stage${done?' mn-done':''}" data-stage>
        <canvas aria-hidden="true" width="1600" height="780" data-sky></canvas>
        <div class="mn-inner">
          <div class="mn-kicker"><span>✦</span> NEXA　 /　 BUDAPEST</div>
          <${heading} class="mn-title" data-title-text>${done?end:title}</${heading}>
          <div class="mn-clock" role="timer" aria-live="off"${done?' hidden':''}>
            ${labels.map((label,i)=>`<div><b data-digit>${String(digits[i]).padStart(2,'0')}</b><span>${label}</span></div>`).join('')}
          </div>
          <p class="mn-date">${t('2027. január 1. · budapesti idő szerint','1 January 2027 · Budapest time')}</p>
          <div class="mn-buttons">${full?
            `<button type="button" class="mn-primary" data-full>⛶　${t('Teljes képernyő','Full screen')}</button>
            <button type="button" data-share>${t('Link másolása','Copy link')}</button><a href="#card" class="mn-action">${t('Képeslap','Greeting card')} ↓</a>`:
            `<a class="mn-action mn-primary" href="${href}">${t('Szilveszteri oldal','New Year’s Eve')} ↗</a><a class="mn-action" href="/idokapszula">${t('Levél a jövőbe','Write to your future self')}</a>`}
          </div>
          <output data-share-status aria-live="polite"></output>
        </div>
        <button type="button" class="mn-exit" data-exit hidden>✕　${t('Kilépés','Exit')}</button>
      </div>
    </section>
    ${external?'':'<script defer src="/assets/nexa-midnight.js?v=1"></script>'}`;
}
function celebration(language,now,target) {
  const t=(hu,en)=>language==='hu'?hu:en;
  return banner(language,now,target,true)+`<section class="mn-studio" id="card">
    <div><div class="mn-kicker">✦　NEXA　 /　 STUDIO</div>
    <h2>${t('Saját újévi képeslap','Your New Year card')}</h2>
    <p>${t('Köszöntsd a szerveredet saját üzenettel. A kép a böngésződben készül, a szöveget nem mentjük.',
      'Send your community a personal wish. Your browser creates the image locally. We do not save the text.')}</p>
    <label>${t('Szerver vagy aláírás','Server or signature')}<input data-sign maxlength="36" placeholder="NEXA Community" autocomplete="off"></label>
    <label>${t('Jókívánság','Greeting')}<input data-wish maxlength="76" placeholder="${t('Boldog új évet!','Happy New Year!')}" autocomplete="off"></label>
    <fieldset><legend>${t('Színvilág','Palette')}</legend>
      ${['ice','aurora','gold'].map((v,n)=>`<label class="mn-tone"><input type="radio" name="palette" value="${v}"${n===0?' checked':''}>
        ${t(['Jégkék','Sarki fény','Pezsgő'],['Ice','Aurora','Gold'])[n]}</label>`).join('')}</fieldset>
    <button type="button" class="mn-primary" data-download>↓　${t('Kép mentése','Download PNG')}</button>
    </div>
    <div><canvas width="1600" height="900" data-card aria-label="${t('Képeslap előnézete','Greeting card preview')}"></canvas>
      <small>1600 × 900　·　PNG</small></div>
  </section>`+capsuleLink(language);
}
function capsuleLink(language){
  const t=(hu,en)=>language==='hu'?hu:en;
  return `<section class="mn-invite"><div><div class="mn-kicker">✧　${t('IDŐKAPSZULA','TIME CAPSULE')}</div>
    <h2>${t('Mit üzensz a jövőbeli önmagadnak?','What would you tell your future self?')}</h2>
    <p>${t('Írj egy privát levelet. Nyisd ki újévkor, vagy várj 7, 30 vagy 100 napot.',
      'Seal a private letter. Open it at New Year or in 7, 30 or 100 days.')}</p></div>
    <a class="mn-action mn-primary" href="/idokapszula">${t('Levelet írok','Write a letter')} ↗</a></section>`;
}
function library(language,withStyles=true) {
  const t=(hu,en)=>language==='hu'?hu:en;
  const tools=[
    [t('Ügyfélszolgálat','Support'),t('Ticket nyitása és követése.','Open and track a support request.'),'/support','01'],
    [t('Időkapszula','Time capsule'),t('Írj magadnak egy később nyíló levelet.','Send your future self a private note.'),'/idokapszula','02'],
    [t('Parancstár','Commands'),t('Keress funkciót név vagy leírás alapján.','Find a feature by name or description.'),'/commands','03'],
    [t('Közösségek','Communities'),t('Fedezz fel csatlakozható szervereket.','Discover communities to join.'),'/discover','04']
  ];
  return `${withStyles?`<style>${css()}</style>`:''}<section class="mn-quick"><div class="mn-kicker">NEXA　/　${t('GYORSELÉRÉS','SHORTCUTS')}</div>
    <div class="mn-links">${tools.map(([name,desc,url,i])=>`<a href="${url}"><span>${i}　/　↗</span><strong>${name}</strong><small>${desc}</small></a>`).join('')}</div>
    </section>`;
}
module.exports={banner,celebration,capsuleLink,library,css};
