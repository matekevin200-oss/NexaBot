const { createHash, randomBytes } = require('node:crypto');
const { ChannelType, OverwriteType, PermissionFlagsBits } = require('discord.js');
const { dbQuery } = require('./config');
const { localeFor } = require('./i18n');
const { recordAudit, recordError } = require('./telemetry');

const TIME_ZONE = 'Europe/Budapest';
const REPORT_INTERVAL = 60_000;
const LOOKBACK_WEEKS = 4;
const DB_ERROR = 'eh_report_storage_unavailable';
const STAT_ERROR = 'eh_report_invalid_week';
const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_eh_weekly_reports (
  guild_id TEXT NOT NULL,
  week_start DATE NOT NULL,
  channel_id TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  schedule_since TIMESTAMPTZ NOT NULL,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  PRIMARY KEY (guild_id, week_start)
);
CREATE INDEX IF NOT EXISTS nexabot_eh_weekly_due
  ON nexabot_eh_weekly_reports (next_attempt_at, scheduled_at) WHERE sent_at IS NULL;
`;

function reportError(status, code, english, hungarian) {
  return Object.assign(new Error(english), { status, code, hungarian });
}

async function database(sql, args = []) {
  const result = await dbQuery(sql, args);
  if (!result) throw reportError(503, DB_ERROR,
    'Service reporting is temporarily unavailable.', 'A szolgálati jelentés átmenetileg nem érhető el.');
  return result;
}

function localDay(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(value);
  const fields = Object.fromEntries(parts.map(({type, value: field}) => [type, field]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function addDays(date, days) {
  const utc = new Date(date + 'T00:00:00.000Z');
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0,10);
}

function previousWeek(now = new Date()) {
  const today = localDay(now);
  const day = new Date(today + 'T00:00:00.000Z').getUTCDay() || 7;
  return addDays(today, -day - 6);
}

function weeklyWindow(weekStart) {
  const candidate = weekStart || previousWeek();
  const day = new Date(candidate + 'T00:00:00.000Z');
  if (typeof candidate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)
    || !Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== candidate || day.getUTCDay() !== 1) {
    throw reportError(400, STAT_ERROR,
      'Choose a Monday for the weekly report.', 'A heti jelentéshez válassz egy hétfőt.');
  }
  return { weekStart: candidate, weekEnd: addDays(candidate, 7) };
}

async function collectWeekly(guildId, factionId, window, memberId, discordId) {
  const { rows } = await database(`
    WITH week_bounds AS (
      SELECT $3::date::timestamp AT TIME ZONE 'Europe/Budapest' AS start_at,
        ($3::date + 7)::timestamp AT TIME ZONE 'Europe/Budapest' AS end_at
    ), shifts AS (
      SELECT s.member_id, s.ended_at, s.id,
        GREATEST(s.started_at, w.start_at) AS from_at,
        LEAST(COALESCE(s.ended_at, NOW()), w.end_at) AS to_at
      FROM nexabot_eh_shifts s CROSS JOIN week_bounds w
      WHERE s.guild_id=$1 AND ($2::bigint IS NULL OR s.faction_id=$2)
        AND ($4::bigint IS NULL OR s.member_id=$4)
        AND ($5::text IS NULL OR s.discord_id=$5)
        AND s.started_at<w.end_at AND COALESCE(s.ended_at, NOW())>w.start_at
    ), shift_times AS (
      SELECT s.member_id,s.ended_at,
        EXTRACT(EPOCH FROM (s.to_at-s.from_at)) AS elapsed,
        COALESCE((SELECT SUM(EXTRACT(EPOCH FROM (
          LEAST(COALESCE(b.ended_at,s.to_at),s.to_at)-GREATEST(b.started_at,s.from_at)
        ))) FROM nexabot_eh_breaks b
          WHERE b.shift_id=s.id AND b.started_at<s.to_at AND COALESCE(b.ended_at,s.to_at)>s.from_at
        ),0) AS paused
      FROM shifts s WHERE s.to_at>s.from_at
    ), member_times AS (
      SELECT member_id,COUNT(*)::int AS shifts,
        COUNT(*) FILTER (WHERE ended_at IS NULL)::int AS open_shifts,
        FLOOR(SUM(GREATEST(0,elapsed-paused)))::bigint AS active_seconds,
        FLOOR(SUM(LEAST(paused,elapsed)))::bigint AS break_seconds
      FROM shift_times GROUP BY member_id
    )
    SELECT f.id AS faction_id,f.name AS faction_name,m.id AS member_id,
      m.roblox_id,m.roblox_username,m.discord_id,
      COALESCE(t.shifts,0) AS shifts, COALESCE(t.open_shifts,0) AS open_shifts,
      COALESCE(t.active_seconds,0) AS active_seconds,COALESCE(t.break_seconds,0) AS break_seconds,
      m.id IS NOT NULL AND t.member_id IS NULL AND w.end_at<=NOW() AS missing
    FROM nexabot_eh_factions f CROSS JOIN week_bounds w
    LEFT JOIN nexabot_eh_members m ON m.guild_id=f.guild_id AND m.faction_id=f.id
      AND ($4::bigint IS NULL OR m.id=$4)
      AND ($5::text IS NULL OR m.discord_id=$5)
      AND (m.joined_at<w.end_at AND (m.removed_at IS NULL OR m.removed_at>w.start_at)
        OR EXISTS (SELECT 1 FROM member_times historic WHERE historic.member_id=m.id))
    LEFT JOIN member_times t ON t.member_id=m.id
    WHERE f.guild_id=$1 AND ($2::bigint IS NULL OR f.id=$2)
      AND f.created_at<w.end_at
      AND (f.archived_at IS NULL OR f.archived_at>w.start_at OR t.member_id IS NOT NULL)
    ORDER BY LOWER(f.name),f.id,LOWER(m.roblox_username),m.id`,
  [guildId, factionId || null, window.weekStart, memberId || null, discordId || null]);

  const result = new Map();
  for (const row of rows) {
    const id = String(row.faction_id);
    if (!result.has(id)) result.set(id, { factionId:id, factionName:row.faction_name,
      totals:{shifts:0,activeSeconds:0,breakSeconds:0,openShifts:0,missingMembers:0}, members:[] });
    if (row.member_id === null) continue;
    const faction = result.get(id);
    const member = {
      memberId:String(row.member_id), robloxId:row.roblox_id, username:row.roblox_username, discordId:row.discord_id,
      shifts:Number(row.shifts), activeSeconds:Number(row.active_seconds), breakSeconds:Number(row.break_seconds),
      openShifts:Number(row.open_shifts), missing:row.missing
    };
    faction.members.push(member);
    for (const key of ['shifts','activeSeconds','breakSeconds','openShifts']) faction.totals[key] += member[key];
    faction.totals.missingMembers += Number(member.missing);
  }
  return result;
}

async function weeklyStats(guildId, factionId, weekStart, { memberId, discordId } = {}) {
  const window = weeklyWindow(weekStart);
  const factions = await collectWeekly(guildId, factionId, window, memberId, discordId);
  return { ...window, ...(factions.get(String(factionId)) || {
    factionId:String(factionId),factionName:'',members:[],
    totals:{shifts:0,activeSeconds:0,breakSeconds:0,openShifts:0,missingMembers:0}
  }) };
}

async function validateReportChannel(guild, channelId, managerRoleId) {
  if (!guild || !channelId) return null;
  const [channel, roles] = await Promise.all([
    guild.channels.fetch(channelId, { force:true, cache:false }).catch(() => null),
    guild.roles.fetch().catch(() => null)
  ]);
  if (!channel || !roles || channel.guildId !== guild.id
    || ![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type)) return null;

  const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
  const everyone = roles.get(guild.id);
  if (!me || !everyone || channel.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel)) return null;
  const mustHave = [PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.AttachFiles];
  if (!channel.permissionsFor(me)?.has(mustHave)) return null;
  for (const role of roles.values()) {
    if (role.id === guild.id || role.id === managerRoleId || role.tags?.botId === me.id) continue;
    if (channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel)) return null;
  }
  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    if (overwrite.type === OverwriteType.Member && overwrite.id !== guild.ownerId && overwrite.id !== me.id
      && overwrite.allow.has(PermissionFlagsBits.ViewChannel, false)) return null;
  }
  return channel;
}

async function enqueueReports() {
  await database(`
    WITH anchors AS (
      SELECT s.guild_id, s.report_channel_id, s.report_schedule_since,
        local.send_week::date AS send_week,
        ((local.send_week::date + (s.report_day-1)::int)
          + s.report_time::time) AT TIME ZONE 'Europe/Budapest' AS scheduled_at
      FROM nexabot_eh_settings s
      CROSS JOIN LATERAL generate_series(
        date_trunc('week',NOW() AT TIME ZONE 'Europe/Budapest') - ($1::int*INTERVAL '1 week'),
        date_trunc('week',NOW() AT TIME ZONE 'Europe/Budapest'),
        INTERVAL '1 week'
      ) AS local(send_week)
      WHERE s.report_channel_id IS NOT NULL AND s.report_day BETWEEN 1 AND 7
        AND s.report_time ~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'
    )
    INSERT INTO nexabot_eh_weekly_reports AS jobs (guild_id,week_start,channel_id,scheduled_at,schedule_since)
    SELECT guild_id,send_week-7,report_channel_id,scheduled_at,report_schedule_since FROM anchors
    WHERE scheduled_at<=NOW() AND scheduled_at>=report_schedule_since
    ON CONFLICT (guild_id,week_start) DO UPDATE SET
      channel_id=EXCLUDED.channel_id,scheduled_at=EXCLUDED.scheduled_at,schedule_since=EXCLUDED.schedule_since,
      next_attempt_at=NOW(),attempts=0,lease_token=NULL,lease_until=NULL
    WHERE jobs.sent_at IS NULL AND jobs.schedule_since<EXCLUDED.schedule_since
      AND (jobs.lease_until IS NULL OR jobs.lease_until<NOW())`, [LOOKBACK_WEEKS]);
}

async function leaseReport(token, guildIds) {
  if (!guildIds.length) return null;
  const { rows } = await database(`
    UPDATE nexabot_eh_weekly_reports AS report
    SET lease_token=$1,lease_until=NOW()+INTERVAL '5 minutes'
    WHERE (report.guild_id,report.week_start)=(
      SELECT r.guild_id,r.week_start FROM nexabot_eh_weekly_reports r
      JOIN nexabot_eh_settings s ON s.guild_id=r.guild_id AND s.report_channel_id=r.channel_id
        AND s.report_schedule_since=r.schedule_since
      WHERE r.guild_id=ANY($2::text[]) AND r.sent_at IS NULL AND r.next_attempt_at<=NOW()
        AND (r.lease_until IS NULL OR r.lease_until<=NOW())
      ORDER BY r.next_attempt_at,r.scheduled_at,r.guild_id
      LIMIT 1 FOR UPDATE OF r SKIP LOCKED
    )
    RETURNING report.*,report.week_start::text AS local_week`, [token,guildIds]);
  return rows[0] || null;
}

function csvCell(value) {
  const text = String(value ?? '');
  const escaped = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + escaped.replaceAll('"','""') + '"';
}

function renderReport(factions, window, language) {
  const english = language === 'en';
  const t = (en, hu) => english ? en : hu;
  const lines = [[
    t('Scope','Hatókör'), t('Faction','Frakció'), t('Roblox username','Roblox-felhasználónév'), 'Roblox ID',
    t('Discord ID','Discord-azonosító'), t('Shifts','Szolgálatok'), t('Active minutes','Szolgálati perc'),
    t('Break minutes','Szünetperc'), t('Unclosed shifts','Nyitott szolgálatok'), t('Missing shifts','Hiányzók')
  ]];
  const minutes = value => Math.round(value/60*100)/100;
  let members = 0;
  let missing = 0;
  for (const faction of factions.values()) {
    const total = faction.totals;
    lines.push([t('Faction','Frakció'),faction.factionName,'','','',total.shifts,minutes(total.activeSeconds),
      minutes(total.breakSeconds),total.openShifts,total.missingMembers]);
    members += faction.members.length;
    missing += total.missingMembers;
    for (const member of faction.members) {
      lines.push([t('Member','Tag'),faction.factionName,member.username,member.robloxId,member.discordId,member.shifts,
        minutes(member.activeSeconds),minutes(member.breakSeconds),member.openShifts,member.missing ? 1 : 0]);
    }
  }
  const end = addDays(window.weekEnd,-1);
  const content = t(
    `**Emergency Hamburg weekly duty report**\n${window.weekStart} – ${end} (Europe/Budapest)\n${factions.size} factions • ${members} roster entries • ${missing} without recorded duty\nFaction and member totals are in the attachment. Duty is recorded manually.`,
    `**Emergency Hamburg heti szolgálati jelentés**\n${window.weekStart} – ${end} (Europe/Budapest)\n${factions.size} frakció • ${members} frakciótagság • ${missing} rögzített szolgálat nélkül\nA frakció- és tagonkénti összesítés a mellékletben található. A szolgálatokat a tagok indítják.`
  );
  return {
    content, allowedMentions:{parse:[]},
    files:[{attachment:Buffer.from('\ufeff' + lines.map(line => line.map(csvCell).join(',')).join('\r\n')),
      name:`emergency-hamburg-${window.weekStart}.csv`}]
  };
}

async function deliverReport(client, job, token) {
  const settingsResult = await database(`
    SELECT manager_role_id FROM nexabot_eh_settings WHERE guild_id=$1
      AND report_channel_id=$2 AND report_schedule_since = (
        SELECT schedule_since FROM nexabot_eh_weekly_reports
        WHERE guild_id=$1 AND week_start=$3 AND lease_token=$4
      )`,[job.guild_id,job.channel_id,job.local_week,token]);
  if (!settingsResult.rows.length) return;
  const guild = client.guilds.cache.get(job.guild_id);
  const window = weeklyWindow(job.local_week);
  const factions = await collectWeekly(job.guild_id, null, window);
  const channel = await validateReportChannel(guild, job.channel_id, settingsResult.rows[0].manager_role_id);
  if (!channel) throw reportError(409,'eh_report_channel_unavailable',
    'The private reporting channel is unavailable.', 'A zárt jelentéscsatorna nem érhető el.');
  const live = await database(`
    SELECT 1 FROM nexabot_eh_weekly_reports r JOIN nexabot_eh_settings s ON s.guild_id=r.guild_id
    WHERE r.guild_id=$1 AND r.week_start=$2 AND r.lease_token=$3 AND r.lease_until>NOW()
      AND s.report_channel_id=r.channel_id AND s.report_schedule_since=r.schedule_since
      AND s.manager_role_id IS NOT DISTINCT FROM $4::text`,
  [job.guild_id,job.local_week,token,settingsResult.rows[0].manager_role_id]);
  if (!live.rows.length) return;
  const nonce = 'ehr:' + createHash('sha256').update(`${guild.id}:${job.local_week}`).digest('hex').slice(0,20);
  await channel.send({ ...renderReport(factions, window, localeFor(guild)), nonce, enforceNonce:true });
  await database(`
    UPDATE nexabot_eh_weekly_reports SET sent_at=NOW(),lease_until=NULL,lease_token=NULL
    WHERE guild_id=$1 AND week_start=$2 AND lease_token=$3
  `,[job.guild_id,job.local_week,token]);
  await recordAudit('eh_weekly_report_sent',{ guildId:guild.id,targetId:channel.id,metadata:{weekStart:job.local_week} });
}

function startReports(client) {
  let stopping = false;
  let running = false;
  async function tick() {
    if (stopping || running || !client.isReady()) return;
    running = true;
    try {
      await enqueueReports();
      const guildIds = [...client.guilds.cache.values()].filter(guild => guild.available !== false).map(guild => guild.id);
      for (let count=0; count<8 && !stopping; count++) {
        const token = randomBytes(12).toString('hex');
        const job = await leaseReport(token,guildIds);
        if (!job) break;
        try {
          await deliverReport(client,job,token);
        } catch (error) {
          const delay = Math.min(3600,60 * 2 ** Math.min(job.attempts,6));
          await database(`
            UPDATE nexabot_eh_weekly_reports
            SET attempts=attempts+1,next_attempt_at=NOW()+($4::integer*INTERVAL '1 second'),lease_token=NULL,lease_until=NULL
            WHERE guild_id=$1 AND week_start=$2 AND lease_token=$3
          `,[job.guild_id,job.local_week,token,delay]);
          if (job.attempts === 0) await recordError(error,{command:'eh_weekly_report',guildId:job.guild_id});
        }
      }
    } catch (error) {
      await recordError(error,{command:'eh_weekly_scheduler'});
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void tick(),REPORT_INTERVAL);
  timer.unref();
  void tick();
  return { tick, stop:() => { stopping = true; clearInterval(timer); } };
}

module.exports = { SCHEMA, previousWeek, weeklyStats, validateReportChannel, startReports };
