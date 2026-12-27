'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {Collection}=require('discord.js');
const {PGlite}=require('@electric-sql/pglite');
const config=require('../src/config');
const service=require('../src/launch-service');
const gate=require('../src/launch-registry');
const games=require('../src/launch-games');
const discord=require('../src/launch-discord');
const {catalog,feature}=require('../src/launch-catalog');
const pages=require('../src/launch-pages');
const owner='700000000000000020',delegate='700000000000000021',user='700000000000000022';
const gid='400000000000000001',other='400000000000000002',hub='/owner/launch',area='/community/'+gid;
const actor={user:owner,manager:true,name:'Player 1'},member={user,name:'Player 2'};
const session={language:'hu',csrf:'test'};
const now=Date.parse('2027-03-26T14:00:00Z');
const room=k=>games.apply(k,null,actor,{action:'start',...games.defaults(k)},now);
const apply=(k,r,args,ctx=member,time=now)=>games.apply(k,r,ctx,{room:r.id,action:'save',...args},time);

test('All ten activities enforce manager-only setup and close, validate inputs and reset without leaking previous submissions',()=>{
  for (const {id:k} of catalog.slice(0,10)) {
    const r=room(k);
    assert.throws(()=>games.apply(k,null,member,{action:'start',...games.defaults(k)},now),{status:403});
    assert.throws(()=>apply(k,r,{room:'stale'}),{status:409});
    assert.throws(()=>apply(k,r,{action:'close',sure:'yes'}),{status:403});
    apply(k,r,{action:'close',sure:'yes'},actor);
    assert.throws(()=>apply(k,r,{}),{status:409});
    assert.throws(()=>apply(k,r,{action:'clear',sure:'yes'}),{status:403});
    assert.equal(apply(k,r,{action:'clear',sure:'yes'},actor),null);
  }
  assert.throws(()=>games.apply('quest',null,actor,{action:'start',title:'<script>',value:20,text:'one\ntwo'},now));
});

test('SYNC covers daylight saving and exports a real invite, BALANCE and MENTOR require voluntary participation',()=>{
  const s=room('sync');
  assert.equal(s.items.length,9);
  assert.deepEqual(s.items.map(x=>+new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Budapest',hour:'2-digit'}).format(x)),[17,19,21,17,19,21,17,19,21]);
  apply('sync',s,{pick:[1,2]});apply('sync',s,{pick:[2]});
  assert.equal(games.totals(s)[1],0);
  assert.throws(()=>apply('sync',s,{action:'final',index:2}),{status:403});
  apply('sync',s,{action:'final',index:2},actor);
  assert.match(pages.download('sync',{r:s,ctx:member},true)[2].toString(),/BEGIN:VEVENT[\s\S]*DTSTART:/);
  const b=games.trial('balance',true,now),groups=games.draft(b);
  assert.equal(groups[0].people.length,4);
  assert.equal(new Set(groups.flatMap(g=>g.people.map(v=>v.name))).size,8);
  assert.ok(Math.abs(groups[0].score-groups[1].score)<=2);
  const m=room('mentor');
  for(const [ctx,side] of [[actor,'coach'],[member,'student']])apply('mentor',m,{side,skill:1},ctx);
  apply('mentor',m,{action:'match',target:m.users[owner].id});
  const html=()=>pages.game(session,feature('mentor'),{r:m,ctx:actor},'/');
  assert.doesNotMatch(html(),/Megvan a párod/);
  apply('mentor',m,{action:'match',target:m.users[user].id},actor);
  assert.match(html(),/Megvan a párod/);
  apply('mentor',m,{action:'leave'});
  assert.equal(m.users[owner].choice,undefined);
});

test('QUEST deduplicates tasks, RADAR hides ballots even from managers, COUNCIL transfers ranked votes',()=>{
  const q=room('quest');
  assert.throws(()=>apply('quest',q,{pick:[1,1]}));
  apply('quest',q,{pick:[0,1]});apply('quest',q,{pick:[1]});
  assert.deepEqual(games.totals(q),[0,1,0]);
  const r=room('radar');
  const html=()=>pages.game(session,feature('radar'),{ctx:actor,r},'/');
  for(let i=0;i<5;i++)apply('radar',r,{score:5,topic:2},{user:String(BigInt(user)+BigInt(i))});
  assert.doesNotMatch(html(),/5.0 \/ 5/);
  apply('radar',r,{action:'close',sure:'yes'},actor);
  assert.match(html(),/5.0 \/ 5/);
  assert.ok(!html().includes(user));
  delete r.users[user];
  assert.doesNotMatch(html(),/5.0 \/ 5/);
  const c=games.trial('council',true,now);
  assert.throws(()=>apply('council',c,{rank:[0,1,1]}));
  assert.deepEqual(games.runoff(c).at(-1).winners,[0]);
  assert.equal(games.runoff(c)[0].out,2);
});

test('ACADEMY earns certificates, MOSAIC exports pixels, CHRONICLE moderates entries and ESCAPE protects answers',()=>{
  const a=room('academy');
  assert.equal(pages.download('academy',{ctx:member,r:a},true),null);
  apply('academy',a,{answer:a.items.map(v=>v.correct)});
  assert.match(pages.download('academy',{ctx:member,r:a},true)[2].toString(),/100%/);
  const m=room('mosaic');
  apply('mosaic',m,{index:255,color:2});
  assert.throws(()=>apply('mosaic',m,{index:0,color:3}),{status:429});
  assert.equal(pages.download('mosaic',{ctx:member,r:m},true)[2].readUInt32BE(),0x89504e47);
  const c=room('chronicle');
  apply('chronicle',c,{entry:'Community Birthday',day:'2027-01-01'});
  const feed=()=>pages.game(session,feature('chronicle'),{r:c,ctx:{user:delegate}},'/');
  assert.ok(!feed().includes('Community Birthday'));
  const check={action:'moderate',entry:c.items[0].id,decision:'approve'};
  assert.throws(()=>apply('chronicle',c,check),{status:403});
  apply('chronicle',c,check,actor);
  assert.ok(feed().includes('Community Birthday'));
  const e=room('escape');
  assert.doesNotMatch(pages.game(session,feature('escape'),{r:e,ctx:member},'/'),/\bMars\b/i);
  apply('escape',e,{answer:'x',index:0});
  assert.throws(()=>apply('escape',e,{answer:'Mars',index:0}),{status:429});
  for (const [index,answer] of ['Mars','32','axen'].entries())apply('escape',e,{answer,index},member,now+6000);
  assert.equal(e.closed,now+6000);
});

test('Only primary owner can publish, previews are private, stale and forged actions fail. All flags start closed, survive refresh and can be withdrawn.',async t=>{
  Object.assign(process.env,{CLIENT_ID:'500000000000000000',DISCORD_CLIENT_SECRET:'fixture',
    NEXA_EVOLUTION_ENABLED:'1',BOT_OWNER_ID:owner,NEXA_ORBIT_2027:'1',PUBLIC_URL:'https://example.test'});
  await config.setOwnerSettings({ownerUsers:[delegate]});
  const db=new PGlite();
  t.after(()=>db.close());
  t.mock.method(config,'dbQuery',async(sql,args)=>/nexabot_(launch|orbit)/.test(sql)?
    args?.length?db.query(sql,args):sql.includes('CREATE TABLE')?db.exec(sql):db.query(sql):null);
  t.mock.method(config,'dbTransaction',fn=>db.transaction(tx=>fn(tx.query.bind(tx))));
  t.mock.method(require('../src/platform-core'),'prefs',async()=>({config:{}}));
  const cmds=new Collection(),discordId=process.env.CLIENT_ID;
  const client={user:{id:discordId},isReady:()=>true,ws:{ping:32},nexaCommandsReady:true,
    application:{id:discordId,commands:{fetch:async()=>cmds,create:async body=>cmds.set(body.name,{...body,type:1,id:body.name,applicationId:discordId}),
    delete:async id=>cmds.delete(id)}},guilds:{cache:new Collection()},users:{cache:new Collection()}};
  let kicked=false;
  for(const id of [gid,other])client.guilds.cache.set(id,{id,name:id===gid?'NEXA Community':'Studio Server',memberCount:345,client,ownerId:owner,
    roles:{cache:new Collection()},channels:{cache:new Collection()},members:{cache:new Collection(),fetch:async({user:id})=>kicked?null:
      {id,user:{id,username:'Player'},permissions:{has:()=>false}}}});
  const localFetch=fetch;
  let loginId=owner;
  t.mock.method(global,'fetch',async url=>{
    if(url==='https://discord.com/api/oauth2/token')return Response.json({access_token:'test'});
    if(url==='https://discord.com/api/v10/users/@me')return Response.json({id:loginId,username:'Nexa Owner'});
    if(url==='https://discord.com/api/v10/users/@me/guilds')return Response.json([{id:gid,permissions:'0'}]);
    throw new Error('Unexpected request');
  });
  const server=require('../src/dashboard').startDashboardServer(client,0);
  await once(server,'listening');
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const request=(path,cookie='',data,site='same-origin')=>localFetch(base+path,{method:data?'POST':'GET',headers:{cookie,'sec-fetch-site':site},
    redirect:'manual',body:data?new URLSearchParams(data):undefined});
  const login=async id=>{
    loginId=id;
    const loc=(await request('/login?returnTo=%2Fowner%2Flaunch')).headers.get('location');
    const state=new URL(loc).searchParams.get('state');
    const callback=await request('/oauth/callback?code=fixture&state='+state);
    if(id===owner)assert.equal(callback.headers.get('location'),hub);
    return callback.headers.get('set-cookie').split(';')[0];
  };
  const cookie=await login(owner),secondary=await login(delegate),basic=await login(user);
  const get=(path,who=cookie)=>request(path,who);
  assert.equal((await get('/orbit')).status,404);
  assert.equal((await get(area)).status,404);
  assert.equal((await get(hub,secondary)).status,403);
  assert.equal((await get(hub+'/preview/orbit',basic)).status,403);
  assert.equal((await get(hub,'')).status,303);
  const landing=await get(hub+'?lang=hu');
  assert.equal(landing.status,200);
  assert.equal(landing.headers.get('cache-control'),'no-store');
  assert.equal((await landing.text()).match(/data-mode="locked"/g).length,11);
  const csrf=(await (await get(hub+'/sync')).text()).match(/name="csrf" value="([^"]+)"/)[1];
  const submit=(path,input,who=cookie)=>request(path,who,{csrf,...input});
  const payload={intent:'publish',confirm:'PUBLISH SYNC',revision:0};
  assert.equal((await submit(hub+'/sync',payload,secondary)).status,403);
  assert.equal((await submit(hub+'/sync',{...payload,csrf:'no'})).status,403);
  assert.equal((await request(hub+'/sync',cookie,{csrf,...payload},'cross-site')).status,403);
  assert.equal((await submit(hub+'/sync',{...payload,confirm:'PUBLISH QUEST'})).status,400);
  assert.equal((await submit(hub+'/all',payload)).status,404);
  await assert.rejects(gate.set(delegate,'sync',true,0,'PUBLISH SYNC',()=>true),{status:403});
  await assert.rejects(gate.set(owner,'sync',true,0,'PUBLISH SYNC',()=>false),{status:401});
  for(const item of catalog)assert.equal((await get(hub+'/preview/'+item.id)).status,200,item.id);
  const {default:binary}=await import('@sparticuz/chromium');
  const browser=await require('playwright-core').chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1360,height:1010},reducedMotion:'reduce'});
  page.setDefaultTimeout(16000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.context().addCookies([{url:base,name:'nexabot_session',value:cookie.split('=')[1]}]);
  async function visit(path,name,selector) {
    await page.goto(base+path);
    await page.waitForSelector(selector);
    for(const width of [1360,820,390,320]){
      await page.setViewportSize({width,height:width<500?844:1010});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+name+width);
      if(process.env.NEXA_TEST_ARTIFACTS&&[1360,390].includes(width))await page.screenshot({path:process.env.NEXA_TEST_ARTIFACTS+'/'+name+width+'.png'});
    }
    await page.setViewportSize({width:1360,height:1010});
  }
  await visit(hub+'?lang=hu','releases','[data-release]');
  await page.fill('[data-find]','kozos ido');
  assert.equal(await page.locator('[data-release]:visible').count(),1);
  await page.click('[data-scope=live]');
  assert.ok(await page.isVisible('[data-empty]'));
  await visit('/owner?lang=hu','center','[data-server-find]');
  await page.fill('[data-server-find]','studio');
  assert.equal(await page.locator('[data-server]:visible').count(),1);
  await visit(hub+'/preview/mosaic','pixels','.lc-pixels');
  await page.click('button[value="23"]');
  await page.waitForSelector('.lc-pixels');
  await page.goto(base+hub+'/preview/orbit');
  await page.waitForSelector('.ob-map');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM nexabot_launch_rooms')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM nexabot_launch_events')).rows[0].n,0);
  assert.equal(cmds.size,0);
  await visit(hub+'/sync','confirm','input[name=confirm]');
  await page.fill('input[name=confirm]','PUBLISH SYNC');
  await page.click('button.lc-solid');
  await page.waitForSelector('[data-release=sync][data-mode=live]');
  assert.equal((await submit(hub+'/sync',payload)).status,409);
  assert.equal((await get(area+'/quest')).status,404);
  assert.equal((await get('/community/'+other)).status,403);
  assert.equal((await get('/orbit')).status,404);
  assert.deepEqual([...cmds.keys()],['kozosseg']);
  await visit(area+'/sync','community','input[name=title]');
  await page.click('button.lc-solid');
  await page.waitForSelector('input[name=pick]');
  const privateView=await (await get(area+'/sync',basic)).text();
  const field=s=>privateView.match(new RegExp('name="'+s+'" value="([^"]+)"'))[1];
  const form={csrf:field('csrf'),room:field('room'),revision:field('revision'),action:'save',pick:1};
  assert.equal((await request(area+'/sync',basic,form)).status,303);
  assert.equal((await request(area+'/sync',basic,{...form,action:'close',sure:'yes'})).status,403);
  kicked=true;
  assert.equal((await request(area+'/sync',basic,form)).status,403);
  kicked=false;
  assert.equal((await submit(hub+'/sync',{intent:'hide',revision:1,confirm:'HIDE SYNC'})).status,303);
  assert.equal(cmds.size,0);
  assert.equal((await get(area+'/sync',basic)).status,404);
  assert.equal((await request(area+'/sync',basic,form)).status,404);
  await assert.rejects(service.game({...actor,gid},'sync',form,()=>true),{status:404});
  assert.equal((await submit(hub+'/orbit',{...payload,confirm:'PUBLISH ORBIT'})).status,303);
  assert.equal((await get('/orbit/'+gid+'/state')).status,200);
  assert.deepEqual([...cmds.keys()],['orbit']);
  assert.equal((await submit(hub+'/orbit',{intent:'hide',revision:1,confirm:'HIDE ORBIT'})).status,303);
  assert.equal((await get('/assets/nexa-orbit.js')).status,404);
  assert.equal((await get('/orbit/'+gid+'/state')).status,404);
  const race=await Promise.allSettled([1,2].map(()=>gate.set(owner,'sync',true,2,payload.confirm,()=>true)));
  assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
  await assert.rejects(service.game({...actor,gid},'sync',form,()=>true),{status:409});
  await gate.refresh();
  assert.ok(gate.enabled('sync'));
  assert.equal((await gate.board(owner)).events.length,5);
  for(const f of catalog.slice(1))await gate.set(owner,f.id,true,f.id==='orbit'?2:0,'PUBLISH '+f.name,()=>true);
  assert.deepEqual(discord.definitions().map(item=>item.name),['kozosseg','orbit']);
  assert.equal((await service.list(gid)).length,10);
  assert.equal((await service.list(other)).filter(x=>x.title).length,0);
  await visit(area,'all','[data-release]');
  assert.equal(await page.locator('[data-release]').count(),10);
  const values={balance:{level:'2',role:'0'},mentor:{skill:'0',side:'coach'},quest:{pick:'1'},radar:{score:'3',topic:'2'},
    council:{rank:['1','0','2']},academy:{answer:[1,1,1]},mosaic:{index:1,color:2},chronicle:{entry:'Launch Day',day:'2025-01-02'},escape:{index:0,answer:'Mars'}};
  for (const f of catalog.slice(1,10)) {
    const k=f.id,path=area+'/'+k;
    const {r,revision}=await service.game({...actor,gid},k,{...games.defaults(k),action:'start',revision:1},()=>true);
    const input={...values[k],action:'save',revision,room:r.id};
    const updated=await service.game({...member,gid},k,input,()=>true);
    assert.ok(updated.r);
    assert.equal((await get(path,basic)).status,200);
    assert.equal((await service.game({...member,gid:other},k,null,()=>true)).r,null);
    await gate.set(owner,k,false,revision,'HIDE '+f.name,()=>true);
    assert.equal((await get(path,basic)).status,404);
    await assert.rejects(service.game({...actor,gid},k,input,()=>true),{status:404});
  }
  await gate.set(owner,'sync',false,3,'HIDE SYNC',()=>true);
  await gate.set(owner,'orbit',false,3,'HIDE ORBIT',()=>true);
  assert.equal((await service.list(gid)).length,0);
  assert.deepEqual(discord.definitions(),[]);
  assert.deepEqual(errors,[]);
});
