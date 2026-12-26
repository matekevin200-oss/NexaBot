'use strict';
const arena=require('./arena');
const {esc}=require('./platform-web');
const path=/^\/arena\/(\d{16,22})\/([a-f0-9]{16})$/;
const clientAsset='/assets/nexa-arena.js';
const trophy=`<svg class="ar-cup" viewBox="0 0 220 180" aria-hidden="true">
  <defs><linearGradient id="ar-silver" x1="0" x2="1" y1="0.5" y2="0.2"><stop stop-color="#508ed5"/><stop offset=".23" stop-color="#f8fdff"/><stop offset=".54" stop-color="#a1ceff"/><stop offset=".8" stop-color="#fff"/><stop offset="1" stop-color="#729edf"/></linearGradient></defs>
  <g fill="none" stroke="#67ccff" opacity=".23"><circle cx="110" cy="90" r="79"/><circle cx="110" cy="90" r="66"/><path d="M0 90h220M110 0v180"/></g>
  <path d="M68 45H40Q40 92 85 94M152 45h28q0 47-45 49" stroke="url(#ar-silver)" stroke-width="8" fill="none"/>
  <path d="M61 30h98c-4 39-11 71-41 79v17l22 10v9H80v-9l22-10v-17C72 101 65 69 61 30Z" fill="url(#ar-silver)"/>
  <path d="M110 44l7 14 16 2-12 12 3 16-14-8-14 8 3-16-12-12 16-2Z" fill="#1151a8"/>
  <path d="M73 151h74" stroke="#56deff" stroke-width="5"/><path d="M182 9l2 11 11 2-11 2-2 11-2-11-11-2 11-2Z" fill="white"/>
</svg>`;
const style=`<style>
.ar-root{--edge:#28476b;--ar-ice:#86daff;--ar-soft:#a6bdd8;--ar-good:#72ecc7;color:#f2f7ff;max-width:100%;min-width:0;container-type:inline-size}
.ar-root *{box-sizing:border-box}
.ar-root .hero.ar-hero{display:block;min-height:0;margin:0 0 16px;position:relative;overflow:hidden;isolation:isolate;border:1px solid #305f95;border-radius:22px;padding:clamp(20px,4cqw,42px);background:radial-gradient(ellipse at 86% 30%,#154687 0%,transparent 55%),linear-gradient(112deg,#061126,#092552)}
.ar-hero::before{content:'';position:absolute;inset:0;z-index:-1;background:repeating-linear-gradient(123deg,transparent 0 30px,#86ccff0d 31px,transparent 32px);mask-image:linear-gradient(to right,transparent,#000)}
.ar-root .ar-cup{position:absolute;width:27%;height:94%;right:3%;top:3%;filter:drop-shadow(0 6px 20px #207dff7a);z-index:-1}
.ar-root .ar-brand,.ar-root .ar-chip,.ar-root .ar-meta{font-size:12px;line-height:1.55;font-weight:750;letter-spacing:.08em;text-transform:uppercase;color:var(--ar-ice)}
.ar-root .ar-brand{letter-spacing:.24em}
.ar-root .ar-name{font-size:clamp(26px,4cqw,48px);font-weight:850;margin:10px 0 15px;line-height:1.12;letter-spacing:-.04em;color:#f7fbff;max-width:70%;overflow-wrap:anywhere}
.ar-root .ar-stats,.ar-root .ar-tools,.ar-root .ar-steps{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.ar-root .ar-stats{color:#dbeaff;font-size:14px;max-width:72%}
.ar-root .ar-chip{border-radius:8px;padding:4px 10px;background:#08203e;color:var(--ar-good);border:1px solid #24627d}
.ar-root .ar-tools{justify-content:space-between;margin:16px 0;color:var(--ar-soft);font-size:14px}
.ar-root .ar-tools a,.ar-root button{padding:9px 14px;border:1px solid var(--edge);background:#102847;color:white;border-radius:10px;font-size:14px;cursor:pointer;font-weight:650;text-decoration:none}
.ar-root button:hover,.ar-root .ar-tools a:hover{background:#16477b}
.ar-root :is(a,button):focus-visible,.ar-root .ar-track:focus-visible{outline:2px solid #9deaff;outline-offset:3px}
.ar-root .ar-steps{gap:7px;margin:12px 0}
.ar-root .ar-steps .ar-jump{background:#1361bb}
.ar-root .ar-board{background:#081528;border:1px solid var(--edge);border-radius:18px;padding:clamp(12px,2.4cqw,24px);overflow:hidden}
.ar-root .ar-note{font-size:14px;line-height:1.5;color:var(--ar-soft);margin:8px 0 16px}
.ar-root .ar-section{font-size:19px;color:#eff8ff;margin:0 0 12px;font-weight:700}
.ar-root .ar-track{display:flex;overflow:auto;gap:36px;padding:3px 4px 17px;max-height:70vh;overscroll-behavior:contain;scrollbar-color:#4078ad #0c1932;scroll-snap-type:x proximity}
.ar-root .ar-round{flex:1 0 min(238px,100%);scroll-snap-align:start}
.ar-root .ar-round-title{position:sticky;z-index:2;top:0;padding:10px 0;background:#081528;color:#bbdafb;font-weight:700;font-size:15px}
.ar-root .ar-slot{display:flex;align-items:center;position:relative;height:calc(var(--n) * var(--height));min-height:110px}
.ar-root .ar-round:not(:last-child) .ar-slot::after{position:absolute;left:100%;top:50%;content:'';width:18px;height:50%;border:solid #36608b;border-width:2px 2px 0 0;border-radius:0 6px 0 0}
.ar-root .ar-round:not(:last-child) .ar-slot:nth-child(odd)::after{top:0;border-width:0 2px 2px 0;border-radius:0 0 6px 0}
.ar-root .ar-round:not(:first-child) .ar-slot::before{content:'';position:absolute;right:100%;width:18px;height:2px;background:#36608b}
.ar-root .ar-match{padding:9px 12px;background:#101f36;border:1px solid #304762;border-radius:12px;min-width:0;width:100%}
.ar-root .ar-match.ar-mine,.ar-root .ar-person.ar-mine{border-color:#5ac9ff;box-shadow:0 0 0 2px #2199f62e;background:#102e51}
.ar-root .ar-dispute{border-color:#e6a05d}
.ar-root .ar-meta{display:flex;justify-content:space-between;gap:5px;font-size:10px}
.ar-root .ar-dispute .ar-meta{color:#ffc480}
.ar-root .ar-side{display:flex;justify-content:space-between;gap:6px;align-items:center;line-height:21px;padding:5px 0;color:#e3edff;font-size:14px;min-width:0}
.ar-root .ar-side+.ar-side{border-top:1px solid var(--edge)}
.ar-root .ar-lost{color:#9aaec8}
.ar-root .ar-won{font-weight:750;color:var(--ar-good)}
.ar-root .ar-text{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.ar-root .ar-roster{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(204px,100%),1fr));gap:8px;margin:12px 0 20px}
.ar-root .ar-person{display:flex;align-items:center;gap:12px;min-width:0;padding:12px;background:#101f36;border:1px solid var(--edge);border-radius:12px}
.ar-root .ar-person b{color:var(--ar-ice);font-size:13px;font-variant-numeric:tabular-nums}
.ar-root .ar-person span{overflow-wrap:anywhere;line-height:1.5;font-size:14px}
.ar-root .ar-champ{padding:16px;border:1px solid #937343;background:#302a22;color:#ffe4a8;border-radius:14px;font-weight:700;overflow-wrap:anywhere;margin-bottom:16px}
.ar-root progress{display:block;width:100%;height:8px;accent-color:#42bfff;margin:14px 0 18px}
@container(max-width:520px){.ar-root .ar-cup{width:24%;height:auto;top:12px;right:6px}.ar-root .ar-stats{max-width:100%;gap:8px}.ar-root .ar-name{max-width:75%}.ar-root .ar-tools{gap:8px}.ar-root .ar-brand{font-size:10px}}
</style>`;

function board(r,userId,hu){
  const t=(a,b)=>hu?a:b, s=r.data, rounds=s.rounds;
  const byId=new Map(s.players.map(p=>[p.id,p]));
  const names=n=>s.teams[n].map(id=>byId.get(id).name).join(' · ');
  const name=n=>s.size===1?names(n):'T'+(n+1);
  const own=arena.teamOf(s,userId);
  const total=s.teams.length-1,played=arena.matches(s).filter(m=>m.win!==null && m.via!=='bye').length;
  const match=arena.matches(s).find(m=>m.win===null && [m.a,m.b].includes(own));
  const hero=`<div class="hero n6-arena ar-hero">${trophy}<div class="ar-brand">NEXA　/　ARENA</div>
    <h1 class="ar-name">${esc(s.title)}</h1>
    <div class="ar-stats"><span class="ar-chip">${arena.phaseText(s,hu)}</span>
    <strong>${s.size}v${s.size}</strong><span>${s.players.length}${s.phase==='open'?' / '+s.limit:''} ${t('játékos','players')}</span>
    ${total>0?`<span>${played} / ${total} ${t('lezárt meccs','matches finished')}</span>`:''}</div></div>`;
  const grid=(items)=>`<div class="ar-roster">${items.map(({label,text,mine})=>`<div class="ar-person${mine?' ar-mine':''}"><b>${label}</b><span>${esc(text)}</span></div>`).join('')}</div>`;
  const players=list=>grid(list.map((p,n)=>({label:String(n+1).padStart(2,'0'),text:p.name,mine:p.id===userId})));
  if(s.phase==='cancelled')return hero;
  if(s.phase==='open')return hero+`<div class="ar-board"><h2 class="ar-section">${t('Nevezési lista','Registrations')}</h2>
    <progress max="${s.limit}" value="${s.players.length}" aria-label="${t('Létszám','Players')}"></progress>
    <p class="ar-note">${t('A Discord-panelen nevezhetsz. A sorsolás után itt jelennek meg a párosítások.','Sign up on the Discord panel. Matchups will appear after the draw.')}</p>
    ${players(s.players)}${s.reserves.length?`<h2 class="ar-section">${t('Várólista','Waitlist')}</h2>${players(s.reserves)}`:''}</div>`;
  function side(m,k){
    const n=m[k],win=m.win===n && n!=null;
    const label=n==null?(m.via==='bye'?t('Erőnyerő','Bye'):t('Ellenfélre vár','Pending')):name(n);
    return `<div class="ar-side${win?' ar-won':m.win!=null?' ar-lost':''}"><span class="ar-text" title="${n==null?'':esc(names(n))}">${esc(label)}</span>${win?'✓':''}</div>`;
  }
  function game(m){
    const dispute=arena.disputed(m) && !m.via;
    const status=m.via==='bye'?t('Továbbjutott','Bye'):m.via==='staff'?t('Szervező döntött','Staff decision'):m.via?t('Lezárva','Complete'):
      dispute?t('Vitatott','Disputed'):Object.keys(m.reports).length?t('Megerősítésre vár','Confirming'):arena.ready(m)?t('Játszható','Ready'):t('Várakozás','Waiting');
    return `<div class="ar-slot"><div id="game-${m.id}" class="ar-match${[m.a,m.b].includes(own)?' ar-mine':''}${dispute?' ar-dispute':''}">
      <div class="ar-meta"><span>#${m.id}</span><span>${status}</span></div>${side(m,'a')}${side(m,'b')}</div></div>`;
  }
  const winner=arena.winner(s);
  return hero+`<div class="ar-board">
    ${winner!=null?`<div class="ar-champ">🏆　${t('Bajnok','Champion')}　·　${esc(names(winner))}</div>`:''}
    <h2 class="ar-section">${t('Versenyág','Bracket')}</h2>
    <div class="ar-steps">${match?`<button class="ar-jump" data-ar-go="game-${match.id}">${t('Meccsem','My match')} #${match.id}</button>`:''}
    ${rounds.map((_,i)=>`<button data-ar-go="round-${i}">${arena.roundName(s,i,hu)}</button>`).join('')}</div>
    <div class="ar-track" tabindex="0" role="region" aria-label="${t('Párosítások','Matchups')}" style="--height:134px">
    ${rounds.map((round,i)=>`<div class="ar-round" id="round-${i}" style="--n:${2**i}"><div class="ar-round-title">${arena.roundName(s,i,hu)}</div>${round.map(game).join('')}</div>`).join('')}</div>
    <p class="ar-note">${t('Az eredményt a Discord-panelen adhatod le. A kék keret a saját meccseidet jelzi.','Report results on the Discord panel. Your matches have a blue border.')}</p>
    ${s.size>1?`<h2 class="ar-section">${t('Csapatok','Teams')}</h2>${grid(s.teams.map((_,n)=>({label:'T'+(n+1),text:names(n),mine:own===n})))}`:''}</div>`;
}

function page(r,userId,hu){
  const t=(a,b)=>hu?a:b;
  return style+`<div class="ar-root" data-arena data-revision="${r.revision}" data-hu="${Number(hu)}">
    <div class="ar-tools"><span role="status" data-ar-status>${t('Versenyállás','Tournament standings')}</span>
    <a href="https://discord.com/channels/${r.guild_id}/${r.channel_id}/${r.message_id}" rel="noreferrer" target="_blank">${t('Discord-panel','Discord panel')} ↗</a></div>
    <div data-ar-board>${board(r,userId,hu)}</div></div><script src="${clientAsset}?v=1" defer></script>`;
}
async function route(client,request,response,url,session,h){
  const parts=path.exec(url.pathname);
  if(!parts)return false;
  const json=url.searchParams.has('revision');
  const deny=(code)=>h.sendJson(response,code,{error:'Arena unavailable'});
  if(request.method!=='GET'){deny(405);return true;}
  if(!session?.user?.id){
    if(json)deny(401);
    else h.redirect(response,'/login?returnTo='+encodeURIComponent(url.pathname));
    return true;
  }
  const hu=session.language==='hu', [_,guildId,id]=parts;
  const guild=client.guilds.cache.get(guildId), user=session.user;
  const config=require('./config'), settings=config.getOwnerSettings();
  const unavailable=()=>{
    if(json)deny(404);
    else h.sendHtml(response,404,h.errorPage('NEXA Arena',hu?'A verseny nem elérhető.':'Tournament unavailable.',session));
    return true;
  };
  if(!guild || require('./access-policy').guildHiddenFromUser(settings,guildId,user.id,guild.ownerId) ||
     (!config.isOwnerUser(user.id) && (settings.maintenance || settings.blacklistedUsers.includes(user.id) ||
      settings.blacklistedGuilds.includes(guildId))))return unavailable();
  try {
    const r=await arena.store.get(guildId,id);
    if(!r)return unavailable();
    const channel=guild.channels.cache.get(r.channel_id);
    await require('./arena-discord').access(guild,channel,user);
    if(json){
      const changed=url.searchParams.get('revision')!==String(r.revision);
      h.sendJson(response,200,{revision:r.revision,html:changed?board(r,user.id,hu):null,message:r.message_id});
    } else h.sendHtml(response,200,h.layout('NEXA Arena',page(r,user.id,hu),session));
  } catch(e) {
    if(e instanceof arena.ArenaError || [403,404].includes(e.status))return unavailable();
    if(json)deny(503);
    else h.sendHtml(response,503,h.errorPage('NEXA Arena',hu?'Próbáld újra később.':'Please try again later.',session));
  }
  return true;
}
module.exports={path,route,board,page};
