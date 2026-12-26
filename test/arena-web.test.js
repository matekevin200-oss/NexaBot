'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {Collection}=require('discord.js');
const arena=require('../src/arena');
test('Arena opens the exact OAuth destination, renders mobile and desktop brackets, updates and revokes access',async t=>{
  const id='400000000000000001',channel='234567890123456789',user='700000000000000000';
  process.env.CLIENT_ID='500000000000000000';
  process.env.DISCORD_CLIENT_SECRET='fixture';
  process.env.NEXA_EVOLUTION_ENABLED='1';
  const client={user:{id:process.env.CLIENT_ID},isReady:()=>true,ws:{ping:44},guilds:{cache:new Collection()},users:{cache:new Collection()}};
  const guild={id,name:'Club',ownerId:id,client,memberCount:20,roles:{cache:new Collection()},channels:{cache:new Collection()},
    members:{cache:new Collection(),fetch:async()=>({id:user,user:{id:user},permissions:{has:()=>false}})}};
  client.guilds.cache.set(id,guild);
  let allowed=true;
  guild.channels.cache.set(channel,{id:channel,guildId:id,type:0,permissionsFor:()=>({has:()=>allowed})});
  t.mock.method(require('../src/platform-moderation'),'commandAccess',async()=>{});
  const fixture={id:'0123456789abcdef',message_id:'345678901234567890',guild_id:id,channel_id:channel,revision:10};
  const host={id,staff:true};
  let s=arena.create('Midnight Cup',1,16);
  for(const [n,name] of ['Luna','Nova','Vortex','Zafír','Orion','Frost','Blaze','Kira','Atlas','River','Storm','Ace','Ember','Raven','Kai','Dawn'].entries())
    s=arena.step(s,{id:String(BigInt(user)+BigInt(n)),name},{kind:'join'});
  s=arena.step(s,host,{kind:'start'},n=>n-1);
  function win(n) {s=arena.step(s,host,{kind:'decide',match:n,winner:arena.matches(s)[n-1].a});}
  for(const n of [1,2,3,4,5,6,9,10])win(n);
  t.mock.method(arena.store,'get',async(g,k)=>g===id&&k===fixture.id?{...fixture,data:s}:undefined);
  const localFetch=fetch;
  t.mock.method(global,'fetch',async url=>{
    if(url==='https://discord.com/api/oauth2/token')return Response.json({access_token:'fixture'});
    if(url==='https://discord.com/api/v10/users/@me')return Response.json({id:user,username:'Luna'});
    if(url==='https://discord.com/api/v10/users/@me/guilds')return Response.json([{id,name:'Club',permissions:'0'}]);
    throw Error('External call');
  });
  const server=require('../src/dashboard').startDashboardServer(client,0);
  await once(server,'listening');
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port, path='/arena/'+id+'/'+fixture.id;
  const guest=await localFetch(base+path,{redirect:'manual'});
  assert.equal(guest.headers.get('location'),'/login?returnTo='+encodeURIComponent(path));
  const login=await localFetch(base+guest.headers.get('location'),{redirect:'manual'});
  const state=new URL(login.headers.get('location')).searchParams.get('state');
  const callback=await localFetch(base+'/oauth/callback?code=fixture&state='+state,{redirect:'manual'});
  assert.equal(callback.headers.get('location'),path);
  const {default:binary}=await import('@sparticuz/chromium');
  const browser=await require('playwright-core').chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1360,height:910},reducedMotion:'reduce'});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.context().addCookies([{url:base,name:'nexabot_session',value:callback.headers.get('set-cookie').split(';')[0].split('=')[1]}]);
  const res=await page.goto(base+path+'?lang=hu');
  assert.equal(res.status(),200);
  assert.equal(await page.locator('.ar-match').count(),15);
  assert.match(await page.textContent('.ar-jump'),/Meccsem/);
  for (const width of [1360,390,320]) {
    await page.setViewportSize({width,height:910});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);
    if(process.env.NEXA_TEST_ARTIFACTS)await page.screenshot({path:process.env.NEXA_TEST_ARTIFACTS+'/arena-'+width+'.png',animations:'disabled'});
  }
  await page.click('[data-ar-go="round-3"]');
  assert.ok(await page.evaluate(()=>document.querySelector('.ar-track').scrollLeft>0));
  await page.click('.ar-jump');
  await page.waitForFunction(()=>document.querySelector('#game-13').getBoundingClientRect().right<=innerWidth);
  for(const n of [7,8,11,12,13,14,15])win(n);
  fixture.revision++;
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForSelector('.ar-champ');
  assert.match(await page.textContent('.ar-champ'),/Luna/);
  await page.goto(base+path+'?lang=en');
  assert.match(await page.textContent('.ar-champ'),/Champion/);
  allowed=false;
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(()=>!document.querySelector('.ar-hero'));
  assert.doesNotMatch(await page.innerText('[data-arena]'),/Luna|Midnight Cup/);
  assert.deepEqual(errors,[]);
});
