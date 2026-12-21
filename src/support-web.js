'use strict';
const crypto=require('node:crypto');
const {esc}=require('./platform-web');
const {invite}=require('./support-hub');

function labels(lang){
  const t=(en,hu)=>lang==='hu'?hu:en;
  return {t,
    states:{open:t('Open','Nyitott'),pending:t('Pending','Várakozik'),closed:t('Closed','Lezárt'),
      deleting:t('Deleting','Törlés alatt'),deleted:t('Deleted','Törölt')},
    priorities:{low:t('Low','Alacsony'),normal:t('Normal','Normál'),high:t('High','Magas'),urgent:t('Urgent','Sürgős')},
    categories:{technical:t('Technical help','Technikai segítség'),bug:t('Bug report','Hibajelentés'),
      partnership:t('Partnership','Partnerség'),other:t('Other','Egyéb')}
  };
}
const csrf=session=>`<input type="hidden" name="csrf" value="${esc(session.csrf)}">`;
const options=(items,selected)=>Object.entries(items).map(([id,label])=>
  `<option value="${id}"${selected===id?' selected':''}>${esc(label)}</option>`).join('');
function time(value,lang){
  if(!value||!Number.isFinite(Date.parse(value)))return '';
  const date=new Date(value);
  return `<time datetime="${date.toISOString()}">${esc(date.toLocaleString(lang==='hu'?'hu-HU':'en-GB',{timeZone:'Europe/Budapest',dateStyle:'medium',timeStyle:'short'}))}</time>`;
}
function heading(title,detail,actions,kicker='NEXA · SUPPORT'){
  return `<div class="page-head"><div><div class="section-kicker">${esc(kicker)}</div>
    <h1>${esc(title)}</h1><p class="muted">${esc(detail)}</p>
    <div class="actions">${actions}</div></div></div>`;
}
function inbox(data,base,lang,{staff=false,guild=false}={}){
  const {t,states,priorities,categories}=labels(lang);
  const {rows,counts,total,status,priority,search,page,pages}=data;
  function link(state,n=1){
    const params=new URLSearchParams();
    if(search)params.set('q',search);
    if(priority)params.set('priority',priority);
    if(state)params.set('status',state);
    if(n>1)params.set('page',String(n));
    return base+(params.size?'?'+esc(params.toString()):'')+'#inbox';
  }
  const prompt=staff?t('Ticket, subject, user or agent','Jegyszám, tárgy, ügyfél vagy ügyintéző'):t('Ticket number or subject','Jegyszám vagy tárgy');
  return `<section class="card section n6-inbox" id="inbox">
    <div class="n6-row"><h2>${staff?t('Queue','Ügyfélszolgálati sor'):t('My tickets','Saját ticketjeim')}</h2>
      ${guild?`<a class="btn secondary" href="#new-ticket">＋ ${t('New ticket','Új ticket')}</a>`:''}</div>
    <form class="n6-query" method="get" action="${base}#inbox">
      <input type="search" name="q" value="${esc(search)}" aria-label="${prompt}" placeholder="${prompt}" maxlength="100">
      ${status?`<input type="hidden" name="status" value="${status}">`:''}
      ${guild?'':`<select aria-label="${t('Priority','Prioritás')}" name="priority"><option value="">${t('All priorities','Minden prioritás')}</option>${options(priorities,priority)}</select>`}
      <button class="btn" type="submit">${t('Search','Keresés')}</button>
      ${search||priority||status?`<a class="btn secondary" href="${base}#inbox">${t('Reset','Alaphelyzet')}</a>`:''}
    </form>
    <nav class="n6-ticket-tabs" aria-label="${t('Filter tickets by status','Szűrés állapot szerint')}">
      ${['','open','pending','closed'].map(state=>`<a href="${link(state)}"${state===status?' aria-current="page"':''}>
        ${state?states[state]:t('All','Összes')} <b>${state?counts[state]||0:total}</b></a>`).join('')}
    </nav>
    <div class="n6-cases">${rows.map(r=>`<a class="n6-case" href="${base}/${esc(r.id)}">
      <span class="n6-ticket-id">#${esc(r.id)}</span><span class="n6-subject"><strong>${esc(r.subject||'Ticket')}</strong>
      <small>${[staff?r.username:'',categories[r.category]||r.category,priorities[r.priority],staff?r.assigned_name:''].filter(Boolean).map(esc).join(' · ')} ${time(r.updated_at,lang)}</small></span>
      <span class="n6-status" data-status="${esc(r.status)}">${esc(states[r.status]||r.status)}</span><span aria-hidden="true">→</span>
      </a>`).join('') || `<div class="n6-empty">${search||priority||status?t('No matches. Try another filter.','Nincs találat. Próbálj másik szűrőt.'):
        staff?t('The queue is empty.','Nincs beérkezett ügy.'):t('Your first ticket will appear here.','Az első ticketed itt fog megjelenni.')}</div>`}</div>
    ${pages>1?`<div class="n6-row">${page>1?`<a class="btn secondary" href="${link(status,page-1)}">← ${t('Previous','Előző')}</a>`:''}
      <span>${page} / ${pages}</span>
      ${page<pages?`<a class="btn secondary" href="${link(status,page+1)}">${t('Next','Következő')} →</a>`:''}</div>`:''}
    </section>`;
}
function start(session,data,{error='',values=null,provider=null}={}){
  const {t,categories,priorities}=labels(session.language);
  const get=(key,fallback='')=>values?.get(key)??fallback;
  const key=get('request_key');
  const more=['steps','expected','server_id'].some(k=>get(k));
  return `<div class="n6-desk">${heading(t('NEXA support','NEXA ügyfélszolgálat'),
    t('Contact the NEXA team here. For a specific community, open a server ticket.','Itt a NEXA csapatát éred el. Ha egy közösség moderátorainak írnál, válaszd a szerveres ügyeket.'),
    `<a class="btn" href="#new-ticket">＋ ${t('New ticket','Új ticket')}</a>
      <a class="btn secondary" href="/helpdesk">${t('Server tickets','Szerveres ügyek')}</a>
      <a class="btn secondary" href="${esc(invite())}">Discord ↗</a>`)}
    <div class="n6-desk-grid">
    ${inbox(data,'/support',session.language)}
    <section class="card section" id="new-ticket"><div class="section-kicker">NEXA SUPPORT</div><h2>${t('Open a ticket','Új ticket nyitása')}</h2>
    <p class="muted">${t('This creates a private conversation on NEXA Support. Never include a password or token.',
      'A NEXA Support szerverén privát beszélgetés nyílik. Jelszót vagy tokent ne küldj.')}</p>
    ${error?`<div class="notice warn" role="alert">${esc(error)}</div>`:''}
    <form method="post" action="/support">${csrf(session)}
      <input type="hidden" name="request_key" value="${/^[a-zA-Z0-9_-]{16,80}$/.test(key)?key:crypto.randomUUID()}">
      <label>${t('Subject','Tárgy')}<input name="subject" required minlength="3" maxlength="100" value="${esc(get('subject'))}" placeholder="${t('What happened?','Mi történt?')}"></label>
      <div class="n6-pair">
        <label>${t('Category','Kategória')}<select name="category">${options(categories,get('category'))}</select></label>
        <label>${t('Priority','Prioritás')}<select name="priority">${options(priorities,get('priority','normal'))}</select></label>
      </div>
      <label>${t('Description','Leírás')}<textarea name="content" rows="5" minlength="5" maxlength="4000" required>${esc(get('content'))}</textarea></label>
      <details ${more||get('category')==='bug'?'open':''}><summary>${t('Server and steps to reproduce (optional)','Szerver és hibaleírás (opcionális)')}</summary>
        <label>${t('Discord server ID','Discord-szerverazonosító')}<input name="server_id" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22" value="${esc(get('server_id'))}"></label>
        <label>${t('Steps to reproduce','Hogyan idézhető elő?')}<textarea name="steps" maxlength="1000">${esc(get('steps'))}</textarea></label>
        <label>${t('Expected result','Mit vártál?')}<textarea name="expected" maxlength="1000">${esc(get('expected'))}</textarea></label>
      </details>
      ${provider?`<label class="n6-ai"><input name="ai_provider" type="checkbox" value="${esc(provider.id)}"${!values||get('ai_provider')===provider.id?' checked':''}>
        <span>${t('Start with NEXA AI','Először a NEXA AI válaszoljon')}<small>${esc(provider.name)} ${t('processes these messages. You can ask for a human anytime. Urgent and partnership requests go directly to staff.',
          'dolgozza fel az üzeneteket. Bármikor kérhetsz ügyintézőt. A sürgős és partnerügyek közvetlenül a csapathoz kerülnek.')}</small></span></label>`:''}
      <button class="btn" type="submit">${t('Send request','Ticket megnyitása')} →</button>
    </form></section></div></div>`;
}
function queue(session,data,moderation){
  const {t}=labels(session.language);
  return `<div class="n6-desk">${heading(t('Support inbox','Beérkezett ticketek'),
    t('Manage assignments and reply to NEXA customers.','Ügyek átvétele, válaszadás és a csapat belső jegyzetei.'),
    `<a class="btn secondary" href="/owner/support/options">${t('Workflow settings','Ügykezelés beállításai')}</a>
      <a class="btn secondary" href="/owner">← Owner Center</a>`,'OWNER CENTER · SUPPORT')}
    ${inbox(data,'/owner/support',session.language,{staff:true})}${moderation}</div>`;
}

function controls(ticket,session,url){
  const {t,states,priorities}=labels(session.language);
  const action=(key,text,cl='secondary')=>`<button class="btn ${cl}" name="action" value="${key}">${text}</button>`;
  const form=fields=>`<form method="post" action="${url}/manage">${csrf(session)}
    <input type="hidden" name="revision" value="${Number(ticket.revision)}">${fields}</form>`;
  return `<section class="card section n6-tools" data-support-controls><h2>${t('Manage ticket','Ügykezelés')}</h2>
    <a class="notice warn" href="${url}" data-support-stale hidden>${t('This ticket changed. Reload before editing.','Változott a ticket. Módosítás előtt kattints ide a frissítéshez.')}</a>
    ${form(`<div class="actions">${action('claim',t('Claim','Átveszem'),'')}${action('unclaim',t('Unassign','Leadás'))}</div>`)}
    ${form(`<label>${t('Agent Discord ID','Ügyintéző Discord-azonosítója')}<input name="assignee_id" inputmode="numeric" maxlength="22" required pattern="[0-9]{16,22}"></label>
      ${action('assign',t('Assign','Kijelölés'))}`)}
    ${form(`<label>${t('Priority','Prioritás')}<select name="value">${options(priorities,ticket.priority)}</select></label>
      ${action('priority',t('Save priority','Prioritás mentése'))}`)}
    ${form(`<label>${t('Status','Állapot')}<select name="status_value">${options(Object.fromEntries(['open','pending','closed'].map(k=>[k,states[k]])),ticket.status)}</select></label>
      <label>${t('Reason (required to close)','Indok (lezáráskor kötelező)')}<textarea name="close_reason" maxlength="1000">${esc(ticket.close_reason)}</textarea></label>
      ${action('status',t('Save status','Állapot mentése'))}`)}
    ${form(action('sync',t('Repair Discord sync','Discord-szinkron javítása')))}
    ${['closed','deleting'].includes(ticket.status)?`<details><summary>${t('Delete ticket','Ticket törlése')}</summary>
      ${form(`<label>${t('Confirm with TORLES','Megerősítéshez írd be, hogy TORLES')}<input name="confirmation" maxlength="6" pattern="TORLES" required autocomplete="off"></label>${action('delete',t('Delete','Törlés'),'danger')}`)}</details>`:''}
    </section>`;
}
function messageKind(m,staff,lang){
  const {t}=labels(lang);
  if(m.internal)return ['note',t('Internal note','Belső jegyzet')];
  if(m.source==='web')return [staff?'them':'me',t('Customer','Ügyfél')];
  if(m.source==='system')return ['system','NEXA'];
  return [staff?'me':'them','Support'];
}
function thread(session,data,{staff=false,rating=false}={}){
  const {ticket:a,messages,historyPage,previous}=data;
  const lang=session.language,{t,states,priorities,categories}=labels(lang);
  const base=staff?'/owner/support':'/support',url=base+'/'+a.id;
  const canReply=['open','pending'].includes(a.status);
  const note=t('Internal note','Belső jegyzet'),reply=t('Send reply','Válasz küldése');
  const facts=a.form_data||{};
  const field=(label,value)=>value?`<dt>${label}</dt><dd>${esc(value)}</dd>`:'';
  const details=field(t('Server ID','Szerverazonosító'),facts.serverId)+field(t('Steps','Lépések'),facts.steps)+field(t('Expected result','Elvárt működés'),facts.expected);
  const human=!staff&&a.ai_state==='active'&&!a.assigned_to&&!a.first_response_at;
  return `<div class="n6-desk" data-live-support data-history-page="${historyPage?1:0}" data-ticket-id="${a.id}" data-staff="${staff?1:0}"
    data-current-revision="${Number(a.revision)}" data-ticket-status="${esc(a.status)}">
    ${heading(a.subject,staff?a.username+' · '+a.user_id:t('Private conversation with the NEXA team','Privát beszélgetés a NEXA csapatával'),
      `<a class="btn secondary" href="${base}">← ${t('Inbox','Ticketek')}</a>
      ${staff?'':`<a class="btn secondary" href="${url}/transcript">${t('Export conversation','Beszélgetés letöltése')}</a>`}`,'NEXA SUPPORT · #'+a.id)}
    <div class="n6-desk-grid">
      <section class="card section n6-thread">
        <div class="n6-row"><h2>${t('Conversation','Beszélgetés')}</h2>
          <small data-live-sync>${historyPage?t('History','Előzmények'):t('Connecting','Kapcsolódás')}</small></div>
        <div class="actions">${previous?`<a class="btn secondary" href="${url}?before=${esc(previous)}">${t('Older messages','Korábbi üzenetek')}</a>`:''}
          ${historyPage?`<a class="btn" href="${url}">${t('Latest messages','Legfrissebb üzenetek')}</a>`:''}</div>
        <div data-support-messages role="log" tabindex="0" aria-label="${t('Messages','Üzenetek')}">
          ${messages.map(m=>{
            const [kind,source]=messageKind(m,staff,lang);
            return `<article class="n6-msg" data-kind="${kind}"><small>${source} · ${esc(m.author_name||'NEXA')} · ${time(m.created_at,lang)}</small>
              <p>${esc(m.content)}</p></article>`;
          }).join('')}
        </div>
        ${historyPage?'':`<div data-support-composer ${canReply?'':'hidden'}>
          <form method="post" action="${url}/reply">${csrf(session)}
            <label>${staff?t('Reply to customer','Válasz az ügyfélnek'):t('Your reply','Válaszod')}
              <textarea name="content" rows="3" maxlength="4000" required></textarea></label>
            <button type="submit" class="btn">${reply} →</button>
          </form>
          ${human?`<form method="post" action="${url}/human" data-support-human>${csrf(session)}
            <button class="btn secondary" type="submit">${t('Talk to a person','Emberi ügyintézőt kérek')}</button></form>`:''}
        </div>`}
        <div class="notice" data-support-closed ${canReply?'hidden':''}>${t('Ticket closed','Lezárt ticket')}
          <span data-close-reason>${esc(a.close_reason)}</span></div>
        ${rating?`<form method="post" action="${url}/rate" data-rating ${a.status==='closed'&&!a.rating?'':'hidden'}>${csrf(session)}
          <label>${t('Rate your experience','Értékeld az ügyintézést')}<select name="rating">${[5,4,3,2,1].map(n=>`<option value="${n}">${n} / 5</option>`).join('')}</select></label>
          <label>${t('Comment','Megjegyzés')}<textarea name="comment" maxlength="1000"></textarea></label>
          <button type="submit" class="btn">${t('Submit rating','Értékelés elküldése')}</button></form>`:''}
        ${staff?`<details class="n6-note"><summary>${note}</summary><form method="post" action="${url}/note">${csrf(session)}
          <label>${t('Only the support team sees this.','Az ügyfél nem látja ezt a jegyzetet.')}<textarea required name="content" maxlength="4000"></textarea></label>
          <button type="submit" class="btn secondary">${t('Save note','Jegyzet mentése')}</button></form></details>`:''}
      </section>
      <div class="n6-ticket-side"><section class="card section"><div class="n6-row"><h2>${t('Ticket details','Ügyadatok')}</h2>
        <span class="n6-status" data-status="${esc(a.status)}" data-support-status>${esc(states[a.status]||a.status)}</span></div>
        <dl>${field(t('Category','Kategória'),categories[a.category]||a.category)}
          <dt>${t('Priority','Prioritás')}</dt><dd data-support-priority>${esc(priorities[a.priority])}</dd>
          <dt>${t('Agent','Ügyintéző')}</dt><dd data-support-assignee>${esc(a.assigned_name||t('Unassigned','Nincs kijelölve'))}</dd>
          <dt>${t('First response target','Első válasz célideje')}</dt><dd data-support-target>${a.metrics?.targetHours||24} ${t('hours','óra')}</dd>
          ${field(t('Rating','Értékelés'),a.rating?Number(a.rating)+'/5':'')}${details}</dl>
        <p class="notice warn" data-support-delay ${a.metrics?.overdue?'':'hidden'}>${t('Response overdue','A válasz határideje lejárt.')}</p>
        <p class="muted" data-support-delivery>${a.discord_state==='synced'?t('Synced with Discord','Discorddal szinkronizálva'):
          t('Saved here. Waiting for Discord sync.','Mentve. A Discord-szinkronra még várni kell.')}</p>
      </section>${staff?controls(a,session,url):''}</div>
    </div></div>`;
}
module.exports={start,queue,inbox,heading,thread,messageKind,labels};
