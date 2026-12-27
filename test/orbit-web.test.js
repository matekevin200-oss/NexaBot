'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {pathToFileURL}=require('node:url');
const {readFileSync}=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {Collection,MessageFlags}=require('discord.js');
const config=require('../src/config');
const service=require('../src/orbit-service');
const discord=require('../src/orbit-discord');
const {repository,store}=require('../src/orbit');
const user='700000000000000000',gid='400000000000000001',owner='800000000000000000';
const path='/orbit/'+gid;
async function chromium(t) {
  const {default:binary}=await import('@sparticuz/chromium');
  const browser=await require('playwright-core').chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1360,height:910},reducedMotion:'reduce'});
  page.setDefaultTimeout(11000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  return {page,errors};
}
async function layouts(page,name) {
  for (const width of [1360,820,390,320]) {
    await page.setViewportSize({width,height:width<500?844:1024});
    await page.waitForFunction(()=>document.querySelector('.ob-map canvas').width===document.querySelector('.ob-map canvas').clientWidth);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'layout overflow '+name+width);
    if(process.env.NEXA_TEST_ARTIFACTS)await page.screenshot({path:process.env.NEXA_TEST_ARTIFACTS+'/'+name+width+'.png',animations:'disabled'});
  }
}

test('Standalone release demo uses the same rules, no network, real votes, daily progress, final passport and reset',async t=>{
  const {demo,build}=require('../scripts/build-orbit-demo.cjs');
  assert.equal(readFileSync(demo,'utf8')===build(),true,'Rebuild the preview with npm run orbit:demo');
  const {page,errors}=await chromium(t);
  page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url());});
  await page.goto(pathToFileURL(demo).href);
  await page.waitForSelector('.ob-map');
  assert.equal(await page.locator('[data-planet]').count(),5);
  await layouts(page,'orbit');
  await page.click('[data-planet="4"]');
  assert.match(await page.textContent('.ob-detail'),/NEXA Prime/);
  const act=key=>page.click('[data-action="'+key+'"]');
  await act('lunar');
  assert.equal(await page.getAttribute('[data-action=lunar]','aria-pressed'),'true');
  await act('signal');
  assert.ok(await page.isDisabled('[data-action=signal]'));
  await act('nextDay');
  assert.ok(await page.isEnabled('[data-action=signal]'));
  await act('signal');
  for(let i=0;i<10 && await page.locator('[data-action=wave]').count();i++)await act('wave');
  assert.match(await page.textContent('h1'),/Célba értünk/);
  await act('replay');
  await page.click('[data-step="4"]');
  assert.match(await page.textContent('.ob-scene'),/NEXA Prime/);
  await page.click('[data-close]');
  const pending=page.waitForEvent('download');
  await act('saved');
  const file=await pending;
  assert.equal(file.suggestedFilename(),'NEXA-ORBIT-2027.png');
  assert.equal(readFileSync(await file.path()).readUInt32BE(0),0x89504e47);
  await act('restart');
  assert.match(await page.textContent('h1'),/Horizont/);
  assert.deepEqual(errors,[]);
});

test('One voyage across the authenticated dashboard and private Discord controls. Both fail closed on loss of rights',async t=>{
  Object.assign(process.env,{CLIENT_ID:'500000000000000000',DISCORD_CLIENT_SECRET:'fixture',
    NEXA_EVOLUTION_ENABLED:'1',BOT_OWNER_ID:owner,GEMINI_API_KEY:'fake-gemini-test-key',NEXA_ORBIT_2027:'0',
    NEXA_ORBIT_GUILDS:gid,PUBLIC_URL:'https://example.test'});
  t.mock.method(require('../src/launch-registry'),'enabled',id=>id==='orbit'&&process.env.NEXA_ORBIT_2027==='1');
  t.mock.method(require('../src/launch-registry'),'refresh',async()=>[]);
  const db=new PGlite();
  t.after(()=>db.close());
  const repo=repository((sql,params)=>params?db.query(sql,params):db.exec(sql),fn=>db.transaction(tx=>fn(tx.query.bind(tx))));
  for (const k of Object.keys(repo)) t.mock.method(store,k,repo[k]);
  let manager=false,blocked=false,disabled=false;
  t.mock.method(require('../src/platform-core'),'prefs',async()=>({config:{disabledCommands:disabled?['orbit']:[]}}));
  const viewer={id:user,username:'Tester'};
  const client={user:{id:process.env.CLIENT_ID},isReady:()=>true,ws:{ping:44},
    guilds:{cache:new Collection()},users:{cache:new Collection()}};
  const guild={id:gid,name:'Közösség <Demo>',ownerId:owner,client,memberCount:25,roles:{everyone:{id:gid}},
    members:{cache:new Collection(),fetch:async opts=>{
      assert.deepEqual(opts,{user,force:true});
      return blocked?null:{id:user,user:viewer,permissions:{has:()=>manager}};
    }}};
  client.guilds.cache.set(gid,guild);
  await config.setOwnerSettings({aiGlobalAccess:true});
  await config.setGuildConfig(gid,{modules:{ai:true,levels:true},community:{activityXp:{messages:true,voice:true,reactions:true,streamBonus:5}}});
  const localFetch=fetch;
  t.mock.method(global,'fetch',async url=>{
    if (url==='https://discord.com/api/oauth2/token') return Response.json({access_token:'test'});
    if (url==='https://discord.com/api/v10/users/@me') return Response.json(viewer);
    if (url==='https://discord.com/api/v10/users/@me/guilds') return Response.json([{id:gid,permissions:'0'}]);
    throw new Error('Unexpected network request');
  });
  const ai=t.mock.method(require('../src/gemini'),'generateGemini',async()=>({text:'Csendes csillagest'}));
  const server=require('../src/dashboard').startDashboardServer(client,0);
  await once(server,'listening');
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const get=(url,cookie='')=>localFetch(base+url,{headers:{cookie},redirect:'manual'});
  assert.equal((await get(path)).status,404);
  assert.equal((await get('/assets/nexa-orbit.js')).status,404);
  process.env.NEXA_ORBIT_2027='1';
  const guest=await get(path);
  assert.equal(guest.headers.get('location'),'/login?returnTo='+encodeURIComponent(path));
  assert.equal((await get(path+'/state')).status,401);
  const auth=await get(guest.headers.get('location'));
  const state=new URL(auth.headers.get('location')).searchParams.get('state');
  const callback=await get('/oauth/callback?code=fixture&state='+state);
  assert.equal(callback.headers.get('location'),path);
  const cookie=callback.headers.get('set-cookie').split(';')[0];
  const html=await (await get(path+'?lang=hu',cookie)).text();
  const csrf=html.match(/data-gid="\d+" data-csrf="([^"]+)"/)?.[1];
  assert.ok(csrf);
  const post=(action,params={},site='same-origin')=>localFetch(base+path+'/state',{
    method:'POST',headers:{cookie,'sec-fetch-site':site},redirect:'manual',
    body:new URLSearchParams({csrf,action,...params})});
  const read=async()=>{const r=await get(path+'/state',cookie);assert.equal(r.status,200);return (await r.json()).state;};
  assert.equal((await get('/orbit/400000000000000003/state',cookie)).status,403);
  assert.equal((await post('create',{confirm:true,csrf:'no'})).status,403);
  assert.equal((await post('create',{confirm:true},'cross-site')).status,403);
  assert.equal((await post('create',{confirm:true})).status,403);
  assert.equal((await post('create')).status,409);
  assert.equal((await post('credit',{key:'voice'})).status,409);
  assert.equal((await read()).manager,false);
  manager=true;
  const {page,errors}=await chromium(t);
  await page.context().addCookies([{url:base,name:'nexabot_session',value:cookie.split('=')[1]}]);
  await page.goto(base+path+'?lang=hu');
  await page.waitForSelector('[data-form=create]');
  await page.fill('input[name=title]','Vega Premier');
  await page.click('[data-form=create] button');
  await page.click('dialog button[value=cancel]');
  assert.equal((await read()).run,null);
  await page.click('[data-form=create] button');
  await page.click('dialog button[value=ok]');
  await page.click('[data-action=join]');
  await page.waitForSelector('[data-action=signal]');
  await page.evaluate(()=>scrollTo(0,0));
  await layouts(page,'online');
  assert.equal(await page.locator('#orbit img').count(),0);
  const run=(await read()).run,id=run.id;
  assert.equal(run.title,'Vega Premier');
  assert.ok(run.me.joined);
  assert.equal((await post('signal',{id:'older'})).status,409);
  assert.equal((await post('vote',{id,route:'solar',sector:0})).status,200);
  let privateReply=false;
  const interact=customId=>discord.handle({guild,user:viewer,locale:'hu',customId,isButton:()=>!!customId,
    deferReply:async data=>{privateReply=data.flags===MessageFlags.Ephemeral;},deferUpdate:async()=>{},
    editReply:async data=>data});
  const card=await interact();
  assert.ok(privateReply);
  assert.equal(card.components[1].components[0].style,1);
  assert.equal(card.components[0].components.at(-1).url,'https://example.test'+path);
  const beacon=card.components[0].components[0].custom_id;
  await interact(beacon);
  await interact(beacon);
  assert.equal((await read()).run.points,3);
  assert.equal((await post('track',{id,enabled:true})).status,200);
  const ch={type:2,guildId:gid,permissionsFor:()=>({has:()=>true})};
  const keys=['voice','stream'];
  await service.credit(guild,user,{...ch,permissionsFor:()=>({has:()=>false})},keys);
  await service.credit(guild,user,{...ch,type:0,topic:'nexabot-ticket:123'},['message']);
  assert.equal((await read()).run.points,3);
  await service.credit(guild,user,ch,keys);
  await service.credit(guild,user,ch,keys);
  assert.equal((await read()).run.points,9);
  const plan=await post('plan',{id});
  assert.equal((await plan.json()).result.idea,'Csendes csillagest');
  const metrics=JSON.parse(ai.mock.calls[0].arguments[0].contents[0].parts[0].text);
  assert.deepEqual(Object.keys(metrics),['pilots','unlocked','remaining','hours','signal']);
  assert.ok(Object.values(metrics).every(Number.isInteger));
  assert.equal((await post('plan',{id})).status,409);
  assert.equal(ai.mock.callCount(),1);
  await page.goto(base+path+'?lang=en');
  await page.waitForSelector('[data-action=signal]:disabled');
  assert.match(await page.textContent('.ob-daily'),/Daily beacon/);
  disabled=true;
  assert.equal((await get(path+'/state',cookie)).status,403);
  disabled=false;
  blocked=true;
  assert.equal((await post('end',{id,confirm:true})).status,403);
  assert.equal((await interact(beacon)).embeds.length,0);
  blocked=false;
  await service.leave(gid,user);
  assert.equal((await read()).run.me.joined,false);
  assert.equal((await repo.tracking()).length,0);
  assert.equal((await post('end',{id,confirm:true})).status,200);
  assert.equal((await read()).archive[0].reason,'stopped');
  await config.setOwnerSettings({blacklistedGuilds:[gid]});
  assert.equal((await get(path+'/state',cookie)).status,403);
  assert.deepEqual(errors,[]);
});
