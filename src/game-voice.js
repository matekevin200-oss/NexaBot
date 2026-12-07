'use strict';

const { randomUUID } = require('node:crypto');
const { AuditLogEvent, ChannelType, OverwriteType, PermissionFlagsBits, PermissionsBitField, REST, Routes } = require('discord.js');
const { dbQuery } = require('./config');
const { recordAudit, recordError } = require('./telemetry');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_game_voice_settings (
  guild_id TEXT PRIMARY KEY, category_id TEXT NOT NULL, admin_role_id TEXT,
  panel_channel_id TEXT, panel_message_id TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexabot_game_voice_games (
  id UUID PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES nexabot_game_voice_settings(guild_id),
  name TEXT NOT NULL, role_id TEXT NOT NULL, first_name TEXT NOT NULL, second_name TEXT NOT NULL,
  UNIQUE (guild_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_game_voice_name ON nexabot_game_voice_games(guild_id,lower(name));
CREATE TABLE IF NOT EXISTS nexabot_game_voice_slots (
  guild_id TEXT NOT NULL, game_id UUID NOT NULL, slot SMALLINT NOT NULL CHECK (slot IN (1,2)),
  channel_id TEXT UNIQUE, request_id UUID UNIQUE,
  PRIMARY KEY (guild_id,game_id,slot),
  FOREIGN KEY (guild_id,game_id) REFERENCES nexabot_game_voice_games(guild_id,id),
  CHECK (channel_id IS NULL OR request_id IS NULL)
);
CREATE TABLE IF NOT EXISTS nexabot_game_voice_drafts (
  id TEXT PRIMARY KEY, payload JSONB NOT NULL, expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS nexabot_game_voice_drafts_expiry ON nexabot_game_voice_drafts(expires_at);
CREATE TABLE IF NOT EXISTS nexabot_game_voice_leases (
  guild_id TEXT PRIMARY KEY, token UUID NOT NULL, expires_at TIMESTAMPTZ NOT NULL
);`;

const MAX_GAMES = 25;
const ID = /^\d{16,22}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const VOICE_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect];
const openings = new Map();
const creationClients = new WeakMap();

class GameVoiceError extends Error {
  constructor(status, english, hungarian) {
    super(english);
    this.status = status;
    this.hungarian = hungarian;
  }
}

function fail(status, english, hungarian) {
  throw new GameVoiceError(status, english, hungarian);
}

function busy() {
  fail(409, 'Another game room operation is running. Try again shortly.', 'Már folyamatban van egy játékhangcsatorna-művelet. Próbáld újra rövidesen.');
}

async function query(sql, params = []) {
  const result = await dbQuery(sql, params);
  if (!result) fail(503, 'The game voice database is unavailable.', 'A játékos hangcsatornák adatbázisa nem érhető el.');
  return result;
}

async function getSettings(guildId) {
  return (await query('SELECT * FROM nexabot_game_voice_settings WHERE guild_id=$1', [guildId])).rows[0] || null;
}

async function context(guild, userId) {
  if (!guild || guild.available === false || !ID.test(guild.id) || !ID.test(userId)) {
    fail(403, 'Use this feature inside the Discord server.', 'Ezt a funkciót a Discord-szerveren használhatod.');
  }
  const [member, settings] = await Promise.all([
    guild.members.fetch({ user: userId, force: true }).catch(error => {
      if (Number(error.code) === 10007) return null;
      throw error;
    }),
    getSettings(guild.id)
  ]);
  if (!member || member.user?.bot) fail(403, 'You must be a member of this Discord server.', 'A művelethez a Discord-szerver tagjának kell lenned.');
  const owner = guild.ownerId === member.id;
  const canSetup = owner || Boolean(member.permissions?.has(PermissionFlagsBits.Administrator));
  const manages = canSetup || Boolean(settings?.admin_role_id && member.roles.cache.has(settings.admin_role_id));
  return { guild, member, owner, canSetup, manages, settings };
}

function assertManagement(ctx) {
  if (!ctx.manages) fail(403, 'You need the configured game voice admin role.', 'A művelethez a kijelölt játékhangcsatorna-admin rang kell.');
}

function assertConfigured(ctx) {
  if (!ctx.settings) fail(404, 'Set up the game voice category first.', 'Előbb állítsd be a játékos hangcsatornák kategóriáját.');
}

async function withGuildLock(guildId, run) {
  const token = randomUUID();
  const lease = await query(`INSERT INTO nexabot_game_voice_leases(guild_id,token,expires_at)
    VALUES($1,$2,NOW()+INTERVAL '2 minutes') ON CONFLICT(guild_id) DO UPDATE
    SET token=EXCLUDED.token,expires_at=EXCLUDED.expires_at WHERE nexabot_game_voice_leases.expires_at<=NOW()
    RETURNING token`, [guildId, token]);
  if (!lease.rows.length) busy();
  const renew = async () => {
    const updated = await query(`UPDATE nexabot_game_voice_leases SET expires_at=NOW()+INTERVAL '2 minutes'
      WHERE guild_id=$1 AND token=$2 AND expires_at>NOW() RETURNING token`, [guildId, token]);
    if (!updated.rows.length) busy();
  };
  try {
    return await run(renew);
  } finally {
    await dbQuery('DELETE FROM nexabot_game_voice_leases WHERE guild_id=$1 AND token=$2', [guildId, token]).catch(() => null);
  }
}

async function withGuildLease(ctx, run) {
  return withGuildLock(ctx.guild.id, async renew => run(await context(ctx.guild, ctx.member.id), renew));
}

async function resolveChannel(guild, id) {
  if (!ID.test(id || '')) return null;
  return guild.channels.fetch(id, { force: true }).catch(error => {
    if (Number(error.code) === 10003) return null;
    throw error;
  });
}

async function guildRole(guild, id) {
  if (!ID.test(id || '') || id === guild.id) fail(400, 'Choose a role from this server.', 'Válassz érvényes rangot ezen a szerveren.');
  const role = await guild.roles.fetch(id, { force: true }).catch(error => {
    if (Number(error.code) === 10011) return null;
    throw error;
  });
  if (!role || role.guild?.id && role.guild.id !== guild.id) fail(400, 'That Discord role is unavailable.', 'Ez a Discord-rang nem érhető el.');
  return role.id;
}

async function categoryAndBot(guild, id) {
  const [category, bot] = await Promise.all([resolveChannel(guild, id), guild.members.me || guild.members.fetchMe()]);
  if (category?.type !== ChannelType.GuildCategory || category.guildId !== guild.id) {
    fail(400, 'Choose a Discord category from this server.', 'Válassz kategóriát erről a Discord-szerverről.');
  }
  if (!bot || !category.permissionsFor(bot)?.has([...VOICE_PERMISSIONS, PermissionFlagsBits.ManageChannels])) {
    fail(403, 'NEXA needs View Channel, Connect and Manage Channels in this category.', 'A NEXA-nak a kategóriában látnia és kezelnie kell a csatornákat, valamint csatlakoznia kell tudnia.');
  }
  return { category, bot };
}

function overwrites(guildId, botId, playerRoleId, adminRoleId) {
  const roles = [...new Set([playerRoleId, guildId === GAMING_COMMUNITY_ID ? null : adminRoleId].filter(Boolean))];
  return [
    { id: guildId, type: OverwriteType.Role, deny: VOICE_PERMISSIONS },
    ...roles.map(id => ({ id, type: OverwriteType.Role, allow: VOICE_PERMISSIONS })),
    { id: botId, type: OverwriteType.Member, allow: [...VOICE_PERMISSIONS, PermissionFlagsBits.ManageChannels] }
  ];
}

function safeName(value, limit) {
  const clean = String(value || '').trim().replace(/\s+/gu, ' ');
  if (clean.length < 1 || clean.length > limit || /[\u0000-\u001f\u007f]/u.test(clean)) {
    fail(400, 'Enter a valid game or channel name.', 'Adj meg érvényes játék- vagy csatornanevet.');
  }
  return clean;
}

function validGameId(id) {
  if (!UUID.test(String(id || ''))) fail(404, 'Choose a configured game.', 'Válassz egy beállított játékot.');
  return id;
}

function accessToGame(ctx, game) {
  return ctx.member.roles.cache.has(game.role_id) || (ctx.guild.id !== GAMING_COMMUNITY_ID && ctx.manages);
}

async function listGames(ctx, { manage = false } = {}) {
  if (manage) assertManagement(ctx);
  const result = await query('SELECT * FROM nexabot_game_voice_games WHERE guild_id=$1 ORDER BY lower(name),id', [ctx.guild.id]);
  return result.rows.filter(game => manage || accessToGame(ctx, game));
}

async function getPanelGameContext(ctx, { channelId, messageId }) {
  const settings = await getSettings(ctx.guild.id);
  if (!settings?.panel_message_id || !channelId || !messageId || settings.panel_channel_id !== channelId || settings.panel_message_id !== messageId) {
    fail(403, 'Use the current game voice panel in this server.', 'A szerver aktuális játékhangcsatorna-paneljét használd.');
  }
  return listGames(ctx);
}

async function trackedVoice(guild, channelId) {
  const channel = await resolveChannel(guild, channelId);
  if (channel && (channel.type !== ChannelType.GuildVoice || channel.guildId !== guild.id)) {
    fail(409, 'A saved channel no longer belongs to this game voice pair.', 'Egy mentett csatorna már nem tartozik ehhez a játékhangcsatornához.');
  }
  return channel;
}

const GAMING_VOICE_NAMES = Object.freeze({
  'fortnite': ['│・🪂・・FORTNITE', '│・🪂・・FORTNITE'],
  'valorant': ['│・🎯・・VALORANT', '│・🎯・・VALORANT'],
  'minecraft': ['│・⛏️・・MINECRAFT', '│・⛏️・・MINECRAFT'],
  'roblox': ['│・🎮・・ROBLOX', '│・🎮・・ROBLOX'],
  'cs2': ['│・💣・・CS2', '│・💣・・CS2'],
  'rob run': ['│・💰・・ROB RUN', '│・💰・・ROB RUN'],
  'gta v': ['│・🚘・・GTA V', '╰・🚘・・GTA V']
});

function gamingRoleKey(name) {
  return String(name || '').normalize('NFKC').toLowerCase().replace(/^[^\p{L}\p{N}]+/u, '').trim().replace(/\s+/gu, ' ');
}

function slotName(game, slot, guildId = game.guild_id, roleName = '') {
  if (guildId === GAMING_COMMUNITY_ID) {
    const keys = [gamingRoleKey(roleName), gamingRoleKey(game.name)];
    const key = keys.find(value => Object.hasOwn(GAMING_VOICE_NAMES, value));
    const names = key ? GAMING_VOICE_NAMES[key] : null;
    if (names) return names[slot - 1];
    return safeName('│・🎮・・' + String(game.name).normalize('NFKC').toUpperCase().slice(0, 80), 100);
  }
  return slot === 1 ? game.first_name : game.second_name;
}

async function reconfigure(ctx, games, next, renew, save, permissionsChanged) {
  const guild = ctx.guild;
  const { category, bot } = await categoryAndBot(guild, next.category_id);
  const snapshots = [];
  let writing = false;
  try {
    for (const game of games) {
      const { rows } = await query('SELECT slot,channel_id,request_id FROM nexabot_game_voice_slots WHERE guild_id=$1 AND game_id=$2', [guild.id, game.id]);
      for (const row of rows) {
        if (row.request_id) uncertain();
        if (!row.channel_id) continue;
        await renew();
        const channel = await trackedVoice(guild, row.channel_id);
        if (!channel) continue;
        const change = { name: slotName(game, row.slot, guild.id, guild.roles.cache.get(game.role_id)?.name), parent: category.id, lockPermissions: false };
        if (permissionsChanged) {
          if (!channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageRoles)) {
            fail(403, 'NEXA needs Manage Permissions on the game voice channels to change their roles.', 'A játékhangcsatornák rangjainak módosításához jogosultságkezelés kell a NEXA-nak.');
          }
          change.permissionOverwrites = overwrites(guild.id, bot.id, game.role_id, next.admin_role_id);
        }
        const undo = { name: channel.name, parent: channel.parentId, lockPermissions: false };
        if (permissionsChanged) undo.permissionOverwrites = [...channel.permissionOverwrites.cache.values()].map(item => ({
          id: item.id, type: item.type, allow: item.allow.bitfield, deny: item.deny.bitfield
        }));
        snapshots.push({ channel, undo });
        await channel.edit({ ...change, reason: 'NEXA game voice configuration' });
      }
    }
    await renew();
    writing = true;
    return await save();
  } catch (error) {
    // If the database response was lost, do not roll back a configuration that may already be committed.
    if (!writing) {
      for (const { channel, undo } of snapshots.reverse()) {
        try {
          await renew();
          await channel.edit({ ...undo, reason: 'NEXA game voice configuration rollback' });
        } catch (restoreError) {
          await recordError(restoreError, { command: 'game_voice_rollback', guildId: guild.id, channelId: channel.id }).catch(() => null);
        }
      }
    }
    throw error;
  }
}

async function configure(ctx, { categoryId, adminRoleId }) {
  return withGuildLease(ctx, async (current, renew) => {
    if (!current.canSetup) fail(403, 'Only the server owner or an administrator can configure the category and admin role.', 'A kategóriát és az adminrangot a szervertulajdonos vagy egy Discord-admin állíthatja be.');
    if (categoryId === undefined) assertConfigured(current);
    const guildId = current.guild.id;
    const next = { category_id: categoryId === undefined ? current.settings.category_id : categoryId, admin_role_id: adminRoleId === undefined ? current.settings?.admin_role_id || null : adminRoleId ? await guildRole(current.guild, adminRoleId) : null };
    const save = async () => (await query(`INSERT INTO nexabot_game_voice_settings(guild_id,category_id,admin_role_id)
      VALUES($1,$2,$3) ON CONFLICT(guild_id) DO UPDATE SET category_id=EXCLUDED.category_id,
      admin_role_id=EXCLUDED.admin_role_id,updated_at=NOW() RETURNING *`, [guildId, next.category_id, next.admin_role_id])).rows[0];
    const changed = current.settings && (current.settings.category_id !== next.category_id || current.settings.admin_role_id !== next.admin_role_id);
    const games = changed ? await listGames(current, { manage: true }) : [];
    const settings = await reconfigure(current, games, next, renew, save, current.settings?.admin_role_id !== next.admin_role_id);
    await recordAudit('game_voice_settings_saved', { guildId, actorId: current.member.id, targetId: next.category_id }).catch(() => null);
    return settings;
  });
}

async function saveGame(ctx, { id, name, roleId, firstName, secondName, createOnly = false }) {
  return withGuildLease(ctx, async (current, renew) => {
    assertManagement(current);
    assertConfigured(current);
    const guildId = current.guild.id;
    name = safeName(name, 80);
    const { rows } = await query(`SELECT * FROM nexabot_game_voice_games WHERE guild_id=$1`, [guildId]);
    const old = id ? rows.find(game => game.id === validGameId(id)) : rows.find(game => game.name.toLowerCase() === name.toLowerCase());
    if (id && !old) validGameId(null);
    if (createOnly && old) fail(409, 'This game already exists. Edit it with /jatekvc jatek.', 'Ez a játék már létezik. A /jatekvc jatek paranccsal szerkesztheted.');
    if (!old && rows.length >= MAX_GAMES) fail(409, 'The game menu supports up to 25 games.', 'A játékválasztó menü legfeljebb 25 játékot támogat.');
    if (rows.some(game => game.id !== old?.id && game.name.toLowerCase() === name.toLowerCase())) {
      fail(409, 'A game already uses this name.', 'Már van ilyen nevű játék.');
    }
    const game = {
      id: old?.id || randomUUID(), name, role_id: await guildRole(current.guild, roleId),
      first_name: safeName(firstName || (!old || old.first_name === `${old.name} 1` ? `${name} 1` : old.first_name), 100),
      second_name: safeName(secondName || (!old || old.second_name === `${old.name} 2` ? `${name} 2` : old.second_name), 100)
    };
    if (game.first_name.toLowerCase() === game.second_name.toLowerCase()) {
      fail(400, 'Give the two voice channels different names.', 'Adj eltérő nevet a két hangcsatornának.');
    }
    const save = async () => (await query(`INSERT INTO nexabot_game_voice_games(id,guild_id,name,role_id,first_name,second_name)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,role_id=EXCLUDED.role_id,
      first_name=EXCLUDED.first_name,second_name=EXCLUDED.second_name WHERE nexabot_game_voice_games.guild_id=EXCLUDED.guild_id RETURNING *`,
    [game.id, guildId, name, game.role_id, game.first_name, game.second_name])).rows[0];
    const changed = old && ['role_id', 'first_name', 'second_name'].some(key => old[key] !== game[key]);
    const saved = await reconfigure(current, changed ? [game] : [], current.settings, renew, save, old?.role_id !== game.role_id);
    await recordAudit('game_voice_game_saved', { guildId, actorId: current.member.id, targetId: game.id, metadata: { name, roleId: game.role_id } }).catch(() => null);
    return saved;
  });
}

async function fetchMessage(channel, id) {
  return channel?.messages?.fetch({ message: id, force: true }).catch(error => {
    if (Number(error.code) === 10008) return null;
    throw error;
  });
}

async function validatePanelTarget(ctx, channel) {
  const { guild, member } = ctx;
    const target = await resolveChannel(guild, channel?.id);
    const bot = guild.members.me || await guild.members.fetchMe();
    if (target?.guildId !== guild.id || target.type !== ChannelType.GuildText || !target.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel) ||
        !target.permissionsFor(bot)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      fail(403, 'Choose a server text channel you can see and where NEXA can send the panel.', 'Olyan szöveges csatornát válassz, amelyet látsz, és ahová a NEXA elküldheti a panelt.');
    }
  return { target, bot };
}

async function publishPanel(ctx, channel, payload) {
  return withGuildLease(ctx, async (current, renew) => {
    assertManagement(current);
    assertConfigured(current);
    const { guild, member, settings } = current;
    const { target, bot } = await validatePanelTarget(current, channel);
    const previous = settings.panel_channel_id === target.id && settings.panel_message_id ? await fetchMessage(target, settings.panel_message_id) : null;
    await renew();
    if (previous?.author?.id === bot.id) return previous.edit(payload);
    const message = await target.send(payload);
    try {
      await renew();
      const saved = await query(`UPDATE nexabot_game_voice_settings SET panel_channel_id=$2,panel_message_id=$3,updated_at=NOW()
        WHERE guild_id=$1 RETURNING panel_message_id`, [guild.id, target.id, message.id]);
      if (!saved.rows.length) fail(409, 'The game voice setup changed. Publish the panel again.', 'A játékos hangcsatorna beállítása megváltozott. Küldd ki újra a panelt.');
    } catch (error) {
      const stored = await getSettings(guild.id).catch(() => undefined);
      if (stored?.panel_message_id !== message.id || stored.panel_channel_id !== target.id) {
        if (stored !== undefined) await message.delete().catch(() => null);
        throw error;
      }
    }
    await recordAudit('game_voice_panel_published', { guildId: guild.id, actorId: member.id, targetId: message.id }).catch(() => null);
    return message;
  });
}

function uncertain() {
  fail(409, 'A previous channel creation could not be verified. Ask a server admin to check the Discord audit log.', 'Egy korábbi csatornalétrehozás eredménye nem ellenőrizhető. Kérd meg a szerveradminisztrátort, hogy nézze meg a Discord auditnaplóját.');
}

function requestReason(requestId) {
  return `NEXA game voice ${requestId}`;
}

async function createChannelOnce(guild, { name, type, parent, permissionOverwrites, reason }) {
  const { client } = guild;
  if (!creationClients.has(client)) {
    // Retrying a failed POST after Discord accepted it could create an untracked duplicate.
    creationClients.set(client, new REST({ version: '10', retries: 0 }));
  }
  return creationClients.get(client).setToken(client.token).post(Routes.guildChannels(guild.id), {
    reason,
    body: {
      name, type, parent_id: parent,
      permission_overwrites: permissionOverwrites.map(item => ({
        id: item.id, type: item.type,
        allow: new PermissionsBitField(item.allow || 0n).bitfield.toString(),
        deny: new PermissionsBitField(item.deny || 0n).bitfield.toString()
      }))
    }
  });
}

async function recordChannel(guild, game, slot, requestId, channelId) {
  const result = await query(`UPDATE nexabot_game_voice_slots SET channel_id=$5,request_id=NULL
    WHERE guild_id=$1 AND game_id=$2 AND slot=$3 AND request_id=$4 RETURNING channel_id`, [guild.id, game.id, slot, requestId, channelId]);
  if (!result.rows.length) {
    const current = (await query('SELECT channel_id FROM nexabot_game_voice_slots WHERE guild_id=$1 AND game_id=$2 AND slot=$3', [guild.id, game.id, slot])).rows[0];
    if (current?.channel_id !== channelId) uncertain();
  }
}

async function recoverCreation(guild, bot, game, slot, requestId) {
  if (!bot.permissions.has(PermissionFlagsBits.ViewAuditLog)) uncertain();
  const log = await guild.fetchAuditLogs({ type: AuditLogEvent.ChannelCreate, user: bot.id, limit: 100 });
  const matches = [...log.entries.values()].filter(entry => entry.executorId === bot.id && entry.reason === requestReason(requestId));
  if (matches.length !== 1 || !ID.test(matches[0].targetId || '')) uncertain();
  const room = await trackedVoice(guild, matches[0].targetId);
  await recordChannel(guild, game, slot, requestId, room?.id || null);
  return room;
}

async function enforceRolePrivacy(ctx, game, channel, bot, renew) {
  if (ctx.guild.id !== GAMING_COMMUNITY_ID) return channel;
  const desired = overwrites(ctx.guild.id, bot.id, game.role_id, null);
  const actual = channel.permissionOverwrites.cache;
  const equal = actual.size === desired.length && desired.every(item => {
    const current = actual.get(item.id);
    return current && current.type === item.type &&
      current.allow.bitfield === new PermissionsBitField(item.allow || 0n).bitfield &&
      current.deny.bitfield === new PermissionsBitField(item.deny || 0n).bitfield;
  });
  if (!equal) {
    if (!channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageRoles)) {
      fail(403, 'NEXA needs Manage Permissions to make the existing voice room private.', 'A meglévő VC rangjogosultságainak javításához jogosultságkezelés kell a NEXA-nak.');
    }
    await renew();
    return channel.edit({ permissionOverwrites: desired, reason: 'Gaming Community role-only voice access' });
  }
  return channel;
}

async function openSlot(ctx, game, slot, { category, bot }, renew, createChannel) {
  const guild = ctx.guild;
  await renew();
  const { rows } = await query('SELECT channel_id,request_id FROM nexabot_game_voice_slots WHERE guild_id=$1 AND game_id=$2 AND slot=$3', [guild.id, game.id, slot]);
  const saved = rows[0];
  if (saved?.request_id) {
    const recovered = await recoverCreation(guild, bot, game, slot, saved.request_id);
    if (recovered) return enforceRolePrivacy(ctx, game, recovered, bot, renew);
  } else if (saved?.channel_id) {
    const channel = await trackedVoice(guild, saved.channel_id);
    if (channel) return enforceRolePrivacy(ctx, game, channel, bot, renew);
    await query('UPDATE nexabot_game_voice_slots SET channel_id=NULL WHERE guild_id=$1 AND game_id=$2 AND slot=$3 AND channel_id=$4', [guild.id, game.id, slot, saved.channel_id]);
  }
  await renew();
  const requestId = randomUUID();
  const reserved = await query(`INSERT INTO nexabot_game_voice_slots(guild_id,game_id,slot,request_id)
    VALUES($1,$2,$3,$4) ON CONFLICT(guild_id,game_id,slot) DO UPDATE SET request_id=EXCLUDED.request_id
    WHERE nexabot_game_voice_slots.channel_id IS NULL AND nexabot_game_voice_slots.request_id IS NULL RETURNING slot`,
  [guild.id, game.id, slot, requestId]);
  if (!reserved.rows.length) busy();
  let channel;
  try {
    channel = await createChannel(guild, {
      type: ChannelType.GuildVoice, name: slotName(game, slot, guild.id, guild.roles.cache.get(game.role_id)?.name), parent: category.id,
      permissionOverwrites: overwrites(guild.id, bot.id, game.role_id, ctx.settings.admin_role_id), reason: requestReason(requestId)
    });
  } catch (error) {
    if ([400,401,403,404].includes(error.status) && Number.isInteger(Number(error.code)) && Number(error.code) >= 10000) {
      await query('UPDATE nexabot_game_voice_slots SET request_id=NULL WHERE guild_id=$1 AND game_id=$2 AND slot=$3 AND request_id=$4', [guild.id, game.id, slot, requestId]);
      fail(502, 'Discord refused the channel creation. Check channel permissions and server limits, then try again.', 'A Discord elutasította a csatorna létrehozását. Ellenőrizd a jogosultságokat és a szerver korlátait, majd próbáld újra.');
    }
    throw error;
  }
  if (!ID.test(channel?.id || '') || channel.type !== ChannelType.GuildVoice) uncertain();
  await recordChannel(guild, game, slot, requestId, channel.id);
  await recordAudit('game_voice_channel_created', { guildId: guild.id, actorId: ctx.member.id, targetId: channel.id, metadata: { gameId: game.id, slot } }).catch(() => null);
  return await trackedVoice(guild, channel.id) || channel;
}

async function accessibleGame(ctx, gameId) {
  assertConfigured(ctx);
  const game = (await query('SELECT * FROM nexabot_game_voice_games WHERE guild_id=$1 AND id=$2', [ctx.guild.id, gameId])).rows[0];
  if (!game) validGameId(null);
  if (!accessToGame(ctx, game)) fail(403, 'You need this game’s player role.', 'Ehhez a játékhoz nincs meg a játékosrangod.');
  return game;
}

async function openOneGamingRoom(current, game, location, renew, createChannel) {
  const guild = current.guild;
  const { rows } = await query('SELECT slot,channel_id,request_id FROM nexabot_game_voice_slots WHERE guild_id=$1 AND game_id=$2', [guild.id,game.id]);
  const available = [];
  const existing = [];
  // Resolve both saved slots under the existing guild lock before issuing any new create request.
  for (const slot of [1,2]) {
    const saved = rows.find(row => Number(row.slot) === slot);
    let channel = null;
    if (saved?.request_id) {
      // A previous ambiguous creation must be resolved first; never issue a second POST blindly.
      channel = await recoverCreation(guild, location.bot, game, slot, saved.request_id);
    } else if (saved?.channel_id) {
      channel = await trackedVoice(guild, saved.channel_id);
      if (!channel) await clearTrackedSlot(guild.id, saved.channel_id);
    }
    if (!channel) { available.push(slot); continue; }
    channel = await enforceRolePrivacy(current, game, channel, location.bot, renew);
    const name = slotName(game, slot, guild.id, guild.roles.cache.get(game.role_id)?.name);
    if (channel.name !== name) {
      await renew();
      channel = await channel.edit({ name, reason: 'Gaming Community game voice naming' });
    }
    existing.push(channel);
  }
  if (!available.length) {
    // At the two-room limit a further click removes one empty room, newest slot first.
    // Never delete an occupied room, or a room moved out of the configured category.
    for (const candidate of [...existing].reverse()) {
      if (candidate.parentId !== location.category.id || voiceOccupied(guild, candidate.id)) continue;
      await renew();
      const channel = await trackedVoice(guild, candidate.id);
      if (!channel || channel.parentId !== location.category.id || voiceOccupied(guild, candidate.id)) continue;
      try { await channel.delete('NEXA game voice: empty room removed by player request'); }
      catch (error) { if (Number(error.code) !== 10003) throw error; }
      await clearTrackedSlot(guild.id, channel.id);
      await recordAudit('game_voice_empty_deleted_by_player', { guildId: guild.id, actorId: current.member.id, targetId: channel.id }).catch(() => null);
      return { game, channels: existing.filter(room => room.id !== channel.id), created: false, deleted: true };
    }
    return { game, channels: existing, created: false, deleted: false };
  }
  const channel = await openSlot(current, game, available[0], location, renew, createChannel);
  return { game, channels: [channel], created: true };
}

async function openGame(ctx, gameId, { createChannel = createChannelOnce } = {}) {
  const key = `${ctx.guild.id}:${validGameId(gameId)}`;
  if (openings.has(key)) {
    const active = openings.get(key);
    await accessibleGame(await context(ctx.guild, ctx.member.id), gameId);
    return active;
  }
  const opening = withGuildLease(ctx, async (current, renew) => {
    const game = await accessibleGame(current, gameId);
    const location = await categoryAndBot(current.guild, current.settings.category_id);
    await guildRole(current.guild, game.role_id);
    if (current.guild.id === GAMING_COMMUNITY_ID) return openOneGamingRoom(current, game, location, renew, createChannel);
    const first = await openSlot(current, game, 1, location, renew, createChannel);
    const second = await openSlot(current, game, 2, location, renew, createChannel);
    return { game, channels: [first, second] };
  });
  openings.set(key, opening);
  try {
    return await opening;
  } finally {
    openings.delete(key);
  }
}

const GAMING_COMMUNITY_ID = '1461695326409719966';

// One administrator action stores up to ten role-restricted, on-demand voice pairs.
async function provisionRolePairs(ctx, { categoryId, roleIds }) {
  if (ctx.guild.id !== GAMING_COMMUNITY_ID) fail(403, 'This setup is only available in Gaming Community.', 'Ez a beállítás csak a Gaming Community szerveren használható.');
  const ids = [...new Set(roleIds || [])];
  if (!ids.length || ids.length > 10 || ids.some(id => !ID.test(id) || id === ctx.guild.id)) {
    fail(400, 'Choose between 1 and 10 server roles.', 'Válassz 1–10 szerverrangot. Az @everyone rang nem használható.');
  }
  return withGuildLease(ctx, async (current, renew) => {
    if (!current.canSetup) fail(403, 'Only the server owner or an administrator can create role rooms.', 'A rangokhoz tartozó csatornákat csak a szervertulajdonos vagy admin hozhatja létre.');
    const { guild } = current;
    const location = await categoryAndBot(guild, categoryId);
    const roles = [];
    for (const id of ids) {
      await renew();
      const role = await guild.roles.fetch(id, { force: true });
      if (!role || role.managed || role.id === guild.id) fail(400, 'Choose ordinary server roles, not managed integration roles.', 'Normál szerverrangokat válassz, ne bot- vagy integrációs rangot.');
      roles.push(role);
    }
    const games = (await query('SELECT * FROM nexabot_game_voice_games WHERE guild_id=$1', [guild.id])).rows;
    const plans = [];
    const used = new Set(games.map(game => game.name.toLowerCase()));
    for (const role of roles) {
      const existing = games.filter(game => game.role_id === role.id);
      if (existing.length > 1) fail(409, 'Multiple games already use this role. Resolve that in the existing game settings.', 'Egy kiválasztott ranghoz több játék van mentve. Előbb rendezd a meglévő játékbeállításokat.');
      if (existing.length) { plans.push({ role, game: existing[0], existing: true }); continue; }
      let name = safeName(role.name.trim().slice(0, 80), 80);
      if (used.has(name.toLowerCase())) name = safeName(name.slice(0, 55) + ' (' + role.id + ')', 80);
      if (used.has(name.toLowerCase())) fail(409, 'A saved game already uses this name.', 'Már van ilyen nevű mentett játék.');
      used.add(name.toLowerCase());
      const game = { id: randomUUID(), name, role_id: role.id };
      game.first_name = slotName(game, 1, guild.id, role.name);
      game.second_name = slotName(game, 2, guild.id, role.name);
      plans.push({ role, game, existing: false });
    }
    if (games.length + plans.filter(plan => !plan.existing).length > MAX_GAMES) fail(409, 'At most 25 game role pairs can be stored.', 'Legfeljebb 25 játékos rangpár menthető összesen.');
    if (!current.settings) {
      await renew();
      current.settings = (await query('INSERT INTO nexabot_game_voice_settings(guild_id,category_id) VALUES($1,$2) RETURNING *', [guild.id, categoryId])).rows[0];
    }
    if (current.settings.category_id !== categoryId) {
      const next = { ...current.settings, category_id: categoryId };
      const save = async () => (await query('UPDATE nexabot_game_voice_settings SET category_id=$2,updated_at=NOW() WHERE guild_id=$1 RETURNING *', [guild.id, categoryId])).rows[0];
      current.settings = await reconfigure(current, games, next, renew, save, true);
    }
    const results = [];
    for (const plan of plans) {
      let game = plan.game;
      try {
        await renew();
        if (!plan.existing) {
          game = (await query('INSERT INTO nexabot_game_voice_games(id,guild_id,name,role_id,first_name,second_name) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [game.id, guild.id, game.name, game.role_id, game.first_name, game.second_name])).rows[0];
        }
        // Setup saves roles only. Rooms are created exclusively through the member panel.
        const { rows } = await query('SELECT slot,channel_id FROM nexabot_game_voice_slots WHERE guild_id=$1 AND game_id=$2', [guild.id, game.id]);
        for (const row of rows) {
          if (!row.channel_id) continue;
          let channel = await trackedVoice(guild, row.channel_id);
          if (!channel) continue;
          channel = await enforceRolePrivacy(current, game, channel, location.bot, renew);
          const name = slotName(game, Number(row.slot), guild.id, plan.role.name);
          if (channel.name !== name) { await renew(); await channel.edit({ name, reason: 'Gaming Community game voice naming' }); }
        }
        results.push({ roleId: plan.role.id, channels: [], configured: true });
      } catch (error) {
        await recordError(error, { command: 'game_voice_role_pairs', guildId: guild.id, userId: current.member.id }).catch(() => null);
        results.push({ roleId: plan.role.id, error: error.hungarian || 'A létrehozás nem fejeződött be. Ismételd meg a parancsot; a mentett csatornák megmaradnak.' });
      }
    }
    return results;
  });
}

// Only database-tracked Gaming Community rooms are eligible for automatic deletion.
const EMPTY_VOICE_MS = 10 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 5000;
const cleanupClients = new WeakMap();

function nextEmptySince(previous, occupied, now) {
  return occupied ? null : previous ?? now;
}

function emptyVoiceDue(since, now) {
  return since != null && now - since >= EMPTY_VOICE_MS;
}

function voiceOccupied(guild, channelId) {
  return guild.voiceStates.cache.some(state => state.channelId === channelId);
}

async function clearTrackedSlot(guildId, channelId) {
  await query('UPDATE nexabot_game_voice_slots SET channel_id=NULL WHERE guild_id=$1 AND channel_id=$2 AND request_id IS NULL', [guildId, channelId]);
}

function startCleanup(client) {
  if (cleanupClients.has(client)) return cleanupClients.get(client);
  const empty = new Map();
  let scanning = false;
  let generation = 0;
  let disconnected = false;
  const reset = () => { empty.clear(); generation++; };
  const relevantShard = shardId => client.guilds.cache.get(GAMING_COMMUNITY_ID)?.shardId === shardId;
  client.on('shardDisconnect', (_event, shardId) => { if (relevantShard(shardId)) { disconnected = true; reset(); } });
  client.on('shardResume', shardId => { if (relevantShard(shardId)) { disconnected = false; reset(); } });
  client.on('shardReady', shardId => { if (relevantShard(shardId)) { disconnected = false; reset(); } });
  client.on('voiceStateUpdate', (oldState, newState) => {
    const guild = newState.guild || oldState.guild;
    if (guild?.id !== GAMING_COMMUNITY_ID || oldState.channelId === newState.channelId) return;
    for (const id of [oldState.channelId, newState.channelId]) {
      if (!id || !empty.has(id)) continue;
      empty.set(id, nextEmptySince(empty.get(id), voiceOccupied(guild, id), Date.now()));
    }
  });
  client.on('channelDelete', channel => {
    if (channel.guildId === GAMING_COMMUNITY_ID) empty.delete(channel.id);
  });

  async function sweep() {
    if (scanning) return;
    const guild = client.guilds.cache.get(GAMING_COMMUNITY_ID);
    if (!client.isReady() || !guild || !guild.available || disconnected) { reset(); return; }
    scanning = true;
    const version = generation;
    try {
      const { rows } = await query(`SELECT s.channel_id, g.role_id, c.category_id
        FROM nexabot_game_voice_slots s
        JOIN nexabot_game_voice_games g ON g.guild_id=s.guild_id AND g.id=s.game_id
        JOIN nexabot_game_voice_settings c ON c.guild_id=s.guild_id
        WHERE s.guild_id=$1 AND s.channel_id IS NOT NULL AND s.request_id IS NULL`, [GAMING_COMMUNITY_ID]);
      if (version !== generation) return;
      const tracked = new Set(rows.map(row => row.channel_id));
      for (const id of empty.keys()) if (!tracked.has(id)) empty.delete(id);
      for (const row of rows) {
        if (version !== generation || disconnected || !guild.available) break;
        const id = row.channel_id;
        const room = guild.channels.cache.get(id);
        if (!room || room.type !== ChannelType.GuildVoice || room.parentId !== row.category_id) { empty.delete(id); continue; }
        const now = Date.now();
        const since = nextEmptySince(empty.get(id), voiceOccupied(guild, id), now);
        empty.set(id, since);
        if (!emptyVoiceDue(since, now)) continue;
        try {
          await withGuildLock(guild.id, async renew => {
            const saved = (await query(`SELECT s.channel_id,c.category_id FROM nexabot_game_voice_slots s
              JOIN nexabot_game_voice_settings c ON c.guild_id=s.guild_id
              WHERE s.guild_id=$1 AND s.channel_id=$2 AND s.request_id IS NULL`, [guild.id,id])).rows[0];
            if (!saved) { empty.delete(id); return; }
            const channel = await trackedVoice(guild, id);
            if (!channel) { await clearTrackedSlot(guild.id,id); empty.delete(id); return; }
            if (channel.parentId !== saved.category_id) { empty.delete(id); return; }
            await renew();
            // Recheck after all asynchronous operations; a join cancels the timer.
            if (version !== generation || disconnected || !guild.available || !client.isReady()) return;
            if (voiceOccupied(guild,id)) { empty.set(id,null); return; }
            if (!emptyVoiceDue(empty.get(id),Date.now())) return;
            try { await channel.delete('NEXA game voice: empty for 10 minutes'); }
            catch (error) { if (Number(error.code) !== 10003) throw error; }
            await clearTrackedSlot(guild.id,id);
            empty.delete(id);
            await recordAudit('game_voice_empty_deleted', { guildId:guild.id, targetId:id }).catch(() => null);
          });
        } catch (error) {
          if (error.status !== 409) await recordError(error, { command:'game_voice_cleanup',guildId:guild.id,channelId:id }).catch(() => null);
        }
      }
    } catch (error) {
      // If the database or gateway is unavailable, do not infer uninterrupted emptiness.
      reset();
      await recordError(error, { command:'game_voice_cleanup',guildId:guild.id }).catch(() => null);
    } finally { scanning = false; }
  }
  const timer = setInterval(() => { void sweep(); }, CLEANUP_INTERVAL_MS);
  timer.unref();
  cleanupClients.set(client, timer);
  void sweep();
  return timer;
}

async function saveDraft(draft) {
  await query('DELETE FROM nexabot_game_voice_drafts WHERE expires_at<=NOW()');
  await query('INSERT INTO nexabot_game_voice_drafts(id,payload,expires_at) VALUES($1,$2::jsonb,to_timestamp($3/1000.0))',
    [draft.id, JSON.stringify(draft), draft.expiresAt]);
}

async function loadDraft(id) {
  return (await query('SELECT payload FROM nexabot_game_voice_drafts WHERE id=$1 AND expires_at>NOW()', [id])).rows[0]?.payload || null;
}

async function advanceDraft(draft, previousVersion) {
  const result = await query(`UPDATE nexabot_game_voice_drafts SET payload=$2::jsonb WHERE id=$1 AND expires_at>NOW()
    AND (payload->>'version')::integer=$3 AND NOT COALESCE((payload->>'busy')::boolean,false) RETURNING id`,
    [draft.id, JSON.stringify(draft), previousVersion]);
  return result.rows.length === 1;
}

async function deleteDraft(id) {
  await query('DELETE FROM nexabot_game_voice_drafts WHERE id=$1', [id]);
}

module.exports = { SCHEMA, GameVoiceError, context, getSettings, configure, listGames, saveGame, publishPanel, validatePanelTarget, getPanelGameContext, openGame, provisionRolePairs, GAMING_COMMUNITY_ID, accessToGame, overwrites, startCleanup, nextEmptySince, emptyVoiceDue, EMPTY_VOICE_MS, slotName, openOneGamingRoom, saveDraft, loadDraft, advanceDraft, deleteDraft };
