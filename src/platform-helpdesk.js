const crypto=require('node:crypto');
const core=require('./platform-core'),tickets=require('./platform-tickets');
const config=require('./config');
const {ticketOptions}=require('./workflow-options');
const {esc}=require('./platform-web');
const desk=require('./support-web');
async function open(guild,userId,b){const m=await core.member(guild,userId),c=config.getGuildConfig(guild.id),policy=ticketOptions(c.tickets),type=String(b.type||''),subject=String(b.subject||'').trim(),content=String(b.content||'').trim();if(!config.moduleEnabled(guild.id,'tickets'))core.fail(409,'Tickets disabled / A ticketmodul ki van kapcsolva.');if(!c.tickets.enabledTypes.includes(type))core.fail(400,'Choose an enabled category.','type');if(subject.length<3||subject.length>100)core.fail(400,'Subject: 3–100 characters.','subject');if(content.length<5||content.length>3000)core.fail(400,'Description: 5–3000 characters.','content');const extra={};for(const q of policy.questions){const value=String(b[q.id]||'').trim();if(value.length>1000||q.required&&!value)core.fail(400,'Missing or invalid answer: '+q.label,q.id);extra[q.label]=value;}
 const body={type,subject,content,extra},reserved=await core.reserve(guild.id,userId,b.requestKey,'open-server-ticket',body);if(!reserved.fresh)return reserved.row.result;let output,created=null;
 try{await require('./interactions').createTicket({id:b.requestKey,guild,guildId:guild.id,user:m.user,member:m,client:guild.client,channel:null,deferReply:async()=>{},reply:async p=>{output=p.content;},editReply:async p=>{output=typeof p==='string'?p:p.content;}},type,[{name:'Subject / Tárgy',value:subject},{name:'Description / Leírás',value:content.slice(0,1000)}],{metadata:{subject,content,priority:'normal',extra,webRequestKey:b.requestKey}});created=(await core.query("SELECT id FROM nexabot_tickets WHERE guild_id=$1 AND owner_id=$2 AND form_data->>'webRequestKey'=$3 ORDER BY id DESC LIMIT 1",[guild.id,userId,b.requestKey])).rows[0];if(!created){await core.finish(guild.id,b.requestKey,'done',{saved:false,message:output||'Ticket could not be opened.'});core.fail(409,output||'Ticket could not be opened.');}const result={saved:true,ticketId:created.id,message:output};await core.finish(guild.id,b.requestKey,'done',result);return result;
 }catch(error){if(!error.status)await core.finish(guild.id,b.requestKey,'uncertain',{error:error.message}).catch(()=>null);throw error;}
}
function startForm(session,action,values){const key=values?.get('action')===action?values.get('requestKey')||crypto.randomUUID():crypto.randomUUID();return`<form method="post"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><input type="hidden" name="requestKey" value="${esc(key)}"><input type="hidden" name="action" value="${action}">`;}
async function page(client,session,guild,ticketId,params,{values=null,error=''}={}){
  const lang=session.language,{t,states}=desk.labels(lang);
  const get=(key,fallback='')=>values?.get(key)??fallback;
  const messages=error?`<div class="notice warn" role="alert">${esc(error)}</div>`:'';
  const base=guild?'/helpdesk/'+guild.id:'/helpdesk';
  const heading=desk.heading(guild?guild.name:t('Server tickets','Szerveres ügyek'),
    guild?t('Private tickets with the server team.','Privát ticketek a szerver csapatával.'):
      t('Choose the community whose team you want to contact.','Válaszd ki, melyik közösség csapatával szeretnél beszélni.'),
    `${ticketId?`<a class="btn" href="${base}">← ${t('My tickets','Saját ticketjeim')}</a>`:''}
      ${guild?`<a class="btn secondary" href="/helpdesk">${t('All servers','Összes szerver')}</a>`:''}
      <a class="btn secondary" href="/support">NEXA Support</a>`,'NEXA · HELPDESK');
  if(!guild){
    const servers=(session.guilds||[]).filter(g=>client.guilds.cache.has(g.id));
    const prompt=t('Search servers by name or ID','Keresés szervernév vagy azonosító alapján');
    return `<div class="n6-desk">${heading}${messages}
      ${servers.length?`<input type="search" data-desk-search placeholder="${prompt}" aria-label="${prompt}" hidden>
        <div class="server-grid">${servers.map(g=>`<a class="card helpdesk-server" data-desk-guild="${esc(g.id)}" href="/helpdesk/${esc(g.id)}">
          <span class="helpdesk-server-icon" aria-hidden="true">${esc(Array.from(g.name)[0])}</span>
          <span class="helpdesk-server-copy"><strong>${esc(g.name)}</strong>
            <small>${t('My tickets and new requests','Ticketek és új ügy nyitása')}</small></span><span class="helpdesk-server-arrow" aria-hidden="true">→</span>
        </a>`).join('')}</div>
        <p data-desk-empty hidden>${t('No matching server.','Nincs ilyen szerver.')}</p>`:
        `<p>${t('No shared servers found. Sign in again after joining.','Nincs közös szerver. Csatlakozás után jelentkezz be újra.')}</p>`}</div>`;
  }
  await core.member(guild,session.user.id);
  const c=config.getGuildConfig(guild.id),policy=ticketOptions(c.tickets);
  if(!ticketId){
    const data=await require('./web-support').ticketInbox(session.user.id,params,false,guild.id);
    const enabled=config.moduleEnabled(guild.id,'tickets')&&c.tickets.enabledTypes.length;
    return `<div class="n6-desk">${heading}${messages}<div class="n6-desk-grid">
      ${desk.inbox(data,base,lang,{guild:true})}
      <section class="card section" id="new-ticket"><div class="section-kicker">${esc(guild.name)}</div>
        <h2>${t('Open a new case','Új ügy nyitása')}</h2>
        ${enabled?`${startForm(session,'open',values)}
        <label>${t('Category','Kategória')}<select name="type">${c.tickets.enabledTypes.map(type=>
          `<option value="${esc(type)}" ${get('type')===type?'selected':''}>${esc(c.tickets.labels[type]||policy.customTypes.find(x=>x.key===type)?.label||type)}</option>`
        ).join('')}</select></label>
        <label>${t('Subject','Tárgy')}<input name="subject" value="${esc(get('subject'))}" minlength="3" maxlength="100" required></label>
        <label>${t('Description','Leírás')}<textarea name="content" rows="5" minlength="5" maxlength="3000" required>${esc(get('content'))}</textarea></label>
        ${policy.questions.map(q=>`<label>${esc(q.label)}<textarea name="${esc(q.id)}" maxlength="1000" ${q.required?'required':''}>${esc(get(q.id))}</textarea></label>`).join('')}
        <button class="btn" type="submit">${t('Create private ticket','Privát ticket megnyitása')} →</button></form>`:
          `<p>${t('This server is not accepting new tickets.','Ez a szerver jelenleg nem fogad új ticketeket.')}</p>`}
      </section></div></div>`;
  }
  const r=await tickets.detail(guild,session.user.id,ticketId,params.get('before'),{self:true});
  const ticket=r.ticket,history=params.has('before'),link=base+'/'+ticket.id;
  const closed=['deleted','deleting','closed'].includes(ticket.status);
  const action=ticket.status==='closed'&&policy.allowCreatorReopen?'reopen':!closed&&policy.allowCreatorClose?'close':null;
  return `<div class="n6-desk" ${history?'':`data-operations-view="tickets/${ticket.id}" data-poll-only`}>${heading}${messages}
    <div class="n6-desk-grid"><section class="card section n6-thread">
      <div class="n6-row"><h2>#${ticket.id} · ${esc(ticket.subject||ticket.category)}</h2>
        ${history?`<a class="btn" href="${link}">${t('Latest messages','Legfrissebb üzenetek')}</a>`:'<small data-live-status>Live · 15s</small>'}</div>
      <p class="n6-pre">${esc(ticket.form_data?.content)}</p>
      ${ticket.historyWarning?`<div class="notice warn">${esc(ticket.historyWarning)}</div>`:''}
      ${r.previous?`<a class="btn secondary" href="?before=${r.previous}">${t('Older messages','Korábbi üzenetek')}</a>`:''}
      <div data-live-message-list role="log" tabindex="0" aria-label="${t('Messages','Üzenetek')}">${r.messages.map(m=>
        `<article class="op-message" data-message-id="${m.id}" data-state="${esc(m.state)}"><small>${esc(m.author_name)} · ${esc(m.state)}</small>${esc(m.content)}</article>`).join('')}</div>
      ${!history&&(!closed||get('action')==='reply')?`${startForm(session,'reply',values)}
        <label>${t('Your reply','Válaszod')}<textarea name="content" maxlength="4000" required>${esc(get('content'))}</textarea></label>
        ${closed?t('Reopen to reply.','Válaszadáshoz nyisd újra.'):`<button class="btn" type="submit">${t('Send to Discord','Küldés Discordra')} →</button>`}</form>`:''}
      </section>
      <section class="card section"><h2>${t('Ticket details','Ügyadatok')}</h2>
        <p data-live-ticket-status>${esc(states[ticket.status]||ticket.status)} · Discord · ${esc(ticket.discord_state)}</p>
        ${ticket.channel_id && !['deleted','deleting'].includes(ticket.status)?`<a class="btn secondary" href="https://discord.com/channels/${guild.id}/${esc(ticket.channel_id)}" target="_blank" rel="noopener">${t('Open in Discord','Megnyitás Discordon')} ↗</a>`:''}
        ${action&&!history?`${startForm(session,action,values)}<input type="hidden" name="revision" value="${ticket.revision}">
          ${action==='close'?`<label>${t('Closing reason','Lezárás indoka')}<input name="value" minlength="3" maxlength="1000" required value="${esc(get('value'))}"></label>`:''}
          <button class="btn secondary" type="submit">${action==='close'?t('Close ticket','Ticket lezárása'):t('Reopen ticket','Ticket újranyitása')}</button></form>`:''}
      </section></div></div>${history?'':'<script src="/assets/nexa-operations.js?v=desk4" defer></script>'}`;
}

async function route(client,request,response,url,session,h){const match=url.pathname.match(/^\/helpdesk(?:\/(\d{16,22})(?:\/(\d{1,19}))?)?$/);if(!match)return false;const {redirect,sendHtml,sendJson,readBody,layout,errorPage}=h;if(!session){redirect(response,'/login?returnTo='+encodeURIComponent(url.pathname));return true;}const guild=match[1]?client.guilds.cache.get(match[1]):null;if(match[1]&&!guild){sendHtml(response,404,errorPage('Server not found','The bot is not in this server.',session));return true;}let values=null;
 try{if(request.method==='POST'){values=await readBody(request);if(values.get('csrf')!==session.csrf)core.fail(403,'Session expired.');if(!guild)core.fail(400,'Choose a server.');const b=Object.fromEntries(values),action=b.action;let result;if(action==='open'&&!match[2])result=await open(guild,session.user.id,b);else if(action==='reply'&&match[2])result=await tickets.reply(guild,session.user.id,match[2],{...b,self:true});else if(['close','reopen'].includes(action)&&match[2])result=await tickets.operate(guild,session.user.id,match[2],{...b,revision:Number(b.revision),self:true});else core.fail(400,'Unknown customer action.');if(result?.saved===false)core.fail(409,result.message);redirect(response,result?.ticketId?'/helpdesk/'+guild.id+'/'+result.ticketId:url.pathname+'?saved=1',null,303);return true;}if(request.method!=='GET')core.fail(405,'Method not allowed.');if(url.searchParams.get('format')==='json'&&guild&&match[2]){const r=await tickets.detail(guild,session.user.id,match[2],url.searchParams.get('before'),{self:true});sendJson(response,200,{ticket:r.ticket,messages:r.messages});return true;}sendHtml(response,200,layout('NEXA Helpdesk',await page(client,session,guild,match[2],url.searchParams),session));}
 catch(error){if(!error.status)await require('./telemetry').recordError(error,{command:'helpdesk',guildId:guild?.id,userId:session.user.id});const message=error.status?error.message:'The request could not be completed; review your cases before repeating / A kérés nem fejeződött be, ismétlés előtt ellenőrizd a saját ügyeidet.';if(values&&error.status&&![403,404].includes(error.status)){try{sendHtml(response,error.status,layout('NEXA Helpdesk',await page(client,session,guild,match[2],url.searchParams,{values,error:message}),session));return true;}catch{}}sendHtml(response,error.status||503,errorPage('NEXA Helpdesk',message,session));}return true;}
module.exports={open,page,route};
