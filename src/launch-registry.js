'use strict';
const config=require('./config');
const core=require('./platform-core');
const {catalog,feature,games}=require('./launch-catalog');

const schema=`CREATE TABLE IF NOT EXISTS nexabot_launch_flags (
  feature text PRIMARY KEY, live boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 0,
  changed_at timestamptz, actor text
);
CREATE TABLE IF NOT EXISTS nexabot_launch_events (
  feature text NOT NULL, revision integer NOT NULL, live boolean NOT NULL, actor text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT NOW(), PRIMARY KEY(feature,revision)
);
CREATE TABLE IF NOT EXISTS nexabot_launch_rooms (
  guild_id text NOT NULL, feature text NOT NULL, body jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT NOW(), PRIMARY KEY(guild_id,feature)
);
CREATE INDEX IF NOT EXISTS nexabot_launch_expiry ON nexabot_launch_rooms(updated_at);`;
let setup;
let flags=new Map();
let readGeneration=0;
function enabled(id) {return flags.get(id)?.live===true;}
function community() {return games.some(g=>enabled(g.id));}
async function init() {
  if (!setup) setup=(async()=>{
    await core.query(schema);
    await core.query('INSERT INTO nexabot_launch_flags(feature) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING',[catalog.map(f=>f.id)]);
  })().catch(error=>{setup=null;throw error;});
  await setup;
}
function primary(actor) {
  if (!config.isBotOwner(actor)) core.fail(403,'Primary owner required.');
}
async function refresh() {
  const gen=++readGeneration;
  try {
    await init();
    const rows=(await core.query('SELECT feature,live,revision,changed_at FROM nexabot_launch_flags')).rows;
    if (gen===readGeneration) flags=new Map(rows.filter(x=>feature(x.feature)).map(x=>[x.feature,x]));
    return rows;
  } catch(e) {
    if (gen===readGeneration) flags.clear();
    throw e;
  }
}
async function board(actor) {
  primary(actor);
  const rows=await refresh();
  const events=(await core.query('SELECT * FROM nexabot_launch_events ORDER BY changed_at DESC LIMIT 20')).rows;
  return {rows,events};
}
// Lock the flag in the same transaction as the gameplay mutation. A withdrawal
// waits for accepted writes, and stale forms cannot cross a release boundary.
async function guard(q,id,revision) {
  const row=(await q('SELECT live,revision FROM nexabot_launch_flags WHERE feature=$1 FOR SHARE',[id])).rows[0];
  if (!row?.live) core.fail(404,'Unavailable');
  if (revision!=null && row.revision!==revision) core.fail(409,'Stale form');
  return row.revision;
}
async function set(actor,id,live,revision,confirm,active) {
  primary(actor);
  if (!feature(id) || typeof live!=='boolean'|| !Number.isSafeInteger(revision)|| revision<0 ||
      confirm!==(live?'PUBLISH ':'HIDE ')+feature(id).name) core.fail(400,'Confirmation required.');
  if (require('./next-power').isPaused()) core.fail(503,'Paused');
  await init();
  const row=await config.dbTransaction(async q=>{
    primary(actor);
    if (!active()) core.fail(401,'Expired session.');
    const next=(await q(`UPDATE nexabot_launch_flags SET live=$2,revision=revision+1,changed_at=NOW(),actor=$3
      WHERE feature=$1 AND revision=$4 AND live<>$2 RETURNING feature,revision,live,changed_at`,[id,live,actor,revision])).rows[0];
    if (!next) core.fail(409,'Stale form');
    await q('INSERT INTO nexabot_launch_events(feature,revision,live,actor) VALUES($1,$2,$3,$4)',[id,next.revision,live,actor]);
    if (!active()) core.fail(401,'Expired session.');
    return next;
  });
  ++readGeneration;
  if ((flags.get(id)?.revision??-1)<row.revision) flags.set(id,row);
  return row;
}
let started=false;
async function start(client) {
  if (started) return;
  started=true;
  const sync=async()=>{
    try {
      await refresh();
      if (client.nexaCommandsReady) {await require('./orbit-service').sync();await require('./launch-discord').sync(client);}
    } catch {console.warn('[Launch] Release status or Discord sync unavailable');}
  };
  await sync();
  console.log(`NEXA Launch • active modules ${catalog.filter(f=>enabled(f.id)).length}/${catalog.length}`);
  setInterval(sync,30000).unref();
  const prune=async()=>{
    try {
      await core.query("DELETE FROM nexabot_launch_rooms WHERE updated_at < NOW()-INTERVAL '90 days'");
      // Retention also applies while a previously published expedition is withdrawn.
      if (!enabled('orbit') && flags.get('orbit')?.revision>0) await require('./orbit').store.prune();
    } catch {console.warn('[Launch] Room cleanup will retry');}
  };
  void prune();
  setInterval(prune,3600000).unref();
}
module.exports={enabled,community,init,board,refresh,set,guard,start,schema};
