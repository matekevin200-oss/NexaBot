'use strict';
const fs=require('node:fs');
const config=require('./config');
const {feature}=require('./launch-catalog');
const gate=require('./launch-registry');
const service=require('./launch-service');
const pages=require('./launch-pages');
const site=require('./evolution-web');
const ownerPath=/^\/owner\/launch(?:\/(preview\/)?([a-z]+)(\/export)?)?$/;
const memberPath=/^\/community(?:\/(\d{16,22})(?:\/([a-z]+)(\/export)?)?)?$/;
const safePath=path=>ownerPath.test(path)||memberPath.test(path);
const changes=new WeakMap();

async function route(client,req,res,url,session,h) {
  const path=url.pathname;
  if (path==='/assets/nexa-launch.js' && req.method==='GET') {
    h.sendJavaScript(res,200,fs.readFileSync('assets/nexa-launch.js','utf8'));return true;
  }
  const owner=ownerPath.exec(path),member=memberPath.exec(path);
  if (!owner&&!member) return false;
  const [,part,k,download]=owner||member;
  const f=feature(k);
  const post=req.method==='POST';
  const fail=(status)=>{h.sendJson(res,status,{error:'Unavailable'});return true;};
  if((k&&!f)||(!owner&&k==='orbit'))return fail(404);
  if (!post&&req.method!=='GET')return fail(405);
  const hu=session?.language!=='en',t=(a,b)=>hu?a:b;
  const render=(body,status=200)=>{
    h.sendHtml(res,status,site.page(session.language,path,session,owner?t('Kiadási központ','Release center'):t('Közösség','Community'),body));
    return true;
  };
  const redirect=to=>{h.redirect(res,to,null,303);return true;};
  try {
    if (!owner) {
      await gate.refresh();
      if (!gate.community() || (f&&!gate.enabled(k)))return fail(404);
    }
    if (!session) {
      if (post) return fail(401);
      return redirect('/login?returnTo='+encodeURIComponent(path));
    }
    const actor=session.user.id;
    if (owner&&!config.isBotOwner(actor))return fail(403);
    if(!h.active())return fail(401);
    let input;
    if (post) {
      if(!f || download || req.headers['sec-fetch-site']==='cross-site')return fail(403);
      if(!String(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded'))return fail(415);
      const params=new URLSearchParams((await h.readRawBody(req,32768)).toString('utf8'));
      if (!session.csrf || params.get('csrf')!==session.csrf || !h.active())return fail(403);
      input=Object.fromEntries(params);
      for(const field of ['answer','pick','rank'])if(params.getAll(field).length>1)input[field]=params.getAll(field);
    }
    if(owner&&!k) {
      const data=await gate.board(actor);
      const notice=changes.get(h.stored)||'';
      changes.delete(h.stored);
      return render(pages.board(session,data,notice));
    }
    if (owner&&!part) {
      if (download)return fail(404);
      if(!post) {
        const row=(await gate.board(actor)).rows.find(v=>v.feature===k);
        if (!row)return fail(503);
        return render(pages.confirmation(session,f,row));
      }
      if (!['publish','hide'].includes(input.intent)|| !/^\d+$/.test(input.revision))return fail(400);
      const live=input.intent==='publish';
      if (live && k==='orbit')await require('./orbit').store.init();
      const saved=await gate.set(actor,k,live,Number(input.revision),input.confirm,h.active);
      if(k==='orbit') await require('./orbit-service').sync();
      const ok=await require('./launch-discord').sync(client).catch(()=>false);
      changes.set(h.stored,f.name+' · '+(saved.live?t('Kiadva','Published'):t('Visszavonva','Withdrawn'))+
        (ok?'':t(' · A Discord szinkronizálása folyamatban.',' · Discord sync pending.')));
      return redirect('/owner/launch');
    }
    if(owner && k==='orbit') {
      if (download||post)return fail(405);
      const demo=fs.readFileSync('docs/NEXA-ORBIT-2027.html','utf8');
      // Keep scripts private and usable under the dashboard's strict default CSP.
      const nonce=require('node:crypto').randomBytes(18).toString('base64');
      h.sendHtml(res,200,demo.replaceAll('<script>',`<script nonce="${nonce}">`)
        .replace("script-src 'unsafe-inline'",`script-src 'nonce-${nonce}'`)
        .replace('<main class="shell">','<main class="shell"><a class="button" href="/owner/launch">← Owner Center</a>'),
        {'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`});
      return true;
    }
    let data;
    if (owner) data=service.preview(h.stored,k,hu,input);
    else {
      if(!part) {
        const servers=session.guilds.map(row=>client.guilds.cache.get(row.id)).filter(g=>service.allowed(g,actor));
        return render(pages.lobby(session,servers));
      }
      if(!session.guilds.some(row=>row.id===part))return fail(403);
      const guild=client.guilds.cache.get(part);
      const ctx=await service.context(guild,actor);
      if(!k)return render(pages.lobby(session,null,guild,await service.list(part)));
      data=await service.game(ctx,k,input,h.active);
    }
    if(!h.active())return fail(401);
    if (post) return redirect(path);
    if (download) {
      const file=pages.download(k,data,hu);
      if(!file)return fail(404);
      res.writeHead(200,h.baseHeaders({'Content-Type':file[1],'Content-Disposition':'attachment; filename="'+file[0]+'"'}));
      res.end(file[2]);return true;
    }
    return render(pages.game(session,f,data,path));
  } catch(e) {
    const status=[400,401,403,404,409,413,429].includes(e.status)?e.status:503;
    if(!session||[401,403,404].includes(status))return fail(status);
    const msg={
      400:t('Ellenőrizd a mezőket. A felsorolásokban minden lehetőség csak egyszer szerepelhet.','Check your inputs. Do not repeat choices.'),
      409:t('Közben változott az állapot. Nyisd meg újra az oldalt.','The state has changed. Reopen this page.'),
      413:t('Túl hosszú szöveg.','Text too long.'),
      429:t('Várj a következő lépéssel, vagy ellenőrizd a részvételi korlátot.','Wait before trying again or check participation limits.'),
      503:t('A tároló nem érhető el. Ellenőrizd az állapotot újrapróbálás előtt.','Storage unavailable. Check the status before trying again.')
    }[status];
    const back=owner&&!part?'/owner/launch':path.replace(/\/export$/,'');
    return render(pages.shell(`<section class="lc-panel"><h2>${msg}</h2><a class="button" href="${back}">← ${t('Vissza','Back')}</a></section>`),status);
  }
}
module.exports={route,safePath};
