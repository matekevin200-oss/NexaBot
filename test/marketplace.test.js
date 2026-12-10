'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const config = require('../src/config');
const market = require('../src/next-marketplace');

test('Creator Marketplace keeps one rating per account and excludes unreviewed templates', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  t.mock.method(config, 'dbQuery', async (sql, args) => {
    const response = await db.query(sql, args);
    return { ...response, rowCount: response.rows.length || response.affectedRows };
  });
  const author = '123456789012345678';
  const reviewer = '223456789012345678';
  const second = '323456789012345678';
  await db.exec(`
    CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY);
  `);
  await db.exec(require('../src/next-schema'));
  await db.query(`INSERT INTO nexabot_flow_templates(guild_id,author_id,name,graph,state)
    VALUES($1,$2,'Workflow 1','{}','public'),($1,$2,'Unreviewed','{}','review')`, ['423456789012345678', author]);
  assert.deepEqual((await market.list()).map(row => row.name), ['Workflow 1']);
  await assert.rejects(market.rate(author, '1', '5'), { status: 403 });
  await assert.rejects(market.rate(reviewer, '2', '5'), { status: 403 });
  await assert.rejects(market.rate(reviewer, '1', '9'), { status: 400 });
  await market.rate(reviewer, '1', '3');
  await market.rate(reviewer, '1', '5');
  await market.rate(second, '1', '4');
  const [rated] = await market.list();
  assert.equal(rated.votes, 2);
  assert.equal(rated.average, 4.5);

  let status;
  const response = {
    readBody: async () => new URLSearchParams({ id: '1', score: '2', csrf: 'wrong' }),
    sendHtml: (_, code) => { status = code; },
    errorPage: () => ''
  };
  await market.route(null, { method: 'POST' }, {}, new URL('https://nexa.test/workflows'),
    { user: { id: reviewer }, csrf: 'real' }, response);
  assert.equal(status, 403);
  assert.equal((await market.list())[0].average, 4.5);
});
