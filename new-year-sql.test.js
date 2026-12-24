'use strict';
// Futtatás: node --test test/new-year-sql.test.js   (npm ci után; a PGlite devDependency)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const ny = require('../src/new-year');

async function fixture() {
  const db = new PGlite();
  const query = async (sql, values = []) => {
    if (!values.length) {
      const results = await db.exec(sql);
      return results.at(-1) || { rows: [] };
    }
    return db.query(sql, values);
  };
  const repo = ny.sqlRepo(query);
  await repo.ensureSchema();
  await repo.ensureSchema(); // idempotens
  return { db, repo, query };
}

const base = { guildId: '1', channelId: 'c1', messageId: 'm1', greetingChannelIds: ['c1', 'c2'], createdBy: 'u1' };

test('SQL: létrehozás, duplikáció elleni védelem, újraindítás lezárt sor után', async () => {
  const { repo } = await fixture();
  const row = await repo.createCountdown(base);
  assert.equal(row.state, 'active');
  assert.deepEqual(row.greeting_channel_ids, ['c1', 'c2']);
  assert.equal(await repo.createCountdown({ ...base, messageId: 'm2' }), null, 'aktív mellé nem hozható létre újabb');
  await repo.markLost('1', 'teszt');
  assert.equal((await repo.getCountdown('1')).state, 'lost');
  const again = await repo.createCountdown({ ...base, messageId: 'm3' });
  assert.equal(again.message_id, 'm3');
  assert.equal(again.state, 'active');
  assert.deepEqual(again.greeted_channel_ids, []);
});

test('SQL: áthelyezés és törlés', async () => {
  const { repo } = await fixture();
  await repo.createCountdown(base);
  const moved = await repo.moveCountdown('1', 'c9', 'm9', ['c9']);
  assert.equal(moved.channel_id, 'c9');
  assert.equal(await repo.moveCountdown('404', 'c', 'm', []), null);
  const removed = await repo.deleteCountdown('1');
  assert.equal(removed.message_id, 'm9');
  assert.equal(await repo.getCountdown('1'), null);
});

test('SQL: a köszöntés kisajátítása atomi, az elavult kisajátítás újravehető', async () => {
  const { repo, query } = await fixture();
  await repo.createCountdown(base);
  const claims = await Promise.all([repo.claimCelebration('1'), repo.claimCelebration('1'), repo.claimCelebration('1')]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(await repo.claimCelebration('1'), null, 'friss kisajátítás nem vehető el');
  await repo.markGreeted('1', 'c1');
  await repo.markGreeted('1', 'c2');
  assert.deepEqual((await repo.getCountdown('1')).greeted_channel_ids, ['c1', 'c2']);
  await query("UPDATE nexabot_newyear_countdowns SET updated_at=now()-interval '11 minutes' WHERE guild_id='1'");
  assert.ok(await repo.claimCelebration('1'), '10 percnél régebbi kisajátítás újravehető');
  await repo.finishCelebration('1');
  const done = await repo.getCountdown('1');
  assert.equal(done.state, 'celebrated');
  assert.ok(done.celebrated_at);
  assert.deepEqual((await repo.listRunning()), []);
});

test('SQL: futó listázás csak aktív és köszöntés alatti sorokat ad', async () => {
  const { repo } = await fixture();
  await repo.createCountdown(base);
  await repo.createCountdown({ ...base, guildId: '2' });
  await repo.markLost('2', 'x');
  assert.deepEqual((await repo.listRunning()).map((r) => r.guild_id), ['1']);
});

test('SQL: feliratkozók – kisajátítás sorrendben, legfeljebb 3 próbálkozás', async () => {
  const { repo, query } = await fixture();
  assert.equal(await repo.subscribe('a'), true);
  assert.equal(await repo.subscribe('a'), false);
  await query("UPDATE nexabot_newyear_subscribers SET subscribed_at=now()-interval '1 hour'");
  await repo.subscribe('b');
  const first = await repo.claimSubscriber();
  assert.equal(first.user_id, 'a');
  assert.equal(first.attempts, 1);
  const second = await repo.claimSubscriber();
  assert.equal(second.user_id, 'b');
  assert.equal(await repo.claimSubscriber(), null, 'mindkettő "sending" állapotban van');
  await repo.finishSubscriber('a', 'sent');
  await repo.finishSubscriber('b', 'pending');
  assert.equal((await repo.claimSubscriber()).user_id, 'b');
  await repo.finishSubscriber('b', 'pending');
  assert.equal((await repo.claimSubscriber()).attempts, 3);
  await repo.finishSubscriber('b', 'pending');
  assert.equal(await repo.claimSubscriber(), null, 'három próbálkozás után nincs több');
  const sent = (await query("SELECT greeted_at FROM nexabot_newyear_subscribers WHERE user_id='a'")).rows[0];
  assert.ok(sent.greeted_at);
  assert.equal(await repo.unsubscribe('a'), true);
  assert.equal(await repo.isSubscribed('a'), false);
});

test('SQL: tájékoztató egyszeri kisajátítása', async () => {
  const { repo } = await fixture();
  assert.equal(await repo.claimNotice('1', 'ch'), true);
  assert.equal(await repo.claimNotice('1', 'ch'), false);
  assert.equal(await repo.hasNotice('1'), true);
  await repo.releaseNotice('1');
  assert.equal(await repo.claimNotice('1', 'ch'), true);
});
