const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { recordAudit, recordError } = require('./telemetry');
const { context, factionScope, query, EhError } = require('./emergency-hamburg');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_eh_shifts (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  faction_id BIGINT NOT NULL,
  member_id BIGINT NOT NULL,
  discord_id TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  pause_started_at TIMESTAMPTZ,
  revision INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (guild_id,faction_id) REFERENCES nexabot_eh_factions(guild_id,id),
  FOREIGN KEY (guild_id,faction_id,member_id) REFERENCES nexabot_eh_members(guild_id,faction_id,id),
  CHECK (ended_at IS NULL OR (ended_at >= started_at AND pause_started_at IS NULL)),
  CHECK (pause_started_at IS NULL OR pause_started_at >= started_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_eh_one_open_shift
  ON nexabot_eh_shifts(guild_id,discord_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS nexabot_eh_faction_shift_history
  ON nexabot_eh_shifts(guild_id,faction_id,started_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS nexabot_eh_user_shift_history
  ON nexabot_eh_shifts(guild_id,discord_id,started_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS nexabot_eh_breaks (
  id BIGSERIAL PRIMARY KEY,
  shift_id BIGINT NOT NULL REFERENCES nexabot_eh_shifts(id),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX IF NOT EXISTS nexabot_eh_shift_breaks ON nexabot_eh_breaks(shift_id,started_at,id);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_eh_one_open_break ON nexabot_eh_breaks(shift_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS nexabot_eh_duty_audit (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  faction_id BIGINT NOT NULL,
  shift_id BIGINT NOT NULL REFERENCES nexabot_eh_shifts(id),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT,
  before_state JSONB,
  after_state JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_eh_shift_audit ON nexabot_eh_duty_audit(guild_id,shift_id,id);
CREATE OR REPLACE FUNCTION nexabot_eh_require_active_roster() RETURNS TRIGGER AS $$
DECLARE
  active_faction BOOLEAN;
  active_member BOOLEAN;
BEGIN
  SELECT archived_at IS NULL INTO active_faction FROM nexabot_eh_factions
  WHERE id=NEW.faction_id AND guild_id=NEW.guild_id FOR UPDATE;
  SELECT removed_at IS NULL AND discord_id=NEW.discord_id INTO active_member FROM nexabot_eh_members
  WHERE id=NEW.member_id AND faction_id=NEW.faction_id AND guild_id=NEW.guild_id FOR UPDATE;
  IF active_faction IS DISTINCT FROM TRUE OR active_member IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'No active membership for this shift'
      USING ERRCODE='23514',CONSTRAINT='eh_active_faction_or_member';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS nexabot_eh_shift_active_roster ON nexabot_eh_shifts;
CREATE TRIGGER nexabot_eh_shift_active_roster BEFORE INSERT ON nexabot_eh_shifts
  FOR EACH ROW EXECUTE FUNCTION nexabot_eh_require_active_roster();
`;

const ID = /^[1-9]\d{0,17}$/;
const TIME_ZONE = 'Europe/Budapest';
const localTimeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
});

function fail(status, english, hungarian) {
  throw new EhError(status,english,hungarian);
}

function asId(value) {
  const id = String(value || '');
  if (!ID.test(id)) fail(400,'Enter a valid faction or duty ID.','Adj meg érvényes frakció- vagy szolgálatazonosítót.');
  return id;
}

function timeError() {
  return fail(400,'Enter a valid date and time in Europe/Budapest.','Adj meg érvényes dátumot és időpontot a budapesti időzóna szerint.');
}

function partsAt(date) {
  const parts = Object.fromEntries(localTimeFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

function parseDutyLocal(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return timeError();
    return value;
  }
  const input = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input)) {
    const [day] = input.split('T');
    const exactDay = new Date(day+'T00:00:00Z');
    const date = new Date(input);
    if (!Number.isFinite(date.getTime()) || !Number.isFinite(exactDay.getTime()) || exactDay.toISOString().slice(0,10) !== day) return timeError();
    return date;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(input)) return timeError();
  const local = input.length === 16 ? input+':00' : input;
  const utc = new Date(local+'Z');
  if (!Number.isFinite(utc.getTime())) return timeError();
  const matches = [120,60].map(minutes=>new Date(utc.getTime()-minutes*60_000))
    .filter(date=>partsAt(date)===local);
  if (matches.length !== 1) {
    if (matches.length > 1) fail(400,'This local time occurs twice. Enter an explicit UTC offset.','Ez a helyi időpont kétszer fordul elő. Adj meg egyértelmű UTC-eltolást.');
    return timeError();
  }
  return matches[0];
}

function shiftDuration(row, now = Date.now()) {
  const start = new Date(row.started_at).getTime();
  const end = row.ended_at ? new Date(row.ended_at).getTime() : Number(now);
  const elapsedSeconds = Math.max(0, Math.floor((end-start)/1000));
  const pausedSeconds = Math.max(0, Math.min(elapsedSeconds, Number(row.break_seconds ?? 0)));
  const activeSeconds = row.active_seconds === undefined
    ? Math.max(0,elapsedSeconds-pausedSeconds)
    : Math.max(0,Math.min(elapsedSeconds,Number(row.active_seconds)));
  return { elapsedSeconds, breakSeconds:pausedSeconds, activeSeconds };
}

const ENTRY_FIELDS = `s.*, f.name AS faction_name, f.log_channel_id, m.roblox_id, m.roblox_username,
  GREATEST(0,FLOOR(EXTRACT(EPOCH FROM(COALESCE(s.ended_at,NOW())-s.started_at))-p.seconds)::bigint) AS active_seconds,
  FLOOR(p.seconds)::bigint AS break_seconds`;
const ENTRY_JOINS = `JOIN nexabot_eh_factions f ON f.id=s.faction_id AND f.guild_id=s.guild_id
  JOIN nexabot_eh_members m ON m.id=s.member_id AND m.guild_id=s.guild_id AND m.faction_id=s.faction_id
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(EXTRACT(EPOCH FROM GREATEST(INTERVAL '0 seconds',
      LEAST(COALESCE(b.ended_at,NOW()),COALESCE(s.ended_at,NOW())) - GREATEST(b.started_at,s.started_at)))),0) AS seconds
    FROM nexabot_eh_breaks b WHERE b.shift_id=s.id
  ) p`;

async function findDuty(guildId,id) {
  return (await query(`SELECT ${ENTRY_FIELDS} FROM nexabot_eh_shifts s ${ENTRY_JOINS}
    WHERE s.guild_id=$1 AND s.id=$2`,[guildId,id])).rows[0] || null;
}

async function currentDuty(guild,actorId) {
  const ctx=await context(guild,actorId);
  return (await query(`SELECT ${ENTRY_FIELDS} FROM nexabot_eh_shifts s ${ENTRY_JOINS}
    WHERE s.guild_id=$1 AND s.discord_id=$2 AND s.ended_at IS NULL`,[ctx.guildId,ctx.actorId])).rows[0] || null;
}

async function dutyHistory(guild,actorId,{ factionId, own=false, limit=30, offset=0 }={}) {
  const ctx=await context(guild,actorId);
  const faction=factionId ? await factionScope(ctx,asId(factionId)) : null;
  const rows=await query(`SELECT ${ENTRY_FIELDS} FROM nexabot_eh_shifts s ${ENTRY_JOINS}
    WHERE s.guild_id=$1 AND ($2::bigint IS NULL OR s.faction_id=$2)
      AND ($3::boolean OR s.discord_id=$4)
    ORDER BY s.started_at DESC,s.id DESC LIMIT $5 OFFSET $6`,[
    ctx.guildId,faction?.faction.id || null,Boolean(faction?.manages && !own),ctx.actorId,
    Math.min(101,Math.max(1,Number.isSafeInteger(Number(limit)) ? Number(limit) : 30)),
    Math.min(10_000,Math.max(0,Number.isSafeInteger(Number(offset)) ? Number(offset) : 0))
  ]);
  return rows.rows;
}

async function dutyAudit(guild,actorId,factionId) {
  const ctx=await context(guild,actorId);
  const { faction }=await factionScope(ctx,factionId,{manage:true});
  const result=await query(`SELECT shift_id,actor_id,action,reason,created_at
    FROM nexabot_eh_duty_audit WHERE guild_id=$1 AND faction_id=$2 AND action IN ('adjust','close')
    ORDER BY created_at DESC,id DESC LIMIT 25`,[ctx.guildId,faction.id]);
  return result.rows;
}

async function startShift(ctx,factionId) {
  const choice=factionId ? asId(factionId) : null;
  const { rows }=await query(`SELECT m.id,m.faction_id
    FROM nexabot_eh_members m JOIN nexabot_eh_factions f ON f.id=m.faction_id AND f.guild_id=m.guild_id
    WHERE m.guild_id=$1 AND m.discord_id=$2 AND m.removed_at IS NULL AND f.archived_at IS NULL
      AND ($3::bigint IS NULL OR m.faction_id=$3) ORDER BY m.id LIMIT 2`,[ctx.guildId,ctx.actorId,choice]);
  if (!rows.length) fail(403,'You need an active Discord-linked faction membership.','Ehhez aktív, Discord-fiókhoz kapcsolt frakciótagság kell.');
  if (rows.length!==1) fail(400,'Choose a faction to start duty.','Válassz frakciót a szolgálat indításához.');
  const result=await query(`WITH changed AS (
    INSERT INTO nexabot_eh_shifts(guild_id,faction_id,member_id,discord_id)
    VALUES($1,$2,$3,$4) ON CONFLICT(guild_id,discord_id) WHERE ended_at IS NULL DO NOTHING RETURNING *
  ), audit AS (
    INSERT INTO nexabot_eh_duty_audit(guild_id,faction_id,shift_id,actor_id,action,after_state)
    SELECT guild_id,faction_id,id,$4,'start',to_jsonb(changed) FROM changed
  ) SELECT id FROM changed`,[ctx.guildId,rows[0].faction_id,rows[0].id,ctx.actorId]).catch(error=>{
    if (error.constraint==='eh_active_faction_or_member') fail(409,'This faction membership changed. Refresh and retry.','A frakciótagság megváltozott. Frissíts, majd próbáld újra.');
    throw error;
  });
  if (!result.rows.length) fail(409,'You already have an open duty in this server.','Ezen a szerveren már van nyitott szolgálatod.');
  return result.rows[0].id;
}

const TRANSITIONS = {
  pause:{
    condition:'AND pause_started_at IS NULL',
    shift:'pause_started_at=GREATEST(clock_timestamp(),s.started_at)',
    pause:`INSERT INTO nexabot_eh_breaks(shift_id,started_at)
      SELECT id,pause_started_at FROM changed RETURNING *`,
    bad:['Only a running duty can be paused.','Csak folyamatban lévő szolgálatot szüneteltethetsz.']
  },
  resume:{
    condition:'AND pause_started_at IS NOT NULL',
    shift:'pause_started_at=NULL',
    pause:`UPDATE nexabot_eh_breaks b SET ended_at=GREATEST(clock_timestamp(),b.started_at)
      FROM changed c WHERE b.shift_id=c.id AND b.ended_at IS NULL RETURNING b.*`,
    bad:['Only a paused duty can be resumed.','Csak szünetelő szolgálatot folytathatsz.']
  },
  end:{
    condition:'',
    shift:'pause_started_at=NULL,ended_at=GREATEST(clock_timestamp(),s.started_at,s.pause_started_at)',
    pause:`UPDATE nexabot_eh_breaks b SET ended_at=c.ended_at
      FROM changed c WHERE b.shift_id=c.id AND b.ended_at IS NULL RETURNING b.*`,
    bad:['There is no open duty for this action.','Ehhez a művelethez nincs nyitott szolgálat.']
  }
};

async function transition(ctx, action, factionId) {
  const target=factionId ? asId(factionId) : null;
  const rule=TRANSITIONS[action];
  const result=await query(`WITH source AS MATERIALIZED (
    SELECT * FROM nexabot_eh_shifts WHERE guild_id=$1 AND discord_id=$2 AND ended_at IS NULL
      AND ($3::bigint IS NULL OR faction_id=$3) ${rule.condition} FOR UPDATE
  ), changed AS (
    UPDATE nexabot_eh_shifts s SET ${rule.shift},revision=s.revision+1
    FROM source src WHERE s.id=src.id RETURNING s.*
  ), pause_change AS (${rule.pause}), audit AS (
    INSERT INTO nexabot_eh_duty_audit(guild_id,faction_id,shift_id,actor_id,action,before_state,after_state)
    SELECT c.guild_id,c.faction_id,c.id,$2,$4,to_jsonb(src),
      jsonb_build_object('shift',to_jsonb(c),'pause',(SELECT to_jsonb(p) FROM pause_change p))
    FROM changed c JOIN source src ON src.id=c.id
  ) SELECT id FROM changed`,[ctx.guildId,ctx.actorId,target,action]);
  if (!result.rows.length) fail(409,...rule.bad);
  return result.rows[0].id;
}

const ACTION_LABELS={
  start:['Duty started','Szolgálat elindítva'], pause:['Duty paused','Szolgálat szüneteltetve'],
  resume:['Duty resumed','Szolgálat folytatva'],end:['Duty ended','Szolgálat lezárva'],
  close:['Duty closed by staff','Vezető által lezárt szolgálat'], adjust:['Duty corrected by staff','Vezető által javított szolgálat']
};

async function logDiscord(ctx,row,action) {
  if (!row?.log_channel_id) return;
  const { guild,language }=ctx;
  const channel=await guild.channels.fetch(row.log_channel_id,{force:true,cache:false}).catch(()=>null);
  const everyone=guild.roles.everyone;
  const me=guild.members.me || await guild.members.fetchMe().catch(()=>null);
  if (!channel || channel.guildId!==guild.id || ![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type)
    || !everyone || !me || channel.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel)!==false
    || !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages])) return;
  const en=language==='en';
  const label=ACTION_LABELS[action][en?0:1];
  const activeMinutes=Math.floor(shiftDuration(row).activeSeconds/60);
  await channel.send({
    content:`**${label}** · ${activeMinutes} ${en?'min':'perc'} · <t:${Math.floor(Date.now()/1000)}:f>`,
    allowedMentions:{parse:[]}
  });
}

async function publishAction(ctx,row,action) {
  await recordAudit(`eh_duty_${action}`,{guildId:ctx.guildId,actorId:ctx.actorId,targetId:String(row.id),metadata:{factionId:String(row.faction_id)}});
  logDiscord(ctx,row,action).catch(error=>recordError(error,{command:'eh_duty_log',guildId:ctx.guildId,userId:ctx.actorId}));
  return row;
}

async function dutyAction(guild,actorId,{action,factionId}={}) {
  if (action!=='start' && !Object.hasOwn(TRANSITIONS,action)) fail(400,'Unknown duty action.','Ismeretlen szolgálati művelet.');
  const ctx=await context(guild,actorId);
  const id=action==='start' ? await startShift(ctx,factionId) : await transition(ctx,action,factionId);
  return publishAction(ctx,await findDuty(ctx.guildId,id),action);
}

async function correctDuty(guild,actorId,{shiftId,factionId,revision,reason,action,startedAt,endedAt,breakStartedAt,breakEndedAt}={}) {
  if (!['close','adjust'].includes(action)) fail(400,'Unknown staff duty action.','Ismeretlen vezetői szolgálati művelet.');
  const id=asId(shiftId);
  const expected=Number(revision);
  const note=String(reason || '').trim();
  if (!Number.isSafeInteger(expected) || expected<1 || expected>=2_147_483_647 || note.length<3 || note.length>500) {
    fail(400,'A current revision and a reason of 3 to 500 characters are required.','Az aktuális verzió és egy 3–500 karakteres indok megadása kötelező.');
  }
  const ctx=await context(guild,actorId);
  const { rows:[target] }=await query(`SELECT faction_id FROM nexabot_eh_shifts
    WHERE id=$1 AND guild_id=$2 AND ($3::bigint IS NULL OR faction_id=$3)`,[id,ctx.guildId,factionId ? asId(factionId) : null]);
  if (!target) fail(404,'The duty was not found.','A szolgálat nem található.');
  await factionScope(ctx,target.faction_id,{manage:true});
  const start=parseDutyLocal(startedAt);
  const end=parseDutyLocal(endedAt);
  const from=parseDutyLocal(breakStartedAt);
  const until=parseDutyLocal(breakEndedAt);
  if (Boolean(from)!==Boolean(until) || (from && from>=until)) fail(400,'Enter an ordered start and end for the corrected break.','A javított szünethez a kezdő- és záróidőt is helyes sorrendben add meg.');
  if (action==='adjust' && !start && !end && !from) fail(400,'Enter a time to correct.','Adj meg egy javítandó időpontot.');
  const result=await query(`WITH source AS MATERIALIZED (
    SELECT s.*,COALESCE($6::timestamptz,s.started_at) AS corrected_start,
      COALESCE($7::timestamptz,s.ended_at,NOW()) AS corrected_end
    FROM nexabot_eh_shifts s
    WHERE s.id=$1 AND s.guild_id=$2 AND s.revision=$3
      AND (($5='close' AND s.ended_at IS NULL) OR ($5='adjust' AND s.ended_at IS NOT NULL))
      AND ($11::boolean OR ($12::text IS NOT NULL AND EXISTS (
        SELECT 1 FROM nexabot_eh_settings cfg WHERE cfg.guild_id=s.guild_id AND cfg.manager_role_id=$12
      )) OR EXISTS (
        SELECT 1 FROM nexabot_eh_members m WHERE m.guild_id=s.guild_id AND m.faction_id=s.faction_id
          AND m.discord_id=$4 AND m.removed_at IS NULL AND m.is_leader
      )) FOR UPDATE
  ), valid AS MATERIALIZED (
    SELECT src.* FROM source src WHERE corrected_start<=corrected_end AND corrected_end<=NOW()
      AND ($8::timestamptz IS NULL OR ($8>=corrected_start AND $9::timestamptz<=corrected_end))
      AND NOT EXISTS (
        SELECT 1 FROM nexabot_eh_shifts other WHERE other.guild_id=src.guild_id AND other.discord_id=src.discord_id
          AND other.id<>src.id AND other.started_at<corrected_end
          AND COALESCE(other.ended_at,'infinity'::timestamptz)>corrected_start
      )
  ), before AS MATERIALIZED (
    SELECT v.id,jsonb_build_object('shift',to_jsonb(v)-'corrected_start'-'corrected_end',
      'breaks',COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.started_at,b.id) FROM nexabot_eh_breaks b WHERE b.shift_id=v.id),'[]'::jsonb)) AS value
    FROM valid v
  ), changed AS (
    UPDATE nexabot_eh_shifts s SET started_at=v.corrected_start,ended_at=v.corrected_end,pause_started_at=NULL,revision=s.revision+1
    FROM valid v WHERE s.id=v.id AND EXISTS (SELECT 1 FROM before p WHERE p.id=v.id) RETURNING s.*
  ), removed AS (
    DELETE FROM nexabot_eh_breaks b USING changed c WHERE b.shift_id=c.id
      AND ($8::timestamptz IS NOT NULL OR b.started_at>=c.ended_at OR COALESCE(b.ended_at,c.ended_at)<=c.started_at)
  ), clipped AS (
    UPDATE nexabot_eh_breaks b
    SET started_at=GREATEST(b.started_at,c.started_at),ended_at=LEAST(COALESCE(b.ended_at,c.ended_at),c.ended_at)
    FROM changed c WHERE b.shift_id=c.id AND $8::timestamptz IS NULL
      AND b.started_at<c.ended_at AND COALESCE(b.ended_at,c.ended_at)>c.started_at RETURNING b.*
  ), inserted AS (
    INSERT INTO nexabot_eh_breaks(shift_id,started_at,ended_at)
    SELECT id,$8,$9 FROM changed WHERE $8::timestamptz IS NOT NULL RETURNING *
  ), audit AS (
    INSERT INTO nexabot_eh_duty_audit(guild_id,faction_id,shift_id,actor_id,action,reason,before_state,after_state)
    SELECT c.guild_id,c.faction_id,c.id,$4,$5,$10,p.value,
      jsonb_build_object('shift',to_jsonb(c),'breaks',COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.started_at,b.id)
        FROM (SELECT * FROM clipped UNION ALL SELECT * FROM inserted) b),'[]'::jsonb))
    FROM changed c JOIN before p ON c.id=p.id
  ) SELECT (SELECT id FROM changed) AS id,EXISTS(SELECT 1 FROM source) AS matches`,[
    id,ctx.guildId,expected,ctx.actorId,action,start,end,from,until,note,ctx.owner,
    ctx.manager ? ctx.settings.manager_role_id : null
  ]);
  const row=result.rows[0];
  if (!row.id && row.matches) fail(400,'Time is out of range or overlaps another duty.','Az időpont kívül esik a megengedett tartományon, vagy átfed egy másik szolgálattal.');
  if (!row.id) fail(409,'The duty or permissions changed. Reload the page.','A szolgálat vagy a jogosultság megváltozott. Töltsd újra az oldalt.');
  return publishAction(ctx,await findDuty(ctx.guildId,row.id),action);
}

module.exports={SCHEMA,dutyAction,dutyHistory,dutyAudit,currentDuty,correctDuty,shiftDuration,parseDutyLocal};
