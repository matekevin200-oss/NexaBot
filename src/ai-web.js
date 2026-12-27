'use strict';
const fs=require('node:fs');
const {randomBytes}=require('node:crypto');
const config=require('./config');
const {guildHiddenFromUser,ownerCanSeeGuild}=require('./access-policy');
const {memberOf}=require('./ai-discord-context');
const ai=require('./ai');
const site=require('./evolution-web');

const lifetime=15*60*1000;
const sessions=new WeakMap();
const pending=new Set();
let styles;

function eligible(client,session,guild) {
  const uid=session.user.id;
  if (!guild || guild.available===false || !client.isReady() || client.guilds.cache.get(guild.id)!==guild ||
      !session.guilds.some(item=>item.id===guild.id)) return false;
  const settings=config.getOwnerSettings();
  return !settings.blacklistedGuilds.includes(guild.id) && !settings.blacklistedUsers.includes(uid) &&
    !guildHiddenFromUser(settings,guild.id,uid,guild.ownerId) &&
    (!config.isOwnerUser(uid) || ownerCanSeeGuild(uid,guild.id,settings,guild.ownerId)) &&
    config.moduleEnabled(guild.id,'ai') && config.isAiAllowedUser(uid,guild.id);
}

// Keep only a few recent turns per open tab, bound to the authenticated session.
// Browsers never supply previous model messages or trusted Discord context.
function clear(threads,id) {
  const state=threads?.get(id);
  if (!state) return;
  clearTimeout(state.timer);
  state.history=[];
  threads.delete(id);
}
function forget(session) {
  const threads=sessions.get(session);
  if (threads) for (const id of threads.keys()) clear(threads,id);
  sessions.delete(session);
}
function remember(session,thread,guildId,history) {
  const threads=sessions.get(session)||new Map();
  sessions.set(session,threads);
  const id=thread||randomBytes(18).toString('hex');
  clear(threads,id);
  if (threads.size>=4) clear(threads,threads.keys().next().value);
  const timer=setTimeout(()=>clear(threads,id),lifetime);
  timer.unref();
  threads.set(id,{guildId,history,expires:Date.now()+lifetime,timer});
  return id;
}

async function route(client,req,res,url,session,helpers) {
  const {sendHtml,sendJson,readRawBody,escapeHtml,redirect,active}=helpers;
  const fail=(status,error,retryAfter)=>sendJson(res,status,{error,retryAfter});
  if (url.pathname==='/ai' && req.method==='GET') {
    if (!session) return redirect(res,'/login?returnTo=%2Fai');
    const choices=session.guilds.map(row=>client.guilds.cache.get(row.id)).filter(g=>eligible(client,session,g));
    const guilds=[];
    for (let i=0;i<choices.length;i+=5) {
      const confirmed=await Promise.all(choices.slice(i,i+5).map(async guild=>{
        const member=guild.members.cache.get(session.user.id)||await memberOf(guild,session.user.id);
        return member?.id===session.user.id && !member.pending && eligible(client,session,guild)?guild:null;
      }));
      guilds.push(...confirmed.filter(Boolean));
    }
    if (!active()) return redirect(res,'/login?returnTo=%2Fai');
    return sendHtml(res,200,page(session,guilds,escapeHtml));
  }
  if (!session) return fail(401,'login');
  if (req.method!=='POST' || url.pathname==='/ai') return fail(405,'method');
  if (req.headers['sec-fetch-site']==='cross-site') return fail(403,'csrf');
  let form;
  try { form=new URLSearchParams((await readRawBody(req,20000)).toString('utf8')); }
  catch { return fail(400,'invalid'); }
  if (!session.csrf || form.get('csrf')!==session.csrf) return fail(403,'csrf');
  const thread=form.get('thread')||'';
  const threads=sessions.get(session);
  if (url.pathname==='/ai/clear') {
    clear(threads,thread);
    return sendJson(res,200,{cleared:true});
  }
  const question=(form.get('question')||'').trim();
  const uid=session.user.id;
  const guild=client.guilds.cache.get(form.get('guild'));
  if (!eligible(client,session,guild)) return fail(403,'access');
  if (!question || question.length>1500 || question.includes('\0')) return fail(400,'invalid');
  if (ai.looksSensitive(question)) return fail(400,'sensitive');
  const previous=threads?.get(thread);
  if (thread && (!previous || previous.guildId!==guild.id || previous.expires<=Date.now())) return fail(409,'expired');
  if (pending.has(uid)) return fail(429,'busy');
  pending.add(uid);
  const authorized=async()=>{
    const member=await memberOf(guild,uid);
    return member?.id===uid && !member.pending && eligible(client,session,guild) && active()?member:null;
  };
  try {
    const member=await authorized();
    if (!member) {
      clear(threads,thread);
      return fail(403,'access');
    }
    const webContext={history:previous?.history||[],source:'local'};
    const answer=await ai.answerGuildAi(guild,session.user,question,{member,privateReply:true,webContext});
    if (!answer || ai.looksSensitive(answer)) return fail(502,'unavailable');
    if (!await authorized()) {
      clear(threads,thread);
      return fail(403,'access');
    }
    if (thread && threads.get(thread)!==previous) return fail(409,'expired');
    const history=webContext.history.slice(-6).concat({role:'user',content:question},
      {role:'assistant',content:answer.slice(0,2000)});
    const id=remember(session,thread,guild.id,history);
    return sendJson(res,200,{answer,source:webContext.source,thread:id,ttl:lifetime});
  } catch (error) {
    if (error.retryAfter && error.chatInput) return fail(429,'cooldown',error.retryAfter);
    return fail(503,'unavailable');
  } finally { pending.delete(uid); }
}

function page(session,guilds,esc) {
  const hu=session.language==='hu',t=(h,e)=>hu?h:e;
  const paths={
    plus:'M12 5v14M5 12h14',arrow:'M12 19V5m-6 6 6-6 6 6',
    lock:'M6 10h12v10H6zM8 10V7a4 4 0 0 1 8 0v3M12 14v2',
    book:'M12 6v14M4 4q4-1 8 2 4-3 8-2v14q-4-1-8 2-4-3-8-2z',
    bolt:'m14 2-11 12h8l-1 8 11-13h-8z',
    calendar:'M4 6h16v14H4zM8 3v5m8-5v5M4 11h16m-12 4h3'
  };
  const icon=key=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const prompts=[
    ['book',t('Szabályzat','Server rules'),t('Szabad itt másik Discord-szervert hirdetni?','Can I advertise another Discord server here?')],
    ['bolt',t('Szintlépés','Level up'),t('Mennyi XP jár ezen a szerveren az aktivitásért?','How do I earn XP on this server?')],
    ['calendar',t('Közösségi program','Community event'),t('Találj ki egy esti programot a szerverünknek!','Plan an evening event for our server.')]
  ];
  const brand='<img src="/assets/nexa-prism.svg" width="72" height="64" alt="">';
  const empty=`<div class="ai-empty">${brand}<h1>NEXA AI</h1>
    <p>${t('Most nincs elérhető szervered. Olyan Discord-szerver kell, ahol tag vagy, a NEXA jelen van, és az AI használata engedélyezett számodra.',
      'No servers available. Join a Discord server where NEXA is installed and AI access is enabled for you.')}</p>
    <a class="button" href="/login?returnTo=%2Fai">${t('Szerverlista frissítése Discorddal','Refresh servers with Discord')}</a></div>`;
  const chat=`<section class="ai-panel" data-ai data-csrf="${esc(session.csrf)}">
    <div class="ai-head">
      <label for="ai-server">${t('Szerver','Server')}</label>
      <select id="ai-server">${guilds.map(g=>`<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}</select>
      <span class="ai-private">${icon('lock')}${t('Privát','Private')}</span>
      <button id="ai-reset" class="small" type="button">${icon('plus')}${t('Új beszélgetés','New chat')}</button>
    </div>
    <div class="ai-scroll">
      <div id="ai-intro">
        <div class="ai-orbit">${brand}</div>
        <h1>NEXA <em>AI</em></h1>
        <p>${t('Miben segíthetek a szervereden?','How can I help with your server?')}</p>
        <div class="ai-starters">${prompts.map(([glyph,title,prompt])=>`<button type="button" data-prompt="${esc(prompt)}">
          <span>${icon(glyph)}${title}</span>${prompt}</button>`).join('')}</div>
      </div>
      <div id="ai-log" role="log" aria-live="polite" aria-label="${t('Beszélgetés','Conversation')}"></div>
    </div>
    <div class="ai-bottom">
      <div class="ai-status" role="status"></div>
      <form class="ai-form" method="post" action="/ai/ask" autocomplete="off">
        <textarea id="ai-input" rows="1" maxlength="1500" aria-label="${t('Kérdés','Question')}" placeholder="${t('Írj a NEXA AI-nak…','Ask NEXA AI…')}" required></textarea>
        <span id="ai-count" aria-hidden="true" hidden></span>
        <button type="submit" class="primary" aria-label="${t('Küldés','Send')}" disabled>${icon('arrow')}</button>
      </form>
      <small>${t('A beszélgetés 15 perc inaktivitás vagy szerverváltás után törlődik. A kérdéseket a Gemini is feldolgozhatja.',
        'Chat clears after 15 minutes of inactivity or when you switch servers. Gemini may process your questions.')}
        <a href="/privacy" target="_blank" rel="noopener">${t('Adatvédelem','Privacy')}</a></small>
      <noscript>${t('A chathez engedélyezd a JavaScriptet.','Enable JavaScript to chat.')}</noscript>
    </div>
  </section><script src="/assets/nexa-ai.js?v=1" defer></script>`;
  styles??=fs.readFileSync('assets/nexa-ai.css','utf8');
  return site.page(session.language,'/ai',session,'NEXA AI',`<style>${styles}</style>${guilds.length?chat:empty}`);
}

module.exports={route,forget};
