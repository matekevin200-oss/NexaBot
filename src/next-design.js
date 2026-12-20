const d=require('discord.js'),core=require('./platform-core');
const loaded=new Map(),cache=new Map(),DEFAULT={accent:'#7d70ff',ticketColor:'#7d70ff',moderationColor:'#f0aa53',welcomeColor:'#75d6eb',header:'NEXA',icon:'',footer:'NEXA · Connected community',language:'en',componentsV2:true,claim:'',close:'',transfer:'',participant:''};
let activeTheme=()=>null;
function setThemeReader(reader) { activeTheme=reader; }
function get(id) {
  const local=cache.get(id)||(id?{...DEFAULT,language:require('./config').getGuildConfig(id).language}:DEFAULT);
  const theme=activeTheme(id);
  return theme?{...local,accent:theme.accent,ticketColor:theme.accent,welcomeColor:theme.accent,moderationColor:theme.accent}:local;
}
async function load(id){if(!id)return DEFAULT;if(Date.now()-(loaded.get(id)||0)<30000&&cache.has(id))return get(id);try{const p=await core.prefs(id),style={...DEFAULT,language:require('./config').getGuildConfig(id).language,...p.config.discordAppearance};cache.set(id,style);loaded.set(id,Date.now());return get(id);}catch{return get(id);}}
async function save(guild,actor,input,revision){await core.manager(guild,actor);const p=await core.prefs(guild.id),next={};for(const k of ['accent','ticketColor','moderationColor','welcomeColor']){if(!/^#[0-9a-f]{6}$/i.test(String(input[k])))core.fail(400,'Invalid color / Hibás szín.',k);next[k]=input[k];}for(const [k,max]of [['header',80],['icon',12],['footer',160],['claim',40],['close',40],['transfer',40],['participant',40]]){next[k]=String(input[k]||'').trim();if(next[k].length>max)core.fail(400,'Label too long / Túl hosszú felirat.',k);}if(!['en','hu'].includes(input.language))core.fail(400,'Invalid language.');next.language=input.language;next.componentsV2=input.componentsV2===true;const r=await core.savePrefs(guild.id,Number(revision),{...p.config,discordAppearance:next});cache.set(guild.id,{...DEFAULT,...next});loaded.set(guild.id,Date.now());await core.audit('discord_appearance_saved',{guildId:guild.id,actorId:actor});return r;}
const clean=(v,max)=>String(v??'').replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u,'').trim().slice(0,max)||'—';
function embed(title,description,color=0x7d70ff,guildId=null){const s=get(guildId);return new d.EmbedBuilder().setColor(color||s.accent).setAuthor({name:(s.icon?s.icon+' ':'')+(s.header||'NEXA')}).setTitle(clean(title,256)).setDescription(String(description||'—').slice(0,4000)).setFooter({text:s.footer||DEFAULT.footer}).setTimestamp();}
function card(title,description,rows=[],{guildId=null,color=null,footer=null,image=null,thumbnail=null}={}){const s=get(guildId),container=new d.ContainerBuilder().setAccentColor(color||parseInt(s.accent.slice(1),16));const heading=clean((s.icon?s.icon+' ':'')+(s.header||'NEXA'),100)+'\n## '+clean(title,160);container.addTextDisplayComponents(new d.TextDisplayBuilder().setContent(heading));container.addSeparatorComponents(new d.SeparatorBuilder().setDivider(true));const content=new d.TextDisplayBuilder().setContent(String(description||'—').slice(0,3000));if(thumbnail)container.addSectionComponents(new d.SectionBuilder().addTextDisplayComponents(content).setThumbnailAccessory(new d.ThumbnailBuilder().setURL(thumbnail)));else container.addTextDisplayComponents(content);if(image)container.addMediaGalleryComponents(new d.MediaGalleryBuilder().addItems(new d.MediaGalleryItemBuilder().setURL(image)));for(const row of rows.slice(0,5))container.addActionRowComponents(row);container.addSeparatorComponents(new d.SeparatorBuilder().setDivider(true));container.addTextDisplayComponents(new d.TextDisplayBuilder().setContent('-# '+clean(footer||s.footer||DEFAULT.footer,160)));return{flags:d.MessageFlags.IsComponentsV2,components:[container],allowedMentions:{parse:[]}};}
function legacyV2(payload,guildId=null){const embeds=(payload.embeds||[]).map(e=>e.toJSON?e.toJSON():e);const title=embeds[0]?.title||'NEXA';const text=[payload.content,...embeds.map(e=>[e.description,...(e.fields||[]).map(f=>'**'+f.name+'**\n'+f.value)].filter(Boolean).join('\n\n'))].filter(Boolean).join('\n\n');const body=card(title,text,payload.components||[],{guildId,color:embeds[0]?.color,image:embeds[0]?.image?.url,thumbnail:embeds[0]?.thumbnail?.url});if(payload.flags)body.flags|=Number(payload.flags);return body;}
function prepareEdit(message,payload,guildId=null){const isV2=Boolean(Number(message?.flags?.bitfield||message?.flags||0)&d.MessageFlags.IsComponentsV2),nextV2=Boolean(Number(payload.flags?.bitfield||payload.flags||0)&d.MessageFlags.IsComponentsV2);if(nextV2)return{...payload,content:null,embeds:[]};if(isV2)return{...legacyV2(payload,guildId),content:null,embeds:[]};return payload;}
function feedback(message,guildId=null,compact=false) {
  const text=String(message||'').trim();
  const error=/^(?:❌|⛔|🔒)|(?:Váratlan hiba|Unexpected error)/i.test(text);
  const warning=/^⚠/.test(text),success=/^(?:✅|✓)/.test(text);
  const sensitive=/(?:postgres(?:ql)?:\/\/|Bearer\s+\S+|(?:sk-|whsec_)[\w-]{12,}|stack trace)/i.test(text);
  const allowedMentions={parse:[]};
  if (compact && !error && !warning && !sensitive && text && text.length<=240 && !/[\r\n]|https?:\/\//i.test(text)) {
    return {content:text,allowedMentions};
  }
  const s=get(guildId),hu=s.language==='hu';
  const title=error?(hu?'A művelet nem hajtható végre':'Action unavailable')
    :warning?(hu?'Ellenőrzés szükséges':'Review needed')
    :success?(hu?'Sikeres művelet':'Action completed'):(hu?'Műveleti visszajelzés':'Operation result');
  const safe=sensitive?(hu?'A kérés nem fejezhető be. A részletek a védett hibanaplóban találhatók.'
    :'The request could not be completed. Details are in the protected error log.'):clean(text,3800);
  return {embeds:[embed(title,safe,error?0xe56a7b:warning?0xf0aa53:success?0x45c9a4:parseInt(s.accent.slice(1),16),guildId)],allowedMentions};
}
function install(i) {
  if (i.nexaDesignInstalled) return;
  i.nexaDesignInstalled=true;
  for (const key of ['reply','editReply','followUp','update']) {
    if (typeof i[key]!=='function') continue;
    const original=i[key].bind(i);
    i[key]=async payload=>{
      if (typeof payload==='string') payload={content:payload};
      const flags=Number(payload?.flags?.bitfield??payload?.flags??0);
      if (payload?.content && !payload.embeds?.length && !payload.files?.length && !(flags&d.MessageFlags.IsComponentsV2)) {
        const {content,embeds,...rest}=payload;
        const ephemeral=key==='editReply'?i.ephemeral:(flags&d.MessageFlags.Ephemeral);
        const mentions=rest.allowedMentions;
        const compact=ephemeral && key!=='update' && !embeds && !rest.components &&
          !mentions?.users?.length && !mentions?.roles?.length && !mentions?.parse?.length;
        payload={...feedback(content,i.guildId,compact),...rest};
        if (key==='editReply' && payload.content) payload.embeds=[];
      }
      if (key==='update') payload=prepareEdit(i.message,payload,i.guildId);
      return original(payload);
    };
  }
}
function moderation(guild,actor,target,action,reason,caseId){const hu=get(guild.id).language==='hu';return embed('NEXA MODERATION',hu?'Rögzített moderációs intézkedés.':'Recorded moderation action.',parseInt(get(guild.id).moderationColor.slice(1),16),guild.id).addFields({name:hu?'Művelet':'Action',value:clean(action,200),inline:true},{name:hu?'Ügyazonosító':'Case ID',value:'NX-'+String(caseId).slice(0,30),inline:true},{name:hu?'Érintett':'Member',value:String(target.id||target),inline:true},{name:hu?'Végrehajtó':'Moderator',value:String(actor.id||actor),inline:true},{name:hu?'Indok':'Reason',value:String(reason||'—').slice(0,1000)});}
const COMPACT_TICKET_GUILD='1461695326409719966';
async function ticketRequester(guild,ownerId){
 const id=String(ownerId||'');if(!/^\d{16,22}$/.test(id))return null;
 const cached=guild.members?.cache?.get(id)?.user||guild.client?.users?.cache?.get(id);
 if(cached)return cached;
 return await guild.client?.users?.fetch(id).catch(()=>null)||null;
}
function ticketOpeningText(template,values){return String(template||'').replace(/\{(tag|username|server|ticketId|category|subject)\}/g,(_,key)=>String(values[key]??''));}
function ticket(ticket,guild,rows=[],requester=null){
 const config=require('./config').getGuildConfig(guild.id),options=config.tickets||{},s=get(guild.id),banner=config.branding?.ticketImageUrl,hu=ticket.form_data?.language ? ticket.form_data.language==='hu' : s.language==='hu'||String(guild.preferredLocale||'').toLowerCase().startsWith('hu'),created=ticket.created_at?Math.floor(new Date(ticket.created_at).getTime()/1000):null;
 const categoryLabels=hu?{support:'Segítségkérés',application:'Jelentkezés',report:'Bejelentés',purchase:'Vásárlás',partnership:'Partnerség',other:'Egyéb ügy'}:{support:'Support',application:'Application',report:'Report',purchase:'Purchase',partnership:'Partnership',other:'Other'};
 const statusLabels=hu?{open:'nyitott',pending:'függőben',closed:'lezárt',deleted:'törölt',deleting:'törlés folyamatban'}:{};
 const priorityLabels=hu?{low:'alacsony',normal:'normál',high:'magas',urgent:'sürgős'}:{};
 const key=String(ticket.category||'').toLowerCase(),category=categoryLabels[key]||clean(ticket.category,80),status=statusLabels[ticket.status]||clean(ticket.status||'open',30),priority=priorityLabels[ticket.priority]||clean(ticket.priority||'normal',30);
 const rawTitle=ticket.subject||categoryLabels[key]||ticket.category||'Ticket';
 if(ticket.status==='closed')for(const c of rows.flatMap(r=>r.components||[]))if(c.data?.custom_id==='ticket_claim')c.setDisabled(true);
 if(guild.id===COMPACT_TICKET_GUILD){
  const subject=d.escapeMarkdown(clean(rawTitle,120));
  const title='NX-'+ticket.id+' · '+subject;
  const summary=[category,status,priority,ticket.claimed_by ? '<@'+ticket.claimed_by+'>' : ''].filter(Boolean).join(' · ');
  const details=Object.entries(ticket.form_data?.extra||{}).filter(([,value])=>value).slice(0,5)
    .map(([label,value])=>'**'+d.escapeMarkdown(clean(label,50))+'** '+String(value).slice(0,180));
  const question=String(ticket.form_data?.content||'').trim().slice(0,1000);
  const description=[summary,question,...details].filter(Boolean).join('\n');
  const color=parseInt(s.ticketColor.slice(1),16);
  if(!s.componentsV2)return {embeds:[new d.EmbedBuilder().setColor(color).setTitle(title).setDescription(description)],
    components:rows,allowedMentions:{parse:[]}};
  const container=new d.ContainerBuilder().setAccentColor(color);
  container.addTextDisplayComponents(new d.TextDisplayBuilder().setContent('### '+title+'\n'+description));
  for(const row of rows.slice(0,5))container.addActionRowComponents(row);
  return {flags:d.MessageFlags.IsComponentsV2,components:[container],allowedMentions:{parse:[]}};
 }
 const ownerId=String(ticket.owner_id),user=requester||guild.members?.cache?.get(ownerId)?.user||guild.client?.users?.cache?.get(ownerId);
 const profile=options.openingProfile!==false&&/^\d{16,22}$/.test(ownerId);
 const username=user?.username||ownerId,displayName=user?.globalName||username;
 const safeName=value=>d.escapeMarkdown(String(value||'').slice(0,80));
 const avatar=profile?(user?.displayAvatarURL?.({extension:'png',size:256})||'https://cdn.discordapp.com/embed/avatars/'+String((BigInt(ownerId)>>22n)%6n)+'.png'):null;
 const values={tag:'<@'+ownerId+'>',username:safeName(username),server:safeName(guild.name||'NEXA'),ticketId:'NX-'+ticket.id,category,subject:safeName(rawTitle)};
 const title=clean(ticketOpeningText(options.openingTitle||rawTitle,values),180);
 const metadata=[`**${hu?'Megnyitotta':'Opened by'}**  <@${ticket.owner_id}>${created?' · <t:'+created+':R>':''}`,`**${hu?'Kategória':'Category'}**  ${category}`,`**${hu?'Tárgy':'Subject'}**  ${safeName(rawTitle)}`,`**${hu?'Azonosító':'Case ID'}**  NX-${ticket.id}  ·  **${hu?'Állapot':'Status'}**  ${status}  ·  **${hu?'Prioritás':'Priority'}**  ${priority}`].join('\n');
 const defaultIntro=hu?'Üdvözlünk, {tag}! Köszönjük, hogy felkerested ügyfélszolgálatunkat. Kérjük, várj türelemmel az ügyintéző válaszára, és minden fontos információt ebben a privát ticketben adj meg.':'Welcome, {tag}! Thank you for contacting our support team. Please wait for an agent and provide all relevant details in this private ticket.';
 const intro=ticketOpeningText(options.openingText||defaultIntro,values).slice(0,1200);
 let body=(profile?'### '+(hu?'Ügyfélprofil':'Requester profile')+'\n**'+(hu?'Megjelenített név':'Display name')+'**  '+safeName(displayName)+'\n**Discord**  '+safeName(username)+'\n**Discord ID**  `'+ownerId+'`\n\n### '+(hu?'Ügyadatok':'Case details')+'\n':'')+metadata;if(ticket.claimed_by)body+=`\n**${hu?'Ügyintéző':'Assigned staff'}**  <@${ticket.claimed_by}>`;
 for(const [label,value]of Object.entries(ticket.form_data?.extra||{})){if(value)body+=`\n**${clean(label,80)}**  ${String(value).slice(0,500)}`;}
 if(ticket.form_data?.content)body+=`\n\n**${hu?'Leírás':'Description'}**\n${String(ticket.form_data.content).slice(0,1200)}`;
 if(s.componentsV2)return card('🎟️ '+title,intro+'\n\n'+body,rows,{guildId:guild.id,color:parseInt(s.ticketColor.slice(1),16),footer:'NEXA · '+(hu?'Ügykezelés':'Case management'),image:banner,thumbnail:avatar});
 const e=embed('🎟️ '+title,intro,parseInt(s.ticketColor.slice(1),16),guild.id).addFields({name:hu?'Megnyitotta':'Opened by',value:`<@${ticket.owner_id}>${created?' · <t:'+created+':R>':''}`,inline:true},{name:hu?'Kategória':'Category',value:category,inline:true},{name:hu?'Ügy':'Case',value:`NX-${ticket.id} · ${status} · ${priority}`,inline:true});
 e.addFields({name:hu?'Tárgy':'Subject',value:String(rawTitle).slice(0,200),inline:false});
 for(const [label,value]of Object.entries(ticket.form_data?.extra||{}).slice(0,10)){if(value)e.addFields({name:clean(label,80),value:String(value).slice(0,500),inline:false});}
 if(ticket.claimed_by)e.addFields({name:hu?'Ügyintéző':'Assigned staff',value:`<@${ticket.claimed_by}>`,inline:true});
 if(ticket.form_data?.content)e.addFields({name:hu?'Leírás':'Description',value:String(ticket.form_data.content).slice(0,1000),inline:false});
 if(profile){e.setThumbnail(avatar);e.addFields({name:hu?'Ügyfélprofil':'Requester profile',value:safeName(displayName)+' · '+safeName(username)+'\nDiscord ID: `'+ownerId+'`',inline:false});}
 if(banner)e.setImage(banner);
 return{embeds:[e],components:rows,allowedMentions:{parse:[]}};
}function announcement(kind,title,notes,guildId=null){const kinds={release:'PUBLIC PRODUCT UPDATE',feature:'NEW FEATURE',fix:'SERVICE FIX',maintenance:'MAINTENANCE',security:'SECURITY NOTICE',event:'COMMUNITY EVENT',support:'SUPPORT NOTICE'};if(!kinds[kind])core.fail(400,'Unknown announcement template.');if(kind==='release'){const rows=(Array.isArray(notes)?notes:[]).slice(0,6),hu=rows.map(n=>typeof n==='string'?n:n?.hu).filter(Boolean),en=rows.map(n=>typeof n==='string'?n:n?.en).filter(Boolean),container=new d.ContainerBuilder().setAccentColor(0x58b77c);container.addTextDisplayComponents(new d.TextDisplayBuilder().setContent('NEXA · RELEASE NOTES\n## '+clean(title,160)));container.addSeparatorComponents(new d.SeparatorBuilder().setDivider(true));container.addTextDisplayComponents(new d.TextDisplayBuilder().setContent('### MAGYAR\n'+(hu.length?hu.map(n=>'• '+String(n).slice(0,250)).join('\n'):'A NEXA felülete frissült.')));container.addSeparatorComponents(new d.SeparatorBuilder().setDivider(true));container.addTextDisplayComponents(new d.TextDisplayBuilder().setContent('### ENGLISH\n'+(en.length?en.map(n=>'• '+String(n).slice(0,250)).join('\n'):'The NEXA interface has been updated.')));container.addSeparatorComponents(new d.SeparatorBuilder().setDivider(true));container.addTextDisplayComponents(new d.TextDisplayBuilder().setContent('-# NEXA · PUBLIC UPDATE · '+new Date().toISOString().slice(0,10)));return{flags:d.MessageFlags.IsComponentsV2,components:[container],allowedMentions:{parse:[]}};}const colors={security:0xe56a7b,maintenance:0xf0aa53,fix:0x45c9a4};let text;if(notes.some(n=>n&&typeof n==='object')){const hu=notes.map(n=>n?.hu).filter(Boolean),en=notes.map(n=>n?.en).filter(Boolean);text=['🇭🇺 **Magyar**',...hu.map(n=>'• '+String(n).slice(0,250)),'','🇬🇧 **English**',...en.map(n=>'• '+String(n).slice(0,250))].join('\n');}else text=notes.map(n=>'• '+String(n).slice(0,250)).slice(0,12).join('\n');return card(title,text,[],{guildId,color:colors[kind],footer:'NEXA · '+kinds[kind]});}
async function prime(){const rows=(await core.query('SELECT guild_id,config FROM nexabot_platform_preferences LIMIT 3000')).rows;for(const r of rows){cache.set(r.guild_id,{...DEFAULT,language:require('./config').getGuildConfig(r.guild_id).language,...r.config.discordAppearance});loaded.set(r.guild_id,Date.now());}}
module.exports={setThemeReader,prime,announcement,DEFAULT,get,load,save,embed,card,legacyV2,prepareEdit,feedback,install,moderation,ticket,ticketRequester,ticketOpeningText,clean};
