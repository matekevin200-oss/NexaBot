'use strict';
const {getOwnerSettings,isBotOwner}=require('./config');

function guildHiddenFromUser(settings, guildId, userId, guildOwnerId = null) {
  const hidden=(settings?.hiddenGuilds||[]).includes(String(guildId||''));
  if(!hidden)return false;
  return !isBotOwner(userId)&&(!userId||String(userId)!==String(guildOwnerId||''));
}

function ownerCanSeeGuild(userId, guildId, settings = getOwnerSettings(), guildOwnerId = null) {
  const id=String(userId||''), serverId=String(guildId||'');
  if(isBotOwner(id))return true;
  if(guildHiddenFromUser(settings,serverId,id,guildOwnerId))return false;
  if(!settings.ownerUsers?.includes(id))return false;
  const allowed=settings.ownerGuildAccess?.[id];
  if(Array.isArray(allowed)&&!allowed.includes(serverId))return false;
  if(settings.ownerSelfVisibility?.[id]===true&&Array.isArray(settings.ownerSelfGuildAccess?.[id]))return settings.ownerSelfGuildAccess[id].includes(serverId);
  return true;
}

const actions = Object.freeze(['edit','test','publish']);
function themeAccess(actor, action, settings=getOwnerSettings()) {
  if (!actions.includes(action)) return false;
  return isBotOwner(actor) || Boolean(settings.ownerUsers?.includes(actor)
    && settings.themeGrants?.[actor]?.includes(action));
}
function themeActions(actor) {
  const settings=getOwnerSettings();
  return actions.filter(action=>themeAccess(actor,action,settings));
}

module.exports={guildHiddenFromUser,ownerCanSeeGuild,themeAccess,themeActions,actions};
