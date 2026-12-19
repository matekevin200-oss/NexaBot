'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { ChannelType, PermissionFlagsBits: P, PermissionsBitField: Bits, Collection, MessagePayload } = require('discord.js');
const config = require('../src/config');
const ai = require('../src/ai');
const tools = require('../src/ai-tools');
const planner = require('../src/community-planner');
const diagnosis = require('../src/diagnosis');
const { inspect } = require('../src/diagnosis-checks');
const { XP_SCHEMA, createXpStore } = require('../src/xp-store');
let next = 125000002341234567n;
const id = () => String(next++);
const all = new Bits(P.Administrator);
const t = (a,b) => a;

async function fixture(testContext, staff = false) {
  const guild = { id:id(), name:'Secret Team', ownerId:id(), channels:{cache:new Collection()},
    roles:{cache:new Collection()}, voiceStates:{cache:new Collection()} };
  const bot = { id:id(), permissions:all, user:{bot:true} };
  const user = { id:id(), username:'PRIVATE_NAME', bot:false };
  const member = { guild,id:user.id,user,permissions:staff ? all : new Bits(), roles:{cache:new Collection()} };
  guild.members = { me:bot, fetch:async ({user:requested}) => requested === user.id ? member : null };
  const sends = [];
  const channel = { id:id(), guild, type:ChannelType.GuildText, name:'sensitive-channel',
    permissionsFor:() => all, send: async body=>{sends.push(body);return { url:'https://discord.com/channels/1/2/3' };} };
  const room = { type:ChannelType.GuildVoice, id:id(), guild, permissionsFor:()=>all };
  const voice = { member, channel:room, channelId:room.id, streaming:true };
  guild.channels.cache.set(channel.id,channel).set(room.id,room);
  guild.voiceStates.cache.set(member.id,voice);
  const role = { id:id(), editable:true, permissions:0n };
  guild.roles.cache.set(role.id,role);
  await config.setGuildConfig(guild.id,{ modules:{levels:true,tickets:true,suggestions:true,ai:false},
    roles:{staff:role.id},community:{xpMin:10,xpMax:10,rewardRoles:[{level:3,roleId:role.id}],
      activityXp:{voice:true,minMembers:2,ignoreMuted:true,streamBonus:5,reactions:true}} });
  testContext.mock.method(require('../src/platform-moderation'),'commandAccess',async()=>{});
  const base = { guild,guildId:guild.id,member,user,channel,channelId:channel.id,locale:'hu' };
  async function invoke(extra) {
    const out = [];
    const respond = async data=>{out.push(data);};
    const i = { ...base,reply:respond,editReply:respond,followUp:respond,
      async deferReply(data){this.deferred=true;out.push(data);},async deferUpdate(){this.deferred=true;},...extra };
    await tools.handle(i);
    return { data:out.at(-1),first:out[0],text:JSON.stringify(out.at(-1)),buttons:out.at(-1)?.components?.flatMap(row=>row.components) || [] };
  }
  const start = (name,input='',extra={})=>invoke({options:{getSubcommand:()=>name,getString:()=>input},...extra});
  const click = (button,extra={})=>invoke({customId:button.custom_id,...extra});
  return { guild,channel,bot,voice,room,user,member,role,start,click,sends,ctx:{ i:base,member,t } };
}

function mockGemini(ctx, canUse = true) {
  const calls = [];
  process.env.GEMINI_API_KEY = 'test-fixture';
  ctx.after(()=>{delete process.env.GEMINI_API_KEY;});
  ctx.mock.method(config,'isAiAllowedUser',()=>canUse);
  ctx.mock.method(require('../src/gemini'),'generateGemini',async data=>{
    calls.push(data);
    return {model:'test',text:JSON.stringify(data.schema.properties.topics ? {topics:['voice','rewards']} : {
      title:'Mix and match',hook:'Create a shared playlist.',intro:'Nominate three songs.',
      main:'Guess who chose each song.',finale:'Vote for the top pick.'
    })};
  });
  return calls;
}

test('Both entry points are localized, opt-in and registered in the complete command',()=>{
  const {localizeCommandJson}=require('../src/command-localizations');
  const root=localizeCommandJson(ai.buildAiCommand().toJSON());
  for(const [name,en,key] of [['diagnozis','diagnose','hiba'],['program','event','tema']]) {
    const sub=root.options.find(o=>o.name===name);
    assert.equal(sub.name_localizations['en-US'],en);
    assert.equal(sub.options[0].name,key);
    assert.match(sub.options[0].description,/Gemini/);
    assert.ok(!sub.options[0].required);
  }
  assert.equal(new Set(root.options.map(o=>o.name)).size,root.options.length);
});

test('Gemini receives only the short symptom, retest shows the change without calling it again',async ctx=>{
  const f=await fixture(ctx);
  const calls=mockGemini(ctx);
  const issue='Miért áll a pontszámom beszélgetés közben? Mikor leszek 3. szintű?';
  const first=await f.start('diagnozis',issue);
  assert.equal(first.first.flags,64);
  assert.match(first.text,/1\/2/);
  assert.match(first.text,/900 XP/);
  assert.match(first.text,/Gemini/);
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(calls[0].contents[0].parts[0].text),{input:issue});
  assert.doesNotMatch(first.text,/PRIVATE_NAME|Secret Team|sensitive-channel|beszélgetés/);
  f.guild.voiceStates.cache.set('second',{...f.voice,member:{id:'second',user:{bot:false}}});
  const second=await f.click(first.buttons[1]);
  assert.match(second.text,/Előtte/);
  assert.match(second.text,/Most jogosult/);
  assert.equal(calls.length,1);
  const report=await f.click(first.buttons[2]);
  assert.equal(report.first.flags,64);
  assert.doesNotMatch(report.text,/900 XP|PRIVATE_NAME|Secret Team|sensitive-channel|beszélgetés/);
  assert.equal(f.sends.length,0);
  assert.match((await f.click(first.buttons[1],{user:{id:id()}})).text,/lejárt/);
  assert.match((await f.click(first.buttons[1],{channelId:id()})).text,/lejárt/);
  const foreign={...f.guild,id:id()};
  assert.match((await f.click(first.buttons[1],{guild:foreign,guildId:foreign.id})).text,/lejárt/);
  const expired=Date.now()+13*60000;
  ctx.mock.method(Date,'now',()=>expired);
  assert.match((await f.click(first.buttons[1])).text,/lejárt/);
});

test('Sensitive input, manual checks, hallucinations and server-level restrictions are safe',async ctx=>{
  const f=await fixture(ctx);
  const calls=mockGemini(ctx);
  assert.match((await f.start('diagnozis','token=secret hangcsatorna xp')).text,/Helyi/);
  assert.equal(calls.length,0);
  for(const example of ['<@12345678901234567>','name@example.com','jelszó: teszt','https://example.test/','123456789012345678']) {
    assert.ok(tools.sensitive(example));
  }
  const manual=await f.start('diagnozis');
  const chosen=await f.click(manual.buttons[0],{values:['voice','stream']});
  assert.match(chosen.text,/Kézi választás/);
  assert.equal(calls.length,0);
  assert.deepEqual((await diagnosis.route('no sound',async()=>({topics:['delete','__proto__']}))).topics,['sound']);
  assert.deepEqual((await diagnosis.route('reakció XP és ticket',async()=>null)).topics,['tickets','reactions']);
  const getState=config.getModuleState;
  ctx.mock.method(config,'getModuleState',(g,k)=>k==='ai'?{remotelyDisabled:true}:getState(g,k));
  assert.match((await f.start('diagnozis','hangcsatorna XP')).text,/Helyi/);
  assert.equal(calls.length,0);
  f.guild.members.fetch=async()=>null;
  assert.match((await f.click(chosen.buttons[1])).text,/hozzáférésed/);
});

test('Voice eligibility, AFK, stream, reaction and music checks use the actual rules and expose no other rooms',async ctx=>{
  const f=await fixture(ctx);
  const check=async topic=>(await inspect(f.ctx,[topic]))[0];
  f.voice.selfMute=true;
  assert.equal((await check('voice')).code,'mute');
  f.voice.selfMute=false;
  f.voice.selfDeaf=true;
  assert.equal((await check('stream')).code,'deaf');
  f.voice.selfDeaf=false;
  f.guild.afkChannelId=f.room.id;
  assert.equal((await check('voice')).code,'afk');
  f.guild.afkChannelId=null;
  f.guild.voiceStates.cache.set('bot',{...f.voice,member:f.bot});
  assert.equal((await check('voice')).code,'people');
  f.guild.voiceStates.cache.set('b',{...f.voice,member:{id:'b',user:{bot:false}}});
  f.voice.streaming=false;
  assert.equal((await check('stream')).code,'share');
  assert.match((await check('reactions')).fact,/kapott/);
  ctx.mock.method(config,'dbQuery',async()=>({rows:[{}]}));
  assert.equal((await check('tickets')).status,'ready');
  f.guild.channels.cache.set('private',{name:'secret-name',topic:'nexabot-ticket|'+f.user.id+'|support'});
  const ticket=await check('tickets');
  assert.equal(ticket.code,'limit');
  assert.doesNotMatch(JSON.stringify(ticket),/secret-name/);
  const state={bot:f.bot,volume:0,status:'playing',connected:true};
  ctx.mock.method(require('../src/music-player'),'inspectPlayer',async()=>state);
  assert.equal((await check('sound')).code,'zero');
  state.volume=100;
  f.room.permissionsFor=m=>m===f.bot?new Bits([P.ViewChannel,P.Connect]):all;
  assert.match((await check('sound')).fact,/Beszéd/);
  f.room.permissionsFor=()=>all;
  assert.equal((await check('sound')).status,'ready');
  ctx.mock.method(require('../src/community'),'userXp',async()=>900);
  f.role.editable=false;
  assert.equal((await check('rewards')).code,'role');
  assert.equal(f.member.roles.cache.size,0);
});

test('No member analytics, no unauthorized Gemini call, no automatic posting',async ctx=>{
  const f=await fixture(ctx);
  const calls=mockGemini(ctx,false);
  const queries=ctx.mock.method(config,'dbQuery',async()=>({rows:[]}));
  const plan=await f.start('program','Minecraft',{locale:'en-US'});
  assert.equal(plan.first.flags,64);
  assert.match(plan.text,/Build a world/);
  assert.equal(queries.mock.calls.length,0);
  assert.equal(calls.length,0);
  assert.equal(plan.buttons.length,1);
  const forged={custom_id:plan.buttons[0].custom_id.replace('another','preview1')};
  assert.match((await f.click(forged)).text,/jogosultság/);
  assert.equal(f.sends.length,0);
  assert.equal(planner.validate({title:'@everyone'}),null);
});

test('Poll requires a fresh staff check and preview, is private until confirmed, cannot be replayed',async ctx=>{
  const f=await fixture(ctx,true);
  const calls=mockGemini(ctx);
  ctx.mock.method(config,'dbQuery',async sql=>({rows:sql===planner.activitySql?[{hr:20,weekday:4,weeks:4}]:[]}));
  const plan=await f.start('program','Zenei est');
  assert.equal(calls.length,1);
  assert.match(plan.text,/Mix and match/);
  assert.match(plan.text,/4\/4/);
  assert.doesNotMatch(calls[0].contents[0].parts[0].text,/weeks|Secret|PRIVATE_NAME/);
  assert.equal(f.sends.length,0);
  const forged={custom_id:plan.buttons[1].custom_id.replace('preview','publish')};
  assert.match((await f.click(forged)).text,/jogosultsággal/);
  const preview=await f.click(plan.buttons[1]);
  assert.match(preview.text,/előnézet/);
  assert.equal(f.sends.length,0);
  f.member.permissions=new Bits();
  assert.match((await f.click(preview.buttons[1])).text,/jogosultsággal/);
  f.member.permissions=all;
  f.channel.permissionsFor=()=>new Bits([P.ViewChannel,P.SendMessages]);
  assert.match((await f.click(preview.buttons[1])).text,/szavazási jog/);
  f.channel.permissionsFor=()=>all;
  const sent=await f.click(preview.buttons[1]);
  assert.equal(f.sends.length,1);
  assert.equal(sent.data.components.length,0);
  const poll=f.sends[0];
  assert.deepEqual(poll.allowedMentions,{parse:[]});
  assert.equal(poll.poll.answers.length,3);
  assert.equal(poll.poll.duration,24);
  assert.equal(poll.enforceNonce,true);
  assert.doesNotMatch(poll.content,/4\/4|Nominate|Zenei est|PRIVATE_NAME/);
  assert.equal(MessagePayload.create({client:{options:{}}},poll).resolveBody().body.poll.answers.length,3);
  await f.click(preview.buttons[1]);
  assert.equal(f.sends.length,1);
});

test('Actual SQL uses complete local days, distinct weeks and only this guild. Voice progress does not credit XP',async ctx=>{
  const db=new PGlite();
  ctx.after(()=>db.close());
  await db.exec(`CREATE TABLE nexabot_activity_receipts(guild_id text,event text,created_at timestamptz);
    INSERT INTO nexabot_activity_receipts VALUES
      ('g','message','2026-03-21 17:45Z'), ('g','message','2026-03-28 17:25Z'),
      ('g','message','2026-04-04 16:40Z'), ('g','message','2026-03-21 15:10Z'),
      ('g','message','2026-03-21 15:22Z'), ('other','message','2026-03-28 15:05Z'),
      ('g','join','2026-03-28 15:06Z'), ('g','message','2026-04-06 17:45Z');
    CREATE TABLE nexabot_levels(guild_id TEXT,user_id TEXT,xp INTEGER NOT NULL DEFAULT 0,
      last_xp_at TIMESTAMPTZ,PRIMARY KEY(guild_id,user_id)); ${XP_SCHEMA}`);
  const rows=(await db.query(planner.activitySql,['g','2026-04-06'])).rows;
  assert.deepEqual(rows,[{weekday:6,hr:18,weeks:3,score:3}]);
  for (const date of ['2026-03-24','2026-10-23']) {
    const now=Date.parse(date);
    const slots=planner.timeSlots([{weekday:0,hr:19,weeks:4}],now);
    assert.equal(new Set(slots.map(s=>s.day)).size,3);
    const sunday=slots.find(s=>s.weeks===4);
    assert.equal(new Intl.DateTimeFormat('hu',{timeZone:'Europe/Budapest',hour:'numeric'}).format(sunday.ms).slice(0,2),'19');
    assert.ok(slots.every(s=>s.ms-now>=36*3600000));
  }
  const store=createXpStore((...args)=>db.query(...args));
  const rules={voiceMinutes:1,streamBonus:5,voiceAmount:10,reactionCooldown:60,reactionAmount:3};
  await store.voice('g','a',10000,50000,true,rules);
  assert.deepEqual(await store.progress('g','a',rules),{voice:40000,stream:40000,reactionWait:0});
  assert.equal((await store.stats('g','a')).total,0);
  await store.voice('g','a',50000,90000,false,rules);
  await store.reaction('g','a','m',rules);
  const progress=await store.progress('g','a',rules);
  assert.equal(progress.voice,20000);
  assert.ok(progress.reactionWait>0);
  assert.equal((await store.progress('g','a',{...rules,voiceMinutes:2})).voice,0);
  assert.equal((await store.stats('g','a')).total,13);
});

test('Complete FAQ matches never use an external model, longer questions still reach Gemini',async ctx=>{
  const f=await fixture(ctx);
  process.env.BOT_OWNER_ID=f.user.id;
  process.env.GEMINI_API_KEY='test-fixture';
  ctx.after(()=>{delete process.env.BOT_OWNER_ID;delete process.env.GEMINI_API_KEY;});
  let now=Date.now();
  ctx.mock.method(Date,'now',()=>now);
  const fetch=ctx.mock.method(global,'fetch',async()=>new Response(JSON.stringify({
    candidates:[{finishReason:'STOP',content:{parts:[{text:'Detailed reply'}]}}]
  })));
  const ask=async text=>{now+=2100;return ai.answerGuildAi(f.guild,f.user,text,{member:f.member,directMention:true});};
  assert.match(await ask('Hogyan működik a NEXA diagnózis?'),/Újratesztelés/);
  assert.match(await ask('Köszi!'),/Szívesen/);
  assert.equal(fetch.mock.calls.length,0);
  assert.match(await ask('Hogyan működik a NEXA diagnózis ha a rangom hiányzik?'),/Detailed reply/);
  assert.equal(fetch.mock.calls.length,1);
});
