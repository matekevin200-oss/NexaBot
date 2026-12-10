'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const config = require('../src/config');
const jobs = require('../src/platform-jobs');

test('Self-Healing retries only known transport errors before sending a scheduled message', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  t.mock.method(config, 'moduleEnabled', () => true);
  t.mock.method(config, 'dbQuery', async (sql, args) => {
    const response = await db.query(sql, args);
    return { ...response, rowCount: response.rows.length || response.affectedRows };
  });
  const actor = '123456789012345678';
  const guildId = '223456789012345678';
  const guild = { id: guildId, ownerId: actor, members: {
    async fetch() { return { user: { bot: false }, permissions: { has: () => false } }; },
    async fetchMe() { return {}; }
  } };
  const error = Object.assign(new Error('Discord channel lookup failed'), { code: 'ECONNRESET' });
  let sends = 0;
  let lookups = 0;
  guild.channels = {
    async fetch() {
      lookups++;
      if (lookups === 1) throw error;
      return { guild, isTextBased: () => true, permissionsFor: () => ({ has: () => true }),
        async send() { sends++; throw error; } };
    }
  };
  await db.exec(`
    CREATE TABLE nexabot_automation_jobs(id INTEGER PRIMARY KEY, actor_id TEXT, kind TEXT, title TEXT, payload JSONB, last_error TEXT);
    CREATE TABLE nexabot_automation_runs(id INTEGER PRIMARY KEY, job_id INTEGER, guild_id TEXT, status TEXT, error TEXT, retry_at TIMESTAMPTZ,
      retry_count INTEGER DEFAULT 0, lease_token TEXT, lease_until TIMESTAMPTZ, message_id TEXT);
    INSERT INTO nexabot_automation_jobs VALUES(1,'${actor}','message','Notice','{"channelId":"323456789012345678","content":"Hello"}',NULL);
    INSERT INTO nexabot_automation_runs(id,job_id,guild_id,status) VALUES(1,1,'${guildId}','pending');
  `);
  const client = { guilds: { cache: new Map([[guildId, guild]]) } };
  const run = { id: 1, job_id: 1, guild_id: guildId };
  const state = async () => (await db.query('SELECT status,retry_count,retry_at FROM nexabot_automation_runs')).rows[0];
  await jobs.dispatch(client, run);
  const retry = await state();
  assert.equal(retry.status, 'pending');
  assert.equal(retry.retry_count, 1);
  assert.ok(retry.retry_at > new Date());
  await jobs.dispatch(client, run);
  assert.equal(lookups, 1);
  await db.exec("UPDATE nexabot_automation_runs SET retry_at=NOW()-INTERVAL '1 second'");
  await jobs.dispatch(client, run);
  assert.deepEqual(await state(), { status: 'uncertain', retry_count: 1, retry_at: null });
  await jobs.dispatch(client, run);
  assert.equal(sends, 1);
  await assert.rejects(jobs.retry(guild, actor, 1), { status: 409 });

  await db.exec("UPDATE nexabot_automation_runs SET status='pending',retry_count=3");
  guild.channels.fetch = async () => { throw error; };
  await jobs.dispatch(client, run);
  assert.deepEqual(await state(), { status: 'failed', retry_count: 3, retry_at: null });
});
