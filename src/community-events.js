'use strict';

const { PermissionFlagsBits: P, escapeMarkdown } = require('discord.js');
const { dashboardUrl, moduleEnabled } = require('./config');
const core = require('./platform-core');
const community = require('./next-community');

const button = (ctx, action, name, label, style=2) => ({
  type:2, style, custom_id:'nxai:'+ctx.session.id+':'+action, emoji:{name}, label
});
const row = (...components) => ({ type:1, components });
const select = (ctx, action, placeholder, options) => row({ type:3,
  custom_id:'nxai:'+ctx.session.id+':'+action, placeholder, options
});
const card = (title,description,components=[],fields=[],color=0x7166ee) => ({
  embeds:[{ title,description,fields,color }],components
});
const time = ms => '<t:'+Math.floor(ms/1000)+':F>';
const short = (ms,hu) => new Intl.DateTimeFormat(hu?'hu-HU':'en-GB',{
  timeZone:'Europe/Budapest', weekday:'short', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit',hourCycle:'h23'
}).format(ms);
const portal = guildId => new URL('/community/'+guildId,dashboardUrl()).href;
const lengths = [6,10,12,16,20,25,32,50,100];
function manager({i,member}) {
  return member.id === i.guild.ownerId || member.permissions.has([P.ManageGuild,P.ManageEvents]);
}
function mayReadPolls(ctx) {
  return manager(ctx) && moduleEnabled(ctx.i.guildId,'suggestions') &&
    ctx.i.channel.permissionsFor(ctx.member)?.has([P.ViewChannel,P.ReadMessageHistory]);
}

async function savePoll(i,sent,plan,payload) {
  const slots = plan.slots.map(({ms},index) => ({ms,text:payload.poll.answers[index].text}));
  await core.query(`INSERT INTO nexabot_program_polls(guild_id,channel_id,message_id,title,hook,slots,expires_at,last_slot)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8) ON CONFLICT(message_id) DO NOTHING`,
    [i.guildId,i.channelId,core.id(sent.id),plan.lines[0],plan.lines[1],JSON.stringify(slots),
      new Date(sent.poll?.expiresTimestamp || Date.now()+86400000),new Date(Math.max(...slots.map(s=>s.ms)))]);
}

// Remember only public poll metadata. Fetch counts afresh on preview and
// confirmation. The voting Discord users are never fetched or registered.
async function polls(ctx, messageId=null) {
  if (!mayReadPolls(ctx)) return [];
  const {i}=ctx;
  return (await core.query(`SELECT p.* FROM nexabot_program_polls p WHERE p.guild_id=$1 AND p.channel_id=$2
    AND p.last_slot>NOW() AND ($3::text IS NULL OR p.message_id=$3)
    AND NOT EXISTS(SELECT 1 FROM nexabot_platform_requests r WHERE r.guild_id=p.guild_id
      AND r.request_key='poll-event:'||p.message_id)
    ORDER BY p.created_at DESC LIMIT 25`,[i.guildId,i.channelId,messageId])).rows;
}

async function pollResult(ctx,messageId) {
  const {i}=ctx;
  const [record]=await polls(ctx,messageId);
  if (!record) return null;
  const message=await i.channel.messages.fetch({message:record.message_id,force:true,cache:false}).catch(()=>null);
  if (message?.author?.id!==i.client.user.id || message?.guildId!==i.guildId || message?.channelId!==i.channelId ||
      message?.id!==record.message_id || message.poll?.answers?.size!==record.slots.length) return null;
  const options=record.slots.map(slot=>{
    const answer=message.poll.answers.find(a=>a.text===slot.text);
    return {...slot,votes:answer?.voteCount};
  });
  if (options.some(x=>!Number.isSafeInteger(x.votes) || x.votes<0)) return null;
  const best=Math.max(...options.map(x=>x.votes));
  const winners=message.poll.resultsFinalized && best>0 ?
    options.filter(x=>x.votes===best && x.ms>Date.now()) : [];
  return {record,options,final:message.poll.resultsFinalized,best,winners};
}

function eventActions(ctx) {
  const {t}=ctx;
  const buttons=[button(ctx,'events','🔄',t('Események','Events'))];
  if (mayReadPolls(ctx)) buttons.push(button(ctx,'polls','🗳️',t('Szavazások itt','Polls here')));
  if (portal(ctx.i.guildId).startsWith('https://')) buttons.push({type:2,style:5,label:t('Webes lista','Web portal'),url:portal(ctx.i.guildId)});
  return row(...buttons);
}

async function showEvents(ctx,page=0) {
  const {i,session,t,hu}=ctx;
  delete session.draft;
  const all=await community.events(i.guild,i.user.id,false,{upcoming:true});
  const pages=Math.max(1,Math.ceil(all.length/10));
  page=Math.min(pages-1,Math.max(0,page));
  const subset=all.slice(page*10,page*10+10);
  session.eventIds=subset.map(e=>String(e.id));
  const status=e=>e.participation==='joined' ? t('✅ Helyed van','✅ Registered') :
    e.participation==='waiting' ? t('⏳ Várólista','⏳ Waiting')+' #'+e.wait_position :
    e.capacity<=e.signed_up ? t('🟠 Várólista','🟠 Waitlist') : t('🟢 Szabad hely','🟢 Available');
  const components=[];
  if (subset.length) components.push(select(ctx,'event',t('Jelentkezés és részletek','Sign up and details'),
    subset.map(e=>({label:e.title.slice(0,95),value:String(e.id),description:short(new Date(e.starts_at),hu)+' 🇭🇺 · '+status(e)}))));
  if (pages>1) components.push(row(...[
    page>0 && button(ctx,'page'+(page-1),'◀️',t('Előző','Previous')),
    page+1<pages && button(ctx,'page'+(page+1),'▶️',t('Következő','Next'))
  ].filter(Boolean)));
  components.push(eventActions(ctx));
  const text=subset.map(e=>`**${escapeMarkdown(e.title)}**  ·  ${e.signed_up}/${e.capacity}\n${time(+new Date(e.starts_at))}  ·  ${status(e)}`).join('\n\n');
  return card('📅  '+t('Közelgő események','Upcoming events')+(pages>1?' · '+(page+1)+'/'+pages:''),text ||
    t('Még nincs meghirdetett program. A `/nexa program` paranccsal kérhetsz ötletet.',
      'No upcoming events. Try `/nexa event` for an activity idea.'),components);
}

async function detail(ctx,id,action) {
  const {i,session,t}=ctx;
  if (!session.eventIds?.includes(id)) return showEvents(ctx);
  if (action==='join' || action==='leave') {
    try { await community.rsvp(i.guild,i.user.id,id,action==='join'); }
    catch(error) {
      if (error.status!==409) throw error;
      return card(t('⏱️  Lezárt jelentkezés','⏱️  Registration closed'),
        t('Ez az esemény már nem fogad jelentkezéseket.', 'This event no longer accepts registrations.'),[eventActions(ctx)]);
    }
  }
  const [e]=await community.events(i.guild,i.user.id,false,{eventId:id,upcoming:true});
  if (!e) return showEvents(ctx);
  const joined=e.participation==='joined', waiting=e.participation==='waiting', full=e.signed_up>=e.capacity;
  const status=joined ? t('✅ Biztos helyed van.', '✅ Your place is confirmed.') :
    waiting ? t(`⏳ A várólistán a helyed **${e.wait_position}.**`, `⏳ Your waitlist position is **#${e.wait_position}**.`) :
    action==='leave' ? t('A jelentkezésedet visszavontad.', 'Registration cancelled.') :
    full ? t('Megtelt, feliratkozhatsz a várólistára.', 'Full. You can join the waitlist.') :
    t('Még nem jelentkeztél.', 'You have not signed up yet.');
  const buttons=[
    joined || waiting ? button(ctx,'leave'+id,'↩️',t('Jelentkezés lemondása','Withdraw'),4) :
      button(ctx,'join'+id,'🙋',full?t('Várólistára kérem magam','Join waitlist'):t('Jelentkezem','Sign up'),3),
    button(ctx,'check'+id,'🔄',t('Frissítés','Refresh'))
  ];
  if (e.discord_event_id) buttons.push({type:2,style:5,label:'Discord',url:`https://discord.com/events/${i.guildId}/${e.discord_event_id}`});
  return card('📅  '+escapeMarkdown(e.title),time(+new Date(e.starts_at))+' · <t:'+Math.floor(+new Date(e.ends_at)/1000)+':t>\n\n'+
    escapeMarkdown(e.description)+'\n\n'+status,[row(...buttons),eventActions(ctx)],[
    {name:t('Résztvevők','Participants')+`  ·  ${e.signed_up}/${e.capacity}    ⏳ ${e.waiting}`,
      value:t('Lemondáskor az első várakozó automatikusan bekerül. A Discord „Érdekel” gombja külön működik.',
        'When a place opens, the first person in line gets it automatically. Discord’s Interested button is separate.')}
  ],joined?0x23b589:waiting?0xf3bd62:0x7166ee);
}

async function showPolls(ctx) {
  const {t,session}=ctx;
  delete session.draft;
  const items=await polls(ctx);
  const components=[];
  if (items.length) components.push(select(ctx,'poll',t('Szavazás kiválasztása','Choose poll'),
    items.map(p=>({label:p.title.slice(0,95),value:p.message_id,description:t('Zárás · ','Closes · ')+short(new Date(p.expires_at),ctx.hu)+' 🇭🇺'}))));
  components.push(eventActions(ctx));
  return card('🗳️  '+t('Programszavazások','Scheduling polls'),items.length ?
    t('A lezárt szavazás nyertes időpontjából eseményt hozhatsz létre. Döntetlennél te választasz a nyertesek közül.',
      'Turn a completed poll into an event. If there is a tie, choose one of the winning times.') :
    t('Ebben a csatornában nincs felhasználható programszavazás.', 'No usable scheduling polls in this channel.'),components);
}

function votesText(result,t) {
  return result.options.map(s=>
    time(s.ms)+'  ·  **'+s.votes+'** '+t('szavazat','votes')+(result.winners.includes(s)?' 🏆':'')).join('\n');
}

async function showResult(ctx,id) {
  const {t,session}=ctx;
  delete session.draft;
  const result=await pollResult(ctx,id);
  if (!result) return card(t('Nem elérhető','Unavailable'),t('A szavazás már nem érhető el vagy már felhasználták.',
    'This poll is unavailable or already used.'),[eventActions(ctx)]);
  const {record,winners,final,best}=result;
  if (!winners.length) {
    const reason=!final ? t('A Discord még nem véglegesítette az eredményt.', 'Discord has not finalized these results yet.') :
      best ? t('A győztes időpont már elmúlt.', 'The winning time has passed.') :
        t('Nem érkezett szavazat.', 'No votes were cast.');
    return card('🗳️  '+record.title,votesText(result,t)+'\n\n'+reason,
      [row(button(ctx,'result'+id,'🔄',t('Frissítés','Refresh'))),eventActions(ctx)]);
  }
  return openDraft(ctx,record.title,record.hook,winners,id,votesText(result,t));
}

function openDraft(ctx,title,hook,slots,pollId=null,results='') {
  const {session}=ctx;
  session.draft={title,hook,slots,pollId,results,capacity:20,ms:slots.length===1 ? slots[0].ms : null};
  return preview(ctx);
}

function preview(ctx) {
  const {session,t,hu}=ctx;
  const d=session.draft;
  session.sequence=(session.sequence || 0)+1;
  d.version=session.sequence;
  const components=[];
  if (d.slots.length>1) components.push(select(ctx,'date'+d.version,t('Kezdés · budapesti idő','Start · Budapest time'),
    d.slots.map(({ms})=>({value:String(ms),label:short(ms,hu),default:d.ms===ms}))));
  components.push(select(ctx,'cap'+d.version,t('Férőhelyek','Capacity'),
    lengths.map(n=>({label:n+t(' férőhely',' places'),value:String(n),default:d.capacity===n}))));
  const buttons=[button(ctx,'abort'+d.version,'↩️',t('Vissza','Back'))];
  if (d.ms) buttons.push(button(ctx,'confirm'+d.version,'📅',t('Esemény meghirdetése','Publish event'),3));
  components.push(row(...buttons));
  return card('📅  '+t('Esemény előnézete','Event preview'),`**${d.title}**\n${d.hook}\n\n`+
    (d.results ? d.results+'\n\n' : '')+
    (d.ms ? time(d.ms) : t('Válassz időpontot a menüből.', 'Choose a start time.'))+
    `\n45 ${t('perc','min')}  ·  ${d.capacity} ${t('férőhely + várólista','places + waitlist')}`,components,[
      {name:t('Kik látják?','Who can see it?'),value:t(
        'Megerősítéskor az egész szerver látni fogja a Discord-eseményt. Jelentkezés a `/nexa esemeny` paranccsal vagy a weben. A szavazás önmagában nem jelent jelentkezést.',
        'Publishing creates a server-wide Discord event. Members sign up with `/nexa events` or on the web. Voting does not register anyone.')}
    ]);
}

async function editDraft(ctx) {
  const {session,i,t,action,warn}=ctx;
  const d=session.draft;
  const match=action.match(/^(date|cap|confirm|abort)(\d+)$/);
  if (!match || !d || Number(match[2])!==d.version || !manager(ctx) || (d.pollId && !mayReadPolls(ctx))) {
    await warn(t('A terv megváltozott, vagy nincs már jogosultságod.', 'The plan changed or you no longer have permission.'));
    return;
  }
  if (match[1]==='abort') {
    delete session.draft;
    return d.pollId ? showPolls(ctx) : require('./community-planner').run({...ctx,action:'back'});
  }
  const value=Number(i.values?.[0]);
  if (match[1]==='date' && d.slots.some(s=>s.ms===value)) d.ms=value;
  if (match[1]==='cap' && lengths.includes(value)) d.capacity=value;
  if (match[1]!=='confirm') return preview(ctx);
  if (!d.ms || d.ms<=Date.now() || !d.slots.some(s=>s.ms===d.ms)) {
    await warn(t('Válassz jövőbeli időpontot.', 'Choose a future time.'));
    return;
  }
  if (!i.guild.members.me?.permissions.has(P.ManageEvents)) {
    await warn(t('A botnak szüksége van az Események kezelése jogra.', 'NEXA needs Manage Events.'));
    return;
  }
  if (d.pollId) {
    const current=await pollResult(ctx,d.pollId);
    if (!current?.winners.some(s=>s.ms===d.ms) || current.record.title!==d.title || current.record.hook!==d.hook) {
      return card(t('Az eredmény nem ellenőrizhető','Could not verify the result'),
        t('Ellenőrizd az eseménylistát és a szavazást.', 'Check the event list and the poll.'),[eventActions(ctx)]);
    }
  }
  const start=new Date(d.ms),end=new Date(d.ms+45*60000);
  const requestKey=d.pollId ? 'poll-event:'+d.pollId : 'planned-event:'+session.id+':'+session.revision;
  const path=portal(i.guildId);
  const description=d.hook+'\n\n'+t('Jelentkezés · /nexa esemeny','Sign up · /nexa events')+(path.startsWith('https://')?'\n'+path:'');
  let result;
  try {
    result=await community.createEvent(i.guild,i.user.id,{title:d.title,description,startsAt:start,endsAt:end,
      capacity:d.capacity,requestKey});
  } catch (error) {
    if (error.status===403) {
      await warn(t('Ellenőrizd a szerver és az események kezeléséhez szükséges jogokat.', 'Check Manage Server and Manage Events.'));
      return;
    }
    delete session.draft;
    return card(t('A létrehozás nem igazolható','Could not verify publication'),
      t('Ellenőrizd a Discord eseményeit és a NEXA-listát. A bot nem próbálja újra automatikusan.',
        'Check Discord events and the NEXA list. The bot will not retry automatically.'),[eventActions(ctx)]);
  }
  delete session.draft;
  session.tool='esemeny';
  return card(t('✅  Esemény meghirdetve','✅  Event published'),
    `**${d.title}**  ·  #${result.id}\n${time(d.ms)}\n\n`+
    t('A tagok a `/nexa esemeny` paranccsal vagy a weben jelentkezhetnek.',
      'Members can sign up with `/nexa events` or on the web.'),[eventActions(ctx)],[],0x23b589);
}

async function run(ctx) {
  const {start,action,i}=ctx;
  if (start || action==='events') return showEvents(ctx);
  if (action==='polls') return showPolls(ctx);
  if (action==='poll') return showResult(ctx,i.values[0]);
  if (action==='event') return detail(ctx,i.values[0]);
  const match=action.match(/^(check|join|leave|result|page)(\d+)$/);
  if (match) {
    if (match[1]==='result') return showResult(ctx,match[2]);
    if (match[1]==='page') return showEvents(ctx,Number(match[2]));
    return detail(ctx,match[2],match[1]);
  }
  return editDraft(ctx);
}
module.exports={run,manager,savePoll,openDraft,editDraft};
