const { ChannelType, OverwriteType, PermissionFlagsBits: P, PermissionsBitField, REST, Routes } = require('discord.js');
const { dbQuery, getGuildConfig, setGuildConfig } = require('./config');
const { recordAudit } = require('./telemetry');
const { RP_ROLES, RP_CATEGORIES } = require('./rp-server-plan');

const SCHEMA = `CREATE TABLE IF NOT EXISTS nexabot_rp_server_runs (
  guild_id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('running','completed','failed')),
  resources JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

const read = [P.ViewChannel, P.ReadMessageHistory, P.UseApplicationCommands];
const write = [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads, P.AddReactions];
const voice = [P.Connect, P.Speak];
const publicWrite = [P.SendMessages, P.AddReactions];
const botAccess = [P.ViewChannel, P.ReadMessageHistory, P.SendMessages, P.ManageChannels, P.ManageRoles];
const moderation = [P.ManageMessages, P.ManageThreads];
const reason = 'NEXA — RP szerver alapstruktúra';

function flags(values) {
  return new PermissionsBitField(values).bitfield.toString();
}

function overwrite(id, type, allow, deny = []) {
  return { id, type, allow: flags(allow), deny: flags(deny) };
}

function permissionsFor(guild, bot, roles, { access }, channel) {
  const readonly = channel?.readonly;
  const isVoice = !channel || channel.type === ChannelType.GuildVoice;
  const accessRoles = access || ['lead', 'moderator'];
  const rules = accessRoles.map(key => {
    const staff = ['lead', 'moderator'].includes(key);
    const granted = [...read, ...(!readonly || staff ? publicWrite : []), ...(isVoice ? voice : []), ...(staff ? moderation : [])];
    return overwrite(roles[key], OverwriteType.Role, granted);
  });
  const publicPermissions = [...read, ...(readonly ? [] : publicWrite), ...(isVoice ? voice : [])];
  const everyone = access
    ? overwrite(guild.id, OverwriteType.Role, [], [P.ViewChannel, P.Connect, ...(readonly ? write : [])])
    : overwrite(guild.id, OverwriteType.Role, publicPermissions, readonly ? write : []);
  return [everyone, overwrite(bot.id, OverwriteType.Member, botAccess), ...rules];
}

async function query(sql, params) {
  const result = await dbQuery(sql, params);
  if (!result) throw new Error('Az RP telepítéshez működő adatbázis szükséges.');
  return result;
}

function validateSpace(existingRoles, existingChannels, bot, replaceLegacy) {
  const channelCount = RP_CATEGORIES.reduce((count, item) => count + item.channels.length + 1, 0);
  if (existingRoles.size + RP_ROLES.length > 250 || existingChannels.size + channelCount > 500) {
    throw new Error('Kevés a szabad rang- vagy csatornahely az RP telepítéshez.');
  }
  const requested = new PermissionsBitField([...botAccess, ...read, ...write, ...voice, ...moderation, ...RP_ROLES.flatMap(role => role.permissions)]);
  const missing = bot?.permissions.missing(requested) || requested.toArray();
  if (missing.length) throw new Error(`A NEXA hiányzó Discord-jogai: ${missing.join(', ')}.`);
  if (replaceLegacy) return;
  const normalize = name => name.trim().normalize('NFC').toLocaleLowerCase('hu');
  const roleNames = new Set(existingRoles.map(role => normalize(role.name)));
  const categoryNames = new Set(existingChannels.filter(channel => channel.type === ChannelType.GuildCategory).map(channel => normalize(channel.name)));
  const collision = RP_ROLES.find(role => roleNames.has(normalize(role.name)))
    || RP_CATEGORIES.find(category => categoryNames.has(normalize(category.name)));
  if (collision) throw new Error(`Már létezik ilyen nevű rang vagy kategória: ${collision.name}.`);
}

function verify(roles, channels, candidates) {
  for (const spec of RP_ROLES) {
    const role = roles.get(candidates.roles[spec.key]);
    if (!role || role.name !== spec.name || role.permissions.bitfield.toString() !== flags(spec.permissions)) {
      throw new Error(`A Discord-rang ellenőrzése sikertelen (${spec.key}).`);
    }
  }
  for (const [key, spec] of candidates.channelSpecs) {
    const channel = channels.get(candidates.categories[key] || candidates.channels[key]);
    if (!channel || channel.type !== spec.type || channel.parentId !== (spec.parent_id || null) || channel.name !== spec.name) {
      throw new Error(`A Discord-csatorna ellenőrzése sikertelen (${key}).`);
    }
    const rules = channel.permissionOverwrites.cache;
    if (rules.size !== spec.permission_overwrites.length || !spec.permission_overwrites.every(rule => {
      const actual = rules.get(rule.id);
      return actual?.type === rule.type && actual.allow.bitfield.toString() === rule.allow && actual.deny.bitfield.toString() === rule.deny;
    })) throw new Error(`A Discord-csatornajogok ellenőrzése sikertelen (${key}).`);
  }
}

async function wireRpConfig(guild, resources, deleted) {
  const { channels, roles } = resources;
  const stored = (await query('SELECT config FROM nexabot_guild_configs WHERE guild_id=$1', [guild.id])).rows[0];
  const config = stored?.config || getGuildConfig(guild.id);
  const removedChannels = new Set(deleted.channels);
  const removedRoles = new Set(deleted.roles);
  const activeChannels = Object.fromEntries(Object.entries(config.channels || {}).filter(([, id]) => !removedChannels.has(id)));
  const activeRoles = Object.fromEntries(Object.entries(config.roles || {}).filter(([, id]) => !removedRoles.has(id)));
  const mappedChannels = { logs: channels.mod_log, securityLogs: channels.server_log, announcements: channels.news };
  for (const [key, id] of Object.entries(mappedChannels)) if (!activeChannels[key]) activeChannels[key] = id;
  if (!activeRoles.staff) activeRoles.staff = roles.moderator;
  try {
    await setGuildConfig(guild.id, { ...config, channels: activeChannels, roles: activeRoles }, {
      actorId: guild.client.user.id, expectedConfig: stored?.config, expectedMissing: !stored
    });
  } catch (error) {
    if (error.status === 409) return false;
    throw error;
  }
  return activeChannels.logs === channels.mod_log && activeChannels.securityLogs === channels.server_log;
}

function legacyResources(guild, roles, channels, bot) {
  return {
    channels: [...channels.values()].sort((a, b) => Number(a.type === ChannelType.GuildCategory) - Number(b.type === ChannelType.GuildCategory)).map(channel => channel.id),
    roles: [...roles.values()].filter(role => role.id !== guild.id && !role.managed && !bot.roles.cache.has(role.id)).map(role => role.id)
  };
}

async function removeLegacy(guild, resources, legacy) {
  // Discord preserves the designated Community channels until replacements take over.
  const replacements = {};
  if (legacy.channels.includes(guild.rulesChannelId)) replacements.rulesChannel = resources.channels.rules;
  if (legacy.channels.includes(guild.publicUpdatesChannelId)) replacements.publicUpdatesChannel = resources.channels.server_log;
  if (Object.keys(replacements).length) {
    await guild.edit({ ...replacements, reason }).catch(error => {
      console.warn(`NEXA RP: a Discord Community-csatornák átállítása sikertelen (${guild.id}, ${error.code || error.status || 'hiba'}).`);
    });
  }
  const [roles, channels] = await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
  const deleted = { channels: [], roles: [] };
  const skipped = { channels: [], roles: [] };
  const remove = async (kind, id, entity, allowed) => {
    if (!entity) return deleted[kind].push(id);
    if (!allowed) return skipped[kind].push(id);
    try {
      await entity.delete('NEXA — jóváhagyott RP-szervercsere');
      deleted[kind].push(id);
    } catch (error) {
      if ([10003, 10011].includes(Number(error.code))) deleted[kind].push(id);
      else skipped[kind].push(id);
    }
  };
  for (const id of legacy.channels) {
    const channel = channels.get(id);
    await remove('channels', id, channel, channel?.deletable);
  }
  for (const id of legacy.roles) {
    const role = roles.get(id);
    await remove('roles', id, role, role?.editable && !guild.members.me?.roles.cache.has(id));
  }
  return { deleted, skipped };
}

async function provisionRpServer(guild, { replaceLegacy = false } = {}) {
  if (!guild?.id || guild.id !== String(process.env.NEXA_RP_INSTALL_GUILD || '').trim()
      || (replaceLegacy && process.env.NEXA_RP_REPLACE_LEGACY_GUILD !== guild.id)) {
    throw new Error('Ez a Discord-szerver nincs kijelölve az RP telepítéshez.');
  }
  const existing = (await query('SELECT state,summary FROM nexabot_rp_server_runs WHERE guild_id=$1', [guild.id])).rows[0];
  if (existing?.state === 'completed') return existing.summary;
  if (existing) throw new Error('Az előző RP telepítés ellenőrzésre vár.');
  const [existingRoles, existingChannels, bot] = await Promise.all([guild.roles.fetch(), guild.channels.fetch(), guild.members.fetchMe({ force: true })]);
  validateSpace(existingRoles, existingChannels, bot, replaceLegacy);
  const legacy = replaceLegacy ? legacyResources(guild, existingRoles, existingChannels, bot) : { roles: [], channels: [] };
  const reserved = await query(`INSERT INTO nexabot_rp_server_runs (guild_id,state) VALUES ($1,'running')
    ON CONFLICT DO NOTHING RETURNING guild_id`, [guild.id]);
  if (!reserved.rows.length) throw new Error('Ezen a szerveren már folyamatban van az RP telepítés.');

  const resources = { roles: {}, categories: {}, channels: {}, legacy };
  const remember = () => query('UPDATE nexabot_rp_server_runs SET resources=$2::jsonb,updated_at=NOW() WHERE guild_id=$1',
    [guild.id, JSON.stringify(resources)]);
  const channelSpecs = new Map();
  try {
    if (replaceLegacy) {
      const { captureGuildState, createSnapshot } = require('./chronoguard');
      const state = await captureGuildState(guild, { strict: true });
      const snapshot = await createSnapshot(guild, { source: 'rp-rebuild', createdBy: guild.client.user.id, state });
      resources.snapshotId = String(snapshot.id);
      await remember();
    }
    // A repeated POST after an uncertain response could duplicate a Discord resource.
    const rest = new REST({ version: '10', retries: 0 }).setToken(guild.client.token);
    for (const spec of RP_ROLES) {
      const role = await rest.post(Routes.guildRoles(guild.id), { reason, body: {
        name: spec.name, colors: { primary_color: spec.color }, permissions: flags(spec.permissions),
        hoist: Boolean(spec.hoist), mentionable: false
      } });
      resources.roles[spec.key] = role.id;
      await remember();
    }

    const createChannel = async (target, key, data) => {
      const channel = await rest.post(Routes.guildChannels(guild.id), { reason, body: data });
      target[key] = channel.id;
      channelSpecs.set(key, data);
      await remember();
    };
    for (const category of RP_CATEGORIES) {
      await createChannel(resources.categories, category.key, { name: category.name, type: ChannelType.GuildCategory,
        permission_overwrites: permissionsFor(guild, bot, resources.roles, category) });
      for (const channel of category.channels) {
        const data = { name: channel.name, type: channel.type, parent_id: resources.categories[category.key],
          permission_overwrites: permissionsFor(guild, bot, resources.roles, category, channel) };
        if (channel.topic) data.topic = channel.topic;
        await createChannel(resources.channels, channel.key, data);
      }
    }
    const [roles, channels] = await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
    verify(roles, channels, { ...resources, channelSpecs });
    const empty = { roles: [], channels: [] };
    const { deleted, skipped } = replaceLegacy ? await removeLegacy(guild, resources, legacy) : { deleted: empty, skipped: empty };
    if (replaceLegacy) {
      const [afterRoles, afterChannels] = await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
      verify(afterRoles, afterChannels, { ...resources, channelSpecs });
      if (deleted.channels.some(id => afterChannels.has(id)) || deleted.roles.some(id => afterRoles.has(id))) {
        throw new Error('A régi elemek törlését a Discord még nem igazolta vissza.');
      }
    }
    const summary = {
      roles: RP_ROLES.length, categories: RP_CATEGORIES.length, channels: Object.keys(resources.channels).length,
      deletedChannels: deleted.channels.length, deletedRoles: deleted.roles.length,
      skippedChannels: skipped.channels, skippedRoles: skipped.roles,
      logsConnected: await wireRpConfig(guild, resources, deleted), firstChannelId: resources.channels.rules, snapshotId: resources.snapshotId || null
    };
    await query("UPDATE nexabot_rp_server_runs SET state='completed',summary=$2::jsonb,updated_at=NOW() WHERE guild_id=$1", [guild.id, JSON.stringify(summary)]);
    await recordAudit('rp_server_provisioned', { guildId: guild.id, actorId: guild.client.user.id, metadata: summary });
    return summary;
  } catch (error) {
    await dbQuery("UPDATE nexabot_rp_server_runs SET state='failed',updated_at=NOW() WHERE guild_id=$1 AND state='running'", [guild.id]).catch(() => null);
    throw error;
  }
}

async function runConfiguredRpProvision(client) {
  const guildId = String(process.env.NEXA_RP_INSTALL_GUILD || '').trim();
  if (!guildId) return;
  if (!/^\d{16,22}$/.test(guildId)) throw new Error('Érvénytelen RP-szerverazonosító.');
  const guild = client.guilds.cache.get(guildId);
  if (!guild?.available) throw new Error(`A célzott Discord-szerver nem érhető el (${guildId}).`);
  const result = await provisionRpServer(guild, { replaceLegacy: process.env.NEXA_RP_REPLACE_LEGACY_GUILD === guildId });
  console.log(`NEXA RP telepítés ellenőrizve (${guildId}): ${JSON.stringify(result)}`);
}

module.exports = { SCHEMA, provisionRpServer, runConfiguredRpProvision };
