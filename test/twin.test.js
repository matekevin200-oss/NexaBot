'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');
const twin = require('../src/next-twin');

test('Digital Twin applies role and channel precedence and performs only reads', async () => {
  const actor = '123456789012345678';
  const guildId = '223456789012345678';
  const helper = '323456789012345678';
  const reviewer = '423456789012345678';
  const admin = '523456789012345678';
  const channelId = '623456789012345678';
  const role = (id, flags) => ({ id, permissions: new PermissionsBitField(flags) });
  const roles = new Map([
    [guildId, role(guildId, [P.ViewChannel])], [helper, role(helper, [P.SendMessages])],
    [reviewer, role(reviewer, [P.ReadMessageHistory])], [admin, role(admin, [P.Administrator])]
  ]);
  const guild = { id: guildId, ownerId: actor, roles: { everyone: roles.get(guildId), fetch: async () => roles },
    members: { async fetch() { return { user: { bot: false }, permissions: { has: () => false } }; } } };
  const channel = { guild, permissionOverwrites: { cache: new Map([
    [guildId, { type: 0, allow: 0n, deny: P.ViewChannel }],
    [helper, { type: 0, allow: P.ViewChannel, deny: P.SendMessages }],
    [reviewer, { type: 0, allow: P.SendMessages, deny: 0n }]
  ]) } };
  guild.channels = { fetch: async () => channel };
  const result = await twin.compare(guild, actor, { before: [helper], after: [helper, reviewer], channelId });
  assert.deepEqual(result.retained, ['ViewChannel']);
  assert.ok(result.granted.includes('SendMessages'));
  assert.ok(result.granted.includes('ReadMessageHistory'));
  const all = await twin.compare(guild, actor, { before: [], after: [admin], channelId });
  assert.ok(all.granted.includes('Administrator') && all.granted.includes('ViewChannel'));
  await assert.rejects(twin.compare(guild, actor, { before: [guildId], after: [] }), { status: 400 });
  await assert.rejects(twin.compare(guild, helper, { before: [], after: [] }), { status: 403 });
});

test('Server walkthrough detects locked role selectors, hidden staff channels and voice permission changes', async () => {
  const { ChannelType:C } = require('discord.js');
  const journey = require('../src/member-journey');
  const actor = '123456789012345678', id = '223456789012345678';
  const viewer = {id:actor,user:{bot:false}};
  const role = {id:'323456789012345678',name:'Member <script>',permissions:P.ViewChannel|P.ReadMessageHistory|P.Connect|P.Speak,editable:true};
  const roles = new Map([[id,{id,name:'everyone',permissions:P.ViewChannel}], [role.id,role]]);
  const guild = {id,ownerId:actor,roles:{everyone:roles.get(id),fetch:async()=>roles,cache:roles},
    members:{fetch:async()=>viewer}};
  function room(name,type,denied,allowed=0n,topic='') {
    return {id:name,guildId:id,type,name,topic,permissionsFor:m=>({has:()=>m===viewer && name!=='secret'}),
      permissionOverwrites:{cache:new Map([
        [id,{type:0,allow:0n,deny:denied}], [role.id,{type:0,allow:allowed,deny:0n}]
      ])}};
  }
  const channels = [
    room('selector',C.GuildText,P.ViewChannel, P.ViewChannel | P.SendMessages),
    room('talk',C.GuildVoice,P.Connect,P.Connect),
    room('stage',C.GuildStageVoice,0n),
    room('staff',C.GuildText,P.ViewChannel),
    room('secret',C.GuildText,0n),
    room('support',C.GuildText,0n,0n,'nexabot-web-support|1234'),
    room('private',C.GuildText,0n,0n,'nexabot-ticket|1234'),
    room('meta',C.GuildCategory,0n), {...room('outside',C.GuildText,0n),guildId:'foreign'}
  ];
  guild.channels={fetch:async()=>channels};
  const report = journey.inspect(guild,viewer,channels,[],[role]);
  assert.deepEqual(report.before,[2,0,0,0]);
  assert.deepEqual(report.after,[3,1,2,1]);
  assert.equal(report.rows.length,4);
  assert.equal(report.rows.find(r=>r.channel.id==='stage').b.state,'listen');
  const panel={channel_id:'selector',roles:[{roleId:role.id}],panel_type:'reaction'};
  const t=en=>en;
  const paths=journey.entryPaths(report.rows,[panel],{modules:{}},null,t);
  assert.match(journey.checkPaths(paths,[],[role],t).join(' '),/selector.*ViewChannel/);
  const updated=journey.inspect(guild,viewer,channels,[role],[role]);
  const open=journey.entryPaths(updated.rows,[panel],{modules:{}},null,t);
  assert.deepEqual(journey.checkPaths(open,[],[role],t),[]);
  const params=new URLSearchParams({after:role.id});
  const html=await journey.render(guild,{language:'hu',user:{id:actor}},params);
  assert.match(html,/Member &lt;script&gt;/);
  assert.doesNotMatch(html,/<script>|secret|private|outside|# support/);
  assert.match(html,/ViewChannel · @everyone csatornatiltás/);
  assert.equal(guild.roles.everyone.permissions,P.ViewChannel);
  assert.equal(role.permissions,P.ViewChannel|P.ReadMessageHistory|P.Connect|P.Speak);
  await assert.rejects(journey.render(guild,{user:{id:role.id}},params),{status:403});
  params.set('after','523456789012345678');
  await assert.rejects(journey.render(guild,{user:{id:actor}},params),{status:400});
  params.set('after',role.id);
  for(let n=0;n<25;n++)params.append('after',role.id);
  await assert.rejects(journey.render(guild,{user:{id:actor}},params),{status:400});
});
