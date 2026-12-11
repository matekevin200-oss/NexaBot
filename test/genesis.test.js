'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

test('GENESIS web plans are isolated, idempotent and reversible on PostgreSQL', async (t) => {
  const db = new PGlite();
  const pg = require('pg');
  const OriginalPool = pg.Pool;
  const guildId = '123456789012345678';
  const otherGuildId = '223456789012345678';
  const actor = '323456789012345678';
  const otherActor = '423456789012345678';
  process.env.DATABASE_URL = 'postgres://fixture/genesis';
  process.env.NEXA_GENESIS_GUILDS = guildId;
  process.env.OPENAI_API_KEY = 'test-fixture';
  process.env.BOT_OWNER_ID = actor;

  async function query(sql, values) {
    const result = values ? await db.query(sql, values) : (await db.exec(sql)).at(-1);
    return { ...result, rowCount: result.rows.length || result.affectedRows };
  }
  pg.Pool = class TestPool {
    on() {}
    query = query;
    async connect() { return { query, release() {} }; }
    async end() {}
  };
  t.after(async () => {
    pg.Pool = OriginalPool;
    await db.close();
  });

  const config = require('../src/config');
  const genesis = require('../src/next-genesis');
  const web = require('../src/next-web');
  const guild = {
    id: guildId, name: 'Test server', ownerId: actor, memberCount: 7,
    members: { async fetch() { return { user: { bot: false }, permissions: { has: () => true } }; } }
  };
  assert.equal(await config.initConfigStore(), true);
  await config.grantGuildPlan(guildId, "ultimate", { actorId: actor });
  await config.setGuildConfig(guildId, { ...config.getGuildConfig(guildId), modules: { ai: true, logging: true } });
  assert.equal(config.moduleEnabled(guildId, 'ai'), true);
  const initial = config.getGuildConfig(guildId).tickets.maxOpenPerUser;
  const goal = 'Emeld a ticketlimitet háromra. <script>';
  const session = { user: { id: actor }, language: 'hu', csrf: 'session-csrf' };
  const submit = (action, data = {}) => web.post(guild, session, 'genesis', new URLSearchParams({ action, ...data }));
  let calls = 0;
  let expectedFollowup;
  let providerPlan = {
    explanation: 'A magasabb limit egyszerre több kérést enged.',
    steps: ['Nézd át az új limitet.'],
    changes: [{ path: 'tickets.maxOpenPerUser', value: '3' }]
  };
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    calls += 1;
    const body = JSON.parse(request.body);
    const { context } = JSON.parse(body.input);
    assert.deepEqual(Object.keys(context).sort(), expectedFollowup
      ? ['allowedSettings', 'observations', 'previousGoal'] : ['allowedSettings', 'observations']);
    if (expectedFollowup) {
      assert.equal(context.previousGoal.metric, 'members');
      assert.equal(context.previousGoal.target, 9);
      assert.equal(Number(context.previousGoal.latest_value), 7);
      assert.deepEqual(context.previousGoal.samples.map(sample => sample.value), [7,10,7]);
    }
    assert.equal(context.observations.members, 7);
    assert.equal(body.store, false);
    return new Response(JSON.stringify({ status: 'completed', output: [
      { content: [{ type: 'output_text', text: JSON.stringify(providerPlan) }] }
    ] }));
  });

  const input = { goal, consent: 'true', requestKey: 'web:1' };
  await assert.rejects(submit('genesis-propose', { ...input, consent: 'false' }), { status: 400 });
  const result = await submit('genesis-propose', input);
  assert.deepEqual(await submit('genesis-propose', input), result);
  assert.equal(calls, 1);
  assert.equal(config.getGuildConfig(guildId).tickets.maxOpenPerUser, initial);
  const html = await web.page(guild, session, 'genesis', new URLSearchParams());
  assert.match(html, /Ticketek|ticketek/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /name="csrf" value="session-csrf"/);
  assert.match(html, /Módosítások jóváhagyása/);
  assert.equal((await genesis.list({ ...guild, id: otherGuildId }, actor)).rows.length, 0);
  assert.equal((await genesis.list(guild, otherActor)).rows.length, 0);
  await assert.rejects(genesis.transition(guild, otherActor, result.id, true), { status: 404 });

  await query("UPDATE nexabot_genesis_plans SET created_at=NOW()-INTERVAL '25 hours' WHERE id=$1", [result.id]);
  await assert.rejects(submit('genesis-apply', { id: result.id }), { status: 409 });
  assert.equal((await query('SELECT config FROM nexabot_guild_configs WHERE guild_id=$1', [guildId])).rows[0].config.tickets.maxOpenPerUser, initial);
  await query('UPDATE nexabot_genesis_plans SET created_at=NOW() WHERE id=$1', [result.id]);

  await submit('genesis-apply', { id: result.id });
  await submit('genesis-apply', { id: result.id });
  assert.equal(config.getGuildConfig(guildId).tickets.maxOpenPerUser, 3);
  const tracker = require('../src/next-goal-tracker');
  const target = { id: result.id, metric: 'members', target: '9', days: '7', hours: '6' };
  await submit('genesis-track-start', target);
  await assert.rejects(submit('genesis-track-start', target), { status: 409 });
  const client={ guilds:{ cache:new Map([[guildId,guild]]) } };
  await tracker.tick(client);
  let progress=(await tracker.list(guildId,actor,[result.id])).get(result.id);
  assert.equal(progress.status,'tracking');
  assert.equal(Number(progress.latest_value),7);
  guild.memberCount=10;
  await query('UPDATE nexabot_genesis_goals SET next_at=NOW() WHERE plan_id=$1',[result.id]);
  await tracker.tick(client);
  progress=(await tracker.list(guildId,actor,[result.id])).get(result.id);
  assert.equal(progress.status,'reached');
  assert.deepEqual(progress.recent.map(Number),[10,7]);
  guild.memberCount=7;

  const current = config.getGuildConfig(guildId);
  await config.setGuildConfig(guildId, { ...current, tickets: { ...current.tickets, maxOpenPerUser: 4 } });
  await assert.rejects(submit('genesis-revert', { id: result.id }), { status: 409 });
  await config.setGuildConfig(guildId, { ...current, modules: { ...current.modules, logging: false } });
  process.env.NEXA_GENESIS_GUILDS = '';
  await assert.rejects(submit('genesis-propose', { ...input, requestKey: 'web:2' }), { status: 403 });
  await submit('genesis-revert', { id: result.id });
  assert.equal(config.getGuildConfig(guildId).tickets.maxOpenPerUser, initial);
  assert.equal(config.getGuildConfig(guildId).modules.logging, false);
  assert.deepEqual((await query("SELECT action FROM nexabot_audit_logs WHERE action LIKE 'genesis_%' ORDER BY id")).rows.map(row => row.action),
    ['genesis_plan_proposed', 'genesis_plan_applied', 'genesis_goal_started', 'genesis_goal_reached', 'genesis_plan_reverted']);

  process.env.NEXA_GENESIS_GUILDS = guildId;
  providerPlan = { ...providerPlan, changes: [{ path: 'modules.logging', value: 'false' }] };
  await assert.rejects(submit('genesis-propose', { ...input, requestKey: 'web:2' }), { status: 503 });

  const followup = { id:result.id, requestKey:'web:followup', consent:'true' };
  await assert.rejects(submit('genesis-followup',followup), { status:404 });
  await query("UPDATE nexabot_genesis_goals SET status='tracking', deadline=NOW()-INTERVAL '1 second',next_at=NOW() WHERE plan_id=$1", [result.id]);
  await tracker.tick(client);
  const missed = (await tracker.list(guildId,actor,[result.id])).get(result.id);
  assert.equal(missed.status,'missed');
  assert.match(await web.page(guild,session,'genesis',new URLSearchParams()), /Új terv a mérések alapján/);
  await assert.rejects(submit('genesis-followup',{...followup,consent:'false'}), { status:400 });
  providerPlan = { explanation:'A célérték nem teljesült.',steps:['Nézd át az aktivitás változását.'],changes:[] };
  expectedFollowup = true;
  const revised = await submit('genesis-followup',followup);
  assert.deepEqual(await submit('genesis-followup',followup),revised);
  const saved = (await genesis.list(guild,actor)).rows.find(row=>String(row.id)===revised.id);
  assert.equal(saved.status,'proposed');
  assert.equal(saved.plan.followupOf,result.id);
  assert.equal(config.getGuildConfig(guildId).tickets.maxOpenPerUser,initial);
});
