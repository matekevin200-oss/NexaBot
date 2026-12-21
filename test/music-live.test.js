'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const WebSocket = require('ws');
const player = require('../src/music-player');
const live = require('../src/music-live');

test('Live tab keys require the same dashboard session, server, origin and current voice room', {timeout:8000}, async t=>{
  const id='166666666666666661',user='166666666666666662',channel='166666666666666663';
  const guild={id,available:true,voiceStates:{cache:new Map([[user,{channelId:channel}]])}};
  const session={csrf:'browser-1',user:{id:user},guilds:[{id}]};
  const server=http.createServer();
  const client={guilds:{cache:new Map([[id,guild]])}};
  live.install(server,client,{sessionFor:request=>request.headers.cookie==='ok'?session:null,rateAllowed:()=>true});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const host='127.0.0.1:'+server.address().port;
  const sockets=[];
  t.after(()=>{
    for(const ws of sockets)ws.terminate();
    server.close();
  });
  const calls=[];
  t.mock.method(player,'act',async (target,actor,action,{live,channelId})=>{
    assert.equal(target,guild);
    assert.deepEqual([actor,action,channelId],[user,'play',channel]);
    calls.push(live);
  });
  const open=(origin='http://'+host,cookie='ok')=>{
    const ws=new WebSocket('ws://'+host+'/dashboard/guild/'+id+'/music/live',{origin,headers:{cookie}});
    sockets.push(ws);
    return ws;
  };
  const key=live.issue(session,guild,channel).key;
  for(const ws of [open('https://other.invalid'),open(undefined,'wrong')]) {
    await assert.rejects(once(ws,'open'));
  }
  const denied=open();
  await once(denied,'open');
  denied.send('x'.repeat(32));
  assert.equal((await once(denied,'close'))[0],4403);
  assert.equal(calls.length,0);
  const ws=open();
  await once(ws,'open');
  ws.send(key);
  assert.equal((await once(ws,'message'))[0].toString(),'ready');
  assert.equal(calls.length,1);
  await assert.rejects(once(open(),'open'),'grants must be single-use');
  const bytes=Buffer.from([0x1a,0x45,0xdf,0xa3,8,2]);
  ws.send(bytes);
  assert.deepEqual((await once(calls[0],'data'))[0],bytes);
  calls[0].emit('audible');
  assert.equal((await once(ws,'message'))[0].toString(),'audible');
  guild.voiceStates.cache.clear();
  ws.send(bytes);
  assert.equal((await once(ws,'close'))[0],4403);
  assert.equal(calls[0].destroyed,true);
});
