const { spawn } = require('node:child_process');
const voice = require('@discordjs/voice');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const ffmpeg = require('ffmpeg-static');
const { dbQuery } = require('./config');
const { recordError } = require('./telemetry');
const sources = require('./music-sources');
const catalog = require('./music-search');
const companion = require('./music-companion');
const dj = require('./music-dj');

// Only used to rate-limit a second source when a queued public stream expires.
const youtubeRequesters = new WeakMap();
const videoErrors = new WeakMap();
const liveInputs = new WeakMap();

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS nexabot_music_settings (
    guild_id TEXT PRIMARY KEY,
    config JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`;
const DEFAULTS = Object.freeze({
  volume: 100,
  alwaysOn: false,
  stayWhenEmpty: false,
  channelId: null,
  djRoleIds: [],
  requireSameVoice: true,
  sourceHosts: [],
  sourceLinks: {},
  panelChannelId: null,
  panelMessageId: null
});
const MAX_QUEUE = 50;
const MAX_WAITING = 12;
const MAX_HISTORY = 20;
const MAX_DECODERS = Math.max(2, Math.min(8, Number.parseInt(process.env.NEXA_MUSIC_MAX_DECODERS || '', 10) || 2));
const IDLE_TIMEOUT = 120_000;
const JOIN_TIMEOUT = 12_000;
const DECODE_TIMEOUT = 20_000;
const RECONNECT_DELAYS = [1000, 4000, 10_000, 30_000, 120_000];
const LOOPS = ['off', 'track', 'queue'];
const VIEW_ACTIONS = new Set(['queue', 'nowplaying']);
const sessions = new Map();
const operations = new Map();
const listeners = new Set();
let runningDecoders = 0;
let shuttingDown = false;

function failure(status, english, hungarian) {
  return Object.assign(new Error(english), { status, hungarian });
}

function discordId(value) {
  return typeof value === 'string' && /^\d{16,22}$/.test(value);
}

function safeId(value) {
  return discordId(value) ? value : null;
}

function readConfig(config = {}) {
  const values = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  const roles = Array.isArray(values.djRoleIds) ? values.djRoleIds.filter(discordId).slice(0, 15) : [];
  const volume = Number.isInteger(values.volume) && values.volume >= 0 && values.volume <= 200 ? values.volume : DEFAULTS.volume;
  const sourceHosts = Array.isArray(values.sourceHosts) ? values.sourceHosts : [];
  const sourceLinks = values.sourceLinks && typeof values.sourceLinks === 'object' && !Array.isArray(values.sourceLinks) ? values.sourceLinks : {};
  return {
    volume,
    secondaryVolume: Number.isInteger(values.secondaryVolume) && values.secondaryVolume >= 0 && values.secondaryVolume <= 200
      ? values.secondaryVolume : DEFAULTS.volume,
    alwaysOn: values.alwaysOn === true,
    stayWhenEmpty: values.stayWhenEmpty === true,
    channelId: safeId(values.channelId),
    djRoleIds: roles,
    requireSameVoice: values.requireSameVoice !== false,
    sourceHosts,
    sourceLinks,
    sourceTitles:values.sourceTitles && typeof values.sourceTitles==='object' ? values.sourceTitles : {},
    panelChannelId: safeId(values.panelChannelId),
    panelMessageId: safeId(values.panelMessageId)
  };
}

async function database(sql, params = []) {
  const result = await dbQuery(sql, params);
  if (!result) throw failure(503, 'Music settings are temporarily unavailable.', 'A zenei beállítások átmenetileg nem érhetők el.');
  return result;
}

async function getSettings(guildId) {
  const result = await database('SELECT config FROM nexabot_music_settings WHERE guild_id = $1', [guildId]);
  return readConfig(result.rows[0]?.config);
}

async function saveSettings(guildId, settings) {
  await database(
    'INSERT INTO nexabot_music_settings (guild_id, config) VALUES ($1, $2::jsonb) ' +
    'ON CONFLICT (guild_id) DO UPDATE SET config=EXCLUDED.config, updated_at=NOW()',
    [guildId, JSON.stringify(settings)]
  );
  for (const state of guildSessions(guildId)) state.settings = sessionSettings(settings, state.secondary);
  return settings;
}

function sessionSettings(settings, secondary) {
  // The persisted 24/7 reservation belongs to the primary account.
  return secondary ? { ...settings, volume: settings.secondaryVolume, channelId: null, alwaysOn: false, stayWhenEmpty: false } : settings;
}

function guildSessions(guildId) {
  return [sessions.get(guildId), sessions.get(guildId + ':second')].filter(Boolean);
}

function sessionChannel(state) {
  return state.voiceChannelId || (state.settings.alwaysOn ? state.settings.channelId : null);
}

function serialize(guildId, callback, userRequest = false) {
  if (shuttingDown) return Promise.reject(failure(503, 'The music service is restarting.', 'A zenelejátszó éppen újraindul.'));
  const previous = operations.get(guildId);
  if (userRequest && previous?.waiting >= MAX_WAITING) {
    return Promise.reject(failure(429, 'Too many music operations are pending.', 'Túl sok zenei művelet várakozik.'));
  }
  const slot = previous || { waiting: 0, tail: Promise.resolve() };
  slot.waiting++;
  const result = slot.tail.then(() => {
    if (shuttingDown) throw failure(503, 'The music service is restarting.', 'A zenelejátszó éppen újraindul.');
    return callback();
  });
  slot.tail = result.catch(() => undefined).finally(() => {
    slot.waiting--;
    if (!slot.waiting && operations.get(guildId) === slot) operations.delete(guildId);
  });
  operations.set(guildId, slot);
  return result;
}

function publicTrack(track) {
  if (!track) return null;
  let artworkUrl = null;
  try {
    const artwork = new URL(track.artworkUrl);
    if (artwork.protocol === 'https:' && !artwork.username && !artwork.password) artworkUrl = artwork.href;
  } catch {}
  return {
    title: typeof track.title === 'string' ? track.title.slice(0, 180) : 'Audio',
    artist: typeof track.artist === 'string' ? track.artist.slice(0, 160) : null,
    durationMs: Number.isFinite(track.durationMs) && track.durationMs >= 0 ? track.durationMs : null,
    artworkUrl,
    source: typeof track.source === 'string' ? track.source.slice(0, 30) : 'audio'
  };
}

function snapshot(guildId, channelId) {
  const states = guildSessions(guildId);
  const state = channelId ? states.find(item => sessionChannel(item) === channelId)
    : states.find(item => item.current) || states.find(item => item.connection) || states[0];
  return describe(guildId, state);
}

function activeRooms(guildId) {
  return guildSessions(guildId).filter(state => sessionChannel(state)).map(state => describe(guildId, state));
}

function describe(guildId, state) {
  const settings = state?.settings || DEFAULTS;
  const playerStatus = state?.player.state.status;
  const status = state?.error && !state.current ? 'error'
    : playerStatus === voice.AudioPlayerStatus.Playing ? 'playing'
      : [voice.AudioPlayerStatus.Paused, voice.AudioPlayerStatus.AutoPaused].includes(playerStatus) ? 'paused'
        : state?.connecting || state?.current ? 'connecting' : 'idle';
  return {
    guildId, status, current: publicTrack(state?.current), queue: state ? state.queue.map(publicTrack) : [],
    historyLength: state?.history.length || 0,
    elapsedMs: state?.resource?.playbackDuration || 0,
    volume: settings.volume, loop: state?.loop || 'off', channelId: state?.voiceChannelId || (settings.alwaysOn ? settings.channelId : null),
    connected: state?.connection?.state.status === voice.VoiceConnectionStatus.Ready,
    error: state?.error?.message || null, errorHu: state?.error?.hungarian || null,
    alwaysOn: settings.alwaysOn, stayWhenEmpty: settings.stayWhenEmpty
  };
}

function onChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(state) {
  if (!listeners.size || shuttingDown) return;
  const data = describe(state.guild.id, state);
  for (const listener of listeners) {
    Promise.resolve().then(() => listener(state.guild.id, data)).catch(() => undefined);
  }
}

function report(guildId, stage) {
  // Audio-provider errors can contain private or signed URLs.
  return Promise.resolve(recordError(new Error('Music ' + stage), { command: 'nexa_music', guildId })).catch(() => undefined);
}

function event(state, action) {
  serialize(state.guild.id, () => {
    if (sessions.get(state.key) === state) return action();
  }).catch(() => {
    if (!shuttingDown) void report(state.guild.id, 'event failed');
  });
}

function getSession(guild, config, secondary = false) {
  const key = secondary ? guild.id + ':second' : guild.id;
  const settings = sessionSettings(config, secondary);
  let state = sessions.get(key);
  if (state) {
    state.settings = settings;
    return state;
  }
  const player = voice.createAudioPlayer({ behaviors: { noSubscriber: voice.NoSubscriberBehavior.Pause } });
  state = {
    key, secondary, guild, settings, player, connection: null, voiceChannelId: null, connecting: false,
    resource: null, disposeSource: null, current: null, queue: [], history: [], loop: 'off', error: null,
    idleTimer: null, retryTimer: null, retryCount: 0
  };
  player.on('stateChange', (before, after) => {
    if (after.status === voice.AudioPlayerStatus.Idle && before.resource && before.resource === state.resource) {
      event(state, () => {
        if (state.resource === before.resource) return advance(state, 'natural');
      });
    } else if (before.status !== after.status) {
      changed(state);
    }
  });
  player.on('error', error => event(state, () => {
    if (state.resource && (!error.resource || state.resource === error.resource)) return trackFailed(state);
  }));
  sessions.set(key, state);
  return state;
}

async function freshMember(guild, actorId) {
  if (!guild || guild.available === false || !discordId(guild.id) || !discordId(actorId)) {
    throw failure(403, 'Use music on a Discord server you belong to.', 'A zenét olyan Discord-szerveren használhatod, amelynek a tagja vagy.');
  }
  const member = await guild.members.fetch({ user: actorId, force: true }).catch(error => {
    if (Number(error.code) === 10007) return null;
    throw error;
  });
  if (!member || member.user?.bot) {
    throw failure(403, 'You must be a member of this Discord server.', 'A zene vezérléséhez a Discord-szerver tagjának kell lenned.');
  }
  return member;
}

function manages(guild, member) {
  return guild.ownerId === member.id || Boolean(member.permissions?.has(PermissionFlagsBits.ManageGuild));
}

async function canManage(guild, actorId) {
  const member = await freshMember(guild, actorId);
  if (!manages(guild, member)) {
    throw failure(403, 'You need Manage Server for music settings.', 'A zenei beállításokhoz Szerver kezelése jogosultság kell.');
  }
  return member;
}

function canControl(guild, member, settings) {
  if (manages(guild, member) || !settings.djRoleIds.length || settings.djRoleIds.some(id => member.roles.cache.has(id))) return;
  throw failure(403, 'You need a configured DJ role to control the music.', 'A zene vezérléséhez a beállított DJ-rangok valamelyike kell.');
}

function actorVoice(guild, member) {
  return guild.voiceStates?.cache.get(member.id)?.channelId || member.voice?.channelId || null;
}

function checkSameVoice(guild, member, settings, targetId) {
  if (settings.requireSameVoice && (!targetId || actorVoice(guild, member) !== targetId)) {
    throw failure(403, 'Join the target voice channel to control the music.', 'A zene vezérléséhez csatlakozz a megfelelő hangcsatornához.');
  }
}

async function voiceChannel(guild, channelId, member, secondary = false) {
  if (!discordId(channelId)) {
    throw failure(400, 'Choose a voice channel first.', 'Előbb válassz hangcsatornát.');
  }
  const room = await guild.channels.fetch(channelId, { force: true }).catch(error => {
    if (Number(error.code) === 10003) return null;
    throw error;
  });
  if (room?.type !== ChannelType.GuildVoice || room.guildId !== guild.id) {
    throw failure(404, 'Choose a voice channel from this server.', 'Válassz hangcsatornát erről a Discord-szerverről.');
  }
  if (member && !room.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
    throw failure(403, 'You cannot access that voice channel.', 'Ehhez a hangcsatornához nincs hozzáférésed.');
  }
  const identity = secondary ? companion.guildFor(guild) : guild;
  if (!identity) throw secondUnavailable();
  const bot = await identity.members.fetchMe({ force: true });
  if (!room.permissionsFor(bot)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
    throw failure(403, 'NEXA needs View Channel, Connect and Speak in this voice channel.', 'A NEXA-nak Csatorna megtekintése, Csatlakozás és Beszéd jogosultság kell a hangcsatornában.');
  }
  return room;
}

function hasHumans(room) {
  return Boolean(room.members?.some(member => !member.user?.bot));
}

function cancelTimer(state, key) {
  clearTimeout(state[key]);
  state[key] = null;
}

function trackError() {
  return failure(502, 'The licensed audio source could not be played.', 'Az engedélyezett hangforrás nem játszható le.');
}

function connectionError() {
  return failure(503, 'NEXA could not establish the voice connection.', 'A NEXA nem tudott csatlakozni a hangcsatornához.');
}

function destroyConnection(state) {
  const connection = state.connection;
  state.connection = null;
  state.voiceChannelId = null;
  state.connecting = false;
  if (connection && connection.state.status !== voice.VoiceConnectionStatus.Destroyed) {
    try { connection.destroy(); } catch {}
  }
}

function haltTrack(state) {
  const dispose = state.disposeSource;
  state.resource = null;
  state.djStream = null;
  state.disposeSource = null;
  state.current = null;
  state.player.stop(true);
  if (dispose) dispose();
}

function discardIfQuiet(state) {
  if (!state.settings.alwaysOn && !state.connection && !state.current && !state.queue.length && !state.error) {
    sessions.delete(state.key);
  }
}

function scheduleIdle(state) {
  cancelTimer(state, 'idleTimer');
  if (!state.connection || state.current || state.queue.length || state.settings.alwaysOn) return;
  state.idleTimer = setTimeout(() => event(state, () => {
    state.idleTimer = null;
    if (state.current || state.queue.length || state.settings.alwaysOn) return;
    destroyConnection(state);
    changed(state);
    discardIfQuiet(state);
  }), IDLE_TIMEOUT);
  state.idleTimer.unref?.();
}

function resumeConfigured(state) {
  if (!state.settings.alwaysOn || !state.settings.channelId || state.manualLeave || state.connection || state.retryTimer || state.retryCount >= RECONNECT_DELAYS.length) return;
  const delay = RECONNECT_DELAYS[state.retryCount++];
  state.retryTimer = setTimeout(() => event(state, async () => {
    state.retryTimer = null;
    try {
      await reconnectConfigured(state);
    } catch (error) {
      state.error = error.status ? error : connectionError();
      changed(state);
      if (error.status !== 403 && error.status !== 404) resumeConfigured(state);
    }
  }), delay);
  state.retryTimer.unref?.();
}

function loseConnection(state, connection) {
  if (state.connection !== connection || shuttingDown) return;
  haltTrack(state);
  state.queue.length = 0;
  destroyConnection(state);
  state.error = connectionError();
  changed(state);
  void report(state.guild.id, 'voice disconnected');
  resumeConfigured(state);
}

async function connect(state, room) {
  if (state.connection?.state.status === voice.VoiceConnectionStatus.Ready && state.voiceChannelId === room.id) return;
  const identity = state.secondary ? companion.guildFor(state.guild) : state.guild;
  if (!identity) throw secondUnavailable();
  cancelTimer(state, 'idleTimer');
  cancelTimer(state, 'retryTimer');
  destroyConnection(state);
  state.connecting = true;
  state.voiceChannelId = room.id;
  state.error = null;
  changed(state);
  let connection;
  try {
    connection = voice.joinVoiceChannel({
      channelId: room.id, guildId: state.guild.id, adapterCreator: identity.voiceAdapterCreator,
      selfMute: false, selfDeaf: true, group: state.secondary ? 'nexa-music-second' : 'nexa-music'
    });
    state.connection = connection;
    state.voiceBotId = identity.client.user.id;
    connection.on(voice.VoiceConnectionStatus.Disconnected, () => event(state, () => {
      if (state.connection === connection && connection.state.status === voice.VoiceConnectionStatus.Disconnected) loseConnection(state, connection);
    }));
    connection.on(voice.VoiceConnectionStatus.Destroyed, () => event(state, () => loseConnection(state, connection)));
    connection.on('error', () => event(state, () => loseConnection(state, connection)));
    connection.subscribe(state.player);
    await voice.entersState(connection, voice.VoiceConnectionStatus.Ready, JOIN_TIMEOUT);
    state.connecting = false;
    state.retryCount = 0;
    state.error = null;
    changed(state);
    scheduleIdle(state);
  } catch {
    destroyConnection(state);
    state.error = connectionError();
    changed(state);
    void report(state.guild.id, 'voice join failed');
    throw state.error;
  }
}

async function reconnectConfigured(state) {
  const { getOwnerSettings } = require('./config');
  const owner = getOwnerSettings();
  if (owner.maintenance || (owner.blacklistedGuilds || []).includes(state.guild.id)) return;
  const settings = await getSettings(state.guild.id);
  state.settings = settings;
  if (!settings.alwaysOn || !settings.channelId || state.connection || state.manualLeave) return;
  const room = await voiceChannel(state.guild, settings.channelId);
  if (!settings.stayWhenEmpty && !hasHumans(room)) return;
  await connect(state, room);
}

function decodedMetadata(header) {
  const match = header.match(/^[ \t]+Duration:[ \t]+(\d{1,5}):([0-5]\d):([0-5]\d(?:\.\d{1,3})?),/m);
  const durationMs = match
    ? Math.round((Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000)
    : null;
  const tags = {};
  for (const match of header.matchAll(/^[ \t]{3,}(title|artist)[ \t]*:[ \t]*([^\r\n]+)/gim)) {
    const name = match[1].toLowerCase();
    if (tags[name]) continue;
    tags[name] = match[2].replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, 160);
  }
  return { ...tags, durationMs };
}

function openDecoder(input, onFailure, onMetadata, isFile, live) {
  const args = [
    '-nostdin', '-hide_banner', '-nostats', '-loglevel', 'info',
    '-probesize', live ? '32768' : '2000000', '-analyzeduration', live ? '150000' : '5000000', '-threads', '1',
    ...(live ? ['-f','webm'] : []),
    '-protocol_whitelist', 'pipe', '-format_whitelist', 'mp3,ogg,wav,flac,aac,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2',
    '-i', 'pipe:0', '-map', '0:a:0', '-vn', '-sn', '-dn',
    ...(isFile ? ['-t','1800'] : []),
    '-threads', '1', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'
  ];
  const child = spawn(ffmpeg || 'ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let disposed = false;
  let failed = false;
  const fail = () => {
    if (disposed || failed) return;
    failed = true;
    onFailure();
  };
  const timer = setTimeout(fail, DECODE_TIMEOUT);
  timer.unref?.();
  child.stdout.once('data', () => clearTimeout(timer));
  if (live) {
    // Recorder frames also arrive for muted tabs. Acknowledge actual PCM once,
    // with no retained samples, rather than reporting sound on socket open.
    const detect = chunk => {
      for (let i=0;i+1<chunk.length;i+=8) {
        if (Math.abs(chunk.readInt16LE(i)) < 40 && (i+3>=chunk.length || Math.abs(chunk.readInt16LE(i+2)) < 40)) continue;
        child.stdout.off('data',detect);
        input.emit('audible');
        return;
      }
    };
    child.stdout.on('data',detect);
  }
  child.stdout.on('error', fail);
  let header = '';
  let headerDone = false;
  const metadataLimit = 12_288;
  child.stderr?.on('data', chunk => {
    if (headerDone || disposed) return;
    header += chunk.toString('utf8').slice(0, metadataLimit - header.length);
    // Inspect only the input report before FFmpeg describes its PCM output.
    const output = header.indexOf('\nOutput #');
    if (output === -1 && header.length < metadataLimit) return;
    headerDone = true;
    const metadata = decodedMetadata(output === -1 ? header : header.slice(0, output));
    header = '';
    onMetadata(metadata);
  });
  child.stderr?.on('error', () => undefined);
  child.on('error', fail);
  child.on('close', code => {
    clearTimeout(timer);
    if (code !== 0) fail();
  });
  input.on('error', fail);
  child.stdin.on('error', error => {
    if (error.code !== 'EPIPE') fail();
  });
  input.pipe(child.stdin);
  return {
    output: child.stdout,
    stop() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      input.unpipe(child.stdin);
      input.destroy();
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr?.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  };
}

async function startTrack(state, track) {
  if (runningDecoders >= MAX_DECODERS) {
    throw failure(503, 'The music service is at capacity. Try again shortly.', 'A zenelejátszó megtelt. Próbáld újra rövidesen.');
  }
  runningDecoders++;
  cancelTimer(state, 'idleTimer');
  let stream;
  let decoder;
  let resource;
  let released = false;
  const dispose = () => {
    if (released) return;
    released = true;
    runningDecoders--;
    if (decoder) decoder.stop();
    else stream?.destroy();
  };
  try {
    const opened=Date.now();
    const live = liveInputs.has(track);
    const hosted = track.source==='dj';
    try {
      stream = hosted ? dj.open(track,state.guild.id,state.voiceChannelId)
        : live ? liveInputs.get(track).stream : await sources.open(track,state.settings);
    }
    catch (error) {
      if (shuttingDown) throw error;
      if (error.status === 422 && youtubeRequesters.has(track) && alternativeQuery(error)) {
        // The player response can succeed but its temporary audio URL can
        // expire before the queue reaches this track. Never pick a loose match.
        const match = await catalog.recording(state.guild.id, youtubeRequesters.get(track), track, state.settings, error.videoId).catch(() => null);
        if (!match || shuttingDown) throw error;
        if (error.videoId) videoErrors.set(match,error);
        track = match;
      } else if (track.source !== 'audius' || ![502,504].includes(error.status) || Date.now()-opened > 4000) {
        throw error;
      }
      stream = await sources.open(track, state.settings);
    }
    if (shuttingDown) throw connectionError();
    decoder = openDecoder(stream, () => event(state, () => {
      if (resource && state.resource === resource) return trackFailed(state);
    }), metadata => {
      if (!resource || state.resource !== resource || state.current !== track) return;
      if (metadata.durationMs !== null && track.durationMs == null) track.durationMs = metadata.durationMs;
      if (track.source === 'direct' || track.source === 'upload') {
        if (metadata.title) track.title = metadata.title;
        if (metadata.artist && !track.artist) track.artist = metadata.artist;
      }
      changed(state);
    }, track.source==='local' || track.source==='upload', live || hosted);
    if (hosted) {
      state.djStream=stream;
      stream.once('close',()=>{
        if (state.djStream===stream && stream.readableEnded) state.djStream=null;
        if (!stream.readableEnded) event(state,()=>{
          if (resource && state.resource===resource) return trackFailed(state);
        });
      });
    }
    if (live) stream.once('close', () => event(state, () => {
      if (state.current === track) return advance(state,'skip');
    }));
    resource = voice.createAudioResource(decoder.output, { inputType: voice.StreamType.Raw, inlineVolume: true });
    resource.volume.setVolume(state.settings.volume / 100);
    state.resource = resource;
    state.current = track;
    state.disposeSource = dispose;
    state.error = null;
    state.player.play(resource);
  } catch (error) {
    if (state.resource && state.resource === resource) haltTrack(state);
    else dispose();
    // If a substitute cannot start, retain the original video's listening options.
    if (videoErrors.has(track) && !shuttingDown) throw videoErrors.get(track);
    throw error?.status ? error : trackError();
  }
}

function remember(state, track) {
  if (!track || liveInputs.has(track) || track.source==='local' || track.source==='upload') return;
  state.history.push(track);
  if (state.history.length > MAX_HISTORY) state.history.shift();
}

async function playQueued(state) {
  state.queue=state.queue.filter(track=>track.source!=='dj' || dj.isCurrent(track));
  let failed;
  for (let attempts = 0; state.queue.length && attempts < 3; attempts++) {
    const next = state.queue[0];
    try {
      await startTrack(state, next);
      state.queue.shift();
      return;
    } catch (error) {
      failed = error.status ? error : trackError();
      // A temporarily exhausted decoder pool should not discard licensed tracks.
      if (runningDecoders >= MAX_DECODERS && error.status === 503) break;
      state.queue.shift();
      void report(state.guild.id, 'source failed');
    }
  }
  if (failed) throw failed;
}

async function advance(state, reason) {
  const previous = state.current;
  haltTrack(state);
  if (reason !== 'failure') {
    remember(state, previous);
    if (previous && !liveInputs.has(previous) && reason === 'natural' && state.loop === 'track') state.queue.unshift(previous);
    if (previous && !liveInputs.has(previous) && reason === 'natural' && state.loop === 'queue' && state.queue.length < MAX_QUEUE) state.queue.push(previous);
  }
  try {
    if (state.connection?.state.status === voice.VoiceConnectionStatus.Ready) await playQueued(state);
  } catch (error) {
    state.error = error.status ? error : trackError();
  }
  if (!state.current) scheduleIdle(state);
  changed(state);
}

async function trackFailed(state) {
  const track=state.current;
  if (state.djStream?.embedFailed && !state.djStream.heard && dj.isCurrent(track)) {
    // Embedded playback was refused before any sound. Only fall back to
    // this video's server mapping or an exact artist + title match.
    const page='https://www.youtube.com/watch?v='+dj.video(track);
    const alternate=await (state.settings.sourceLinks?.[page]
      ? sources.resolve(page,state.settings,{playback:true})
      : catalog.recording(state.guild.id,youtubeRequesters.get(track),track,state.settings,dj.video(track))).catch(()=>null);
    if (alternate && !shuttingDown && dj.isCurrent(track)) {
      haltTrack(state);
      try {
        await startTrack(state,alternate);
        changed(state);
        return;
      } catch {}
    }
  }
  void report(state.guild.id, 'decoder failed');
  state.error = trackError();
  await advance(state, 'failure');
}

function checkGlobalPolicy(guild, member) {
  const { getOwnerSettings, isOwnerUser } = require('./config');
  if (isOwnerUser?.(member.id)) return;
  const settings = getOwnerSettings();
  if (settings.maintenance) {
    throw failure(503, 'NEXA is under maintenance.', 'A NEXA karbantartás alatt áll.');
  }
  if ((settings.blacklistedGuilds || []).includes(guild.id) || (settings.blacklistedUsers || []).includes(member.id)) {
    throw failure(403, 'NEXA is disabled for this account or server.', 'A NEXA le van tiltva ennél a fióknál vagy ezen a szerveren.');
  }
}

async function commandPolicy(guild, member, action) {
  const { commandAccess } = require('./platform-moderation');
  const context = { guild, guildId: guild.id, user: member.user, commandName: 'music' };
  await commandAccess(context);
  if (!['settings', 'toggle', 'previous'].includes(action)) {
    await commandAccess({ ...context, commandName: action });
  }
}

function settingBoolean(value, current) {
  if (value === undefined) return current;
  if (typeof value !== 'boolean') {
    throw failure(400, 'Choose an enabled or disabled setting.', 'Válassz bekapcsolt vagy kikapcsolt beállítást.');
  }
  return value;
}

async function editSettings(state, member, input) {
  const { guild } = state;
  if (!manages(guild, member)) {
    throw failure(403, 'You need Manage Server for music settings.', 'A zenei beállításokhoz Szerver kezelése jogosultság kell.');
  }
  const settings = { ...state.settings };
  if (input.djRoleIds !== undefined) {
    if (!Array.isArray(input.djRoleIds) || input.djRoleIds.length > 15 || input.djRoleIds.some(id => !discordId(id) || id === guild.id)) {
      throw failure(400, 'Choose up to 15 DJ roles from this server.', 'Legfeljebb 15 DJ-rangot választhatsz erről a szerverről.');
    }
    const roles = await guild.roles.fetch();
    if (input.djRoleIds.some(id => !roles.has(id))) {
      throw failure(400, 'Choose only roles from this Discord server.', 'Csak ezen a Discord-szerveren lévő rangokat válassz.');
    }
    settings.djRoleIds = [...new Set(input.djRoleIds)];
  }
  settings.requireSameVoice = settingBoolean(input.requireSameVoice, settings.requireSameVoice);
  if (input.sourceHosts !== undefined || input.sourceLinks !== undefined) {
    const sourceConfig = sources.sanitizeSourceSettings(input.sourceHosts ?? settings.sourceHosts, input.sourceLinks ?? settings.sourceLinks, input.sourceTitles ?? settings.sourceTitles);
    Object.assign(settings, sourceConfig);
  }
  if (input.panelChannelId !== undefined || input.panelMessageId !== undefined) {
    if (input.panelChannelId === null && input.panelMessageId === null) {
      settings.panelChannelId = null;
      settings.panelMessageId = null;
    } else {
      if (!discordId(input.panelChannelId) || !discordId(input.panelMessageId)) {
        throw failure(400, 'Choose a text channel and its music panel.', 'Válassz szöveges csatornát és hozzá tartozó zenepanelt.');
      }
      const room = await guild.channels.fetch(input.panelChannelId, { force: true });
      if (room?.type !== ChannelType.GuildText || room.guildId !== guild.id ||
          !room.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)) {
        throw failure(403, 'Choose a text channel you can access on this server.', 'Válassz elérhető szöveges csatornát ezen a szerveren.');
      }
      settings.panelChannelId = input.panelChannelId;
      settings.panelMessageId = input.panelMessageId;
    }
  }
  state.settings = await saveSettings(guild.id, settings);
}

async function configureAlwaysOn(state, member, input) {
  const { guild, settings } = state;
  if (member.id !== guild.ownerId) {
    throw failure(403, 'Only the Discord server owner can change 24/7 mode.', 'A 24/7 módot csak a Discord-szerver tulajdonosa módosíthatja.');
  }
  const enabled = settingBoolean(input.enabled, !settings.alwaysOn);
  const channelId = input.channelId ?? settings.channelId ?? state.voiceChannelId ?? actorVoice(guild, member);
  const next = { ...settings, alwaysOn: enabled, stayWhenEmpty: settingBoolean(input.stayWhenEmpty, settings.stayWhenEmpty) };
  let room;
  if (enabled) {
    if (sessions.get(guild.id + ':second')?.voiceChannelId === channelId) {
      throw failure(409, 'Disconnect the second player first.', 'Előbb léptesd ki a második lejátszót ebből a csatornából.');
    }
    room = await voiceChannel(guild, channelId, member);
    if (state.current && state.voiceChannelId !== room.id) {
      throw failure(409, 'Stop the current track before switching the 24/7 channel.', 'A 24/7 hangcsatorna váltása előtt állítsd le az aktuális zenét.');
    }
    next.channelId = room.id;
  }
  state.settings = await saveSettings(guild.id, next);
  state.manualLeave = false;
  state.retryCount = 0;
  state.error = null;
  cancelTimer(state, 'retryTimer');
  if (!enabled) {
    scheduleIdle(state);
    return;
  }
  if (!next.stayWhenEmpty && !hasHumans(room)) {
    haltTrack(state);
    state.queue.length = 0;
    destroyConnection(state);
    return;
  }
  try {
    await connect(state, room);
  } catch (error) {
    resumeConfigured(state);
    throw error;
  }
}

async function playbackRoom(state, member, requestedId) {
  const { guild, settings } = state;
  const chosen = requestedId || (settings.alwaysOn ? settings.channelId : null) || actorVoice(guild, member) || state.voiceChannelId;
  checkSameVoice(guild, member, settings, chosen);
  if ((settings.alwaysOn && settings.channelId !== chosen) || (state.current && state.voiceChannelId !== chosen)) {
    throw failure(409, 'Music is assigned to another voice channel.', 'A zenelejátszó egy másik hangcsatornához tartozik.');
  }
  const room = await voiceChannel(guild, chosen, member, state.secondary);
  if (settings.alwaysOn && !settings.stayWhenEmpty && !hasHumans(room)) {
    throw failure(409, 'Join the configured voice channel before starting music.', 'A zene indítása előtt csatlakozz a beállított hangcsatornához.');
  }
  return room;
}

async function addTrack(state, member, input) {
  if (state.queue.length >= MAX_QUEUE) {
    throw failure(409, 'The music queue is full (50 tracks).', 'A várólista megtelt (50 szám).');
  }
  const room = await playbackRoom(state, member, input.channelId);
  if (!state.current && runningDecoders >= MAX_DECODERS) {
    throw failure(503, 'The music service is at capacity. Try again shortly.', 'A zenelejátszó megtelt. Próbáld újra rövidesen.');
  }
  let track = input.track;
  if (input.live) {
    if (state.current || state.queue.length) {
      throw failure(409, 'Wait for the player to become idle.', 'Várd meg, amíg a lejátszó szabaddá válik.');
    }
    if (actorVoice(state.guild,member) !== room.id || member.voice?.serverMute || member.voice?.suppress ||
        !room.permissionsFor(member)?.has(PermissionFlagsBits.Speak)) {
      throw failure(403,'Join a voice channel where you can speak.','Olyan hangcsatornába lépj, ahol beszélhetsz.');
    }
    if (input.live.destroyed) throw connectionError();
    track = { title:'NEXA Live', source:'tab', durationMs:null };
    liveInputs.set(track,{stream:input.live,actor:member.id});
  } else if (input.audio) track = sources.localAudio(input.audio);
  else if (input.file) track = sources.upload(input.file);
  if (!track && actorVoice(state.guild,member)===room.id) {
    const link=require('./music-youtube').youtubeLink(input.input);
    if (link) track=await dj.request(state.guild.id,room.id,link.slice(-11));
  }
  if (!track) {
    try { track = await sources.resolve(input.input, state.settings, { playback: true }); }
    catch (error) {
      if (error.status !== 422 || !alternativeQuery(error)) throw error;
      track = await catalog.recording(state.guild.id, member.id, error.metadata, state.settings, error.videoId).catch(() => null);
      if (!track) throw error;
      if (error.videoId) videoErrors.set(track,error);
    }
  }
  if ((track.source === 'youtube' && !track.url) || track.source==='dj') youtubeRequesters.set(track, member.id);
  state.manualLeave = false;
  await connect(state, room);
  if (input.live && (input.live.destroyed || actorVoice(state.guild,member) !== room.id)) {
    scheduleIdle(state);
    throw connectionError();
  }
  if (track.source==='local') {
    // All reservations happen synchronously after joining, across both players.
    let bytes = sources.localSize(track);
    for (const room of sessions.values()) {
      bytes += sources.localSize(room.current);
      for (const queued of room.queue) bytes += sources.localSize(queued);
    }
    if (bytes > 36 * 1024 * 1024) throw failure(429,'Local audio queue is full. Try again after a track ends.',
      'A hangfájlok várólistája megtelt. Próbáld újra egy szám végén.');
  }
  state.queue.push(track);
  if (!state.current) {
    try {
      await playQueued(state);
    } catch (error) {
      state.error = error;
      scheduleIdle(state);
      throw error;
    }
  }
}

function validateVolume(value) {
  if (!Number.isInteger(value) || value < 0 || value > 200) {
    throw failure(400, 'Choose a volume from 0 to 200.', 'A hangerő 0 és 200 közötti egész szám lehet.');
  }
  return value;
}

function trackRequired(state) {
  if (!state.current) throw failure(409, 'There is no current track.', 'Jelenleg nincs lejátszott zene.');
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [items[index], items[other]] = [items[other], items[index]];
  }
}

async function runControl(state, action, input, config) {
  const { guild, player } = state;
  if (liveInputs.has(state.current) && ['pause','resume','toggle','previous'].includes(action)) {
    throw failure(409,'Pause in the shared tab or stop sharing.','A megosztott lapon szüneteltess, vagy állítsd le a megosztást.');
  }
  switch (action) {
    case 'pause':
      trackRequired(state);
      player.pause();
      state.djStream?.emit('pausePlayer',true);
      break;
    case 'resume':
      trackRequired(state);
      player.unpause();
      state.djStream?.emit('pausePlayer',false);
      break;
    case 'toggle':
      trackRequired(state);
      if ([voice.AudioPlayerStatus.Paused, voice.AudioPlayerStatus.AutoPaused].includes(player.state.status)) player.unpause();
      else player.pause();
      state.djStream?.emit('pausePlayer',player.state.status===voice.AudioPlayerStatus.Paused);
      break;
    case 'skip':
      if (!state.current && !state.queue.length) trackRequired(state);
      await advance(state, 'skip');
      break;
    case 'previous': {
      if (!state.history.length) throw failure(409, 'No previous track is available.', 'Nincs korábbi zeneszám.');
      if (state.queue.length >= MAX_QUEUE) throw failure(409, 'Make space in the queue first.', 'Előbb szabadíts fel helyet a várólistában.');
      if (!state.connection) throw connectionError();
      const last = state.history.pop();
      if (state.current) state.queue.unshift(state.current);
      haltTrack(state);
      try {
        await startTrack(state, last);
      } catch (error) {
        state.history.push(last);
        state.error = error;
        if (state.queue.length) await playQueued(state).catch(()=>null);
        if (!state.current) scheduleIdle(state);
        throw error;
      }
      break;
    }
    case 'stop':
      haltTrack(state);
      state.queue.length = 0;
      state.error = null;
      scheduleIdle(state);
      break;
    case 'volume': {
      const volume = validateVolume([10,-10].includes(input.delta)
        ? Math.max(0,Math.min(200,state.settings.volume+input.delta)) : input.value);
      await saveSettings(guild.id, { ...config, [state.secondary ? 'secondaryVolume' : 'volume']: volume });
      state.resource?.volume.setVolume(volume / 100);
      break;
    }
    case 'loop':
      if (input.value !== undefined && !LOOPS.includes(input.value)) {
        throw failure(400, 'Choose off, track or queue repeat.', 'Válassz kikapcsolt, szám- vagy várólista-ismétlést.');
      }
      state.loop = input.value ?? LOOPS[(LOOPS.indexOf(state.loop) + 1) % LOOPS.length];
      break;
    case 'shuffle':
      shuffle(state.queue);
      break;
    case 'remove':
      if (!Number.isInteger(input.position) || input.position < 1 || input.position > state.queue.length) {
        throw failure(400, 'Choose a valid queue position.', 'Válassz egy létező sorszámot a várólistából.');
      }
      state.queue.splice(input.position - 1, 1);
      scheduleIdle(state);
      break;
    case 'clearqueue':
      state.queue.length = 0;
      scheduleIdle(state);
      break;
    case 'leave':
      state.manualLeave = true;
      state.error = null;
      cancelTimer(state, 'retryTimer');
      cancelTimer(state, 'idleTimer');
      haltTrack(state);
      state.queue.length = 0;
      destroyConnection(state);
      break;
    default:
      throw failure(400, 'Unknown music action.', 'Ismeretlen zenei művelet.');
  }
}

function secondUnavailable() {
  return failure(409, 'The first player is busy. Invite and configure the second NEXA bot for simultaneous voice channels.',
    'Az első lejátszó foglalt. Két hangcsatornához állítsd be és hívd meg a második NEXA botot.');
}

function playerSlot(guild, member, settings, action, channelId) {
  if (action === 'settings' || action === '247') return 0;
  const target = channelId || actorVoice(guild, member);
  const primary = sessions.get(guild.id);
  const secondary = sessions.get(guild.id + ':second');
  if (target && secondary?.voiceChannelId === target) return 1;
  const reserved = primary?.voiceChannelId || (settings.alwaysOn ? settings.channelId : null);
  if (action !== 'play' && action !== 'join') {
    if (!target && !reserved && secondary?.connection) return 1;
    if (target && reserved && reserved !== target && (settings.requireSameVoice || channelId || secondary?.connection)) {
      throw failure(409, 'No player in this channel. Use /play to start music.', 'Ebben a hangcsatornában nincs lejátszó. Indíts zenét a /play paranccsal.');
    }
    return 0;
  }
  checkSameVoice(guild, member, settings, target);
  if (!reserved || !target || reserved === target) return 0;
  if (!settings.alwaysOn && !primary.current && !primary.queue.length && !hasHumans(guild.channels.cache.get(reserved) || {})) {
    return 0;
  }
  if (secondary?.connection) return -1;
  return 1;
}

function chooseSession(guild, member, settings, action, channelId) {
  const slot = playerSlot(guild, member, settings, action, channelId);
  if (slot < 0) throw failure(409, 'Both music players are busy.', 'Mindkét lejátszó foglalt. Lépj be az egyik aktív hangcsatornába.');
  return getSession(guild, settings, slot === 1);
}

// Resolve exactly the slot that /play would use, without allocating a session,
// joining voice or exposing a queue, private room ID or track metadata.
async function inspectPlayer(guild, member, room, control) {
  const settings = await getSettings(guild.id);
  if (control) {
    try { await commandPolicy(guild, member, 'play'); }
    catch (error) { if (error.status === 403) return { issue: 'policy' }; throw error; }
    try { canControl(guild, member, settings); }
    catch (error) { if (error.status === 403) return { issue: 'dj' }; throw error; }
  }
  const slot = playerSlot(guild, member, settings, 'play', room.id);
  if (slot < 0) return { issue: 'busy' };
  const bot = (slot ? companion.guildFor(guild) : guild)?.members.me;
  if (!bot) return { issue: slot ? 'second' : 'unavailable' };
  const player = snapshot(guild.id, room.id);
  return { bot, connected: player.connected, status: player.status,
    volume: player.channelId ? player.volume : sessionSettings(settings, slot === 1).volume };
}

async function authorize(guild, actorId, action) {
  const member = await freshMember(guild, actorId);
  checkGlobalPolicy(guild, member);
  await commandPolicy(guild, member, action);
  const settings = await getSettings(guild.id);
  canControl(guild, member, settings);
  return { member, settings };
}

async function search(guild, actorId, query, { channelId, plainMessage = false, videoFallback = false } = {}) {
  const { member, settings } = await authorize(guild, actorId, 'play');
  const target = channelId || actorVoice(guild, member);
  if (target || plainMessage) checkSameVoice(guild, member, settings, target);
  const tracks = await catalog.find(guild.id, actorId, query, plainMessage, settings, videoFallback);
  return tracks && catalog.offer(guild.id, actorId, target, tracks);
}

function alternativeQuery(error) {
  if (error?.status!==422 || !error.metadata?.title || /^(YouTube|Spotify) · /.test(error.metadata.title)) return null;
  const title=error.metadata.title.replace(/[\[(](?:official\s+)?(?:(?:music|lyric|lyrics)\s+)?(?:video|audio|lyrics|visualizer|klip)[\])]/giu,' ').replace(/\s+/g,' ').trim();
  const artist=error.metadata.artist?.replace(/\s*-\s*Topic$/i,'').trim();
  const term=artist && !title.toLowerCase().includes(artist.toLowerCase()) && !title.includes(' - ') ? artist+' '+title : title;
  const cleaned=term.replace(/\s+[|｜]\s+/g,' ').replace(/\s+[-–—]\s+/g,' ').replace(/\s+/g,' ').trim();
  return title.length>=2 && cleaned.length<=200 && !catalog.isLink(cleaned) ? cleaned : null;
}

async function act(guild, actorId, action, input = {}) {
  if (!guild || !discordId(guild.id)) {
    throw failure(403, 'Use music on a Discord server you belong to.', 'A zenét olyan Discord-szerveren használhatod, amelynek a tagja vagy.');
  }
  if (action === 'play' && input.input) {
    const video = require('./music-youtube').youtubeLink(input.input);
    if (video) input = { ...input, input: video };
  }
  // Keep Gemini and catalog latency out of the guild lock. Recheck access
  // and the selected room before committing any change to playback.
  if (action === 'play' && !input.choice && input.input && !catalog.isLink(input.input)) {
    const results = await search(guild, actorId, input.input, { channelId: input.channelId });
    input = { choice: results[0].id };
  }
  return serialize(guild.id, async () => {
    const { member, settings } = await authorize(guild, actorId, action);
    const selection = action === 'play' && input.choice ? catalog.claim(input.choice, guild.id, actorId) : null;
    const channelId = selection?.channelId || input.channelId;
    const state = chooseSession(guild, member, settings, action, channelId);
    try {
      const currentRoom=sessionChannel(state);
      if (currentRoom && !['play','join','settings','247'].includes(action)) {
        const channel=guild.channels.cache.get(currentRoom);
        if (!channel || channel.guildId!==guild.id || !channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect])) {
          throw failure(403,'This voice channel is not available to you.','Ehhez a hangcsatornához nincs hozzáférésed.');
        }
      }
      if (action==='previous' || action==='toggle') {
        const paused=[voice.AudioPlayerStatus.Paused,voice.AudioPlayerStatus.AutoPaused].includes(state.player.state.status);
        await require('./platform-moderation').commandAccess({guild,guildId:guild.id,user:member.user,
          commandName:action==='previous'?'skip':paused?'resume':'pause'});
      }
      if (action === 'settings') await editSettings(state, member, input);
      else if (action === '247') await configureAlwaysOn(state, member, input);
      else if (action === 'play') await addTrack(state, member, { channelId, track: selection?.track, input: input.input, file: input.file, audio: input.audio, live: input.live });
      else if (action === 'join') {
        const room = await playbackRoom(state, member, input.channelId);
        state.manualLeave = false;
        await connect(state, room);
      } else if (!VIEW_ACTIONS.has(action)) {
        checkSameVoice(guild, member, settings, sessionChannel(state) || actorVoice(guild, member));
        await runControl(state, action, input, settings);
      }
    } finally {
      if (!VIEW_ACTIONS.has(action)) changed(state);
      discardIfQuiet(state);
    }
    return describe(guild.id, state);
  }, true);
}

function stopWhenVacant(state, channelId) {
  cancelTimer(state, 'idleTimer');
  state.idleTimer = setTimeout(() => event(state, () => {
    state.idleTimer = null;
    const room = state.guild.channels.cache.get(channelId);
    if (state.settings.alwaysOn || state.voiceChannelId !== channelId || hasHumans(room || {})) return;
    haltTrack(state);
    state.queue.length = 0;
    destroyConnection(state);
    changed(state);
    discardIfQuiet(state);
  }), IDLE_TIMEOUT);
  state.idleTimer.unref?.();
}

function handleVoiceState(before, after) {
  if (before.channelId === after.channelId) return;
  for (const state of guildSessions(after.guild.id)) handleRoomChange(state, before, after);
}

function handleRoomChange(state, before, after) {
  const live = liveInputs.get(state.current);
  if (live && after.id === live.actor && after.channelId !== state.voiceChannelId) live.stream.destroy();
  if (after.id === state.voiceBotId && before.channelId === state.voiceChannelId && after.channelId !== state.voiceChannelId && state.connection) {
    const connection = state.connection;
    event(state, () => loseConnection(state, connection));
    return;
  }
  if (after.member?.user.bot) return;
  if (!state.settings.alwaysOn) {
    const channelId = state.voiceChannelId;
    if (channelId && (before.channelId === channelId || after.channelId === channelId)) event(state, () => {
      if (state.settings.alwaysOn || state.voiceChannelId !== channelId) return;
      const room = state.guild.channels.cache.get(channelId) || before.channel || after.channel;
      if (hasHumans(room || {})) scheduleIdle(state);
      else stopWhenVacant(state, channelId);
    });
    return;
  }
  if (state.settings.stayWhenEmpty) return;
  const configured = state.settings.channelId;
  if (before.channelId !== configured && after.channelId !== configured) return;
  event(state, async () => {
    if (state.settings.channelId !== configured || !state.settings.alwaysOn || state.settings.stayWhenEmpty) return;
    if (after.channelId === configured) {
      state.manualLeave = false;
      state.retryCount = 0;
      resumeConfigured(state);
    } else if (!hasHumans(state.guild.channels.cache.get(configured) || before.channel || {})) {
      cancelTimer(state, 'retryTimer');
      haltTrack(state);
      state.queue.length = 0;
      destroyConnection(state);
      changed(state);
    }
  });
}

// Optional deployment check, off by default. Use the actual source and
// decoder without touching a guild, creating a voice connection or saving audio.
async function checkPublicAudio(setting) {
  const match = /^([\w-]{11})@(\d{10})$/.exec(setting || '');
  if (!match) return;
  const age = Date.now() - Number(match[2]) * 1000;
  if (age < 0 || age > 15 * 60_000 || shuttingDown) return;
  let stage = 'lookup';
  let input;
  let decoder;
  try {
    const track = await sources.resolve('https://www.youtube.com/watch?v='+match[1], {}, { playback:true });
    stage = 'stream';
    input = await sources.open(track);
    if (runningDecoders >= MAX_DECODERS || shuttingDown) return 'busy';
    stage = 'decoder';
    let finish;
    const result = new Promise(resolve => { finish = resolve; });
    decoder = openDecoder(input, () => finish('decode-error'), () => {}, false, false);
    runningDecoders++;
    let samples = 0, audible = 0;
    decoder.output.on('data', chunk => {
      for (let i=0; i+1<chunk.length; i+=2) {
        samples++;
        if (Math.abs(chunk.readInt16LE(i)) > 40) audible++;
      }
      if (samples >= 24000 && audible >= 2400) finish('decoded-audio');
      else if (samples >= 8 * 96000) finish('silent');
    });
    decoder.output.once('end', () => finish('insufficient-audio'));
    const timer = setTimeout(() => finish('decode-timeout'), 12000);
    try { return await result; } finally { clearTimeout(timer); }
  } catch {
    return stage+'-failed';
  } finally {
    if (decoder) {
      runningDecoders--;
      decoder.stop();
    } else input?.destroy();
  }
}

let checkedSource = false;
async function restore(client) {
  shuttingDown = false;
  if (!checkedSource && process.env.NEXA_MUSIC_PROBE) {
    checkedSource = true;
    void checkPublicAudio(process.env.NEXA_MUSIC_PROBE).then(result => {
      if (result) console.info('NEXA MUSIC check · '+result);
    }).catch(() => console.warn('NEXA MUSIC check · failed'));
  }
  void companion.start(client).catch(() => console.warn('NEXA Music second client could not start.'));
  const data = await database("SELECT guild_id, config FROM nexabot_music_settings WHERE config->>'alwaysOn' = 'true'");
  for (const { guild_id: guildId, config } of data.rows) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild || guild.available === false) continue;
    const state = getSession(guild, readConfig(config));
    resumeConfigured(state);
  }
}

async function shutdown() {
  shuttingDown = true;
  const close = state => {
    cancelTimer(state, 'idleTimer');
    cancelTimer(state, 'retryTimer');
    haltTrack(state);
    state.queue.length = 0;
    destroyConnection(state);
  };
  for (const state of sessions.values()) close(state);
  await Promise.allSettled([...operations.values()].map(item => item.tail));
  for (const state of sessions.values()) close(state);
  sessions.clear();
  await companion.stop();
}

module.exports = { SCHEMA, checkPublicAudio, alternativeQuery, inspectPlayer, snapshot, activeRooms, getSettings, search, act, restore, shutdown, onChange, canManage, handleVoiceState };
