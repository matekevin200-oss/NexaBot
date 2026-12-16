const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../src/music-search');
const sources = require('../src/music-sources');
const music = require('../src/music');
const player = require('../src/music-player');

function gemini(t, reply) {
  const saved = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  t.after(() => {
    if (saved === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved;
  });
  return t.mock.method(global, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\//);
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    const text = JSON.stringify(reply(body.contents[0].parts[0].text));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });
}

test('Gemini interprets a Hungarian request, selects actual catalog records and ignores conversation', async t => {
  const fetch = gemini(t, text => text === 'helló srácok' ? { music: false, query: '' } : { music: true, query: 'Azahriah Mind1' });
  const api = t.mock.method(sources, 'searchAudius', async () => [
    { title: 'Unrelated', artist: 'Elsewhere' },
    { title: 'Mind1 (remix)', artist: 'Azahriah', durationMs: 180000 },
    { title: 'Mind1', artist: 'Azahriah', durationMs: 175000 }
  ]);
  const result = await catalog.find('server', 'member', 'tedd be lécci az azariah mindegyet', true);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(api.mock.calls[0].arguments[0], 'Azahriah Mind1');
  assert.deepEqual(result.map(track => track.title), ['Mind1', 'Mind1 (remix)']);
  assert.equal(await catalog.find('server', 'member', 'helló srácok', true), null);
  await assert.rejects(catalog.find('server', 'member', 'https://example.com/song'), { status: 400 });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(api.mock.callCount(), 1);
});

test('Gemini failure falls back to literal search, and choices expire and cannot be replayed', async t => {
  gemini(t, () => { throw Error('provider unavailable'); });
  const hit = { title: 'My song', artist: 'Singer', url: 'https://audio.example.net/private' };
  const lookup = t.mock.method(sources, 'searchAudius', async () => [hit]);
  const tracks = await catalog.find('testguild', '1', 'My song');
  assert.equal(lookup.mock.calls[0].arguments[0], 'My song');
  const [picked, expired] = catalog.offer('testguild', '1', 'room', [tracks[0], tracks[0]]);
  assert.equal(JSON.stringify(picked).includes('private'), false);
  assert.throws(() => catalog.claim(picked.id, 'other', '1'), { status: 403 });
  assert.throws(() => catalog.claim(picked.id, 'testguild', '2'), { status: 403 });
  assert.equal(catalog.claim(picked.id, 'testguild', '1').track, hit);
  assert.throws(() => catalog.claim(picked.id, 'testguild', '1'), { status: 403 });
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 181000);
  assert.throws(() => catalog.claim(expired.id, 'testguild', '1'), { status: 403 });
});

test('Discord panel, raw title, slash search and dropdown work through the music handlers', async t => {
  const bot = { id: '100000000000000000' };
  const guildId = '100000000000000001';
  const channelId = '100000000000000002';
  const user = { id: '100000000000000003' };
  const message = {
    guildId, channelId, id: '100000000000000004', author: bot, embeds: [{ title: 'NEXA MUSIC' }],
    edit: async payload => { message.panel = payload; }
  };
  const channel = { id: channelId, guildId, type: 0, messages: { fetch: async () => message } };
  const client = { user: bot, guilds: { cache: new Map() } };
  const guild = { id: guildId, client, channels: { cache: new Map([[channelId, channel]]), fetch: async () => channel } };
  client.guilds.cache.set(guildId, guild);
  t.mock.method(player, 'getSettings', async () => ({ panelChannelId: channelId, panelMessageId: message.id }));
  t.mock.method(player, 'onChange', () => {});
  const search = t.mock.method(player, 'search', async () => [
    { id: 'bound-choice', title: 'Track one', artist: 'Artist', durationMs: 121000 }
  ]);
  await music.ensureMusicPanel(client);
  const buttons = message.panel.components.flatMap(row => row.toJSON().components);
  assert.ok(buttons.some(button => button.custom_id.startsWith('nexa_music:v2_search:')));
  let output;
  const post = {
    channelId, author: user, guild, channel, member: { voice: { channelId: 'room' } }, content: 'Track one',
    reply: async payload => { output = payload; }
  };
  await music.handleMusicMessage({ ...post, channelId: 'other' });
  await music.handleMusicMessage({ ...post, channel: { topic: 'nexabot-ticket|test' } });
  await music.handleMusicMessage({ ...post, content: 'https://example.net' });
  await music.handleMusicMessage({ ...post, author: bot, member: null });
  assert.equal(search.mock.callCount(), 0);
  await music.handleMusicMessage(post);
  assert.equal(search.mock.calls[0].arguments[3].plainMessage, true);
  assert.equal(output.allowedMentions.repliedUser, false);
  const interaction = {
    guildId, channelId, client, guild, message, user, commandName: 'zene',
    options: { getSubcommand: () => 'kereses', getString: () => 'Track one' },
    deferReply: async () => {}, editReply: async payload => { output = payload; }
  };
  await music.handleMusicCommand(interaction);
  const menu = output.components[0].toJSON().components[0];
  assert.equal(menu.options[0].value, 'bound-choice');
  assert.match(menu.options[0].description, /2:01/);
  const act = t.mock.method(player, 'act', async () => ({ current: { title: 'Track one' }, queue: [], status: 'playing' }));
  await music.handleMusicComponent({
    ...interaction, customId: menu.custom_id, values: ['bound-choice'],
    isButton: () => false, isStringSelectMenu: () => true
  });
  assert.deepEqual(act.mock.calls[0].arguments.slice(1), [user.id, 'play', { choice: 'bound-choice' }]);
  assert.match(output.content, /Track one/);
});
