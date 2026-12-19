'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits: P, PermissionsBitField, ApplicationCommandOptionType } = require('discord.js');
const { getGuildConfig, setGuildConfig, grantGuildPlan } = require('../src/config');
const { buildSettingsCommand, configFromForm } = require('../src/dashboard');
const { handleMessageXp, userXp, handleCommunityCommand } = require('../src/community');
const { handleLevelSettings, grantLevelRewards } = require('../src/level-rewards');

let counter = 120000000000000000n;
const id = () => String(counter++);
async function fixture(t, { pro = true } = {}) {
  const guild = { id: id(), name: 'Szerver', ownerId: id(), roles: { cache: new Map() }, channels: { cache: new Map() } };
  const roles = [1, 2, 3].map((position) => ({ id: id(), position, editable: true, managed: false, permissions: 0n }));
  for (const role of roles) guild.roles.cache.set(role.id, role);
  const admin = { id: guild.ownerId };
  const granted = [], sent = [];
  const author = { id: id(), username: 'Teszt', toString: () => '<@' + author.id + '>' };
  const member = { guild, id: author.id, roles: { cache: new Map(), add: async (role) => {
    granted.push(role.id);
    member.roles.cache.set(role.id, role);
  } } };
  const message = { guild, author, member, channel: { id: id(), send: async (entry) => sent.push(entry.embeds[0].toJSON()) } };
  if (pro) await grantGuildPlan(guild.id, 'pro');
  const save = (changes) => setGuildConfig(guild.id, { ...getGuildConfig(guild.id), ...changes });
  await save({ language: 'hu', modules: { levels: true }, community: { xpMin: 50, xpMax: 50, xpCooldownSeconds: 15 } });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const earn = async () => { now += 15001; await handleMessageXp(message); };
  const settings = (action, opts = {}, actor = admin) => {
    const get = (key) => opts[key] ?? null;
    return handleLevelSettings({ guild, user: actor, member: actor, reply: (value) => value, options: {
      getSubcommand: () => action, getBoolean: get, getInteger: get, getRole: get
    } });
  };
  return { guild, roles, message, granted, sent, save, earn, settings, admin, config: () => getGuildConfig(guild.id) };
}

test('the Discord role picker adds, moves and deletes rewards without changing existing XP', async (t) => {
  const sub = buildSettingsCommand().toJSON().options.find((c) => c.name === 'szint-rang');
  assert.equal(sub.options[1].type, ApplicationCommandOptionType.Role);
  const { guild, roles, settings, config, earn, message } = await fixture(t);
  await earn();
  await settings('szint-rang', { szint: 10, rang: roles[0] });
  await settings('szint-rang', { szint: 5, rang: roles[1] });
  await settings('szint-rang', { szint: 5, rang: roles[0] });
  assert.deepEqual(config().community.rewardRoles.map((item) => item.level), [5, 5]);
  assert.match((await settings('szintek')).content, new RegExp(roles[1].id));
  await settings('szint-rang', { szint: 5, rang: roles[0], torles: true });
  assert.deepEqual(config().community.rewardRoles, [{ level: 5, roleId: roles[1].id }]);
  assert.equal(await userXp(guild.id, message.author.id), 50);
  await settings('szintek', { minimum: 10, maximum: 12, varakozas: 30, ertesites: false });
  assert.equal(config().community.xpCooldownSeconds, 30);
  assert.equal(config().community.announceLevelUps, false);
  assert.match((await settings('szintek', { minimum: 22 })).content, /minimum XP/);
  assert.equal(config().community.xpMin, 10);
});

test('level-up grants every matching role once and announces only successful grants', async (t) => {
  const { roles, message, settings, save, earn, granted, sent } = await fixture(t);
  await save({ messages: { levelUp: '{username} • {level} • {xp} • {role}' } });
  for (const [i, role] of roles.entries()) await settings('szint-rang', { szint: i === 2 ? 2 : 1, rang: role });
  await earn();
  await handleMessageXp(message);
  assert.deepEqual(granted, []);
  await earn();
  await earn();
  assert.deepEqual(granted, [roles[0].id, roles[1].id]);
  assert.deepEqual(sent.map((item) => item.description), [`Teszt • 1 • 100 • <@&${roles[0].id}>, <@&${roles[1].id}>`]);
  await settings('szintek', { ertesites: false });
  for (let i = 0; i < 5; i++) await earn();
  assert.deepEqual(granted, roles.map((role) => role.id));
  assert.equal(sent.length, 1);
});

test('new rewards and transient failures catch up on eligible messages without a new announcement', async (t) => {
  const { roles, message, settings, earn, granted, sent } = await fixture(t);
  await earn();
  await earn();
  await settings('szint-rang', { szint: 1, rang: roles[0] });
  await settings('szint-rang', { szint: 1, rang: roles[1] });
  const add = message.member.roles.add;
  let fail = true;
  t.mock.method(console, 'warn', () => {});
  message.member.roles.add = async (role) => {
    if (fail && role.id === roles[0].id) { fail = false; throw new Error('test failure'); }
    await add(role);
  };
  await earn();
  assert.deepEqual(granted, [roles[1].id]);
  await earn();
  assert.deepEqual(granted, [roles[1].id, roles[0].id]);
  assert.equal(sent.length, 1);
});

test('free access enables levels while module, bot, and AI channel exclusions remain in effect', async (t) => {
  const { guild, message, settings, earn, save } = await fixture(t, { pro: false });
  assert.doesNotMatch((await settings('szintek', { aktiv: true })).content, /PRO/);
  assert.equal(require('../src/config').moduleEnabled(guild.id,'levels'), true);
  await settings('szintek', { aktiv: false });
  await earn();
  await settings('szintek', { aktiv: true });
  message.author.bot = true;
  await earn();
  message.author.bot = false;
  await save({ channels: { ai: message.channel.id } });
  await earn();
  assert.equal(await userXp(guild.id, message.author.id), 0);
});

test('role permissions and hierarchy are enforced for settings and rechecked at grant time', async (t) => {
  const { guild, message, settings, config, roles, save, granted } = await fixture(t);
  const actor = { id: id(), permissions: new PermissionsBitField(P.ManageGuild), roles: { highest: { comparePositionTo: (role) => 2 - role.position } } };
  const add = (role) => settings('szint-rang', { szint: 1, rang: role }, actor);
  assert.match((await add(roles[0])).content, /Rangok kezelése/);
  actor.permissions.add(P.ManageRoles);
  assert.match((await add(roles[1])).content, /legmagasabb/);
  for (const role of roles) await settings('szint-rang', { szint: 1, rang: role });
  roles[0].editable = false;
  roles[1].permissions = P.Administrator;
  await save({ roles: { staff: roles[2].id } });
  await grantLevelRewards(message.member, 1, config());
  assert.deepEqual(granted, []);
  guild.roles.cache.delete(roles[0].id);
  roles[1].managed = true;
  await grantLevelRewards(message.member, 1, config());
  assert.deepEqual(granted, []);
});

test('web form preserves missing fields, rejects invalid pairs, and allows explicit removal of deleted roles', async (t) => {
  const { guild, roles, admin, settings } = await fixture(t);
  const [a, b] = roles;
  const parse = (data, actor = admin) => configFromForm(guild, new URLSearchParams(data), actor).community;
  const input = { community_rewardRoles: '5:' + a.id + '\r\n5:' + b.id };
  assert.deepEqual(parse(input).rewardRoles.map((r) => r.roleId), [a.id, b.id]);
  assert.throws(() => parse(input, null), /Rangok kezelése/);
  assert.throws(() => parse({ ...input, role_staff: a.id }), /személyzeti/);
  assert.throws(() => parse({ ...input, levelVersion: 'stale' }), /változtak/);
  assert.throws(() => parse({ community_xpMin: '15', community_xpMax: '9' }), /minimum XP/);
  for (const text of ['0:' + a.id, '1001:' + a.id, '5x:' + a.id, '5:', '2:' + a.id + '\n3:' + a.id, '5:' + id(), Array(26).fill('5:' + a.id).join('\n')]) {
    assert.throws(() => parse({ community_rewardRoles: text }));
  }
  await settings('szint-rang', { szint: 2, rang: a });
  guild.roles.cache.delete(a.id);
  assert.deepEqual(parse({}, null).rewardRoles, [{ level: 2, roleId: a.id }]);
  assert.deepEqual(parse({ community_rewardRoles: '' }).rewardRoles, []);
});

test('rank card shows XP remaining and all roles at the next threshold', async (t) => {
  const { guild, roles, settings, message, earn } = await fixture(t);
  await earn();
  for (const [i, role] of roles.entries()) await settings('szint-rang', { szint: i === 0 ? 8 : 2, rang: role });
  const result = await handleCommunityCommand({
    guild, guildId: guild.id, user: message.author, commandName: 'szint', options: { getUser: () => null }, reply: (payload) => payload
  });
  const reward = result.embeds[0].toJSON().fields.at(-1);
  assert.match(reward.name, /2\. szint/);
  assert.equal(reward.value, `<@&${roles[1].id}>, <@&${roles[2].id}> • még 350 XP`);
});
