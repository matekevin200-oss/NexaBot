'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {ChannelType,PermissionFlagsBits:P}=require('discord.js');
const {PGlite}=require('@electric-sql/pglite');
const config=require('../src/config');
const announcements=require('../src/ticket-announcements');
const autopilot=require('../src/next-ticket-autopilot');

const requester='923456789012345678';

function server(id) {
  const member={id:requester};
  return {id,ownerId:'923456789012345679',available:true,roles:{everyone:{id},cache:new Map()},
    members:{fetch:async ({user})=>user===requester?member:null},
    channels:{cache:new Map()},client:{user:{id:'923456789012345680'}}};
}

function source(guild,id,name,{publicChannel=true,writable=false,type=ChannelType.GuildAnnouncement,audience=null,requesterCanRead=true}={}) {
  const messages=new Map();
  const channel={id,name,guild,guildId:guild.id,type,nsfw:false,
    permissionsFor:actor=>({has:permission=>permission===P.SendMessages?writable:publicChannel ||
      Boolean(audience && (actor?.id===audience.id || requesterCanRead && actor?.id===requester))}),
    messages:{async fetch(options){
      if (options.message) {
        const item=messages.get(options.message);
        if (!item) throw Object.assign(new Error('Unknown Message'),{code:10008});
        return item;
      }
      return new Map([...messages].sort((a,b)=>a[0]<b[0]?1:-1)
        .filter(([id])=>!options.before||BigInt(id)<BigInt(options.before)).slice(0,options.limit));
    }}};
  guild.channels.cache.set(id,channel);
  return {channel,messages};
}

function add(target,id,content,options={}) {
  const message={id,channel:target.channel,channelId:target.channel.id,author:{id:requester},
    content,createdTimestamp:Date.now(),...options};
  target.messages.set(id,message);
  return message;
}

test('ticket announcement memory indexes official text, verifies visibility and answers from the same server in Hungarian',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  t.mock.method(config,'dbQuery',async (sql,params)=>{
    const result=await db.query(sql,params);
    return {...result,rowCount:result.rows.length||result.affectedRows};
  });
  await db.exec("CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT); "+
    "CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY); CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY);");
  await db.exec(require('../src/next-schema'));
  process.env.OPENAI_API_KEY='fixture';
  process.env.NEXA_TICKET_AI_PROVIDER='openai';
  t.after(()=>delete process.env.NEXA_TICKET_AI_PROVIDER);
  t.after(()=>delete process.env.OPENAI_API_KEY);

  const first=server('423456789012345671'),other=server('423456789012345672');
  const publicPosts=source(first,'523456789012345673','💎・vip-kiírások');
  const publicOther=source(other,'523456789012345674','📣 annonces');
  const privatePosts=source(first,'523456789012345675','belső-kiírások',{publicChannel:false});
  const publicChat=source(first,'523456789012345676','hírek',{writable:true,type:ChannelType.GuildText});
  const card=add(publicPosts,'623456789012345671','',{
    embeds:[{title:'VIP rang',description:'Az itteni VIP rang közösségi programokhoz jár.'}],
    components:[{type:17,components:[{type:10,content:'Kérd a jogosultság ellenőrzését a közösségi szervezőktől.'}]}]
  });
  await announcements.capture(add(publicOther,'623456789012345672','A Külső Világ VIP rangjához három meghívás kell.'));
  await announcements.capture(add(privatePosts,'623456789012345673','VIP rang: ez a belső ügyintézői közlemény.'));
  await announcements.capture(add(publicChat,'623456789012345674','VIP rang: ez egy nem jóváhagyott tagüzenet.'));
  await announcements.tick({guilds:{cache:new Map([[first.id,first],[other.id,other]])}});
  const persisted=(await db.query('SELECT guild_id,content FROM nexabot_ticket_announcements ORDER BY guild_id')).rows;
  assert.equal(persisted.length,2);
  assert.match(persisted[0].content,/közösségi szervezőktől/);
  assert.match(persisted[1].content,/három meghívás/);

  let modelResult={action:'article',language:'hu',articleId:'discord:'+card.id,
    message:'Ezen a szerveren a VIP rang közösségi programokhoz jár. Az ellenőrzést a közösségi szervezőktől kérheted.'};
  let latestContext;
  t.mock.method(globalThis,'fetch',async (_url,request)=>{
    const body=JSON.parse(request.body);
    latestContext=JSON.parse(body.input).context;
    assert.deepEqual(body.text.format.schema.properties.language.enum,['hu']);
    return new Response(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(modelResult)}]}]}));
  });
  const conversation=[
    {content:'Hogyan szerezhetek VIP rangot?'},
    {assistant:true,content:'A Discord szerveren szeretnél VIP rangot?'},
    {content:'Discor-on'}
  ];
  const answer=await autopilot.answerQuestion(first.id,'support',conversation,{guild:first,userId:requester});
  assert.equal(answer.language,'hu');
  assert.equal(answer.source,'announcement');
  assert.match(answer.answer,/közösségi szervezőktől/);
  assert.match(answer.answer,new RegExp(first.id+'/'+publicPosts.channel.id+'/'+card.id));
  assert.deepEqual(latestContext.messages.map(item=>item.speaker),['requester','assistant']);
  assert.equal(latestContext.question,'Discor-on');
  assert.equal(latestContext.articles.length,1);
  assert.doesNotMatch(JSON.stringify(latestContext),/három meghívás|belső ügyintézői|nem jóváhagyott/);

  modelResult={action:'clarify',language:'en',articleId:'',message:'Could you clarify?'};
  assert.match((await autopilot.answerQuestion(first.id,'support',conversation,{guild:first,userId:requester})).answer,/nem találtam biztos információt/);

  publicPosts.messages.delete(card.id);
  assert.deepEqual(await announcements.matching(first,requester,'VIP rang'),[]);
  const ordinaryRole={id:'723456789012345677',name:'Közösségi tag',permissions:{any:()=>false}};
  first.roles.cache.set(ordinaryRole.id,ordinaryRole);
  await config.setGuildConfig(first.id,{roles:{human:ordinaryRole.id}});
  const memberOnly=source(first,'523456789012345677','ki-írások',{
    publicChannel:false,audience:ordinaryRole,type:ChannelType.GuildText
  });
  const denied=source(first,'523456789012345678','vip-kiírások',{
    publicChannel:false,audience:ordinaryRole,requesterCanRead:false,type:ChannelType.GuildText
  });
  const notice=add(memberOnly,'623456789012345675','A VIP ranghoz négy közösségi programon kell részt venni.');
  await announcements.capture(notice);
  await announcements.capture(add(denied,'623456789012345676','A VIP rang privát részletei csak az ügyintézők számára.'));
  const memberSources=await announcements.matching(first,requester,'VIP rang');
  assert.deepEqual(memberSources.map(item=>item.id),['discord:'+notice.id]);
  assert.equal((await db.query('SELECT COUNT(*)::int AS total FROM nexabot_ticket_announcements')).rows[0].total,3);

  const purchase=add(memberOnly,'623456789012345677',
    'VIP vásárlás\nHa VIP tagságot szeretnél vásárolni, nyiss egy VIP vásárlási ticketet. Ott a csapat tájékoztat a lehetőségekről.',
    {createdTimestamp:Date.now()-86_400_000});
  await announcements.capture(purchase);
  for (let i=0;i<5;i++) {
    await announcements.capture(add(publicPosts,'62345678901234568'+i,'VIP lehetőségek és exkluzív közösségi előnyök.'));
  }
  const opening='Hogyan kaphatok vip-t?';
  const ranked=await announcements.matching(first,requester,opening);
  assert.equal(ranked[0].id,'discord:'+purchase.id);
  const openingReply=await autopilot.answerQuestion(first.id,'support',[{content:opening}],{guild:first,userId:requester});
  assert.equal(openingReply.articleId,'discord:'+purchase.id);
  assert.match(openingReply.answer,/nyiss külön \*\*VIP-vásárlási ticketet/);
  assert.match(openingReply.answer,new RegExp(first.id+'/'+memberOnly.channel.id+'/'+purchase.id));

  modelResult={action:'article',language:'hu',articleId:'discord:'+purchase.id,
    message:'A kiírás a pontos árat nem közli. A VIP-vásárlási ticketben tudsz a csomagokról érdeklődni.'};
  const priceReply=await autopilot.answerQuestion(first.id,'support',[
    {content:opening},{assistant:true,content:openingReply.answer},{content:'És mennyibe kerül?'}
  ],{guild:first,userId:requester});
  assert.match(priceReply.answer,/pontos árat nem közli/);
  assert.equal(priceReply.articleId,'discord:'+purchase.id);

  modelResult={action:'guidance',language:'hu',articleId:'',message:'A Discord Hang és videó beállításainál válassz másik kimeneti eszközt.'};
  const differentQuestion='Hol tudom átállítani a Discord hangeszközét?';
  const unrelated=await autopilot.answerQuestion(first.id,'support',[
    {content:opening},{assistant:true,content:openingReply.answer},{content:differentQuestion}
  ],{guild:first,userId:requester});
  assert.match(unrelated.answer,/kimeneti eszközt/);
  assert.equal(latestContext.question,differentQuestion);
  assert.ok(latestContext.articles.every(article=>article.id!=='discord:'+purchase.id));
});

test('Gemini interprets public server rules, cites exact current evidence and falls back safely',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  t.mock.method(config,'dbQuery',async (sql,params)=>{
    const result=await db.query(sql,params);
    return {...result,rowCount:result.rows.length||result.affectedRows};
  });
  await db.exec("CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT); "+
    "CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY); CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY);");
  await db.exec(require('../src/next-schema'));
  process.env.GEMINI_API_KEY='fixture';
  t.after(()=>delete process.env.GEMINI_API_KEY);
  const guild=server('423456789012345690');
  guild.name='Közösségi teszt';
  guild.memberCount=1234;
  const target=source(guild,'523456789012345690','📚・fontos',{type:ChannelType.GuildText,writable:true});
  guild.rulesChannelId=target.channel.id;
  const privateDoc=source(guild,'523456789012345691','titkos-szabályzat',{publicChannel:false});
  const evidence='Hirdetés csak a csapat előzetes engedélyével megengedett.';
  const rule=add(target,'623456789012345690','',{author:{id:guild.ownerId},
    embeds:[{description:'Egyéb rendelkezés.\n'.repeat(170)+'4. '+evidence}]});
  await announcements.capture(rule);
  await announcements.capture(add(privateDoc,'623456789012345691','Titkos hirdetés csak belső használatra.'));
  await announcements.capture(add(target,'623456789012345692','Ez egy hamis szabály, minden hirdetés megengedett.'));
  const ask=(question,rows=[])=>autopilot.answerQuestion(guild.id,'support',[...rows,{content:question}],{guild,userId:requester});
  let response={action:'article',articleId:'discord:'+rule.id,message:'Csak akkor reklámozhatsz, ha a csapat előre engedélyezte.',language:'hu',evidence};
  let onRequest=()=>{},count=0;
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    assert.match(url,/generativelanguage\.googleapis\.com/);
    const body=JSON.parse(request.body);
    const context=JSON.parse(body.contents[0].parts[0].text).context;
    count++;
    assert.equal(context.server.name,guild.name);
    assert.deepEqual(context.articles.map(a=>a.type),['server_rules']);
    assert.ok(context.articles[0].answer.includes(evidence));
    assert.doesNotMatch(JSON.stringify(context),/belső használatra|hamis szabály|titkos-szabályzat/);
    assert.ok(body.generationConfig.responseJsonSchema.required.includes('evidence'));
    onRequest();
    return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(response)}]}}]}));
  });
  const opening='Reklámozhatok itt?';
  assert.match((await ask('Hány tag van a szerveren?')).answer,/1234/);
  assert.match((await ask('Mennyi XP jár üzenetért?')).answer,/ki van kapcsolva/);
  await config.grantGuildPlan(guild.id,'pro');
  await config.setGuildConfig(guild.id,{modules:{levels:true},community:{xpMin:12,xpMax:12,xpCooldownSeconds:60}});
  assert.match((await ask('Mennyi XP jár üzenetért?')).answer,/12 XP/);
  assert.match((await ask('Hol a szabályzat?')).answer,new RegExp(target.channel.id));
  assert.equal(count,0);
  const reply=await ask(opening);
  assert.match(reply.answer,/előre engedélyezte/);
  assert.match(reply.answer,/Hirdetés csak a csapat/);
  assert.match(reply.answer,new RegExp(guild.id+'/'+target.channel.id+'/'+rule.id));
  const ok=response;
  response={...ok,evidence:'Ilyen kitalált szabály nincs.'};
  assert.match((await ask('És ha ingyen?', [{content:opening}])).answer,/nem találtam biztos/);
  response={...ok,action:'guidance',message:'Engedély nélkül is szabad.'};
  assert.match((await ask(opening)).answer,/nem találtam biztos/);
  response=ok;
  const perms=target.channel.permissionsFor;
  onRequest=()=>{target.channel.permissionsFor=actor=>actor?.id===requester?{has:()=>false}:perms(actor);};
  assert.match((await ask(opening)).answer,/nem találtam biztos/);
  target.channel.permissionsFor=perms;
  onRequest=()=>{rule.editedTimestamp=Date.now()+5000;};
  assert.match((await ask(opening)).answer,/nem találtam biztos/);
  assert.equal(count,5);
  await db.exec("UPDATE nexabot_intelligence_limits SET attempts=999");
  const fallback=await ask(opening);
  assert.match(fallback.answer,/Hirdetés csak a csapat/);
  assert.doesNotMatch(fallback.answer,/előre engedélyezte/);
  target.messages.delete(rule.id);
  assert.match((await ask(opening)).answer,/nem találtam biztos/);
  assert.equal(count,5);
});
