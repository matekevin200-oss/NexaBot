'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PGlite } = require('@electric-sql/pglite');
const { ChannelType, Events } = require('discord.js');
const { getGuildConfig, setGuildConfig, grantGuildPlan } = require('../src/config');
const { buildSettingsCommand, configFromForm } = require('../src/dashboard');
const { handleMessageXp, handleReactionXp, handleCommunityCommand, userXp } = require('../src/community');
const { handleLevelSettings } = require('../src/level-rewards');
const { createVoiceTracker, startVoiceXp } = require('../src/voice-xp');
const { XP_SCHEMA, createXpStore } = require('../src/xp-store');
const { activitySettings } = require('../src/xp-rules');

let counter = 135000000000000000n;
const id = () => String(counter++);
async function fixture(t, options = {}) {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const guild = {
    id: id(), name: 'Gaming', ownerId: id(), shardId: 0, afkChannelId: id(),
    roles: { cache: new Map() }, channels: { cache: new Map() }, voiceStates: { cache: new Map() }
  };
  const notices = [], granted = [];
  const room = { id: id(), type: ChannelType.GuildVoice, send: async (o) => notices.push(o.embeds[0].toJSON()) };
  guild.channels.cache.set(room.id, room);
  const role = { id: id(), editable: true, permissions: 0n };
  guild.roles.cache.set(role.id, role);
  function person(bot = false) {
    const user = { id: id(), bot, username: 'Tag' };
    const member = { guild, id: user.id, user, roles: { cache: new Map(), add: async (r) => {
      member.roles.cache.set(r.id, r);
      granted.push(member.id);
    } } };
    const state = { guild, member, channel: room, streaming: false };
    guild.voiceStates.cache.set(user.id, state);
    return state;
  }
  const a = person(), b = person();
  const message = { id: id(), guild, member: a.member, author: a.member.user, channel: room, channelId: room.id, createdTimestamp: now };
  await grantGuildPlan(guild.id, 'pro');
  await setGuildConfig(guild.id, {
    modules: { levels: true }, messages: { levelUp: '{source} +{gain} XP / {xp}' },
    community: { xpMin: 10, xpMax: 10, rewardRoles: [{ level: 1, roleId: role.id }], activityXp: options }
  });
  const xp = (state = a) => userXp(guild.id, state.member.id);
  const tracker = createVoiceTracker();
  const advance = (seconds) => { now += seconds * 1000; };
  const tick = async (seconds = 0) => {
    advance(seconds);
    tracker.refresh(guild);
    await tracker.drain();
  };
  return { guild, a, b, room, message, notices, granted, person, tick, advance, xp };
}

test('sources are opt-in, configured through the dashboard and slash command, and survive unrelated saves', async (t) => {
  const { guild, a, b, tick, message, xp } = await fixture(t);
  await tick();
  await tick(60);
  await handleReactionXp({ message }, b.member.user);
  assert.equal(await xp(), 0);
  const form = new URLSearchParams({
    activityXpPresent: '1', module_levels: 'on', community_voice: 'on', community_voiceMinutes: '2',
    community_voiceAmount: '14', community_streamBonus: '6', community_minMembers: '2', community_ignoreMuted: 'on',
    community_reactions: 'on', community_reactionAmount: '7', community_reactionCooldown: '45'
  });
  const next = configFromForm(guild, form);
  assert.deepEqual(next.community.activityXp, {
    messages: false, voice: true, voiceMinutes: 2, voiceAmount: 14, minMembers: 2, ignoreMuted: true,
    streamBonus: 6, reactions: true, reactionAmount: 7, reactionCooldown: 45
  });
  await setGuildConfig(guild.id, next);
  assert.deepEqual(configFromForm(guild, new URLSearchParams()).community.activityXp, next.community.activityXp);
  for (const [field, value] of [['voiceMinutes','0'],['streamBonus','-1'],['minMembers','1.5'],['reactionCooldown','2']]) {
    const bad = new URLSearchParams(form);
    bad.set('community_' + field, value);
    assert.throws(() => configFromForm(guild, bad), /egész/);
  }
  await handleMessageXp(message);
  assert.equal(await xp(), 0);
  const command = buildSettingsCommand().toJSON().options.find((o) => o.name === 'szintek');
  assert.equal(command.options.find((o) => o.name === 'hang-perc').min_value, 1);
  const settings = { hang: true, 'hang-perc': 4, 'hang-xp': 25, 'megosztas-xp': 0, reakciok: false };
  const get = (k) => settings[k] ?? null;
  const reply = await handleLevelSettings({ guild, member: a.member, user: { id: guild.ownerId },
    options: { getSubcommand: () => 'szintek', getInteger: get, getBoolean: get }, reply: (o) => o });
  assert.match(reply.content, /25 XP \/ 4 perc/);
  assert.deepEqual(getGuildConfig(guild.id).community.activityXp, {
    ...next.community.activityXp, voiceMinutes: 4, voiceAmount: 25, streamBonus: 0, reactions: false
  });
});

test('voice pays all eligible participants, excludes bots, AFK, deafened and muted users, and resumes partial time', async (t) => {
  const { guild, a, b, room, person, tick, xp } = await fixture(t, { voice: true, voiceMinutes: 1, ignoreMuted: true });
  const bot = person(true);
  b.selfMute = true;
  await tick();
  await tick(60);
  b.selfMute = false;
  b.selfDeaf = true;
  await tick();
  await tick(60);
  b.selfDeaf = false;
  b.channel = a.channel = { ...room, id: guild.afkChannelId };
  await tick();
  await tick(60);
  assert.equal(await xp(), 0);
  b.channel = a.channel = room;
  await tick();
  b.channel = { ...room, id: id() };
  await tick(20);
  await tick(60);
  assert.equal(await xp(), 0);
  b.channel = room;
  await tick();
  await tick(40);
  assert.equal(await xp(), 10);
  assert.equal(await xp(b), 10);
  assert.equal(await xp(bot), 0);
  guild.voiceStates.cache.delete(b.member.id);
  await tick();
  await tick(60);
  assert.equal(await xp(), 10);
});

test('stream bonus uses actual shared time and voice can grant roles without a text message', async (t) => {
  const { guild, a, b, tick, xp, granted, notices, message } = await fixture(t, {
    voice: true, voiceMinutes: 1, voiceAmount: 50, streamBonus: 10
  });
  await tick();
  a.streaming = true;
  await tick(50);
  a.streaming = false;
  await tick(10);
  assert.equal(await xp(), 50);
  a.streaming = true;
  await tick(10);
  await tick(50);
  assert.equal(await xp(), 110);
  assert.equal(await xp(b), 100);
  assert.deepEqual(granted.sort(), [a.member.id,b.member.id].sort());
  assert.equal(notices.length, 2);
  assert.ok(notices.some((n) => n.description === 'hangcsatorna és képernyőmegosztás +60 XP / 110'));
  const rank = await handleCommunityCommand({ commandName: 'szint', guild, guildId: guild.id, user: message.author,
    options: { getUser: () => null }, reply: (o) => o });
  const fields = rank.embeds[0].toJSON().fields;
  assert.match(fields.find((f) => f.name === 'Szerzett XP').value, /Hangcsatorna • 100 XP\nKépernyőmegosztás • 10 XP/);
  assert.match(fields.find((f) => f.name === 'Miért jár XP?').value, /50 XP \/ 1 perc/);
});

test('guild and shard disconnects cannot earn offline XP, and stop removes the event listeners', async (t) => {
  const { guild, xp, advance } = await fixture(t, { voice: true, voiceMinutes: 1 });
  const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map([[guild.id,guild]]) } });
  const tracker = startVoiceXp(client);
  advance(20);
  client.emit(Events.ShardDisconnect, {}, 0);
  advance(600);
  client.emit(Events.ShardResume, 0);
  advance(60);
  client.emit(Events.VoiceStateUpdate, {}, { guild });
  await tracker.stop();
  assert.equal(await xp(), 10);
  assert.equal(client.listenerCount(Events.VoiceStateUpdate), 0);
});

test('reaction XP goes to the author once, with its own cooldown, self/bot, age and module checks', async (t) => {
  const { guild, a, b, advance, message, xp, granted } = await fixture(t, { reactions: true, reactionAmount: 45 });
  const react = (msg = message, user = b.member.user) => handleReactionXp({ message: msg }, user);
  await react(message, a.member.user);
  await react(message, { id: id(), bot: true });
  await react({ ...message, createdTimestamp: Date.now() - 86400000 });
  await react({ ...message, webhookId: id() });
  assert.equal(await xp(), 0);
  await Promise.all([react(), react()]);
  assert.equal(await xp(b), 0);
  await react({ ...message, id: id() });
  assert.equal(await xp(), 45);
  advance(61);
  await react();
  assert.equal(await xp(), 45);
  await handleMessageXp(message);
  await react({ ...message, id: id(), partial: true, fetch: async () => ({ ...message, id: id() }) });
  assert.equal(await xp(), 100);
  assert.deepEqual(granted, [a.member.id]);
  const current = getGuildConfig(guild.id);
  await setGuildConfig(guild.id, { ...current, modules: { levels: false } });
  advance(61);
  await react({ ...message, id: id() });
  assert.equal(await xp(), 100);
});

test('channel message/reaction amounts respect threads, source switches and shared cooldowns, including explicit zero', async (t) => {
  const { guild, message, b, advance, xp } = await fixture(t, { reactions: true });
  const chat = { id: id(), type: ChannelType.GuildText };
  const blocked = { id: id(), type: ChannelType.GuildText };
  guild.channels.cache.set(chat.id, chat);
  guild.channels.cache.set(blocked.id, blocked);
  const channelXp = {
    [chat.id]: { messageAmount: 23, reactionAmount: 9 },
    [blocked.id]: { messageAmount: 0, reactionAmount: 0 }
  };
  const config = getGuildConfig(guild.id);
  await setGuildConfig(guild.id, { ...config, community: { ...config.community, channelXp } });
  const post = (channel) => ({ ...message, id: id(), channel, channelId: channel.id });
  const reply = (channel) => handleReactionXp({ message: post(channel) }, b.member.user);
  const thread = (channel) => ({ id: id(), isThread: () => true, parentId: channel.id });
  await handleMessageXp(post(blocked));
  await reply(thread(blocked));
  assert.equal(await xp(), 0);
  await handleMessageXp(post(thread(chat)));
  await reply(chat);
  assert.equal(await xp(), 32);
  await handleMessageXp(message);
  await reply(message.channel);
  assert.equal(await xp(), 32);
  advance(61);
  await handleMessageXp(message);
  await reply(message.channel);
  assert.equal(await xp(), 45);
  const current = getGuildConfig(guild.id);
  await setGuildConfig(guild.id, { ...current, community: { ...current.community, activityXp: { messages: false, reactions: false } } });
  advance(61);
  await handleMessageXp(post(chat));
  await reply(chat);
  assert.equal(await xp(), 45);
});

test('web and Discord store the same per-channel values, reject foreign channels, and reset without changing defaults', async (t) => {
  const { guild, room } = await fixture(t);
  const chat = { id: id(), type: ChannelType.GuildText };
  guild.channels.cache.set(chat.id, chat);
  const parse = (data) => configFromForm(guild, new URLSearchParams({
    module_levels: 'on', community_channelXp: JSON.stringify(data)
  }));
  const valid = { [room.id]: { voiceAmount: 0, voiceMinutes: 3, streamBonus: 10 }, [chat.id]: { messageAmount: 20 } };
  const saved = await setGuildConfig(guild.id, parse(valid));
  assert.deepEqual(saved.community.channelXp, valid);
  assert.deepEqual(configFromForm(guild, new URLSearchParams()).community.channelXp, valid);
  assert.deepEqual(parse({}).community.channelXp, {});
  for (const invalid of [null, [], { [id()]: { messageAmount: 1 } }, { [chat.id]: { voiceAmount: 5 } },
    { [room.id]: { streamBonus: 501 } }, { [room.id]: { voiceMinutes: 0 } }, { [chat.id]: { messageAmount: 1.1 } },
    { [chat.id]: { reactionAmount: -1 } }, { [chat.id]: { voice: true } }]) {
    assert.throws(() => parse(invalid), (e) => e.statusCode === 400);
  }
  const sub = buildSettingsCommand().toJSON().options.find((o) => o.name === 'csatorna-xp');
  assert.ok(sub.options[0].channel_types.includes(ChannelType.GuildVoice));
  const run = (channel, changes = {}) => {
    const get = (k) => changes[k] ?? null;
    return handleLevelSettings({ guild, user: { id: guild.ownerId }, reply: (o) => o.content,
      options: { getSubcommand: () => 'csatorna-xp', getChannel: () => channel, getInteger: get, getBoolean: get } });
  };
  assert.match(await run(chat, { 'hang-xp': 4 }), /csak hangcsatornához/);
  assert.match(await run(room, { 'hang-xp': 17 }), /17 XP/);
  assert.match(await run(room), /3 perc/);
  assert.deepEqual(getGuildConfig(guild.id).community.channelXp[room.id], { ...valid[room.id], voiceAmount: 17 });
  await run(room, { torles: true });
  assert.deepEqual(getGuildConfig(guild.id).community.channelXp, { [chat.id]: valid[chat.id] });
  assert.equal(getGuildConfig(guild.id).community.xpMin, 10);
});

test('voice moves never transfer partial time into a more valuable room, and a disabled room earns nothing', async (t) => {
  const { guild, a, b, room, tick, xp } = await fixture(t, { voice: true, voiceMinutes: 1, streamBonus: 4 });
  const premium = { ...room, id: id() }, off = { ...room, id: id() };
  const channelXp = { [premium.id]: { voiceAmount: 20, voiceMinutes: 1, streamBonus: 6 }, [off.id]: { voiceAmount: 0, streamBonus: 0 } };
  const cfg = getGuildConfig(guild.id);
  await setGuildConfig(guild.id, { ...cfg, community: { ...cfg.community, channelXp } });
  a.streaming = true;
  await tick();
  a.channel = b.channel = premium;
  await tick(50);
  await tick(10);
  assert.equal(await xp(), 0);
  a.channel = b.channel = off;
  await tick(30);
  await tick(60);
  assert.equal(await xp(), 0);
  a.channel = b.channel = room;
  await tick();
  // Moving after ten seconds flushes the segment before the 30-second periodic checkpoint.
  a.channel = b.channel = premium;
  await tick(10);
  assert.equal(await xp(), 14);
  a.channel = b.channel = off;
  await tick(20);
  assert.equal(await xp(), 40);
  assert.equal(await xp(b), 30);
});

test('Postgres upgrade keeps legacy XP, checkpoints partial time, and deduplicates reactions and overlapping workers', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE TABLE nexabot_levels(guild_id TEXT,user_id TEXT,xp INTEGER NOT NULL DEFAULT 0,
    last_xp_at TIMESTAMPTZ, PRIMARY KEY(guild_id,user_id));
    INSERT INTO nexabot_levels(guild_id,user_id,xp) VALUES('g','a',785);${XP_SCHEMA}${XP_SCHEMA}`);
  const rules = activitySettings({ voiceMinutes: 1, streamBonus: 5 });
  const store = () => createXpStore(db.query.bind(db));
  const first = store();
  await first.voice('g','a',0,40000,true,rules);
  const second = store();
  assert.equal(await second.voice('g','a',20000,50000,true,rules), undefined);
  const payout = await second.voice('g','a',120000,130000,true,rules);
  assert.deepEqual(payout, { xp: 800, gain: 15, bonus: 5 });
  assert.equal(await first.voice('g','a',120000,130000,true,rules), undefined);
  assert.equal(await first.voice('g','a',130000,140000,false,rules), undefined);
  await Promise.all([first.reaction('g','a','msg',rules),second.reaction('g','a','msg',rules),first.message('g','a',15)]);
  assert.equal(await first.reaction('g','a','msg2',rules), undefined);
  assert.deepEqual(await second.stats('g','a'), { total: 818, voice: 10, stream: 5, reaction: 3, message: 800 });
  assert.equal((await second.stats('other','a')).total, 0);
  assert.deepEqual(await first.leaderboard('g',10), [{ userId: 'a', xp: 818 }]);
  const custom = { ...rules, voiceBucket: 'room-1', voiceAmount: 50, streamBonus: 7 };
  await first.voice('g','b',0,40000,true,rules);
  await second.voice('g','b',20000,60000,true,custom);
  await first.voice('g','b',60000,90000,true,custom);
  assert.equal((await first.stats('g','b')).total, 0);
  assert.deepEqual(await second.voice('g','b',90000,110000,true,rules), { xp: 15, gain: 15, bonus: 5 });
  await Promise.all([first,second].map((s) => s.voice('g','b',110000,120000,true,custom)));
  assert.deepEqual(await first.stats('g','b'), { total: 72, voice: 60, stream: 12, reaction: 0, message: 0 });
  const streamOnly = { ...custom, voiceBucket: 'room-2', voiceAmount: 0, voiceMinutes: 2 };
  await first.voice('g','b',120000,180000,true,streamOnly);
  assert.deepEqual(await second.voice('g','b',180000,240000,true,streamOnly), { xp: 79, gain: 7, bonus: 7 });
});
