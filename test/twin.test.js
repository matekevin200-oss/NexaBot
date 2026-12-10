'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');
const twin = require('../src/next-twin');

test('Digital Twin applies role and channel precedence and performs only reads', async () => {
  const actor = '123456789012345678';
  const guildId = '223456789012345678';
  const helper = '323456789012345678';
  const reviewer = '423456789012345678';
  const admin = '523456789012345678';
  const channelId = '623456789012345678';
  const role = (id, flags) => ({ id, permissions: new PermissionsBitField(flags) });
  const roles = new Map([
    [guildId, role(guildId, [P.ViewChannel])], [helper, role(helper, [P.SendMessages])],
    [reviewer, role(reviewer, [P.ReadMessageHistory])], [admin, role(admin, [P.Administrator])]
  ]);
  const guild = { id: guildId, ownerId: actor, roles: { everyone: roles.get(guildId), fetch: async () => roles },
    members: { async fetch() { return { user: { bot: false }, permissions: { has: () => false } }; } } };
  const channel = { guild, permissionOverwrites: { cache: new Map([
    [guildId, { type: 0, allow: 0n, deny: P.ViewChannel }],
    [helper, { type: 0, allow: P.ViewChannel, deny: P.SendMessages }],
    [reviewer, { type: 0, allow: P.SendMessages, deny: 0n }]
  ]) } };
  guild.channels = { fetch: async () => channel };
  const result = await twin.compare(guild, actor, { before: [helper], after: [helper, reviewer], channelId });
  assert.deepEqual(result.retained, ['ViewChannel']);
  assert.ok(result.granted.includes('SendMessages'));
  assert.ok(result.granted.includes('ReadMessageHistory'));
  const all = await twin.compare(guild, actor, { before: [], after: [admin], channelId });
  assert.ok(all.granted.includes('Administrator') && all.granted.includes('ViewChannel'));
  await assert.rejects(twin.compare(guild, actor, { before: [guildId], after: [] }), { status: 400 });
  await assert.rejects(twin.compare(guild, helper, { before: [], after: [] }), { status: 403 });
});
