'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { AuditLogEvent, PermissionFlagsBits, PermissionsBitField } = require('discord.js');

test('Rewind restores only the approved selection and rejects stale or reused plans', async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE nexabot_config_versions (id BIGSERIAL PRIMARY KEY, guild_id TEXT, config JSONB, previous JSONB, created_at TIMESTAMPTZ DEFAULT NOW());');
    await db.exec(require('../src/rewind-schema'));
    const configPath = require.resolve('../src/config');
    const config = require(configPath);
    require.cache[configPath].exports = {
      ...config,
      isPersistentStore: () => true,
      getGuildConfig: () => ({ modules: { welcome: true } }),
      dbQuery: async (sql, args) => {
        const response = await db.query(sql, args);
        return { ...response, rowCount: response.rows.length || response.affectedRows };
      }
    };
    const telemetry = require('../src/telemetry');
    telemetry.recordAudit = async () => {};
    const rewind = require('../src/rewind');
    const web = require('../src/rewind-web');
    const ownerId = '123456789012345678';
    const guildId = '223456789012345678';
    const roleA = '323456789012345678';
    const roleB = '423456789012345678';
    const member = {
      permissions: new PermissionsBitField(PermissionFlagsBits.Administrator),
      roles: { cache: new Map(), highest: { position: 100 } }
    };
    const edits = [];
    function mockRole(id, name, position) {
      return {
        id, name, position, color: 0, hoist: false, mentionable: false, managed: false,
        editable: true, permissions: new PermissionsBitField(0n),
        async edit(data) { edits.push(id); this.name = data.name; }
      };
    }
    const a = mockRole(roleA, 'Eredeti A', 1);
    const b = mockRole(roleB, 'Eredeti B', 2);
    const guild = {
      id: guildId, name: 'Teszt', ownerId, client: { user: { id: 'bot' } }, members: { me: member },
      roles: { cache: new Map([[roleA, a], [roleB, b]]), async fetch() { return this.cache; } },
      channels: { cache: new Map(), async fetch() { return this.cache; } },
      async fetch() { return this; },
      async fetchAuditLogs() {
        return { entries: new Map([['1', {
          id: '1', executorId: ownerId, targetId: roleA, action: AuditLogEvent.RoleUpdate,
          createdTimestamp: Date.now(), changes: [{ key: 'name', old: 'Eredeti A', new: 'Szerkesztett A' }]
        }]]) };
      }
    };
    await rewind.manualSnapshot(guild, ownerId);
    a.name = 'Szerkesztett A';
    b.name = 'Szerkesztett B';
    const overview = await rewind.overview(guild);
    assert.equal(overview.events[0].actor_id, ownerId);
    assert.deepEqual(overview.events[0].fields, ['name']);
    const snapshotId = overview.snapshots[0].id;

    const reviewed = await rewind.review(guild, snapshotId);
    assert.deepEqual(reviewed.diff.changes.map((item) => item.key), ['role:' + roleA, 'role:' + roleB]);
    const wrongOwner = await web.route({ guilds: { cache: new Map([[guildId, guild]]) } }, { method: 'GET' }, {},
      new URL(`https://example.test/dashboard/guild/${guildId}/rewind`), { user: { id: roleA } },
      { sendHtml: (_, status) => status, errorPage: () => '' });
    assert.equal(wrongOwner, 403);
    const plan = await rewind.dryRun(guild, ownerId, snapshotId, ['role:' + roleA], reviewed.diff.currentHash);
    assert.deepEqual(edits, []);
    const result = await rewind.approve(guild, ownerId, plan.id);
    assert.equal(result.restoredRoles, 1);
    assert.deepEqual(edits, [roleA]);
    assert.equal(a.name, 'Eredeti A');
    assert.equal(b.name, 'Szerkesztett B');
    await assert.rejects(() => rewind.approve(guild, ownerId, plan.id), { status: 409 });

    const current = await rewind.review(guild, snapshotId);
    const stale = await rewind.dryRun(guild, ownerId, snapshotId, ['role:' + roleB], current.diff.currentHash);
    b.name = 'Újabb módosítás';
    await assert.rejects(() => rewind.approve(guild, ownerId, stale.id), { status: 409 });
    assert.deepEqual(edits, [roleA]);
    assert.equal(b.name, 'Újabb módosítás');
  } finally {
    await db.close();
  }
});
