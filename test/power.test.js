'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {once}=require('node:events');
const {PGlite}=require('@electric-sql/pglite');

test('Persistent owner-only master switch pauses HTTP operations and can be reopened after a restart',async(t)=>{
  const db=new PGlite(),actor='123456789012345678',key='test-key-long-enough-for-a-fixture';
  process.env.BOT_OWNER_ID=actor;
  process.env.SESSION_SECRET=key;
  process.env.DATABASE_URL='postgres://fixture/power';
  const config=require('../src/config');
  const power=require('../src/next-power');
  const {startDashboardServer}=require('../src/dashboard');
  t.after(()=>db.close());
  t.mock.method(config,'dbQuery',async(sql,args)=>{
    const rows=await db.query(sql,args);
    return {...rows,rowCount:rows.rows.length||rows.affectedRows};
  });
  await db.exec(`
    CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY);
    CREATE TABLE nexabot_audit_logs(id BIGSERIAL PRIMARY KEY,action TEXT,actor_id TEXT,metadata JSONB);
  `);
  await db.exec(require('../src/next-schema'));
  await power.refresh();
  await assert.rejects(power.set('223456789012345678',true),{status:403});
  const credential=power.issue(actor,'hu',key);
  const claims=power.authenticate(credential,key);
  const authenticated={cookie:power.COOKIE+'='+credential};
  assert.ok(claims.csrf);
  assert.equal(power.authenticate(credential,key+'bad'),null);
  assert.equal(power.authenticate(credential,key,Date.now()+13*60*60*1000),null);
  const notifications=[];
  const dashboard=startDashboardServer({isReady:()=>!power.isPaused(),guilds:{cache:new Map()}},0,{
    healthProvider:()=>({healthy:true,status:power.isPaused()?'paused':'online'}),
    onPowerChanged:()=>notifications.push(power.isPaused())
  });
  t.after(()=>new Promise(resolve=>dashboard.close(resolve)));
  await once(dashboard,'listening');
  const site='http://127.0.0.1:'+dashboard.address().port;
  const control=site+power.PATH;
  const unauthenticated=await fetch(control,{redirect:'manual'});
  assert.equal(unauthenticated.status,302);
  assert.match(unauthenticated.headers.get('location'),/\/login\?returnTo=/);
  const before=await fetch(control,{headers:authenticated});
  assert.equal(before.status,200);
  assert.match(await before.text(),/NEXA és a védelem kikapcsolása/);
  const toggle=(paused,csrf)=>fetch(control,{method:'POST',headers:authenticated,body:new URLSearchParams({paused,csrf}),redirect:'manual'});
  assert.equal((await toggle('yes','wrong')).status,403);
  assert.equal(power.isPaused(),false);
  assert.equal((await toggle('yes',claims.csrf)).status,303);
  assert.equal((await power.refresh()).paused,true);
  assert.equal((await fetch(site+'/owner/global',{method:'POST'})).status,503);
  assert.equal((await fetch(site+'/workflows')).status,503);
  assert.deepEqual(await (await fetch(site+'/health')).json(),{healthy:true,status:'paused'});
  const during=await fetch(control,{headers:authenticated});
  assert.match(await during.text(),/NEXA visszakapcsolása/);
  assert.equal((await toggle('yes',claims.csrf)).status,303);
  assert.equal((await toggle('no',claims.csrf)).status,303);
  assert.equal((await power.refresh()).paused,false);
  assert.deepEqual(notifications,[true,false]);
  assert.deepEqual((await db.query('SELECT metadata FROM nexabot_audit_logs ORDER BY id')).rows.map(row=>row.metadata.paused),[true,false]);
});
