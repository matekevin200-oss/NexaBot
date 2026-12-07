'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8');
const order = read('module-order.txt').split(/\r?\n/).filter(Boolean);
// Game voice: exercise actual Discord builders and verify signed modal size and routing.
const gameVoiceModule = require('../src/game-voice-discord.js');
const gameVoiceCommands = gameVoiceModule.buildCommand().toJSON();
assert.equal(gameVoiceCommands.name, 'jatekvc');
assert.deepEqual(gameVoiceCommands.options.map(option => option.name), ['beallitas', 'jatek', 'panel', 'lista']);
const gameVoiceHu = (_en, hu) => hu;
const gameVoicePanel = gameVoiceModule.panelPayload(gameVoiceHu);
assert.equal(gameVoicePanel.components[0].toJSON().components[0].custom_id, 'game_voice:choose');
assert.deepEqual(gameVoicePanel.allowedMentions.parse, []);
const gameVoiceInteraction = { guildId: '123456789012345678', channelId: '123456789012345679', user: { id: '123456789012345680' } };
const gameVoiceAdd = gameVoiceModule.newGameModal(gameVoiceInteraction, gameVoiceHu).toJSON();
assert.equal(gameVoiceAdd.components.length, 4);
assert.deepEqual(gameVoiceAdd.components.map(label => label.component.custom_id), ['name', 'role', 'first', 'second']);
assert.equal(gameVoiceAdd.components[2].component.required, false);
const gameVoiceEdit = gameVoiceModule.newGameModal(gameVoiceInteraction, gameVoiceHu, {
  id: '12345678-1234-4123-8123-123456789012', name: 'Minecraft', role_id: '123456789012345681',
  first_name: 'Minecraft lobby', second_name: 'Minecraft 2'
}).toJSON();
assert.ok(gameVoiceEdit.custom_id.length <= 100 && gameVoiceEdit.custom_id.includes('save-12345678-1234-4123-8123-123456789012'));
assert.equal(gameVoiceEdit.components[0].component.value, 'Minecraft');
assert.equal(gameVoiceEdit.components[1].component.default_values[0].id, '123456789012345681');
assert.equal(gameVoiceEdit.components[2].component.value, 'Minecraft lobby');
assert.ok(read('src/interactions.js').includes('gameVoice.handleInteraction(interaction)'));
assert.ok(read('src/config.js').includes("require('./game-voice').SCHEMA"));
assert.ok(order.includes('src/game-voice.js') && order.includes('src/game-voice-discord.js'));


const gamingCommand = gameVoiceModule.buildCommand({ guild: true, gamingCommunity: true }).toJSON();
assert.ok(!gameVoiceCommands.options.some(option => option.name === 'letrehozas'), 'bulk creation is not global');
assert.ok(!gameVoiceModule.buildCommand({ guild: true }).toJSON().options.some(option => option.name === 'letrehozas'), 'other guilds do not get bulk creation');
const gamingBulk = gamingCommand.options.find(option => option.name === 'letrehozas');
assert.ok(gamingBulk.options[0].required && gamingBulk.options[0].name === 'kategoria');
assert.deepEqual(gamingBulk.options.map(option => option.name), ['kategoria', 'csatorna', 'rangok'], 'one command configures roles, category and panel without creating rooms');
assert.ok(gamingBulk.options.every(option => option.required));
const gamingPicker = gameVoiceModule.bulkRolePicker({ ...gameVoiceInteraction, guildId: '1461695326409719966' }, '123456789012345679').components[0].toJSON().components[0];
assert.equal(gamingPicker.min_values, 0);
assert.equal(gamingPicker.max_values, 10);
assert.ok(gamingPicker.custom_id.length <= 100 && gamingPicker.custom_id.startsWith('game_voice:setup:bulkselect-'));
const voiceStore = require('../src/game-voice.js');
assert.equal(voiceStore.GAMING_COMMUNITY_ID, '1461695326409719966');
const role = '123456789012345681', managerRole = '123456789012345682', botId = '123456789012345683';
const ctxWith = { guild: { id: voiceStore.GAMING_COMMUNITY_ID }, manages: false, member: { roles: { cache: new Map([[role, {}]]) } } };
const ctxWithout = { ...ctxWith, manages: true, member: { roles: { cache: new Map([[managerRole, {}]]) } } };
assert.equal(voiceStore.accessToGame(ctxWith, { role_id: role }), true);
assert.equal(voiceStore.accessToGame(ctxWithout, { role_id: role }), false, 'manager role does not bypass the player panel');
const permissions = voiceStore.overwrites(voiceStore.GAMING_COMMUNITY_ID, botId, role, managerRole);
assert.deepEqual(permissions.map(item => item.id), [voiceStore.GAMING_COMMUNITY_ID, role, botId]);
const { PermissionFlagsBits } = require('discord.js');
assert.ok(permissions[0].deny.includes(PermissionFlagsBits.ViewChannel) && permissions[0].deny.includes(PermissionFlagsBits.Connect));
assert.ok(permissions[1].allow.includes(PermissionFlagsBits.ViewChannel) && permissions[1].allow.includes(PermissionFlagsBits.Connect));

const t0 = 1000000;
assert.equal(voiceStore.EMPTY_VOICE_MS, 600000);
assert.equal(voiceStore.nextEmptySince(undefined, false, t0), t0);
assert.equal(voiceStore.nextEmptySince(t0, false, t0 + 5000), t0);
assert.equal(voiceStore.emptyVoiceDue(t0, t0 + 599999), false);
assert.equal(voiceStore.emptyVoiceDue(t0, t0 + 600000), true);
assert.equal(voiceStore.nextEmptySince(t0, true, t0 + 599999), null, 'joining cancels deletion');
assert.equal(voiceStore.emptyVoiceDue(null, t0 + 600000), false);
assert.equal(voiceStore.nextEmptySince(null, false, t0 + 700000), t0 + 700000, 'leaving starts a fresh ten minutes');
assert.ok(read('src/index.js').includes("require('./game-voice').startCleanup(readyClient)"));
const temporaryPanel = gameVoiceModule.panelPayload(gameVoiceHu, true).embeds[0].toJSON();
assert.ok(temporaryPanel.description.includes('10 perc'));
assert.ok(!read('src/game-voice.js').split('async function provisionRolePairs')[1].split('const EMPTY_VOICE_MS')[0].includes('await openSlot('), 'role setup does not create channels');

const availableRoles = new Map([
  [role, { id: role, name: '🚀 𝐌𝐢𝐧𝐞𝐜𝐫𝐚𝐟𝐭' }],
  [managerRole, { id: managerRole, name: '🌙 GTA V' }],
  [botId, { id: botId, name: 'Bot', managed: true }]
]);
assert.deepEqual(gameVoiceModule.resolveRoleInput('Minecraft, GTA V', availableRoles, voiceStore.GAMING_COMMUNITY_ID), [role, managerRole]);
assert.deepEqual(gameVoiceModule.resolveRoleInput('<@&' + role + '> <@&' + managerRole + '>', availableRoles, voiceStore.GAMING_COMMUNITY_ID), [role, managerRole]);
assert.throws(() => gameVoiceModule.resolveRoleInput('Minecraft, missing', availableRoles, voiceStore.GAMING_COMMUNITY_ID), /Nem található/);
assert.throws(() => gameVoiceModule.resolveRoleInput('Bot', availableRoles, voiceStore.GAMING_COMMUNITY_ID), /Nem található/);
const preselected = gameVoiceModule.bulkRolePicker({ ...gameVoiceInteraction, guildId: voiceStore.GAMING_COMMUNITY_ID }, gameVoiceInteraction.channelId, [role, managerRole], botId);
assert.ok(preselected.content.includes('<#' + botId + '>'));
assert.deepEqual(preselected.components[0].toJSON().components[0].default_values.map(item => item.id), [role, managerRole]);
assert.equal(preselected.components[1].toJSON().components[0].disabled, false);
async function verifyBulkConfirmation() {
  const interaction = { ...gameVoiceInteraction, guildId: voiceStore.GAMING_COMMUNITY_ID };
  const draft = gameVoiceModule.bulkRolePicker(interaction, interaction.channelId);
  const controls = payload => payload.components.flatMap(row => row.toJSON().components);
  let rows = controls(draft);
  assert.equal(rows[1].label, 'Rangok mentése');
  assert.equal(rows[1].disabled, true, 'empty draft cannot be saved');
  assert.equal(rows[2].label, 'Mégse');
  let updates = [], replies = [], writes = 0;
  const store = { provisionRolePairs() { writes++; throw Error('Must not save on selection or cancellation'); } };
  const base = { ...interaction, guild: { id: interaction.guildId }, client: { user: { id: botId } },
    message: { id: '123456789012345690', author: { id: botId }, channelId: interaction.channelId, guildId: interaction.guildId },
    update: async payload => { updates.push(payload); }, reply: async payload => { replies.push(payload); } };
  const select = (customId, values) => gameVoiceModule.handleSetup(store, { ...base, customId, values,
    isRoleSelectMenu: () => true, isButton: () => false }, gameVoiceHu);
  const button = customId => gameVoiceModule.handleSetup(store, { ...base, customId,
    isRoleSelectMenu: () => false, isButton: () => true }, gameVoiceHu);
  const staleSave = rows[1].custom_id;
  await select(rows[0].custom_id, [role, managerRole]);
  rows = controls(updates.at(-1));
  assert.equal(rows[1].disabled, false);
  assert.deepEqual(rows[0].default_values.map(item => item.id), [role, managerRole]);
  assert.equal(writes, 0);
  await button(staleSave);
  assert.equal(replies.length, 1, 'stale controls cannot save a newer draft');
  await select(rows[0].custom_id, [role]);
  rows = controls(updates.at(-1));
  assert.deepEqual(rows[0].default_values.map(item => item.id), [role]);
  assert.equal(writes, 0);
  await select(rows[0].custom_id, []);
  rows = controls(updates.at(-1));
  assert.equal(rows[1].disabled, true, 'clearing selection disables saving again');
  await button(rows[2].custom_id);
  assert.equal(updates.at(-1).components.length, 0);
  assert.equal(writes, 0);
  await button(rows[1].custom_id);
  assert.equal(replies.length, 2, 'cancelled draft cannot be saved');
}
verifyBulkConfirmation().then(() => console.log('Game voice panel checks passed.')).catch(error => { console.error(error); process.exitCode = 1; });
