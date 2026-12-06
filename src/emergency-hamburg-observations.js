const { randomUUID } = require('node:crypto');
const { EhError, factionScope, query } = require('./emergency-hamburg');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_eh_observation_runs (
  id UUID PRIMARY KEY,
  guild_id TEXT NOT NULL,
  faction_id BIGINT NOT NULL,
  observer_id TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '2 hours'),
  stopped_at TIMESTAMPTZ,
  baseline_at TIMESTAMPTZ,
  UNIQUE (id,guild_id,faction_id),
  FOREIGN KEY (guild_id,faction_id) REFERENCES nexabot_eh_factions(guild_id,id)
);
CREATE TABLE IF NOT EXISTS nexabot_eh_observations (
  run_id UUID NOT NULL,
  guild_id TEXT NOT NULL,
  faction_id BIGINT NOT NULL,
  member_id BIGINT NOT NULL,
  username TEXT NOT NULL,
  is_baseline BOOLEAN NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source TEXT NOT NULL DEFAULT 'shared_roster' CHECK (source='shared_roster'),
  PRIMARY KEY (run_id,member_id),
  FOREIGN KEY (run_id,guild_id,faction_id) REFERENCES nexabot_eh_observation_runs(id,guild_id,faction_id),
  FOREIGN KEY (guild_id,faction_id,member_id) REFERENCES nexabot_eh_members(guild_id,faction_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_eh_observation_run_username
  ON nexabot_eh_observations(run_id,lower(username));
CREATE INDEX IF NOT EXISTS nexabot_eh_observation_recent
  ON nexabot_eh_observations(guild_id,faction_id,observed_at DESC,member_id DESC);
`;

const RUN_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HANDLE = /^@[a-zA-Z0-9_]{3,20}$/;

function assertRunId(runId) {
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) {
    throw new EhError(400, 'Invalid roster observation session.', 'Érvénytelen névsormegfigyelési munkamenet.');
  }
}

function normalizeHandles(usernames) {
  if (!Array.isArray(usernames) || !usernames.length || usernames.length > 44 ||
      usernames.some(username => typeof username !== 'string' || !HANDLE.test(username))) {
    throw new EhError(400, 'Send 1 to 44 explicitly shown @usernames.', 'Adj meg 1–44, a listában látható @felhasználónevet.');
  }
  return [...new Set(usernames.map(username => username.slice(1).toLowerCase()))];
}

async function startObservation(ctx, factionId) {
  const { faction } = await factionScope(ctx, factionId, { observe: true });
  const result = await query(
    `INSERT INTO nexabot_eh_observation_runs(id,guild_id,faction_id,observer_id)
     VALUES($1,$2,$3,$4) RETURNING id,expires_at`,
    [randomUUID(), ctx.guildId, faction.id, ctx.actorId]
  );
  return result.rows[0];
}

async function observationReport(ctx, factionId, runId, usernames) {
  const { faction } = await factionScope(ctx, factionId, { observe: true });
  assertRunId(runId);
  const handles = normalizeHandles(usernames);
  // The run lock fixes which accepted frame is the baseline even when reports arrive together.
  const { rows } = await query(`
    WITH open_run AS MATERIALIZED (
      SELECT id,baseline_at
      FROM nexabot_eh_observation_runs
      WHERE id=$1 AND guild_id=$2 AND faction_id=$3 AND observer_id=$4
        AND expires_at>NOW() AND stopped_at IS NULL
      FOR UPDATE
    ), active_run AS (
      UPDATE nexabot_eh_observation_runs run
      SET baseline_at=COALESCE(run.baseline_at,NOW())
      FROM open_run current
      WHERE run.id=current.id
      RETURNING run.id,run.guild_id,run.faction_id,current.baseline_at IS NULL AS is_baseline
    ), matches AS (
      SELECT MIN(member.id) AS member_id
      FROM nexabot_eh_members member
      JOIN active_run run ON member.guild_id=run.guild_id AND member.faction_id=run.faction_id
      WHERE member.removed_at IS NULL AND member.roblox_id IS NOT NULL
        AND lower(member.roblox_username)=ANY($5::text[])
      GROUP BY lower(member.roblox_username)
      HAVING COUNT(*)=1
    ), recorded AS (
      INSERT INTO nexabot_eh_observations(run_id,guild_id,faction_id,member_id,username,is_baseline)
      SELECT run.id,run.guild_id,run.faction_id,member.id,member.roblox_username,run.is_baseline
      FROM matches
      JOIN nexabot_eh_members member ON member.id=matches.member_id
      JOIN active_run run ON member.guild_id=run.guild_id AND member.faction_id=run.faction_id
      ON CONFLICT DO NOTHING
      RETURNING username,observed_at,is_baseline
    )
    SELECT EXISTS (SELECT 1 FROM active_run) AS accepted,
      COALESCE((SELECT jsonb_agg(to_jsonb(recorded) ORDER BY lower(username)) FROM recorded),'[]') AS inserted
  `, [runId, ctx.guildId, faction.id, ctx.actorId, handles]);
  if (!rows[0].accepted) {
    throw new EhError(409, 'Start a new roster observation session.', 'Indíts új névsormegfigyelési munkamenetet.');
  }
  return { inserted: rows[0].inserted };
}

async function stopObservation(ctx, factionId, runId) {
  const { faction } = await factionScope(ctx, factionId, { observe: true });
  assertRunId(runId);
  const result = await query(`
    UPDATE nexabot_eh_observation_runs SET stopped_at=NOW()
    WHERE id=$1 AND guild_id=$2 AND faction_id=$3 AND observer_id=$4
      AND stopped_at IS NULL RETURNING id
  `, [runId, ctx.guildId, faction.id, ctx.actorId]);
  return result.rows.length > 0;
}

async function listObservations(ctx, factionId) {
  const { faction } = await factionScope(ctx, factionId, { observe: true });
  const result = await query(`
    SELECT seen.username,seen.observed_at,seen.is_baseline,run.observer_id
    FROM nexabot_eh_observations seen
    JOIN nexabot_eh_observation_runs run ON run.id=seen.run_id
    WHERE seen.guild_id=$1 AND seen.faction_id=$2
    ORDER BY seen.observed_at DESC,seen.member_id DESC,seen.run_id
    LIMIT 100
  `, [ctx.guildId, faction.id]);
  return result.rows;
}

module.exports = { SCHEMA, startObservation, observationReport, stopObservation, listObservations };
