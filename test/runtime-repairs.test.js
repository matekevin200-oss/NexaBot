'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const config=require('../src/config');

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
