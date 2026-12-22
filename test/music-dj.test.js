'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const WebSocket = require('ws');
const dj = require('../src/music-dj');
const live = require('../src/music-live');
const music = require('../src/music');
const sources = require('../src/music-sources');
const player = require('../src/music-player');
const search = require('../src/music-search');
const guildId='166666666666600001', channelId='166666666666600002', user='166666666666600003';
const id='9y_Qf_0inKk', short='https://youtu.be/'+id+'?si=share', canonical='https://www.youtube.com/watch?v='+id;
const metadata=async()=>({title:'T. Danny - Padka (Official Music Video)',artist:'T. Danny'});
function packet(seq) {
  const b=Buffer.from([0,0,0,0,0x1a,0x45,0xdf,0xa3,9]);
  b.writeUInt32BE(seq);
  return b;
}

test('DJ session accepts multiple requests in one room, ignores stale packets and cannot follow playback across rooms',async t=>{
  t.mock.method(sources,'youtubeMetadata',metadata);
  const sent=[];
  const attach=()=>dj.attach(guildId,channelId,cmd=>sent.push(cmd),()=>true);
  const host=attach();
  t.after(()=>host.close());
  assert.equal(attach(),null);
  assert.equal(await dj.request(guildId,'elsewhere',id),null);
  assert.equal(await dj.request('elsewhere',channelId,id),null);
  assert.equal(await dj.request(guildId,channelId,'https://evil.example/'),null);
  const one=await dj.request(guildId,channelId,id);
  const two=await dj.request(guildId,channelId,'iQlhqBomoXE');
  assert.equal(sent.length,0);
  assert.throws(()=>dj.open(one,guildId,'elsewhere'),{status:409});
  const first=dj.open(one,guildId,channelId);
  assert.deepEqual(sent[0],{type:'load',id,seq:1});
  assert.equal(host.receive(Buffer.alloc(1),true),false);
  assert.equal(host.receive(Buffer.from('load:2'),false),false);
  const audio=once(first,'data');
  assert.ok(host.receive(packet(1),true));
  assert.deepEqual((await audio)[0],packet(1).subarray(4));
  first.emit('audible');
  first.emit('pausePlayer',true);
  first.emit('pausePlayer',false);
  assert.deepEqual(sent.slice(-3).map(c=>c.type),['audible','pause','resume']);
  const ended=once(first,'end');
  host.receive(Buffer.from('ended:1'),false);
  await ended;
  const second=dj.open(two,guildId,channelId);
  assert.equal(sent.at(-1).seq,2);
  assert.ok(host.receive(packet(1),true));
  assert.ok(host.receive(Buffer.from('ended:1'),false));
  assert.equal(second.readableLength,0);
  assert.equal(second.destroyed,false);
  host.close();
  assert.ok(second.destroyed);
  const replacement=attach();
  assert.equal(dj.isCurrent(one),false);
  assert.throws(()=>dj.open(one,guildId,channelId),{status:409});
  replacement.close();
});

test('web DJ registration is opt-in and consumed once, with voice and authorization enforced on audio frames',async t=>{
  const room='166666666666600004';
  const guild={id:guildId,available:true,ownerId:user,voiceStates:{cache:new Map([[user,{channelId:room}]])},
    members:{fetch:async()=>({user:{id:user},roles:{cache:new Map()}})},
    channels:{cache:new Map([[room,{permissionsFor:()=>({has:()=>true})}]])}};
  const session={csrf:'dj-session',user:{id:user},guilds:[{id:guildId}]};
  const server=http.createServer();
  live.install(server,{guilds:{cache:new Map([[guildId,guild]])}},{sessionFor:()=>session,rateAllowed:()=>true});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  const connect=()=>new WebSocket('ws://'+host+'/dashboard/guild/'+guildId+'/music/live',{origin:'http://'+host});
  t.mock.method(player,'getSettings',async()=>({djRoleIds:[]}));
  t.mock.method(sources,'youtubeMetadata',metadata);
  const access=t.mock.method(require('../src/platform-moderation'),'commandAccess',async()=>{});
  const key=live.issue(session,guild,room,true).key;
  const socket=connect();
  t.after(()=>{socket.terminate();server.close();});
  await once(socket,'open');
  socket.send(key);
  assert.equal(String((await once(socket,'message'))[0]),'dj-ready');
  assert.deepEqual(access.mock.calls.map(call=>call.arguments[0].commandName),['music','play']);
  await assert.rejects(once(connect(),'open'));
  const req=await dj.request(guildId,room,id);
  const stream=dj.open(req,guildId,room);
  const cmd=JSON.parse(String((await once(socket,'message'))[0]));
  assert.deepEqual(cmd,{type:'load',id,seq:1});
  socket.send(packet(1));
  assert.equal((await once(stream,'data'))[0].length,5);
  guild.voiceStates.cache.get(user).serverMute=true;
  socket.send(packet(1));
  assert.equal((await once(socket,'close'))[0],4403);
  assert.ok(stream.destroyed);
  assert.equal(await dj.request(guildId,room,id),null);
});

test('approved recordings resolve by title or pasted address without external searches and cannot survive revocation',async t=>{
  const url='https://audio.example.net/padka.mp3?private=SECRET';
  const settings=sources.sanitizeSourceSettings(['audio.example.net'],{[short]:url},{[short]:'T. Danny - Padka'});
  const api=t.mock.method(sources,'searchAudius',async()=>[]);
  t.mock.method(global,'fetch',async()=>assert.fail('no public requests for a local match'));
  assert.equal(settings.sourceTitles[canonical],'T. Danny - Padka');
  const link=await sources.resolve(short,settings,{playback:true});
  assert.equal(link.title,'Padka');
  assert.equal(link.artist,'T. Danny');
  const [song]=await search.find(guildId,user,'T Danny Padka',false,settings);
  const match=await search.recording(guildId,user,await metadata(),settings);
  assert.equal(match.title,song.title);
  assert.equal(match.source,'library');
  assert.equal(api.mock.calls.length,0);
  assert.doesNotMatch(JSON.stringify([song,link,match]),/SECRET/);
  assert.equal(await search.recording('other',user,await metadata(),{}),null);
  assert.equal(await search.recording(guildId,user,{artist:'T. Danny',title:'Padka (remix)'},settings),null);
  await assert.rejects(sources.open(song,{sourceLinks:{}}),{status:409});
  await assert.rejects(sources.open(link,{...settings,sourceHosts:[]}),{status:403});
});

test('private /play controls update the same reply and refuse a different room or listener',async t=>{
  const client={user:{id:'166666666666600005'}};
  const guild={id:guildId,client};
  const state={channelId,connected:true,current:{title:'Padka',source:'dj'},queue:[],status:'playing',volume:100};
  const act=t.mock.method(player,'act',async()=>state);
  const interaction={user:{id:user},guild,guildId,client,channelId:'text',commandName:'play',member:{voice:{channelId}},
    options:{getString:()=>short,getChannel:()=>null},deferred:true,editReply:async payload=>payload};
  const reply=await music.handleMusicCommand(interaction);
  assert.match(JSON.stringify(reply.embeds),/YouTube · NEXA DJ/);
  const ids=result=>result.components.flatMap(row=>row.toJSON().components.map(button=>button.custom_id));
  assert.equal(new Set(ids(reply)).size,ids(reply).length);
  let updates=0,denied=0,output;
  const button={...interaction,customId:ids(reply).find(key=>key.includes('deck_queue')),isButton:()=>true,
    message:{guildId,channelId:'text',author:client.user,flags:64,interactionMetadata:{user:{id:user}}},
    deferUpdate:async()=>updates++,editReply:async payload=>{output=payload;},reply:async payload=>{assert.equal(payload.flags,64);denied++;}};
  await music.handleMusicComponent(button);
  assert.deepEqual(act.mock.calls.at(-1).arguments.slice(1),[user,'queue',{channelId}]);
  assert.equal(updates,1);
  assert.equal(new Set(ids(output)).size,ids(output).length);
  await music.handleMusicComponent({...button,member:{voice:{channelId:'other'}}});
  await music.handleMusicComponent({...button,user:{id:'someone'}});
  await music.handleMusicComponent({...button,message:{...button.message,flags:0}});
  assert.equal(denied,3);
  assert.equal(act.mock.calls.length,2);
});

test('a sign-in failure identifies the cause and never asks for account credentials',async t=>{
  const control=t.mock.method(global,'fetch',async()=>Response.json({playabilityStatus:{status:'LOGIN_REQUIRED'}}));
  t.mock.method(require('node:dns/promises'),'lookup',async()=>{throw Error('offline');});
  await assert.rejects(sources.resolve(short,{}, {playback:true}),e=>{
    assert.equal(e.videoId,id);
    assert.equal(e.loginRequired,true);
    assert.match(e.hungarian,/bejelentkezést/);
    return true;
  });
  assert.equal(control.mock.calls.length,1);
  assert.equal(require('../src/music-youtube').youtubeLink('['+short+']('+short+')'),canonical);
});
