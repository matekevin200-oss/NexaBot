'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const {ChannelType,PermissionFlagsBits:P}=require('discord.js');
const arena=require('../src/arena'),ui=require('../src/arena-discord'),web=require('../src/arena-web');
const guild='123456789012345678',channel='234567890123456789',message='345678901234567890';
const host={id:'111111111111111111',staff:true};
const player=n=>({id:String(700000000000000000n+BigInt(n)),name:'Player '+n});
const apply=(s,a,kind,more={})=>arena.step(s,a,{kind,...more},n=>n-1);
const record=data=>({data,guild_id:guild,channel_id:channel,message_id:message,id:'0123456789abcdef',revision:4});
function draw(n,size=1) {
  let s=arena.create('NEXA Open',size,null);
  for(let i=0;i<n;i++)s=apply(s,player(i),'join');
  return apply(s,host,'start');
}
function limits(s) {
  const panel=ui.publicPanel(record(s));
  assert.deepEqual(panel.allowedMentions.parse,[]);
  for(const field of panel.embeds[0].fields)assert.ok(field.value.length<=1024,field.name);
  assert.ok(JSON.stringify(panel.embeds[0]).length<6000);
  for(const group of panel.components){
    assert.ok(group.components.length<=5);
    for(const c of group.components)assert.ok(!c.custom_id || c.custom_id.length<=100);
  }
}
test('Arena handles every valid roster and team size, fair byes and exactly one champion',()=>{
  for(const size of [1,2,3,5]) for(let n=2*size;n<=32;n+=size) {
    let s=draw(n,size),played=0;
    assert.equal(new Set(s.teams.flat()).size,n);
    assert.ok(s.teams.every(team=>team.length===size));
    assert.equal(arena.matches(s).filter(m=>m.via==='bye').length,2**Math.ceil(Math.log2(n/size))-n/size);
    limits(s);
    while(s.phase==='live') {
      const current=arena.matches(s).filter(arena.ready);
      assert.ok(current.length);
      const m=current[0],args={match:m.id,winner:m.a};
      const first=apply(s,{id:s.teams[m.a][0]},'report',args);
      assert.equal(arena.matches(first)[m.id-1].win,null);
      s=apply(first,{id:s.teams[m.b][0]},'report',args);
      played++;
      assert.ok(played<n/size);
    }
    assert.equal(played,n/size-1);
    assert.equal(arena.winner(s),0);
    assert.equal(s.phase,'done');
    assert.match(web.board(record(s),player(0).id,false),/Champion/);
    limits(s);
    assert.throws(()=>apply(s,host,'cancel'),arena.ArenaError);
  }
});
test('FIFO reserves, duplicate protection, incomplete teams and staff gates',()=>{
  assert.throws(()=>arena.create('@everyone',1,4));
  assert.throws(()=>arena.create('Cup',3,8));
  let s=arena.create('Cup',2,4);
  for(let n=0;n<12;n++)s=apply(s,player(n),'join');
  limits(s);
  assert.throws(()=>apply(s,player(12),'join'));
  assert.throws(()=>apply(s,player(4),'join'));
  s=apply(s,player(2),'leave');
  assert.equal(s.players.at(-1).id,player(4).id);
  assert.equal(s.reserves[0].id,player(5).id);
  for(const action of ['cancel','start']) assert.throws(()=>apply(s,player(0),action));
  assert.equal(apply(s,host,'cancel').phase,'cancelled');
  let odd=arena.create('Cup',2,6);
  for(let i=0;i<5;i++)odd=apply(odd,player(i),'join');
  assert.throws(()=>apply(odd,host,'start'),/1 more/);
});
test('One report per side, no spectators, dispute blocks advancement until an organizer decides',()=>{
  let s=draw(8,2);
  const a={match:1,winner:0},b={match:1,winner:2};
  assert.throws(()=>apply(s,player(3),'report',a));
  assert.throws(()=>apply(s,player(0),'report',{...a,winner:1}));
  s=apply(s,player(0),'report',a);
  assert.throws(()=>apply(s,player(1),'report',a));
  s=apply(s,player(4),'report',b);
  assert.ok(arena.disputed(s.rounds[0][0]));
  assert.match(web.board(record(s),player(0).id,true),/Vitatott/);
  assert.throws(()=>apply(s,player(0),'decide',b));
  s=apply(s,host,'decide',b);
  assert.equal(s.rounds[1][0].a,2);
  assert.throws(()=>apply(s,host,'decide',a));
  assert.match(web.board(record(s),player(0).id,true),/Szervező döntött/);
});
test('SQL reservations, revision races, new tournament after closure, server isolation, retention',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const query=(q,args=[])=>args.length?db.query(q,args):db.exec(q).then(x=>x.at(-1));
  const repo=arena.repository(query),again=arena.repository(query);
  await repo.init();await again.init();
  const data=arena.create('Night Cup',1,8);
  await assert.rejects(repo.publish(guild,channel,data,()=>{throw Error('offline');}),/offline/);
  const r=await repo.publish(guild,channel,data,async()=>({id:message}));
  await assert.rejects(repo.publish(guild,channel,data,()=>assert.fail('duplicate post')),arena.ArenaError);
  assert.equal(await repo.get(channel,r.id),undefined);
  assert.equal((await again.current(guild,channel)).id,r.id);
  const joined=await repo.update(r,player(0),{kind:'join'});
  await assert.rejects(again.update(r,player(1),{kind:'join'}),arena.ArenaError);
  const fixed=await again.attach(joined,{id:'444444444444444444'});
  assert.equal(fixed.data.players.length,1);
  await again.update(fixed,host,{kind:'cancel'});
  const next=await repo.publish(guild,channel,data,async()=>({id:'555555555555555555'}));
  assert.notEqual(next.id,r.id);
  await query("UPDATE nexabot_arena SET updated_at=now()-interval '31 days' WHERE id=$1",[r.id]);
  await repo.cleanup();
  assert.equal(await repo.get(guild,r.id),undefined);
  assert.equal((await again.get(guild,next.id)).revision,0);
});
function mockGuild(t) {
  let view=true,manage=true,enabled=true;
  const members={me:{id:'bot'},fetch:async({user})=>({id:user,displayName:'Player',permissions:{has:p=>manage && p===P.ManageEvents}})};
  const room={id:channel,guildId:guild,type:ChannelType.GuildText,permissionsFor:()=>({has:()=>view})};
  const server={id:guild,members,channels:{cache:new Map([[channel,room]])}};
  const client={guilds:{cache:new Map([[guild,server]])}};
  t.mock.method(require('../src/platform-moderation'),'commandAccess',async i=>{
    assert.equal(i.commandName,'arena');
    if(!enabled)throw Object.assign(Error(),{status:403});
  });
  return {room,server,client,deny:()=>{view=false;},demote:()=>{manage=false;},disable:()=>{enabled=false;}};
}
test('Discord publication is private until confirmed, scoped to organizer and channel, and checks current roles',async t=>{
  const {room,server,demote,disable}=mockGuild(t);
  let current,posts=0,edits=0;
  room.send=async payload=>{posts++;assert.deepEqual(payload.allowedMentions.parse,[]);return {id:message};};
  room.messages={edit:async id=>{assert.equal(id,message);edits++;}};
  t.mock.method(arena.store,'publish',async(g,c,data,send)=>{current=record(data);await send(current);return current;});
  t.mock.method(arena.store,'get',async()=>current);
  t.mock.method(arena.store,'update',async(r,a,cmd)=>{current={...r,revision:r.revision+1,data:arena.step(r.data,a,cmd)};return current;});
  const run=(user,customId,ephemeral=true,msg=message)=>ui.handle({user,guild:server,channel:room,channelId:channel,guildId:guild,
    isChatInputCommand:()=>!customId,customId,options:{getString:()=> 'Night Cup',getInteger:()=>null},
    message:customId?{id:msg,flags:{has:()=>ephemeral}}:null,
    deferReply:async o=>assert.equal(o.flags,64),deferUpdate:async()=>{},editReply:async p=>p});
  const draft=await run(host),button=draft.components[0].components[0].custom_id;
  assert.equal(posts,0);
  await run(player(0),button);
  assert.equal(posts,0);
  await run(host,button);
  await run(host,button);
  assert.equal(posts,1);
  const action='arena:'+current.id+':';
  await run(player(0),action+'join',false,'stale-message');
  assert.equal(edits,0);
  await Promise.all([run(player(0),action+'join',false),run(player(1),action+'join',false)]);
  assert.equal(edits,2);
  await run(host,action+'start:4');
  assert.equal(current.data.phase,'open');
  demote();
  await run(host,action+'start:6');
  assert.equal(current.data.phase,'open');
  disable();
  await run(player(2),action+'join',false);
  assert.equal(current.data.players.length,2);
});
test('Live web data is escaped and only readable with current membership and channel access',async t=>{
  const {client,deny}=mockGuild(t);
  const r=record(apply(arena.create('<img src=x>',1,8),{...player(1),name:'<script>bad()</script>'},'join'));
  t.mock.method(arena.store,'get',async(g,id)=>g===guild&&id===r.id?r:undefined);
  const body=(res,code,data)=>Object.assign(res,{code,data});
  async function get(revision,session={user:player(0),language:'en'}){
    const res={},url=new URL('https://example.org/arena/'+guild+'/'+r.id+'?revision='+revision);
    await web.route(client,{method:'GET'},res,url,session,{sendJson:body,sendHtml:body,errorPage:()=>''});
    return res;
  }
  assert.equal((await get(0,null)).code,401);
  assert.equal((await get(4)).data.html,null);
  assert.match((await get(0)).data.html,/&lt;script&gt;/);
  assert.doesNotMatch((await get(0)).data.html,/<img|<script>/);
  deny();
  const expired=await get(4);
  assert.equal(expired.code,404);
  assert.doesNotMatch(JSON.stringify(expired),/script|Player/);
});
