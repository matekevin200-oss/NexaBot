'use strict';
const fs=require('node:fs/promises');
const {existsSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {PermissionFlagsBits,ChannelType}=require('discord.js');
const {getGuildConfig,getOwnerSettings,moduleEnabled}=require('./config');
const {isStaff}=require('./utils');
const run=promisify(execFile);
const W=1200,H=400,NAME='nexa-announcement.png';
const TOPICS=[
 ['rules','SZABÁLYZAT','RULES',/\b(szabalyzat|szabalyok|tilos|rules|rulebook|policy|iranyelvek)\b/u],
 ['maintenance','KARBANTARTÁS','MAINTENANCE',/\b(karbantartas|leallas|uzemszunet|maintenance|downtime|outage|hibajavitas|hiba)\b/u],
 ['giveaway','NYEREMÉNYJÁTÉK','GIVEAWAY',/\b(nyeremenyjatek|nyeremeny|sorsolas|giveaway|raffle|robux|nyertes)\b/u],
 ['recruit','TOBORZÁS','RECRUITMENT',/\b(toborzas|jelentkezes|tagfelvetel|tgf|recruitment|hiring|felvetel|staffkereses)\b/u],
 ['partner','PARTNERSÉG','PARTNERSHIP',/\b(partner|partnersag|partnerseg|egyuttmukodes|partnership|collaboration)\b/u],
 ['update','FEJLESZTÉSEK','UPDATES',/\b(fejlesztes|fejlesztesek|frissites|frissitese|ujdonsag|update|updates|changelog|release|verzio)\b/u],
 ['gaming','GAMING ESEMÉNY','GAMING EVENT',/\b(fortnite|valorant|roblox|minecraft|cs2|gta|gaming|verseny|ranked|rob run|counter strike)\b/u],
 ['event','KÖZÖSSÉGI ESEMÉNY','COMMUNITY EVENT',/\b(esemeny|event|program|meeting|talalkozo|bajnoksag|kozos jatek|unnepseg)\b/u],
 ['alert','FONTOS INFORMÁCIÓ','IMPORTANT NOTICE',/\b(fontos|figyelem|surgos|kozlemeny|important|urgent|warning|tajekoztato)\b/u]
];
function clean(s,max=300){return String(s||'').replace(/<[@#][!&]?\d+>|<a?:[^:>]+:\d+>|https?:\/\/\S+|@everyone|@here/gi,' ').replace(/[\x00-\x1f\x7f*\x60_~#]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);}
function norm(s){return String(s||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[_-]+/g,' ');}
function topicFor(title,body,channel,hu=true){
  const values=[norm(title),norm(channel),norm(body)];
  let winner=null,score=0;
  for(const item of TOPICS){
    const points=values.reduce((n,value,i)=>n+(item[3].test(value)?[8,4,2][i]:0),0);
    if(points>score){winner=item;score=points;}
  }
  return winner?{id:winner[0],label:winner[hu?1:2]}:{id:'general',label:hu?'BEJELENTÉS':'ANNOUNCEMENT'};
}
function color(s,fallback){return /^#[a-f0-9]{6}$/i.test(String(s||''))?String(s).slice(1).match(/../g).map(x=>parseInt(x,16)):fallback;}
function lines(s,max=26){
  const words=clean(s,78).toUpperCase().split(' ').filter(Boolean);
  const out=[];let line='';
  for(const word of words){
    if(line&&(line+' '+word).length>max){out.push(line);line='';}
    if(out.length>=2)break;
    if(word.length>max){out.push(word.slice(0,max-1)+'…');}
    else line+=(line?' ':'')+word;
    if(out.length>=2)break;
  }
  if(out.length<2&&line)out.push(line);
  if(out.length===2&&out.join(' ').length<words.join(' ').length&&!out[1].endsWith('…'))out[1]=out[1].slice(0,max-1).trimEnd()+'…';
  return out.length?out:['NEXA'];
}
function makeBackground(primary,accent,topic){
  const p=color(primary,[111,54,208]),a=color(accent,[184,110,255]),buf=Buffer.alloc(W*H*3);
  const codes={rules:1,maintenance:2,giveaway:3,recruit:4,partner:5,update:6,gaming:7,event:8,alert:9,general:0};
  const seed=codes[topic]||0;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const k=(y*W+x)*3;
    const glow=Math.exp(-((x-1030)**2/160000+(y-180)**2/80000));
    const glow2=Math.exp(-((x-110)**2/230000+(y-365)**2/42000));
    const diag=((x+y*(1.15+seed*.035)+seed*31)%82)<1.4;
    const dots=(x%37<2&&y%37<2);
    const edge=(x<8||y<5||y>=H-5);
    const stripe=(y>=337&&y<340&&x>=64&&x<790);
    const circle=Math.hypot(x-1005,y-200);
    const rings=(Math.abs(circle-138)<1.4||Math.abs(circle-158)<1.1||Math.abs(circle-181)<.9);
    const hatch=x>820&&((x+y*2+seed*17)%47)<1;
    for(let j=0;j<3;j++){
      const v=[9,12,22][j]+p[j]*(.05+.28*glow+.08*glow2)+a[j]*(.025+.055*glow)+(diag?8:0)+(dots?13:0)+(hatch?12:0);
      buf[k+j]=Math.min(255,Math.round(edge?a[j]*.82:stripe?a[j]*.65:rings?v+a[j]*.22:v));
    }
  }
  return buf;
}
function iconSegments(topic){
  const common={
   rules:[[0,0,60,0],[60,0,60,80],[60,80,0,80],[0,80,0,0],[12,20,48,20],[12,40,48,40],[12,60,38,60]],
   maintenance:[[10,70,70,10],[4,64,16,76],[58,4,76,22],[55,7,70,22],[12,10,70,68],[10,10,25,10],[10,10,10,25]],
   giveaway:[[0,30,80,30],[80,30,80,80],[80,80,0,80],[0,80,0,30],[40,30,40,80],[0,45,80,45],[40,30,18,8],[18,8,7,20],[7,20,40,30],[40,30,62,8],[62,8,73,20],[73,20,40,30]],
   recruit:[[40,0,40,32],[24,16,56,16],[15,75,15,53],[15,53,40,40],[40,40,65,53],[65,53,65,75],[15,75,65,75]],
   partner:[[0,34,25,10],[25,10,45,28],[45,28,60,17],[60,17,80,37],[80,37,48,70],[48,70,30,54],[30,54,15,65],[15,65,0,48],[20,37,43,60]],
   update:[[15,65,15,25],[15,25,40,0],[40,0,65,25],[65,25,65,65],[15,65,65,65],[40,18,40,48],[28,36,40,18],[40,18,52,36]],
   gaming:[[8,20,72,20],[72,20,80,63],[80,63,66,73],[66,73,51,54],[51,54,29,54],[29,54,14,73],[14,73,0,63],[0,63,8,20],[18,30,18,50],[8,40,28,40],[58,35,59,35],[68,47,69,47]],
   event:[[0,10,80,10],[80,10,80,76],[80,76,0,76],[0,76,0,10],[0,28,80,28],[20,0,20,19],[60,0,60,19],[15,45,32,45],[48,45,65,45],[15,60,32,60]],
   alert:[[40,0,80,75],[80,75,0,75],[0,75,40,0],[40,25,40,49],[40,62,40,64]],
   general:[[40,0,80,20],[80,20,80,60],[80,60,40,80],[40,80,0,60],[0,60,0,20],[0,20,40,0],[22,58,22,22],[22,22,58,58],[58,58,58,22]]
  };
  return common[topic]||common.general;
}
function drawMotif(buf,topic,accent,hasLogo){
  const rgb=color(accent,[184,110,255]),scale=hasLogo?1.12:2.08;
  const ox=hasLogo?851:921,oy=hasLogo?250:116;
  for(const [x1,y1,x2,y2] of iconSegments(topic)){
    const ax=ox+x1*scale,ay=oy+y1*scale,bx=ox+x2*scale,by=oy+y2*scale;
    const len=Math.max(1,Math.hypot(bx-ax,by-ay));
    for(let t=0;t<=len;t+=.8){
      const x=Math.round(ax+(bx-ax)*t/len),y=Math.round(ay+(by-ay)*t/len);
      for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
        if(dx*dx+dy*dy>17||x+dx<0||x+dx>=W||y+dy<0||y+dy>=H)continue;
        const k=((y+dy)*W+x+dx)*3;
        for(let j=0;j<3;j++)buf[k+j]=Math.min(255,Math.max(buf[k+j],rgb[j]*.9+22));
      }
    }
  }
}
function allowedLogo(value){
  try{
    const u=new URL(String(value||''));
    if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
    if(!['cdn.discordapp.com','media.discordapp.net','i.postimg.cc','i.imgur.com'].includes(u.hostname))return null;
    return u.href;
  }catch{return null;}
}
async function downloadLogo(guild,branding,dir){
  const urls=[allowedLogo(branding.logoUrl),allowedLogo(guild.iconURL?.({extension:'png',size:256,forceStatic:true}))].filter(Boolean);
  for(const url of [...new Set(urls)]){
    try{
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(2500)});
      if(!response.ok||Number(response.headers.get('content-length')||0)>750000)continue;
      const mime=(response.headers.get('content-type')||'').split(';')[0];
      if(!['image/png','image/jpeg','image/webp'].includes(mime)||!response.body)continue;
      let total=0;const chunks=[];const reader=response.body.getReader();
      while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>750000){await reader.cancel();throw Error('logo too large');}chunks.push(Buffer.from(value));}
      const ext=mime==='image/png'?'png':mime==='image/webp'?'webp':'jpg',file=join(dir,'logo.'+ext);
      const data=Buffer.concat(chunks);
      const valid=ext==='png'?data.subarray(0,8).toString('hex')==='89504e470d0a1a0a':ext==='jpg'?data.subarray(0,3).toString('hex')==='ffd8ff':data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP';
      if(!valid)continue;
      await fs.writeFile(file,data);return file;
    }catch{}
  }
  return null;
}
const fontFiles=['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf','/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf','/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'];
function textFilter(file,y,size,hex,font){
  return 'drawtext='+(font?'fontfile='+font+':':'font=Sans:')+'textfile='+file+':expansion=none:x=64:y='+y+':fontsize='+size+':fontcolor='+hex+':fix_bounds=1';
}
let active=0,waiting=0;
async function renderBanner(guild,channel,input,branding){
  if(waiting>=6)return null;
  waiting++;
  try{
    for(let attempt=0;active>=1&&attempt<60;attempt++)await new Promise(r=>setTimeout(r,150));
    if(active>=1)return null;
    active++;
  }finally{waiting--;}
  let dir;
  try{
    dir=await fs.mkdtemp(join(tmpdir(),'nexa-art-'));
    const hu=getGuildConfig(guild.id).language!=='en',topic=topicFor(input.title,input.text,channel?.name,hu);
    const primary=input.color||branding.announcementColor||branding.primary,accent=branding.accent||primary;
    const title=lines(input.title||topic.label);
    const server=clean(guild.name,46).toUpperCase();
    const logo=await downloadLogo(guild,branding,dir);
    const bg=makeBackground(primary,accent,topic.id);drawMotif(bg,topic.id,accent,Boolean(logo));
    const raw=join(dir,'background.rgb'),out=join(dir,'banner.png');
    await fs.writeFile(raw,bg);
    const titleSize=Math.min(49,Math.floor(740/(Math.max(...title.map(x=>x.length),1)*.79)));
    const text=[['server',server,48,25,'0xE2E8F0'],['topic',topic.label,105,24,'0x'+color(accent,[184,110,255]).map(n=>n.toString(16).padStart(2,'0')).join('')],['first',title[0],160,titleSize,'white'],['second',title[1]||'',220,titleSize,'white'],['footer','NEXA  /  '+(hu?'HIVATALOS TÁJÉKOZTATÁS':'OFFICIAL COMMUNICATION'),355,18,'0xB6C2D9']];
    const font=fontFiles.find(existsSync);
    const filters=[];
    for(const [name,value,y,size,hex] of text){if(!value)continue;const file=join(dir,name+'.txt');await fs.writeFile(file,value);filters.push(textFilter(file,y,size,hex,font));}
    const ffmpeg=require('ffmpeg-static')||'ffmpeg';
    const base=['-hide_banner','-loglevel','error','-y','-threads','1','-f','rawvideo','-pixel_format','rgb24','-video_size',W+'x'+H,'-framerate','1','-i',raw];
    const end=['-frames:v','1','-threads','1','-c:v','png',out];
    if(logo){
      const complex='[0:v]'+filters.join(',')+'[base];[1:v]scale=148:148:force_original_aspect_ratio=decrease[logo];[base][logo]overlay=1005-overlay_w/2:151-overlay_h/2';
      try{await run(ffmpeg,[...base,'-protocol_whitelist','file,pipe','-i',logo,'-filter_complex_threads','1','-filter_complex',complex,...end],{timeout:10000,maxBuffer:64000});}
      catch{await run(ffmpeg,[...base,'-filter_threads','1','-vf',filters.join(','),...end],{timeout:8000,maxBuffer:64000});}
    }else await run(ffmpeg,[...base,'-filter_threads','1','-vf',filters.join(','),...end],{timeout:8000,maxBuffer:64000});
    const png=await fs.readFile(out);
    if(png.length<100||png.length>4000000||png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Invalid PNG output');
    return png;
  }finally{
    active--;
    if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>null);
  }
}
function shouldRender(branding,input){return ['commands','staff'].includes(branding.announcementAutoMode)&&!String(input.image||'').trim();}
async function applyArt(guild,channel,input,payload){
  const b=getGuildConfig(guild.id).branding||{};
  if(!shouldRender(b,input))return payload;
  const bot=guild.members.me;
  if(!bot||!channel.permissionsFor(bot)?.has(PermissionFlagsBits.AttachFiles))return payload;
  try{
    const png=await renderBanner(guild,channel,input,b);
    if(!png)return payload;
    payload.embeds[0].setImage('attachment://'+NAME);
    return {...payload,files:[...(payload.files||[]),{attachment:png,name:NAME}]};
  }catch(error){console.warn('NEXA announcement art:',String(error.message||error).slice(0,180));return payload;}
}
function watchedChannel(config,id){
  return config.branding?.announcementAutoMode==='staff'&&((config.branding.announcementAutoChannels||[]).includes(id)||config.channels?.announcements===id);
}
async function handleMessage(message){
  if(!message.guild||message.author?.bot||message.webhookId||message.system||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(message.channel?.type))return;
  const cfg=getGuildConfig(message.guild.id);
  if(!watchedChannel(cfg,message.channelId)||!moduleEnabled(message.guild.id,'suggestions')||!isStaff(message.member))return;
  const owner=getOwnerSettings();
  if(owner.maintenance||owner.blacklistedGuilds.includes(message.guild.id)||owner.blacklistedUsers.includes(message.author.id))return;
  const raw=String(message.content||'').trim();
  if(raw.length<12||/^[!/]/.test(raw)||!clean(raw)||message.attachments?.size||message.embeds?.length)return;
  const bot=message.guild.members.me;
  if(!bot||!message.channel.permissionsFor(bot)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.AttachFiles,PermissionFlagsBits.ReadMessageHistory]))return;
  const first=raw.split(/\r?\n/)[0],title=first.length<=78?clean(first,78):'';
  try{
    const png=await renderBanner(message.guild,message.channel,{title,text:raw},cfg.branding);
    if(png)await message.reply({files:[{attachment:png,name:NAME}],allowedMentions:{parse:[],repliedUser:false}});
  }catch(error){console.warn('NEXA staff announcement art:',String(error.message||error).slice(0,180));}
}
module.exports={topicFor,lines,makeBackground,drawMotif,allowedLogo,renderBanner,applyArt,shouldRender,watchedChannel,handleMessage};
