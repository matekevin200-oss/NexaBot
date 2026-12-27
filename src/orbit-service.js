'use strict';
const {PermissionFlagsBits:P,ChannelType}=require('discord.js');
const config=require('./config');
const {guildHiddenFromUser,ownerCanSeeGuild}=require('./access-policy');
const {store}=require('./orbit');
const {check,day}=require('./orbit-rules');
const enabled=()=>require('./launch-registry').enabled('orbit');
const trackers=new Map();
const key=(gid,uid)=>gid+':'+uid;

function eligible(guild,uid) {
  if (!enabled() || !guild || guild.available===false || require('./next-power').isPaused()) return false;
  const settings=config.getOwnerSettings();
  const pilotGuilds=(process.env.NEXA_ORBIT_GUILDS||'').trim();
  return (!pilotGuilds || pilotGuilds.split(',').map(id=>id.trim()).includes(guild.id)) &&
    !settings.blacklistedGuilds.includes(guild.id) && !settings.blacklistedUsers.includes(uid) &&
    (!settings.maintenance || config.isOwnerUser(uid)) &&
    !guildHiddenFromUser(settings,guild.id,uid,guild.ownerId) &&
    (!config.isOwnerUser(uid) || ownerCanSeeGuild(uid,guild.id,settings,guild.ownerId));
}
async function context(guild,uid) {
  if (enabled()) await require('./launch-registry').refresh();
  check(eligible(guild,uid),'access');
  const member=await require('./platform-core').member(guild,uid).catch(()=>null);
  check(member?.id===uid && !member.pending && !member.user?.bot,'access');
  await require('./platform-moderation').commandAccess({guild,guildId:guild.id,user:{id:uid},commandName:'orbit'})
    .catch(()=>check(false,'access'));
  return {gid:guild.id,uid,manager:uid===guild.ownerId||!!member.permissions?.has(P.ManageGuild),guild};
}
function sources(gid) {
  if (!config.moduleEnabled(gid,'levels')) return [];
  const rules=config.getGuildConfig(gid).community.activityXp;
  return [rules.messages&&'message',rules.voice&&'voice',rules.voice&&rules.streamBonus>0&&'stream',rules.reactions&&'reaction'].filter(Boolean);
}
function ally(ctx,id) {
  const g=id && ctx.guild.client.guilds.cache.get(id);
  const settings=config.getOwnerSettings();
  if (!g || !eligible(g,ctx.uid) || settings.hiddenGuilds.includes(id) || settings.blacklistedGuilds.includes(id)) return null;
  return g.name;
}
async function view(ctx) {
  const state=await store.view(ctx);
  if (state.run) {
    const r=state.run;
    if (r.ally) r.ally=ally(ctx,r.ally)||'—';
    if (r.request) {
      const name=ally(ctx,r.request.guild);
      if (name) r.request.name=name;
      else delete r.request;
    }
  }
  return {...state,guild:ctx.guild.name,gid:ctx.gid,manager:ctx.manager,sources:sources(ctx.gid),
    canPartner:!config.getOwnerSettings().hiddenGuilds.includes(ctx.gid),
    ai:!!process.env.GEMINI_API_KEY?.trim() && config.moduleEnabled(ctx.gid,'ai') && config.isAiAllowedUser(ctx.uid,ctx.gid)};
}
async function act(ctx,action,input) {
  // Credit is deliberately unreachable from either public transport.
  check(['signal','join','leave','track','vote','create','request','invite','accept','cancel','end'].includes(action));
  if (['create','end','request','invite','accept'].includes(action)) check(input.confirm===true,'confirm');
  if (['request','invite','accept'].includes(action)) check(ally(ctx,ctx.gid),'access');
  if (action==='accept') check(ally(ctx,input.guild),'access');
  if (action==='track' && input.enabled) check(sources(ctx.gid).length>0,'sources');
  const result=await store.change(ctx,action,input);
  const id=key(ctx.gid,ctx.uid);
  if (action==='track' && input.enabled) trackers.set(id,{run:input.id,done:new Set()});
  else if (action==='leave'||action==='track') trackers.delete(id);
  return result;
}
async function leave(gid,uid) {
  if (!enabled()) return;
  trackers.delete(key(gid,uid));
  await store.withdraw(gid,uid);
}
async function refresh() {
  const list=await store.tracking();
  const live=new Set();
  for (const row of list) {
    const id=key(row.guild_id,row.user_id);
    live.add(id);
    if (trackers.get(id)?.run!==row.run) trackers.set(id,{run:row.run,done:new Set()});
  }
  for (const id of trackers.keys()) if (!live.has(id)) trackers.delete(id);
}
let started=false,wasLive=false;
async function sync(force=false) {
  if (!enabled()) {trackers.clear();wasLive=false;return;}
  if (wasLive && !force)return;
  try {
    await store.prune();
    await refresh();
    wasLive=true;
  } catch {console.warn('[ORBIT] Storage unavailable');}
}
function start() {
  if (started)return;
  started=true;
  void sync();
  setInterval(()=>void sync(true),300000).unref();
}

// XP has already passed the native anti-spam, reaction or voice eligibility rules.
// Nothing about the channel, content or other participants enters the expedition.
async function credit(guild,uid,channel,keys) {
  const id=key(guild.id,uid),tracker=trackers.get(id);
  if (!tracker || !eligible(guild,uid) || !channel || channel.guildId!==guild.id ||
      ![ChannelType.GuildText,ChannelType.GuildVoice,ChannelType.GuildAnnouncement].includes(channel.type) ||
      !require('./server-learning').publicRoom(guild,channel)) return;
  const today=day(Date.now());
  if (today!==tracker.day) {tracker.done.clear();tracker.day=today;}
  const wanted=keys.filter(k=>sources(guild.id).includes(k) && !tracker.done.has(k));
  if (!wanted.length) return;
  await require('./platform-moderation').commandAccess({guild,guildId:guild.id,user:{id:uid},commandName:'orbit'});
  for (const k of wanted) {
    if (tracker.done.has(k)) continue;
    tracker.done.add(k);
    try {await store.change({gid:guild.id,uid},'credit',{id:tracker.run,key:k});}
    catch (e) {
      if (['stale','join'].includes(e.orbit)) {trackers.delete(id);return;}
      if (e.orbit!=='used') tracker.done.delete(k);
    }
  }
}
const cooldowns=new Map();
async function navigator(ctx,hu,id) {
  const data=await view(ctx),s=data.run;
  check(data.ai && s?.me?.joined,'access');
  check(s.id===id,'stale');
  const now=Date.now();
  for (const [k,v] of cooldowns) if (now>=v) cooldowns.delete(k);
  check(!cooldowns.has(ctx.uid) && !cooldowns.has(ctx.gid),'wait');
  cooldowns.set(ctx.uid,now+60000);
  cooldowns.set(ctx.gid,now+15000);
  // Only game numbers are sent. Guild names, member IDs, messages and user text are excluded.
  const metrics={pilots:s.count,unlocked:s.log.length,remaining:s.next-s.points,
    hours:Math.max(1,Math.ceil((s.end-now)/3600000)),signal:s.missions[0].value};
  const result=await require('./gemini').generateGemini({
    instructions:'You plan a short cooperative Discord community event for NEXA ORBIT. Write in '+
      (hu?'Hungarian':'English')+'. Give an original title, two steps for a voluntary 15 minute group activity and one question for the group. Under 90 words. A pilot can light one daily beacon, and each third beacon gives the crew 3 extra points. Do not invent rewards or claim anything has been posted. No commands, links, mentions or personal data.',
    contents:[{role:'user',parts:[{text:JSON.stringify(metrics)}]}],maxOutputTokens:520,timeoutMs:14000,fastFallback:true
  });
  await context(ctx.guild,ctx.uid);
  check(config.moduleEnabled(ctx.gid,'ai') && config.isAiAllowedUser(ctx.uid,ctx.gid),'access');
  check(!/https?:|@|<[^>]*>/.test(result.text),'unavailable');
  return result.text.slice(0,900);
}
module.exports={enabled,eligible,context,act,view,start,sync,credit,leave,navigator};
