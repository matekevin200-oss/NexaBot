const { randomBytes } = require('node:crypto');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { dbQuery, getOwnerSettings, isBotOwner } = require('./config');
const { localeFor } = require('./i18n');

const PROTECTED_GUILD = '1461695326409719966';
const UID = /^[1-9]\d{15,21}$/;
const DB_ID = /^[1-9]\d{0,18}$/;
const USERNAME = /^[a-zA-Z0-9_]{3,20}$/;
const ROBLOX_USERS = 'https://users.roblox.com';
const DEFAULT_SETTINGS = Object.freeze({
  manager_role_id: null, observer_role_id: null, report_channel_id: null, report_day: 1, report_time: '18:00'
});

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS nexabot_eh_settings (
    guild_id TEXT PRIMARY KEY, manager_role_id TEXT, report_channel_id TEXT,
    report_day SMALLINT NOT NULL DEFAULT 1 CHECK (report_day BETWEEN 1 AND 7),
    report_time TEXT NOT NULL DEFAULT '18:00' CHECK (report_time ~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'),
    report_schedule_since TIMESTAMPTZ
  );
  ALTER TABLE nexabot_eh_settings ADD COLUMN IF NOT EXISTS observer_role_id TEXT;
  CREATE TABLE IF NOT EXISTS nexabot_eh_factions (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL,
    role_id TEXT, log_channel_id TEXT, archived_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (guild_id,id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS nexabot_eh_faction_name_active
    ON nexabot_eh_factions (guild_id,lower(name)) WHERE archived_at IS NULL;
  CREATE TABLE IF NOT EXISTS nexabot_eh_members (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, faction_id BIGINT NOT NULL,
    roblox_id TEXT, roblox_username TEXT, discord_id TEXT, is_leader BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), removed_at TIMESTAMPTZ,
    FOREIGN KEY (guild_id,faction_id) REFERENCES nexabot_eh_factions(guild_id,id),
    UNIQUE (guild_id,faction_id,id), CHECK (discord_id IS NOT NULL OR roblox_id IS NOT NULL),
    CHECK ((roblox_id IS NULL) = (roblox_username IS NULL))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS nexabot_eh_member_discord_active
    ON nexabot_eh_members (faction_id,discord_id) WHERE removed_at IS NULL AND discord_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS nexabot_eh_member_roblox_active
    ON nexabot_eh_members (faction_id,roblox_id) WHERE removed_at IS NULL AND roblox_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS nexabot_eh_member_for_discord
    ON nexabot_eh_members (guild_id,discord_id) WHERE removed_at IS NULL AND discord_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS nexabot_eh_bindings (
    guild_id TEXT NOT NULL, discord_id TEXT NOT NULL, roblox_id TEXT NOT NULL, roblox_username TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guild_id,discord_id), UNIQUE (guild_id,roblox_id)
  );
  CREATE TABLE IF NOT EXISTS nexabot_eh_link_challenges (
    guild_id TEXT NOT NULL, discord_id TEXT NOT NULL, roblox_id TEXT NOT NULL, roblox_username TEXT NOT NULL,
    code TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (guild_id,discord_id)
  );
  CREATE TABLE IF NOT EXISTS nexabot_eh_audit (
    id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, faction_id BIGINT, member_id BIGINT, shift_id BIGINT,
    actor_id TEXT, action TEXT NOT NULL, details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS nexabot_eh_audit_guild_faction
    ON nexabot_eh_audit (guild_id,faction_id,created_at DESC,id DESC);
`;

const ROSTER_DUTY_GUARDS = `
  CREATE OR REPLACE FUNCTION nexabot_eh_guard_roster_duty() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_TABLE_NAME = 'nexabot_eh_factions' THEN
      IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM nexabot_eh_shifts WHERE guild_id=OLD.guild_id AND faction_id=OLD.id AND ended_at IS NULL
      ) THEN
        RAISE EXCEPTION 'Finish the active faction duties first' USING ERRCODE='23514',CONSTRAINT='eh_active_faction_or_member';
      END IF;
    ELSIF OLD.removed_at IS NULL AND (NEW.removed_at IS NOT NULL OR NEW.discord_id IS DISTINCT FROM OLD.discord_id) AND EXISTS (
      SELECT 1 FROM nexabot_eh_shifts WHERE guild_id=OLD.guild_id AND faction_id=OLD.faction_id AND member_id=OLD.id AND ended_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Finish the active member duty first' USING ERRCODE='23514',CONSTRAINT='eh_active_faction_or_member';
    END IF;
    RETURN NEW;
  END;
  $$;
  CREATE OR REPLACE TRIGGER nexabot_eh_guard_faction_duty BEFORE UPDATE OF archived_at
    ON nexabot_eh_factions FOR EACH ROW EXECUTE FUNCTION nexabot_eh_guard_roster_duty();
  CREATE OR REPLACE TRIGGER nexabot_eh_guard_member_duty BEFORE UPDATE OF removed_at,discord_id
    ON nexabot_eh_members FOR EACH ROW EXECUTE FUNCTION nexabot_eh_guard_roster_duty();
`;

class EhError extends Error {
  constructor(status, english, hungarian) {
    super(english);
    this.status = status;
    this.hungarian = hungarian || english;
  }
}

function t(language, en, hu) {
  return language === 'hu' ? hu : en;
}

function errorText(error, language) {
  return t(language, error.message, error.hungarian || error.message);
}

function isId(value) {
  return UID.test(String(value || ''));
}

function dbId(value) {
  const id = String(value || '');
  if (!DB_ID.test(id) || BigInt(id) > 9223372036854775807n) {
    throw new EhError(404, 'The entry could not be found.', 'A bejegyzés nem található.');
  }
  return id;
}

function robloxId(value) {
  const id = String(value ?? '').trim();
  return /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)) ? id : null;
}

function uniqueViolation(error, english, hungarian) {
  if (error.code === '23505') throw new EhError(409, english, hungarian);
  if (error.constraint === 'eh_active_faction_or_member') {
    throw new EhError(409, 'Close the active duty before making this change.', 'A módosítás előtt zárd le a folyamatban lévő szolgálatot.');
  }
  throw error;
}

async function query(sql, values = []) {
  const result = await dbQuery(sql, values);
  if (!result) throw new EhError(503, 'Emergency Hamburg requires the persistent database.', 'Az Emergency Hamburg modulhoz tartós adatbázis szükséges.');
  return result;
}

function ownedGuild(guild, actorId) {
  const hidden = guild.id === PROTECTED_GUILD || (getOwnerSettings().hiddenGuilds || []).includes(guild.id);
  if (hidden && actorId !== guild.ownerId && !isBotOwner(actorId)) {
    throw new EhError(404, 'This server is unavailable.', 'Ez a szerver nem érhető el.');
  }
}

async function guildMember(guild, id) {
  if (!isId(id)) return null;
  try {
    return await guild.members.fetch({ user: id, force: true });
  } catch (error) {
    if ([10007, 10013, 50001].includes(Number(error.code))) return null;
    throw error;
  }
}

async function context(guild, actorId) {
  actorId = String(actorId || '');
  if (!guild || guild.available === false || !isId(guild.id)) {
    throw new EhError(404, 'This server is unavailable.', 'Ez a szerver nem érhető el.');
  }
  ownedGuild(guild, actorId);
  const member = await guildMember(guild, actorId);
  if (!member || member.user?.bot) {
    throw new EhError(403, 'You must be a member of this Discord server.', 'A művelethez a Discord-szerver tagjának kell lenned.');
  }
  const owner = actorId === guild.ownerId;
  const settings = { ...DEFAULT_SETTINGS, ...(await query('SELECT * FROM nexabot_eh_settings WHERE guild_id=$1', [guild.id])).rows[0] };
  return {
    guild, guildId: guild.id, actorId, owner, member, settings, language: localeFor(guild),
    manager: Boolean(settings.manager_role_id && member.roles.cache.has(settings.manager_role_id)),
    observer: Boolean(settings.observer_role_id && member.roles.cache.has(settings.observer_role_id))
  };
}

async function listFactions(ctx) {
  const rows = await query(`
    SELECT f.*, m.id AS member_id,
      ($3::boolean OR COALESCE(m.is_leader,false)) AS manages
    FROM nexabot_eh_factions f
    LEFT JOIN nexabot_eh_members m ON f.guild_id=m.guild_id AND f.id=m.faction_id
      AND m.discord_id=$2 AND m.removed_at IS NULL
    WHERE f.guild_id=$1 AND f.archived_at IS NULL AND ($3::boolean OR m.id IS NOT NULL)
    ORDER BY lower(f.name),f.id
  `, [ctx.guildId, ctx.actorId, ctx.owner || ctx.manager]);
  return rows.rows;
}

async function memberFactions(ctx) {
  return (await listFactions(ctx)).filter(faction => faction.member_id);
}

async function listObservationFactions(ctx) {
  if (!ctx.observer) {
    return (await listFactions(ctx)).filter(faction => faction.manages).map(({ id, name }) => ({ id, name }));
  }
  const result = await query(`SELECT id,name FROM nexabot_eh_factions
    WHERE guild_id=$1 AND archived_at IS NULL ORDER BY lower(name),id`, [ctx.guildId]);
  return result.rows;
}

async function factionScope(ctx, id, { manage = false, observe = false } = {}) {
  const factionId = dbId(id);
  const row = (await query(`
    SELECT f.*,m.id AS member_id,m.roblox_id,m.roblox_username,m.is_leader,m.discord_id,m.joined_at
    FROM nexabot_eh_factions f
    LEFT JOIN nexabot_eh_members m ON f.guild_id=m.guild_id AND f.id=m.faction_id
      AND m.discord_id=$2 AND m.removed_at IS NULL
    WHERE f.guild_id=$1 AND f.id=$3 AND f.archived_at IS NULL
  `, [ctx.guildId, ctx.actorId, factionId])).rows[0];
  const manages = Boolean(ctx.owner || ctx.manager || row?.is_leader);
  const canObserve = manages || ctx.observer;
  if (!row || (!manages && !row.member_id && !(observe && canObserve))) {
    throw new EhError(404, 'The faction is unavailable.', 'Ez a frakció nem érhető el.');
  }
  if (manage && !manages) {
    throw new EhError(403, 'Only the server owner or an authorized leader can manage this faction.', 'Ezt a frakciót a szervertulajdonos vagy kijelölt vezető kezelheti.');
  }
  if (observe && !canObserve) {
    throw new EhError(403, 'You need observation access for this faction.', 'Ehhez a frakcióhoz megfigyelői jogosultság szükséges.');
  }
  const { member_id, roblox_id, roblox_username, is_leader, discord_id, joined_at, ...faction } = row;
  const member = member_id && { id: member_id, guild_id: ctx.guildId, faction_id: faction.id, roblox_id, roblox_username, is_leader, discord_id, joined_at };
  return { faction, manages, member };
}

async function getFaction(ctx, id) {
  return (await factionScope(ctx, id)).faction;
}

async function listMembers(ctx, factionId) {
  await factionScope(ctx, factionId, { manage: true });
  const result = await query(`
    SELECT * FROM nexabot_eh_members WHERE guild_id=$1 AND faction_id=$2 AND removed_at IS NULL
    ORDER BY is_leader DESC, lower(roblox_username) NULLS LAST, id
  `, [ctx.guildId, dbId(factionId)]);
  return result.rows;
}

async function getRole(guild, id) {
  if (!id) return null;
  if (!isId(id) || id === guild.id) throw new EhError(400, 'Choose a role from this server.', 'Válassz érvényes rangot erről a szerverről.');
  const role = guild.roles.cache.get(id) || await guild.roles.fetch(id).catch(() => null);
  if (!role) throw new EhError(400, 'Choose a role from this server.', 'Válassz érvényes rangot erről a szerverről.');
  return role.id;
}

async function getLogChannel(ctx, id) {
  if (!id) return null;
  const { guild, member } = ctx;
  const channel = isId(id) ? await guild.channels.fetch(id).catch(() => null) : null;
  const me = guild.members.me;
  if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)
    || channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)
    || !channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)
    || !me || !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
    throw new EhError(400, 'Choose a restricted text channel that you can view and NEXA can write to.', 'Válassz olyan privát szöveges csatornát, amelyet látsz, és amelybe a NEXA írhat.');
  }
  return channel.id;
}

async function saveFaction(ctx, options) {
  const { id } = options;
  const previous = id ? (await factionScope(ctx, id, { manage: true })).faction : null;
  if (!id && !ctx.owner && !ctx.manager) {
    throw new EhError(403, 'Only the server owner or a designated server manager can create factions.', 'Frakciót a szervertulajdonos vagy a kijelölt szervervezető hozhat létre.');
  }
  const name = String(options.name || '').trim();
  if (name.length < 2 || name.length > 72 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new EhError(400, 'Enter a faction name between 2 and 72 characters.', 'A frakció neve 2–72 karakter hosszú lehet.');
  }
  const [roleId, logChannelId] = await Promise.all([
    options.roleId === undefined ? previous?.role_id || null : getRole(ctx.guild, options.roleId),
    options.logChannelId === undefined ? previous?.log_channel_id || null : getLogChannel(ctx, options.logChannelId)
  ]);
  if (id) await factionScope(ctx, id, { manage: true });
  const result = await query(`
    WITH saved AS (
      ${id ? `UPDATE nexabot_eh_factions SET name=$4,role_id=$5,log_channel_id=$6
        WHERE guild_id=$1 AND id=$3 AND archived_at IS NULL`
      : `INSERT INTO nexabot_eh_factions (guild_id,name,role_id,log_channel_id)
        SELECT $1,$4,$5,$6 WHERE $3::bigint IS NULL`}
      RETURNING *
    ), logged AS (
      INSERT INTO nexabot_eh_audit (guild_id,faction_id,actor_id,action,details)
      SELECT guild_id,id,$2,$7,jsonb_build_object('name',name,'roleId',role_id,'logChannelId',log_channel_id) FROM saved
    ) SELECT * FROM saved
  `, [ctx.guildId, ctx.actorId, id ? dbId(id) : null, name, roleId, logChannelId, id ? 'faction_updated' : 'faction_created'])
    .catch(error => uniqueViolation(error, 'A faction already uses this name.', 'Már van ilyen nevű frakció.'));
  if (!result.rows[0]) throw new EhError(404, 'The faction is unavailable.', 'Ez a frakció nem érhető el.');
  return result.rows[0];
}

async function archiveFaction(ctx, id) {
  await factionScope(ctx, id, { manage: true });
  const result = await query(`
    WITH archived AS (
      UPDATE nexabot_eh_factions SET archived_at=NOW() WHERE guild_id=$1 AND id=$2 AND archived_at IS NULL RETURNING *
    ), logged AS (
      INSERT INTO nexabot_eh_audit (guild_id,faction_id,actor_id,action,details)
      SELECT guild_id,id,$3,'faction_archived',jsonb_build_object('name',name) FROM archived
    ) SELECT * FROM archived
  `, [ctx.guildId, dbId(id), ctx.actorId]).catch(error => uniqueViolation(error, 'The faction cannot be archived.', 'A frakció nem archiválható.'));
  if (!result.rows[0]) throw new EhError(404, 'The faction is unavailable.', 'Ez a frakció nem érhető el.');
  return result.rows[0];
}

async function robloxRequest(path, fetcher, body) {
  try {
    const response = await fetcher(ROBLOX_USERS + path, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(6000), redirect: 'error',
      headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
      ...(body && { body: JSON.stringify(body) })
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Roblox Users API request failed');
    return await response.json();
  } catch {
    throw new EhError(503, 'Roblox user lookup is temporarily unavailable.', 'A Roblox felhasználó-ellenőrzése átmenetileg nem érhető el.');
  }
}

async function lookupRoblox(value, fetcher = fetch) {
  const input = String(value || '').trim();
  const id = robloxId(input);
  let profile;
  if (id) {
    profile = await robloxRequest('/v1/users/' + id, fetcher);
    if (String(profile?.id) !== id) profile = null;
  } else {
    if (!USERNAME.test(input) || /^\d+$/.test(input)) {
      throw new EhError(400, 'Enter a valid Roblox username or numeric User ID.', 'Adj meg érvényes Roblox-felhasználónevet vagy numerikus User ID-t.');
    }
    const result = await robloxRequest('/v1/usernames/users', fetcher, { usernames: [input], excludeBannedUsers: true });
    profile = Array.isArray(result?.data)
      ? result.data.find(user => String(user?.requestedUsername || '').toLowerCase() === input.toLowerCase()) : null;
  }
  if (!profile || !robloxId(profile.id) || !USERNAME.test(String(profile.name || '')) || profile.isBanned === true) {
    throw new EhError(404, 'The Roblox account was not found or is unavailable.', 'A Roblox-fiók nem található vagy nem elérhető.');
  }
  return { id: String(profile.id), username: profile.name, description: typeof profile.description === 'string' ? profile.description : '' };
}

async function saveSettings(ctx, { managerRoleId, observerRoleId, reportChannelId, reportDay, reportTime }) {
  if (!ctx.owner) throw new EhError(403, 'Only the Discord server owner can change these settings.', 'Ezeket a beállításokat csak a Discord-szerver tulajdonosa módosíthatja.');
  const roleId = await getRole(ctx.guild, managerRoleId ?? ctx.settings.manager_role_id);
  const changesObserverRole = observerRoleId != null;
  const observerRole = changesObserverRole ? await getRole(ctx.guild, observerRoleId) : null;
  const channelId = String(reportChannelId ?? ctx.settings.report_channel_id ?? '');
  const day = Number(reportDay ?? ctx.settings.report_day);
  const time = String(reportTime ?? ctx.settings.report_time);
  if (!Number.isInteger(day) || day < 1 || day > 7 || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) {
    throw new EhError(400, 'Choose a report day and a valid time in Europe/Budapest.', 'Válassz jelentési napot és érvényes Europe/Budapest szerinti időpontot.');
  }
  if (channelId && (!isId(channelId) ||
      !await require('./emergency-hamburg-reports').validateReportChannel(ctx.guild, channelId, roleId))) {
    throw new EhError(400, 'Choose a writable report channel visible only to the owner, designated server managers and NEXA.', 'Válassz írható jelentéscsatornát, amelyet csak a tulajdonos, a kijelölt szervervezetők és a NEXA látnak.');
  }
  const { rows } = await query(`
    WITH saved AS (
      INSERT INTO nexabot_eh_settings AS s (guild_id,manager_role_id,report_channel_id,report_day,report_time,report_schedule_since,observer_role_id)
      VALUES ($1,$2,$3,$4,$5,CASE WHEN $3::text IS NULL THEN NULL ELSE NOW() END,$7)
      ON CONFLICT(guild_id) DO UPDATE SET
        manager_role_id=EXCLUDED.manager_role_id,report_channel_id=EXCLUDED.report_channel_id,
        report_day=EXCLUDED.report_day,report_time=EXCLUDED.report_time,
        observer_role_id=CASE WHEN $8::boolean THEN EXCLUDED.observer_role_id ELSE s.observer_role_id END,
        report_schedule_since=CASE WHEN EXCLUDED.report_channel_id IS NULL THEN NULL
          WHEN (s.report_channel_id,s.report_day,s.report_time) IS DISTINCT FROM
               (EXCLUDED.report_channel_id,EXCLUDED.report_day,EXCLUDED.report_time) THEN NOW()
          ELSE s.report_schedule_since END
      RETURNING *
    ), logged AS (
      INSERT INTO nexabot_eh_audit(guild_id,actor_id,action,details)
      SELECT guild_id,$6,'settings_updated',jsonb_build_object('managerRoleId',manager_role_id,'observerRoleId',observer_role_id,
        'reportChannelId',report_channel_id,'reportDay',report_day,'reportTime',report_time) FROM saved
    ) SELECT * FROM saved
  `, [ctx.guildId, roleId, channelId || null, day, time, ctx.actorId, observerRole, changesObserverRole]);
  return rows[0];
}

async function verifiedBinding(ctx, id, discordId) {
  const { rows } = await query(
    'SELECT * FROM nexabot_eh_bindings WHERE guild_id=$1 AND (roblox_id=$2 OR discord_id=$3)',
    [ctx.guildId, id || null, discordId || null]
  );
  for (const binding of rows) {
    if ((id && binding.roblox_id !== id) || (discordId && binding.discord_id !== discordId)) {
      throw new EhError(409, 'The account already has a verified Discord–Roblox association on this server.', 'A fiókhoz már tartozik ellenőrzött Discord–Roblox összekapcsolás ezen a szerveren.');
    }
  }
  return rows[0];
}

async function assertRosterDiscord(guild, id) {
  const member = id ? await guildMember(guild, id) : null;
  if (id && (!member || member.user?.bot)) {
    throw new EhError(400, 'Choose a current Discord member from this server.', 'Válassz olyan Discord-tagot, aki jelenleg a szerveren van.');
  }
}

async function addMember(ctx, factionId, { roblox, discordId, isLeader }) {
  await factionScope(ctx, factionId, { manage: true });
  const selectedDiscordId = String(discordId || '').trim() || null;
  const account = roblox && String(roblox).trim() ? await lookupRoblox(roblox) : null;
  if (!account && !selectedDiscordId) {
    throw new EhError(400, 'Enter a Roblox username, User ID or Discord member ID.', 'Adj meg Roblox-felhasználónevet, User ID-t vagy Discord-tagazonosítót.');
  }
  const binding = await verifiedBinding(ctx, account?.id, selectedDiscordId);
  await assertRosterDiscord(ctx.guild, selectedDiscordId);
  const linkedMember = !selectedDiscordId && binding ? await guildMember(ctx.guild, binding.discord_id) : null;
  const finalDiscordId = selectedDiscordId || (linkedMember && !linkedMember.user?.bot ? binding.discord_id : null);
  await factionScope(ctx, factionId, { manage: true });
  const { rows } = await query(`
    WITH active_faction AS MATERIALIZED (
      SELECT id FROM nexabot_eh_factions WHERE guild_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE
    ), created AS (
      INSERT INTO nexabot_eh_members(guild_id,faction_id,roblox_id,roblox_username,discord_id,is_leader)
      SELECT $1,id,$3,$4,$5,$6 FROM active_faction RETURNING *
    ), logged AS (
      INSERT INTO nexabot_eh_audit(guild_id,faction_id,member_id,actor_id,action,details)
      SELECT guild_id,faction_id,id,$7,'member_added',jsonb_build_object('leader',is_leader) FROM created
    ) SELECT * FROM created
  `, [ctx.guildId, dbId(factionId), account?.id || binding?.roblox_id || null,
    account?.username || binding?.roblox_username || null, finalDiscordId, isLeader === true, ctx.actorId])
    .catch(error => uniqueViolation(error, 'That Roblox or Discord account is already on this faction roster.', 'Ez a Roblox- vagy Discord-fiók már szerepel a frakciólistában.'));
  if (!rows[0]) throw new EhError(404, 'The faction is unavailable.', 'Ez a frakció nem érhető el.');
  return rows[0];
}

async function currentRosterMember(ctx, factionId, memberId) {
  const { rows } = await query('SELECT * FROM nexabot_eh_members WHERE guild_id=$1 AND faction_id=$2 AND id=$3 AND removed_at IS NULL',
    [ctx.guildId, dbId(factionId), dbId(memberId)]);
  if (!rows[0]) throw new EhError(404, 'The member was not found on this faction roster.', 'A tag nem található ezen a frakciólistán.');
  return rows[0];
}

async function updateMember(ctx, factionId, memberId, { discordId, isLeader }) {
  await factionScope(ctx, factionId, { manage: true });
  const old = await currentRosterMember(ctx, factionId, memberId);
  const nextDiscordId = discordId === undefined ? old.discord_id : String(discordId || '').trim() || null;
  const binding = await verifiedBinding(ctx, old.roblox_id, nextDiscordId);
  if (binding && nextDiscordId !== binding.discord_id) {
    throw new EhError(409, 'A verified association cannot be reassigned from the roster.', 'Ellenőrzött összekapcsolást nem lehet a frakciólistából átállítani.');
  }
  if (!nextDiscordId && !old.roblox_id) {
    throw new EhError(400, 'A roster entry needs at least one account identifier.', 'A frakciótaghoz legalább egy fiókazonosító szükséges.');
  }
  if (nextDiscordId !== old.discord_id) await assertRosterDiscord(ctx.guild, nextDiscordId);
  await factionScope(ctx, factionId, { manage: true });
  const { rows } = await query(`
    WITH updated AS (
      UPDATE nexabot_eh_members m SET discord_id=$4,is_leader=$5,roblox_id=$6,roblox_username=$7
      WHERE m.guild_id=$1 AND m.faction_id=$2 AND m.id=$3 AND m.removed_at IS NULL
        AND m.discord_id IS NOT DISTINCT FROM $9 AND m.is_leader=$10 AND m.roblox_id IS NOT DISTINCT FROM $11
        AND EXISTS (SELECT 1 FROM nexabot_eh_factions f WHERE f.id=m.faction_id AND f.guild_id=m.guild_id AND f.archived_at IS NULL)
      RETURNING m.*
    ), logged AS (
      INSERT INTO nexabot_eh_audit(guild_id,faction_id,member_id,actor_id,action,details)
      SELECT guild_id,faction_id,id,$8,'member_updated',jsonb_build_object('wasLeader',$10,'leader',is_leader,'discordChanged',discord_id IS DISTINCT FROM $9) FROM updated
    ) SELECT * FROM updated
  `, [ctx.guildId, dbId(factionId), dbId(memberId), nextDiscordId, isLeader === undefined ? old.is_leader : isLeader === true,
    old.roblox_id || binding?.roblox_id || null, old.roblox_username || binding?.roblox_username || null, ctx.actorId,
    old.discord_id, old.is_leader, old.roblox_id])
    .catch(error => uniqueViolation(error, 'That account is already on this faction roster.', 'Ez a fiók már szerepel a frakciólistában.'));
  if (!rows[0]) throw new EhError(409, 'The roster changed. Refresh and retry.', 'A frakciólista módosult. Frissítsd az oldalt, és próbáld újra.');
  return rows[0];
}

async function removeMember(ctx, factionId, memberId) {
  await factionScope(ctx, factionId, { manage: true });
  const current = await currentRosterMember(ctx, factionId, memberId);
  const { rows } = await query(`
    WITH removed AS (
      UPDATE nexabot_eh_members SET removed_at=NOW() WHERE guild_id=$1 AND faction_id=$2 AND id=$3 AND removed_at IS NULL
        AND discord_id IS NOT DISTINCT FROM $5 AND is_leader=$6 AND roblox_id IS NOT DISTINCT FROM $7 RETURNING *
    ), logged AS (
      INSERT INTO nexabot_eh_audit(guild_id,faction_id,member_id,actor_id,action,details)
      SELECT guild_id,faction_id,id,$4,'member_removed',jsonb_build_object('wasLeader',is_leader) FROM removed
    ) SELECT * FROM removed
  `, [ctx.guildId, dbId(factionId), dbId(memberId), ctx.actorId, current.discord_id, current.is_leader, current.roblox_id])
    .catch(error => uniqueViolation(error, 'The member cannot be removed.', 'A tag nem távolítható el.'));
  if (!rows[0]) throw new EhError(409, 'The roster changed. Refresh and retry.', 'A frakciólista módosult. Frissítsd az oldalt, és próbáld újra.');
  return rows[0];
}

function pendingLink(row) {
  return row ? { id: row.roblox_id, username: row.roblox_username, code: row.code, expiresAt: row.expires_at } : null;
}

async function getLink(ctx) {
  const [accounts, challenges] = await Promise.all([
    query('SELECT roblox_id,roblox_username FROM nexabot_eh_bindings WHERE guild_id=$1 AND discord_id=$2', [ctx.guildId, ctx.actorId]),
    query('SELECT roblox_id,roblox_username,code,expires_at FROM nexabot_eh_link_challenges WHERE guild_id=$1 AND discord_id=$2 AND expires_at>NOW()',
      [ctx.guildId, ctx.actorId])
  ]);
  const account = accounts.rows[0];
  return { account: account ? { id: account.roblox_id, username: account.roblox_username } : null, pending: pendingLink(challenges.rows[0]) };
}

async function beginLink(ctx, value, fetcher = fetch) {
  const account = await lookupRoblox(value, fetcher);
  await verifiedBinding(ctx, account.id, ctx.actorId);
  const { rows } = await query(`
    INSERT INTO nexabot_eh_link_challenges AS challenge (guild_id,discord_id,roblox_id,roblox_username,code,expires_at)
    VALUES ($1,$2,$3,$4,$5,NOW()+INTERVAL '20 minutes')
    ON CONFLICT(guild_id,discord_id) DO UPDATE SET roblox_id=EXCLUDED.roblox_id,roblox_username=EXCLUDED.roblox_username,
      code=CASE WHEN challenge.roblox_id=EXCLUDED.roblox_id AND challenge.expires_at>NOW() THEN challenge.code ELSE EXCLUDED.code END,
      created_at=NOW(),
      expires_at=CASE WHEN challenge.roblox_id=EXCLUDED.roblox_id AND challenge.expires_at>NOW()
        THEN challenge.expires_at ELSE EXCLUDED.expires_at END
    RETURNING *
  `, [ctx.guildId, ctx.actorId, account.id, account.username, 'NEXA-EH-' + randomBytes(12).toString('hex')]);
  return pendingLink(rows[0]);
}

async function verifyLink(ctx, fetcher = fetch) {
  const { pending } = await getLink(ctx);
  if (!pending) throw new EhError(409, 'Start a new Roblox account verification first.', 'Előbb indíts új Roblox-fiókellenőrzést.');
  const account = await lookupRoblox(pending.id, fetcher);
  if (!account.description.split(/\s+/).includes(pending.code)) {
    throw new EhError(409, 'The verification code was not found as a separate line or word in your public Roblox profile description.', 'Az ellenőrzőkód nem található önálló sorban vagy szóként a nyilvános Roblox-profilleírásodban.');
  }
  const { rows } = await query(`
    WITH challenge AS MATERIALIZED (
      SELECT * FROM nexabot_eh_link_challenges WHERE guild_id=$1 AND discord_id=$2 AND roblox_id=$3 AND code=$4 AND expires_at>NOW()
      FOR UPDATE
    ), conflicts AS (
      SELECT 1 FROM nexabot_eh_members m JOIN nexabot_eh_factions f ON f.id=m.faction_id AND f.guild_id=m.guild_id
      WHERE m.guild_id=$1 AND m.removed_at IS NULL AND f.archived_at IS NULL AND (
        (m.roblox_id=$3 AND m.discord_id IS NOT NULL AND m.discord_id<>$2)
        OR (m.discord_id=$2 AND m.roblox_id IS NOT NULL AND m.roblox_id<>$3)
        OR (m.roblox_id=$3 AND m.discord_id IS NULL AND EXISTS (
          SELECT 1 FROM nexabot_eh_members other WHERE other.faction_id=m.faction_id AND other.removed_at IS NULL AND other.discord_id=$2
        )))
    ), saved AS (
      INSERT INTO nexabot_eh_bindings AS binding (guild_id,discord_id,roblox_id,roblox_username)
      SELECT guild_id,discord_id,roblox_id,$5 FROM challenge WHERE NOT EXISTS (SELECT 1 FROM conflicts)
      ON CONFLICT (guild_id,discord_id) DO UPDATE SET roblox_username=EXCLUDED.roblox_username,updated_at=NOW()
        WHERE binding.roblox_id=EXCLUDED.roblox_id
      RETURNING *
    ), linked_roster AS (
      UPDATE nexabot_eh_members m SET discord_id=s.discord_id,roblox_id=s.roblox_id,roblox_username=s.roblox_username
      FROM saved s,nexabot_eh_factions f WHERE m.guild_id=s.guild_id AND f.guild_id=m.guild_id AND f.id=m.faction_id
        AND f.archived_at IS NULL AND m.removed_at IS NULL
        AND (m.roblox_id=s.roblox_id OR m.discord_id=s.discord_id)
        AND (m.roblox_id IS NULL OR m.roblox_id=s.roblox_id) AND (m.discord_id IS NULL OR m.discord_id=s.discord_id)
      RETURNING m.guild_id
    ), consumed AS (
      DELETE FROM nexabot_eh_link_challenges c USING saved s WHERE c.guild_id=s.guild_id AND c.discord_id=s.discord_id RETURNING c.guild_id
    ), logged AS (
      INSERT INTO nexabot_eh_audit(guild_id,actor_id,action)
      SELECT guild_id,discord_id,'roblox_verified' FROM saved
    ) SELECT * FROM saved
  `, [ctx.guildId, ctx.actorId, pending.id, pending.code, account.username])
    .catch(error => uniqueViolation(error, 'A conflicting roster entry or account association exists. Ask a manager to review it.', 'Ütköző frakcióbejegyzés vagy összekapcsolás van. Kérd egy vezető segítségét.'));
  if (!rows[0]) {
    throw new EhError(409, 'The verification expired or a conflicting roster entry exists. Try again or ask a manager.', 'Az ellenőrzés lejárt, vagy ütköző frakcióbejegyzés van. Próbáld újra, vagy kérj vezetői segítséget.');
  }
  return { id: rows[0].roblox_id, username: rows[0].roblox_username };
}

module.exports = {
  SCHEMA, ROSTER_DUTY_GUARDS, EhError, t, errorText, isId, query, context,
  listFactions, listObservationFactions, memberFactions, getFaction, factionScope, listMembers, saveFaction, archiveFaction,
  saveSettings, lookupRoblox, addMember, updateMember, removeMember, beginLink, verifyLink, getLink
};
