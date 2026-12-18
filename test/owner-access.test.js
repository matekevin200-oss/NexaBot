'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const primary = '111111111111111111', delegate = '222222222222222222';
const limited = '333333333333333333', ai = '444444444444444444', outsider = '555555555555555555';
process.env.BOT_OWNER_ID = primary;
process.env.DISCORD_CLIENT_SECRET = 'fixture';
const { getOwnerSettings, setOwnerSettings, setGuildConfig } = require('../src/config');
const { ownerDashboard, startDashboardServer } = require('../src/dashboard');

function fixture() {
  const members = new Map([
    [primary, { id: primary, globalName: 'Fő tulaj', username: 'test-primary' }],
    [delegate, { id: delegate, globalName: '<Test & Owner>', username: 'test-delegate' }],
    [ai, { id: ai, username: 'test-ai' }]
  ]);
  const guilds = Array.from({ length: 26 }, (_, index) => ({
    id: '1234567890123456' + String(index).padStart(2, '0'), name: 'Group ' + index, ownerId: outsider,
    memberCount: 20, members: {}, channels: { cache: new Map() }, roles: { cache: new Map() }
  }));
  const client = {
    guilds: { cache: new Map(guilds.map((guild) => [guild.id, guild])) },
    users: { cache: members, fetch: async () => { throw new Error('not available'); } }
  };
  return { client, guilds };
}

test('the access page shows every owner, distinguishes AI and reflects actual scopes without saving anything', async () => {
  const { client, guilds } = fixture();
  const roleId = '777777777777777777';
  guilds[0].roles.cache.set(roleId, { id: roleId, name: 'Team <manager>' });
  await setGuildConfig(guilds[0].id, { roles: { dashboard: roleId } });
  await setOwnerSettings({
    ownerAclEnabled: true, ownerUsers: [primary,delegate,limited,delegate],
    ownerGuildAccess: { [limited]: guilds.slice(0,4).map((g) => g.id) },
    ownerSelfVisibility: { [limited]: true }, ownerSelfGuildAccess: { [limited]: [guilds[0].id,guilds[1].id] },
    guildPrivacyVersion: 2, hiddenGuilds: [guilds[1].id], aiAllowedUsers: [ai]
  });
  const session = { user: { id: primary, username: 'test-primary' }, csrf: 'sample', guilds: [], language: 'hu' };
  const snapshot = getOwnerSettings();
  const html = await ownerDashboard(client, session, false, { view: 'access', search: 'no matches', page: '2' });
  assert.equal((html.match(/data-owner-account=/g) || []).length, 3);
  assert.equal((html.match(/data-access-guild=/g) || []).length, 26);
  assert.ok(html.includes('26 / 26 szerver látható'));
  assert.ok(html.includes('25 / 26 szerver látható'));
  assert.ok(html.includes('1 / 26 szerver látható'));
  assert.equal((html.match(/automatikusan látja/g) || []).length, 1);
  assert.ok(html.includes('Saját szerverlista aktív'));
  assert.ok(html.includes('Ismeretlen felhasználó') && html.includes(limited));
  assert.ok(html.includes('&lt;Test &amp; Owner&gt;') && html.includes('@test-delegate'));
  assert.ok(html.includes('@Team &lt;manager&gt;'));
  assert.ok(html.includes('@test-ai') && !html.includes(`data-owner-account="${ai}"`));
  assert.ok(!html.includes(`name="owner_id" value="${primary}"`));
  assert.ok(html.includes('action="/owner/access/servers"') && html.includes('action="/owner/access/remove"'));
  assert.ok(!html.includes('action="/owner/global"'));
  assert.deepEqual(getOwnerSettings(), snapshot);
  await setOwnerSettings({});
  const alone = await ownerDashboard(client, session, false, { view: 'access' });
  assert.equal((alone.match(/data-owner-account=/g) || []).length, 1);
  assert.ok(alone.includes('@test-primary'));
});

test('owner access survives login, refuses other viewers and keeps management behind CSRF and primary ownership', async (t) => {
  const { client, guilds } = fixture();
  await setOwnerSettings({ ownerAclEnabled: true, ownerUsers: [delegate], ownerGuildAccess: { [delegate]: [] } });
  const server = startDashboardServer(client, 0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = fetch;
  let loginId;
  t.mock.method(global, 'fetch', async (url) => {
    if (url === 'https://discord.com/api/oauth2/token') return Response.json({ access_token: 'fixture' });
    if (url === 'https://discord.com/api/v10/users/@me') return Response.json({ id: loginId, username: 'viewer' });
    if (url === 'https://discord.com/api/v10/users/@me/guilds') return Response.json([]);
    throw new Error('unexpected external request');
  });
  const get = (path, cookie = '') => request(base + path, { redirect: 'manual', headers: { cookie } });
  const page = '/owner?view=access';
  const guest = await get(page);
  assert.equal(guest.headers.get('location'), '/login?returnTo=' + encodeURIComponent(page));
  async function login(id) {
    loginId = id;
    const authorize = await get(guest.headers.get('location'));
    const state = new URL(authorize.headers.get('location')).searchParams.get('state');
    const callback = await get('/oauth/callback?code=fixture&state=' + state);
    assert.equal(callback.headers.get('location'), page);
    return callback.headers.get('set-cookie').split(';')[0];
  }
  const viewer = await login(primary);
  const admin = await login(delegate);
  const levelPath = '/dashboard/guild/' + guilds[0].id + '/level';
  assert.equal((await get(levelPath)).headers.get('location'), '/login?returnTo=' + encodeURIComponent(levelPath));
  assert.equal((await get(levelPath, admin)).status, 404);
  assert.equal((await get(levelPath, viewer)).headers.get('location'), levelPath.replace('/level', '/control#channel-xp'));
  assert.equal((await get('/owner/access', viewer)).headers.get('location'), page);
  for (const cookie of [admin, await login(outsider)]) {
    const response = await get(page, cookie);
    assert.equal(response.status, 403);
    assert.ok(!(await response.text()).includes('data-owner-account='));
  }
  const response = await get(page, viewer);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const html = await response.text();
  assert.ok(html.includes('0 / 26 szerver látható'));
  const csrf = html.match(/action="\/owner\/access\/servers">\s*<input type="hidden" name="csrf" value="([^"]+)"/)[1];
  const edit = (cookie, token, target) => request(base + '/owner/access/servers', {
    method: 'POST', redirect: 'manual', headers: { cookie },
    body: new URLSearchParams({ csrf: token, owner_id: target, guild_ids: guilds[0].id })
  });
  assert.equal((await edit(admin, csrf, delegate)).status, 403);
  assert.equal((await edit(viewer, 'wrong', delegate)).status, 403);
  assert.equal((await edit(viewer, csrf, primary)).status, 400);
  assert.deepEqual(getOwnerSettings().ownerGuildAccess[delegate], []);
  assert.equal((await edit(viewer, csrf, delegate)).headers.get('location'), page + '&saved=1');
  assert.deepEqual(getOwnerSettings().ownerGuildAccess[delegate], [guilds[0].id]);
});
