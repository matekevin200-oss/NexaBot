'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const config=require('../src/config');
const {BELV_GUILD_ID}=require('../src/constants');

test('BELV scheduler finds unique unpublished prior weeks in calendar order',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  t.mock.method(config,'isPersistentStore',()=>true);
  t.mock.method(config,'dbQuery',(s,p)=>db.query(s,p));
  const jobs=require('../src/belv-activity');
  await jobs.ensureSchema();
  await db.exec(`INSERT INTO nexabot_belv_activity_shifts(guild_id,user_id,started_at)
      VALUES('a','1','2026-03-08T23:10:00Z'),('a','2','2026-03-15T23:30:00Z');
    INSERT INTO nexabot_belv_activity_adjustments(guild_id,week_start,user_id,reason,created_by)
      VALUES('a','2026-03-09','1','test','3'),('a','2026-03-02','1','test','3'),
            ('a','2026-03-23','1','test','3'),('b','2026-01-05','1','test','3');
    INSERT INTO nexabot_belv_activity_summaries(guild_id,week_start,kind,message_id)
      VALUES('a','2026-03-16','final','4'),('a','2026-03-09','preview','5')`);
  assert.deepEqual(await jobs.pendingWeeks('a','2026-03-23'),[{week_start:'2026-03-02'},{week_start:'2026-03-09'}]);
});

test('MDT skips stale targets and rooms, applies only configured grants and reports partial sync',async t=>{
  const actor='123456789012345679';
  t.mock.method(config,'isPersistentStore',()=>true);
  t.mock.method(config,'isBotOwner',id=>id===actor);
  t.mock.method(config,'getBotOwnerId',()=>actor);
  const changes=[], saved=[];
  t.mock.method(config,'dbQuery',async(sql,args)=>{
    if (sql.startsWith('INSERT INTO nexabot_mdt_discord')) saved.push(structuredClone(args[1]));
    return {rowCount:1,rows:[]};
  });
  const mdt=require('../src/belv-mdt');
  t.mock.method(mdt,'syncMdtGuildCommand',async()=>{});
  t.mock.method(mdt,'requireBelvGuild',async()=>{});
  t.mock.method(mdt,'getSettings',async()=>({enabled:true,members:['missing','removed','ok'].map(discordId=>({discordId})),
    channelIds:{case:'gone',person:'valid'},discordChannelIds:{hub:'absent',help:'no-help'}}));
  const {syncMdtDiscord,hubPayload}=require('../src/mdt-discord');
  const guild={id:BELV_GUILD_ID,channels:{cache:new Map(),fetch:async()=>{}},
    members:{cache:new Map([['ok',{}],['removed',{}]]),me:{permissions:{has:()=>true}},
      fetch:async()=>{throw Object.assign(new Error('Unknown member'),{code:10007});}}};
  const channel={guild,id:'valid',isTextBased:()=>true,permissionsFor:()=>({has:()=>true}),
    permissionOverwrites:{cache:new Map(),async edit(id,permissions){
      if (id==='removed') throw Object.assign(new Error('Unknown overwrite'),{code:10009});
      changes.push([id,permissions]);
    }}};
  guild.channels.cache.set(channel.id,channel);
  assert.match(hubPayload(guild,{}).embeds[0].toJSON().title,/BELV/);
  const result=await syncMdtDiscord(guild,actor);
  assert.equal(result.missingChannels,3);
  assert.equal(result.missingTargets,2);
  assert.match(result.warning,/részben/);
  assert.deepEqual(changes,[['ok',{ViewChannel:true,ReadMessageHistory:true}]]);
  assert.deepEqual(saved.at(-1).overwrites.map(item=>item.targetId),['ok']);
  await assert.rejects(syncMdtDiscord(guild,'different'),{status:403});
  channel.permissionOverwrites.edit=async()=>{throw Object.assign(new Error('Permission denied'),{status:403,code:50013});};
  await assert.rejects(syncMdtDiscord(guild,actor),/Permission denied/);
});
