'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const config = require('../src/config');
const web = require('../src/platform-web');
const autopilot = require('../src/next-autopilot');

test('Autopilot limits context, scopes draft access, and uses approved active knowledge', async (t) => {
  const db = new PGlite();
  const owner = '123456789012345678';
  const guildId = '223456789012345678';
  const outsider = '323456789012345678';
  const otherGuild = '423456789012345678';
  const guild = { id: guildId, ownerId: owner };
  guild.members = {
    async fetch({ user }) {
      return { id: user, guild, user: { id: user, bot: false }, permissions: { has: () => false }, roles: { cache: new Map() } };
    }
  };
  t.after(() => db.close());
  process.env.NEXA_AUTOPILOT_GUILDS = guildId;
  process.env.OPENAI_API_KEY = 'test-fixture';
  process.env.BOT_OWNER_ID = owner;
  t.mock.method(config, 'moduleEnabled', () => true);
  t.mock.method(config, 'isAiAllowedUser', () => true);
  t.mock.method(config, 'dbQuery', async (sql, args) => {
    const response = await db.query(sql, args);
    return { ...response, rowCount: response.rows.length || response.affectedRows };
  });
  await db.exec(`
    CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,owner_id TEXT NOT NULL,
      category TEXT NOT NULL,status TEXT NOT NULL);
    CREATE TABLE nexabot_platform_requests(guild_id TEXT,actor_id TEXT,request_key TEXT,kind TEXT,payload_hash TEXT,
      status TEXT NOT NULL DEFAULT 'pending',result JSONB NOT NULL DEFAULT '{}',PRIMARY KEY(guild_id,request_key));
    CREATE TABLE nexabot_audit_logs(action TEXT,actor_id TEXT,guild_id TEXT,target_id TEXT,metadata JSONB);
    CREATE TABLE nexabot_ticket_messages(id BIGSERIAL PRIMARY KEY,guild_id TEXT,ticket_id BIGINT,author_id TEXT,
      content TEXT,internal BOOLEAN NOT NULL DEFAULT FALSE,state TEXT NOT NULL DEFAULT 'sent');
    INSERT INTO nexabot_tickets(guild_id,owner_id,category,status) VALUES
      ('${guildId}','${outsider}','help','open'), ('${otherGuild}','${outsider}','help','open');
    INSERT INTO nexabot_ticket_messages(guild_id,ticket_id,author_id,content,internal,state) VALUES
      ('${guildId}',1,'${outsider}','Beállítási segítség kell captain@example.com https://example.com/token',FALSE,'sent'),
      ('${guildId}',1,'${owner}','Staff belső jegyzet',TRUE,'sent'),
      ('${guildId}',1,'${owner}','Törölt üzenet',FALSE,'deleted'),
      ('${otherGuild}',2,'${outsider}','Másik szerver adata',FALSE,'sent');
  `);
  await db.exec(require('../src/next-schema'));
  const session = { user: { id: owner }, language: 'hu', csrf: 'session' };
  const submit = (view, action, values) => web.post(guild, session, view, new URLSearchParams({ action, ...values }));
  const entry = { title: 'Elfelejtett beállítási lépés', answer: 'Nyisd meg a beállításlapot.', requestKey: 'entry-one' };
  await assert.rejects(submit('knowledge', 'autopilot-publish', entry), { status: 400 });
  await submit('knowledge', 'autopilot-publish', { ...entry, approved: 'true' });
  await submit('knowledge', 'autopilot-publish', {
    title: 'Kivont régi eljárás', answer: 'Ezt már nem alkalmazzuk.', requestKey: 'entry-retired', approved: 'true'
  });
  await submit('knowledge', 'autopilot-retire', { id: '2' });
  assert.equal((await autopilot.knowledge(guild, owner)).length, 1);

  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    calls++;
    const input = JSON.parse(JSON.parse(request.body).input);
    assert.deepEqual(input.context.messages, [{ speaker: 'requester', text: 'Beállítási segítség kell [redacted] [redacted]' }]);
    assert.deepEqual(input.context.articles.map(article => article.id), ['1']);
    return new Response(JSON.stringify({ status: 'completed', output: [{ content: [{
      type: 'output_text',
      text: JSON.stringify({ content: '<script> Átadás szükséges.', reason: 'Ellenőrizni kell.', needsHuman: true, articleIds: ['1'] })
    }] }] }));
  });
  const input = { mode: 'summary', requestKey: 'copilot-1', consent: 'true' };
  await assert.rejects(submit('tickets/1', 'autopilot-generate', { ...input, consent: 'false' }), { status: 400 });
  await assert.rejects(submit('tickets/2', 'autopilot-generate', input), { status: 404 });
  const { copilotId } = await submit('tickets/1', 'autopilot-generate', input);
  assert.deepEqual(await submit('tickets/1', 'autopilot-generate', input), { copilotId });
  assert.equal(calls, 1);
  assert.equal((await autopilot.getDraft(guild, owner, 1, copilotId)).needsHuman, true);
  assert.equal(await autopilot.getDraft(guild, owner, 1, '2'), null);
  await assert.rejects(autopilot.getDraft(guild, outsider, 1, copilotId), { status: 403 });
  const copilot = require('../src/next-autopilot-web');
  const html = await copilot.copilot(guild, session, { id: 1, status: 'open' },
    new URLSearchParams({ copilot: copilotId }), () => '<form>');
  assert.match(html, /Emberi ügyintézés szükséges/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Privát piszkozat/);
  assert.equal((await db.query('SELECT COUNT(*)::int AS count FROM nexabot_ticket_messages')).rows[0].count, 4);
  await db.exec("UPDATE nexabot_autopilot_drafts SET created_at=NOW()-INTERVAL '25 hours'");
  assert.equal(await autopilot.getDraft(guild, owner, 1, copilotId), null);
});
