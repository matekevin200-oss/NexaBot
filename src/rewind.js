'use strict';

const { randomUUID } = require('node:crypto');
const { AuditLogEvent, ChannelType, Events, PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const { dbQuery, getGuildConfig, isPersistentStore, sanitizeConfig, setGuildConfig } = require('./config');
const { recordAudit, recordError } = require('./telemetry');
const { applySnapshotChanges, captureGuildState, compareGuildStates, stateFingerprint, SNAPSHOT_SCHEMA } = require('./chronoguard');
const backup = require('./rewind-backup');

const SETTINGS = ['language', 'commandLanguage', 'modules', 'channels', 'roles', 'messages', 'logging', 'protection'];
const AUDIT_ACTIONS = new Map([
  [AuditLogEvent.RoleCreate, 'Rang létrehozása'], [AuditLogEvent.RoleUpdate, 'Rang módosítása'],
  [AuditLogEvent.RoleDelete, 'Rang törlése'], [AuditLogEvent.ChannelCreate, 'Csatorna létrehozása'],
  [AuditLogEvent.ChannelUpdate, 'Csatorna módosítása'], [AuditLogEvent.ChannelDelete, 'Csatorna törlése'],
  [AuditLogEvent.ChannelOverwriteCreate, 'Csatornajogosultság hozzáadása'],
  [AuditLogEvent.ChannelOverwriteUpdate, 'Csatornajogosultság módosítása'],
  [AuditLogEvent.ChannelOverwriteDelete, 'Csatornajogosultság törlése']
]);
const CHANNEL_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildCategory,
  ChannelType.GuildAnnouncement, ChannelType.GuildStageVoice, ChannelType.GuildForum, ChannelType.GuildMedia]);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function query(sql, values = []) {
  if (!isPersistentStore()) fail(503, 'A Rewind tartós adatbázist igényel.');
  const result = await dbQuery(sql, values);
  if (!result) fail(503, 'A Rewind adatbázisa átmenetileg nem érhető el.');
  return result;
}

function savedSettings(config) {
  return Object.fromEntries(SETTINGS.filter((key) => config?.[key] !== undefined).map((key) => [key, config[key]]));
}

async function capture(guild) {
  const state = await captureGuildState(guild, { strict: true });
  state.settings = savedSettings(getGuildConfig(guild.id));
  return state;
}

async function saveSnapshot(guildId, state, source, actorId = null) {
  const hash = stateFingerprint(state);
  const storedState = backup.enabled() ? backup.seal(guildId, state) : state;
  return query(`INSERT INTO nexabot_rewind_snapshots(guild_id,actor_id,source,fingerprint,state)
    SELECT $1,$2,$3,$4,$5::jsonb WHERE $3 <> 'automatic' OR $4 IS DISTINCT FROM
    (SELECT fingerprint FROM nexabot_rewind_snapshots WHERE guild_id=$1 ORDER BY id DESC LIMIT 1)`,
  [guildId, actorId, source, hash, JSON.stringify(storedState)]);
}

async function manualSnapshot(guild, actorId) {
  await saveSnapshot(guild.id, await capture(guild), 'manual', actorId);
}

async function snapshot(guildId, id) {
  if (!/^\d{1,18}$/.test(String(id))) fail(400, 'Válassz érvényes pillanatképet.');
  const row = (await query('SELECT * FROM nexabot_rewind_snapshots WHERE guild_id=$1 AND id=$2', [guildId, id])).rows[0];
  if (!row) fail(404, 'A pillanatkép nem található.');
  if (backup.isSealed(row.state)) {
    row.state = backup.open(guildId, row.state);
    if (row.fingerprint !== stateFingerprint(row.state)) fail(409, 'A mentés ellenőrzőösszege nem egyezik.');
  }
  return row;
}

async function requireOwner(guild, actorId) {
  const fresh = await guild.fetch();
  if (fresh.ownerId !== actorId) fail(403, 'A művelethez szervertulajdonosi jogosultság kell.');
}

async function exportSnapshot(guild, actorId, id) {
  await requireOwner(guild, actorId);
  const row = await snapshot(guild.id, id);
  const file = JSON.stringify(backup.seal(guild.id, row.state));
  if (Buffer.byteLength(file) > backup.MAX_FILE_BYTES) fail(413, 'Ez a mentés meghaladja a hordozható fájlméretet.');
  await recordAudit('rewind_backup_export', { guildId: guild.id, actorId, metadata: { snapshotId: String(row.id) } });
  return file;
}

async function importSnapshot(guild, actorId, file) {
  await requireOwner(guild, actorId);
  if (Buffer.byteLength(file) > backup.MAX_FILE_BYTES) fail(413, 'A Rewind mentés mérete legfeljebb 8 MiB lehet.');
  let envelope;
  try { envelope = JSON.parse(file); } catch { fail(400, 'A Rewind mentés nem olvasható JSON-fájl.'); }
  const state = backup.open(guild.id, envelope);
  if (state?.schema !== SNAPSHOT_SCHEMA || state.guild?.id !== guild.id ||
      !Array.isArray(state.roles) || !Array.isArray(state.channels) ||
      !state.settings || typeof state.settings !== 'object' || Array.isArray(state.settings) ||
      Object.keys(state.settings).some(key => !SETTINGS.includes(key)) ||
      state.channels.some(channel => !Array.isArray(channel?.permissionOverwrites))) {
    fail(400, 'A mentésben tárolt szerverállapot nem támogatott.');
  }
  const saved = await query(`INSERT INTO nexabot_rewind_snapshots(guild_id,actor_id,source,fingerprint,state)
    VALUES($1,$2,'import',$3,$4)
    ON CONFLICT(guild_id,fingerprint) WHERE source='import' DO UPDATE SET fingerprint=EXCLUDED.fingerprint
    RETURNING id`, [guild.id, actorId, stateFingerprint(state), JSON.stringify(backup.seal(guild.id, state))]);
  const id = String(saved.rows[0].id);
  await recordAudit('rewind_backup_import', { guildId: guild.id, actorId, metadata: { snapshotId: id } });
  return id;
}

async function replacementIds(guildId) {
  const rows = (await query('SELECT kind,original_id,replacement_id FROM nexabot_rewind_replacements WHERE guild_id=$1', [guildId])).rows;
  return new Map(rows.map((row) => [row.kind + ':' + row.original_id, row.replacement_id]));
}

function remapSettings(settings, mapped) {
  const result = structuredClone(settings);
  for (const [key, kind] of [['roles', 'role'], ['channels', 'channel']]) {
    if (result[key]) {
      result[key] = Object.fromEntries(Object.entries(result[key]).map(([name, id]) => [name, mapped.get(kind + ':' + id) || id]));
    }
  }
  return result;
}

function remapSnapshot(state, current, mapped) {
  const roles = new Set(current.roles.map((item) => item.id));
  const channels = new Set(current.channels.map((item) => item.id));
  const liveMap = new Map();
  for (const [key, replacement] of mapped) {
    const kind = key.split(':')[0];
    const available = kind === 'role' ? roles : channels;
    if (available.has(key.slice(kind.length + 1))) continue;
    const visited = new Set([key]);
    let id = replacement;
    while (id && !available.has(id)) {
      const next = kind + ':' + id;
      if (visited.has(next)) break;
      visited.add(next);
      id = mapped.get(next);
    }
    if (available.has(id)) liveMap.set(key, id);
  }
  const roleId = (id) => roles.has(id) ? id : liveMap.get('role:' + id) || id;
  const channelId = (id) => channels.has(id) ? id : liveMap.get('channel:' + id) || id;
  return {
    ...state,
    roles: state.roles.map((role) => ({ ...role, id: roleId(role.id) })),
    channels: state.channels.map((channel) => ({
      ...channel, id: channelId(channel.id), parentId: channelId(channel.parentId),
      permissionOverwrites: channel.permissionOverwrites.map((item) => item.type === 0 ? { ...item, id: roleId(item.id) } : item)
    })),
    settings: remapSettings(state.settings, liveMap)
  };
}

function readable(value) {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'igen' : 'nem';
  return String(typeof value === 'object' ? JSON.stringify(value) : value).slice(0, 170);
}

function fieldChanges(before, after, fields) {
  return fields.filter((field) => stateFingerprint({ value: before?.[field] }) !== stateFingerprint({ value: after?.[field] }))
    .map((field) => {
      const format = (value) => field === 'permissions' ? (new PermissionsBitField(BigInt(value || '0')).toArray().join(', ') || '—') : readable(value);
      return `${field}: ${format(before?.[field])} → ${format(after?.[field])}`;
    });
}

function buildDiff(guild, target, current) {
  const diff = compareGuildStates(target, current, {}, { positions: true });
  const desiredRoles = new Map(target.roles.map((role) => [role.id, role]));
  const desiredChannels = new Map(target.channels.map((channel) => [channel.id, channel]));
  const currentRoles = new Map(current.roles.map((role) => [role.id, role]));
  const currentChannels = new Map(current.channels.map((channel) => [channel.id, channel]));
  const member = guild.members.me;
  for (const change of diff.changes) {
    const { kind, targetId, change: action } = change;
    change.key = kind + ':' + targetId;
    if (action === 'modified' && kind === 'role') {
      change.values = fieldChanges(currentRoles.get(targetId), desiredRoles.get(targetId), ['name', 'color', 'hoist', 'mentionable', 'permissions', 'position']);
    }
    if (action === 'modified' && kind === 'channel') {
      change.values = fieldChanges(currentChannels.get(targetId), desiredChannels.get(targetId),
        ['name', 'parentId', 'position', 'topic', 'nsfw', 'rateLimitPerUser', 'bitrate', 'userLimit', 'permissionOverwrites']);
    }
    if (kind === 'role' && change.recoverable) {
      const role = currentRoles.has(targetId) ? guild.roles.cache.get(targetId) : null;
      const desired = desiredRoles.get(targetId);
      const grants = BigInt(desired.permissions) & ~BigInt(role?.permissions.bitfield || 0);
      if (member?.roles.cache.has(targetId) && targetId !== guild.id ||
          !member?.permissions.has(PermissionFlagsBits.ManageRoles) || !member.permissions.has(grants) ||
          (targetId !== guild.id && desired.position !== role?.position && desired.position >= member.roles.highest.position) ||
          (action === 'modified' && targetId !== guild.id && !role?.editable)) {
        change.recoverable = false;
        change.detail += ' A bot rangja vagy jogosultsága ezt nem engedi.';
      }
    }
    if (kind === 'channel' && change.recoverable) {
      const desired = desiredChannels.get(targetId);
      const channel = currentChannels.has(targetId) ? guild.channels.cache.get(targetId) : null;
      if (!CHANNEL_TYPES.has(desired.type) || !member?.permissions.has(PermissionFlagsBits.ManageChannels) ||
          (channel && (!channel.manageable || channel.type !== desired.type)) ||
          (!channel && desired.permissionOverwrites.length && !member.permissions.has(PermissionFlagsBits.ManageRoles)) ||
          (channel && stateFingerprint({ rows: desired.permissionOverwrites }) !== stateFingerprint({ rows: currentChannels.get(targetId)?.permissionOverwrites }) &&
            !channel.permissionsFor(member)?.has(PermissionFlagsBits.ManageRoles))) {
        change.recoverable = false;
        change.detail += ' A csatornatípus vagy a bot jogosultsága ezt nem engedi.';
      }
    }
  }
  for (const [key, value] of Object.entries(target.settings)) {
    if (stateFingerprint({ value }) !== stateFingerprint({ value: current.settings[key] })) {
      diff.changes.push({ key: 'settings:' + key, kind: 'settings', label: key, change: 'modified',
        detail: 'A NEXA-beállítás értéke eltér a pillanatképtől.', recoverable: true,
        values: value && typeof value === 'object' && !Array.isArray(value)
          ? fieldChanges(current.settings[key], value, [...new Set([...Object.keys(current.settings[key] || {}), ...Object.keys(value)])])
          : fieldChanges(current.settings, target.settings, [key]) });
    }
  }
  return diff;
}

async function review(guild, snapshotId) {
  const [row, current, mapped] = await Promise.all([snapshot(guild.id, snapshotId), capture(guild), replacementIds(guild.id)]);
  const target = remapSnapshot(row.state, current, mapped);
  return { row, current, target, diff: buildDiff(guild, target, current) };
}

function selectChanges(reviewed, selection) {
  const keys = new Set(selection);
  const selected = reviewed.diff.changes.filter((change) => keys.has(change.key) && change.recoverable);
  if (!selected.length || selected.length !== keys.size) fail(400, 'Válassz visszaállítható változtatásokat.');
  const roles = new Set(reviewed.current.roles.map((item) => item.id));
  const channels = new Set(reviewed.current.channels.map((item) => item.id));
  for (const item of selected) {
    if (item.kind === 'role') roles.add(item.targetId);
    if (item.kind === 'channel') channels.add(item.targetId);
  }
  for (const item of selected) {
    if (item.kind === 'channel') {
      const channel = reviewed.target.channels.find((entry) => entry.id === item.targetId);
      if (channel.parentId && !channels.has(channel.parentId) ||
          channel.permissionOverwrites.some((entry) => entry.type === 0 && !roles.has(entry.id))) {
        fail(409, `${item.label}: jelöld ki a hiányzó kategóriát és a szükséges rangokat is.`);
      }
    }
    if (item.key === 'settings:roles' || item.key === 'settings:channels') {
      const key = item.key.split(':')[1];
      const available = key === 'roles' ? roles : channels;
      if (Object.values(reviewed.target.settings[key]).some((id) => id && !available.has(id))) {
        fail(409, `${key}: a beállításban hivatkozott rang vagy csatorna hiányzik.`);
      }
    }
  }
  return selected;
}

async function dryRun(guild, actorId, snapshotId, selection, expectedFingerprint) {
  const reviewed = await review(guild, snapshotId);
  if (stateFingerprint(reviewed.current) !== expectedFingerprint) fail(409, 'A szerver megváltozott. Nyisd meg újra a változáslistát.');
  const selected = selectChanges(reviewed, selection);
  const id = randomUUID();
  await query(`INSERT INTO nexabot_rewind_plans(id,guild_id,actor_id,snapshot_id,fingerprint,selection) VALUES($1,$2,$3,$4,$5,$6)`,
    [id, guild.id, actorId, snapshotId, stateFingerprint(reviewed.current), selected.map((item) => item.key)]);
  return { id, selected };
}

async function approve(guild, actorId, id) {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) fail(400, 'Érvénytelen jóváhagyás.');
  const freshGuild = await guild.fetch();
  if (freshGuild.ownerId !== actorId) fail(403, 'A jóváhagyáshoz szervertulajdonosi jogosultság kell.');
  let plan;
  try {
    plan = (await query(`UPDATE nexabot_rewind_plans SET state='applying'
      WHERE id=$1 AND guild_id=$2 AND actor_id=$3 AND state='pending' AND expires_at>NOW() RETURNING *`, [id, guild.id, actorId])).rows[0];
  } catch (error) {
    if (error.code === '23505') fail(409, 'Ezen a szerveren már folyamatban van egy visszaállítás.');
    throw error;
  }
  if (!plan) fail(409, 'A próbaüzem lejárt vagy ezt a jóváhagyást már felhasználták.');
  let result;
  try {
    const reviewed = await review(guild, plan.snapshot_id);
    if (stateFingerprint(reviewed.current) !== plan.fingerprint) fail(409, 'A próbaüzem óta változott a szerver. Futtass új próbaüzemet.');
    selectChanges(reviewed, plan.selection);
    await saveSnapshot(guild.id, reviewed.current, 'before-restore', actorId);
    const newIds = new Map();
    const beforeWrite = () => {
      if (guild.ownerId !== actorId || Date.now() >= new Date(plan.expires_at).getTime()) fail(409, 'A jóváhagyás már nem érvényes.');
    };
    result = await applySnapshotChanges(guild, { id: 'Rewind ' + plan.snapshot_id, snapshot: reviewed.target }, reviewed.diff, {
      selected: new Set(plan.selection), createMissing: true, restorePositions: true, beforeWrite,
      liveRoles: new Set(reviewed.current.roles.map((item) => item.id)),
      liveChannels: new Set(reviewed.current.channels.map((item) => item.id)),
      async onCreated(kind, original, replacement) {
        newIds.set(kind + ':' + original, replacement);
        await query(`INSERT INTO nexabot_rewind_replacements(guild_id,kind,original_id,replacement_id)
          VALUES($1,$2,$3,$4) ON CONFLICT(guild_id,kind,original_id) DO UPDATE SET replacement_id=EXCLUDED.replacement_id`,
        [guild.id, kind, original, replacement]);
      }
    });
    const restoreSettings = Object.fromEntries(Object.entries(reviewed.target.settings).filter(([key]) => plan.selection.includes('settings:' + key)));
    if (Object.keys(restoreSettings).length) {
      try {
        beforeWrite();
        const config = getGuildConfig(guild.id);
        if (stateFingerprint({ settings: savedSettings(config) }) !== stateFingerprint({ settings: reviewed.current.settings })) {
          throw new Error('A NEXA-beállítások időközben változtak.');
        }
        const updated = remapSettings(restoreSettings, newIds);
        for (const [key, cache] of [['roles', guild.roles.cache], ['channels', guild.channels.cache]]) {
          if (Object.values(updated[key] || {}).some((reference) => reference && !cache.has(reference))) throw new Error('Egy kijelölt rang vagy csatorna nem állt helyre.');
        }
        const { rows } = await query('SELECT config FROM nexabot_guild_configs WHERE guild_id=$1', [guild.id]);
        const stored = rows[0]?.config;
        if (stored && stateFingerprint({ settings: savedSettings(sanitizeConfig(guild.id, stored)) }) !== stateFingerprint({ settings: reviewed.current.settings })) {
          throw new Error('Az adatbázisban tárolt NEXA-beállítás megváltozott.');
        }
        await setGuildConfig(guild.id, { ...(stored || config), ...updated }, { expectedConfig: stored, expectedMissing: !stored, actorId });
        result.restoredSettings = Object.keys(updated).length;
      } catch (error) {
        result.errors.push('NEXA-beállítások: ' + error.message);
      }
    }
    await recordAudit('rewind_restore', { actorId, guildId: guild.id, targetId: plan.snapshot_id, metadata: { ...result, errors: result.errors.slice(0, 10) } });
    await saveSnapshot(guild.id, await capture(guild), 'after-restore', actorId);
    await query("UPDATE nexabot_rewind_plans SET state='complete',result=$2::jsonb WHERE id=$1", [id, JSON.stringify(result)]);
    return result;
  } catch (error) {
    await query("UPDATE nexabot_rewind_plans SET state='failed',result=$2::jsonb WHERE id=$1 AND state='applying'",
      [id, JSON.stringify({ ...result, error: error.message })]).catch(() => null);
    throw error;
  }
}

async function saveEvents(guildId, entries) {
  const events = entries.filter((entry) => AUDIT_ACTIONS.has(entry.action)).map((entry) => ({
    entry_id: entry.id, actor_id: entry.executorId, target_id: entry.targetId, action: entry.action,
    fields: [...new Set((entry.changes || []).map((change) => String(change.key).slice(0, 100)))],
    created_at: new Date(entry.createdTimestamp).toISOString()
  }));
  if (!events.length) return;
  await query(`INSERT INTO nexabot_rewind_events(guild_id,entry_id,actor_id,target_id,action,fields,created_at)
    SELECT $1,entry_id,actor_id,target_id,action,fields,created_at FROM jsonb_to_recordset($2::jsonb)
      AS e(entry_id text,actor_id text,target_id text,action int,fields text[],created_at timestamptz)
    ON CONFLICT(guild_id,entry_id) DO NOTHING`, [guildId, JSON.stringify(events)]);
}

async function collectAudit(guild) {
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return false;
  const logs = await guild.fetchAuditLogs({ limit: 100 });
  await saveEvents(guild.id, [...logs.entries.values()]);
  return true;
}

async function overview(guild) {
  const rows = (await query(`SELECT id,source,actor_id,created_at FROM nexabot_rewind_snapshots WHERE guild_id=$1 ORDER BY id DESC LIMIT 100`, [guild.id])).rows;
  const auditAvailable = rows.length > 0 && await collectAudit(guild).catch(() => false);
  const [events, versions] = await Promise.all([
    query('SELECT * FROM nexabot_rewind_events WHERE guild_id=$1 ORDER BY created_at DESC LIMIT 100', [guild.id]),
    query(`SELECT actor_id,created_at,ARRAY(SELECT key FROM unnest($2::text[]) AS key
      WHERE config->key IS DISTINCT FROM previous->key) AS fields FROM nexabot_config_versions
      WHERE guild_id=$1 ORDER BY id DESC LIMIT 100`, [guild.id, SETTINGS])
  ]);
  const discordEvents = events.rows.map((row) => ({ ...row, label: AUDIT_ACTIONS.get(row.action) }));
  return {
    snapshots: rows, auditAvailable,
    events: [...discordEvents, ...versions.rows.filter((row) => row.fields.length).map((row) => ({ ...row, label: 'NEXA-beállítás módosítása' }))]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 100)
  };
}

function start(client) {
  let running = false;
  async function onAudit(entry, guild) {
    if (!isPersistentStore() || !AUDIT_ACTIONS.has(entry.action)) return;
    try {
      if ((await query('SELECT 1 FROM nexabot_rewind_snapshots WHERE guild_id=$1 LIMIT 1', [guild.id])).rowCount) await saveEvents(guild.id, [entry]);
    } catch (error) {
      await recordError(error, { command: 'rewind_audit', guildId: guild.id });
    }
  }
  client.on(Events.GuildAuditLogEntryCreate, onAudit);
  const timer = setInterval(async () => {
    if (running || !client.isReady() || !isPersistentStore()) return;
    running = true;
    try {
      await query("UPDATE nexabot_rewind_plans SET state='failed' WHERE state='applying' AND expires_at < NOW() - INTERVAL '30 minutes'");
      await query("DELETE FROM nexabot_rewind_plans WHERE state<>'applying' AND expires_at < NOW() - INTERVAL '30 days'");
      const enabled = await query('SELECT DISTINCT guild_id FROM nexabot_rewind_snapshots');
      for (const row of enabled.rows) {
        const guild = client.guilds.cache.get(row.guild_id);
        if (!guild) continue;
        try {
          await saveSnapshot(guild.id, await capture(guild), 'automatic');
          await query(`DELETE FROM nexabot_rewind_snapshots WHERE id IN (SELECT id FROM nexabot_rewind_snapshots
            WHERE guild_id=$1 ORDER BY id DESC OFFSET 100) AND NOT EXISTS
            (SELECT 1 FROM nexabot_rewind_plans WHERE snapshot_id=nexabot_rewind_snapshots.id AND state='applying')`, [guild.id]);
        } catch (error) {
          await recordError(error, { command: 'rewind_snapshot', guildId: guild.id });
        }
      }
    } catch (error) {
      await recordError(error, { command: 'rewind_background' });
    } finally {
      running = false;
    }
  }, 60 * 60 * 1000);
  timer.unref();
  return { stop() { clearInterval(timer); client.off(Events.GuildAuditLogEntryCreate, onAudit); } };
}

module.exports = { approve, dryRun, exportSnapshot, importSnapshot, manualSnapshot, overview, review, start };
