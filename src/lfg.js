'use strict';
const {SlashCommandBuilder,EmbedBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,MessageFlags,PermissionFlagsBits,ChannelType} = require('discord.js');
const {localeFor}=require('./i18n');
const COMMAND='csapatkereso';
const PREFIX='nexa_lfg:';
const locks=new Map();
const cooldown=new Map();
const tr=(hu,a,b)=>hu?a:b;
function buildCommand(){
  return new SlashCommandBuilder().setName(COMMAND).setDescription('Csapattársak keresése játékhoz vagy közös programhoz.')
    .setDescriptionLocalizations({'en-US':'Find teammates for a game or community activity.','en-GB':'Find teammates for a game or community activity.'})
    .setDMPermission(false)
    .addStringOption(o=>o.setName('jatek').setDescription('Játék vagy program neve.').setDescriptionLocalizations({'en-US':'Game or activity name.','en-GB':'Game or activity name.'}).setRequired(true).setMaxLength(100))
    .addIntegerOption(o=>o.setName('letszam').setDescription('Teljes létszám, téged is beleértve.').setDescriptionLocalizations({'en-US':'Total capacity including you.','en-GB':'Total capacity including you.'}).setRequired(true).setMinValue(2).setMaxValue(20))
    .addStringOption(o=>o.setName('leiras').setDescription('Opcionális információ a csapatnak.').setDescriptionLocalizations({'en-US':'Optional details for the group.','en-GB':'Optional details for the group.'}).setMaxLength(700))
    .addIntegerOption(o=>o.setName('percek').setDescription('Jelentkezési idő percben (alap: 60).').setDescriptionLocalizations({'en-US':'Signup window in minutes (default 60).','en-GB':'Signup window in minutes (default 60).'}).setMinValue(5).setMaxValue(1440))
    .addChannelOption(o=>o.setName('hangcsatorna').setDescription('Hangcsatorna; alapból az aktuális hangcsatornád.').setDescriptionLocalizations({'en-US':'Voice channel; defaults to your current voice channel.','en-GB':'Voice channel; defaults to your current voice channel.'}).addChannelTypes(ChannelType.GuildVoice,ChannelType.GuildStageVoice));
}
function canUseVoice(channel,member,guildId){
  if(!channel||channel.guildId!==guildId||![ChannelType.GuildVoice,ChannelType.GuildStageVoice].includes(channel.type)||!member)return false;
  const permissions=channel.permissionsFor(member);
  return Boolean(permissions?.has(PermissionFlagsBits.ViewChannel)&&permissions.has(PermissionFlagsBits.Connect));
}
function buttonId(action,state){return PREFIX+[action,state.host,state.capacity,state.expires].join(':');}
function payload(state,hu,now=Date.now()){
  const expired=now>=state.expires*1000;
  const closed=Boolean(state.closed)||expired;
  const full=state.members.length>=state.capacity;
  const status=closed?tr(hu,'Lezárva','Closed'):full?tr(hu,'Megtelt','Full'):tr(hu,'Jelentkezés nyitva','Open for signups');
  const embed=new EmbedBuilder().setColor(closed?0x64748b:full?0x22c55e:0x9333ea)
    .setTitle('🎮 '+tr(hu,'NEXA | Csapatkereső','NEXA | Looking for group'))
    .setDescription('**'+state.game+'**'+(state.description?'\n\n'+state.description:''))
    .addFields(
      {name:tr(hu,'Szervező','Host'),value:'<@'+state.host+'>',inline:true},
      {name:tr(hu,'Létszám','Capacity'),value:state.members.length+' / '+state.capacity+' · '+tr(hu,'Szabad hely: ','Free slots: ')+(state.capacity-state.members.length),inline:true},
      {name:tr(hu,'Résztvevők','Participants'),value:state.members.map(id=>'<@'+id+'>').join('\n')},
      {name:tr(hu,'Állapot','Status'),value:status+' · <t:'+state.expires+':R>'})
    .setFooter({text:'NEXA • LFG'});
  if(state.voiceId)embed.addFields({name:tr(hu,'🔊 Hangcsatorna','🔊 Voice channel'),value:'<#'+state.voiceId+'>'});
  const row=new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(buttonId('join',state)).setLabel(tr(hu,'Csatlakozás','Join')).setStyle(ButtonStyle.Success).setDisabled(closed||full),
    new ButtonBuilder().setCustomId(buttonId('leave',state)).setLabel(tr(hu,'Kilépés','Leave')).setStyle(ButtonStyle.Secondary).setDisabled(closed),
    new ButtonBuilder().setCustomId(buttonId('close',state)).setLabel(tr(hu,'Lezárás','Close')).setStyle(ButtonStyle.Danger).setDisabled(closed));
  return {embeds:[embed],components:[row],allowedMentions:{parse:[]}};
}
function change(state,action,userId,staff,now=Date.now()){
  if(state.closed||now>=state.expires*1000)return 'expired';
  if(action==='close'){if(userId!==state.host&&!staff)return 'denied';state.closed=true;return 'ok';}
  if(action==='join'){if(state.members.includes(userId))return 'already';if(state.members.length>=state.capacity)return 'full';state.members.push(userId);return 'ok';}
  if(action==='leave'){if(userId===state.host)return 'host';if(!state.members.includes(userId))return 'absent';state.members=state.members.filter(id=>id!==userId);return 'ok';}
  return 'invalid';
}
function parseMessage(message,customId){
  const match=/^nexa_lfg:(join|leave|close):(\d{16,22}):(\d{1,2}):(\d{9,12})$/.exec(customId);
  const embed=message.embeds?.[0];
  const buttons=message.components?.[0]?.components||[];
  if(!match||embed?.footer?.text!=='NEXA • LFG'||!buttons.some(b=>b.customId===customId)||![4,5].includes(embed.fields?.length))return null;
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
  const voiceId=embed.fields.length===5?/^<#(\d{16,22})>$/.exec(embed.fields[4].value||'')?.[1]:null;
  if(embed.fields.length===5&&!voiceId)return null;
  return {action,host,capacity,expires,members,game,description:detail,voiceId:voiceId||null,closed:buttons.every(b=>b.disabled)};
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
  const member=i.guild.members.cache.get(i.user.id)||await i.guild.members.fetch(i.user.id).catch(()=>null);
  const current=i.guild.voiceStates.cache.get(i.user.id)?.channel;
  if(chosen&&!canUseVoice(chosen,member,i.guildId))return i.reply({content:tr(hu,'Ehhez a hangcsatornához nincs meg a megtekintési és csatlakozási jogosultságod.','You need view and connect permissions for that voice channel.'),flags:MessageFlags.Ephemeral});
  const voice=chosen||(canUseVoice(current,member,i.guildId)?current:null);
  const state={voiceId:voice?.id||null,host:i.user.id,capacity:i.options.getInteger('letszam',true),expires:Math.floor(now/1000)+(i.options.getInteger('percek')||60)*60,members:[i.user.id],game,description:(i.options.getString('leiras')||'').trim(),closed:false};
  cooldown.set(key,now+60000);
  try{return await i.reply(payload(state,hu,now));}catch(e){cooldown.delete(key);throw e;}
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
    const message=await i.channel.messages.fetch({message:key,force:true});
    const state=parseMessage(message,i.customId);
    if(!state)return feedback(tr(hu,'Ez a panel már nem használható.','This panel is no longer available.'));
    const staff=Boolean(i.memberPermissions?.has(PermissionFlagsBits.ManageMessages));
    const result=change(state,state.action,i.user.id,staff);
    if(result==='ok')return await message.edit(payload(state,hu));
    if(result==='expired'){if(!state.closed){state.closed=true;await message.edit(payload(state,hu));}return feedback(tr(hu,'A jelentkezés lezárult.','Signups are closed.'));}
    const responses={denied:tr(hu,'Csak a szervező vagy moderátor zárhatja le.','Only the host or a moderator can close this group.'),already:tr(hu,'Már jelentkeztél.','You already joined.'),full:tr(hu,'A csapat megtelt.','The group is full.'),host:tr(hu,'Szervezőként a lezárás gombot használd.','As host, use Close instead.'),absent:tr(hu,'Nem vagy a csapatban.','You are not in the group.')};
    return feedback(responses[result]||tr(hu,'Érvénytelen művelet.','Invalid action.'));
  }finally{release();if(locks.get(key)===current)locks.delete(key);}
}
module.exports={COMMAND,PREFIX,buildCommand,handleCommand,handleButton,change,parseMessage,payload,canUseVoice};
