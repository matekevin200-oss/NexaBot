'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { MessageFlags, MessageFlagsBitField, PermissionFlagsBits, PermissionsBitField } = require('discord.js');

const guildId = '100000000000000001';
const channelId = '100000000000000002';
const panelId = '100000000000000003';
const oldPanelId = '100000000000000004';
const latestPanelId = '100000000000000005';
const botId = '100000000000000006';
const userId = '100000000000000007';
const otherGuildId = '100000000000000008';
const otherChannelId = '100000000000000009';

function panelMessage(id, overrides = {}) {
  return { id, guildId, channelId, author: { id: botId }, flags: new MessageFlagsBitField(), ...overrides };
}

function component(overrides = {}) {
  const result = {};
  const interaction = {
    guildId,
    channelId,
    customId: 'btk:search',
    client: { user: { id: botId } },
    user: { id: userId },
    memberPermissions: new PermissionsBitField(PermissionFlagsBits.ViewChannel),
    message: panelMessage(panelId),
    isButton: () => true,
    showModal: async (modal) => { result.modal = modal.toJSON(); },
    reply: async (payload) => { result.reply = payload; },
    ...overrides
  };
  return { interaction, result };
}

test('BTK panel access uses Discord message context and recovers only the latest audited panel', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE nexabot_schema_migrations(version INT PRIMARY KEY, name TEXT);
    CREATE TABLE nexabot_audit_logs(
      id BIGSERIAL PRIMARY KEY, action TEXT NOT NULL, actor_id TEXT, guild_id TEXT, target_id TEXT,
      metadata JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await db.exec(require('../src/btk-schema'));

  const config = require('../src/config');
  const originalQuery = config.dbQuery;
  const originalStore = config.isPersistentStore;
  t.after(() => {
    config.dbQuery = originalQuery;
    config.isPersistentStore = originalStore;
  });
  config.isPersistentStore = () => true;
  config.dbQuery = async (sql, args) => {
    const result = await db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  };
  const btk = require('../src/btk');

  await db.query('INSERT INTO nexabot_btk_installations(guild_id) VALUES($1)', [guildId]);
  await db.query('INSERT INTO nexabot_btk_panels(guild_id,channel_id,message_id) VALUES($1,$2,$3)', [guildId, channelId, panelId]);
  await db.query(`INSERT INTO nexabot_audit_logs(action,guild_id,target_id,metadata) VALUES
    ('btk_panel_published',$1,$2,'{}'),('btk_panel_published',$1,$3,jsonb_build_object('channelId',$4::text))`,
  [guildId, oldPanelId, latestPanelId, channelId]);

  const click = async (overrides = {}) => {
    const { interaction, result } = component(overrides);
    await btk.handleButton(interaction);
    return result;
  };

  await t.test('only designated account can publish, including first installation and disabled guild', async () => {
    const publisher = '1221443482829193270';
    assert.equal(btk.canPublish(publisher), true);
    assert.equal(btk.canPublish(userId), false);
    assert.equal(btk.canPublish(undefined), false);
    const freshGuild = '100000000000000010';
    const freshChannel = '100000000000000011';
    const freshMessage = '100000000000000012';
    let sends=0, edits=0;
    const message={id:freshMessage,author:{id:botId},url:'https://discord.com/channels/'+freshGuild+'/'+freshChannel+'/'+freshMessage,edit:async()=>{edits++;return message;}};
    const channel={id:freshChannel,isSendable:()=>true,isThread:()=>false,send:async()=>{sends++;return message;},messages:{fetch:async()=>message}};
    const publish=async(id)=>{
      const result={};
      const interaction={guildId:freshGuild,guild:{channels:{fetch:async()=>channel}},channel,user:{id},client:{user:{id:botId}},deferReply:async()=>{interaction.deferred=true;},reply:async payload=>{result.reply=payload;},editReply:async payload=>{result.edit=payload;}};
      await btk.openPanel(interaction);return result;
    };
    const denied=await publish(userId);
    assert.match(denied.reply.content,/kijelölt tulajdonosi/);
    assert.equal(sends,0);
    assert.equal(await btk.isInstalled(freshGuild),false);
    const first=await publish(publisher);
    assert.match(first.edit,/✅/);
    assert.equal(sends,1);
    assert.equal(await btk.isInstalled(freshGuild),true);
    await db.query("UPDATE nexabot_btk_settings SET settings=$2 WHERE guild_id=$1",[freshGuild,{enabled:false,maxPrisonMinutes:123}]);
    const second=await publish(publisher);
    assert.match(second.edit,/✅/);
    assert.equal(edits,1);
    const settings=await btk.getSettings(freshGuild);
    assert.equal(settings.enabled,true);
    assert.equal(settings.maxPrisonMinutes,123);
    await db.query('DELETE FROM nexabot_btk_panels WHERE guild_id=$1',[freshGuild]);
    await db.query('DELETE FROM nexabot_btk_installations WHERE guild_id=$1',[freshGuild]);
    await db.query('DELETE FROM nexabot_btk_settings WHERE guild_id=$1',[freshGuild]);
  });

  await t.test('a tracked message can open search and submit it without an embedded interaction channel', async () => {
    const result = await click({ channelId: null });
    assert.match(result.modal?.custom_id || '', /^btk:search:submit/);
    const { interaction, result: submission } = component({
      channelId: null,
      customId: result.modal.custom_id,
      fields: { getTextInputValue: () => '27' },
      isButton: () => false
    });
    await btk.handleModal(interaction);
    assert.equal(submission.reply?.flags, MessageFlags.Ephemeral);
    assert.match(submission.reply?.embeds?.[0]?.toJSON().title || '', /BTK-keresés/);
  });

  await t.test('a tracked panel still requires current message, guild, channel, permissions and enabled module', async () => {
    const stale = await click({ message: panelMessage(latestPanelId) });
    assert.match(stale.reply?.content || '', /aktuális BTK-paneljéről/);
    assert.ok(stale.reply.content.includes(`https://discord.com/channels/${guildId}/${channelId}/${panelId}`));
    const otherGuild = await click({ guildId: otherGuildId });
    assert.equal(otherGuild.modal, undefined);
    assert.ok(!otherGuild.reply?.content.includes(panelId));
    const otherChannel = await click({ channelId: otherChannelId });
    assert.equal(otherChannel.modal, undefined);
    assert.ok(!otherChannel.reply?.content.includes(panelId));
    const nonViewer = await click({ memberPermissions: new PermissionsBitField() });
    assert.equal(nonViewer.modal, undefined);
    assert.match(nonViewer.reply?.content || '', /látnod kell/);
    await db.query('INSERT INTO nexabot_btk_settings(guild_id,settings) VALUES($1,$2)', [guildId, { enabled: false }]);
    const disabled = await click();
    assert.equal(disabled.modal, undefined);
    assert.match(disabled.reply?.content || '', /ki van kapcsolva/);
    await db.query('DELETE FROM nexabot_btk_settings WHERE guild_id=$1', [guildId]);
  });

  await t.test('recovery requires the latest audited public bot message in its recorded channel', async () => {
    await db.query('DELETE FROM nexabot_btk_panels WHERE guild_id=$1', [guildId]);
    for (const [description, message] of [
      ['a superseded publication', panelMessage(oldPanelId)],
      ['a message from another author', panelMessage(latestPanelId, { author: { id: userId } })],
      ['an ephemeral message', panelMessage(latestPanelId, { flags: new MessageFlagsBitField(MessageFlags.Ephemeral) })],
      ['an inconsistent audited channel', panelMessage(latestPanelId, { channelId: otherChannelId })]
    ]) {
      const denied = await click({ channelId: message.channelId, message });
      assert.equal(denied.modal, undefined, description);
      assert.match(denied.reply?.content || '', /aktuális BTK-paneljéről/, description);
    }
    const recovered = await click({ message: panelMessage(latestPanelId) });
    assert.match(recovered.modal?.custom_id || '', /^btk:search:submit/);
    const saved = await db.query('SELECT guild_id,channel_id,message_id FROM nexabot_btk_panels');
    assert.deepEqual(saved.rows, [{ guild_id: guildId, channel_id: channelId, message_id: latestPanelId }]);
  });
});
