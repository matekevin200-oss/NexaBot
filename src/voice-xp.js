const { ChannelType, Events } = require('discord.js');
const { getGuildConfig, moduleEnabled } = require('./config');
const { handleVoiceXp } = require('./community');
const { recordError } = require('./telemetry');

function voiceExclusion(guild, state, rules) {
  if (!state?.channel || state.channel.type !== ChannelType.GuildVoice) return 'room';
  if (state.channel.id === guild.afkChannelId) return 'afk';
  if (!state.member?.user || state.member.user.bot) return 'member';
  if (state.deaf || state.serverDeaf || state.selfDeaf) return 'deaf';
  if (rules.ignoreMuted && (state.mute || state.selfMute || state.serverMute)) return 'mute';
  return null;
}

function eligibleMembers(guild, rules) {
  const rooms = new Map(), eligible = new Map();
  for (const state of guild.voiceStates.cache.values()) {
    const { channel, member } = state;
    if (voiceExclusion(guild, state, rules)) continue;
    if (!rooms.has(channel.id)) rooms.set(channel.id, []);
    rooms.get(channel.id).push({ member, channel, streaming: Boolean(state.streaming), rules });
  }
  for (const people of rooms.values()) {
    if (people.length < rules.minMembers) continue;
    for (const person of people) eligible.set(person.member.id, person);
  }
  return eligible;
}

function createVoiceTracker(award = handleVoiceXp) {
  const active = new Map(), pending = new Map();
  // Queue segments for each member in observation order. Discord side effects for
  // one member never block the clocks of the other members in the room.
  function checkpoint(session, end) {
    if (end <= session.start || end - session.start > 90000) return;
    const { guild, id } = session.member;
    const key = guild.id + ':' + id;
    const work = (pending.get(key) || Promise.resolve())
      .then(() => award({ ...session, end }))
      .catch((error) => recordError(error, { command: 'voice_xp', guildId: guild.id, userId: id }).catch(() => null))
      .finally(() => { if (pending.get(key) === work) pending.delete(key); });
    pending.set(key, work);
  }

  function refresh(guild, now = Date.now()) {
    const rules = getGuildConfig(guild.id).community.activityXp;
    if (guild.available === false || !rules.voice || !moduleEnabled(guild.id, 'levels')) {
      active.delete(guild.id);
      return;
    }
    const next = eligibleMembers(guild, rules);
    for (const [id, session] of active.get(guild.id) || []) {
      const current = next.get(id);
      const unchanged = current && current.channel.id === session.channel.id && current.streaming === session.streaming
        && current.rules.voiceMinutes === session.rules.voiceMinutes && current.rules.voiceAmount === session.rules.voiceAmount
        && current.rules.streamBonus === session.rules.streamBonus;
      if (unchanged && now >= session.start && now - session.start < 30000) current.start = session.start;
      else checkpoint(session, now);
    }
    for (const session of next.values()) session.start ??= now;
    if (next.size) active.set(guild.id, next);
    else active.delete(guild.id);
  }

  function forget(guildId, flush = false) {
    const now = Date.now();
    if (flush) for (const session of active.get(guildId)?.values() || []) checkpoint(session, now);
    active.delete(guildId);
  }
  return { refresh, forget, drain: () => Promise.all([...pending.values()]) };
}

function startVoiceXp(client) {
  const tracker = createVoiceTracker();
  const unavailable = new Set();
  function refresh(guild) {
    if (!guild || unavailable.has(guild.shardId)) return;
    try {
      tracker.refresh(guild);
    } catch (error) {
      tracker.forget(guild.id);
      recordError(error, { command: 'voice_xp_clock', guildId: guild.id }).catch(() => null);
    }
  }
  function scan() {
    for (const guild of client.guilds.cache.values()) refresh(guild);
  }
  function offline(id) {
    unavailable.add(id);
    for (const guild of client.guilds.cache.values()) if (guild.shardId === id) tracker.forget(guild.id);
  }
  function online(id) {
    unavailable.delete(id);
    for (const guild of client.guilds.cache.values()) if (guild.shardId === id) refresh(guild);
  }
  const listeners = [
    [Events.VoiceStateUpdate, (_, state) => refresh(state.guild)],
    [Events.GuildDelete, (guild) => tracker.forget(guild.id)],
    [Events.GuildUnavailable, (guild) => tracker.forget(guild.id)],
    [Events.GuildAvailable, refresh],
    [Events.ShardDisconnect, (_, id) => offline(id)],
    [Events.ShardReconnecting, offline],
    [Events.ShardResume, online], [Events.ShardReady, online]
  ];
  for (const [event, listener] of listeners) client.on(event, listener);
  // Start with an empty clock for existing connections. Never infer offline time.
  scan();
  const timer = setInterval(scan, 15000);
  timer.unref();
  return { async stop() {
    clearInterval(timer);
    for (const [event, listener] of listeners) client.off(event, listener);
    for (const guild of client.guilds.cache.values()) tracker.forget(guild.id, true);
    await tracker.drain();
  } };
}

module.exports = { voiceExclusion, createVoiceTracker, startVoiceXp };
