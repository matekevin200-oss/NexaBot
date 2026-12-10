'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { AuditLogEvent, PermissionFlagsBits } = require('discord.js');
const config = require('../src/config');
const sentinel = require('../src/next-sentinel');

test('Sentinel records confirmed privilege grants and reviews without modifying Discord', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  t.mock.method(config, 'dbQuery', async (sql, args) => {
    const response = await db.query(sql, args);
    return { ...response, rowCount: response.rows.length || response.affectedRows };
  });
  await db.exec(`
    CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY);
    CREATE TABLE nexabot_audit_logs(id BIGSERIAL PRIMARY KEY,action TEXT,actor_id TEXT,guild_id TEXT,
      target_id TEXT,metadata JSONB,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  `);
  await db.exec(require('../src/next-schema'));
  const actor = '123456789012345678';
  const guild = {
    id: '223456789012345678', ownerId: actor,
    members: { async fetch() { return { user: { bot: false }, permissions: { has: () => false } }; } }
  };
  const entry = {
    id: '323456789012345678', action: AuditLogEvent.RoleUpdate,
    executorId: actor, targetId: '423456789012345678',
    changes: [{ key: 'permissions', old: String(PermissionFlagsBits.ManageRoles), new: String(PermissionFlagsBits.Administrator) }]
  };
  assert.deepEqual(sentinel.permissionGrants(entry), ['Administrator']);
  assert.deepEqual(sentinel.permissionGrants({ ...entry, changes: [{ key: 'permissions', new: '8' }] }), []);
  assert.deepEqual(sentinel.permissionGrants({ ...entry, changes: [{ key: 'permissions', old: '8', new: '0' }] }), []);
  await sentinel.observe(entry, guild);
  await sentinel.observe(entry, guild);
  const event = (await sentinel.inspect(guild, actor, '1')).event;
  assert.equal(event.review_state, 'open');
  assert.equal(event.actor_id, actor);
  assert.deepEqual(event.detail, { auditEntryId: entry.id, permissions: ['Administrator'] });
  const review = { id: '1', revision: '1', state: 'false_positive', note: 'Tervezett jóváhagyott módosítás' };
  await assert.rejects(sentinel.review(guild, '523456789012345678', review), { status: 403 });
  await assert.rejects(sentinel.review({ ...guild, id: '623456789012345678' }, actor, review), { status: 409 });
  assert.equal((await sentinel.review(guild, actor, review)).saved, true);
  await assert.rejects(sentinel.review(guild, actor, review), { status: 409 });
  const saved = await sentinel.inspect(guild, actor, '1');
  assert.equal(saved.event.review_state, 'false_positive');
  assert.deepEqual(saved.event.detail, event.detail);
  assert.equal(saved.history.length, 1);
  assert.equal(saved.history[0].metadata.note, review.note);
});
