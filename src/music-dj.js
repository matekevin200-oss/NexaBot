'use strict';

// One explicitly authorized browser per voice room. Only a public video ID
// travels to the browser. A new WebM stream starts for each queue entry.
const { PassThrough } = require('node:stream');
const rooms = new Map();
const tracks = new WeakMap();
const keyFor = (guild,room) => guild+':'+room;

function attach(guild,room,send,canSend) {
  const key=keyFor(guild,room);
  if (rooms.has(key)) return null;
  let playing=null, sequence=0;
  let until=Date.now()+30*60_000;
  function clear(item,ended=false) {
    if (!item || item!==playing) return;
    playing=null;
    until=Date.now()+30*60_000;
    if (canSend()) send({type:'stop',seq:item.seq});
    if (ended) item.input.end();
    else item.input.destroy();
  }
  const host={
    token:Symbol('session'),
    available:()=>rooms.get(key)===host && canSend(),
    expired:()=>Date.now()>until,
    open(id) {
      clear(playing);
      const input=new PassThrough({highWaterMark:192*1024});
      const item=playing={input,seq:++sequence,paused:false,started:false};
      until=Date.now()+19_000;
      input.once('close',()=>clear(item));
      input.once('audible',()=>{
        input.heard=true;
        if (playing===item && canSend()) send({type:'audible',seq:item.seq});
      });
      input.on('pausePlayer',paused=>{
        if (playing!==item || !canSend()) return;
        item.paused=paused;
        until=Date.now()+(paused?30*60_000:15_000);
        send({type:paused?'pause':'resume',seq:item.seq});
      });
      send({type:'load',id,seq:item.seq});
      return input;
    },
    receive(data,binary) {
      const item=playing;
      if (!binary) {
        if (data.length>64) return false;
        const match=/^(ended|error):([1-9]\d{0,8})$/.exec(data.toString());
        if (!match) return false;
        if (item && Number(match[2])===item.seq) {
          if (match[1]==='error') item.input.embedFailed=true;
          clear(item,match[1]==='ended' && item.started);
        }
        return true;
      }
      if (data.length<=4) return false;
      // A packet from a just-skipped track must not enter the next decoder.
      if (!item || item.input.destroyed || data.readUInt32BE(0)!==item.seq) return true;
      if (!item.started && (data.length<8 || data.readUInt32BE(4)!==0x1a45dfa3)) return false;
      item.started=true;
      if (!item.paused) until=Date.now()+12_000;
      return item.input.write(data.subarray(4));
    },
    close() {
      if (rooms.get(key)===host) rooms.delete(key);
      clear(playing);
    }
  };
  rooms.set(key,host);
  return host;
}

async function request(guild,room,id) {
  const key=keyFor(guild,room);
  const host=rooms.get(key);
  if (!host?.available() || !/^[\w-]{11}$/.test(id)) return null;
  // A slow title lookup must not keep the browser from receiving a video.
  let timer;
  const details=await Promise.race([
    require('./music-sources').youtubeMetadata(id),
    new Promise(resolve=>{ timer=setTimeout(()=>resolve({title:'YouTube · '+id,artist:'YouTube',
      artworkUrl:'https://i.ytimg.com/vi/'+id+'/hqdefault.jpg'}),2500); })
  ]).finally(()=>clearTimeout(timer));
  if (!host.available()) return null;
  const track={ ...details,source:'dj' };
  tracks.set(track,{key,token:host.token,id});
  return track;
}

function open(track,guild,room) {
  const entry=tracks.get(track);
  const host=rooms.get(keyFor(guild,room));
  if (!host?.available() || entry?.token!==host.token || entry.key!==keyFor(guild,room)) {
    throw Object.assign(new Error('The DJ session ended. Start a new session.'),{
      status:409,hungarian:'A DJ-menet véget ért. Indíts új menetet.'});
  }
  return host.open(entry.id);
}

function isCurrent(track) {
  const entry=tracks.get(track);
  return !!entry && rooms.get(entry.key)?.token===entry.token;
}
function video(track) { return tracks.get(track)?.id; }
module.exports={attach,request,open,isCurrent,video};
