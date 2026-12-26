'use strict';
const { randomInt, randomBytes } = require('node:crypto');

const SCHEMA = `CREATE TABLE IF NOT EXISTS nexabot_arena (
  guild_id text NOT NULL, channel_id text NOT NULL, id text NOT NULL,
  message_id text, revision integer NOT NULL DEFAULT 0,
  data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_arena_current ON nexabot_arena(guild_id,channel_id)
  WHERE data->>'phase' IN ('open','live');`;

class ArenaError extends Error {
  constructor(hu,en) { super(en); this.hu=hu; }
}
const fail=(hu,en)=>{throw new ArenaError(hu,en);};
const stale=()=>fail('Közben változott a verseny. Nyisd meg újra a panelt.','The tournament changed. Open the panel again.');
const clean=(value,max=36)=>Array.from(String(value||'').replace(/[\p{Cc}\p{Bidi_Control}]/gu,' ').replace(/\s+/g,' ').trim()).slice(0,max).join('');
const phaseText=(s,hu)=>({
  open:hu?'Nevezés':'Registration',live:hu?'Folyamatban':'Live',
  done:hu?'Végeredmény':'Final results',cancelled:hu?'Visszavonva':'Cancelled'
})[s.phase];
function create(title,size,limit,hu=true) {
  title=clean(title,60);
  if (!title || /@|https?:\/\/|discord\.gg\/|<[#:/]/iu.test(title)) fail('Adj meg egy rövid nevet link és említés nélkül.','Enter a short title without URLs or mentions.');
  if (![1,2,3,5].includes(size)) fail('Válassz csapatméretet.','Choose a team size.');
  limit=limit ?? Math.floor(32/size)*size;
  if (!Number.isInteger(limit) || limit>32 || limit<size*2 || limit%size)
    fail(`A létszám ${size*2}–32 fő lehet, teljes csapatokra osztva.`,'Use 2 or more complete teams, up to 32 players.');
  return {title,size,limit,hu,phase:'open',players:[],reserves:[],teams:[],rounds:[]};
}
function staff(actor) {
  if (!actor.staff) fail('Ehhez szerverkezelési vagy eseménykezelési jog kell.','Manage Server or Manage Events is required.');
}
function roundName(s,index,hu) {
  const count=s.rounds.length-index;
  if(count===1)return hu?'Döntő':'Final';
  if(count===2)return hu?'Elődöntő':'Semifinals';
  if(count===3)return hu?'Negyeddöntő':'Quarterfinals';
  return hu?`${index+1}. forduló`:`Round ${index+1}`;
}
const matches=s=>s.rounds.flat();
const ready=m=>m && m.a!=null && m.b!=null && m.win==null;
const disputed=m=>m.reports.a!=null && m.reports.b!=null && m.reports.a!==m.reports.b;
const teamOf=(s,user)=>s.teams.findIndex(team=>team.includes(user));
function winner(s){return s.rounds.at(-1)?.[0].win;}
function draw(s,rand) {
  const ids=s.players.map(p=>p.id);
  if(ids.length<s.size*2 || ids.length%s.size) {
    const n=Math.max(s.size*2-ids.length, (s.size-ids.length%s.size)%s.size);
    fail(`Még ${n} nevező kell a teljes csapatokhoz.`,`Need ${n} more players for complete teams.`);
  }
  for(let i=ids.length-1;i>0;i--) {
    const j=rand(i+1);
    [ids[i],ids[j]]=[ids[j],ids[i]];
  }
  while(ids.length)s.teams.push(ids.splice(0,s.size));
  const width=2**Math.ceil(Math.log2(s.teams.length));
  let id=0;
  for(let n=width/2;n>=1;n/=2) {
    s.rounds.push(Array.from({length:n},(_,i)=>({id:++id,a:null,b:null,win:null,reports:{},slot:i})));
  }
  s.phase='live';
  // Spread first-round byes across the bracket. No later match can have two byes.
  const first=s.rounds[0], byes=width-s.teams.length;
  let next=first.length;
  for (const [i,m] of first.entries()) {
    m.a=i;
    if(Math.floor((i+1)*byes/first.length)>Math.floor(i*byes/first.length)) advance(s,m,i,'bye');
    else m.b=next++;
  }
}
function advance(s,m,team,via) {
  m.win=team;
  m.via=via;
  const r=s.rounds.findIndex(row=>row.includes(m));
  if (r===s.rounds.length-1) { s.phase='done'; return; }
  const parent=s.rounds[r+1][Math.floor(m.slot/2)];
  parent[m.slot%2?'b':'a']=team;
}
function step(before,actor,action,rand=randomInt) {
  const s=structuredClone(before);
  const {kind}=action;
  if (!['live','open'].includes(s.phase)) stale();
  if (kind==='cancel') {staff(actor);s.phase='cancelled';return s;}
  if (s.phase==='open') {
    if (kind==='start') {staff(actor);draw(s,rand);return s;}
    const inside=[...s.players,...s.reserves].some(p=>p.id===actor.id);
    if (kind==='join') {
      if(inside)fail('Már szerepelsz a listán.','You are already listed.');
      if(s.reserves.length>=8)fail('A várólista is betelt.','The waitlist is full.');
      const list=s.players.length<s.limit?s.players:s.reserves;
      list.push({id:actor.id,name:clean(actor.name)||'Player'});
    } else if (kind==='leave') {
      if(!inside)fail('Nem vagy a listán.','You are not registered.');
      s.players=s.players.filter(p=>p.id!==actor.id);
      s.reserves=s.reserves.filter(p=>p.id!==actor.id);
      if(s.players.length<s.limit && s.reserves.length)s.players.push(s.reserves.shift());
    } else stale();
    return s;
  }
  const m=matches(s).find(match=>match.id===action.match);
  if (!ready(m) || ![m.a,m.b].includes(action.winner)) stale();
  if (kind==='decide') {
    staff(actor);
    advance(s,m,action.winner,'staff');
  } else if (kind==='report') {
    const team=teamOf(s,actor.id);
    const side=m.a===team?'a':m.b===team?'b':null;
    if (!side)fail('Csak saját meccsen jelenthetsz eredményt.','Only participants can report their match.');
    if (m.reports[side]!=null)fail('A csapatod már leadta az eredményt.','Your side already reported.');
    m.reports[side]=action.winner;
    if (m.reports.a===m.reports.b)advance(s,m,action.winner,'agreed');
  } else stale();
  return s;
}

function repository(query) {
  let installed;
  async function sql(statement,args=[]) {
    const res=await query(statement,args);
    if (!res)fail('Az Aréna adatbázisa nem elérhető.','Arena storage is unavailable.');
    return res;
  }
  async function init() {
    installed??=sql(SCHEMA).catch(err=>{installed=null;throw err;});
    await installed;
  }
  async function cleanup() {
    await init();
    await sql(`DELETE FROM nexabot_arena WHERE updated_at < now()-interval '30 days'
      OR (message_id IS NULL AND updated_at < now()-interval '5 minutes')`);
  }
  async function get(guild,id) {
    await init();
    return (await sql(`SELECT * FROM nexabot_arena WHERE guild_id=$1 AND id=$2 AND message_id IS NOT NULL`,[guild,id])).rows[0];
  }
  async function current(guild,channel) {
    await init();
    return (await sql(`SELECT * FROM nexabot_arena WHERE guild_id=$1 AND channel_id=$2 AND message_id IS NOT NULL
      ORDER BY updated_at DESC LIMIT 1`,[guild,channel])).rows[0];
  }
  async function publish(guild,channel,data,send) {
    await init();
    const id=randomBytes(8).toString('hex');
    const row=(await sql(`INSERT INTO nexabot_arena(guild_id,channel_id,id,data)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *`,[guild,channel,id,JSON.stringify(data)])).rows[0];
    if (!row)fail('Ebben a csatornában már van verseny. A /arena paranccsal eléred.','This channel has a tournament. Open it with /arena.');
    let msg;
    try {
      msg=await send(row);
      const active=await sql(`UPDATE nexabot_arena SET message_id=$3 WHERE guild_id=$1 AND id=$2 RETURNING *`,[guild,id,msg.id]);
      if(!active.rows[0])stale();
      return active.rows[0];
    } catch (e) {
      // Only remove an unbound reservation and the new message we just created.
      const removed=await sql('DELETE FROM nexabot_arena WHERE guild_id=$1 AND id=$2 AND message_id IS NULL RETURNING id',[guild,id]);
      if (removed.rows.length && msg) await msg.delete().catch(()=>{});
      throw e;
    }
  }
  async function update(row,actor,action) {
    const data=step(row.data,actor,action);
    const result=await sql(`UPDATE nexabot_arena SET data=$5,revision=revision+1,updated_at=now()
      WHERE guild_id=$1 AND id=$2 AND channel_id=$3 AND revision=$4 AND message_id IS NOT NULL RETURNING *`,
      [row.guild_id,row.id,row.channel_id,row.revision,JSON.stringify(data)]);
    if (!result.rows.length)stale();
    return result.rows[0];
  }
  async function attach(row,message) {
    const result=await sql(`UPDATE nexabot_arena SET message_id=$4,revision=revision+1
      WHERE guild_id=$1 AND id=$2 AND message_id=$3 AND revision=$5 RETURNING *`,
      [row.guild_id,row.id,row.message_id,message.id,row.revision]);
    if(!result.rows.length){await message.delete().catch(()=>{});stale();}
    return result.rows[0];
  }
  return {init,cleanup,get,current,publish,update,attach};
}
const store=repository((...args)=>require('./config').dbQuery(...args));
module.exports={SCHEMA,ArenaError,create,step,staff,stale,roundName,matches,ready,disputed,teamOf,winner,phaseText,store,repository};
