'use strict';
const {PermissionFlagsBits:P}=require('discord.js');
const config=require('./config');
const core=require('./platform-core');
const gate=require('./launch-registry');
const games=require('./launch-games');
const {games:catalog}=require('./launch-catalog');
const {guildHiddenFromUser,ownerCanSeeGuild}=require('./access-policy');

function allowed(g,uid) {
  if (!g || g.available===false || require('./next-power').isPaused()) return false;
  const settings=config.getOwnerSettings();
  return !settings.blacklistedGuilds.includes(g.id) && !settings.blacklistedUsers.includes(uid) &&
    (!settings.maintenance || config.isOwnerUser(uid)) &&
    !guildHiddenFromUser(settings,g.id,uid,g.ownerId) &&
    (!config.isOwnerUser(uid)||ownerCanSeeGuild(uid,g.id,settings,g.ownerId));
}
async function context(g,uid) {
  if (!allowed(g,uid)) core.fail(403,'Access');
  const m=await core.member(g,uid);
  if (!m || m.pending || m.id!==uid || m.user?.bot) core.fail(403,'Membership');
  await require('./platform-moderation').commandAccess({guild:g,guildId:g.id,user:{id:uid},commandName:'kozosseg'});
  return {user:uid,name:m.displayName||m.user.username,gid:g.id,guild:g.name,manager:g.ownerId===uid||!!m.permissions?.has(P.ManageGuild)};
}
const rooms=new WeakMap();
function preview(session,k,hu,input) {
  if (!config.isBotOwner(session.user.id)) core.fail(403,'Primary owner');
  const ctx={manager:true,name:hu?'Próba':'Demo',user:'111111111111111111',guild:'NEXA Lab',preview:true};
  const bag=rooms.get(session)||new Map();
  rooms.set(session,bag);
  const old=bag.get(k),now=Date.now();
  let r;
  if (!old||now-old.at>=1800000||input?.action==='reset') {
    if (input && input.action!=='reset') core.fail(409,'Expired trial');
    r=games.trial(k,hu,now);
  } else {
    r=structuredClone(old.r);
    if(input) r=games.apply(k,r,ctx,input,now);
    if (k==='mentor' && input?.action==='save') {
      const me=r.users[ctx.user];
      const peer=Object.values(r.users).find(v=>v.skill===me.skill&&v.side!==me.side);
      if (peer) peer.choice=me.id;
    }
  }
  bag.set(k,{r,at:now});
  return {r,ctx,revision:0};
}
async function game(ctx,k,input,active) {
  if(!catalog.some(item=>item.id===k))core.fail(404,'Unknown');
  return config.dbTransaction(async q=>{
    if (!active())core.fail(401,'Expired');
    const revision=await gate.guard(q,k,input?Number(input.revision):null);
    if (input) await q('INSERT INTO nexabot_launch_rooms(guild_id,feature,body) VALUES($1,$2,\'null\') ON CONFLICT DO NOTHING',[ctx.gid,k]);
    const row=(await q('SELECT body FROM nexabot_launch_rooms WHERE guild_id=$1 AND feature=$2'+(input?' FOR UPDATE':''),[ctx.gid,k])).rows[0];
    let r=row?.body||null;
    if(input) {
      if (!active())core.fail(401,'Expired');
      r=games.apply(k,r,ctx,input);
      if(r)await q('UPDATE nexabot_launch_rooms SET body=$3,updated_at=NOW() WHERE guild_id=$1 AND feature=$2',[ctx.gid,k,JSON.stringify(r)]);
      else await q('DELETE FROM nexabot_launch_rooms WHERE guild_id=$1 AND feature=$2',[ctx.gid,k]);
    }
    return {r,ctx,revision};
  });
}
async function list(gid) {
  const result=await core.query(`SELECT f.feature,r.body->>'title' AS title,r.body->>'closed' AS closed
    FROM nexabot_launch_flags f LEFT JOIN nexabot_launch_rooms r ON r.feature=f.feature AND r.guild_id=$1 WHERE f.live`,[gid]);
  return catalog.flatMap(f=>{
    const row=result.rows.find(x=>x.feature===f.id);
    return row?[{...f,title:row.title,closed:Number(row.closed)>0}]:[];
  });
}
module.exports={context,allowed,game,list,preview};
