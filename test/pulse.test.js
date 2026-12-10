'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const config = require('../src/config');
const analytics = require('../src/next-analytics');

test('PULSE reports only recorded response times within the server and UTC cohort', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  t.mock.method(config, 'dbQuery', (sql, args) => db.query(sql, args));
  await db.exec(`
    SET TIME ZONE 'America/New_York';
    CREATE TABLE nexabot_tickets(guild_id TEXT, status TEXT, created_at TIMESTAMPTZ, first_response_at TIMESTAMPTZ);
    CREATE TABLE nexabot_activity_counts(guild_id TEXT, day DATE, event TEXT, count BIGINT);
    CREATE TABLE nexabot_moderation_cases(guild_id TEXT, action TEXT, outcome TEXT, created_at TIMESTAMPTZ);
    CREATE TABLE nexabot_usage_events(guild_id TEXT, name TEXT, created_at TIMESTAMPTZ);
    INSERT INTO nexabot_tickets VALUES
      ('123456789012345678','open','2026-02-01 00:00:00+00','2026-02-01 00:01:00+00'),
      ('123456789012345678','closed','2026-02-01 23:59:59+00','2026-02-02 00:01:59+00'),
      ('123456789012345678','closed','2026-02-01 06:00:00+00','2026-02-01 06:05:00+00'),
      ('123456789012345678','pending','2026-02-01 07:00:00+00',NULL),
      ('123456789012345678','open','2026-02-01 09:00:00+00','2026-02-01 08:00:00+00'),
      ('123456789012345678','open','2026-02-02 00:00:00+00','2026-02-02 00:07:00+00'),
      ('223456789012345678','open','2026-02-01 00:00:00+00','2026-02-01 00:10:00+00');
    INSERT INTO nexabot_activity_counts VALUES ('123456789012345678','2026-02-01','message',3);
  `);
  const actor = '323456789012345678';
  const guild = {
    id: '123456789012345678', ownerId: actor,
    members: { async fetch() { return { user: { bot: false }, permissions: { has: () => false } }; } }
  };
  const filter = new URLSearchParams({ to: '2026-02-01', days: '1' });
  const result = await analytics.report(guild, actor, filter);
  assert.deepEqual(result.responses, { opened: 5, recorded: 3, meanSeconds: 160, medianSeconds: 120 });
  assert.match(analytics.responseCard(result.responses, false), /2 perc 40 mp/);
  assert.match(analytics.csv(result), /"2026-02-01","message","3"/);
  const empty = await analytics.report(guild, actor, new URLSearchParams({ to: '2026-01-01', days: '1' }));
  assert.deepEqual(empty.responses, { opened: 0, recorded: 0, meanSeconds: null, medianSeconds: null });
  assert.match(analytics.responseCard(empty.responses, false), /—/);
  await assert.rejects(analytics.report(guild, '423456789012345678', filter), { status: 403 });
  assert.throws(() => analytics.range(new URLSearchParams({ from: '2026-02-30' })), { status: 400 });
  assert.throws(() => analytics.range(new URLSearchParams({ days: 'NaN' })), { status: 400 });
  assert.deepEqual(analytics.range(new URLSearchParams({ to: '2026-03-01', days: '2' })), {
    start: '2026-02-28', end: '2026-03-01'
  });
});
