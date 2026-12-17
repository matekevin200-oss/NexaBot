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
const publicGames = [
  { id: '12345678-1234-4123-8123-123456789012', name: 'Minecraft', role_id: role },
  { id: '12345678-1234-4123-8123-123456789013', name: 'Roblox', role_id: managerRole }
];
const publicPayload = gameVoiceModule.panelPayload(gameVoiceHu, true);
const publicButton = publicPayload.components[0].toJSON().components[0];
assert.equal(publicButton.custom_id, 'game_voice:choose');
assert.ok(!publicButton.options, 'public panel must not list unauthorized games');
assert.ok(!publicPayload.content);
assert.ok(read('src/game-voice-discord.js').includes('await interaction.deferUpdate();'));
assert.ok(read('src/game-voice-discord.js').includes('if (!games.some(game => String(game.id) === gameId)) return;'));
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
const desiredGameNames = [
  ['Fortnite', '│・🪂・・FORTNITE', '│・🪂・・FORTNITE'],
  ['Valorant', '│・🎯・・VALORANT', '│・🎯・・VALORANT'],
  ['Minecraft', '│・⛏️・・MINECRAFT', '│・⛏️・・MINECRAFT'],
  ['Roblox', '│・🎮・・ROBLOX', '│・🎮・・ROBLOX'],
  ['Cs2', '│・💣・・CS2', '│・💣・・CS2'],
  ['Rob Run', '│・💰・・ROB RUN', '│・💰・・ROB RUN'],
  ['GTA V', '│・🚘・・GTA V', '╰・🚘・・GTA V']
];
for (const [name, first, second] of desiredGameNames) {
  assert.equal(voiceStore.slotName({ name }, 1, voiceStore.GAMING_COMMUNITY_ID), first);
  assert.equal(voiceStore.slotName({ name }, 2, voiceStore.GAMING_COMMUNITY_ID), second);
}
assert.equal(voiceStore.slotName({ name: '🚀 𝐌𝐢𝐧𝐞𝐜𝐫𝐚𝐟𝐭' }, 1, voiceStore.GAMING_COMMUNITY_ID), '│・⛏️・・MINECRAFT');
assert.equal(voiceStore.slotName({ name: 'Minecraft', first_name: 'Other server' }, 1, '123456789012345678'), 'Other server');
assert.ok(temporaryPanel.description.includes('maximum kettő'));
assert.ok(temporaryPanel.description.includes('egy üres szobát törölhetsz'));
assert.ok(voiceStore.SCHEMA.includes('nexabot_game_voice_drafts'));
assert.ok(read('src/game-voice-discord.js').includes('await store.saveDraft(draft)'));
assert.ok(read('src/game-voice-discord.js').includes('await interaction.deleteReply().catch(() => null)'));

function verifyBranding() {
  const vm=require('node:vm');
  const branding={primary:'#7c3aed',accent:'#c084fc',logoUrl:'https://example.com/logo.png',ticketImageUrl:'https://example.com/ticket.png'};
  const mod={exports:{}};
  let v2=false;
  vm.runInNewContext(read('src/panels.js'),{module:mod,require:name=>
    name==='./config'?{getGuildConfig:()=>({branding})}:
    name==='./next-design'?{get:()=>({componentsV2:v2})}:name==='./constants'?require('../src/constants'):require(name)});
  const classic=mod.exports.ticketPanel('Test','hu',['support'],{},[],voiceStore.GAMING_COMMUNITY_ID);
  const embed=classic.embeds[0].toJSON();
  assert.equal(embed.color,0x7c3aed);
  assert.equal(embed.thumbnail.url,branding.logoUrl);
  assert.equal(embed.image.url,branding.ticketImageUrl);
  v2=true;
  const modern=mod.exports.ticketPanel('Test','hu',['support'],{},[],voiceStore.GAMING_COMMUNITY_ID);
  const container=modern.components[0].toJSON();
  assert.equal(container.accent_color,0x7c3aed);
  assert.ok(container.components.some(component=>component.type===12&&component.items[0].media.url===branding.ticketImageUrl));
  const game=gameVoiceModule.panelPayload(gameVoiceHu,true,branding).embeds[0].toJSON();
  assert.equal(game.color,0x7c3aed);
  assert.equal(game.thumbnail.url,branding.logoUrl);
  assert.ok(read('src/dashboard.js').includes('syncBrandingPanels(guild, config, client.user)'));
  assert.ok(read('src/index.js').includes('Gaming Community arculat szinkron'));
}
verifyBranding();
function verifySharedTicketBanner() {
 const vm=require('node:vm'),mod={exports:{}};
 vm.runInNewContext(read('src/platform-panels.js'),{module:mod,require:name=>name==='./platform-core'?{}:name==='./config'?{moduleEnabled:()=>true}:require(name)});
 const url='https://example.com/banner.png',branding={primary:'#8000ff',ticketImageUrl:url};
 const button={type:2,style:1,custom_id:'ticket_type:partnership',label:'Partner'};
 const row={type:1,components:[button]};
 const v2={flags:32768,components:[{type:17,accent_color:1,components:[{type:10,content:'Custom partner text'},row]}]};
 const modern=mod.exports.applyTicketBanner(v2,branding);
 assert.equal(modern.components[0].accent_color,0x8000ff);
 assert.equal(modern.components[0].components[0].content,'Custom partner text');
 assert.equal(modern.components[0].components[1].items[0].media.url,url);
 assert.equal(modern.components[0].components[2].components[0].custom_id,button.custom_id);
 assert.equal(v2.components[0].components.length,2,'stored source unchanged');
 assert.equal(mod.exports.applyTicketBanner(modern,{...branding,ticketImageUrl:''}).components[0].components.length,2);
 const legacy={embeds:[{description:'Support',image:{url:'https://example.com/old.png'}}],components:[row]};
 const changed=mod.exports.applyTicketBanner(legacy,branding);
 assert.equal(changed.embeds[0].image.url,url);
 assert.equal(changed.embeds[0].description,'Support');
 assert.equal(changed.components[0].components[0].label,'Partner');
 assert.equal(mod.exports.applyTicketBanner({embeds:[{description:'Other'}],components:[]},branding).embeds[0].image,undefined);
 assert.ok(read('src/dashboard.js').includes('refreshRegistered(guild,botUser.id,channelIds)'));
 assert.ok(read('src/dashboard.js').includes('syncAllTicketMessages(client,guild.id)'));
}
verifySharedTicketBanner();
function verifyAnnouncementAppearance(){
 const vm=require('node:vm'),mod={exports:{}};
 const branding={primary:'#8000ff',announcementColor:'#7c3aed',announcementImageUrl:'https://example.com/announcement.png',announcementFooter:'Gaming Community Staff',announcementProfile:true,announcementTimestamp:true};
 const communityRequire=require('node:module').createRequire(require.resolve('../src/community'));
 vm.runInNewContext(read('src/community.js'),{module:mod,URL,require:name=>name==='./config'?{getGuildConfig:()=>({branding})}:name==='./utils'?{}:communityRequire(name)});
 const guild={id:voiceStore.GAMING_COMMUNITY_ID,name:'Gaming Community'},user={id:role,username:'Test',globalName:'Test author',displayAvatarURL:()=> 'https://cdn.discordapp.com/avatars/'+role+'/abc.png'};
 const payload=mod.exports.announcementPayload(guild,user,{title:'Bejelentés',text:'Szöveg'});
 const embed=payload.embeds[0].toJSON();
 assert.equal(embed.color,0x7c3aed);
 assert.equal(embed.image.url,branding.announcementImageUrl);
 assert.equal(embed.author.name,user.globalName);
 assert.equal(embed.author.icon_url,user.displayAvatarURL());
 assert.equal(embed.thumbnail.url,user.displayAvatarURL());
 assert.equal(embed.footer.text,branding.announcementFooter);
 assert.ok(embed.timestamp);
 assert.equal(payload.allowedMentions.parse.length,0);
 const override=mod.exports.announcementPayload(guild,user,{title:'Másik',text:'Szöveg',image:'https://example.com/override.png',color:'#123456',timestamp:false}).embeds[0].toJSON();
 assert.equal(override.image.url,'https://example.com/override.png');
 assert.equal(override.color,0x123456);
 assert.equal(override.timestamp,undefined);
 branding.announcementProfile=false;
 assert.equal(mod.exports.announcementPayload(guild,user,{text:'Szöveg'}).embeds[0].toJSON().author,undefined);
 assert.ok(read('src/dashboard.js').includes('id="announcements"'));
 assert.ok(read('src/dashboard.js').includes('id="ticket-opening"'));
}
verifyAnnouncementAppearance();
async function verifyTicketOpening() {
 const vm=require('node:vm'),mod={exports:{}};
 const branding={ticketImageUrl:'https://example.com/banner.png'};
 const opts={openingTitle:'Ticket {ticketId}',openingText:'Üdv, {tag}! {server} · {subject}',openingProfile:true};
 const config={language:'hu',branding,tickets:opts};
 let modern=true;
 const core={prefs:async()=>({config:{discordAppearance:{language:'hu',componentsV2:modern}}})};
 vm.runInNewContext(read('src/next-design.js'),{module:mod,require:name=>name==='./platform-core'?core:name==='./config'?{getGuildConfig:()=>config}:require(name)});
 const design=mod.exports,id='123456789012345680',user={id,username:'teszt',globalName:'Teszt Elek',displayAvatarURL:()=> 'https://cdn.discordapp.com/avatars/'+id+'/abc.png'};
 const guild={id:'123456789012345679',name:'Custom Support',members:{cache:new Map()},client:{users:{cache:new Map(),fetch:async()=>user}}};
 const ticket={id:123,owner_id:id,subject:'Teszt ügy',category:'support',status:'open',priority:'normal',form_data:{content:'Leírás minta'}};
 assert.equal(await design.ticketRequester(guild,id),user);
 await design.load(guild.id);
 const payload=design.ticket(ticket,guild,[],user),json=payload.components[0].toJSON();
 const section=json.components.find(c=>c.type===9);
 assert.equal(section.accessory.media.url,user.displayAvatarURL());
 assert.ok(section.components[0].content.includes('Üdv, <@'+id+'>'));
 assert.ok(section.components[0].content.includes('Teszt Elek'));
 assert.ok(section.components[0].content.includes('Teszt ügy'));
 assert.ok(json.components.some(c=>c.type===12&&c.items[0].media.url===branding.ticketImageUrl));
 assert.ok(json.components[0].content.includes('Ticket NX-123'));
 opts.openingProfile=false;
 assert.ok(!design.ticket(ticket,guild,[],user).components[0].toJSON().components.some(c=>c.type===9));
 opts.openingProfile=true;
 const legacy={exports:{}};
 modern=false;
 vm.runInNewContext(read('src/next-design.js'),{module:legacy,require:name=>name==='./platform-core'?core:name==='./config'?{getGuildConfig:()=>config}:require(name)});
 await legacy.exports.load(guild.id);
 const embed=legacy.exports.ticket(ticket,guild,[],user).embeds[0].toJSON();
 assert.equal(embed.thumbnail.url,user.displayAvatarURL());
 assert.equal(embed.image.url,branding.ticketImageUrl);
 assert.ok(embed.fields.some(f=>f.name==='Tárgy'&&f.value==='Teszt ügy'));
 const workflow=require('../src/workflow-options');
 const options=workflow.ticketOptions({openingTitle:'  Test ',openingText:'hello',openingProfile:false});
 assert.equal(options.openingTitle,'Test');
 assert.equal(options.openingText,'hello');
 assert.equal(options.openingProfile,false);
 const form=new URLSearchParams({tickets_advanced_present:'1',ticket_opening_present:'1',ticket_opening_title:'Új cím',ticket_opening_text:'Új szöveg'});
 form.getAll=form.getAll.bind(form);
 const saved=require('../src/workflow-ui').ticketOptionsFromForm(form,options);
 assert.equal(saved.openingTitle,'Új cím');
 assert.equal(saved.openingText,'Új szöveg');
 assert.equal(saved.openingProfile,false);
 assert.ok(read('src/dashboard.js').includes('id="ticket-opening"'));
}


async function verifyPublicChoice() {
  const vm = require('node:vm');
  const mod = {exports:{}};
  vm.runInNewContext(read('src/game-voice-discord.js'), { module:mod, process, Buffer, require: name =>
    name === './i18n' ? { localeFor: () => 'hu' } :
    name === './telemetry' ? { recordError: async () => {} } :
    name === './platform-moderation' ? { commandAccess: async () => {} } : require(name) });
  let allowed = [publicGames[0]], opened = [], acknowledgements = 0, replies = 0;
  const store = { context: async () => ({}), getPanelGameContext: async () => allowed,
    openGame: async (_ctx,id) => opened.push(id) };
  const id = voiceStore.GAMING_COMMUNITY_ID;
  const base = { guildId:id, guild:{id}, user:{id:role}, channelId:'123456789012345690',
    client:{user:{id:botId}}, message:{id:'123456789012345691', author:{id:botId}},
    deferUpdate:async () => {acknowledgements++;}, reply:async () => {replies++;}, followUp:async () => {replies++;} };
  await mod.exports.handlePublicChoice(store,{...base,values:[publicGames[1].id]});
  assert.equal(opened.length,0);
  await mod.exports.handlePublicChoice(store,{...base,values:[publicGames[0].id]});
  assert.deepEqual(opened,[publicGames[0].id]);
  allowed = [];
  await mod.exports.handlePublicChoice(store,{...base,values:[publicGames[0].id]});
  assert.equal(opened.length,1);
  assert.equal(acknowledgements,3);
  assert.equal(replies,0,'no private or public response to a selection');
}

async function verifyPersonalChoice() {
  const vm = require('node:vm');
  const mod = {exports:{}};
  vm.runInNewContext(read('src/game-voice-discord.js'), { module:mod, process, Buffer, require: name =>
    name === './i18n' ? { localeFor: () => 'hu' } :
    name === './telemetry' ? { recordError: async () => {} } :
    name === './platform-moderation' ? { commandAccess: async () => {} } : require(name) });
  let allowed = [publicGames[0]], opened = [], updates = [], deleted = 0, acknowledged = 0;
  const store = { context: async () => ({}), getPanelGameContext: async () => allowed,
    openGame: async (_ctx,id) => opened.push(id) };
  const id = voiceStore.GAMING_COMMUNITY_ID;
  const base = { guildId:id, guild:{id}, user:{id:role}, channelId:'123456789012345690',
    client:{user:{id:botId}}, message:{id:'123456789012345691', author:{id:botId}},
    deferReply:async () => {}, deferUpdate:async () => {acknowledged++;},
    editReply:async payload => {updates.push(payload);}, deleteReply:async () => {deleted++;} };
  await mod.exports.handlePersonalChoice(store,{...base,isButton:()=>true},gameVoiceHu);
  assert.equal(updates.length,1);
  assert.equal(updates[0].content,null);
  assert.equal(updates[0].embeds.length,0);
  const menu = updates[0].components[0].toJSON().components[0];
  assert.equal(menu.options.length,1);
  assert.equal(menu.options[0].value,publicGames[0].id);
  assert.equal(deleted,0);
  const select = {...base,isButton:()=>false,customId:menu.custom_id,message:{...base.message,flags:{has:()=>true}}};
  await mod.exports.handlePersonalChoice(store,{...select,values:[publicGames[0].id]},gameVoiceHu);
  assert.deepEqual(opened,[publicGames[0].id]);
  assert.equal(deleted,1);
  allowed = [];
  await mod.exports.handlePersonalChoice(store,{...base,isButton:()=>true},gameVoiceHu);
  assert.equal(updates.length,1);
  assert.equal(deleted,2);
  await mod.exports.handlePersonalChoice(store,{...select,values:[publicGames[0].id]},gameVoiceHu);
  assert.equal(opened.length,1);
  assert.equal(deleted,3);
  assert.equal(acknowledged,2);
}

async function verifySingleCreation() {
  const discord = require('discord.js');
  const vm = require('node:vm');
  const slots = new Map(), rooms = new Map();
  let created = 0, deleted = 0;
  const occupied = new Set();
  const dbQuery = async (sql, args) => {
    if (sql.startsWith('SELECT slot,channel_id,request_id')) return { rows: [...slots.values()] };
    if (sql.startsWith('SELECT channel_id,request_id')) return { rows: slots.has(args[2]) ? [slots.get(args[2])] : [] };
    if (sql.startsWith('INSERT INTO nexabot_game_voice_slots')) {
      slots.set(args[2], { slot: args[2], channel_id: null, request_id: args[3] });
      return { rows: [{ slot: args[2] }] };
    }
    if (sql.startsWith('UPDATE nexabot_game_voice_slots SET channel_id=$5')) {
      slots.set(args[2], { slot: args[2], channel_id: args[4], request_id: null });
      return { rows: [{ channel_id: args[4] }] };
    }
    if (sql.startsWith('UPDATE nexabot_game_voice_slots SET channel_id=NULL')) {
      for (const [slot,row] of slots) if (row.channel_id === args[1]) slots.delete(slot);
      return { rows: [] };
    }
    throw Error('Unexpected query: ' + sql);
  };
  const moduleMock = { exports: {} };
  vm.runInNewContext(read('src/game-voice.js'), { module: moduleMock, require: name =>
    name === './config' ? { dbQuery } : name === './telemetry' ? { recordAudit: async () => {}, recordError: async () => {} } : require(name) });
  const guildId = voiceStore.GAMING_COMMUNITY_ID;
  const guild = { id: guildId, roles: { cache: new Map([[role, {name:'Minecraft'}]]) },
    channels: { fetch: async id => rooms.get(id) || null },
    voiceStates: { cache: { some: predicate => [...occupied].some(channelId => predicate({channelId})) } } };
  const ctx = { guild, settings: { admin_role_id: null }, member: { id: managerRole } };
  const game = { id: '12345678-1234-4123-8123-123456789012', name: 'Minecraft', role_id: role };
  const location = { category: {id: '123456789012345690'}, bot: { id: botId } };
  const create = async (_guild, data) => {
    created++;
    const room = { id: String(123456789012345690n + BigInt(created)), name: data.name,
      type: discord.ChannelType.GuildVoice, guildId, parentId: data.parent,
      delete: async () => { deleted++; rooms.delete(room.id); },
      permissionOverwrites: { cache: new Map(data.permissionOverwrites.map(item => [item.id, {
        type: item.type, allow: new discord.PermissionsBitField(item.allow || 0n), deny: new discord.PermissionsBitField(item.deny || 0n)
      }])) } };
    rooms.set(room.id, room);
    return room;
  };
  const click = () => moduleMock.exports.openOneGamingRoom(ctx, game, location, async () => {}, create);
  assert.equal((await click()).channels.length, 1);
  assert.equal(created, 1);
  assert.equal((await click()).channels.length, 1);
  assert.equal(created, 2);
  for (const id of rooms.keys()) occupied.add(id);
  assert.equal((await click()).deleted, false, 'occupied rooms must not be deleted');
  assert.equal(deleted, 0);
  occupied.delete(slots.get(2).channel_id);
  assert.equal((await click()).deleted, true);
  assert.equal(deleted, 1);
  assert.equal(created, 2);
  assert.equal(rooms.size, 1);
  assert.equal((await click()).created, true);
  assert.equal(created, 3, 'a deleted slot can be recreated with one click');
}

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
verifyTicketOpening().then(verifyPublicChoice).then(verifyPersonalChoice).then(verifySingleCreation).then(verifyBulkConfirmation).then(() => console.log('Game voice panel checks passed.')).catch(error => { console.error(error); process.exitCode = 1; });
