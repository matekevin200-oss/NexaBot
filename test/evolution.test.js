'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {once}=require('node:events');
const {Collection}=require('discord.js');
const {PGlite}=require('@electric-sql/pglite');
const config=require('../src/config');
const theme=require('../src/evolution-theme');
const panels=require('../src/evolution-panels');
const access=require('../src/access-policy');
const web=require('../src/evolution-web');
const core=require('../src/platform-core');
const owner='111111111111111111',operator='222222222222222222',admin='333333333333333333';
const north='400000000000000001',south='400000000000000002',bot='500000000000000000';
const guilds=[north,south].map((id,i)=>({
  id,ownerId:admin,available:true,memberCount:50,name:i?'South team':'Északi közösség',roles:{cache:new Collection()},
  members:{cache:new Collection(),fetch:async({user})=>({id:user,user:{id:user},roles:{cache:new Collection()},permissions:{has:()=>true}})},channels:{cache:new Collection()}
}));
const client={user:{id:bot},isReady:()=>true,ws:{ping:44},guilds:{cache:new Collection(guilds.map(g=>[g.id,g]))},
  users:{cache:new Collection(),fetch:async id=>({id,username:'Test account'})}};
for(const guild of guilds)guild.client=client;
const up=fs.readFileSync('migrations/006_evolution.up.sql','utf8');
const down=fs.readFileSync('migrations/006_evolution.down.sql','utf8');
const db=new PGlite(),oldQuery=config.dbQuery;
const acl={ownerAclEnabled:true,ownerUsers:[operator],ownerGuildAccess:{[operator]:[north]},
  themeGrants:{[operator]:['edit','test','bogus'],[admin]:['publish']}};
before(async()=>{
  process.env.BOT_OWNER_ID=owner;
  process.env.NEXA_EVOLUTION_ENABLED='1';
  process.env.CLIENT_ID=bot;
  process.env.DISCORD_CLIENT_SECRET='fixture';
  await db.exec(`CREATE TABLE nexabot_audit_logs(action text,actor_id text,metadata jsonb);
    CREATE TABLE nexabot_owner_settings(settings_key text,settings jsonb);
    INSERT INTO nexabot_owner_settings VALUES ('global','{"legacy":true}');
    CREATE TABLE nexabot_guild_configs(guild_id text primary key,config jsonb);
    INSERT INTO nexabot_guild_configs VALUES ('test-guild','{"color":"blue"}');
    CREATE TABLE nexabot_public_panels(guild_id text,channel_id text,message_id text,state text,updated_at timestamptz DEFAULT now());
    CREATE TABLE nexabot_role_panels(guild_id text,channel_id text,message_id text,panel_type text,roles jsonb,created_at timestamptz DEFAULT now());
    CREATE TABLE nexabot_game_voice_settings(guild_id text,panel_channel_id text,panel_message_id text,updated_at timestamptz DEFAULT now());
    CREATE TABLE nexabot_music_settings(guild_id text primary key,config jsonb);
    CREATE TABLE nexabot_ticket_open_locks(scope_key text primary key,lease_token text,expires_at timestamptz);
    ${up} ${up}`);
  config.dbQuery=async(sql,args)=>{
    const result=await db.query(sql,args);
    return {...result,rowCount:result.rows.length||result.affectedRows};
  };
  await config.setOwnerSettings(acl);
});
after(async()=>{config.dbQuery=oldQuery;await db.close();});

test('Evolution is opt-in. Server management and Owner membership alone do not grant publication',async()=>{
  assert.deepEqual(access.themeActions(admin),[]);
  assert.deepEqual(access.themeActions(operator),['edit','test']);
  assert.deepEqual(access.themeActions(owner),['edit','test','publish']);
  assert.equal((await core.viewer(guilds[0],operator)),null);
  await assert.rejects(core.viewer(guilds[1],operator),{status:404});
  await assert.rejects(theme.change(client,admin,{action:'publish'}),{status:403});
  await assert.rejects(theme.change(client,operator,{action:'schedule'}),{status:403});
  await assert.rejects(theme.read(client,admin),{status:403});
  await config.setOwnerSettings({...acl,ownerUsers:[]});
  await config.setOwnerSettings({...config.getOwnerSettings(),ownerUsers:[operator],ownerAclEnabled:true});
  assert.deepEqual(access.themeActions(operator),[]);
  await config.setOwnerSettings(acl);
  delete process.env.NEXA_EVOLUTION_ENABLED;
  await assert.rejects(theme.read(client,owner),{status:403});
  process.env.NEXA_EVOLUTION_ENABLED='1';
});

test('Annual Christmas slots use local boundaries across years, reject conflicts and resume the previous theme',()=>{
  const base=theme.presets[0],holiday=theme.presets[1];
  const window={start:'2026-12-24T00:00',end:'2027-01-02T00:00',annual:'1',zone:'Europe/Budapest'};
  const calendar=[theme.schedule(window,holiday,[])];
  const at=s=>theme.resolve({calendar,base},Date.parse(s));
  assert.equal(at('2025-12-25T00:00Z'),base);
  assert.equal(at('2027-12-23T22:59Z'),base);
  assert.equal(at('2027-12-23T23:00Z'),holiday);
  assert.equal(at('2028-01-01T22:59Z'),holiday);
  assert.equal(at('2028-01-01T23:00Z'),base);
  assert.equal(theme.resolve({calendar,base,manual:theme.presets[2]},Date.parse('2027-12-25T12:00Z')),theme.presets[2]);
  assert.throws(()=>theme.schedule({...window,start:'2028-01-01T10:00',end:'2028-01-01T12:00',annual:'0'},base,calendar),{reason:'conflict'});
  assert.throws(()=>theme.schedule({...window,zone:'bad zone'},base,[]),{field:'zone'});
  assert.throws(()=>theme.schedule({...window,start:'2026-02-31T12:00'},base,[]),{field:'start'});
  assert.equal(theme.schedule({...window,start:'2027-01-02T00:00',end:'2027-01-03T00:00'},base,calendar).theme,base);
});

async function apply(actor,action,style='summer',more={}) {
  const {revision}=await theme.refresh();
  return theme.change(client,actor,{action,theme:style,revision:String(revision),...more});
}
test('Draft, trial and live snapshots stay isolated, conditional writes journal only the winner',async()=>{
  const draft={...theme.presets[5],accent:'#89e6fd',activity:'NEXA community'};
  const selection=await apply(operator,'save','summer',draft);
  assert.deepEqual(selection.guilds.map(g=>g.id),[north]);
  assert.equal(selection.active,null);
  await assert.rejects(apply(operator,'test','summer',{guild:south}),{status:403});
  await apply(operator,'test','summer',{guild:north});
  assert.equal(theme.current(north).accent,draft.accent);
  assert.equal(theme.current(south),null);
  await apply(owner,'publish','summer');
  const previous=await theme.refresh();
  await apply(operator,'save','summer',{...draft,accent:'#b1fdae'});
  assert.equal(theme.current().accent,draft.accent);
  await assert.rejects(apply(operator,'save','summer',{...draft,accent:'#111111'}),{reason:'contrast'});
  await assert.rejects(theme.change(client,owner,{action:'manual',theme:'winter',revision:String(previous.revision)}),{status:409});
  const rev=(await theme.refresh()).revision;
  const results=await Promise.allSettled(['winter','easter'].map(key=>theme.change(client,owner,{action:'manual',theme:key,revision:String(rev)})));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.status,409);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM nexabot_audit_logs')).rows[0].n,rev+1);
  const design=require('../src/next-design');
  design.setThemeReader(theme.current);
  assert.equal(design.get(north).accent,draft.accent);
  assert.notEqual(design.get(south).accent,draft.accent);
  const restored=await apply(owner,'rollback','original',{target:String(rev+1)});
  assert.equal(restored.active.accent,draft.accent);
  await apply(owner,'restore');
  assert.equal(theme.current(north),null);
  assert.equal(theme.current(south),null);
});

test('Scheduled snapshots survive a database reload and block an unsafe rollback',async()=>{
  await apply(owner,'schedule','christmas',{start:'2026-12-24T00:00',end:'2027-01-02T00:00',annual:'1',zone:'Europe/Budapest'});
  const persisted=await theme.refresh();
  assert.equal(theme.resolve(persisted.settings,Date.parse('2029-12-31T12:00Z')).key,'christmas');
  assert.equal(theme.resolve(persisted.settings,Date.parse('2030-01-02T00:00Z')),null);
  await assert.rejects(db.exec(down),/Clear live themes/);
  await apply(owner,'restore');
});

test('Panel worker resumes expired leases and edits only registered NEXA messages. Buttons, custom text and original colors survive',async()=>{
  const components=[{type:17,accent_color:98765,components:[{type:10,content:'Custom @everyone'},
    {type:1,components:[{type:2,custom_id:'ticket_type:support',label:'Help'}]}]}];
  const edited=[],messages={};
  for (const [i,guild] of guilds.entries()) {
    const id=String(700+i);
    messages[id]={id,author:{id:i?'other':bot},components:structuredClone(components),edit:async patch=>{
      assert.deepEqual(patch.allowedMentions,{parse:[],repliedUser:false});
      edited.push(patch);messages[id].components=patch.components;
    }};
    guild.channels.fetch=async()=>({guild,isTextBased:()=>true,messages:{fetch:async({message})=>messages[message]}});
    await db.query("INSERT INTO nexabot_public_panels VALUES ($1,'123',$2,'synced')",[guild.id,id]);
  }
  const settings={base:theme.presets[1]};
  await panels.reconcile(settings);
  await db.exec("UPDATE nexa6_panel_jobs SET state='working',lease_until=now()-interval '1 minute'");
  const key='public-panel:'+north+':123';
  await db.query("INSERT INTO nexabot_ticket_open_locks VALUES ($1,'earlier',now()+interval '1 minute')",[key]);
  await panels.sync(client,settings);
  assert.equal(edited.length,0);
  assert.equal((await db.query('SELECT state FROM nexa6_panel_jobs WHERE guild_id=$1',[north])).rows[0].state,'working');
  await db.query("DELETE FROM nexabot_ticket_open_locks WHERE scope_key=$1",[key]);
  await db.exec("UPDATE nexa6_panel_jobs SET lease_until=now()-interval '1 minute' WHERE state='working'");
  await panels.sync(client,settings);
  await panels.sync(client,settings);
  assert.equal(edited.length,1);
  assert.deepEqual(edited[0].components[0].components,components[0].components);
  assert.equal(edited[0].components[0].accent_color,parseInt(theme.presets[1].accent.slice(1),16));
  const {jobs,failures}=await theme.read(client,owner);
  assert.deepEqual(failures,[{guild:'South team',channel:'123',message:'701',error:'author'}]);
  await config.setOwnerSettings({...acl,themeGrants:{[operator]:['publish']}});
  assert.deepEqual((await theme.read(client,operator)).failures,[]);
  await config.setOwnerSettings(acl);
  assert.equal(jobs.find(j=>j.state==='failed').count,1);
  messages['701'].author.id=bot;
  await apply(owner,'retry');
  await panels.sync(client,settings);
  assert.equal(edited.length,2);
  assert.ok(JSON.stringify((await db.query('SELECT * FROM nexa6_panel_jobs')).rows).indexOf('Custom')===-1);
  await assert.rejects(db.exec(down),/Restore panel styles/);
  await panels.sync(client,{});
  assert.equal(edited.length,4);
  assert.deepEqual(messages['701'].components,components);
  assert.deepEqual(messages['700'].components,components);
});

test('Role, voice, shift and application panel identities are checked before a color-only edit',async()=>{
  for (const [kind,ids] of [['voice',['game_voice:choose']],['role',['community_self_roles']],
    ['role',['community_role_toggle:'+north]],['reaction',[]],['shift',['shift_start','shift_end']],['application',['tgf_start:test']]]) {
    const message={guildId:north,channelId:'713',id:'900'+kind,author:{id:bot,bot:true},embeds:[{color:1,description:'Unchanged'}],
      components:ids.length?[{type:1,components:ids.map(custom_id=>({type:2,custom_id}))}]:[]};
    const payload=panels.payloadFor(message,{kind,desired:'#abcdef'});
    assert.deepEqual(payload.edit.embeds,[{color:0xabcdef,description:'Unchanged'}]);
    assert.equal(payload.edit.components,undefined);
    assert.deepEqual(payload.edit.allowedMentions.parse,[]);
    assert.throws(()=>panels.payloadFor(message,{kind:'ticket',desired:'#abcdef'}),/not_panel/);
    if(ids.length){
      const v2={components:[{type:17,accent_color:10,components:message.components}]};
      const next=panels.payloadFor(v2,{kind,desired:'#abcdef'});
      assert.equal(next.edit.components[0].accent_color,0xabcdef);
      assert.deepEqual(next.edit.components[0].components,message.components);
    }
    if(['shift','application'].includes(kind)) {
      await panels.track(message,bot);
      await panels.track(message,bot);
      assert.equal((await db.query('SELECT kind FROM nexa6_panel_refs')).rows.length,1);
      await panels.forget(message);
    }
  }
});

test('NEXA builders round-trip original buttons and selections through a theme edit and reset',()=>{
  const existing=require('../src/panels');
  const role={id:'699999999999999999',name:'Member'};
  const guild={id:north,roles:{cache:new Map([[role.id,role]])}};
  for (const [kind,payload] of [
    ['ticket',existing.ticketPanel('Original text','hu',['report','support'],{},[],north)],
    ['ticket',existing.ticketPanel('Original text','hu',['report','support'])],
    ['voice',require('../src/game-voice-discord').panelPayload(en=>en)],
    ['role',require('../src/community').rolePanel(guild,[role.id],'select')],
    ['role',require('../src/community').rolePanel(guild,[role.id],'button')],
    ['shift',require('../src/shifts').shiftPanel()],
    ['application',existing.applicationPanel()],
    ['application',require('../src/applications').applicationPanel({title:'Support',key:'test',questions:['One']})]
  ]){
    const before=JSON.parse(JSON.stringify(payload));
    const {edit,original}=panels.payloadFor(payload,{kind,desired:'#f6c344'});
    assert.ok(edit);
    const changed={...before,...edit};
    const restore=panels.payloadFor(changed,{kind,original,desired:null});
    const result={...changed,...restore.edit};
    assert.deepEqual(result.components,before.components);
    assert.deepEqual(result.embeds,before.embeds);
    assert.deepEqual(result.allowedMentions.parse,[]);
  }
});

test('Bilingual web in Chromium uses OAuth, CSRF, live previews and user-scoped favorites without a live Discord session',async t=>{
  const {startDashboardServer}=require('../src/dashboard');
  const server=startDashboardServer(client,0);
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const {chromium}=require('playwright-core');
  const {default:binary}=await import('@sparticuz/chromium');
  const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1280,height:880}});
  // The browser and the API test client have independent request budgets, even on fast CI runners.
  await page.setExtraHTTPHeaders({'x-forwarded-for':'192.0.2.90'});
  const failures=[];
  page.on('pageerror',err=>failures.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error')failures.push(msg.text().slice(0,200));});
  // The headless browser uses software rendering on shared runners. Allow
  // a complete 12-second UI refresh cycle before declaring a locator missing.
  page.setDefaultTimeout(20_000);
  page.setDefaultNavigationTimeout(30_000);
  const localFetch=fetch;
  let login=owner;
  t.mock.method(global,'fetch',async url=>{
    if(url==='https://discord.com/api/oauth2/token')return Response.json({access_token:'fixture'});
    if(url==='https://discord.com/api/v10/users/@me')return Response.json({id:login,username:'Test account'});
    if(url==='https://discord.com/api/v10/users/@me/guilds')return Response.json(login===owner?[{id:north,name:guilds[0].name,owner:true}]:[]);
    throw new Error('No external network in dashboard tests');
  });
  async function session(id){
    login=id;
    const auth=await localFetch(base+'/login?authorize=1',{redirect:'manual'});
    const state=new URL(auth.headers.get('location')).searchParams.get('state');
    const callback=await localFetch(base+'/oauth/callback?code=fixture&state='+state,{redirect:'manual'});
    assert.equal(callback.headers.get('location'),'/dashboard');
    return callback.headers.get('set-cookie').split(';')[0];
  }
  async function size(width,name){
    await page.setViewportSize({width,height:880});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(done)));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'layout overflow '+name+width);
    if(process.env.NEXA_TEST_ARTIFACTS){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({animations:'disabled',path:process.env.NEXA_TEST_ARTIFACTS+'/'+name+width+'.png'});}
  }
  const themeEntry=await localFetch(base+'/owner/themes',{redirect:'manual'});
  assert.equal(themeEntry.headers.get('location'),'/login?returnTo=%2Fowner%2Fthemes');
  const guest=await localFetch(base+'/owner/themes/state');
  assert.equal(guest.status,401);
  assert.equal((await localFetch(base+'/owner/themes/state',{headers:{cookie:await session(admin)}})).status,403);
  const op=await session(operator);
  await localFetch(base+'/dashboard',{headers:{cookie:op}});
  const allowed=async()=>await (await localFetch(base+'/dashboard/favorites',{headers:{cookie:op}})).json();
  assert.deepEqual((await allowed()).map(g=>g.id),[north]);
  await config.setOwnerSettings({...acl,ownerGuildAccess:{[operator]:[south]}});
  assert.deepEqual(await allowed(),[]);
  await config.setOwnerSettings(acl);
  const opPage=await localFetch(base+'/owner/themes',{headers:{cookie:op}});
  const html=await opPage.text();
  assert.doesNotMatch(html,/data-action="publish"/);
  const csrf=html.match(/data-csrf="([^"]+)"/)[1];
  for(const [action,key] of [['publish',csrf],['save','wrong']]){
    const res=await localFetch(base+'/owner/themes',{method:'POST',headers:{cookie:op},body:new URLSearchParams({action,csrf:key})});
    assert.equal(res.status,403);
  }
  await page.goto(base+'/');
  await page.waitForSelector('#servers');
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.equal(await page.textContent('#members'),'100');
  await size(1280,'home');
  await size(390,'home');
  await page.click('#demo-go');
  assert.match(await page.textContent('#demo-message'),/Private ticket/);
  await page.selectOption('#motion','off');
  await page.goto(base+'/?lang=hu');
  await page.waitForSelector('body[data-mode=off]');
  assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
  assert.match(await page.textContent('#demo-go'),/Ticket nyitása/);
  await size(390,'hu');
  await page.goto(base+'/login');
  await size(390,'login');
  assert.equal(await page.locator('html').getAttribute('lang'),'hu');
  await page.selectOption('#motion','auto');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForSelector('body[data-mode=eco]');
  async function surface(path,selector,name){
    const res=await page.goto(base+path);
    assert.equal(res.status(),200,path);
    await page.waitForSelector('body.n6-site[data-mode=eco] .n6-content '+selector);
    assert.equal(await page.locator('.mast .brand').count(),1);
    assert.equal(await page.locator('footer.shell #motion').count(),1);
    assert.equal(await page.locator('main h1').count(),1,path);
    assert.equal(await page.locator('main .hero .art img').count(),1,path);
    for(const width of [1280,820,390])await size(width,name);
  }
  await surface('/commands?lang=hu','[data-command-search]','commands');
  assert.equal(await page.locator('a[href="/owner"]').count(),0);
  await page.fill('[data-command-search]','slowmode');
  assert.equal(await page.locator('.nexa-command-group li:visible').count(),1);
  assert.match(await page.textContent('[data-command-count]'),/^1 parancs$/);
  await page.fill('[data-command-search]','zene keresés');
  assert.equal(await page.textContent('.nexa-command-group li:visible'),'/zene kereses');
  await page.fill('[data-command-search]','zzz-missing');
  assert.equal(await page.isVisible('[data-no-commands]'),true);
  await page.fill('[data-command-search]','');
  assert.equal(await page.isVisible('[data-no-commands]'),false);
  await surface('/tudaskozpont?lang=hu','.nexa-reference-index','guides');
  assert.ok(await page.locator('.nexa-reference-topic dd').evaluateAll(nodes=>nodes.every(el=>el.textContent.trim() && el.textContent!=='undefined')));
  const topic=page.locator('.nexa-reference-index a').nth(1);
  const href=await topic.getAttribute('href');
  await topic.click();
  await page.waitForSelector(href);
  await page.waitForSelector('.nexa-reference-index [aria-current=location]');
  assert.equal(await topic.getAttribute('aria-current'),'location');
  await surface('/platform?lang=en','.nexa-modules','platform');
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  await surface('/privacy?lang=hu','.n6-intro','privacy');
  await surface('/terms?lang=hu','.n6-intro','terms');
  const cookie=await session(owner);
  await page.context().addCookies([{url:base,name:'nexabot_session',value:cookie.split('=')[1]}]);
  await page.goto(base+'/dashboard?lang=hu');
  await size(390,'picker');
  // A busy dashboard must still be able to save after a minute of read-only requests.
  for(let n=0;n<41;n++)assert.equal((await localFetch(base+'/evolution/public')).status,200);
  const ownerCsrf=await page.getAttribute('#picker','data-csrf');
  const grant=(cookie,csrf)=>localFetch(base+'/owner/access/servers',{method:'POST',redirect:'manual',headers:{cookie},
    body:new URLSearchParams({csrf,owner_id:operator,guild_ids:north,theme_grants_present:'1',theme_action:'publish'})});
  assert.equal((await grant(op,csrf)).status,403);
  assert.equal((await grant(cookie,'invalid')).status,403);
  assert.deepEqual(access.themeActions(operator),['edit','test']);
  assert.ok([302,303].includes((await grant(cookie,ownerCsrf)).status));
  assert.deepEqual(access.themeActions(operator),['publish']);
  await config.setOwnerSettings(acl);
  assert.equal(await page.locator('[data-server]').count(),2);
  await page.fill('input[type=search]','eszaki');
  assert.equal(await page.locator('[data-server]:visible').count(),1);
  await page.click('[data-star]:visible');
  await page.waitForSelector('[data-star][aria-pressed=true]');
  await page.fill('input[type=search]','');
  await page.click('[data-sort=favorite]');
  assert.equal(await page.locator('[data-server]:visible').count(),1);
  await web.opened(owner,south);
  await page.reload();
  await page.click('[data-sort=recent]');
  assert.equal(await page.locator('[data-server]:visible').getAttribute('data-server'),south);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM nexa6_server_preferences WHERE user_id=$1',[operator])).rows[0].n,0);
  // Contract for the two inboxes: search the complete history, preserve scope on every route.
  const schema=fs.readFileSync('src/config.js','utf8');
  await db.exec(schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS nexabot_tickets ('),schema.indexOf('CREATE TABLE IF NOT EXISTS nexabot_ticket_notes ('))+
    schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS nexabot_web_support_messages ('),schema.indexOf("${require('./web-support-ai-schema')}"))+
    require('../src/web-support-ai-schema')+`
    ALTER TABLE nexabot_tickets ADD COLUMN subject text, ADD COLUMN tags jsonb DEFAULT '[]', ADD COLUMN history_synced_at timestamptz DEFAULT now(), ADD COLUMN form_data jsonb;
    CREATE TABLE nexabot_ticket_messages (id BIGSERIAL PRIMARY KEY,guild_id text,ticket_id bigint,internal boolean,author_name text,content text,created_at timestamptz,state text);
    CREATE TABLE nexabot_ticket_notes (id BIGSERIAL PRIMARY KEY,ticket_id bigint,author_id text,content text);
    INSERT INTO nexabot_tickets (owner_id,guild_id,category,channel_id,subject) VALUES
      ('${owner}','${north}','support','c1','Szerveres kérdés'),('${admin}','${north}','support','c2','Hidden server case');
    INSERT INTO nexabot_web_support_tickets (user_id,username,subject,priority,category) VALUES
      ('${admin}','Anna','Eltűnt az üdvözlőüzenet','high','bug'),
      ('${owner}','Test','Saját jegy','normal','other');
    INSERT INTO nexabot_web_support_messages(ticket_id,author_id,author_name,source,content,internal) VALUES
      (1,'${admin}','Anna','web','Need assistance',false),
      (1,'${owner}','Owner','owner','private note',true),
      (2,'${owner}','Owner','owner','not in customer view',true);`);
  const adminCookie=await session(admin);
  const asUser=(path,key,body)=>localFetch(base+path,{headers:{cookie:key},redirect:'manual',
    ...(body?{method:'POST',body:new URLSearchParams(body)}:{})});
  for(const path of ['/support/1','/api/support/1','/support/1/transcript']){
    assert.equal((await asUser(path,op)).status,404);
    assert.equal((await asUser(path,cookie)).status,404);
  }
  assert.equal((await asUser('/api/support/1?staff=1',op)).status,403);
  assert.equal((await asUser('/owner/support/1',op)).status,403);
  assert.equal((await asUser('/api/support/1?before=bad',adminCookie)).status,400);
  assert.equal((await asUser('/api/support/1?staff=1',cookie)).status,200);
  assert.doesNotMatch(await (await asUser('/api/support/2',cookie)).text(),/not in customer view/);
  const loginRedirect=await asUser('/support/1','');
  assert.match(loginRedirect.headers.get('location'),/returnTo=%2Fsupport%2F1/);
  await surface('/helpdesk?lang=hu','[data-desk-search]','desk-guilds');
  await page.fill('[data-desk-search]','zzz');
  assert.equal(await page.isVisible('[data-desk-empty]'),true);
  await page.fill('[data-desk-search]','eszaki');
  await page.press('[data-desk-search]','Enter');
  await page.waitForSelector('.n6-case');
  assert.equal(await page.locator('.n6-case').count(),1);
  assert.match(await page.textContent('.n6-case'),/Szerveres kérdés/);
  guilds[0].roles.fetch=async()=>guilds[0].roles.cache;
  guilds[0].channels.fetch=async()=>guilds[0].channels.cache;
  const operations='/dashboard/guild/'+north+'/operations/tickets';
  const review=t.mock.method(require('../src/next-ticket-autopilot'),'reviewState',async()=>null);
  const staffPage=await require('../src/platform-web').render(guilds[0],{user:{id:owner},language:'hu',csrf:'csrf'},'tickets',new URLSearchParams({q:'kerdes szerveres'}));
  assert.match(staffPage.html,/Szerveres kérdés/);
  assert.doesNotMatch(staffPage.html,/Hidden server case/);
  const staffThread=await require('../src/platform-web').render(guilds[0],{user:{id:owner},language:'hu',csrf:'csrf'},'tickets/1',new URLSearchParams());
  for(const action of ['claim','priority','assign','close','reply','note'])assert.ok(staffThread.html.includes('name="action" value="'+action+'"'),action);
  assert.ok(staffThread.html.includes(operations));
  review.mock.restore();
  await surface('/support?lang=hu','#new-ticket','desk-new');
  assert.equal(await page.locator('.n6-case').count(),1);
  assert.match(await page.textContent('.n6-case'),/Saját jegy/);
  const invalid=await asUser('/support',cookie,{csrf:ownerCsrf,subject:'  ',content:'</textarea> keep this',category:'bug'});
  assert.equal(invalid.status,400);
  assert.match(await invalid.text(),/&lt;\/textarea&gt; keep this/);
  const {SUPPORT_GUILD_ID}=require('../src/constants');
  const sentMessages=[];
  const channel={id:'710000000000000001',isTextBased:()=>true,send:async payload=>{
    sentMessages.push(payload);return {id:String(1000+sentMessages.length)};
  }};
  client.channels={cache:new Collection([[channel.id,channel]])};
  const roles=new Collection([['role',{name:'Support',id:'610000000000000001'}]]);
  client.guilds.cache.set(SUPPORT_GUILD_ID,{id:SUPPORT_GUILD_ID,name:'Support',memberCount:1,
    roles:{cache:roles,fetch:async()=>roles},members:{me:{id:bot}},channels:{fetch:async()=>[],cache:client.channels.cache}});
  const recovery=require('../src/ticket-recovery');
  t.mock.method(recovery,'ensureTicketCategory',async()=>({id:'c'}));
  t.mock.method(recovery,'createTicketChannel',async()=>channel);
  t.mock.method(require('../src/next-ticket-autopilot'),'announceOpen',async()=>{});
  const adminForm=await (await asUser('/support',adminCookie)).text();
  const ticketKey=adminForm.match(/name="request_key" value="([^"]+)"/)[1];
  const initial={csrf:adminForm.match(/name="csrf" value="([^"]+)"/)[1],subject:'Kék háttér',content:'Első nyitás',priority:'high',category:'bug',request_key:ticketKey};
  for(let i=0;i<2;i++){
    const opened=await asUser('/support',adminCookie,initial);
    assert.equal(opened.status,303);
    assert.equal(opened.headers.get('location'),'/support/3');
  }
  assert.equal(sentMessages.length,2);
  assert.equal((await asUser('/support/3/reply',adminCookie,{csrf:initial.csrf,content:'Részletek'})).status,303);
  await surface('/owner/support?lang=hu','.n6-query','desk-owner');
  await page.fill('.n6-query input[name=q]','udvozlo eltunt');
  await page.click('.n6-query button');
  await page.waitForURL(/q=udvozlo/);
  assert.equal(await page.locator('.n6-case').count(),1);
  assert.match(await page.textContent('.n6-case'),/Eltűnt/);
  await surface('/owner/support/3?lang=hu','[data-support-controls]','desk-ticket');
  await page.waitForSelector('[data-live-sync].is-live');
  assert.equal(await page.locator('.n6-msg').count(),2);
  await page.fill('[data-support-composer] textarea','Rendben, javítjuk.');
  await page.press('[data-support-composer] textarea','Control+Enter');
  await page.waitForSelector('.n6-msg[data-kind="me"]');
  assert.equal(sentMessages.length,4);
  assert.equal((await asUser('/owner/support/3/note',cookie,{csrf:ownerCsrf,content:'internal only'})).status,303);
  assert.equal(sentMessages.length,4);
  const customer=await (await asUser('/api/support/3',adminCookie)).json();
  assert.equal(customer.messages.length,3);
  assert.equal(customer.messages[2].kind,'them');
  assert.doesNotMatch(JSON.stringify(customer),/internal only/);
  assert.match(await (await asUser('/api/support/3?staff=1',cookie)).text(),/internal only/);
  await db.exec("UPDATE nexabot_web_support_tickets SET status='closed',revision=revision+1 WHERE id=3");
  assert.equal((await asUser('/support/3/reply',adminCookie,{csrf:initial.csrf,content:'late'})).status,400);
  await page.waitForSelector('[data-support-stale]:visible');
  assert.equal(await page.isVisible('[data-support-composer]'),false);
  client.guilds.cache.delete(SUPPORT_GUILD_ID);

  await surface('/profile?lang=hu','.profile-hero','profile');
  await surface('/owner?lang=hu','.n6-welcome','owner');
  assert.equal(await page.textContent('main h1 em'),'Test account');
  assert.equal(await page.locator('.n6-figures strong').count(),4);
  assert.equal(await page.getAttribute('.n6-tabs [aria-current]','href'),'/owner?view=overview');
  await size(1440,'owner');
  assert.equal(await page.isVisible('#workspace-navigation'),false);
  assert.equal(await page.locator('main').evaluate(el=>el.offsetWidth),1160);
  await page.click('[data-open-tools]');
  await page.waitForSelector('#workspace-navigation.open');
  await page.keyboard.press('Escape');
  assert.ok(await page.evaluate(()=>document.activeElement.matches('[data-open-tools]')));
  const questions=t.mock.method(require('../src/ai-questions'),'readPage',async()=>({items:[{
    at:new Date(),id:'222222222222222222',guildId:north,guild:guilds[0].name,shared:true,userId:admin,
    username:'tester',name:'Teszt Elek',text:'Hogyan tudok csatlakozni a hétvégi eseményhez?'
  }],next:null}));
  await surface('/owner?view=questions&lang=hu','.nx-questions','questions');
  assert.match(await page.textContent('.nx-questions article'),/Önként megosztva/);
  assert.equal(await page.locator('.nx-questions a[href^="https://discord.com"]').count(),0);
  questions.mock.restore();
  assert.equal(await page.getAttribute('.n6-tabs [aria-current]','href'),'/owner?view=questions');
  await surface('/owner?view=access&lang=hu','.nx-access','access');
  assert.equal(new URL(await page.getAttribute('.header-end [lang=en]','href'),base).searchParams.get('return'),'/owner?view=access');
  await page.click('[data-sidebar-toggle]');
  await page.waitForSelector('#workspace-navigation.open');
  assert.equal(await page.getAttribute('[data-sidebar-toggle]','aria-expanded'),'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#workspace-navigation'),false);
  assert.equal(await page.evaluate(()=>document.activeElement.matches('[data-sidebar-toggle]')),true);
  await size(1280,'access');
  await page.keyboard.press('Control+k');
  await page.waitForSelector('#n5-palette[open] input');
  await page.fill('#n5-palette input','ertesitesek');
  assert.equal(await page.getAttribute('[data-search-results] a','href'),base+'/notifications');
  await page.keyboard.press('Escape');
  const guildPath=base+'/dashboard/guild/'+north;
  for(let i=0;i<9;i++){
    const id='67000000000000000'+i;
    guilds[0].roles.cache.set(id,{id,name:i===8?'Éjszakai csapat':'Tag '+i,position:i,permissions:0n});
  }
  await surface('/dashboard/guild/'+north+'/control?lang=hu','#find-setting','control');
  assert.equal(await page.getAttribute('.evolution-path a','href'),'/dashboard');
  assert.match(await page.textContent('[data-module="ai"]'),/Bekapcsolva a szerver tagjai/);
  const count=await page.locator('form[data-smart-settings] [name]').count();
  await page.fill('#find-setting','tiltott szavak');
  await page.press('#find-setting','Enter');
  await page.waitForURL(guildPath+'/control?lang=hu#protection');
  assert.equal(await page.evaluate(()=>document.activeElement.name),'protection_blockedWords');
  await page.fill('#find-setting','hang xp');
  assert.match(await page.textContent('#setting-results'),/Hang|hang/);
  await page.press('#find-setting','ArrowDown');
  assert.equal(await page.getAttribute('#find-setting','aria-activedescendant'),'setting-match-1');
  await page.press('#find-setting','Escape');
  assert.equal(await page.isVisible('#setting-results'),false);
  await page.fill('#find-setting','szintek es jutalmak');
  assert.equal(await page.locator('.guild-console-jump a:visible').count(),1);
  await page.press('#find-setting','Enter');
  await page.waitForURL(guildPath+'/control?lang=hu#community');
  assert.equal(await page.getAttribute('.guild-console-jump [aria-current]','href'),'#community');
  assert.equal(await page.locator('form[data-smart-settings] [name]').count(),count);
  assert.equal(await page.isVisible('.draft-state.unsaved'),false);
  await page.click('[data-field=role_bot] .n6-find-option');
  await page.fill('.n6-option-dialog input','ej szakai');
  assert.equal(await page.locator('.n6-option-dialog div button').count(),1);
  assert.equal(await page.isVisible('.draft-state.unsaved'),false);
  await page.press('.n6-option-dialog input','Enter');
  assert.equal(await page.evaluate(()=>new FormData(document.querySelector('[data-smart-settings]')).get('role_bot')),'670000000000000008');
  await page.fill('#find-setting','udvozloszoveg');
  await page.press('#find-setting','Enter');
  await page.fill('[name=message_welcome]','Üdv a közösségben!');
  // Check the save redirect explicitly.
  const navigationTimeout=20_000;
  await Promise.all([
    page.waitForURL(/control\?saved=1/,{waitUntil:'domcontentloaded',timeout:navigationTimeout}),
    page.click('.savebar [type=submit]',{noWaitAfter:true})
  ]);
  assert.equal(config.getGuildConfig(north).messages.welcome,'Üdv a közösségben!');
  assert.equal(config.getGuildConfig(north).roles.bot,'670000000000000008');
  guilds[0].roles.cache.clear();
  await page.locator('#community [data-module] input').first().click();
  await page.waitForSelector('.savebar .draft-state.unsaved');
  assert.equal(await page.locator('.savebar [type=submit]').isEnabled(),true);
  await page.click('.n6-back');
  await page.fill('#find-setting','');
  assert.ok(await page.locator('.guild-console-jump a:visible').count()>8);
  // The actual Chrome tab chooser requires a user gesture. Stub only that
  // picker with an oscillator and a canvas track, then exercise MediaRecorder,
  // authenticated WebSocket, FFmpeg and the session cleanup over real HTTP.
  await page.addInitScript(()=>{
    if (!location.pathname.endsWith('/music')) return;
    Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async()=>{
      const ctx=new AudioContext(),source=ctx.createOscillator(),dst=ctx.createMediaStreamDestination();
      source.connect(dst);source.start();await ctx.resume();
      const video=document.createElement('canvas').captureStream(1).getVideoTracks()[0];
      video.getSettings=()=>({displaySurface:window.fakeSurface || 'browser'});
      const audio=dst.stream.getAudioTracks()[0];
      window.fakeTracks={video,audio};
      return new MediaStream([video,audio]);
    }});
  });
  await surface('/dashboard/guild/'+north+'/music?lang=hu#share=9y_Qf_0inKk','[data-music-root]','music');
  assert.equal(await page.getAttribute('[data-music-original]','href'),'https://www.youtube.com/watch?v=9y_Qf_0inKk');
  assert.equal(await page.evaluate(()=>!!window.fakeTracks),false);
  assert.equal(await page.locator('html').getAttribute('lang'),'hu');
  assert.match(await page.textContent('[data-music-toggle]'),/Szünet/);
  assert.equal(await page.locator('[data-music-toggle] svg').count(),1);
  await page.click('[data-music-expand]');
  await page.waitForSelector('dialog[open] [data-music-playing]');
  for(const width of [320,390,1280]){
    await size(width,'stage');
    assert.ok(await page.locator('[data-music-stage]').evaluate(el=>el.scrollWidth<=el.clientWidth));
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-music-root] > [data-music-playing]');
  assert.equal(await page.locator('[data-music-playing]').count(),1);
  await page.fill('[data-music-input]','https://youtu.be/u01aEH4QhbM');
  assert.ok(await page.locator('button[value=search]').isHidden());
  await page.fill('[data-music-input]','track');
  assert.ok(await page.locator('button[value=search]').isVisible());
  // The HTTP request and the media gate are real. No Discord voice session in CI.
  const autoPlay=t.mock.method(require('../src/music-player'),'act',async()=>{});
  const paste = text=>page.locator('[data-music-input]').evaluate((input,value)=>{
    const data=new DataTransfer();
    data.setData('text/plain',value);
    return input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },text);
  const radio='youtube.com/watch?v=iQlhqBomoXE&list=RDiQlhqBomoXE&start_radio=1';
  assert.equal(await paste(radio),true,'editing a title never triggers playback');
  await page.fill('[data-music-input]','');
  assert.equal(await paste('check this '+radio),true);
  assert.equal(await paste('https://youtube.com/playlist?list=RD12345678901'),true);
  const added=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/music'));
  assert.equal(await paste(radio),false);
  assert.equal((await added).status(),200);
  await page.waitForSelector('[data-music-root]:not([aria-busy]) [data-music-feedback][data-kind=success]');
  assert.equal(autoPlay.mock.calls.length,1);
  const [musicGuild,who,what,options]=autoPlay.mock.calls[0].arguments;
  assert.deepEqual([musicGuild.id,who,what,options.input],[north,owner,'play','https://www.youtube.com/watch?v=iQlhqBomoXE']);
  autoPlay.mock.restore();
  const noAudio=t.mock.method(require('../src/music-player'),'act',async()=>{
    throw Object.assign(new Error('YouTube needs sign-in'),{status:422,userSafe:true});
  });
  assert.deepEqual(failures,[]);
  const musicDenied=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/music'));
  assert.equal(await paste('https://youtu.be/9y_Qf_0inKk?si=private'),false);
  assert.equal((await musicDenied).status(),422);
  await page.waitForSelector('[data-music-together]:visible');
  assert.equal(await page.inputValue('[data-music-video]'),'https://www.youtube.com/watch?v=9y_Qf_0inKk');
  assert.equal(await page.evaluate(()=>!!window.fakeTracks),false);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedUrl=text;}}}));
  await page.click('[data-music-copy]');
  assert.equal(await page.evaluate(()=>window.copiedUrl),'https://www.youtube.com/watch?v=9y_Qf_0inKk');
  await page.fill('[data-music-input]','new track');
  assert.ok(await page.locator('[data-music-together]').isHidden());
  // Chromium logs the expected HTTP failure. All other console errors still fail the test.
  if (failures.length) assert.deepEqual(failures.splice(0),['Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)']);
  noAudio.mock.restore();
  const media=require('../src/music-sources');
  const sent=[];
  const play=t.mock.method(require('../src/music-player'),'act',async (guild,user,action,input)=>{
    sent.push([guild.id,user,action,media.localAudio(input.audio).title,input.audio.bytes.length]);
  });
  const sample=Buffer.alloc(64);
  sample.write('ID3');
  await page.locator('[data-music-file]').setInputFiles({name:'Saját hang.mp3',mimeType:'audio/mpeg',buffer:sample});
  const uploadResponse=page.waitForResponse(r=>r.url().endsWith('/music/upload'));
  await page.locator('[data-music-form]:has([data-music-file]) button[type=submit]').click();
  const uploadResult=await uploadResponse;
  assert.equal(uploadResult.status(),200);
  assert.deepEqual(sent,[[north,owner,'play','Saját hang',64]]);
  await page.waitForSelector('[data-music-feedback][data-kind=success]');
  play.mock.restore();
  const inVoice='825000000000000001';
  const originalFetch=guilds[0].members.fetch;
  guilds[0].members.fetch=async arg=>({...await originalFetch(arg),voice:{channelId:inVoice}});
  guilds[0].voiceStates={cache:new Map([[owner,{channelId:inVoice}]])};
  let feed;
  const chunks=[];
  const shareMock=t.mock.method(require('../src/music-player'),'act',async (guild,user,action,input)=>{
    assert.deepEqual([guild.id,user,action,input.channelId],[north,owner,'play',inVoice]);
    feed=input.live;
    feed.on('data',data=>chunks.push(data));
  });
  assert.equal(await page.locator('[data-music-broadcast]').isEnabled(),true);
  await page.evaluate(()=>window.fakeSurface='monitor');
  await page.click('[data-music-broadcast]');
  await page.waitForFunction(()=>window.fakeTracks?.audio.readyState==='ended');
  assert.equal(shareMock.mock.calls.length,0);
  await page.evaluate(()=>window.fakeSurface='browser');
  await page.click('[data-music-broadcast]');
  await page.waitForSelector('[data-music-share][data-active]');
  assert.equal(await page.evaluate(()=>window.fakeTracks.video.readyState),'ended');
  for(let n=0;n<40 && chunks.length<4;n++)await page.waitForTimeout(100);
  assert.match(await page.textContent('[data-music-live]'),/még nem érkezett hang/);
  feed.emit('audible');
  await page.waitForFunction(()=>document.querySelector('[data-music-live]').textContent.includes('hangot kap'));
  await page.click('[data-music-end]');
  for(let n=0;n<10 && !feed?.destroyed;n++)await page.waitForTimeout(100);
  assert.equal(feed?.destroyed,true);
  assert.equal(shareMock.mock.calls.length,1);
  assert.equal(await page.evaluate(()=>window.fakeTracks.audio.readyState),'ended');
  assert.ok(chunks.length>=2,'encoded audio chunks arrived');
  const pcm=require('node:child_process').spawnSync(require('ffmpeg-static'),[
    '-loglevel','error','-f','webm','-protocol_whitelist','pipe','-format_whitelist','matroska,webm',
    '-i','pipe:0','-map','0:a:0','-f','s16le','-ar','48000','-ac','2','pipe:1'
  ],{input:Buffer.concat(chunks),timeout:5000});
  assert.equal(pcm.status,0,String(pcm.stderr));
  assert.ok(pcm.stdout.length>32000 && pcm.stdout.some(byte=>byte!==0));
  shareMock.mock.restore();
  guilds[0].members.fetch=originalFetch;
  delete guilds[0].voiceStates;
  await surface('/dashboard/guild/'+north+'/next/permissions?lang=hu','.n5-tabs','permissions');
  assert.ok(await page.locator('.n5-tabs a').evaluateAll(tabs=>tabs.every(a=>a.offsetHeight<80)));
  const {PermissionFlagsBits:P,ChannelType}=require('discord.js');
  const g=guilds[0],memberRole='920000000000000001',roomId='920000000000000002';
  const everyone={id:north,permissions:P.ViewChannel|P.ReadMessageHistory,position:0,name:'@everyone'};
  g.roles.everyone=everyone;
  g.roles.cache.set(north,everyone);
  g.roles.cache.set(memberRole,{id:memberRole,name:'Éjszakai próba',permissions:P.SendMessages,position:1});
  g.channels.cache.set(roomId,{id:roomId,type:ChannelType.GuildText,guildId:north,name:'kávézó',
    permissionsFor:()=>({has:()=>true}),permissionOverwrites:{cache:new Map([
      [north,{type:0,deny:P.ViewChannel,allow:0n}],[memberRole,{type:0,deny:0n,allow:P.ViewChannel}]
    ])}});
  await surface('/dashboard/guild/'+north+'/next/journey?lang=hu','[data-journey]','journey');
  await page.fill('[data-nj-find]','ejszakai');
  await page.check('[data-nj-role] input[name=after]');
  await page.click('[data-journey] button[type=submit]');
  await page.waitForSelector('[data-nj-channel~=unlock]');
  await page.selectOption('[data-nj-filter]','unlock');
  await page.fill('[data-nj-search]','kavezo');
  assert.equal(await page.locator('[data-nj-channel]:visible').count(),1);
  assert.match(await page.textContent('[data-nj-channel]:visible'),/ViewChannel/);
  await page.selectOption('[data-nj-filter]','lost');
  assert.equal(await page.locator('[data-nj-channel]:visible').count(),0);
  await size(320,'journey-results');
  g.channels.cache.delete(roomId);
  g.roles.cache.delete(memberRole);
  g.roles.cache.delete(north);
  delete g.roles.everyone;
  async function openThemeStudio(){
    // Observe the state request before navigation. The editor polls every 12s.
    const [stateResponse,documentResponse]=await Promise.all([
      page.waitForResponse(r=>r.url()===base+'/owner/themes/state',{timeout:navigationTimeout}),
      page.goto(base+'/owner/themes',{waitUntil:'domcontentloaded',timeout:navigationTimeout})
    ]);
    assert.equal(documentResponse.status(),200);
    assert.equal(stateResponse.status(),200);
    await page.waitForSelector('#ready:enabled',{timeout:navigationTimeout});
  }
  await openThemeStudio();
  assert.equal(await page.locator('[name=theme] option').count(),11);
  await page.selectOption('[name=theme]','newyear');
  assert.match(await page.textContent('#preview .year-clock'),/20[0-9]{2}/);
  await page.selectOption('[name=theme]','christmas');
  assert.equal(await page.locator('#preview .year-clock').count(),0);
  await page.click('button[data-view=mobile]');
  const snow=page.locator('#preview[data-view=mobile] [data-fx=snow]');
  await snow.waitFor({state:'attached'});
  assert.equal(await snow.isVisible(),false);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await snow.waitFor({state:'visible'});
  await size(390,'studio');
  await size(1280,'studio');
  const {PNG}=require('pngjs');
  const bytes=PNG.sync.write({width:8,height:8,data:Buffer.alloc(8*8*4,255)});
  assert.throws(()=>require('../src/evolution-art').sanitize('logo',Buffer.from('<svg/>')),{reason:'artwork'});
  const denied=await localFetch(base+'/owner/themes/assets/logo',{method:'POST',headers:{cookie:op},body:bytes});
  assert.equal(denied.status,403);
  await page.locator('[data-upload=logo]').setInputFiles({name:'logo.png',mimeType:'image/png',buffer:bytes});
  await page.waitForSelector('#preview .symbol img');
  const src=await page.getAttribute('#preview .symbol img','src');
  assert.equal((await localFetch(base+src)).status,404);
  await page.fill('[name=activity]','Community');
  await page.click('[data-action=save]');
  await page.waitForFunction(()=>document.querySelector('#notice').textContent.startsWith('Mentve'));
  assert.equal(theme.current(),null);
  await page.click('[data-action=publish]');
  await page.click('dialog button[value=ok]');
  await page.waitForFunction(()=>document.querySelector('#active').textContent==='Christmas');
  assert.equal(theme.current().activity,'Community');
  await page.goto(base+'/profile?lang=hu');
  await page.waitForSelector('.mast .brand img');
  assert.equal(await page.getAttribute('.mast .brand img','src'),src);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.n6-content')).getPropertyValue('--mint').trim()),theme.current().accent);
  await openThemeStudio();
  const logo=await localFetch(base+src);
  assert.equal(logo.status,200);
  assert.equal(logo.headers.get('content-type'),'image/png');
  assert.equal(PNG.sync.read(Buffer.from(await logo.arrayBuffer())).width,8);
  await page.selectOption('[name=theme]','original');
  await page.click('[data-action=web]');
  await page.click('dialog button[value=ok]');
  await page.waitForFunction(()=>document.querySelector('#web-active').textContent==='NEXA Blue');
  assert.equal(theme.current().key,'christmas');
  assert.equal(theme.webTheme().key,'original');
  await page.goto(base+'/support?lang=hu');
  await page.waitForSelector('html[data-season=original]');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.n6-desk')).getPropertyValue('--mint').trim()),'#53caff');
  await openThemeStudio();
  await page.click('[data-action=follow]');
  await page.click('dialog button[value=ok]');
  await page.waitForFunction(()=>document.querySelector('#web-active').textContent==='Christmas');
  assert.equal(theme.webTheme().key,'christmas');
  await page.click('[data-action=restore]');
  await page.click('dialog button[value=ok]');
  await page.waitForFunction(()=>document.querySelector('#active').textContent!=='Christmas');
  assert.equal((await localFetch(base+src)).status,404);
  assert.deepEqual(failures,[]);
  let response;
  for(let n=0;n<41 && response?.status!==429;n++)response=await grant(cookie,'invalid');
  assert.equal(response.status,429);
});

test('Migration down only removes Evolution data, leaves NEXA configuration and audit history intact',async()=>{
  await db.exec(down);
  assert.deepEqual((await db.query('SELECT settings FROM nexabot_owner_settings')).rows[0].settings,{legacy:true});
  assert.ok((await db.query('SELECT 1 FROM nexabot_audit_logs LIMIT 1')).rows.length);
  assert.equal((await db.query("SELECT to_regclass('nexa6_theme') AS name")).rows[0].name,null);
});

test('Render installation is opt-in, atomic and keeps the first verified configuration snapshot on restart',async()=>{
  const {install}=require('../src/evolution-install');
  let released=0,breakMigration=true;
  const pool={connect:async()=>({
    query:async(sql,values)=>{
      if(sql===up){
        if(breakMigration) throw Error('Injected failure');
        return db.exec(sql);
      }
      return db.query(sql,values);
    },
    release(){released++;}
  })};
  delete process.env.NEXA_EVOLUTION_ENABLED;
  assert.equal(await install(pool),false);
  assert.equal(released,0);
  process.env.NEXA_EVOLUTION_ENABLED='1';
  await assert.rejects(install(pool),/Injected failure/);
  assert.equal((await db.query("SELECT to_regclass('nexa6_install_snapshot') AS name")).rows[0].name,null);
  breakMigration=false;
  await db.exec('CREATE TABLE nexa6_assets(id uuid)');
  await assert.rejects(install(pool),/Incomplete Evolution schema/);
  await db.exec('DROP TABLE nexa6_assets');
  assert.equal(await install(pool),true);
  await db.exec(`UPDATE nexabot_guild_configs SET config='{"color":"gold"}'`);
  assert.equal(await install(pool),false);
  assert.equal(released,4);
  const copies=(await db.query('SELECT kind,original FROM nexa6_install_snapshot ORDER BY kind')).rows;
  assert.equal(copies.length,2);
  assert.deepEqual(copies[0].original.config,{color:'blue'});
  assert.deepEqual(copies[1].original.settings,{legacy:true});
  assert.equal((await db.query('SELECT config FROM nexabot_guild_configs')).rows[0].config.color,'gold');
  assert.deepEqual((await db.query('SELECT settings FROM nexa6_theme')).rows[0].settings,{});
  await db.exec(down);
  assert.equal((await db.query("SELECT to_regclass('nexa6_install_snapshot') AS name")).rows[0].name,null);
});
