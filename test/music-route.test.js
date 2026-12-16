const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PermissionFlagsBits, PermissionsBitField } = require('discord.js');

const source = fs.readFileSync(path.join(__dirname, '../src/dashboard.js'), 'utf8');
const start = source.indexOf('  const musicMatch = ');
const end = source.indexOf('  const commandsMatch = ', start);
assert.ok(start >= 0 && end > start, 'The dashboard must mount the Music Center.');

const guildId = '180000000000000000';
const actorId = '180000000000000001';
const roleId = '180000000000000002';
const asyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const route = new asyncFunction('context', 'require',
  'const {client, request, response, url, session, getGuildConfig, sendJson, sendHtml, layout, errorPage, readRawBody, redirect, recordError, isOwnerUser, PermissionFlagsBits} = context;\n'
  + source.slice(start, end)
);

async function invoke({ method = 'GET', suffix = '', csrf = 'valid', guilds = [{ id: guildId }], role = false, manage = false, isMember = true } = {}) {
  const members = { fetch: async ({ user, force }) => {
    assert.equal(user, actorId);
    assert.equal(force, true);
    if (!isMember) throw Error('Member removed');
    return { id: actorId, user: { bot: false }, roles: { cache: new Map(role ? [[roleId, {}]] : []) },
      permissions: new PermissionsBitField(manage ? PermissionFlagsBits.ManageGuild : 0n) };
  } };
  const guild = { id: guildId, available: true, ownerId: '180000000000000099', members };
  const calls = [];
  const response = {};
  const request = { method, headers: { accept: 'application/json' } };
  const session = { user: { id: actorId }, guilds, csrf: 'valid' };
  const url = new URL('https://nexa.invalid/dashboard/guild/' + guildId + '/music' + suffix);
  const helpers = {
    client: { guilds: { cache: new Map([[guildId, guild]]) } }, url, request, response, session, PermissionFlagsBits,
    isOwnerUser: () => false,
    getGuildConfig: () => ({ language: 'hu', roles: {}, branding: {} }),
    readRawBody: async () => Buffer.from(new URLSearchParams({ csrf, action: 'skip' }).toString()),
    sendHtml: (_, status, body) => ({ status, body }),
    sendJson: (_, status, body) => ({ status, body }),
    layout: (title, section) => title + section,
    errorPage: (title, message) => title + message,
    redirect: (_, next) => ({ status: 303, body: next }),
    recordError: async () => {}
  };
  const result = await route(helpers, moduleName => {
    if (moduleName === './music-player') return { getSettings: async () => ({ djRoleIds: [roleId] }) };
    if (moduleName === './music-web') return {
      render: async (target, user) => {
        calls.push(['render', target.id, user.user.id]);
        return '<h1>Zene</h1>';
      },
      state: async (target, actor) => {
        calls.push(['state', target.id, actor]);
        return { player: { status: 'playing' } };
      },
      mutate: async (target, actor, form) => {
        calls.push(['mutate', target.id, actor, form.get('action')]);
        return { player: { status: 'idle' } };
      }
    };
    throw Error('Unexpected module: ' + moduleName);
  });
  return { ...result, calls };
}

test('music dashboard and live state require server access and checked membership', async () => {
  const unknown = await invoke({ suffix: '/state', guilds: [], manage: true });
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.calls, []);
  const removed = await invoke({ suffix: '/state', role: true, isMember: false });
  assert.equal(removed.status, 403);
  const member = await invoke({ suffix: '/state' });
  assert.equal(member.status, 403);
  const dj = await invoke({ suffix: '/state', role: true });
  assert.deepEqual(dj, { status: 200, body: { player: { status: 'playing' } }, calls: [['state', guildId, actorId]] });
  const html = await invoke({ manage: true });
  assert.match(html.body, /<h1>Zene<\/h1>/);
});

test('music web operation applies the CSRF check before shared player mutation', async () => {
  const denied = await invoke({ method: 'POST', role: true, csrf: 'forged' });
  assert.equal(denied.status, 403);
  assert.deepEqual(denied.calls, []);
  const permitted = await invoke({ method: 'POST', role: true });
  assert.deepEqual(permitted, { status: 200, body: { player: { status: 'idle' } }, calls: [['mutate', guildId, actorId, 'skip']] });
  const statePost = await invoke({ method: 'POST', suffix: '/state', role: true });
  assert.equal(statePost.status, 405);
  assert.deepEqual(statePost.calls, []);
});
