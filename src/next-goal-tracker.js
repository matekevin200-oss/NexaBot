const core = require('./platform-core');
const genesis = require('./next-genesis');

const METRICS = {
  reply_seconds: { maximum: 604800, direction: 'at_most' },
  messages: { maximum: 100000000, direction: 'at_least' },
  members: { maximum: 100000000, direction: 'at_least' },
  open_tickets: { maximum: 10000000, direction: 'at_most' }
};

function bound(value, max) {
  const valid = /^\d{1,9}$/.test(String(value)) && Number(value) <= max;
  if (!valid) core.fail(400, 'Invalid numeric target / Érvénytelen számérték.');
  return Number(value);
}

function id(value) {
  if (!/^[1-9]\d{0,17}$/.test(String(value))) core.fail(400, 'Invalid plan ID / Érvénytelen tervazonosító.');
  return String(value);
}

function metricValue(observed, metric) {
  if (metric === 'reply_seconds') return observed.responses?.meanSeconds ?? null;
  if (metric === 'messages') return observed.messages7d === null ? null : Number(observed.messages7d);
  if (metric === 'members') return observed.members ?? null;
  return observed.tickets.filter(row => ['open','pending'].includes(row.status)).reduce((count, row) => count + Number(row.count), 0);
}

async function start(guild, actor, data) {
  await core.manager(guild, actor);
  if (!genesis.enabled(guild.id)) core.fail(403, 'GENESIS is paused / A GENESIS szünetel.');
  const planId = id(data.id);
  if (!Object.hasOwn(METRICS, data.metric)) core.fail(400, 'Choose a supported metric / Válassz támogatott mutatót.');
  const metric = data.metric;
  const target = bound(data.target, METRICS[metric].maximum);
  const days = bound(data.days, 30);
  const hours = bound(data.hours, 24);
  if (!days || ![1,6,12,24].includes(hours)) core.fail(400, 'Choose a tracking deadline and interval / Válassz követési határidőt és időközt.');
  const result = await core.query(`INSERT INTO nexabot_genesis_goals(plan_id,guild_id,actor_id,metric,target,hours,deadline)
    SELECT id,guild_id,actor_id,$4,$5,$6,NOW()+make_interval(days=>$7)
    FROM nexabot_genesis_plans WHERE id=$1 AND guild_id=$2 AND actor_id=$3 AND status IN ('proposed','applied')
    ON CONFLICT(plan_id) DO NOTHING RETURNING plan_id`, [planId,guild.id,actor,metric,target,hours,days]);
  if (!result.rowCount) core.fail(409, 'Goal cannot be started twice / A követés csak egyszer indítható.');
  await core.audit('genesis_goal_started', { guildId:guild.id, actorId:actor, targetId:planId, metadata:{metric,target,hours,days} });
  return { saved:true };
}

async function stop(guild, actor, value) {
  await core.manager(guild, actor);
  const planId = id(value);
  const result = await core.query(`UPDATE nexabot_genesis_goals SET status='stopped',lease_until=NULL,lease_token=NULL
    WHERE plan_id=$1 AND guild_id=$2 AND actor_id=$3 AND status='tracking' RETURNING plan_id`, [planId,guild.id,actor]);
  if (!result.rowCount) core.fail(409, 'Tracking is no longer active / A célkövetés már lezárult.');
  await core.audit('genesis_goal_stopped', { guildId:guild.id,actorId:actor,targetId:planId });
  return {saved:true};
}

async function list(guildId, actor, planIds) {
  if (!planIds.length) return new Map();
  const result = await core.query(`SELECT g.*,
    ARRAY(SELECT s.value FROM nexabot_genesis_samples s WHERE s.plan_id=g.plan_id ORDER BY sampled_at DESC LIMIT 10) AS recent
    FROM nexabot_genesis_goals g WHERE guild_id=$1 AND actor_id=$2 AND plan_id=ANY($3::bigint[])`, [guildId,actor,planIds]);
  return new Map(result.rows.map(row => [String(row.plan_id),row]));
}

async function tick(client) {
  if (!genesis.rollout().trim()) return;
  const token = require('node:crypto').randomUUID();
  const due = await core.query(`WITH ready AS (
    SELECT plan_id FROM nexabot_genesis_goals WHERE status='tracking' AND next_at<=NOW()
    AND (lease_until IS NULL OR lease_until<NOW()) ORDER BY next_at,plan_id LIMIT 4 FOR UPDATE SKIP LOCKED
  ) UPDATE nexabot_genesis_goals g SET lease_token=$1,lease_until=NOW()+INTERVAL '2 minutes'
    FROM ready WHERE g.plan_id=ready.plan_id RETURNING g.*,NOW()>=g.deadline AS expired`, [token]);
  for (const goal of due.rows) {
    try {
      const guild = client.guilds.cache.get(goal.guild_id);
      let value = null;
      if (guild && genesis.enabled(guild.id)) value = metricValue(await genesis.metrics(guild), goal.metric);
      const reached = value!==null && (METRICS[goal.metric].direction==='at_most' ? value<=goal.target : value>=goal.target);
      const state = reached?'reached':goal.expired?(value===null?'no_data':'missed'):'tracking';
      const result = await core.query(`WITH updated AS (
        UPDATE nexabot_genesis_goals SET status=$3,latest_value=$4,
          next_at=LEAST(deadline,NOW()+make_interval(hours=>hours)),lease_until=NULL,lease_token=NULL
        WHERE plan_id=$1 AND lease_token=$2 AND status='tracking' RETURNING plan_id
      )
      INSERT INTO nexabot_genesis_samples(plan_id,value) SELECT plan_id,$4 FROM updated RETURNING plan_id`,
      [goal.plan_id,token,state,value]);
      if (result.rowCount && state!=='tracking') await core.audit('genesis_goal_'+state,
        {guildId:goal.guild_id,actorId:goal.actor_id,targetId:String(goal.plan_id),metadata:{metric:goal.metric,value,target:goal.target}});
    } catch (error) {
      await core.query(`UPDATE nexabot_genesis_goals SET next_at=NOW()+INTERVAL '5 minutes',lease_until=NULL,lease_token=NULL
        WHERE plan_id=$1 AND lease_token=$2`, [goal.plan_id,token]).catch(()=>null);
      await require('./telemetry').recordError(error,{guildId:goal.guild_id,command:'genesis_goal_sampling'});
    }
  }
}

module.exports={ METRICS, start, stop, list, tick };
