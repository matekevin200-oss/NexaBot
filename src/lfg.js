'use strict';
const {SlashCommandBuilder,EmbedBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,MessageFlags,PermissionFlagsBits,ChannelType} = require('discord.js');
const {localeFor}=require('./i18n');
const {dbQuery,getGuildConfig,dashboardUrl}=require('./config');
const COMMAND='csapatkereso';
const PREFIX='nexa_lfg:';
const locks=new Map();
const cooldown=new Map();
const roleCooldown=new Map();
const tr=(hu,a,b)=>hu?a:b;
function buildCommand(){
  return new SlashCommandBuilder().setName(COMMAND).setDescription('Csapattársak keresése játékhoz vagy közös programhoz.')
    .setDescriptionLocalizations({'en-US':'Find teammates for a game or community activity.','en-GB':'Find teammates for a game or community activity.'})
    .setDMPermission(false)
    .addStringOption(o=>o.setName('jatek').setDescription('Játék vagy program neve.').setDescriptionLocalizations({'en-US':'Game or activity name.','en-GB':'Game or activity name.'}).setRequired(true).setMaxLength(100))
    .addIntegerOption(o=>o.setName('letszam').setDescription('Teljes létszám, téged is beleértve.').setDescriptionLocalizations({'en-US':'Total capacity including you.','en-GB':'Total capacity including you.'}).setRequired(true).setMinValue(2).setMaxValue(20))
    .addStringOption(o=>o.setName('leiras').setDescription('Opcionális információ a csapatnak.').setDescriptionLocalizations({'en-US':'Optional details for the group.','en-GB':'Optional details for the group.'}).setMaxLength(700))
    .addChannelOption(o=>o.setName('hangcsatorna').setDescription('Hangcsatorna; alapból az aktuális hangcsatornád.').setDescriptionLocalizations({'en-US':'Voice channel; defaults to your current voice channel.','en-GB':'Voice channel; defaults to your current voice channel.'}).addChannelTypes(ChannelType.GuildVoice,ChannelType.GuildStageVoice))
    .addStringOption(o=>o.setName('kep').setDescription('Egyedi játékkép HTTPS-linkje.').setDescriptionLocalizations({'en-US':'Custom game image HTTPS URL.','en-GB':'Custom game image HTTPS URL.'}).setMaxLength(500))
    .addBooleanOption(o=>o.setName('ping').setDescription('Értesítse a saját, megfelelő játékrangodat? Alapból igen.').setDescriptionLocalizations({'en-US':'Notify your matching game role? Defaults to yes.','en-GB':'Notify your matching game role? Defaults to yes.'}));
}
function canUseVoice(channel,member,guildId){
  if(!channel||channel.guildId!==guildId||![ChannelType.GuildVoice,ChannelType.GuildStageVoice].includes(channel.type)||!member)return false;
  const permissions=channel.permissionsFor(member);
  return Boolean(permissions?.has(PermissionFlagsBits.ViewChannel)&&permissions.has(PermissionFlagsBits.Connect));
}
function gameKey(value){
  const key=String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const aliases={counterstrike2:'cs2',counterstrike:'cs2',csgo:'cs2',gtav:'gta5',gta5:'gta5',grandtheftautov:'gta5',grandtheftauto5:'gta5',fortnitebr:'fortnite'};
  return Object.prototype.hasOwnProperty.call(aliases,key)?aliases[key]:key;
}
function safeImage(value){
  try{const u=new URL(String(value||''));return u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=500?u.href:null;}catch{return null;}
}
function safeGameRole(role,member,guildId){
  if(!role||!member?.roles?.cache?.has(role.id)||role.id===guildId||role.guild?.id!==guildId||role.managed)return false;
  const forbidden=['Administrator','ManageGuild','ManageRoles','ManageChannels','BanMembers','KickMembers','ModerateMembers','MentionEveryone'];
  return !forbidden.some(name=>PermissionFlagsBits[name]!==undefined&&role.permissions?.has(PermissionFlagsBits[name]));
}
function matchingRole(game,member,guild,configured,selfRoles){
  const key=gameKey(game);
  if(!key)return null;
  const matching=(configured||[]).filter(row=>gameKey(row.name)===key);
  const ids=matching.length?[...new Set(matching.map(row=>row.role_id))]:[...new Set(selfRoles||[])].filter(id=>gameKey(guild.roles.cache.get(id)?.name)===key);
  if(ids.length!==1)return null;
  const role=guild.roles.cache.get(ids[0]);
  return safeGameRole(role,member,guild.id)?role:null;
}
function pingPayload(base,role){
  return role?{...base,content:'<@&'+role.id+'>',allowedMentions:{parse:[],roles:[role.id],users:[],repliedUser:false}}:base;
}
function imageFor(state,role,branding){
  return safeImage(state.imageUrl)||safeImage(role?.iconURL?.({size:256}))||safeImage(branding?.logoUrl)||safeImage(dashboardUrl().replace(/\/dashboard\/?$/,'')+'/assets/nexa-start-shield.webp');
}
function buttonId(action,state){return PREFIX+[action,state.host,state.capacity,state.expires].join(':');}
function payload(state,hu,now=Date.now()){
  const closed=Boolean(state.closed);
  const full=state.members.length>=state.capacity;
  const status=closed?tr(hu,'Lezárva','Closed'):full?tr(hu,'Megtelt','Full'):tr(hu,'Jelentkezés nyitva','Open for signups');
  const embed=new EmbedBuilder().setColor(closed?0x64748b:full?0x22c55e:0x9333ea)
    .setTitle('🎮 '+tr(hu,'NEXA | Csapatkereső','NEXA | Looking for group'))
    .setDescription('**'+state.game+'**'+(state.description?'\n\n'+state.description:''))
    .addFields(
      {name:tr(hu,'Szervező','Host'),value:'<@'+state.host+'>',inline:true},
      {name:tr(hu,'Létszám','Capacity'),value:state.members.length+' / '+state.capacity+' · '+tr(hu,'Szabad hely: ','Free slots: ')+(state.capacity-state.members.length),inline:true},
      {name:tr(hu,'Résztvevők','Participants'),value:state.members.map(id=>'<@'+id+'>').join('\n')},
      {name:tr(hu,'Állapot','Status'),value:status})
    .setFooter({text:'NEXA • LFG'});
  if(state.voiceId)embed.addFields({name:tr(hu,'🔊 Hangcsatorna','🔊 Voice channel'),value:'<#'+state.voiceId+'>'});
  if(state.roleId)embed.addFields({name:tr(hu,'🎮 Játékrang','🎮 Game role'),value:'<@&'+state.roleId+'>'});
  if(safeImage(state.imageUrl))embed.setImage(state.imageUrl);
  const row=new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(buttonId('join',state)).setLabel(tr(hu,'Csatlakozás','Join')).setStyle(ButtonStyle.Success).setDisabled(closed||full),
    new ButtonBuilder().setCustomId(buttonId('leave',state)).setLabel(tr(hu,'Kilépés','Leave')).setStyle(ButtonStyle.Secondary).setDisabled(closed),
    new ButtonBuilder().setCustomId(buttonId('close',state)).setLabel(tr(hu,'Lezárás','Close')).setStyle(ButtonStyle.Danger).setDisabled(closed));
  return {embeds:[embed],components:[row],allowedMentions:{parse:[]}};
}
function change(state,action,userId,staff,now=Date.now()){
  if(state.closed)return 'expired';
  if(action==='close'){if(userId!==state.host&&!staff)return 'denied';state.closed=true;return 'ok';}
  if(action==='join'){if(state.members.includes(userId))return 'already';if(state.members.length>=state.capacity)return 'full';state.members.push(userId);return 'ok';}
  if(action==='leave'){if(userId===state.host)return 'host';if(!state.members.includes(userId))return 'absent';state.members=state.members.filter(id=>id!==userId);return 'ok';}
  return 'invalid';
}
function parseMessage(message,customId){
  const match=/^nexa_lfg:(join|leave|close):(\d{16,22}):(\d{1,2}):(\d{1,12})$/.exec(customId);
  const embed=message.embeds?.[0];
  const buttons=message.components?.[0]?.components||[];
  if(!match||embed?.footer?.text!=='NEXA • LFG'||!buttons.some(b=>b.customId===customId)||![4,5,6].includes(embed.fields?.length))return null;
  const [,action,host,cap,exp]=match;
  const capacity=Number(cap),expires=Number(exp);
  if(capacity<2||capacity>20||!Number.isSafeInteger(expires))return null;
  const value=embed.fields[2].value||'';
  const members=[...new Set(value.split('\n').map(line=>/^<@(\d{16,22})>$/.exec(line)?.[1]).filter(Boolean))];
  if(!members.includes(host)||members.length>capacity)return null;
  const description=embed.description||'';
  const separator=description.indexOf('\n\n');
  const game=(separator<0?description:description.slice(0,separator)).replace(/^\*\*|\*\*$/g,'');
  const detail=separator<0?'':description.slice(separator+2);
  let voiceId=null,roleId=null;
  for(const field of embed.fields.slice(4)){
    const voice=/^<#(\d{16,22})>$/.exec(field.value||'')?.[1];
    const role=/^<@&(\d{16,22})>$/.exec(field.value||'')?.[1];
    if(voice&&!voiceId)voiceId=voice;else if(role&&!roleId)roleId=role;else return null;
  }
  return {action,host,capacity,expires,members,game,description:detail,voiceId,roleId,imageUrl:safeImage(embed.image?.url),closed:buttons.every(b=>b.disabled)};
}
function hasPeople(channel){
  return Boolean(channel?.members&&[...channel.members.values()].some(member=>!member.user?.bot));
}
function shouldCleanup(row,channel,deleted=false){
  return deleted||(!channel)||Boolean(row.had_people&&!hasPeople(channel));
}
async function forgetPanel(messageId){
  await dbQuery('DELETE FROM nexabot_lfg_voice_panels WHERE message_id=$1',[messageId]);
}
async function trackPanel(guild,message,state,occupied){
  if(!state.voiceId)return true;
  const result=await dbQuery('INSERT INTO nexabot_lfg_voice_panels(message_id,guild_id,text_channel_id,voice_channel_id,had_people) VALUES($1,$2,$3,$4,$5) ON CONFLICT(message_id) DO UPDATE SET had_people=nexabot_lfg_voice_panels.had_people OR EXCLUDED.had_people',[message.id,guild.id,message.channelId,state.voiceId,occupied]);
  return Boolean(result);
}
async function cleanupRow(guild,row,deleted=false){
  const key=row.message_id,previous=locks.get(key)||Promise.resolve();
  let release;const current=new Promise(r=>{release=r;});locks.set(key,current);
  await previous;
  try{
    if(!guild.available&&guild.available!==undefined)return;
    const voice=guild.channels.cache.get(row.voice_channel_id);
    if(!shouldCleanup(row,voice,deleted))return;
    const text=guild.channels.cache.get(row.text_channel_id)||await guild.channels.fetch(row.text_channel_id).catch(error=>{if(Number(error?.code)===10003)return null;throw error;});
    if(!text){await forgetPanel(key);return;}
    const message=await text.messages.fetch({message:key,force:true}).catch(error=>{if(Number(error?.code)===10008)return null;throw error;});
    if(!message){await forgetPanel(key);return;}
    const cid=message.components?.[0]?.components?.[0]?.customId;
    const state=typeof cid==='string'?parseMessage(message,cid):null;
    if(message.author?.id!==guild.client.user.id||!state||state.voiceId!==row.voice_channel_id){await forgetPanel(key);return;}
    if(!shouldCleanup(row,guild.channels.cache.get(row.voice_channel_id),deleted))return;
    await message.delete().catch(error=>{if(Number(error?.code)!==10008)throw error;});
    await forgetPanel(key);
  }finally{release();if(locks.get(key)===current)locks.delete(key);}
}
async function reconcileChannel(guild,voiceId,deleted=false){
  if(!voiceId||guild.available===false)return;
  const voice=guild.channels.cache.get(voiceId);
  if(!deleted&&hasPeople(voice)){
    await dbQuery('UPDATE nexabot_lfg_voice_panels SET had_people=TRUE WHERE guild_id=$1 AND voice_channel_id=$2 AND had_people=FALSE',[guild.id,voiceId]);
    return;
  }
  const result=await dbQuery('SELECT * FROM nexabot_lfg_voice_panels WHERE guild_id=$1 AND voice_channel_id=$2',[guild.id,voiceId]);
  for(const row of result?.rows||[])if(shouldCleanup(row,voice,deleted))await cleanupRow(guild,row,deleted).catch(error=>console.error('NEXA LFG cleanup:',error.message));
}
async function handleVoiceState(oldState,newState){
  if(oldState.channelId===newState.channelId)return;
  const guild=newState.guild||oldState.guild;
  if(newState.channelId)await reconcileChannel(guild,newState.channelId);
  if(oldState.channelId)await reconcileChannel(guild,oldState.channelId);
}
async function handleChannelDelete(channel){
  if([ChannelType.GuildVoice,ChannelType.GuildStageVoice].includes(channel.type))await reconcileChannel(channel.guild,channel.id,true);
  else if(channel.guildId)await dbQuery('DELETE FROM nexabot_lfg_voice_panels WHERE guild_id=$1 AND text_channel_id=$2',[channel.guildId,channel.id]);
}
function startCleanup(client){
  let running=false;
  const sweep=async()=>{
    if(running||!client.isReady())return;
    running=true;
    try{
      const result=await dbQuery('SELECT DISTINCT guild_id,voice_channel_id FROM nexabot_lfg_voice_panels');
      for(const row of result?.rows||[]){
        const guild=client.guilds.cache.get(row.guild_id);
        if(guild&&guild.available!==false)await reconcileChannel(guild,row.voice_channel_id);
      }
    }catch(error){console.error('NEXA LFG cleanup sweep:',error.message);}
    finally{running=false;}
  };
  void sweep();
  setInterval(sweep,60000).unref();
}
async function handleCommand(i){
  const hu=localeFor(i.guildId)==='hu';
  if(!i.guildId)return i.reply({content:tr(hu,'Csak szerveren használható.','Server only.'),flags:MessageFlags.Ephemeral});
  const now=Date.now(),key=i.guildId+':'+i.user.id;
  for(const [k,v] of cooldown)if(v<=now)cooldown.delete(k);
  if(cooldown.has(key))return i.reply({content:tr(hu,'Új csapatkeresőt 60 másodpercenként indíthatsz.','You can create a group once per minute.'),flags:MessageFlags.Ephemeral});
  const game=i.options.getString('jatek',true).trim().replace(/[\r\n]+/g,' ').replace(/\*/g,'＊');
  if(!game)return i.reply({content:tr(hu,'Adj meg egy játékot vagy programot.','Enter a game or activity.'),flags:MessageFlags.Ephemeral});
  const chosen=i.options.getChannel('hangcsatorna');
  const member=await i.guild.members.fetch({user:i.user.id,force:true}).catch(()=>null);
  const current=i.guild.voiceStates.cache.get(i.user.id)?.channel;
  if(chosen&&!canUseVoice(chosen,member,i.guildId))return i.reply({content:tr(hu,'Ehhez a hangcsatornához nincs meg a megtekintési és csatlakozási jogosultságod.','You need view and connect permissions for that voice channel.'),flags:MessageFlags.Ephemeral});
  const voice=chosen||(canUseVoice(current,member,i.guildId)?current:null);
  const customImage=i.options.getString('kep');
  if(customImage&&!safeImage(customImage))return i.reply({content:tr(hu,'A képhez érvényes HTTPS-link szükséges.','The image requires a valid HTTPS URL.'),flags:MessageFlags.Ephemeral});
  const config=getGuildConfig(i.guildId);
  const configured=await dbQuery('SELECT name,role_id FROM nexabot_game_voice_games WHERE guild_id=$1',[i.guildId]).catch(()=>null);
  const role=matchingRole(game,member,i.guild,configured?.rows,config.community?.selfRoles);
  const state={roleId:role?.id||null,imageUrl:imageFor({imageUrl:customImage},role,config.branding),voiceId:voice?.id||null,host:i.user.id,capacity:i.options.getInteger('letszam',true),expires:0,members:[i.user.id],game,description:(i.options.getString('leiras')||'').trim(),closed:false};
  const initiallyOccupied=hasPeople(voice);
  if(voice){
    const storage=await dbQuery('SELECT 1 FROM nexabot_lfg_voice_panels LIMIT 1').catch(()=>null);
    if(!storage)return i.reply({content:tr(hu,'A hangcsatornás csapatkereső nyilvántartása átmenetileg nem elérhető.','Voice group tracking is temporarily unavailable.'),flags:MessageFlags.Ephemeral});
  }
  const roleKey=role?i.guildId+':'+role.id:null;
  for(const [k,v] of roleCooldown)if(v<=now)roleCooldown.delete(k);
  const botPermissions=i.guild.members.me?i.channel?.permissionsFor?.(i.guild.members.me):null;
  const notify=role&&i.options.getBoolean('ping')!==false&&!roleCooldown.has(roleKey)&&(role.mentionable||botPermissions?.has(PermissionFlagsBits.MentionEveryone));
  if(cooldown.has(key))return i.reply({content:tr(hu,'Új csapatkeresőt 60 másodpercenként indíthatsz.','You can create a group once per minute.'),flags:MessageFlags.Ephemeral});
  cooldown.set(key,now+60000);
  if(notify)roleCooldown.set(roleKey,now+300000);
  try{
    await i.reply(pingPayload(payload(state,hu,now),notify?role:null));
    if(voice){
      const message=await i.fetchReply();
      try{
        if(!await trackPanel(i.guild,message,state,initiallyOccupied||hasPeople(voice)))throw new Error('LFG storage unavailable');
        await reconcileChannel(i.guild,voice.id);
      }catch(error){
        console.error('NEXA LFG registration:',error.message);
        await message.delete().catch(()=>null);
        return i.followUp({content:tr(hu,'A csapatkereső mentése nem sikerült, ezért a panelt visszavontam.','Group tracking failed, so the panel was withdrawn.'),flags:MessageFlags.Ephemeral});
      }
    }
  }catch(e){cooldown.delete(key);if(notify)roleCooldown.delete(roleKey);throw e;}
}
async function moveToGroupVoice(i,state){
  if(!state.voiceId)return 'none';
  const channel=i.guild.channels.cache.get(state.voiceId)||await i.guild.channels.fetch(state.voiceId).catch(()=>null);
  if(!channel)return 'missing';
  const member=await i.guild.members.fetch({user:i.user.id,force:true}).catch(()=>null);
  if(!canUseVoice(channel,member,i.guildId))return 'denied';
  const voice=i.guild.voiceStates.cache.get(i.user.id);
  if(voice?.channelId===channel.id)return 'there';
  if(!voice?.channelId)return 'disconnected';
  if(channel.userLimit>0&&channel.members?.size>=channel.userLimit)return 'full';
  const bot=i.guild.members.me;
  if(!bot||!voice.channel?.permissionsFor(bot)?.has(PermissionFlagsBits.MoveMembers)
    ||!channel.permissionsFor(bot)?.has(PermissionFlagsBits.MoveMembers)
    ||!canUseVoice(channel,bot,i.guildId))return 'bot_permissions';
  try{
    await member.voice.setChannel(channel,'NEXA LFG: member clicked Join');
    return 'moved';
  }catch(error){console.warn('NEXA LFG voice move failed:',error.code||error.message);return 'failed';}
}
function moveFeedback(result,hu,guildId,voiceId){
  const link='https://discord.com/channels/'+guildId+'/'+voiceId;
  const messages={
    disconnected:tr(hu,'Jelentkeztél! A Discord nem engedi, hogy a bot hangcsatornába kapcsoljon, ha még nem vagy bent egyben. Csatlakozz itt: ','You joined the group! Discord requires you to connect to voice yourself: ')+link,
    missing:tr(hu,'Jelentkeztél, de a hangcsatorna már nem érhető el.','You joined the group, but the voice channel no longer exists.'),
    denied:tr(hu,'Jelentkeztél, de nincs hozzáférésed a hangcsatornához.','You joined the group, but cannot access its voice channel.'),
    full:tr(hu,'Jelentkeztél, de a hangcsatorna jelenleg megtelt.','You joined the group, but its voice channel is full.'),
    bot_permissions:tr(hu,'Jelentkeztél, de a NEXA nem tud áthelyezni. A hangcsatorna: ','You joined the group, but NEXA lacks move permissions. Voice channel: ')+link,
    failed:tr(hu,'Jelentkeztél, de az áthelyezés sikertelen. Csatlakozz itt: ','You joined the group, but the move failed. Join here: ')+link
  };
  return messages[result]||null;
}
async function handleButton(i){
  const hu=localeFor(i.guildId)==='hu';
  if(!i.guildId||i.message?.author?.id!==i.client.user.id)return i.reply({content:tr(hu,'Érvénytelen panel.','Invalid panel.'),flags:MessageFlags.Ephemeral});
  await i.deferUpdate();
  const key=i.message.id,previous=locks.get(key)||Promise.resolve();
  let release;const current=new Promise(r=>{release=r;});locks.set(key,current);
  const feedback=content=>i.followUp({content,flags:MessageFlags.Ephemeral,allowedMentions:{parse:[]}});
  await previous;
  try{
    const message=await i.channel.messages.fetch({message:key,force:true}).catch(error=>{if(Number(error?.code)===10008)return null;throw error;});
    if(!message)return feedback(tr(hu,'Ezt a csapatkeresőt már lezárták.','This group has already been closed.'));
    const state=parseMessage(message,i.customId);
    if(!state)return feedback(tr(hu,'Ez a panel már nem használható.','This panel is no longer available.'));
    const staff=Boolean(i.memberPermissions?.has(PermissionFlagsBits.ManageMessages));
    const result=change(state,state.action,i.user.id,staff);
    if(result==='ok'&&state.action==='close'){
      await message.delete();
      if(state.voiceId)await forgetPanel(key).catch(()=>null);
      return feedback(tr(hu,'A csapatkeresőt lezártam és töröltem.','Group closed and deleted.'));
    }
    if(result==='ok'){
      if(state.voiceId){const voice=i.guild.channels.cache.get(state.voiceId);await trackPanel(i.guild,message,state,hasPeople(voice)).catch(()=>null);}
      await message.edit(payload(state,hu));
      if(state.action==='join'&&state.voiceId){
        const outcome=await moveToGroupVoice(i,state);
        const info=moveFeedback(outcome,hu,i.guildId,state.voiceId);
        if(info)return feedback(info);
      }
      return;
    }
    if(result==='already'&&state.action==='join'&&state.voiceId){
      const outcome=await moveToGroupVoice(i,state);
      const info=moveFeedback(outcome,hu,i.guildId,state.voiceId);
      return feedback(info||tr(hu,'Már jelentkeztél.','You already joined.'));
    }
    if(result==='expired'){
      if(state.action==='close'&&(i.user.id===state.host||staff)){await message.delete();if(state.voiceId)await forgetPanel(key).catch(()=>null);return feedback(tr(hu,'A csapatkeresőt töröltem.','Group deleted.'));}
      if(!state.closed){state.closed=true;await message.edit(payload(state,hu));}
      return feedback(tr(hu,'A jelentkezés lezárult.','Signups are closed.'));
    }
    const responses={denied:tr(hu,'Csak a szervező vagy moderátor zárhatja le.','Only the host or a moderator can close this group.'),already:tr(hu,'Már jelentkeztél.','You already joined.'),full:tr(hu,'A csapat megtelt.','The group is full.'),host:tr(hu,'Szervezőként a lezárás gombot használd.','As host, use Close instead.'),absent:tr(hu,'Nem vagy a csapatban.','You are not in the group.')};
    return feedback(responses[result]||tr(hu,'Érvénytelen művelet.','Invalid action.'));
  }finally{release();if(locks.get(key)===current)locks.delete(key);}
}
module.exports={COMMAND,PREFIX,buildCommand,handleCommand,handleButton,change,parseMessage,payload,canUseVoice,gameKey,safeGameRole,matchingRole,pingPayload,safeImage,imageFor,moveToGroupVoice,moveFeedback,hasPeople,shouldCleanup,trackPanel,handleVoiceState,handleChannelDelete,startCleanup};
