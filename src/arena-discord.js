'use strict';
const { SlashCommandBuilder, ChannelType, PermissionFlagsBits:P, MessageFlags, escapeMarkdown }=require('discord.js');
const {randomBytes}=require('node:crypto');
const core=require('./arena');
const {store}=core;
const PREFIX='arena:';
const drafts=new Map(), locks=new Map();
const tr=hu=>(a,b)=>hu?a:b;
const safe=v=>escapeMarkdown(v).replace(/@/g,'＠').replace(/</g,'‹');
const row=(...components)=>({type:1,components});
const button=(id,label,style=2)=>({type:2,style,custom_id:PREFIX+id,label});
const link=(url,label)=>({type:2,style:5,url,label});
const quiet={parse:[],repliedUser:false};
const card=(title,description,components=[],fields=[],footer='NEXA  /  ARENA',color=0x218eff)=>({
  embeds:[{title,description,color,fields,footer:{text:footer}}],components,allowedMentions:quiet
});
const mention=p=>'<@'+p.id+'>';
const duel=s=>s.size+'v'+s.size;
const jump=r=>'https://discord.com/channels/'+[r.guild_id,r.channel_id,r.message_id].join('/');
function buildCommand(){
  return new SlashCommandBuilder().setName('arena').setDescription('Bajnokság megnyitása vagy új verseny előkészítése a csatornában.')
    .setDMPermission(false)
    .addStringOption(o=>o.setName('nev').setDescription('Új verseny vagy játék neve. Hagyd üresen a mostani versenyhez.').setMaxLength(60))
    .addIntegerOption(o=>o.setName('csapat').setDescription('Játékosok száma csapatonként. Alapból 1v1.')
      .addChoices(...[1,2,3,5].map(x=>({name:x+'v'+x,value:x}))))
    .addIntegerOption(o=>o.setName('letszam').setDescription('Maximális nevezőszám, teljes csapatokra osztva.').setMinValue(2).setMaxValue(32));
}
function web(r,t) {
  const url=new URL('/arena/'+r.guild_id+'/'+r.id,require('./config').dashboardUrl());
  return url.protocol==='https:'?[link(url.href,t('Élő ágrajz ↗','Live bracket ↗'))]:[];
}
function team(s,n,t,full=false) {
  if(n==null)return '…';
  const members=s.teams[n].map(id=>'<@'+id+'>').join(' ');
  return s.size===1 ? members : 'T'+(n+1)+(full?' '+members:'');
}
function versus(s,m,t) {return team(s,m.a,t)+'  vs  '+team(s,m.b,t);}
function publicPanel(r) {
  const s=r.data,t=tr(s.hu),id=r.id+':',live=s.phase==='live';
  const fields=[],buttons=[],parts=[];
  const footer='NEXA  /  ARENA     •     '+duel(s)+'     •     '+core.phaseText(s,s.hu);
  if(s.phase==='open'){
    const left=s.limit-s.players.length, bar=Math.floor(14*s.players.length/s.limit);
    parts.push(`**${s.players.length} / ${s.limit}** ${t('játékos','players')}   \u2002 `+'▰'.repeat(bar)+'▱'.repeat(14-bar));
    parts.push(left?t('Nevezz egy gombnyomással. A sorsolást a szervező indítja.','Join with one click. The organizer starts the draw.'):
      t('Megtelt. Lemondáskor a várólista első tagja kerül be.','Full. The first reserve moves up if someone leaves.'));
    if(s.players.length)fields.push({name:t('Nevezők','Entrants'),value:s.players.map(mention).join(' ')});
    if(s.reserves.length)fields.push({name:t('Várólista','Waitlist'),value:s.reserves.map(mention).join(' ')});
    buttons.push(button(id+'join',left?t('Nevezek','Join'):t('Várólista','Waitlist'),3),button(id+'leave',t('Visszalépés','Withdraw')));
  } else if (live) {
    const active=core.matches(s).filter(core.ready);
    const total=s.teams.length-1,played=core.matches(s).filter(m=>m.win!=null && m.via!=='bye').length;
    parts.push(`**${played} / ${total}** ${t('meccs lezárva','matches complete')} · ${s.players.length} ${t('játékos','players')}`);
    parts.push(t('A **Meccsem** gombbal jelöld a győztest. A két oldal egyező döntése továbbjuttatja.','Use **My match** to pick the winner. Both sides must agree to advance.'));
    for (const [i,round] of s.rounds.entries()){
      const lines=round.filter(core.ready).map(m=>'`#'+m.id+'`  '+versus(s,m,t)+
        (core.disputed(m)?'  ⚠️ '+t('Vita','Dispute'):Object.keys(m.reports).length?'  ⏳':''));
      for(let j=0;j<lines.length;j+=8)fields.push({name:core.roundName(s,i,s.hu),value:lines.slice(j,j+8).join('\n')});
    }
    if (s.size>1) {
      const teams=[...new Set(active.flatMap(m=>[m.a,m.b]))];
      const lines=teams.map(n=>team(s,n,t,true));
      for(let j=0;j<lines.length;j+=Math.floor(32/s.size))fields.push({name:t('Pályán','Playing'),value:lines.slice(j,j+Math.floor(32/s.size)).join('\n')});
    }
    buttons.push(button(id+'mine',t('Meccsem','My match'),1));
  } else if(s.phase==='done') {
    const final=s.rounds.at(-1)[0],win=final.win;
    parts.push('🥇 **'+t('Bajnok','Champion')+'**\n'+team(s,win,t,true),
      '🥈 '+t('Második hely','Runner-up')+'\n'+team(s,win===final.a?final.b:final.a,t,true));
    const semi=s.rounds.at(-2)?.filter(m=>m.via!=='bye').map(m=>team(s,m.win===m.a?m.b:m.a,t,true));
    if(semi?.length)parts.push('🥉 '+t('Elődöntősök','Semifinalists')+'\n'+semi.join('\n'));
  } else parts.push(t('A szervező visszavonta a versenyt.','The organizer cancelled this tournament.'));
  if (s.phase==='open'||live)buttons.push(button(id+'staff',t('Szervezés','Organize')));
  if(s.phase!=='cancelled')buttons.push(...web(r,t));
  return card('🏆  '+safe(s.title),parts.join('\n\n'),buttons.length?[row(...buttons)]:[],fields,footer,s.phase==='done'?0xffc767:0x168afa);
}

async function access(guild,channel,user) {
  const services=require('./platform-core');
  if(!guild || !channel || channel.guildId!==guild.id || channel.type!==ChannelType.GuildText || user.bot)
    throw new core.ArenaError('Használj szerveres szövegcsatornát.','Use a server text channel.');
  const member=await services.member(guild,user.id);
  if(!channel.permissionsFor(member)?.has([P.ViewChannel,P.ReadMessageHistory]))
    throw new core.ArenaError('Nincs hozzáférésed ehhez a panelhez.','This panel is unavailable.');
  await require('./platform-moderation').commandAccess({guild,guildId:guild.id,user,commandName:'arena'});
  return {id:user.id,name:member.displayName||user.username,canPost:channel.permissionsFor(member).has(P.SendMessages),
    staff:guild.ownerId===user.id||member.permissions.has(P.ManageGuild)||member.permissions.has(P.ManageEvents)};
}
function ensurePost(i,actor) {
  core.staff(actor);
  const channel=i.channel;
  if (!channel.permissionsFor(i.guild.members.me)?.has([P.ViewChannel,P.SendMessages,P.EmbedLinks,P.ReadMessageHistory]) ||
    !actor.canPost)
    throw new core.ArenaError('Ellenőrizd az üzenetküldési, előzmény- és beágyazási jogokat.','Check Send Messages, Read Message History and Embed Links permissions.');
}
function organize(r,t) {
  const s=r.data,prefix=r.id+':',rev=':'+r.revision;
  const actions=[button(prefix+'repair'+rev,t('Panel frissítése','Refresh panel'))];
  if(s.phase==='open')actions.unshift(button(prefix+'start'+rev,t('Sorsolás és indítás','Draw and start'),1));
  actions.push(button(prefix+'cancel',t('Visszavonás','Cancel tournament'),4));
  const controls=[row(...actions)];
  const open=core.matches(s).filter(core.ready);
  if(open.length){
    const short=n=>s.size===1?s.players.find(p=>p.id===s.teams[n][0]).name:'T'+(n+1);
    controls.unshift(row({type:3,custom_id:PREFIX+prefix+'select',placeholder:t('Döntés egy meccsről','Resolve a match'),
      options:open.map(m=>({label:('M'+m.id+'  '+short(m.a)+'  vs  '+short(m.b)).slice(0,98),value:String(m.id),
        description:core.disputed(m)?t('⚠ Eltérő eredmények','⚠ Conflicting results'):t('Szervezői döntés','Organizer decision')}))}));
  }
  return card('⚙  '+safe(s.title),s.phase==='open'?
    t('Az indítás lezárja a nevezést és véletlenszerűen alakítja ki a csapatokat és a párokat.','Starting closes registration and randomly draws teams and opponents.')+
      '\n**'+s.players.length+' / '+s.limit+'**  ·  '+duel(s)+'  ·  '+t('Várólista','Waitlist')+' '+s.reserves.length :
    t('Vita vagy távolmaradás esetén itt dönthetsz. A döntés végleges.','Resolve disputes or no-shows here. Decisions are final.'),controls);
}
function pick(r,m,admin,t) {
  if(!core.ready(m))core.stale();
  const s=r.data,prefix=r.id+':'+(admin?'decide':'report')+':'+m.id+':';
  const slot=n=>team(s,n,t,true);
  const choice=(n,key)=>button(prefix+n+(admin?':'+r.revision:''),key+'  ·  '+t('Győztes','Winner'),1);
  const lines=['**A**   '+slot(m.a),'**B**   '+slot(m.b)];
  for(const key of ['a','b']) if(m.reports[key]!=null)lines.push(key.toUpperCase()+t(' jelölése',' picked')+' → '+(m.reports[key]===m.a?'A':'B'));
  lines.push(admin?t('Végleges szervezői döntés. Ki jut tovább?','Final organizer decision. Who advances?'):
    t('Csapatonként egy szavazat adható le. Ki nyert?','One report per side. Who won?'));
  return card('⚔  '+safe(s.title)+'  /  #'+m.id,lines.join('\n'),[row(choice(m.a,'A'),choice(m.b,'B'))]);
}
function mine(r,actor,t) {
  const s=r.data,n=core.teamOf(s,actor.id);
  if(n<0)return t('Nem vagy a kisorsolt játékosok között.','You are not in the draw.');
  const match=core.matches(s).find(m=>m.win==null && [m.a,m.b].includes(n));
  if(!match)return t('Véget ért számodra a verseny. Az ágrajzon megnézheted az eredményeket.','Your run has ended. Check the bracket for results.');
  if(!core.ready(match))return t('Továbbjutottál. Még nincs meg az ellenfeled.','You advanced. Waiting for your opponent.');
  if(core.disputed(match))return t('A két eredmény eltér. A szervező dönt.','The reports disagree. An organizer will decide.');
  if(match.reports[match.a===n?'a':'b']!=null)return t('Az eredményt rögzítettem. Várunk az ellenfélre.','Result recorded. Waiting for the other side.');
  return pick(r,match,false,t);
}

function serial(key,work) {
  const operation=(locks.get(key)||Promise.resolve()).catch(()=>{}).then(work);
  locks.set(key,operation);
  return operation.finally(()=>{if(locks.get(key)===operation)locks.delete(key);});
}
function panelLinks(r,t) {
  return row(link(jump(r),t('Discord-panel','Discord panel')),...web(r,t));
}
async function slash(i,actor,hu,t) {
  const title=i.options.getString('nev');
  if(!title) {
    const current=await store.current(i.guildId,i.channelId);
    if(!current)return t('Itt még nincs verseny. Egy szervező az `/arena nev` mezővel készíthet újat.','No tournament yet. An organizer can use `/arena name` to create one.');
    const {data:s}=current;
    const rows=[panelLinks(current,t)];
    if(actor.staff)rows.push(row(['open','live'].includes(s.phase)
      ?button(current.id+':staff',t('Szervezés','Organize'))
      :button(current.id+':repair:'+current.revision,t('Panel frissítése','Refresh panel'))));
    return card('🏆  '+safe(s.title),core.phaseText(s,hu)+'  ·  '+duel(s)+'  ·  '+s.players.length+' / '+s.limit,rows);
  }
  ensurePost(i,actor);
  const data=core.create(title,i.options.getInteger('csapat')??1,i.options.getInteger('letszam'),hu);
  const key=randomBytes(8).toString('hex');
  for(const [id,d] of drafts)if(d.until<Date.now()||drafts.size>=300)drafts.delete(id);
  drafts.set(key,{data,user:actor.id,guild:i.guildId,channel:i.channelId,until:Date.now()+180000});
  return card('🏆  '+safe(data.title),'**'+duel(data)+'**  ·  '+data.limit+' '+t('fő','players')+'  ·  <#'+i.channelId+'>\n\n'+
    t('Egyenes kiesés, véletlen sorsolás, legfeljebb 8 tartalék. A nevezési panelt csak jóváhagyás után küldöm ide.',
      'Single elimination, random draw, up to 8 reserves. Confirm to post the signup panel here.'),
    [row(button(key+':publish',t('Nevezés megnyitása','Open registration'),3))]);
}
async function component(i,actor,t) {
  const [,id,kind,a,b,c]=i.customId.split(':');
  if(!/^[a-f0-9]{16}$/.test(id))core.stale();
  if(kind==='publish'){
    ensurePost(i,actor);
    const draft=drafts.get(id);
    if(!draft || draft.until<Date.now() || draft.user!==actor.id || draft.channel!==i.channelId || draft.guild!==i.guildId)core.stale();
    drafts.delete(id);
    const created=await store.publish(i.guildId,i.channelId,draft.data,r=>i.channel.send(publicPanel(r)));
    return card('🏆  '+safe(created.data.title),t('Megnyílt a nevezés.','Registration is open.'),[panelLinks(created,t)]);
  }
  const r=await store.get(i.guildId,id);
  if(!r || r.channel_id!==i.channelId || (kind!=='repair' && !['open','live'].includes(r.data.phase)))core.stale();
  if(!i.message.flags?.has(MessageFlags.Ephemeral) && r.message_id!==i.message.id)core.stale();
  if(kind==='mine')return mine(r,actor,t);
  if(!['join','leave','report'].includes(kind))core.staff(actor);
  if(kind==='staff')return organize(r,t);
  if(kind==='cancel')return card(safe(r.data.title),t('Biztosan visszavonod a versenyt? Ez végleges.','Cancel this tournament permanently?'),
    [row(button(id+':confirm:'+r.revision,t('Igen, visszavonom','Confirm cancellation'),4))]);
  if(kind==='select')return pick(r,core.matches(r.data).find(m=>m.id===Number(i.values?.[0])),true,t);
  if (['start','confirm','repair'].includes(kind) && Number(a)!==r.revision || kind==='decide' && Number(c)!==r.revision)core.stale();
  if(kind==='repair'){
    ensurePost(i,actor);
    try { await i.channel.messages.edit(r.message_id,publicPanel(r)); }
    catch (error) {
      // Only a confirmed deleted message may be replaced, never a permission or network error.
      if(error.code!==10008)throw error;
      await store.attach(r,await i.channel.send(publicPanel(r)));
    }
    return t('A panel naprakész.','Panel refreshed.');
  }
  if(!['join','leave','start','confirm','report','decide'].includes(kind))core.stale();
  const next=await store.update(r,actor,{kind:kind==='confirm'?'cancel':kind,match:Number(a),winner:Number(b)});
  const s=next.data;
  try {await i.channel.messages.edit(r.message_id,publicPanel(next));}
  catch {
    return t('A módosítást mentettem, de a panel nem frissült. Szervezőként használd az /arena → Szervezés → Panel frissítése gombot.',
      'Saved, but the panel failed to refresh. Organizers can use /arena → Organize → Refresh panel.');
  }
  if(kind==='join'){
    const n=s.reserves.findIndex(p=>p.id===actor.id);
    return n>=0?t('Várólistás helyed','Your waitlist position')+'  #'+(n+1):t('Nevezésed megvan.','You are registered.');
  }
  if(kind==='leave')return t('Visszaléptél.','You withdrew.');
  if(kind==='start')return t('Elindult a verseny.','Tournament started.');
  if(kind==='confirm')return t('A versenyt visszavontad.','Tournament cancelled.');
  const m=core.matches(s).find(m=>m.id===Number(a));
  if(m.win!=null)return s.phase==='done'?t('Megvan a bajnok!','Champion crowned!'):t('A győztes továbbjutott.','Winner advanced.');
  return core.disputed(m)?t('Eltérnek az eredmények. A szervező dönt.','Reports differ. An organizer will decide.'):
    t('Várunk az ellenfél megerősítésére.','Waiting for the other side.');
}
async function handle(i) {
  const hu=require('./i18n').localeFor(i.guildId)==='hu',t=tr(hu);
  const privateButton=i.message?.flags?.has(MessageFlags.Ephemeral);
  if(privateButton)await i.deferUpdate();
  else await i.deferReply({flags:MessageFlags.Ephemeral});
  let answer;
  try {
    const actor=await access(i.guild,i.channel,i.user);
    answer=await serial(i.guildId+':'+i.channelId,()=>i.isChatInputCommand()?slash(i,actor,hu,t):component(i,actor,t));
  } catch(e) {
    if(e instanceof core.ArenaError)answer=t(e.hu,e.message);
    else if(e.status===403 || e.status===404)answer=t('Nincs jogosultságod az Arénához.','You do not have access to Arena.');
    else {
      console.warn('NEXA Arena operation failed',Number(e.code||e.status)||'unavailable');
      answer=t('Az Aréna most nem elérhető. Ellenőrizd a panelt az /arena paranccsal.','Arena unavailable. Check the panel with /arena.');
    }
  }
  return i.editReply(typeof answer==='string'?{content:answer,embeds:[],components:[],allowedMentions:quiet}:{...answer,content:null});
}
function start() {
  const sweep=()=>store.cleanup().catch(()=>console.warn('NEXA Arena storage unavailable'));
  void sweep();
  setInterval(sweep,86400000).unref();
}
module.exports={PREFIX,handle,access,buildCommand,publicPanel,start,organize,mine};
