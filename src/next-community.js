const {PermissionFlagsBits:P,GuildScheduledEventEntityType,GuildScheduledEventPrivacyLevel}=require('discord.js'),core=require('./platform-core'),config=require('./config');
function date(value){const d=new Date(value);if(!Number.isFinite(d.getTime()))core.fail(400,'Invalid date / Hibás időpont.');return d;}
async function createEvent(guild,actor,input){await core.manager(guild,actor);await core.manager(guild,actor,P.ManageEvents);const title=String(input.title||'').trim(),description=String(input.description||'').trim(),start=date(input.startsAt),end=date(input.endsAt),capacity=Number(input.capacity);if(!title||title.length>100||!description||description.length>1000||start<=Date.now()||end<=start||!Number.isInteger(capacity)||capacity<1||capacity>10000)core.fail(400,'Invalid event title, description, dates or capacity.');const me=await guild.members.fetchMe();if(!me.permissions.has(P.ManageEvents)||!guild.scheduledEvents?.create)core.fail(403,'Bot requires Manage Events and scheduled events support.');if(input.channelId){const channel=await guild.channels.fetch(core.id(input.channelId));if(channel?.guild.id!==guild.id||!channel?.isTextBased()||!channel.permissionsFor(me)?.has([P.ViewChannel,P.SendMessages]))core.fail(403,'Reminder channel unavailable.');}const reserved=await core.reserve(guild.id,actor,input.requestKey,'event-create',{title,description,start,end,capacity,channelId:String(input.channelId||'')});if(!reserved.fresh)return reserved.row.result;
 const r=(await core.query('INSERT INTO nexabot_events(guild_id,creator_id,title,description,starts_at,ends_at,capacity) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[guild.id,actor,title,description,start,end,capacity])).rows[0];try{const event=await guild.scheduledEvents.create({name:title,description,scheduledStartTime:start,scheduledEndTime:end,privacyLevel:GuildScheduledEventPrivacyLevel.GuildOnly,entityType:GuildScheduledEventEntityType.External,entityMetadata:{location:'NEXA · Discord server'},reason:'NEXA Event Hub #'+r.id});await core.query("UPDATE nexabot_events SET discord_event_id=$1,discord_state='synced' WHERE id=$2",[event.id,r.id]);let warning='';if(input.channelId){try{const nextRun=new Date(Math.max(Date.now()+60000,start.getTime()-3600000));if(nextRun>=start)core.fail(400,'Event starts too soon for a scheduled reminder.');await require('./platform-jobs').create(guild,actor,{kind:'message',title:'Event reminder: '+title.slice(0,80),content:description+'\n\n'+start.toISOString()+'\nhttps://discord.com/events/'+guild.id+'/'+event.id,channelId:input.channelId,nextRun:nextRun.toISOString(),requestKey:'event-reminder:'+r.id});}catch(e){warning='Event created; reminder not scheduled. Check Automations / Az esemény létrejött; az emlékeztető nincs időzítve. Nézd meg az automatizálást.';await require('./telemetry').recordError(e,{guildId:guild.id,command:'event_reminder'});}}await core.finish(guild.id,input.requestKey,'done',{id:r.id,warning});await core.audit('event_created',{guildId:guild.id,actorId:actor,metadata:{id:r.id}});return{id:r.id,warning};}catch(e){await core.query("UPDATE nexabot_events SET discord_state='uncertain' WHERE id=$1",[r.id]);await core.finish(guild.id,input.requestKey,'uncertain',{id:r.id});core.fail(503,'Event delivery uncertain; inspect Discord before recreating.');}}
async function events(guild,actor,staff=false,options={}) {
  if (staff) await core.manager(guild,actor);
  else await core.member(guild,actor);
  const eventId = options.eventId == null ? null : String(options.eventId);
  if (eventId && !/^[1-9]\d{0,17}$/.test(eventId)) core.fail(400,'Invalid event ID / Hibás eseményazonosító.');
  const result = await core.query(`SELECT e.*, m.status AS participation, m.rating, q.waiting, q.position AS wait_position
    FROM nexabot_events e
    LEFT JOIN nexabot_event_members m ON m.event_id=e.id AND m.user_id=$2
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS waiting,
        count(*) FILTER(WHERE (w.waiting_since,w.user_id)<=(m.waiting_since,m.user_id))::int AS position
      FROM nexabot_event_members w WHERE w.event_id=e.id AND w.status='waiting'
    ) q
    WHERE e.guild_id=$1 AND ($3::boolean OR e.discord_state='synced')
      AND ($4::bigint IS NULL OR e.id=$4) AND (NOT $5::boolean OR e.starts_at>NOW())
    ORDER BY (e.starts_at>NOW()) DESC, CASE WHEN e.starts_at>NOW() THEN e.starts_at END ASC,
             e.starts_at DESC,e.id DESC LIMIT $6`, [guild.id,actor,staff,eventId,Boolean(options.upcoming),staff?100:50]);
  return result.rows;
}

async function syncEvent(event, deleted=false) {
  if (!event?.guildId || !event.id) return;
  const {GuildScheduledEventStatus:Status}=require('discord.js');
  const cancelled=deleted || event.status===Status.Canceled;
  if (cancelled) {
    await core.query(`UPDATE nexabot_events SET discord_state='cancelled'
      WHERE guild_id=$1 AND discord_event_id=$2 AND discord_state='synced' AND ends_at>NOW()`,[event.guildId,event.id]);
  } else if (event.scheduledStartAt && event.scheduledEndAt) {
    await core.query(`UPDATE nexabot_events SET starts_at=$1, ends_at=$2, title=$3
      WHERE guild_id=$4 AND discord_event_id=$5 AND discord_state='synced' AND
      (starts_at,ends_at,title) IS DISTINCT FROM ($1,$2,$3)`,
      [event.scheduledStartAt,event.scheduledEndAt,event.name,event.guildId,event.id]);
  }
}

async function rsvp(guild,actor,id,joining) {
  await core.member(guild,actor);
  if (!/^[1-9]\d{0,17}$/.test(String(id)) || typeof joining!=='boolean') core.fail(400,'Invalid registration / Hibás jelentkezés.');
  try {
    return (await core.query('SELECT nexabot_event_rsvp($1,$2,$3,$4) AS result',[guild.id,id,actor,joining])).rows[0].result;
  } catch(e) {
    if (/Event not open/.test(e.message)) core.fail(409,'Registration closed / A jelentkezés lezárult.');
    throw e;
  }
}
async function releaseFutureSeats(member) {
  // A departed account cannot attend a future guild event. Preserve past attendance and ratings.
  const {rows}=await core.query(`SELECT e.id FROM nexabot_events e
    JOIN nexabot_event_members m ON m.event_id=e.id
    WHERE e.guild_id=$1 AND e.discord_state='synced' AND e.starts_at>NOW()
      AND m.user_id=$2 AND m.status IN ('joined','waiting') ORDER BY e.id`,[member.guild.id,member.id]);
  for (const {id} of rows) {
    try { await core.query('SELECT nexabot_event_rsvp($1,$2,$3,FALSE)',[member.guild.id,id,member.id]); }
    catch (error) { if (!/Event not open/.test(error.message)) throw error; }
  }
}

async function eventMember(guild,actor,{eventId,targetId,attended,rating}){await core.member(guild,actor);if(rating!==undefined){rating=Number(rating);if(!Number.isInteger(rating)||rating<1||rating>5)core.fail(400,'Rating must be 1–5.');const r=await core.query("UPDATE nexabot_event_members SET rating=$1 WHERE event_id=$2 AND user_id=$3 AND status='joined' AND EXISTS(SELECT 1 FROM nexabot_events WHERE id=$2 AND guild_id=$4 AND ends_at<NOW()) RETURNING user_id",[rating,eventId,actor,guild.id]);if(!r.rowCount)core.fail(403,'Only participants may rate a finished event.');}else{await core.manager(guild,actor);const r=await core.query("UPDATE nexabot_event_members SET attended=$1 WHERE event_id=$2 AND user_id=$3 AND status='joined' AND EXISTS(SELECT 1 FROM nexabot_events WHERE id=$2 AND guild_id=$4) RETURNING user_id",[attended===true,eventId,core.id(targetId),guild.id]);if(!r.rowCount)core.fail(404,'Participant not found.');}}
function questions(input){if(!Array.isArray(input)||!input.length||input.length>20)core.fail(400,'Use 1–20 application questions.');const seen=new Set();return input.map((q,i)=>{if(!/^[a-zA-Z0-9_-]{1,30}$/.test(q.id)||['__proto__','prototype','constructor','csrf','action','requestKey','code'].includes(q.id)||seen.has(q.id)||!['short','paragraph','select','number'].includes(q.type)||typeof q.label!=='string'||!q.label.trim()||q.label.length>150)core.fail(400,'Invalid application question.');if(q.when&&(!seen.has(q.when.id)||typeof q.when.equals!=='string'||q.when.equals.length>500))core.fail(400,'Conditional questions must refer to an earlier question.');seen.add(q.id);if(q.type==='select'&&(!Array.isArray(q.options)||!q.options.length||q.options.length>25||q.options.some(v=>typeof v!=='string'||!v.trim()||v.length>100)))core.fail(400,'Select questions need 1–25 text options.');return{id:q.id,type:q.type,label:q.label.trim(),required:q.required!==false,...q.type==='select'?{options:q.options}:{},...q.when?{when:{id:q.when.id,equals:q.when.equals}}:{}};});}
async function createForm(guild,actor,input){await core.manager(guild,actor);const title=String(input.title||'').trim(),qs=questions(input.questions);if(!title||title.length>100)core.fail(400,'Form title length: 1–100.');if(input.roleId){await core.manager(guild,actor,P.ManageRoles);await guild.roles.fetch();const role=guild.roles.cache.get(core.id(input.roleId)),me=await guild.members.fetchMe(),m=await core.member(guild,actor);if(!role||role.managed||!role.editable||role.id===guild.id||!me.permissions.has(P.ManageRoles)||actor!==guild.ownerId&&m.roles.highest.comparePositionTo(role)<=0)core.fail(403,'Role not assignable.');}const closes=input.closesAt?date(input.closesAt):null;if(closes&&closes<Date.now())core.fail(400,'Deadline must be in the future.');const r=(await core.query('INSERT INTO nexabot_application_forms(guild_id,creator_id,title,questions,role_id,closes_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[guild.id,actor,title,JSON.stringify(qs),input.roleId||null,closes])).rows[0];await core.audit('application_form_created',{guildId:guild.id,actorId:actor,metadata:{id:r.id}});return r;}
async function forms(guild,actor,staff=false){await core.member(guild,actor);if(staff)await core.manager(guild,actor);return(await core.query('SELECT * FROM nexabot_application_forms WHERE guild_id=$1 '+(staff?'':"AND enabled=TRUE AND (closes_at IS NULL OR closes_at>NOW())")+' ORDER BY id DESC LIMIT 100',[guild.id])).rows;}
async function apply(guild,actor,id,input,key){await core.member(guild,actor);const f=(await forms(guild,actor)).find(f=>String(f.id)===String(id));if(!f)core.fail(404,'Application form unavailable.');const answers={};for(const q of f.questions){if(q.when&&answers[q.when.id]!==q.when.equals)continue;const value=String(input[q.id]||'').trim(),max=q.type==='paragraph'?2000:500;if(q.required&&!value||value.length>max||value&&q.type==='number'&&!/^-?\d+(\.\d+)?$/.test(value)||value&&q.type==='select'&&!q.options.includes(value))core.fail(400,'Invalid answer: '+q.label,q.id);answers[q.id]=value;}const r=await core.reserve(guild.id,actor,key,'application',{formId:String(id),answers});if(!r.fresh)return r.row.result;const row=(await core.query('INSERT INTO nexabot_application_entries(guild_id,form_id,user_id,answers,request_key) VALUES($1,$2,$3,$4,$5) RETURNING id',[guild.id,id,actor,answers,key])).rows[0];await core.finish(guild.id,key,'done',{id:row.id});return row;}
async function entries(guild,actor,staff=false){await core.member(guild,actor);if(staff)await core.manager(guild,actor);return(await core.query('SELECT e.*,f.title,f.questions FROM nexabot_application_entries e JOIN nexabot_application_forms f ON f.id=e.form_id WHERE e.guild_id=$1 '+(staff?'':'AND e.user_id=$2 ')+'ORDER BY e.id DESC LIMIT 100',staff?[guild.id]:[guild.id,actor])).rows;}
async function review(guild,actor,input){await core.manager(guild,actor);if(!['accepted','rejected','interview'].includes(input.status))core.fail(400,'Invalid review state.');const row=(await core.query("UPDATE nexabot_application_entries SET status='reviewing',reviewer_id=$1 WHERE guild_id=$2 AND id=$3 AND status IN('pending','interview') RETURNING *",[actor,guild.id,input.id])).rows[0];if(!row)core.fail(409,'Application already reviewed or unavailable.');try{const f=(await forms(guild,actor,true)).find(f=>String(f.id)===String(row.form_id));if(input.status==='accepted'&&f.role_id)await require('./platform-members').changeRole(guild,actor,{targetId:row.user_id,roleId:f.role_id,add:true,requestKey:'application-role:'+row.id});const interview=input.status==='interview'?date(input.interviewAt):null;if(interview&&interview<Date.now())core.fail(400,'Interview must be in the future.');await core.query('UPDATE nexabot_application_entries SET status=$1,review_note=$2,interview_at=$3 WHERE id=$4',[input.status,String(input.note||'').slice(0,1500),interview,row.id]);await core.audit('application_reviewed',{guildId:guild.id,actorId:actor,targetId:row.user_id,metadata:{id:row.id,status:input.status}});}catch(e){await core.query("UPDATE nexabot_application_entries SET status='review' WHERE id=$1",[row.id]);throw e;}}
module.exports={createEvent,events,rsvp,syncEvent,releaseFutureSeats,eventMember,questions,createForm,forms,apply,entries,review};
