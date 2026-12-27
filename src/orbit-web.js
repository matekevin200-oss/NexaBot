'use strict';
const fs=require('node:fs');
const service=require('./orbit-service');
const site=require('./evolution-web');
const path=/^\/orbit(?:\/(\d{16,22})(\/state)?)?$/;
const files=new Set(['nexa-orbit-map.js','nexa-orbit.js']);
const asset=name=>fs.readFileSync('assets/'+name,'utf8');
let css;
const messages={
  unavailable:['Az expedíció most nem érhető el.','Expedition unavailable.'],
  access:['Nincs hozzáférésed ehhez a szerverhez vagy az ORBIT-hoz.','You cannot access this server or ORBIT.'],
  manager:['Szerverkezelési jog szükséges.','Manage Server required.'],
  confirm:['Erősítsd meg a műveletet.','Confirm this action.'],
  stale:['A térkép megváltozott. Frissítsd az oldalt.','The map changed. Refresh the page.'],
  occupied:['Az egyik szerveren már folyik expedíció.','One server already has an expedition.'],
  invite:['A kód érvénytelen, lejárt vagy már felhasználták.','Invalid, expired or used code.'],
  invalid:['Ellenőrizd a nevet, az időtartamot és a célértéket.','Check the name, duration and goal.'],
  other:['A másik szerveren csatlakoztál.','You joined on the other server.'],
  join:['Előbb csatlakozz az expedícióhoz.','Join the expedition first.'],
  used:['Ezt a feladatot ma már teljesítetted.','You already completed this mission today.'],
  sources:['A szerveren nincs aktív XP-forrás.','No active XP sources on this server.'],
  wait:['A navigátor pihen. Próbáld újra egy perc múlva.','Navigator is cooling down. Try again in a minute.']
};
function shell(session,gid,esc) {
  const hu=session.language==='hu';
  return `<div id="orbit" data-gid="${esc(gid)}" data-csrf="${esc(session.csrf)}">
    <div id="ob-live" role="status" aria-live="polite"></div>
    <div id="ob-view"><p>${hu?'Csillagtérkép betöltése…':'Loading star map…'}</p></div>
    <noscript>${hu?'A térképhez engedélyezd a JavaScriptet.':'Enable JavaScript for the map.'}</noscript>
  </div>`;
}
async function route(client,req,res,url,session,h) {
  const file=url.pathname.split('/').pop();
  const match=path.exec(url.pathname);
  const script=req.method==='GET' && url.pathname==='/assets/'+file && files.has(file);
  if (!match && !script) return false;
  const json=(status,data)=>{h.sendJson(res,status,data);return true;};
  if (!service.enabled()) return json(404,{error:'Not found'});
  if (script) {h.sendJavaScript(res,200,asset(file));return true;}
  const [,gid,api]=match;
  if (!session) {
    if (api || req.method!=='GET') return json(401,{error:'login'});
    h.redirect(res,'/login?returnTo='+encodeURIComponent(url.pathname));
    return true;
  }
  const hu=session.language==='hu',t=(a,b)=>hu?a:b,esc=h.escapeHtml;
  const render=body=>{
    css??=asset('nexa-orbit.css');
    h.sendHtml(res,200,site.page(session.language,url.pathname,session,'NEXA ORBIT',`<style>${css}</style>${body}`));
    return true;
  };
  if (!api && req.method!=='GET') return json(405,{error:'method'});
  if (!gid) {
    const guilds=session.guilds.map(row=>client.guilds.cache.get(row.id)).filter(g=>service.eligible(g,session.user.id));
    return render(`<section class="ob-picker"><div class="ob-label">NEXA　 /　 2027</div><h1>ORBIT</h1>
      <p>${t('Öt bolygó. Egy közös út. Válassz szervert az induláshoz.','Five planets. One shared voyage. Pick your server.')}</p>
      <div>${guilds.map(g=>`<a href="/orbit/${esc(g.id)}"><span>${esc(g.name)}</span> ↗</a>`).join('')||
        t('Jelenleg nincs elérhető szerver.','No servers available right now.')}</div></section>`);
  }
  if (!session.guilds.some(g=>g.id===gid)) return json(403,{error:'access'});
  try {
    let action,input;
    if (req.method==='POST') {
      if (req.headers['sec-fetch-site']==='cross-site') return json(403,{error:'csrf'});
      const params=new URLSearchParams((await h.readRawBody(req,4096)).toString('utf8'));
      if (!session.csrf || params.get('csrf')!==session.csrf) return json(403,{error:'csrf'});
      action=params.get('action');
      input={id:params.get('id'),title:params.get('title'),goal:Number(params.get('goal')),days:Number(params.get('days')),
        code:params.get('code'),route:params.get('route'),sector:params.has('sector')?Number(params.get('sector')):-1,
        enabled:params.get('enabled')==='true',request:params.get('request'),guild:params.get('guild'),
        confirm:params.get('confirm')==='true'};
      if (!action) return json(400,{error:'action'});
    } else if (req.method!=='GET') return json(405,{error:'method'});
    const ctx=await service.context(client.guilds.cache.get(gid),session.user.id);
    if (!api) return render(shell(session,gid,esc)+
      '<script src="/assets/nexa-orbit-map.js?v=27" defer></script><script src="/assets/nexa-orbit.js?v=27" defer></script>');
    if (!h.active()) return json(401,{error:'login'});
    const result=action==='plan'?{idea:await service.navigator(ctx,hu,input.id)}:action?await service.act(ctx,action,input):{};
    const state=await service.view(ctx);
    if (!h.active()) return json(401,{error:'login'});
    return json(200,{state,result});
  } catch(e) {
    const error=(messages[e.orbit]||messages.unavailable)[hu?0:1];
    const status=['access','manager'].includes(e.orbit)?403:e.orbit?409:503;
    if (api) return json(status,{error});
    h.sendHtml(res,status,h.errorPage('ORBIT',error,session));
    return true;
  }
}
module.exports={path,route,shell};
