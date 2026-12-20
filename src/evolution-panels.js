'use strict';
const {randomUUID}=require('node:crypto');
const core=require('./platform-core');
const {ticketPayload}=require('./platform-panels');
const {resolve,enabled}=require('./evolution-theme');

function kindOf(components) {
  const ids=[];
  const visit=items=>{
    for(const c of items||[]){
      if (c.customId||c.custom_id) ids.push(c.customId||c.custom_id);
      if (c.components) visit(c.components);
    }
  };
  visit(components);
  if(ids.includes('shift_start') && ids.includes('shift_end')) return 'shift';
  if(ids.some(id=>id==='application_open'||id.startsWith('tgf_start:'))) return 'application';
  if(ids.includes('game_voice:choose') || ids.includes('game_voice:public_choose')) return 'voice';
  if(ids.some(id=>id==='community_self_roles'||id.startsWith('community_role_toggle:'))) return 'role';
  if(ticketPayload({components})) return 'ticket';
  return null;
}
async function track(message,botId,updated=false) {
  if (!enabled() || !message?.guildId || !botId || message.author?.id!==botId || message.webhookId) return;
  const kind=kindOf(message.components);
  if(!['application','shift'].includes(kind))return;
  await core.query(`INSERT INTO nexa6_panel_refs(guild_id,channel_id,message_id,kind) VALUES($1,$2,$3,$4)
    ON CONFLICT(guild_id,channel_id,message_id) DO UPDATE SET updated_at=now() WHERE $5::boolean`,
    [message.guildId,message.channelId,message.id,kind,updated]);
}
async function forget(message) {
  if(!enabled() || !message.guildId || !message.id || message.author && !message.author.bot)return;
  await core.query('DELETE FROM nexa6_panel_refs WHERE guild_id=$1 AND channel_id=$2 AND message_id=$3',
    [message.guildId,message.channelId,message.id]);
}

// Reconcile from the registered panel identities, never by scanning user messages.
// Persist the desired state, so a process restart can't replay completed edits.
async function reconcile(settings,at=Date.now()) {
  const tests=Object.fromEntries(Object.entries(settings.tests||{}).map(([id,t])=>[id,t.accent]));
  const global=resolve(settings,at)?.accent || null;
  await core.query(`WITH desired AS (
    SELECT p.guild_id,p.channel_id,p.message_id,p.updated_at,coalesce($1::jsonb->>p.guild_id,$2::text) AS color
    FROM nexa6_panel_sources p
  )
  INSERT INTO nexa6_panel_jobs(guild_id,channel_id,message_id,desired)
  SELECT d.guild_id,d.channel_id,d.message_id,d.color FROM desired d
    LEFT JOIN nexa6_panel_jobs j USING(guild_id,channel_id,message_id)
    WHERE d.color IS DISTINCT FROM j.desired
      OR (d.color IS NOT NULL AND j.state='done' AND d.updated_at>j.updated_at)
  ON CONFLICT(guild_id,channel_id,message_id) DO UPDATE SET desired=excluded.desired,state='pending',
    lease=NULL,lease_until=NULL,last_error=NULL,updated_at=now()
    WHERE nexa6_panel_jobs.desired IS DISTINCT FROM excluded.desired OR nexa6_panel_jobs.state='done'`,[JSON.stringify(tests),global]);
  await core.query(`DELETE FROM nexa6_panel_jobs j WHERE NOT EXISTS (
    SELECT 1 FROM nexa6_panel_sources p WHERE p.guild_id=j.guild_id AND p.channel_id=j.channel_id
      AND p.message_id=j.message_id)`);
}
function payloadFor(message,job) {
  const components=JSON.parse(JSON.stringify(message.components||[]));
  const embeds=JSON.parse(JSON.stringify(message.embeds||[]));
  const expected=job.kind||'ticket';
  if (expected==='reaction'?components.length!==0:kindOf(components)!==expected) throw Error('not_panel');
  const containers=components.filter(c=>c.type===17 && kindOf([c])===expected);
  const targets=containers.length?containers:embeds.slice(0,1);
  if (!targets.length) throw Error('format');
  const prop=containers.length?'accent_color':'color';
  const original=job.original || {prop,values:targets.map(target=>target[prop]??null)};
  if(original.prop!==prop || original.values.length!==targets.length) throw Error('changed');
  let changed=false;
  for (const [i,target] of targets.entries()) {
    const next=job.desired?parseInt(job.desired.slice(1),16):original.values[i];
    if ((target[prop]??null)===next) continue;
    if(next===null) delete target[prop];else target[prop]=next;
    changed=true;
  }
  return {original,edit:changed?{...(containers.length?{components}:{embeds}),allowedMentions:{parse:[],repliedUser:false}}:null};
}
async function runOne(client) {
  const token=randomUUID();
  const job=(await core.query(`WITH claimed AS (
    SELECT guild_id,channel_id,message_id FROM nexa6_panel_jobs
      WHERE state='pending' OR (state='working' AND lease_until<now())
      ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE nexa6_panel_jobs j SET state='working',lease=$1,lease_until=now()+interval '2 minutes'
    FROM claimed c WHERE (j.guild_id,j.channel_id,j.message_id)=(c.guild_id,c.channel_id,c.message_id)
    RETURNING j.*, (SELECT p.kind FROM nexa6_panel_sources p WHERE p.guild_id=j.guild_id
      AND p.channel_id=j.channel_id AND p.message_id=j.message_id) AS kind`,[token])).rows[0];
  if (!job) return false;
  let failure=null;
  try {
    await require('./ticket-operations').withTicketLease('public-panel:'+job.guild_id+':'+job.channel_id,async()=>{
      if(!job.kind || (!job.desired && !job.original)) return;
      const guild=client.guilds.cache.get(job.guild_id);
      const channel=await guild?.channels.fetch(job.channel_id);
      if (channel?.guild?.id!==job.guild_id || !channel.isTextBased?.()) throw Error('channel');
      const message=await channel.messages.fetch({message:job.message_id,force:true});
      if(message?.id!==job.message_id || message.author?.id!==client.user.id || message.webhookId) throw Error('author');
      const {original,edit}=payloadFor(message,job);
      // Capture the original color before the API call, including after a lost response.
      const current=await core.query(`UPDATE nexa6_panel_jobs j SET original=$2
        WHERE lease=$1 AND EXISTS (SELECT 1 FROM nexa6_panel_sources p
          WHERE p.guild_id=j.guild_id AND p.channel_id=j.channel_id AND p.message_id=j.message_id)
        RETURNING message_id`,[token,JSON.stringify(original)]);
      if (current.rows.length && edit) await message.edit(edit);
    });
  } catch(error) {
    // The shared ticket lock can outlive a restarted worker's own job lease.
    // Wait for that lock instead of requiring a manual retry after a restart.
    if(error.status===409){
      await core.query(`UPDATE nexa6_panel_jobs SET lease_until=now()+interval '20 seconds',updated_at=now()
        WHERE lease=$1`,[token]);
      return true;
    }
    failure=[10003,10008,50001,50013].includes(Number(error.code)) ? 'discord_'+Number(error.code)
      : ['channel','author','not_panel','changed','format'].includes(error.message)?error.message:'unavailable';
  }
  if (!job.desired && ['discord_10003','discord_10008'].includes(failure)) failure=null;
  await core.query(`UPDATE nexa6_panel_jobs SET state=$2,last_error=$3,lease=NULL,lease_until=NULL,updated_at=now(),
    original=CASE WHEN desired IS NULL AND $2='done' THEN NULL ELSE original END
    WHERE lease=$1`,[token,failure?'failed':'done',failure]);
  return true;
}
async function sync(client,settings) {
  await reconcile(settings);
  for(let n=0;n<3 && await runOne(client);n++) { /* bounded, serial Discord requests */ }
}
module.exports={sync,reconcile,runOne,payloadFor,kindOf,track,forget};
