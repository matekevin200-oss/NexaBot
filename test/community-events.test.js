'use strict';
const { test }=require('node:test');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const { PermissionFlagsBits:P, PermissionsBitField:Bits, ChannelType, Collection, MessageFlags }=require('discord.js');
const config=require('../src/config');
const service=require('../src/next-community');
const hub=require('../src/community-events');
const ui=require('../src/next-community-web');
const tools=require('../src/ai-tools');
const { pollPayload }=require('../src/community-planner');
const {localizeCommandJson}=require('../src/command-localizations');
const {buildAiCommand}=require('../src/ai');
let counter=155100002381813516n;
const id=()=>String(++counter);
const all=new Bits(P.Administrator);
const t=(hu,en)=>hu;
const hour=3600000;

function fixture() {
  const ownerId=id(),user={id:ownerId},bot={id:id(),permissions:all};
  const created=[];
  const guild={id:id(),ownerId,name:'Community',client:{user:bot},
    members:{me:bot,fetchMe:async()=>bot,fetch:async({user:u})=>({id:u,user:{id:u},permissions:u===ownerId?all:new Bits()})},
    scheduledEvents:{async create(body){const event={...body,id:id()};created.push(event);return event;}},
    channels:{cache:new Collection()}};
  const member={id:ownerId,user,guild,permissions:all};
  const channel={id:id(),guildId:guild.id,guild,type:ChannelType.GuildText,permissionsFor:()=>all,messages:{}};
  guild.channels.cache.set(channel.id,channel);
  const i={guild,guildId:guild.id,client:guild.client,user,member,channel,channelId:channel.id,locale:'hu'};
  const session={id:'review1',revision:1,tool:'esemeny'};
  const notices=[];
  return {i,t,hu:true,member,session,created,notices,warn:async m=>{notices.push(m);}};
}

async function database(ctx) {
  const db=new PGlite();
  ctx.after(()=>db.close());
  await db.exec(`CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY,guild_id TEXT,created_at TIMESTAMPTZ,first_response_at TIMESTAMPTZ);
    CREATE TABLE nexabot_platform_requests(guild_id TEXT,request_key TEXT,actor_id TEXT,kind TEXT,payload_hash TEXT,
      status TEXT NOT NULL DEFAULT 'pending',result JSONB NOT NULL DEFAULT '{}',PRIMARY KEY(guild_id,request_key));`);
  await db.exec(require('../src/next-schema'));
  await db.exec(require('../src/next-schema'));
  ctx.mock.method(config,'dbQuery',(sql,args)=>db.query(sql,args));
  ctx.mock.method(require('../src/platform-moderation'),'commandAccess',async()=>{});
  return db;
}

async function create(guild,capacity=1,requestKey=id()) {
  return service.createEvent(guild,guild.ownerId,{title:'Build a snowman',description:'Fun & games',startsAt:new Date(Date.now()+48*hour),
    endsAt:new Date(Date.now()+49*hour),capacity,requestKey});
}

test('Shared event seats, ordered waitlist, signup UI, poll conversion and duplicate prevention',async ctx=>{
  const db=await database(ctx);
  const f=fixture(), guild=f.i.guild;
  const {id:eventId}=await create(guild);
  const [a,b,c,outsider]=[id(),id(),id(),id()];
  const state=async u=>(await service.events(guild,u,false,{eventId}))[0];
  const join=u=>service.rsvp(guild,u,eventId,true);
  const leave=u=>service.rsvp(guild,u,eventId,false);
  await Promise.all([join(a),join(a)]);
  await join(b);await join(c);await join(b);
  assert.equal((await state(a)).signed_up,1);
  assert.equal((await state(a)).waiting,2);
  assert.equal((await state(b)).wait_position,1);
  assert.equal((await state(c)).wait_position,2);
  await leave(b);await join(b);
  assert.equal((await state(c)).wait_position,1);
  await Promise.all([leave(a),leave(a)]);
  assert.equal((await state(c)).participation,'joined');
  assert.equal((await state(b)).wait_position,1);
  await assert.rejects(service.rsvp({...guild,id:id()},outsider,eventId,true),{status:409});
  assert.equal((await state(b)).signed_up,1);
  const html=ui.eventList(guild,{csrf:'X',language:'hu'},[{...await state(b),title:'<script>test</script>'}]);
  assert.match(html,/Várólistán vagy · #1/);
  assert.match(html,/value="leave"/);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>/);
  assert.match(ui.eventList(guild,{language:'en'},[await state(outsider)]),/Join waitlist/);
  assert.match(ui.eventList(guild,{language:'en'},[await state(c)]),/Registered/);
  // A Discord card and the member portal operate on the very same registrations.
  const memberCtx={...f,i:{...f.i,user:{id:outsider}},member:await guild.members.fetch({user:outsider})};
  const list=await hub.run({...memberCtx,start:true});
  assert.doesNotMatch(JSON.stringify(list),/Szavazások itt/);
  assert.equal(list.components[0].components[0].options[0].value,String(eventId));
  const signup=await hub.run({...memberCtx,action:'join'+eventId});
  assert.match(signup.embeds[0].description,/várólistán.*2\./);
  assert.equal((await state(outsider)).participation,'waiting');
  await hub.run({...memberCtx,action:'leave'+eventId});
  assert.equal((await state(outsider)).participation,'cancelled');
  await service.releaseFutureSeats({guild,id:c});
  assert.equal((await state(b)).participation,'joined');
  assert.equal((await state(b)).signed_up,1);
  assert.equal((await state(b)).waiting,0);
  await service.syncEvent({guildId:guild.id,id:f.created[0].id,scheduledStartAt:new Date(Date.now()+50*hour),
    scheduledEndAt:new Date(Date.now()+51*hour),name:'New event title',status:1});
  assert.equal((await state(b)).title,'New event title');
  await service.syncEvent({guildId:guild.id,id:f.created[0].id,status:4});
  await assert.rejects(join(b),{status:409});
  assert.equal(await state(a),undefined);

  await config.setGuildConfig(guild.id,{modules:{suggestions:true}});
  const plan={lines:['Game night','Bring your favourite game.'],slots:[48,72,96].map(n=>({ms:Date.now()+n*hour}))};
  const payload=pollPayload(plan,t,'seed');
  const message={id:id(),guildId:guild.id,channelId:f.i.channelId,author:guild.client.user,
    poll:{resultsFinalized:false,answers:new Collection(payload.poll.answers.map((v,n)=>[n+1,{...v,voteCount:0}]))}};
  f.i.channel.messages.fetch=async()=>message;
  await hub.savePoll(f.i,message,plan,payload);
  const results=async x=>hub.run({...x,action:'result'+message.id});
  assert.match((await results(f)).embeds[0].description,/véglegesítette/);
  message.poll.resultsFinalized=true;
  assert.match((await results(f)).embeds[0].description,/Nem érkezett/);
  message.poll.answers.get(1).voteCount=5;
  message.poll.answers.get(2).voteCount=5;
  message.poll.answers.get(3).voteCount=2;
  const wrongChannel={...f,i:{...f.i,channelId:id()}};
  assert.match((await results(wrongChannel)).embeds[0].title,/Nem elérhető/);
  assert.match((await results(memberCtx)).embeds[0].title,/Nem elérhető/);
  const preview=await results(f);
  assert.equal(preview.components[0].components[0].options.length,2);
  assert.doesNotMatch(JSON.stringify(preview),/confirm/);
  const act=(x,action,values=[])=>hub.run({...x,i:{...x.i,values},action});
  await act(f,'date'+f.session.draft.version,[String(plan.slots[2].ms)]);
  assert.equal(f.session.draft.ms,null);
  await act(f,'date'+f.session.draft.version,[String(plan.slots[1].ms)]);
  const stale='confirm'+f.session.draft.version;
  await act(f,'cap'+f.session.draft.version,['12']);
  await act(f,stale);
  assert.equal(f.created.length,1);
  const confirmed='confirm'+f.session.draft.version;
  await act(memberCtx,confirmed);
  assert.equal(f.created.length,1);
  message.author={id:id()};
  assert.match((await act(f,confirmed)).embeds[0].title,/nem ellenőrizhető/);
  assert.equal(f.created.length,1);
  message.author=guild.client.user;
  await results(f);
  await act(f,'date'+f.session.draft.version,[String(plan.slots[0].ms)]);
  await act(f,'cap'+f.session.draft.version,['12']);
  const other={...f,session:{...f.session,draft:{...f.session.draft}}};
  const final='confirm'+f.session.draft.version;
  const done=await act(f,final);
  assert.match(done.embeds[0].title,/meghirdetve/);
  assert.equal(f.created[1].scheduledStartTime.getTime(),plan.slots[0].ms);
  assert.equal(f.created[1].scheduledEndTime-f.created[1].scheduledStartTime,45*60000);
  await act(other,final);
  assert.equal(f.created.length,2);
  const rows=await service.events(guild,a,false,{upcoming:true});
  assert.equal(rows[0].capacity,12);
  assert.equal(rows[0].signed_up,0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM nexabot_program_polls')).rows[0].n,1);
});

test('Direct event scheduling requires a selected time, the right role and a separate confirmation',async ctx=>{
  const f=fixture();
  const slots=[1,2,3].map(n=>({ms:Date.now()+hour*n}));
  const createMock=ctx.mock.method(service,'createEvent',async()=>({id:'55'}));
  const auth=ctx.mock.method(require('../src/platform-moderation'),'commandAccess',async()=>{});
  ctx.mock.method(config,'dbQuery',async()=>({rows:[]}));
  const invoke=async (action,values)=>{
    const history=[];
    const i={...f.i,customId:action,values,options:{getSubcommand:()=>'program',getString:()=>null},
      async deferReply(p){history.push(p);this.deferred=true;},async deferUpdate(){this.deferred=true;},
      async followUp(p){history.push(p);},async editReply(p){history.push(p);},async reply(p){history.push(p);}};
    await tools.handle(i);
    const last=history.at(-1);
    const find=key=>last.components?.flatMap(row=>row.components).find(o=>o.custom_id?.includes(':'+key))?.custom_id;
    return {last,history,find};
  };
  const draft=await invoke();
  assert.equal(draft.history[0].flags,64);
  assert.ok(draft.find('schedule'));
  const preview=await invoke(draft.find('schedule'));
  assert.ok(!preview.find('confirm'));
  const option=preview.last.components[0].components[0].options[0].value;
  const ready=await invoke(preview.find('date'),[option]);
  assert.ok(ready.find('confirm'));
  assert.equal(createMock.mock.calls.length,0);
  f.i.guild.members.me.permissions=new Bits();
  const denied=await invoke(ready.find('confirm'));
  assert.match(denied.last.content,/Események kezelése/);
  assert.equal(createMock.mock.calls.length,0);
  f.i.guild.members.me.permissions=all;
  await invoke(ready.find('confirm'));
  assert.equal(createMock.mock.calls.length,1);
  await invoke(ready.find('confirm'));
  assert.equal(createMock.mock.calls.length,1);
  assert.ok(auth.mock.calls.length>=4);
  assert.equal(hub.openDraft(f,'Any','Test',slots).components[0].components[0].options.length,3);
});

test('Both command languages register a single role panel with ten slots and the new event hub',async ctx=>{
  ctx.mock.method(require('../src/next-commands'),'definitions',async()=>[]);
  for (const language of ['hu','en']) {
    let capture;
    await require('../src/dashboard').syncGuildCommandLanguage({id:id(),commands:{set:async cmds=>{capture=cmds;}}},language);
    const names=capture.map(c=>c.name);
    assert.equal(new Set(names).size,names.length);
    assert.equal(capture.find(c=>c.name===(language==='en'?'role-panel':'rangpanel')).options.filter(o=>/^rang\d+$/.test(o.name)).length,10);
    assert.ok(capture.find(c=>c.name==='nexa').options.some(o=>o.name==='esemeny'));
  }
  const command=localizeCommandJson(buildAiCommand().toJSON());
  assert.equal(command.options.find(o=>o.name==='esemeny').name_localizations['en-US'],'events');
});

test('Design adapter keeps calculator close feedback even when clearing old embeds, including components v2',async()=>{
  for (const flags of [0,MessageFlags.IsComponentsV2]) {
    const i={guildId:id(),message:{flags},update:async payload=>payload};
    require('../src/next-design').install(i);
    const p=await i.update({content:'A kalkuláció bezárva.',embeds:[],components:[]});
    assert.match(JSON.stringify(p),/kalkuláció bezárva/);
    if (!flags) assert.equal(p.embeds.length,1);
    else assert.ok(p.components.length);
  }
});

test('Owner promotion route signals handled even when a response helper returns undefined',async()=>{
  const {route}=require('../src/home-servers');
  const sent=[];
  const h={sendHtml:(r,status)=>{sent.push(status);},errorPage:()=>''};
  assert.equal(await route({}, {method:'GET'}, {}, new URL('https://nexa.local/owner/home-servers'),null,h),true);
  assert.deepEqual(sent,[403]);
  assert.equal(await route({}, {method:'GET'}, {}, new URL('https://nexa.local/owner'),null,h),false);
  assert.deepEqual(sent,[403]);
});

test('Music commands acknowledge privately before the permission lookup and still check access',async ctx=>{
  const f=fixture(),calls=[];
  const i={...f.i,commandName:'zene',isAutocomplete:()=>false,isStringSelectMenu:()=>false,isModalSubmit:()=>false,
    isButton:()=>false,isChatInputCommand:()=>true,options:{getSubcommand:()=>'lejatszas',getString:()=>'Game track',getChannel:()=>null},
    async deferReply(opt){calls.push('defer'+opt.flags);this.deferred=true;},
    async editReply(){calls.push('edit');}};
  ctx.mock.method(require('../src/platform-moderation'),'commandAccess',async()=>calls.push('auth'));
  ctx.mock.method(require('../src/music-player'),'act',async()=>{calls.push('play');return {status:'playing',current:{title:'Game track'}};});
  await require('../src/interactions').handleInteraction(i);
  assert.deepEqual(calls,['defer64','auth','play','edit']);
});

test('Starboard only mirrors public messages once, keeps mentions silent and removes its own deleted-source copy',async()=>{
  const f=fixture(),{channel:source,guild}=f.i;
  const {handleStarboardReaction,removeStarCopy,publicStarSource}=require('../src/engagement');
  guild.roles={everyone:{id:guild.id}};
  let sent=0,deleted=0,post;
  const board={id:id(),isTextBased:()=>true,messages:{fetch:async()=>post},async send(payload){
    sent++;
    assert.deepEqual(payload.allowedMentions,{parse:[]});
    post={id:id(),author:guild.client.user,embeds:payload.embeds.map(e=>e.toJSON()),edit:async()=>{},delete:async()=>{deleted++;}};
    return post;
  }};
  guild.channels.cache.set(board.id,board);
  await config.setGuildConfig(guild.id,{modules:{starboard:true},channels:{starboard:board.id},community:{starboardThreshold:2}});
  const message={channel:source,channelId:source.id,guild,id:id(),author:{id:id(),username:'member',displayAvatarURL:()=> 'https://example.com/avatar.png'},
    attachments:new Collection(),createdAt:new Date(),url:'https://discord.com/channels/1/2/3',content:'Good game @everyone'};
  const reaction={message,count:4,emoji:{name:'⭐'}};
  const star=()=>handleStarboardReaction(reaction,{bot:false});
  source.permissionsFor=()=>new Bits();
  await star();
  source.permissionsFor=()=>all;
  source.topic='nexabot-ticket|test|support';
  await star();
  source.topic=null;
  source.nsfw=true;
  await star();
  source.nsfw=false;
  source.permissionOverwrites={cache:new Collection([[id(),{deny:new Bits(P.ViewChannel)}]])};
  assert.equal(publicStarSource(message),false);
  await star();
  assert.equal(sent,0);
  source.permissionOverwrites.cache.clear();
  await Promise.all([star(),star(),star()]);
  assert.equal(sent,1);
  await removeStarCopy(message);
  assert.equal(deleted,1);
  await removeStarCopy(message);
  assert.equal(deleted,1);
});

test('Short private replies stay compact and a failed panel action never overwrites the shared message',async()=>{
  const flags=MessageFlags.Ephemeral;
  const i={guildId:id(),reply:async payload=>payload,followUp:async payload=>payload,editReply:async payload=>payload};
  require('../src/next-design').install(i);
  const confirmation=await i.reply({content:'✅ Mentve.',flags});
  assert.equal(confirmation.content,'✅ Mentve.');
  assert.equal(confirmation.flags,flags);
  assert.deepEqual(confirmation.allowedMentions,{parse:[]});
  assert.equal(confirmation.embeds,undefined);
  i.ephemeral=true;
  const saved=await i.editReply('Kész.');
  assert.equal(saved.content,'Kész.');
  assert.deepEqual(saved.embeds,[]);
  assert.equal((await i.editReply('⚠️ Ellenőrizd a jogosultságokat.')).embeds.length,1);
  assert.doesNotMatch(JSON.stringify(await i.editReply('Bearer test-secret')),/test-secret/);
  i.ephemeral=null;
  i.deferred=true;
  i.editReply=()=>assert.fail('never edit the panel on error');
  const error=await require('../src/utils').ephemeralError(i,'Nincs hozzáférésed.');
  assert.equal(error.flags,flags);
  assert.match(JSON.stringify(error),/Nincs hozzáférésed/);
});
