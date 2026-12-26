'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ny = require('../src/new-year');

const T = ny.TARGET_MS;
const HOUR = 3600000;
const noSleep = async () => {};

function fakeClient({ guilds = [], failChannels = {}, dmFail = {} } = {}) {
  const channels = new Map();
  const users = new Map();
  const log = { edits: [], sends: [], deletes: [], dms: [] };
  const channel = (id) => {
    if (!channels.has(id)) {
      channels.set(id, {
        id,
        messages: {
          async edit(messageId, payload) {
            if (failChannels[id]?.edit) throw Object.assign(new Error('edit'), { code: failChannels[id].edit });
            log.edits.push({ channelId: id, messageId, payload });
          },
          async delete(messageId) { log.deletes.push({ channelId: id, messageId }); }
        },
        async send(payload) {
          if (failChannels[id]?.send) throw Object.assign(new Error('send'), { code: failChannels[id].send });
          const sent = { id: `m${log.sends.length + 1}` };
          log.sends.push({ channelId: id, payload, id: sent.id });
          return sent;
        }
      });
    }
    return channels.get(id);
  };
  return {
    log, channel,
    channels: { async fetch(id) { return channel(id); } },
    users: {
      async fetch(id) {
        if (!users.has(id)) {
          users.set(id, {
            id, username: `user${id}`, globalName: `Név ${id}`,
            async send(payload) {
              const fail = dmFail[id];
              if (fail && (fail.times === undefined || fail.times-- > 0)) throw Object.assign(new Error('dm'), { code: fail.code });
              log.dms.push({ id, payload });
            }
          });
        }
        return users.get(id);
      }
    },
    guilds: { cache: new Map(guilds.map((g) => [g.id, { id: g.id, name: g.name }])) }
  };
}

async function setup({ startAt = T - 2 * 86400000, client = fakeClient({ guilds: [{ id: '1', name: 'Teszt Szerver' }] }) } = {}) {
  const clock = { t: startAt };
  const repo = ny.memoryRepo(() => clock.t);
  const errors = [];
  const make = () => ny.createService({
    repo, now: () => clock.t, sleep: noSleep, log: (e, id, err) => errors.push([e, id, err?.code]),
    isOwner: (id) => id === 'owner', announcementChannelId: (g) => g.channel || null
  });
  const service = make();
  service.start(client);
  await new Promise((resolve) => setImmediate(resolve)); // az indításkori háttér-tick lefutása
  return { clock, repo, client, service, errors, make };
}

const seed = (repo, extra = {}) => repo.createCountdown({
  guildId: '1', channelId: 'c1', messageId: 'msg1', greetingChannelIds: ['c1'], createdBy: 'u', ...extra
});

/* ----------------------------- idő ----------------------------- */

test('a cél pontosan 2027. január 1. 00:00 magyar idő (CET = UTC+1)', () => {
  assert.equal(new Date(T).toISOString(), '2026-12-31T23:00:00.000Z');
  assert.equal(ny.TARGET_MS, Date.UTC(2026, 11, 31, 23));
});

test('a nyári időszámítás helyesen kezelt', () => {
  assert.equal(new Date(ny.zonedTimeToUtc(2027, 7, 1, 0, 0, 0)).toISOString(), '2027-06-30T22:00:00.000Z');
  assert.equal(new Date(ny.zonedTimeToUtc(2027, 3, 29, 12, 0, 0)).toISOString(), '2027-03-29T10:00:00.000Z');
});

test('visszaszámlálás formázása és frissítési gyakoriság', () => {
  assert.equal(ny.formatRemaining(7 * 86400000 + 3 * HOUR + 12 * 60000), '7 nap 03 óra 12 perc');
  assert.equal(ny.formatRemaining(HOUR + 5 * 60000), '01 óra 05 perc');
  assert.equal(ny.formatRemaining(75000, { seconds: true }), '00 óra 01 perc 15 mp');
  assert.equal(ny.formatRemaining(-5000, { seconds: true }), '00 óra 00 perc 00 mp');
  assert.deepEqual(ny.breakdown(86400000 + 1), { total: 86401, days: 1, hours: 0, minutes: 0, seconds: 1 });
  assert.equal(ny.refreshDelay(2 * 86400000), 60000);
  assert.equal(ny.refreshDelay(30 * 60000), 15000);
  assert.equal(ny.refreshDelay(30000), 5000);
});

test('az üzenet élő Discord-időbélyeget tartalmaz, másodperc csak az utolsó órában', () => {
  const far = ny.countdownMessage(T - 3 * 86400000);
  const near = ny.countdownMessage(T - 90000);
  const ts = Math.floor(T / 1000);
  assert.match(far.embeds[0].description, new RegExp(`<t:${ts}:R>`));
  assert.match(far.embeds[0].description, /3 nap 00 óra 00 perc/);
  assert.doesNotMatch(far.embeds[0].description, / mp/);
  assert.match(near.embeds[0].description, /00 óra 01 perc 30 mp/);
  assert.deepEqual(far.allowedMentions, { parse: [] });
  const link=near.components[0].components[0];
  assert.equal(link.style,5);
  assert.match(link.url,/^https:\/\/[^/?#]+\/ujev\?lang=hu$/);
  assert.equal(ny.celebrationEdit().components[0].components[0].url,link.url+'#card');
});

/* ----------------------------- frissítés ----------------------------- */

test('ugyanazt az üzenetet szerkeszti, soha nem küld újat', async () => {
  const { service, repo, client, clock } = await setup();
  await seed(repo);
  await service.tick();
  assert.equal(client.log.edits.length, 1);
  assert.deepEqual([client.log.edits[0].channelId, client.log.edits[0].messageId], ['c1', 'msg1']);
  assert.equal(client.log.sends.length, 0);
  await service.tick(); // még nem esedékes
  assert.equal(client.log.edits.length, 1);
  clock.t += 61000;
  await service.tick();
  assert.equal(client.log.edits.length, 2);
  assert.equal(client.log.sends.length, 0);
});

test('újraindítás után az adatbázisból folytatja ugyanazt az üzenetet', async () => {
  const { repo, client, make } = await setup();
  await seed(repo);
  const restarted = make();
  restarted.start(client);
  await restarted.tick();
  assert.equal(client.log.edits.at(-1).messageId, 'msg1');
  assert.equal(client.log.sends.length, 0);
});

test('törölt üzenet esetén elveszettnek jelöli, nem küld újat', async () => {
  const client = fakeClient({ guilds: [{ id: '1', name: 'S' }], failChannels: { c1: { edit: 10008 } } });
  const { service, repo } = await setup({ client });
  await seed(repo);
  await service.tick();
  assert.equal((await repo.getCountdown('1')).state, 'lost');
  assert.equal(client.log.sends.length, 0);
});

test('jogosultsághiány esetén hosszabb várakozás és hibanapló', async () => {
  const client = fakeClient({ guilds: [{ id: '1', name: 'S' }], failChannels: { c1: { edit: 50013 } } });
  const { service, repo, clock } = await setup({ client });
  await seed(repo);
  await service.tick();
  const row = await repo.getCountdown('1');
  assert.equal(row.state, 'active');
  assert.match(row.last_error, /Frissítési hiba/);
  assert.ok(service._nextEdit.get('1') >= clock.t + 600000);
});

/* ----------------------------- éjfél ----------------------------- */

test('éjfélkor ünnepi üzenetté alakul és köszöntőt küld, pontosan egyszer', async () => {
  const { service, repo, client, clock } = await setup({ client: fakeClient({ guilds: [{ id: '1', name: 'Teszt Szerver' }] }) });
  await seed(repo, { greetingChannelIds: ['c1', 'c2'] });
  clock.t = T + 1000;
  await service.tick();
  assert.match(client.log.edits[0].payload.embeds[0].title, /BOLDOG ÚJ ÉVET 2027/);
  assert.deepEqual(client.log.sends.map((s) => s.channelId).sort(), ['c1', 'c2']);
  assert.match(client.log.sends[0].payload.embeds[0].description, /Teszt Szerver/);
  assert.equal((await repo.getCountdown('1')).state, 'celebrated');
  await service.tick();
  await service.tick();
  assert.equal(client.log.sends.length, 2, 'nincs duplikált köszöntő');
  assert.equal(client.log.edits.length, 1);
});

test('a köszöntés párhuzamos futtatásnál sem duplázódik', async () => {
  const { service, repo, client, clock } = await setup();
  await seed(repo);
  clock.t = T + 1;
  const row = await repo.getCountdown('1');
  await Promise.all([service.celebrate(row), service.celebrate(row)]);
  assert.equal(client.log.sends.length, 1);
});

test('átmeneti hiba után újrapróbál, a kész csatornát nem ismétli', async () => {
  const failChannels = { c2: { send: 500 } };
  const client = fakeClient({ guilds: [{ id: '1', name: 'S' }], failChannels });
  const { service, repo, clock } = await setup({ client });
  await seed(repo, { greetingChannelIds: ['c1', 'c2'] });
  clock.t = T + 1;
  await service.tick();
  failChannels.c2 = {};
  clock.t += 11 * 60000;
  await service.tick();
  assert.deepEqual(client.log.sends.map((s) => s.channelId).sort(), ['c1', 'c2']);
  assert.equal((await repo.getCountdown('1')).state, 'celebrated');
});

test('végleges csatornahiba (nincs hozzáférés) nem ismétlődik a végtelenségig', async () => {
  const client = fakeClient({ guilds: [{ id: '1', name: 'S' }], failChannels: { c1: { send: 50013, edit: 50013 } } });
  const { service, repo, clock } = await setup({ client });
  await seed(repo);
  clock.t = T + 1;
  await service.tick();
  assert.equal((await repo.getCountdown('1')).state, 'celebrated');
});

/* ----------------------------- feliratkozók ----------------------------- */

test('privát üdvözlet csak éjfél után, egyszer, a feliratkozottaknak', async () => {
  const { service, repo, client, clock } = await setup();
  await repo.subscribe('10');
  await repo.subscribe('11');
  await service.tick();
  assert.equal(client.log.dms.length, 0, 'éjfél előtt nincs DM');
  clock.t = T + 1;
  await service.tick();
  await service.tick();
  assert.deepEqual(client.log.dms.map((d) => d.id).sort(), ['10', '11']);
  assert.match(client.log.dms[0].payload.embeds[0].description, /Név 1/);
  assert.match(client.log.dms[0].payload.embeds[0].description, /leiratkozas/);
});

test('letiltott DM végleges hiba, átmeneti hiba legfeljebb háromszor próbálkozik', async () => {
  const client = fakeClient({ guilds: [], dmFail: { 20: { code: 50007 }, 21: { code: 500 } } });
  const { service, repo, clock } = await setup({ client });
  await repo.subscribe('20');
  await repo.subscribe('21');
  await repo.subscribe('22');
  clock.t = T + 1;
  for (let i = 0; i < 6; i += 1) await service.tick();
  assert.equal(client.log.dms.filter((d) => d.id === '22').length, 1);
  assert.equal(repo._subscribers.get('20').status, 'failed');
  assert.equal(repo._subscribers.get('20').attempts, 1);
  assert.equal(repo._subscribers.get('21').status, 'failed');
  assert.equal(repo._subscribers.get('21').attempts, 3);
});

test('leiratkozott felhasználó nem kap üdvözletet', async () => {
  const { service, repo, client, clock } = await setup();
  await repo.subscribe('30');
  await repo.unsubscribe('30');
  clock.t = T + 1;
  await service.tick();
  assert.equal(client.log.dms.length, 0);
});

/* ----------------------------- parancsok ----------------------------- */

function interaction({ sub, user = 'admin', owner = false, manage = true, options = {}, client, guildId = '1', channel }) {
  const replies = [];
  const me = {};
  const makeChannel = (id) => {
    const c = client.channel(id);
    return Object.assign(c, {
      guildId, isTextBased: () => true, isThread: () => false,
      permissionsFor: () => ({ has: () => options.noPerms !== id })
    });
  };
  const resolved = Object.fromEntries(Object.entries(options.channels || {}).map(([k, id]) => [k, makeChannel(id)]));
  const i = {
    commandName: options.commandName || 'visszaszamlalo', guildId, user: { id: owner ? 'owner' : user },
    guild: { ownerId: 'nobody', members: { me } }, inGuild: () => true,
    memberPermissions: { has: () => manage },
    channel: makeChannel('current'),
    options: {
      getSubcommand: () => sub,
      getChannel: (name) => resolved[name] || null,
      getBoolean: (name) => options.booleans?.[name] ?? null
    },
    deferred: false, replied: false,
    async reply(p) { this.replied = true; replies.push(p); },
    async deferReply() { this.deferred = true; },
    async editReply(p) { replies.push(p); }
  };
  return { i, replies };
}

test('indítás: egy üzenet, mentés, duplikáció elleni védelem', async () => {
  const { service, repo, client } = await setup();
  const a = interaction({ sub: 'inditas', client, options: { channels: { csatorna: 'c9' } } });
  await service.handleInteraction(a.i);
  assert.equal(client.log.sends.length, 1);
  assert.equal((await repo.getCountdown('1')).channel_id, 'c9');
  assert.match(a.replies[0].content, /elindult/);
  const b = interaction({ sub: 'inditas', client });
  await service.handleInteraction(b.i);
  assert.equal(client.log.sends.length, 1, 'második nem jön létre');
  assert.match(b.replies[0].content, /már fut/);
});

test('indítás jogosultság nélkül elutasítva', async () => {
  const { service, repo, client } = await setup();
  const a = interaction({ sub: 'inditas', client, manage: false, user: 'random' });
  await service.handleInteraction(a.i);
  assert.equal(client.log.sends.length, 0);
  assert.equal(await repo.getCountdown('1'), null);
  assert.match(a.replies[0].content, /jogosultság/);
});

test('indítás hiányzó botjog esetén érthető hibát ad', async () => {
  const { service, client } = await setup();
  const a = interaction({ sub: 'inditas', client, options: { channels: { csatorna: 'c9' }, noPerms: 'c9' } });
  await service.handleInteraction(a.i);
  assert.equal(client.log.sends.length, 0);
  assert.match(a.replies[0].content, /jogosultság/);
});

test('éjfél után már nem indítható új visszaszámláló', async () => {
  const { service, client, clock } = await setup();
  clock.t = T + 5;
  const a = interaction({ sub: 'inditas', client });
  await service.handleInteraction(a.i);
  assert.equal(client.log.sends.length, 0);
  assert.match(a.replies[0].content, /megérkezett/);
});

test('áthelyezés: új üzenet, régi törlése, frissítés az új helyen', async () => {
  const { service, repo, client, clock } = await setup();
  await service.handleInteraction(interaction({ sub: 'inditas', client, options: { channels: { csatorna: 'c1' } } }).i);
  const first = (await repo.getCountdown('1')).message_id;
  const a = interaction({ sub: 'athelyezes', client, options: { channels: { csatorna: 'c2' } } });
  await service.handleInteraction(a.i);
  const row = await repo.getCountdown('1');
  assert.equal(row.channel_id, 'c2');
  assert.notEqual(row.message_id, first);
  assert.deepEqual(client.log.deletes, [{ channelId: 'c1', messageId: first }]);
  clock.t += 61000;
  await service.tick();
  assert.equal(client.log.edits.at(-1).channelId, 'c2');
});

test('törlés: üzenet és adat is eltűnik, a frissítés leáll', async () => {
  const { service, repo, client, clock } = await setup();
  await service.handleInteraction(interaction({ sub: 'inditas', client, options: { channels: { csatorna: 'c1' } } }).i);
  await service.handleInteraction(interaction({ sub: 'torles', client }).i);
  assert.equal(await repo.getCountdown('1'), null);
  assert.equal(client.log.deletes.length, 1);
  const editsBefore = client.log.edits.length;
  clock.t += 120000;
  await service.tick();
  assert.equal(client.log.edits.length, editsBefore);
});

test('törlés után újra indítható', async () => {
  const { service, repo, client } = await setup();
  await service.handleInteraction(interaction({ sub: 'inditas', client }).i);
  await service.handleInteraction(interaction({ sub: 'torles', client }).i);
  await service.handleInteraction(interaction({ sub: 'inditas', client }).i);
  assert.equal((await repo.getCountdown('1')).state, 'active');
});

test('feliratkozás és leiratkozás bárkinek elérhető', async () => {
  const { service, repo, client } = await setup();
  const a = interaction({ sub: 'feliratkozas', client, manage: false, user: 'u5', options: { commandName: 'ujev-ertesites' } });
  await service.handleInteraction(a.i);
  assert.equal(await repo.isSubscribed('u5'), true);
  const again = interaction({ sub: 'feliratkozas', client, manage: false, user: 'u5', options: { commandName: 'ujev-ertesites' } });
  await service.handleInteraction(again.i);
  assert.match(again.replies[0].content, /Már fel vagy iratkozva/);
  await service.handleInteraction(interaction({ sub: 'leiratkozas', client, manage: false, user: 'u5', options: { commandName: 'ujev-ertesites' } }).i);
  assert.equal(await repo.isSubscribed('u5'), false);
});

test('tájékoztató: csak tulajdonos, előnézet nem küld, küldés egyszeri', async () => {
  const client = fakeClient({ guilds: [{ id: '1' }, { id: '2' }, { id: '3' }] });
  client.guilds.cache.get('1').channel = 'a1';
  client.guilds.cache.get('2').channel = 'a2';
  const { service } = await setup({ client });
  const denied = interaction({ sub: 'tajekoztatas', client });
  await service.handleInteraction(denied.i);
  assert.match(denied.replies[0].content, /tulajdonos/);
  const preview = interaction({ sub: 'tajekoztatas', client, owner: true });
  await service.handleInteraction(preview.i);
  assert.equal(client.log.sends.length, 0);
  assert.match(preview.replies[0].content, /Címzett szerverek: 2/);
  const real = interaction({ sub: 'tajekoztatas', client, owner: true, options: { booleans: { kuldes: true } } });
  await service.handleInteraction(real.i);
  assert.deepEqual(client.log.sends.map((s) => s.channelId).sort(), ['a1', 'a2']);
  const again = interaction({ sub: 'tajekoztatas', client, owner: true, options: { booleans: { kuldes: true } } });
  await service.handleInteraction(again.i);
  assert.equal(client.log.sends.length, 2, 'második küldés nem ismétel');
  assert.match(again.replies[0].content, /Már megkapta: 2/);
});

/* ----------------------------- parancs-séma, web ----------------------------- */

test('a parancsdefiníciók megfelelnek a Discord korlátainak', () => {
  for (const command of ny.buildCommands()) {
    const json = command.toJSON();
    assert.match(json.name, /^[a-z0-9-]{1,32}$/);
    assert.ok(json.description.length <= 100);
    const check = (options) => {
      let optional = false;
      for (const o of options || []) {
        assert.match(o.name, /^[a-z0-9_-]{1,32}$/);
        assert.ok(o.description.length >= 1 && o.description.length <= 100, o.name);
        if (o.required) assert.equal(optional, false, 'kötelező opció az opcionális előtt');
        else optional = true;
        check(o.options);
      }
    };
    check(json.options);
    assert.ok(json.options.length <= 25);
  }
  assert.equal(ny.buildCommand().toJSON().default_member_permissions, '32');
  assert.equal(ny.buildSubscriptionCommand().toJSON().default_member_permissions, undefined);
  assert.equal(ny.isNewYearCommand('visszaszamlalo') && ny.isNewYearCommand('ujev-ertesites'), true);
  assert.equal(ny.isNewYearCommand('help'), false);
});

test('webes banner: helyes cél, kétnyelvű, szintaktikailag érvényes szkript', () => {
  for (const lang of ['hu', 'en']) {
    const html = ny.webBanner(lang, T - 1000);
    assert.ok(html.includes(String(T)));
    assert.ok(html.includes('src="/assets/nexa-midnight.js'));
    assert.doesNotMatch(html,/<script>/,'the dashboard CSP disallows inline scripts');
    assert.doesNotThrow(() => new Function(require('node:fs').readFileSync('assets/nexa-midnight.js','utf8')));
  }
  assert.match(ny.webBanner('hu'), /Visszaszámlálás 2027-ig/);
  assert.match(ny.webBanner('en'), /Countdown to 2027/);
  assert.equal(ny.webBannerVisible(T - 86400000), true);
  assert.equal(ny.webBannerVisible(T + ny.GRACE_AFTER_MS + 1), false);
});

test('az üzenetek nem pingelnek senkit és tartalmaznak ünnepi szöveget', () => {
  for (const m of [ny.celebrationEdit('X'), ny.greetingMessage('X'), ny.dmMessage('Anna'), ny.leaderNotice()]) {
    assert.deepEqual(m.allowedMentions, { parse: [] });
    assert.ok(m.embeds[0].description.length < 4000);
  }
  assert.match(ny.greetingMessage('Közösség').embeds[0].description, /Boldog új évet/);
});

test('az SQL-séma a szükséges táblákat és korlátokat tartalmazza', () => {
  for (const table of ['nexabot_newyear_countdowns', 'nexabot_newyear_subscribers', 'nexabot_newyear_notices']) {
    assert.ok(ny.SCHEMA.includes(`CREATE TABLE IF NOT EXISTS ${table}`));
  }
  assert.ok(ny.SCHEMA.includes("CHECK(state IN('active','celebrating','celebrated','lost'))"));
});

test('a tesztkapcsoló csak korábbi időpontot fogad el, a valódi dátumot nem tolhatja el', () => {
  assert.equal(ny.resolveTargetMs({}), T);
  assert.equal(ny.resolveTargetMs({ NEXA_NEWYEAR_TEST_TARGET_MS: 'abc' }), T);
  assert.equal(ny.resolveTargetMs({ NEXA_NEWYEAR_TEST_TARGET_MS: String(T + 1000) }), T, 'későbbi időpont elutasítva');
  assert.equal(ny.resolveTargetMs({ NEXA_NEWYEAR_TEST_TARGET_MS: '-5' }), T);
  assert.equal(ny.resolveTargetMs({ NEXA_NEWYEAR_TEST_TARGET_MS: String(T - 60000) }), T - 60000);
});
