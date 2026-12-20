'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const {ChannelType,MessageFlags}=require('discord.js');
const config=require('../src/config');
const learning=require('../src/server-learning');
const reviews=require('../src/ticket-learning');
const local=require('../src/local-assistant');
const ai=require('../src/ai');

const owner='147000000000000001',staff='147000000000000002',bot='147000000000000003';
const guildId='147000000000000004',elsewhere='147000000000000005';
const customer='147000000000000006';
function guildFixture(id=guildId) {
  const guild={id,name:'Aurora Minecraft',available:true,ownerId:owner,roles:{everyone:{id}},
    channels:{cache:new Map()},members:{fetch:async({user})=>({id:user,permissions:{has:()=>false}})}};
  let message;
  guild.fetchOwner=async()=>({id:owner,send:async payload=>{message=payload;return {id:'147000000000000007'};}});
  guild.dm=()=>message;
  return guild;
}
async function dbFixture(t) {
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY,guild_id TEXT,status TEXT,revision INTEGER,created_at TIMESTAMPTZ,first_response_at TIMESTAMPTZ);
    CREATE TABLE nexabot_web_support_tickets(id BIGINT PRIMARY KEY,status TEXT,revision INTEGER);
    CREATE TABLE nexabot_platform_requests(guild_id TEXT,request_key TEXT,actor_id TEXT,kind TEXT,payload_hash TEXT,
      status TEXT NOT NULL DEFAULT 'pending',result JSONB NOT NULL DEFAULT '{}',PRIMARY KEY(guild_id,request_key));`);
  await db.exec(require('../src/next-schema'));
  await db.exec(require('../src/next-schema'));
  t.mock.method(config,'dbQuery',(sql,args)=>db.query(sql,args));
  t.mock.method(config,'moduleEnabled',(id,key)=>key==='tickets' && [guildId,elsewhere].includes(id));
  t.mock.method(require('../src/platform-core'),'audit',async()=>{});
  return db;
}

test('Topic inference only sees public clues and retains a server-specific override across refreshes',async t=>{
  const db=await dbFixture(t);
  const a=guildFixture(),b=guildFixture(elsewhere);
  b.name='Aurora';
  const channel=(id,name,ok=true,topic='')=>({id,name,topic,type:ChannelType.GuildText,guildId:b.id,
    permissionsFor:()=>({has:()=>ok})});
  b.channels.cache.set('a',channel('a','whitelist')).set('b',channel('b','frakciók'));
  b.channels.cache.set('c',channel('c','minecraft',false)).set('d',channel('d','minecraft',true,'nexabot-ticket|test'));
  assert.deepEqual(learning.infer(b),['Szerepjáték (RP)']);
  assert.equal((await learning.profile(a)).theme,'Minecraft');
  assert.equal((await learning.profile(b)).theme,'Szerepjáték (RP)');
  const command=(user,value)=>learning.handle({user:{id:user},guild:b,deferred:true,locale:'hu',editReply:async p=>p.content,
    options:{getSubcommand:()=> 'tema',getString:()=>value}});
  assert.match(await command(staff,'bad'),/Szerver kezelése/);
  assert.match(await command(owner,'Zenei közösség'),/Zenei közösség/);
  b.name='Valorant Gaming';
  assert.deepEqual(await learning.profile(b),{theme:'Zenei közösség',inferred:false});
  assert.equal((await learning.profile(a)).theme,'Minecraft');
  await command(owner,'auto');
  assert.match((await learning.profile(b)).theme,/Valorant/);
  const rows=(await db.query('SELECT * FROM nexabot_server_topics')).rows;
  assert.equal(rows.length,2);
  assert.doesNotMatch(JSON.stringify(rows),/nexabot-ticket|Aurora|whitelist/);
  assert.equal(await learning.profile(guildFixture('inactive')),null);
});

test('Staff closure generates only a generic DM. Owner, case state, expiration, message and single approval all apply.',async t=>{
  const db=await dbFixture(t);
  const guild=guildFixture();
  const ticket={id:'42',guild_id:guild.id,status:'closed',revision:4,category:'support',owner_id:customer,
    close_reason:'A hangerőt javítottam. Személynév 123456789012345678',form_data:{content:'Nem szól a zene. Titkosnév user@example.org'}};
  await db.query("INSERT INTO nexabot_tickets(id,guild_id,status,revision) VALUES(42,$1,'closed',4)",[guild.id]);
  assert.equal(await reviews.propose(guild,ticket,customer),undefined);
  assert.equal(await reviews.propose(guild,{...ticket,category:'report'},staff),undefined);
  const id=await reviews.propose(guild,ticket,staff);
  assert.ok(id);
  assert.equal(await reviews.propose(guild,ticket,staff),undefined);
  const dm=guild.dm();
  assert.deepEqual(dm.allowedMentions,{parse:[]});
  assert.doesNotMatch(JSON.stringify(dm),/Titkosnév|example.org|123456789012345678|Személynév/);
  const decision=async (action,user=owner,messageId='147000000000000007')=>{
    let result;
    await reviews.handle({customId:'nxlearn:'+action+':'+id,user:{id:user},channel:{type:ChannelType.DM},locale:'hu',
      message:{author:{id:bot},id:messageId},client:{user:{id:bot},guilds:{fetch:async()=>guild}},
      deferUpdate:async()=>{},editReply:async payload=>{result=payload.content;},followUp:async()=>{result='stale';}});
    return result;
  };
  assert.equal(await decision('approve',staff),'stale');
  assert.equal(await decision('approve',owner,'99999'),'stale');
  guild.ownerId=staff;
  assert.equal(await decision('approve'),'stale');
  guild.ownerId=owner;
  await db.exec("UPDATE nexabot_tickets SET status='open'");
  assert.equal(await decision('approve'),'stale');
  await db.exec("UPDATE nexabot_tickets SET status='closed'; UPDATE nexabot_learning_reviews SET expires_at=NOW()-INTERVAL '1 hour'");
  assert.equal(await decision('approve'),'stale');
  await db.exec("UPDATE nexabot_learning_reviews SET expires_at=NOW()+INTERVAL '1 hour'");
  const articles=()=>db.query('SELECT * FROM nexabot_autopilot_knowledge').then(x=>x.rows);
  assert.equal((await articles()).length,0);
  assert.match(await decision('approve'),/Elmentettem/);
  assert.equal(await decision('reject'),'stale');
  assert.equal((await articles()).length,1);
  assert.equal((await articles())[0].guild_id,guild.id);
  assert.match((await articles())[0].answer,/hangerőt/);
  await db.exec("UPDATE nexabot_learning_reviews SET status='pending'; DELETE FROM nexabot_autopilot_knowledge");
  assert.match(await decision('reject'),/Elutasítva/);
  assert.equal(await decision('approve'),'stale');
  assert.equal((await articles()).length,0);
  await db.exec('DELETE FROM nexabot_learning_reviews');
  guild.fetchOwner=async()=>({id:owner,send:async()=>{throw new Error('DM closed');}});
  assert.equal(await reviews.propose(guild,ticket,staff),undefined);
  assert.equal((await db.query('SELECT status FROM nexabot_learning_reviews')).rows[0].status,'undelivered');
  assert.equal((await articles()).length,0);
});

test('Sensitive, unresolved and ambiguous cases never become training material',()=>{
  assert.equal(reviews.extract('Fizetési panasz a zene miatt','hangerő'),null);
  assert.equal(reviews.extract('Nem szól a zene','Nem sikerült a hangerőt beállítani'),null);
  assert.equal(reviews.extract('Miért nem szól a zene?','némítás vagy hangerő'),null);
  assert.equal(reviews.extract('Ki vagyok?','Vezetéknév Keresztnév'),null);
  assert.equal(local.match('Hogyan ültetek fát a kertben?'),null);
  assert.match(local.match('nem szol a zenee').answer,/Most szól/);
});

test('Private rules cite an unchanged source and never expose its contents publicly or after revocation',async t=>{
  const guild=guildFixture(),posts=require('../src/ticket-announcements');
  const message='147000000000000025',channel='147000000000000024';
  const url='https://discord.com/channels/'+guildId+'/'+channel+'/'+message;
  const quote='Reklámozni csak staff engedéllyel szabad.';
  const find=t.mock.method(posts,'matching',async()=>[{id:'discord:'+message,channelId:channel,url,quote,rules:true,answer:quote}]);
  const check=t.mock.method(posts,'stillVisible',async()=>true);
  const q='Szabad itt reklámozni?';
  assert.match(await local.serverReply(guild,customer,q,false),/nexa kerdes/);
  assert.equal(find.mock.callCount(),0);
  assert.ok((await local.serverReply(guild,customer,q,true)).includes(url));
  check.mock.mockImplementation(async()=>false);
  assert.doesNotMatch(await local.serverReply(guild,customer,q,true),/Reklámozni|discord.com/);
});

test('No public memory bleed. Slash questions are private. Quota errors use local matching and never a second paid API.',async t=>{
  process.env.BOT_OWNER_ID=owner;
  process.env.GEMINI_API_KEY='fixture';
  process.env.OPENAI_API_KEY='must-not-be-sent';
  t.after(()=>{for(const key of ['BOT_OWNER_ID','GEMINI_API_KEY','OPENAI_API_KEY']) delete process.env[key];});
  const guild=guildFixture(),user={id:owner},member={id:owner,user};
  await config.setGuildConfig(guild.id,{modules:{ai:true,tickets:false},ai:{personalMemory:true}});
  await ai.setPersonalMemoryConsent(guild.id,owner,true);
  await ai.rememberPersonal(guild.id,owner,'personal-secret-note');
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const req=[];
  const fetch=t.mock.method(global,'fetch',async(url,options)=>{
    req.push([url,options.body]);
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'Answer'}]}}]});
  });
  const reply=await ai.handleAiCommand({user,member,guild,guildId:guild.id,options:{getSubcommand:()=> 'kerdes',getString:()=> 'Segíts a feladatommal.'},
    async deferReply(options){assert.equal(options.flags,MessageFlags.Ephemeral);},async editReply(options){return options;}});
  assert.deepEqual(reply.allowedMentions.parse,[]);
  assert.match(req[0][1],/personal-secret-note/);
  now+=12000;
  await ai.answerGuildAi(guild,user,'Írj egy rövid üdvözlést a tagoknak.',{member,directMention:true});
  assert.doesNotMatch(req[1][1],/personal-secret-note|feladatommal/);
  fetch.mock.mockImplementation(async url=>{
    assert.match(url,/generativelanguage\.googleapis\.com/);
    return Response.json({error:{status:'RESOURCE_EXHAUSTED'}},{status:429});
  });
  now+=12000;
  assert.match(await ai.answerGuildAi(guild,user,'Nem szol a zenee',{member}),/Most szól/);
  now+=12000;
  assert.match(await ai.answerGuildAi(guild,user,'Nem szol a zenee',{member}),/Helyi súgó/);
  assert.equal(fetch.mock.callCount(),3);
  assert.ok(req.every(([url])=>url.includes('generativelanguage.googleapis.com')));
});

test('An API key for another feature does not activate OpenAI as a ticket fallback',t=>{
  const provider=require('../src/ticket-ai-provider');
  process.env.OPENAI_API_KEY='fixture';
  delete process.env.GEMINI_API_KEY;
  delete process.env.NEXA_TICKET_AI_PROVIDER;
  t.after(()=>delete process.env.OPENAI_API_KEY);
  assert.equal(provider.selectedProvider(),null);
});

test('Decorative lettering keeps gaming and roleplay topics legible',()=>{
  const guild=guildFixture();
  guild.name='🎮 ɢᴀᴍɪɴɢ ᴄᴏᴍᴍᴜɴɪᴛʏ';
  assert.ok(learning.infer(guild).includes('Játékközösség'));
  guild.name='ᴅᴜɴᴀ ʀᴏʟᴇᴘʟᴀʏ';
  assert.deepEqual(learning.infer(guild),['Szerepjáték (RP)']);
});
