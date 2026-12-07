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


console.log('Game voice panel checks passed.');
