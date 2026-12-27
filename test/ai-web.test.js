'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {Collection}=require('discord.js');
const config=require('../src/config');
const ai=require('../src/ai');
const user='700000000000000000',a='400000000000000001',b='400000000000000002',other='400000000000000003';
const owner='800000000000000000';

async function fixture(t,memberId=user) {
  Object.assign(process.env,{CLIENT_ID:'500000000000000000',DISCORD_CLIENT_SECRET:'fixture',
    NEXA_EVOLUTION_ENABLED:'1',BOT_OWNER_ID:owner,GEMINI_API_KEY:'fake-gemini-test-key'});
  const client={user:{id:process.env.CLIENT_ID},isReady:()=>true,ws:{ping:44},
    guilds:{cache:new Collection()},users:{cache:new Collection()}};
  const calls=[],blocked=new Set();
  const flags={afterGenerate:null};
  const viewer={id:memberId,username:'Luna'};
  await config.setOwnerSettings({aiGlobalAccess:true});
  for (const id of [a,b,other]) {
    const guild={id,name:id===a?'Közösség <Demo>':id===b?'NEXA Klub':'Not joined',ownerId:owner,client,memberCount:25,
      roles:{everyone:{id},cache:new Collection()},channels:{cache:new Collection()},
      members:{cache:new Collection(),fetch:async opts=>{
        assert.deepEqual(opts,{user:memberId,force:true});
        return blocked.has(id)?null:{id:memberId,user:viewer};
      }}};
    guild.channels.cache.set('chat',{type:0,name:'chat-'+id,id:'123456789012345677',permissionsFor:()=>({has:()=>true})});
    guild.channels.cache.set('private',{type:0,name:'hidden-channel',permissionsFor:()=>({has:()=>false})});
    client.guilds.cache.set(id,guild);
    await config.setGuildConfig(id,{modules:{ai:true,tickets:false},ai:{personalMemory:true}});
  }
  const localFetch=fetch;
  t.mock.method(global,'fetch',async (url,options)=>{
    if (url==='https://discord.com/api/oauth2/token') return Response.json({access_token:'test'});
    if (url==='https://discord.com/api/v10/users/@me') return Response.json(viewer);
    if (url==='https://discord.com/api/v10/users/@me/guilds') return Response.json([a,b].map(id=>({id,permissions:'0'})));
    if (String(url).startsWith('https://generativelanguage.googleapis.com/')) {
      calls.push(JSON.parse(options.body));
      await flags.afterGenerate?.();
      return Response.json({candidates:[{finishReason:'STOP',content:{parts:[
        {thought:true,text:'hidden thought'},{text:'**Próba** · <img src=x onerror=alert(1)> `/nexa`'}
      ]}}]});
    }
    throw new Error('Unexpected network request');
  });
  const server=require('../src/dashboard').startDashboardServer(client,0);
  await once(server,'listening');
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const get=(path,cookie='')=>localFetch(base+path,{headers:{cookie},redirect:'manual'});
  async function login(){
    const guest=await get('/ai');
    assert.equal(guest.headers.get('location'),'/login?returnTo=%2Fai');
    const auth=await get(guest.headers.get('location'));
    const state=new URL(auth.headers.get('location')).searchParams.get('state');
    const callback=await get('/oauth/callback?code=fixture&state='+state);
    assert.equal(callback.headers.get('location'),'/ai');
    const cookie=callback.headers.get('set-cookie').split(';')[0];
    const page=await get('/ai?lang=hu',cookie);
    assert.equal(page.headers.get('cache-control'),'no-store');
    const html=await page.text();
    assert.ok(html.includes('Közösség &lt;Demo&gt;') && html.includes('NEXA Klub'));
    assert.ok(!html.includes('Not joined') && !html.includes(process.env.GEMINI_API_KEY));
    const csrf=html.match(/data-ai data-csrf="([^"]+)"/)[1];
    const post=(params={},path='/ai/ask',token=cookie)=>localFetch(base+path,{
      method:'POST',headers:{cookie:token},redirect:'manual',
      body:new URLSearchParams({csrf,guild:a,question:'Írj három hangulatos nevet egy esti játékversenyhez.',...params})});
    return {cookie,post};
  }
  return {get,login,calls,blocked,base,flags,client};
}

test('Web AI is available to members, checks access again, separates contexts and does not use owner or Discord personal history',async t=>{
  const {login,calls,blocked,flags,get,client}=await fixture(t);
  const {post,cookie}=await login();
  const second=await login();
  let time=Date.now();
  t.mock.method(Date,'now',()=>time);
  const feed=t.mock.method(require('../src/ai-questions'),'record');
  await ai.setPersonalMemoryConsent(a,user,true);
  await ai.rememberPersonal(a,user,'PERSONAL_TEST_ONLY');
  assert.equal((await post({},'/ai/ask','')).status,401);
  assert.equal((await post({csrf:'bad'})).status,403);
  assert.equal((await post({guild:other})).status,403);
  for (const question of [' ','password=secret','x'.repeat(1501)]) assert.equal((await post({question})).status,400);
  blocked.add(a);
  assert.equal((await post()).status,403);
  blocked.clear();
  assert.equal(calls.length,0);
  const result=await post({history:'untrusted-history',user:owner});
  assert.equal(result.status,200);
  assert.equal(result.headers.get('cache-control'),'no-store');
  const {thread,answer,source}=await result.json();
  assert.ok(thread && answer.includes('Próba') && !answer.includes('hidden thought'));
  assert.equal(source,'gemini');
  assert.match(JSON.stringify(calls[0]),/chat-400000000000000001/);
  assert.doesNotMatch(JSON.stringify(calls[0]),/hidden-channel|PERSONAL_TEST_ONLY|untrusted-history/);
  assert.equal((await second.post({thread})).status,409);
  assert.equal((await post({thread,guild:b})).status,409);
  const cooldown=await post({thread});
  assert.equal(cooldown.status,429);
  assert.ok((await cooldown.json()).retryAfter>0);
  for (let i=0;i<5;i++){
    time+=11000;
    assert.equal((await post({thread,question:'És egy másik elnevezést is írnál? '+i})).status,200);
  }
  assert.equal(calls.at(-1).contents.length,9);
  assert.equal(calls[1].contents[1].role,'model');
  assert.equal(calls[1].contents[1].parts[0].text,answer);
  assert.equal((await post({thread},'/ai/clear')).status,200);
  assert.equal((await post({thread})).status,409);
  const fresh=await post({guild:b});
  assert.equal(fresh.status,200);
  assert.equal(calls.at(-1).contents.length,1);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)),/chat-400000000000000001/);
  const expired=(await fresh.json()).thread;
  time+=901000;
  assert.equal((await post({guild:b,thread:expired})).status,409);
  await ai.answerGuildAi(client.guilds.cache.get(a),{id:user},'Írj a holdfényes tóról két sort!',{privateReply:true,member:{id:user}});
  assert.match(JSON.stringify(calls.at(-1)),/PERSONAL_TEST_ONLY/);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)),/Próba|játékversenyhez/);
  time+=11000;
  flags.afterGenerate=()=>blocked.add(a);
  assert.equal((await post()).status,403);
  blocked.clear();
  await config.setOwnerSettings({aiGlobalAccess:false});
  assert.equal((await post()).status,403);
  await config.setOwnerSettings({aiGlobalAccess:true,blacklistedGuilds:[a]});
  assert.equal((await post()).status,403);
  await config.setOwnerSettings({aiGlobalAccess:true,remoteDisabledModules:['ai']});
  assert.equal((await post()).status,403);
  assert.ok(!(await (await get('/ai',cookie)).text()).includes('data-ai data-csrf'));
  await config.setOwnerSettings({aiGlobalAccess:true});
  await config.setGuildConfig(a,{modules:{ai:false}});
  assert.equal((await post()).status,403);
  assert.equal(feed.mock.callCount(),0);
  await get('/logout',cookie);
  assert.equal((await post()).status,401);
});

test('Private chat in Chromium supports server switching, reset, prompts and safe message rendering on narrow screens',async t=>{
  const {login,base}=await fixture(t,'700000000000000002');
  const {cookie}=await login();
  const {default:binary}=await import('@sparticuz/chromium');
  const browser=await require('playwright-core').chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1360,height:910},reducedMotion:'reduce'});
  page.setDefaultTimeout(20000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.context().addCookies([{url:base,name:'nexabot_session',value:cookie.split('=')[1]}]);
  await page.goto(base+'/ai?lang=hu');
  await page.waitForSelector('#ai-intro');
  assert.equal(await page.locator('#ai-server option').count(),2);
  assert.equal(await page.locator('.mast a[aria-current=page]').getAttribute('href'),'/ai');
  for (const width of [1360,820,390,320]) {
    await page.setViewportSize({width,height:width<500?844:910});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'layout overflow '+width);
    if(process.env.NEXA_TEST_ARTIFACTS)await page.screenshot({path:process.env.NEXA_TEST_ARTIFACTS+'/chat-'+width+'.png',animations:'disabled'});
  }
  await page.click('[data-prompt]:nth-child(2)');
  assert.match(await page.inputValue('#ai-input'),/XP/);
  await page.fill('#ai-input','Hányan vagyunk?');
  await page.click('.ai-form button');
  await page.waitForSelector('.ai-row:not(.mine),.ai-status[data-error]');
  assert.equal(await page.textContent('.ai-status'),'');
  assert.match(await page.textContent('#ai-log'),/25 tag/);
  await page.selectOption('#ai-server',b);
  assert.equal(await page.locator('#ai-log article').count(),0);
  await page.fill('#ai-input','Írj pár új feladványt a szombati játékhoz!');
  await page.press('#ai-input','Shift+Enter');
  assert.ok((await page.inputValue('#ai-input')).includes('\n'));
  await page.press('#ai-input','Enter');
  await page.waitForSelector('#ai-log strong');
  assert.match(await page.textContent('#ai-log'),/Próba/);
  assert.equal(await page.locator('#ai-log .ai-body img').count(),0);
  assert.equal(await page.textContent('#ai-log code'),'/nexa');
  assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage)).then(s=>s.includes('feladványt')),false);
  await page.click('#ai-reset');
  assert.equal(await page.locator('#ai-log article').count(),0);
  await page.fill('#ai-input','password=test');
  await page.click('.ai-form button');
  await page.waitForSelector('.ai-status[data-error]');
  assert.equal(await page.inputValue('#ai-input'),'password=test');
  assert.match(await page.textContent('.ai-status'),/jelszót/);
  await page.goto(base+'/ai?lang=en');
  assert.equal(await page.textContent('#ai-reset'),'New chat');
  assert.deepEqual(errors,[]);
});
