'use strict';
const {randomBytes,createHash}=require('node:crypto');
const rules=require('./orbit-rules');
const {check,dayMs}=rules;
const schema=`CREATE TABLE IF NOT EXISTS nexabot_orbit_runs (
  id text PRIMARY KEY, host text NOT NULL, partner text, data jsonb NOT NULL,
  ends bigint NOT NULL, closed bigint, invite text UNIQUE, expires bigint, pending text, request_id text
);
CREATE TABLE IF NOT EXISTS nexabot_orbit_slots (
  guild_id text PRIMARY KEY, run text NOT NULL REFERENCES nexabot_orbit_runs(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS nexabot_orbit_pilots (
  run text NOT NULL REFERENCES nexabot_orbit_runs(id) ON DELETE CASCADE,
  guild_id text NOT NULL, user_id text NOT NULL, data jsonb NOT NULL, PRIMARY KEY(run,user_id)
);
CREATE INDEX IF NOT EXISTS nexabot_orbit_history ON nexabot_orbit_pilots(guild_id,user_id);
CREATE INDEX IF NOT EXISTS nexabot_orbit_expiry ON nexabot_orbit_runs(ends);`;
const opaque=()=>randomBytes(12).toString('hex');
const digest=code=>createHash('sha256').update(code).digest('hex');
const valid=id=>typeof id==='string' && /^[1-9]\d{15,21}$/.test(id);

function repository(query,transaction,clock=Date.now) {
  let setup;
  async function init() {
    if (!setup) setup=query(schema).catch(e=>{setup=null;throw e;});
    await setup;
  }
  async function current(q,gid,now,lock=false) {
    const row=(await q(`SELECT r.* FROM nexabot_orbit_slots s JOIN nexabot_orbit_runs r ON r.id=s.run
      WHERE s.guild_id=$1 AND r.closed IS NULL AND r.ends>$2`+(lock?' FOR UPDATE OF r':''),[gid,now])).rows[0];
    if (row && gid!==row.host && (row.partner!==gid || row.data.detached)) return null;
    return row;
  }
  async function reserve(q,gid,id,now) {
    await q(`DELETE FROM nexabot_orbit_slots s USING nexabot_orbit_runs r WHERE s.run=r.id AND s.guild_id=$1
      AND (r.closed IS NOT NULL OR r.ends<=$2)`,[gid,now]);
    const result=await q('INSERT INTO nexabot_orbit_slots(guild_id,run) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING run',[gid,id]);
    check(result.rows.length,'occupied');
  }
  async function pilot(q,id,uid) {
    return (await q('SELECT guild_id,data FROM nexabot_orbit_pilots WHERE run=$1 AND user_id=$2',[id,uid])).rows[0];
  }
  async function count(q,r) {
    const a=await q(`SELECT count(*)::int AS total,
      count(*) FILTER(WHERE data->>'vote'='solar' AND (data->>'sector')::int=$2)::int AS solar,
      count(*) FILTER(WHERE data->>'vote'='lunar' AND (data->>'sector')::int=$2)::int AS lunar
      FROM nexabot_orbit_pilots WHERE run=$1 AND (data->>'active')::boolean`,[r.id,r.data.log.length]);
    return a.rows[0];
  }
  async function save(q,r) {
    await q(`UPDATE nexabot_orbit_runs SET data=$2,partner=$3,closed=$4,invite=$5,expires=$6,pending=$7,request_id=$8 WHERE id=$1`,
      [r.id,JSON.stringify(r.data),r.partner,r.data.closed||null,r.invite,r.expires,r.pending,r.request_id]);
    if (r.data.closed) await q('DELETE FROM nexabot_orbit_slots WHERE run=$1',[r.id]);
  }
  function cancel(r) {
    r.invite=r.expires=r.pending=r.request_id=null;
  }
  async function changeEnd(q,r,gid,now) {
    const s=r.data;
    if (gid!==r.host) {
      s.detached={at:now,points:s.points,worlds:s.log.length,guild:gid};
      await q('DELETE FROM nexabot_orbit_slots WHERE guild_id=$1 AND run=$2',[gid,r.id]);
      await q(`UPDATE nexabot_orbit_pilots SET data=data||'{"active":false,"tracking":false}'::jsonb
        WHERE run=$1 AND guild_id=$2`,[r.id,gid]);
    } else {
      s.closed=now;s.reason='stopped';cancel(r);
    }
    await save(q,r);
  }
  async function change({gid,uid,manager},action,input={}) {
    check(valid(gid)&&valid(uid));
    if (!['join','leave','track','signal','vote','credit'].includes(action)) check(manager===true,'manager');
    await init();
    return transaction(async q=>{
      const now=clock();
      if (action==='create') {
        const s=rules.launch(input,now),id=opaque();
        await q('INSERT INTO nexabot_orbit_runs(id,host,data,ends) VALUES($1,$2,$3,$4)',[id,gid,JSON.stringify(s),s.end]);
        await reserve(q,gid,id,now);
        return {id};
      }
      if (action==='request') {
        check(!await current(q,gid,now),'occupied');
        check(/^[0-9a-f]{24}$/.test(input.code),'invite');
        const r=(await q(`SELECT * FROM nexabot_orbit_runs WHERE invite=$1 AND closed IS NULL AND ends>$2
          AND expires>$2 AND host<>$3 AND partner IS NULL FOR UPDATE`,[digest(input.code),now,gid])).rows[0];
        check(r,'invite');
        await q('UPDATE nexabot_orbit_runs SET invite=NULL,pending=$2,request_id=$3 WHERE id=$1',[r.id,gid,opaque()]);
        return {requested:true};
      }
      // A voyage row serializes all gains and threshold ballots across both servers.
      const r=await current(q,gid,now,true);
      check(r && r.id===input.id,'stale');
      const s=r.data,guest=gid!==r.host;
      if (action==='invite') {
        check(!guest&&!r.partner,'host');
        const code=opaque();
        cancel(r);
        r.invite=digest(code);r.expires=now+600000;
        await save(q,r);
        return {code};
      }
      if (action==='accept'||action==='cancel') {
        check(!guest&&!r.partner,'host');
        if (action==='accept') {
          check(r.pending && r.request_id===input.request && +r.expires>now && r.pending===input.guild,'stale');
          await reserve(q,r.pending,r.id,now);
          r.partner=r.pending;
        }
        cancel(r);
        await save(q,r);
        return {};
      }
      if (action==='end') {
        await changeEnd(q,r,gid,now);
        return {};
      }
      const existing=await pilot(q,r.id,uid);
      check(!existing || existing.guild_id===gid,'other');
      const p=existing?.data||rules.pilot();
      if (action!=='join') check(existing && p.active,'join');
      let result={};
      if (action==='join') p.active=true;
      else if (action==='leave') {p.active=false;p.tracking=false;p.vote='';}
      else if (action==='track') {check(typeof input.enabled==='boolean');p.tracking=input.enabled;}
      else if (action==='vote') rules.vote(s,p,input.sector,input.route);
      else if (action==='signal'||action==='credit') {
        const key=action==='signal'?'signal':input.key;
        check(action==='signal'||key!=='signal');
        const votes=s.points+8>=rules.threshold(s.goal,s.log.length+1)?await count(q,r):{};
        result=rules.earn(s,p,key,now,guest,votes);
        await save(q,r);
      } else check(false);
      await q(`INSERT INTO nexabot_orbit_pilots(run,guild_id,user_id,data) VALUES($1,$2,$3,$4)
        ON CONFLICT(run,user_id) DO UPDATE SET data=excluded.data`,[r.id,gid,uid,JSON.stringify(p)]);
      return result;
    });
  }
  async function view({gid,uid,manager}) {
    check(valid(gid)&&valid(uid));
    await init();
    return transaction(async q=>{
      const now=clock();
      // Use one coherent snapshot without blocking contributors while the map is open.
      await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const r=await current(q,gid,now);
      const archive=(await q(`SELECT r.id,r.data AS s,p.data AS mine FROM nexabot_orbit_runs r
          LEFT JOIN nexabot_orbit_pilots p ON p.run=r.id AND p.user_id=$2 AND p.guild_id=$1
          WHERE (r.host=$1 OR r.partner=$1) AND (r.closed IS NOT NULL OR r.ends<=$3 OR (r.partner=$1 AND r.data?'detached'))
          AND (CASE WHEN r.partner=$1 THEN (r.data->'detached'->>'at')::bigint END IS NULL OR
            (r.data->'detached'->>'at')::bigint>$4) AND COALESCE(r.closed,r.ends)>$4
          ORDER BY COALESCE(CASE WHEN r.partner=$1 THEN (r.data->'detached'->>'at')::bigint END,r.closed,r.ends) DESC LIMIT 6`,[gid,uid,now,now-30*dayMs])).rows.map(({id,s,mine})=>{
        const left=s.detached && s.detached.guild===gid;
        return {id,title:s.title,started:s.started,log:left?s.log.slice(0,s.detached.worlds):s.log,end:left?s.detached.at:s.closed||s.end,reason:left?'left':s.reason||'timeout',
          points:left?s.detached.points:s.points,goal:s.goal,worlds:left?s.detached.worlds:s.log.length,
          score:mine?.score||0,badges:rules.badges(mine,!left&&s.reason==='win')};
      });
      if (!r) return {archive,run:null};
      const {total,solar,lunar}=await count(q,r);
      const entry=await pilot(q,r.id,uid);
      const p=entry?.guild_id===gid?entry.data:null;
      const run=rules.snapshot(r.data,p,{solar,lunar},total,now);
      run.id=r.id;
      run.other=!!entry && !p;
      run.host=gid===r.host;
      run.ally=r.partner && !r.data.detached?(run.host?r.partner:r.host):null;
      run.detached=!!r.data.detached;
      if (manager && run.host && r.invite && +r.expires>now) run.inviteUntil=Number(r.expires);
      if (manager && run.host && r.pending && +r.expires>now) run.request={guild:r.pending,id:r.request_id};
      return {archive,run};
    });
  }
  async function withdraw(gid,uid) {
    await init();
    return transaction(async q=>{
      const r=await current(q,gid,clock(),true);
      if (!r) return;
      if (!uid) {
        await changeEnd(q,r,gid,clock());
        return;
      }
      await q(`UPDATE nexabot_orbit_pilots SET data=data||'{"active":false,"tracking":false,"vote":""}'::jsonb
        WHERE run=$1 AND guild_id=$2 AND user_id=$3`,[r.id,gid,uid]);
    });
  }
  async function tracking() {
    await init();
    return (await query(`SELECT p.guild_id,p.user_id,p.run FROM nexabot_orbit_pilots p
      JOIN nexabot_orbit_slots s ON s.run=p.run AND s.guild_id=p.guild_id
      JOIN nexabot_orbit_runs r ON r.id=p.run WHERE r.ends>$1 AND r.closed IS NULL AND (p.data->>'tracking')::boolean`,[clock()])).rows;
  }
  async function prune() {
    await init();
    const now=clock();
    await query('DELETE FROM nexabot_orbit_runs WHERE COALESCE(closed,ends)<=$1',[now-30*dayMs]);
    await query('UPDATE nexabot_orbit_runs SET pending=NULL,invite=NULL,expires=NULL,request_id=NULL WHERE expires <=$1',[now]);
  }
  return {init,change,view,tracking,prune,withdraw};
}
const store=repository(require('./platform-core').query,require('./config').dbTransaction);
module.exports={repository,store,schema};
