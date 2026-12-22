const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough, Readable } = require('node:stream');
const Module = require('node:module');
const { readFileSync } = require('node:fs');
const { ChannelType, PermissionFlagsBits } = require('discord.js');

let nextId = 100000000000000000n;
const id = () => String(nextId++);

function fixture() {
  const values = new Map();
  const connections = [];
  const resources = [];
  const decoders = [];
  const events = [];
  const playerStatus = { Idle: 'idle', Playing: 'playing', Paused: 'paused', AutoPaused: 'autopaused' };
  const voiceStatus = { Ready: 'ready', Destroyed: 'destroyed', Disconnected: 'disconnected' };
  const blocked = new Set();
  const secondGuilds = new Map();
  const mockVoice = {
    VoiceConnectionStatus: voiceStatus,
    AudioPlayerStatus: playerStatus,
    NoSubscriberBehavior: { Pause: 'pause' },
    StreamType: { Raw: 'raw' },
    createAudioPlayer() {
      const player = new EventEmitter();
      player.state = { status: playerStatus.Idle };
      function update(status, resource) {
        const previous = player.state;
        player.state = { status, resource };
        player.emit('stateChange', previous, player.state);
      }
      player.play = resource => update(playerStatus.Playing, resource);
      player.stop = () => update(playerStatus.Idle);
      player.pause = () => update(playerStatus.Paused, player.state.resource);
      player.unpause = () => update(playerStatus.Playing, player.state.resource);
      return player;
    },
    createAudioResource(input, options) {
      assert.equal(options.inputType, 'raw');
      assert.equal(options.inlineVolume, true);
      const volume = { value: null, setVolume(value) { this.value = value; } };
      const resource = { volume, input, playbackDuration: 0 };
      resources.push(resource);
      return resource;
    },
    joinVoiceChannel(options) {
      const connection = new EventEmitter();
      connection.state = { status: 'signalling' };
      connection.options = options;
      connection.subscribe = player => { connection.player = player; };
      connection.setStatus = status => { connection.state.status = status; connection.emit(status); };
      connection.destroy = () => connection.setStatus(voiceStatus.Destroyed);
      connections.push(connection);
      return connection;
    },
    async entersState(connection, status) {
      connection.setStatus(status);
    }
  };
  const mocks = {
    '@discordjs/voice': mockVoice,
    'discord.js': { ChannelType, PermissionFlagsBits },
    'ffmpeg-static': '/test/ffmpeg',
    'node:child_process': {
      spawn(command, args) {
        assert.equal(command, '/test/ffmpeg');
        assert.equal(args[args.indexOf('-i') + 1], 'pipe:0');
        assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'pipe');
        assert.ok(!args.some(part => part.includes('https:')));
        const child = new EventEmitter();
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.exitCode = null;
        child.signalCode = null;
        child.kill = signal => { child.signalCode = signal; child.emit('close', null); };
        decoders.push(child);
        return child;
      }
    },
    './config': {
      async dbQuery(sql, args = []) {
        if (sql.startsWith('INSERT')) {
          values.set(args[0], JSON.parse(args[1]));
          return { rows: [] };
        }
        if (sql.includes("config->>'alwaysOn'")) {
          return { rows: [...values].filter(([, config]) => config.alwaysOn).map(([guild_id, config]) => ({ guild_id, config })) };
        }
        return { rows: values.has(args[0]) ? [{ config: values.get(args[0]) }] : [] };
      },
      getOwnerSettings: () => ({}),
      isOwnerUser: () => false
    },
    './platform-moderation': {
      async commandAccess({ guildId, commandName }) {
        if (blocked.has(guildId + ':' + commandName)) throw Object.assign(new Error('Disabled'), { status: 403 });
      }
    },
    './telemetry': { recordError: async () => {} },
    './music-companion': {
      guildFor: guild => secondGuilds.get(guild.id),
      start: async () => {}, stop: async () => {}
    },
    './music-search': {
      ...require('../src/music-search'),
      find: async (_guild, _user, text) => [{ title: text, source: 'audius' }]
    },
    './music-sources': {
      async resolve(input) { return { title: input, artist: null, durationMs: null, source: 'direct', url: 'https://radio.example/audio?private=1' }; },
      async open() { return Readable.from([Buffer.alloc(64)]); },
      sanitizeSourceSettings: (sourceHosts, sourceLinks) => ({ sourceHosts, sourceLinks })
    }
  };
  const filename = require.resolve('../src/music-player');
  const sourceModule = new Module(filename, module);
  sourceModule.filename = filename;
  const normalRequire = sourceModule.require.bind(sourceModule);
  sourceModule.require = name => Object.hasOwn(mocks, name) ? mocks[name] : normalRequire(name);
  sourceModule._compile(readFileSync(filename, 'utf8'), filename);
  const player = sourceModule.exports;
  player.onChange((guildId, snapshot) => events.push({ guildId, snapshot }));
  return { player, catalog:mocks['./music-search'], blocked, values, connections, resources, decoders, events, secondGuilds, audio:mocks['./music-sources'] };
}

function guildFixture() {
  const guildId = id();
  const ownerId = id();
  const guestId = id();
  const botId = id();
  const roomId = id();
  const foreignRoomId = id();
  const rankId = id();
  const roles = new Map([[rankId, {}]]);
  const actor = (userId, owner = false) => ({
    id: userId, user: { id: userId, bot: userId === botId },
    permissions: { has: permission => owner && permission === PermissionFlagsBits.ManageGuild },
    roles: { cache: new Map() }, voice: { channelId: roomId }
  });
  const owner = actor(ownerId, true);
  const guest = actor(guestId);
  const bot = actor(botId);
  const people = [owner, guest];
  const members = new Map([[ownerId, owner], [guestId, guest]]);
  const room = {
    id: roomId, guildId, type: ChannelType.GuildVoice, members: people, allowBot: true,
    permissionsFor(member) { return { has: () => member.id !== botId || this.allowBot }; }
  };
  const rooms = new Map([[roomId, room], [foreignRoomId, { ...room, id: foreignRoomId, guildId: id() }]]);
  const guild = {
    id: guildId, ownerId, available: true, client: { user: { id: botId } },
    roles: { fetch: async () => roles },
    members: { fetch: async ({ user }) => members.get(user), fetchMe: async () => bot },
    channels: { cache: rooms, fetch: async channelId => rooms.get(channelId) }
  };
  return { guild, owner, guest, room, rankId, foreignRoomId };
}

function waitFor(connectionList, predicate, waitMs = 3000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate(connectionList)) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > waitMs) {
        clearInterval(timer);
        reject(new Error('Voice connection state did not update'));
      }
    }, 10);
  });
}

test('music starts in two isolated guilds, pauses, changes real gain, queues, skips and cleans up', async t => {
  const { player, connections, resources, decoders } = fixture();
  t.after(() => player.shutdown());
  const a = guildFixture();
  const b = guildFixture();
  await Promise.all([
    player.act(a.guild, a.owner.id, 'play', { input: 'Track one' }),
    player.act(b.guild, b.owner.id, 'play', { input: 'Other server' })
  ]);
  assert.equal(connections.length, 2);
  assert.equal(decoders.length, 2);
  assert.equal(player.snapshot(a.guild.id).current.title, 'Track one');
  assert.equal(player.snapshot(b.guild.id).current.title, 'Other server');
  assert.equal(JSON.stringify(player.snapshot(a.guild.id)).includes('private=1'), false);
  assert.equal((await player.act(a.guild, a.owner.id, 'pause')).status, 'paused');
  assert.equal((await player.act(a.guild, a.owner.id, 'resume')).status, 'playing');
  const aResource = connections.find(item => item.options.guildId === a.guild.id).player.state.resource;
  await player.act(a.guild, a.owner.id, 'volume', { value: 42 });
  assert.equal(aResource.volume.value, 0.42);
  assert.equal(resources.find(item => item !== aResource).volume.value, 1);
  assert.equal((await player.getSettings(a.guild.id)).volume, 42);
  assert.equal((await player.getSettings(b.guild.id)).volume, 100);
  await player.act(a.guild, a.owner.id, 'play', { input: 'Track two' });
  assert.deepEqual((await player.act(a.guild, a.owner.id, 'queue')).queue.map(track => track.title), ['Track two']);
  assert.equal((await player.act(a.guild, a.owner.id, 'skip')).current.title, 'Track two');
  assert.equal((await player.act(a.guild, a.owner.id, 'previous')).current.title, 'Track one');
  assert.equal(player.snapshot(b.guild.id).current.title, 'Other server');
  await player.act(a.guild, a.owner.id, 'stop');
  assert.equal(player.snapshot(a.guild.id).current, null);
  assert.equal(player.snapshot(b.guild.id).status, 'playing');
  await player.shutdown();
  assert.ok(decoders.every(child => child.signalCode === 'SIGKILL'));
  assert.ok(connections.every(item => item.state.status === 'destroyed'));
});

test('403 and guild boundaries apply to every control surface, including revoked DJ rank', async t => {
  const { player, blocked, connections } = fixture();
  t.after(() => player.shutdown());
  const { guild, owner, guest, rankId, foreignRoomId } = guildFixture();
  await player.act(guild, owner.id, 'settings', { djRoleIds: [rankId] });
  await assert.rejects(player.act(guild, guest.id, 'play', { input: 'Track one' }), { status: 403 });
  guest.roles.cache.set(rankId, {});
  await player.act(guild, guest.id, 'play', { input: 'Track one' });
  guest.roles.cache.clear();
  await assert.rejects(player.act(guild, guest.id, 'volume', { value: 10 }), { status: 403 });
  blocked.add(guild.id + ':skip');
  await assert.rejects(player.act(guild, owner.id, 'skip'), { status: 403 });
  await assert.rejects(player.act(guild, guest.id, '247', { enabled: true }), { status: 403 });
  await player.act(guild, owner.id, 'settings', { requireSameVoice: false });
  await player.act(guild, owner.id, 'stop');
  await assert.rejects(player.act(guild, owner.id, 'join', { channelId: foreignRoomId }), { status: 404 });
  assert.equal(connections.length, 1);
});

test('24/7 restores the selected connection and reconnects without automatically playing anything', async t => {
  const { player, connections } = fixture();
  t.after(() => player.shutdown());
  const { guild, owner, room } = guildFixture();
  const now = await player.act(guild, owner.id, '247', { enabled: true, channelId: room.id, stayWhenEmpty: true });
  assert.equal(now.connected, true);
  assert.equal(now.current, null);
  await player.shutdown();
  await player.restore({ guilds: { cache: new Map([[guild.id, guild]]) } });
  await waitFor(connections, items => items.length === 2);
  assert.equal(connections[1].options.channelId, room.id);
  assert.equal(player.snapshot(guild.id).current, null);
  connections[1].setStatus('disconnected');
  await waitFor(connections, items => items.length === 3);
  assert.equal(player.snapshot(guild.id).connected, true);
  assert.equal(player.snapshot(guild.id).current, null);
  assert.equal(player.snapshot(guild.id).queue.length, 0);
});

test('direct audio gets duration and tags from the existing decoder without exposing its URL', async t => {
  const { player, decoders } = fixture();
  t.after(() => player.shutdown());
  const { guild, owner } = guildFixture();
  await player.act(guild, owner.id, 'play', { input: 'https://radio.example/track.mp3' });
  assert.equal(player.snapshot(guild.id).current.durationMs, null);
  decoders[0].stderr.write('Input #0, mp3, from \'pipe:0\':\n  Metadata:\n    title : Signal\n    artist : Studio Mix\n  Duration: 00:01');
  decoders[0].stderr.write(':03.50, start: 0.000000\nOutput #0, s16le, to \'pipe:1\':\n');
  const current = player.snapshot(guild.id).current;
  assert.equal(current.durationMs, 63_500);
  assert.equal(current.title, 'Signal');
  assert.equal(current.artist, 'Studio Mix');
  assert.equal('url' in current, false);
});

test('one guild plays two rooms through separate bot adapters, queues, voice events and volume', async t => {
  const { player, connections, secondGuilds } = fixture();
  t.after(() => player.shutdown());
  const { guild, owner, guest, room } = guildFixture();
  const secondRoom = { ...room, id: id(), members: [guest] };
  guild.channels.cache.set(secondRoom.id, secondRoom);
  guest.voice.channelId = secondRoom.id;
  const secondId = id();
  guild.voiceAdapterCreator = () => 'main';
  const second = {
    client: { user: { id: secondId } }, voiceAdapterCreator: () => 'second',
    members: { fetchMe: async () => ({ id: secondId }) }
  };
  await player.act(guild, owner.id, 'play', { input: 'First' });
  await assert.rejects(player.act(guild, guest.id, 'join'), { status: 409 });
  assert.equal(connections.length, 1);
  secondGuilds.set(guild.id, second);
  await Promise.all([
    player.act(guild, guest.id, 'play', { input: 'Second' }),
    player.act(guild, owner.id, 'play', { input: 'Next song' })
  ]);
  assert.equal(connections.length, 2);
  assert.notEqual(connections[0].options.group, connections[1].options.group);
  assert.equal(connections[1].options.adapterCreator, second.voiceAdapterCreator);
  assert.equal(player.activeRooms(guild.id).length, 2);
  assert.equal((await player.act(guild, guest.id, 'queue')).queue.length, 0);
  assert.equal((await player.act(guild, guest.id, 'pause')).status, 'paused');
  await player.act(guild, guest.id, 'volume', { value: 34 });
  await player.act(guild, owner.id, 'volume', { value: 77 });
  assert.equal(connections[0].player.state.resource.volume.value, 0.77);
  assert.equal(connections[1].player.state.resource.volume.value, 0.34);
  assert.equal((await player.act(guild, owner.id, 'skip')).current.title, 'Next song');
  assert.equal(player.snapshot(guild.id, secondRoom.id).current.title, 'Second');
  assert.equal(player.snapshot(guild.id, secondRoom.id).status, 'paused');
  guest.voice.channelId = id();
  await assert.rejects(player.act(guild, guest.id, 'join'), { status: 409 });
  player.handleVoiceState({ channelId: secondRoom.id }, { id: secondId, channelId: null, guild });
  await waitFor(connections, items => items[1].state.status === 'destroyed');
  assert.equal(player.snapshot(guild.id, room.id).status, 'playing');
  assert.equal(player.activeRooms(guild.id).length, 1);
});

test('search selections belong to one user and original voice room, with fresh permission checks', async t => {
  const { player, connections, blocked } = fixture();
  t.after(() => player.shutdown());
  const { guild, owner, guest } = guildFixture();
  const [result] = await player.search(guild, owner.id, 'A title');
  const selection = { choice: result.id };
  await assert.rejects(player.act(guild, guest.id, 'play', selection), { status: 403 });
  blocked.add(guild.id + ':play');
  await assert.rejects(player.act(guild, owner.id, 'play', selection), { status: 403 });
  blocked.clear();
  owner.voice.channelId = id();
  await assert.rejects(player.act(guild, owner.id, 'play', selection), { status: 403 });
  assert.equal(connections.length, 0);
});

test('A transient catalog outage retries once, volume taps accumulate, private queue access is checked again',async t=>{
  const {player,audio}=fixture();
  t.after(()=>player.shutdown());
  const {guild,owner,guest,room}=guildFixture();
  let attempts=0;
  audio.open=async()=>{
    if (++attempts===1) throw Object.assign(new Error('unavailable'),{status:502});
    return Readable.from([Buffer.alloc(64)]);
  };
  await player.act(guild,owner.id,'play',{input:'Northern Lights'});
  assert.equal(attempts,2);
  await Promise.all([1,2].map(()=>player.act(guild,owner.id,'volume',{delta:-10})));
  assert.equal(player.snapshot(guild.id).volume,80);
  room.permissionsFor=member=>({has:()=>member!==guest});
  await assert.rejects(player.act(guild,guest.id,'queue'),{status:403});
  assert.equal((await player.act(guild,owner.id,'nowplaying')).current.title,'Northern Lights');
});

test('Web audio uses the live room policy and queue without exposing data or retaining files in history',async t=>{
  const {player,audio,connections}=fixture();
  t.after(()=>player.shutdown());
  const sources=require('../src/music-sources');
  Object.assign(audio,{localAudio:sources.localAudio,localSize:sources.localSize});
  const {guild,owner,room}=guildFixture();
  const bytes=Buffer.alloc(1024);
  const input={audio:{name:'First.wav',bytes},channelId:room.id};
  await assert.rejects(player.act(guild,owner.id,'play',input),{status:415});
  assert.equal(connections.length,0);
  bytes.write('RIFF');bytes.write('WAVE',8);
  const live=await player.act(guild,owner.id,'play',input);
  assert.equal(live.current.source,'local');
  assert.doesNotMatch(JSON.stringify(live),/Buffer|bytes|RIFF/);
  const queued=await player.act(guild,owner.id,'play',{...input,audio:{name:'Second.wav',bytes}});
  assert.equal(queued.queue[0].title,'Second');
  const next=await player.act(guild,owner.id,'skip');
  assert.equal(next.current.title,'Second');
  assert.equal(next.historyLength,0);
  const stopped=await player.act(guild,owner.id,'stop');
  assert.equal(stopped.current,null);
});

test('Radio paste queues one video, with an exact recording fallback if public audio expires', async t => {
  const { player, audio, catalog } = fixture();
  const { guild, owner } = guildFixture();
  t.after(() => player.shutdown());
  const play = input => player.act(guild, owner.id, 'play', { input });
  await play('First');
  const video = { title:'Track', artist:'Author', source:'youtube' };
  const alternative = { ...video, source:'audius' };
  let resolved;
  audio.resolve = async input => { resolved = input; return video; };
  const open = audio.open;
  audio.open = async track => {
    if (track === video) throw Object.assign(new Error('Expired'), {status:422,metadata:video});
    assert.equal(track, alternative);
    return open();
  };
  catalog.recording = async (server, user, track) => {
    assert.deepEqual([server,user,track], [guild.id,owner.id,video]);
    return alternative;
  };
  const state = await play('youtube.com/watch?v=iQlhqBomoXE&list=RDiQlhqBomoXE&start_radio=1');
  assert.equal(resolved, 'https://www.youtube.com/watch?v=iQlhqBomoXE');
  assert.equal(state.queue.length,1);
  const next = await player.act(guild,owner.id,'skip');
  assert.equal(next.status,'playing');
  assert.equal(next.current.source,'audius');
  assert.equal(next.queue.length,0);
});

test('Live tab audio is tied to the sender in voice and never loops, replays or evicts a track',async t=>{
  const { player, decoders, blocked } = fixture();
  const { guild,owner,room }=guildFixture();
  t.after(()=>player.shutdown());
  const live=new PassThrough();
  const stream=()=>player.act(guild,owner.id,'play',{live,channelId:room.id});
  owner.voice.channelId=null;
  await assert.rejects(stream(),{status:403});
  owner.voice.channelId=room.id;
  owner.voice.serverMute=true;
  await assert.rejects(stream(),{status:403});
  owner.voice.serverMute=false;
  blocked.add(guild.id+':play');
  await assert.rejects(stream(),{status:403});
  blocked.clear();
  await player.act(guild,owner.id,'play',{input:'existing'});
  await assert.rejects(stream(),{status:409});
  assert.equal(player.snapshot(guild.id).current.title,'existing');
  await player.act(guild,owner.id,'stop');
  await player.act(guild,owner.id,'loop',{value:'track'});
  const result=await stream();
  assert.equal(result.current.source,'tab');
  assert.doesNotMatch(JSON.stringify(result),/PassThrough|readableState/);
  let detected=0;
  live.on('audible',()=>detected++);
  decoders.at(-1).stdout.write(Buffer.alloc(32));
  assert.equal(detected,0);
  decoders.at(-1).stdout.write(Buffer.from([0,0,0,1]));
  decoders.at(-1).stdout.write(Buffer.from([0,1,0,0]));
  assert.equal(detected,1);
  live.write(Buffer.from('sample'));
  assert.equal(decoders.at(-1).stdin.read().toString(),'sample');
  await assert.rejects(player.act(guild,owner.id,'pause'),{status:409});
  await player.act(guild,owner.id,'play',{input:'next'});
  player.handleVoiceState({channelId:room.id},{guild,id:owner.id,channelId:null,member:owner});
  await new Promise(done=>setImmediate(done));
  assert.equal(live.destroyed,true);
  const next=player.snapshot(guild.id);
  assert.equal(next.current.title,'next');
  assert.equal(next.historyLength,0);
});

test('two /play links from different listeners use one DJ and honor queue, pause, skip and stop', async t=>{
  const {player,connections,blocked}=fixture();
  const {guild,room,owner,guest}=guildFixture();
  const dj=require('../src/music-dj'),sources=require('../src/music-sources');
  const sent=[];
  const host=dj.attach(guild.id,room.id,cmd=>sent.push(cmd),()=>true);
  t.after(async()=>{host.close();await player.shutdown();});
  t.mock.method(sources,'youtubeMetadata',async id=>({title:'Track '+id,artist:'Sample'}));
  const play=(person,input)=>player.act(guild,person.id,'play',{input});
  blocked.add(guild.id+':play');
  await assert.rejects(play(owner,'https://youtu.be/9y_Qf_0inKk'),{status:403});
  assert.equal(sent.length,0);
  blocked.clear();
  const one=await play(guest,'https://youtu.be/9y_Qf_0inKk?si=share');
  assert.equal(one.current.source,'dj');
  assert.equal(sent[0].id,'9y_Qf_0inKk');
  const two=await play(owner,'youtube.com/watch?v=iQlhqBomoXE&list=RDiQlhqBomoXE&start_radio=1');
  assert.equal(two.queue.length,1);
  assert.equal(connections.length,1);
  assert.equal(sent.length,1);
  await player.act(guild,owner.id,'pause');
  await player.act(guild,guest.id,'resume');
  assert.deepEqual(sent.slice(-2).map(c=>c.type),['pause','resume']);
  const next=await player.act(guild,owner.id,'skip');
  assert.equal(next.current.title,'Track iQlhqBomoXE');
  assert.deepEqual(sent.at(-1),{type:'load',id:'iQlhqBomoXE',seq:2});
  const stopped=await player.act(guild,guest.id,'stop');
  assert.equal(stopped.current,null);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent.at(-1).type,'stop');
});

test('embedding error before audio can select the same recording without waiting for another /play',async t=>{
  const {player,catalog}=fixture();
  const {guild,room,owner}=guildFixture();
  const dj=require('../src/music-dj');
  const host=dj.attach(guild.id,room.id,()=>{},()=>true);
  t.after(async()=>{host.close();await player.shutdown();});
  t.mock.method(require('../src/music-sources'),'youtubeMetadata',async()=>({title:'Track',artist:'Test'}));
  catalog.recording=async(guildId,actor,track)=>{
    assert.deepEqual([guildId,actor,track.title],[guild.id,owner.id,'Track']);
    return {source:'audius',title:'Track',artist:'Test'};
  };
  await player.act(guild,owner.id,'play',{input:'https://youtu.be/9y_Qf_0inKk'});
  host.receive(Buffer.from('error:1'),false);
  await waitFor([],()=>player.snapshot(guild.id).current?.source==='audius');
  assert.equal(player.snapshot(guild.id).queue.length,0);
});

test('A pasted link can start a server-side Archive track and preserves the video on a failed fallback',async t=>{
  const { player, audio, catalog }=fixture();
  const { guild, owner }=guildFixture();
  t.after(()=>player.shutdown());
  const videoId='u01aEH4QhbM';
  const metadata={title:'One',artist:'Artist'};
  const problem=Object.assign(new Error('login required'),{status:422,loginRequired:true,metadata,videoId});
  audio.resolve=async()=>{throw problem;};
  catalog.recording=async(server,user,track,settings,id)=>{
    assert.deepEqual([server,user,track,id],[guild.id,owner.id,metadata,videoId]);
    return {...metadata,source:'archive'};
  };
  const play=()=>player.act(guild,owner.id,'play',{input:'https://youtu.be/'+videoId+'?si=test'});
  const state=await play();
  assert.equal(state.current.source,'archive');
  await player.act(guild,owner.id,'stop');
  audio.open=async()=>{throw Object.assign(new Error('mirror offline'),{status:502});};
  await assert.rejects(play(),e=>e===problem);
});
