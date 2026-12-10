'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { AuditLogEvent, PermissionFlagsBits, PermissionsBitField } = require('discord.js');

test('Rewind restores only the approved selection and rejects stale or reused plans', async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE nexabot_schema_migrations (version INTEGER PRIMARY KEY, name TEXT); CREATE TABLE nexabot_config_versions (id BIGSERIAL PRIMARY KEY, guild_id TEXT, config JSONB, previous JSONB, created_at TIMESTAMPTZ DEFAULT NOW());');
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
    let deniedStatus;
    const wrongOwner = await web.route({ guilds: { cache: new Map([[guildId, guild]]) } }, { method: 'GET' }, {},
      new URL(`https://example.test/dashboard/guild/${guildId}/rewind`), { user: { id: roleA } },
      { sendHtml: (_, status) => { deniedStatus = status; }, errorPage: () => '' });
    assert.equal(wrongOwner, true);
    assert.equal(deniedStatus, 403);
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

    const originalKey = Buffer.alloc(32, 1).toString('base64url');
    const rotatedKey = Buffer.alloc(32, 2).toString('base64url');
    process.env.NEXA_REWIND_BACKUP_KEYS = originalKey;
    await assert.rejects(rewind.exportSnapshot(guild, roleA, snapshotId), { status: 403 });
    const firstExport = await rewind.exportSnapshot(guild, ownerId, snapshotId);
    assert.ok(!firstExport.includes('Eredeti A'));
    assert.notEqual(await rewind.exportSnapshot(guild, ownerId, snapshotId), firstExport);

    await rewind.manualSnapshot(guild, ownerId);
    const stored = (await db.query('SELECT id,state FROM nexabot_rewind_snapshots ORDER BY id DESC LIMIT 1')).rows[0];
    assert.equal(stored.state.format, 'nexa.rewind.aes256gcm');
    assert.equal((await rewind.review(guild, stored.id)).target.roles[1].name, 'Újabb módosítás');
    process.env.NEXA_REWIND_BACKUP_KEYS = rotatedKey;
    await assert.rejects(rewind.review(guild, stored.id), { status: 503 });
    process.env.NEXA_REWIND_BACKUP_KEYS = rotatedKey + ',' + originalKey;
    assert.equal((await rewind.review(guild, stored.id)).target.roles[1].name, 'Újabb módosítás');

    const tampered = JSON.parse(firstExport);
    tampered.tag = Buffer.alloc(16, 5).toString('base64url');
    await assert.rejects(rewind.importSnapshot(guild, ownerId, JSON.stringify(tampered)), { status: 400 });
    const otherGuild = { ...guild, id: '523456789012345678' };
    await assert.rejects(rewind.importSnapshot(otherGuild, ownerId, firstExport), { status: 400 });

    const browserSession = { user: { id: ownerId }, csrf: 'rewind-csrf' };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } };
    const base = `https://example.test/dashboard/guild/${guildId}/rewind`;
    let download;
    const served = await web.route(client, { method: 'GET' }, {
      writeHead(status, headers) {
        assert.equal(status, 200);
        assert.equal(headers['Cache-Control'], 'no-store');
        assert.match(headers['Content-Disposition'], /^attachment;/);
      },
      end(body) { download = body; }
    }, new URL(base + '/export?snapshot=' + snapshotId), browserSession, {});
    assert.equal(served, true);
    assert.equal(JSON.parse(download).format, 'nexa.rewind.aes256gcm');

    let location;
    async function upload(csrf) {
      const form = new FormData();
      form.set('csrf', csrf);
      form.set('backup', new Blob([download], { type: 'application/json' }), 'backup.json');
      const request = new Request(base + '/import', { method: 'POST', body: form });
      let responseStatus;
      const handled = await web.route(client, { method: 'POST', headers: Object.fromEntries(request.headers) }, {}, new URL(request.url), browserSession, {
        readRawBody: async () => Buffer.from(await request.arrayBuffer()),
        sendHtml: (_, status) => { responseStatus = status; }, errorPage: () => '',
        redirect(_, value, cookie, status) { location = value; responseStatus = status; }
      });
      assert.equal(handled, true);
      return responseStatus;
    }
    assert.equal(await upload('wrong'), 403);
    assert.equal(await upload(browserSession.csrf), 303);
    const id = new URL(location, base).searchParams.get('snapshot');
    assert.equal(await rewind.importSnapshot(guild, ownerId, firstExport), id);
    assert.deepEqual(edits, [roleA], 'import does not change Discord resources');
    assert.equal((await rewind.review(guild, id)).target.roles[1].name, 'Eredeti B');
  } finally {
    delete process.env.NEXA_REWIND_BACKUP_KEYS;
    await db.close();
  }
});
