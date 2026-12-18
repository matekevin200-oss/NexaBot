'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const config=require('../src/config');
const monthly=require('../src/monthly-report');

test('monthly report uses UTC months, including leap day and the year boundary',()=>{
  assert.deepEqual(monthly.period(new Date('2027-01-01Z')),{start:'2026-12-01',end:'2026-12-31'});
  assert.deepEqual(monthly.period(new Date('2024-03-01Z')),{start:'2024-02-01',end:'2024-02-29'});
});

test('owner-only monthly recap, Budapest schedule, scoped counts, preferences and overlapping workers',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  t.mock.method(config,'dbQuery',(sql,args)=>db.query(sql,args));
  await db.exec(`SET TIME ZONE 'America/New_York';
    CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY,guild_id TEXT,created_at TIMESTAMPTZ,first_response_at TIMESTAMPTZ);
    CREATE TABLE nexabot_activity_counts(guild_id TEXT,day DATE,event TEXT,count BIGINT);
    INSERT INTO nexabot_tickets(guild_id,created_at,first_response_at) VALUES
      ('111','2026-12-31 23:50+00','2027-01-01 00:01+00'),('222','2026-12-01 00:30+00',NULL);
    INSERT INTO nexabot_activity_counts VALUES ('111','2026-12-31','message',60),('111','2026-12-01','message',15),
      ('111','2026-11-30','message',50),('111','2027-01-01','message',101),('222','2026-12-01','message',999),
      ('111','2026-12-14','join',6),('111','2026-12-30','leave',3);`);
  await db.exec(require('../src/next-schema'));
  await db.exec(require('../src/next-schema'));
  const calls=[];
  function make(id,failCode) {
    return {id,name:'**Guild**',ownerId:'owner'+id,available:true,
      async fetchOwner(){
        const owner=this.ownerId;
        return {id:owner,user:{bot:false},async send(msg){
          calls.push({owner,msg});
          if (failCode) throw Object.assign(new Error('blocked'),{code:failCode});
        }};
      }};
  }
  const a=make('111'), b=make('222',50007), muted=make('333'), stale=make('444'), other=make('555');
  const cache=new Map([a,b,muted,stale,other].map(g=>[g.id,g]));
  const client={isReady:()=>true,guilds:{cache,fetch:async opts=>{
    assert.equal(opts.force,true);
    return opts.guild===stale.id ? {...stale,ownerId:'changed'} : cache.get(opts.guild);
  }}};
  const run=ts=>monthly.tick(client,new Date(ts+'Z'));
  await run('2026-12-15T10:00');
  assert.equal(calls.length,0);
  await assert.rejects(monthly.changePreference(muted,'another','no'),{status:403});
  await monthly.changePreference(muted,muted.ownerId,'no');
  await run('2027-01-01T07:59');
  assert.equal(calls.length,0);
  await Promise.all([run('2027-01-01T08:00'),run('2027-01-01T08:00')]);
  await run('2027-01-14T05:30');
  assert.deepEqual(calls.map(c=>c.owner).sort(),['owner111','owner222','owner555']);
  const dm=calls.find(c=>c.owner==='owner111').msg;
  assert.equal(dm.enforceNonce,true);
  assert.deepEqual(dm.allowedMentions.parse,[]);
  const embed=dm.embeds[0].toJSON();
  assert.match(embed.description,/2026-12-01.*2026-12-31/);
  assert.deepEqual(embed.fields.slice(0,3).map(f=>f.value),['75','6 / 3 (+3)','1']);
  assert.match(embed.fields[3].value,/11 min/);
  assert.match(embed.fields[4].value,/60 messages/);
  assert.match(embed.fields[5].value,/\+50%/);
  assert.doesNotMatch(JSON.stringify(embed),/999|101/);
  assert.equal((await db.query("SELECT status FROM nexabot_monthly_reports WHERE guild_id='222'")).rows[0].status,'blocked');
  const session={user:{id:muted.ownerId},csrf:'secret',language:'hu'};
  assert.match(await monthly.card(muted,session,String),/Kikapcsolva/);
  assert.doesNotMatch(await monthly.card(a,session,String),/secret|<form/);
  await monthly.changePreference(muted,muted.ownerId,'yes');
  await run('2027-05-01T06:59');
  assert.equal(calls.length,3);
  await run('2027-05-01T07:00');
  assert.equal(calls.length,7);
  assert.equal(calls.at(-1).msg.embeds[0].toJSON().title.slice(0,7),'2027-04');
});

test('weekday suggestion compares four complete weeks and needs a repeated peak',()=>{
  const rows=Array.from({length:28},(_,i)=>({event:'message',day:'2026-12-'+String(i+1).padStart(2,'0'),count:i%7===0?10:4}));
  rows.push({event:'message',day:'2026-12-29',count:10000},{event:'join',day:'2026-12-04',count:20000});
  const result=monthly.weekdayPattern(rows,'2026-12-28');
  assert.equal(result.top,1);
  assert.equal(result.max,40);
  assert.equal(monthly.weekdayPattern(rows.slice(0,7),'2026-12-28').top,null);
  assert.equal(monthly.weekdayPattern([], '2026-12-28').top,null);
});
