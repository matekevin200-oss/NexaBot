const core = require('./platform-core');
const genesis = require('./next-genesis');
const power = require('./next-power');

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
  const mode = data.autoMode || 'off';
  if (!['off','advice','trial'].includes(mode)) core.fail(400,'Unknown automation mode / Ismeretlen automatizálási mód.');
  if (mode!=='off' && data.autoConsent!=='true') core.fail(400,'Automation requires consent / Az automatizáláshoz hozzájárulás szükséges.');
  let bounds = null;
  if (mode==='trial') {
    if (actor!==guild.ownerId) core.fail(403,'Only the server owner can enable trials / Próbát a szervertulajdonos engedélyezhet.');
    if (!['reply_seconds','open_tickets'].includes(metric)) core.fail(400,'Trials require a ticket metric / A próbához ticketmutató szükséges.');
    bounds = { min:bound(data.min,10),max:bound(data.max,10) };
    if (!bounds.min || bounds.min>bounds.max) core.fail(400,'Choose an authorized range of 1–10 / A megengedett tartomány 1–10.');
  }
  const result = await core.query(`INSERT INTO nexabot_genesis_goals(plan_id,guild_id,actor_id,metric,target,hours,deadline,auto_mode,auto_bounds)
    SELECT id,guild_id,actor_id,$4,$5,$6,NOW()+make_interval(days=>$7),$8,$9
    FROM nexabot_genesis_plans WHERE id=$1 AND guild_id=$2 AND actor_id=$3 AND status IN ('proposed','applied')
    ON CONFLICT(plan_id) DO NOTHING RETURNING plan_id`, [planId,guild.id,actor,metric,target,hours,days,mode,bounds]);
  if (!result.rowCount) core.fail(409, 'Goal cannot be started twice / A követés csak egyszer indítható.');
  await core.audit('genesis_goal_started', { guildId:guild.id, actorId:actor, targetId:planId, metadata:{metric,target,hours,days,mode,bounds} });
  return { saved:true };
}

async function stop(guild, actor, value) {
  await core.manager(guild, actor);
  const planId = id(value);
  const result = await core.query(`UPDATE nexabot_genesis_goals SET
    status=CASE WHEN status='tracking' THEN 'stopped' ELSE status END,
    auto_state=CASE WHEN trial_of IS NOT NULL THEN 'rollback' WHEN auto_mode<>'off' THEN 'cancelled' ELSE auto_state END,
    next_at=NOW(),lease_until=NULL,lease_token=NULL
    WHERE plan_id=$1 AND guild_id=$2 AND actor_id=$3 AND (status='tracking' OR auto_state='queued') RETURNING plan_id`, [planId,guild.id,actor]);
  if (!result.rowCount) core.fail(409, 'Tracking is no longer active / A célkövetés már lezárult.');
  await core.audit('genesis_goal_stopped', { guildId:guild.id,actorId:actor,targetId:planId });
  return {saved:true};
}

async function list(guildId, actor, planIds) {
  if (!planIds.length) return new Map();
  const result = await core.query(`SELECT g.*,trial.auto_state AS trial_state,
    ARRAY(SELECT s.value FROM nexabot_genesis_samples s WHERE s.plan_id=g.plan_id ORDER BY sampled_at DESC LIMIT 10) AS recent
    FROM nexabot_genesis_goals g LEFT JOIN nexabot_genesis_goals trial ON trial.plan_id=g.auto_plan_id AND trial.trial_of=g.plan_id
    WHERE g.guild_id=$1 AND g.actor_id=$2 AND g.plan_id=ANY($3::bigint[])`, [guildId,actor,planIds]);
  return new Map(result.rows.map(row => [String(row.plan_id),row]));
}

async function tick(client) {
  if (power.isPaused() || !genesis.rollout().trim()) return;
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
      if (power.isPaused()) continue;
      const reached = value!==null && (!goal.trial_of || goal.expired) && (METRICS[goal.metric].direction==='at_most' ? value<=goal.target : value>=goal.target);
      const state = reached?'reached':goal.expired?(value===null?'no_data':'missed'):'tracking';
      const result = await core.query(`WITH updated AS (
        UPDATE nexabot_genesis_goals SET status=$3,latest_value=$4,
          auto_state=CASE
            WHEN trial_of IS NOT NULL AND $3 IN ('missed','no_data') THEN 'rollback'
            WHEN trial_of IS NOT NULL AND $3='reached' THEN 'trial_kept'
            WHEN auto_mode<>'off' AND $3='missed' THEN 'queued'
            ELSE auto_state END,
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
  await processAutomation(client);
}

async function settleAutomation(goal, token, state, planId = null) {
  const result = await core.query(`UPDATE nexabot_genesis_goals SET auto_state=$3,auto_plan_id=COALESCE($4,auto_plan_id),
    lease_token=NULL,lease_until=NULL WHERE plan_id=$1 AND lease_token=$2 RETURNING plan_id`,
  [goal.plan_id,token,state,planId]);
  if (result.rowCount) await core.audit('genesis_automation_'+state,
    {guildId:goal.guild_id,actorId:goal.actor_id,targetId:String(goal.plan_id),metadata:{planId}});
}

async function processAutomation(client) {
  if (power.isPaused()) return;
  const token = require('node:crypto').randomUUID();
  const result = await core.query(`WITH ready AS (
    SELECT plan_id FROM nexabot_genesis_goals WHERE auto_state IN ('queued','rollback') AND next_at<=NOW()
      AND (lease_until IS NULL OR lease_until<NOW()) ORDER BY next_at,plan_id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE nexabot_genesis_goals g SET lease_token=$1,lease_until=NOW()+INTERVAL '2 minutes'
    FROM ready WHERE g.plan_id=ready.plan_id RETURNING g.*,NOW()>g.deadline+INTERVAL '24 hours' AS stale`,[token]);
  const goal = result.rows[0];
  if (!goal) return;
  const guild = client.guilds.cache.get(goal.guild_id);
  let proposed = null;
  try {
    if (!guild || !genesis.enabled(guild.id)) return;
    if (goal.auto_state==='rollback') {
      await genesis.transition(guild,goal.actor_id,goal.plan_id,true,{token});
      // Manual rollback may already have completed.
      await settleAutomation(goal,token,'rolled_back');
      return;
    }
    if (goal.stale) {
      await settleAutomation(goal,token,'expired');
      return;
    }
    const planId=String(goal.plan_id);
    const trial = goal.auto_mode==='trial';
    if (trial && guild.ownerId!==goal.actor_id) core.fail(403,'Trial authorization has changed.');
    const receipt = await genesis.propose(guild,goal.actor_id,{followupOf:planId,consent:true,
      requestKey:'genesis-auto:'+planId,trialBounds:trial?goal.auto_bounds:null});
    proposed = receipt.id;
    if (power.isPaused()) return;
    if (trial) {
      await genesis.transition(guild,goal.actor_id,proposed,false,{source:planId,token,bounds:goal.auto_bounds});
    } else await settleAutomation(goal,token,'proposed',proposed);
  } catch (error) {
    if (!power.isPaused() && error.status!==423) {
      await settleAutomation(goal,token,'review',proposed);
      if (!error.status || error.status>=500) await require('./telemetry').recordError(error,
        {guildId:goal.guild_id,command:'genesis_automation'});
    }
  } finally {
    await core.query(`UPDATE nexabot_genesis_goals SET next_at=NOW()+INTERVAL '5 minutes',lease_token=NULL,lease_until=NULL
      WHERE plan_id=$1 AND lease_token=$2`,[goal.plan_id,token]);
  }

}

module.exports={ METRICS, start, stop, list, tick };
