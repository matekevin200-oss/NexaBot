'use strict';

// A short-lived, authenticated feed into the existing player. The browser
// sends audio only, never a tab URL, window contents or session key in a URL.
const { PassThrough } = require('node:stream');
const { randomBytes } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const { PermissionFlagsBits: P } = require('discord.js');
const config = require('./config');
const access = require('./access-policy');
const player = require('./music-player');
const power = require('./next-power');
const grants = new Map();
const active = new Set();

function issue(session, guild, channelId, dj=false) {
  const grant = { dj:dj===true, key:randomBytes(24).toString('base64url'), guild:guild.id, channelId, expires:Date.now()+30_000 };
  grants.set(session.csrf,grant);
  setTimeout(()=>{if(grants.get(session.csrf)===grant) grants.delete(session.csrf);},30_000).unref();
  return { key:grant.key };
}

function allowed(guild,session) {
  const user = session?.user?.id;
  if (!guild?.available || !user || !session.csrf || !session.guilds?.some(item=>item.id===guild.id) || power.isPaused()) return false;
  const settings = config.getOwnerSettings();
  if (!config.isOwnerUser(user) && (settings.maintenance || (settings.blacklistedGuilds||[]).includes(guild.id) ||
      (settings.blacklistedUsers||[]).includes(user))) return false;
  return !access.guildHiddenFromUser(settings,guild.id,user,guild.ownerId) &&
    (!config.isOwnerUser(user) || access.ownerCanSeeGuild(user,guild.id,settings,guild.ownerId));
}

function originMatches(request) {
  try {
    const origin = new URL(request.headers.origin);
    return request.headers.origin === origin.origin && origin.host === request.headers.host &&
      (origin.protocol==='https:' || (origin.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(origin.hostname)));
  } catch { return false; }
}

function listen(ws, request, guild, session, sessionFor) {
  const user = session.user.id;
  const stream = new PassThrough({highWaterMark:64*1024});
  const started = Date.now();
  let deadline = started+6000, channelId, status='grant', bytes=0, frames=0, windowStart=started;
  let checking=false,lastPermission=started,host=null,lastPing=started;
  function end(code=1000) {
    if (status==='closed') return;
    if (channelId) active.delete(user);
    status='closed';
    clearInterval(timer);
    host?.close();
    stream.destroy();
    if (ws.readyState === WebSocket.OPEN) ws.close(code);
    if (ws.readyState !== WebSocket.CLOSED) setTimeout(()=>ws.terminate(),1500).unref();
  }
  function inRoom() {
    const voice = guild.voiceStates?.cache.get(user);
    return voice?.channelId === channelId && !voice?.serverMute && !voice?.suppress;
  }
  async function recheck() {
    checking=true;
    try {
      const member = await guild.members.fetch({user,force:true});
      const settings = await player.getSettings(guild.id);
      const admin = guild.ownerId===user || member.permissions.has(P.ManageGuild);
      const dj = settings.djRoleIds.some(role=>member.roles.cache.has(role));
      const web = config.isOwnerUser(user) || admin || dj || member.roles.cache.has(config.getGuildConfig(guild.id).roles.dashboard);
      if (!web || (!admin && settings.djRoleIds.length && !dj) ||
          !guild.channels.cache.get(channelId)?.permissionsFor(member)?.has([P.ViewChannel,P.Connect,P.Speak])) return end(4403);
      for(const commandName of ['music','play']) {
        await require('./platform-moderation').commandAccess({guild,guildId:guild.id,user:member.user,commandName});
      }
      lastPermission=Date.now();
    } catch { end(4403); }
    finally { checking=false; }
  }
  const timer = setInterval(()=>{
    const now=Date.now();
    if ((host ? host.expired() : now>deadline || now-started>30*60_000) || now-lastPermission>60000) return end(4408);
    if (!allowed(guild,sessionFor(request)) || (channelId && !inRoom())) return end(4403);
    if (channelId && now-lastPermission>30000 && !checking) void recheck();
    if (host && ws.readyState===WebSocket.OPEN && now-lastPing>25000) { ws.ping(); lastPing=now; }
  },1000);
  timer.unref();
  stream.once('audible',()=>{
    if (status==='audio' && ws.readyState===WebSocket.OPEN) ws.send('audible');
  });
  stream.once('close',()=>end());
  ws.once('close',()=>end());
  ws.once('error',()=>end(4410));
  ws.on('message',(data,binary)=>{
    if (status==='grant') {
      const grant=grants.get(session.csrf);
      if (binary || data.length!==32 || !grant || grant.expires<Date.now() || grant.guild!==guild.id ||
          data.toString()!==grant.key || !allowed(guild,sessionFor(request))) return end(4403);
      grants.delete(session.csrf);
      if(active.has(user)) return end(4409);
      channelId=grant.channelId;
      active.add(user);
      if(!inRoom()) return end(4403);
      status='joining';
      deadline=Date.now()+25000;
      if (grant.dj) {
        void recheck().then(()=>{
          if (status!=='joining') return;
          const ready=()=>ws.readyState===WebSocket.OPEN && status!=='closed' && inRoom() && allowed(guild,sessionFor(request));
          if (!ready()) return end(4403);
          host=require('./music-dj').attach(guild.id,channelId,command=>ws.send(JSON.stringify(command)),ready);
          if (!host) return end(4409);
          status='dj';
          ws.send('dj-ready');
        }).catch(()=>end(4410));
        return;
      }
      player.act(guild,user,'play',{live:stream,channelId}).then(()=>{
        if(status==='closed')return;
        if(!inRoom() || ws.readyState!==WebSocket.OPEN)return end(4403);
        deadline=Date.now()+8500;
        status='start';
        ws.send('ready');
      }).catch(e=>end(e.status===409?4409:e.status===403?4403:4410));
      return;
    }
    if (!data.length || !inRoom() || power.isPaused()) return end(4403);
    if (host) {
      const now=Date.now();
      if (now-windowStart>=1000){windowStart=now;bytes=0;frames=0;}
      bytes+=data.length;
      if (bytes>64*1024 || ++frames>16 || !host.available() || !host.receive(data,binary)) return end(4429);
      return;
    }
    if (!binary || !['start','audio'].includes(status)) return end(4403);
    if (status==='start' && (data.length<4 || data.readUInt32BE(0)!==0x1a45dfa3)) return end(4415);
    const now=Date.now();
    if (now-windowStart>=1000){windowStart=now;bytes=0;frames=0;}
    bytes+=data.length;
    if (bytes>64*1024 || ++frames>16 || !stream.write(data))return end(4429);
    status='audio';
    deadline=now+8500;
  });
}

function install(server,client,{sessionFor,rateAllowed}) {
  const wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:64*1024});
  server.on('upgrade',(request,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    try {
      const match=request.url.match(/^\/dashboard\/guild\/(\d{16,22})\/music\/live$/);
      if(!match || !originMatches(request) || !rateAllowed(request) || wss.clients.size>=16) return socket.destroy();
      const session=sessionFor(request);
      const guild=client.guilds.cache.get(match[1]);
      if(!allowed(guild,session) || !grants.has(session.csrf)) return socket.destroy();
      wss.handleUpgrade(request,socket,head,ws=>listen(ws,request,guild,session,sessionFor));
    } catch { socket.destroy(); }
  });
  server.once('close',()=>{for(const socket of wss.clients)socket.terminate();wss.close();});
}

module.exports={issue,install};
