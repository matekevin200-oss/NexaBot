'use strict';
const {randomBytes}=require('node:crypto');
const {games}=require('./launch-catalog');
const palette=['#10203e','#ffffff','#58ceff','#3670e8','#ab86ff','#ff78ae','#ff7047','#ffcf59','#76e996','#0a977c','#97654c','#0c1123'];
const roles=[['Támadó','Attack'],['Védő','Defense'],['Támogató','Support'],['Rugalmas','Flex']];
const skills=[['Játék','Gaming'],['Discord','Discord'],['Programozás','Coding'],['Grafika','Design'],['Nyelvek','Languages'],['Videó','Video']];
const topics=[['Programok','Events'],['Közösség','Community'],['Szabályok','Rules'],['Segítség','Support'],['Csatornák','Channels']];
const params={
  sync:[3,3,7],balance:[2,2,8],quest:[12,1,10000],academy:[80,10,100],mosaic:[5,1,120],escape:[30,5,120]
};
const samples={
  sync:['Péntek esti játék','Game night'],
  balance:['Barátságos kupa','Friendly cup'],
  mentor:['Tanuljunk együtt','Learn together'],
  quest:['Közösségi hét','Community week','Köszönts egy új tagot\nVegyél részt egy játékesten\nSegíts valakinek','Welcome a new member\nJoin a game night\nHelp someone'],
  radar:['Hogy érezted magad a héten?','How did you feel this week?'],
  council:['Mi legyen a következő program?','What should we do next?','Kvízest\nKözös építés\nBajnokság','Quiz night\nGroup build\nTournament'],
  academy:['Szerverismeret','Server essentials',
    'Hol kérhetsz privát segítséget? | Ticketben | A nyilvános chatben | A hirdetéseknél\nKi kérheti a jelszavad? | Senki | A moderátor | Egy bot\nHogyan jelents egy problémát? | Írj a csapatnak | Pingelj mindenkit | Küldd el tízszer',
    'Where can you ask for private help? | In a ticket | In public chat | In announcements\nWho may ask for your password? | Nobody | A moderator | A bot\nHow should you report a problem? | Contact staff | Ping everyone | Spam the channel'],
  mosaic:['Közös vászon','Shared canvas'],
  chronicle:['A szerver története','Our story'],
  escape:['Éjféli állomás','Midnight station',
    'Melyik bolygó a vörös bolygó? | Mars | A Föld szomszédja\nMi következik? 2, 4, 8, 16 | 32 | Duplázz!\nMi a NEXA visszafelé? | AXEN | Kezdd az A-val!',
    'Which planet is red? | Mars | A neighbor of Earth\nWhat comes next? 2, 4, 8, 16 | 32 | Double it!\nSpell NEXA backwards | AXEN | Start at A!']
};
const uid=()=>randomBytes(10).toString('hex');
function check(ok,status=400) {
  if (!ok) throw Object.assign(new Error('Invalid game action'),{status});
}
const norm=v=>String(v||'').trim().normalize('NFKC').toLowerCase();
function line(v,max=100) {
  const clean=String(v||'').trim();
  check(clean && clean.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>@]|https?:|discord\.gg/i.test(clean));
  return clean;
}
function num(v,min,max) {
  check(/^\d{1,6}$/.test(String(v)) && +v>=min && +v<=max);
  return +v;
}
const localHour=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Budapest',hour:'2-digit',hourCycle:'h23'});
function slots(now,days) {
  const out=[];
  for(let n=Math.ceil((now+3600000)/3600000);out.length<days*3;n++) {
    const at=n*3600000;
    if ([17,19,21].includes(+localHour.format(at))) out.push(at);
  }
  return out;
}
function defaults(k,hu=true) {
  const arr=samples[k];
  return {title:arr[hu?0:1],text:arr[hu?2:3]||'',value:params[k]?.[0]};
}
function create(k,input,now) {
  check(games.some(g=>g.id===k));
  const r={id:uid(),title:line(input.title,66),start:now,closed:0,users:{},items:[]};
  if (params[k]) r.value=num(input.value,params[k][1],params[k][2]);
  if (k==='sync') r.items=slots(now,r.value);
  if (k==='quest'||k==='council') {
    r.items=String(input.text||'').split(/\r?\n/).filter(s=>s.trim()).map(s=>line(s,80));
    check(r.items.length>=(k==='quest'?2:3)&&r.items.length<=(k==='quest'?12:6)&&new Set(r.items.map(norm)).size===r.items.length);
  }
  if (k==='quest') check(r.value<=r.items.length*500);
  if (k==='academy'||k==='escape') {
    const rows=String(input.text||'').split(/\r?\n/).filter(s=>s.trim());
    check(rows.length>=2&&rows.length<=12);
    r.items=rows.map(s=>{
      const fields=s.split('|').map(v=>line(v,130));
      if(k==='escape') {
        check(fields.length===3);
        return {q:fields[0],answer:norm(fields[1]),hint:fields[2]};
      }
      check(fields.length===4 && new Set(fields.slice(1).map(norm)).size===3);
      const choices=fields.slice(1);
      const correct=randomBytes(1)[0]%3;
      [choices[0],choices[correct]]=[choices[correct],choices[0]];
      return {q:fields[0],choices,correct};
    });
  }
  if(k==='escape') r.solved=[];
  if(k==='mosaic') r.items=Array(256).fill(0);
  return r;
}
function totals(r) {
  const scores=r.items.map(()=>0);
  for (const p of Object.values(r.users)) for(const i of p.selected) scores[i]++;
  return scores;
}
function draft(r) {
  const players=Object.values(r.users).sort((a,b)=>b.level-a.level||a.role-b.role||a.seed.localeCompare(b.seed));
  const groups=Array.from({length:r.value},(_,i)=>({i,score:0,people:[]}));
  for (const p of players) {
    const cost=g=>g.people.length*1000+g.score*3+g.people.filter(x=>x.role===p.role).length*2;
    const g=groups.slice().sort((a,b)=>cost(a)-cost(b)||a.i-b.i)[0];
    g.people.push(p);g.score+=p.level;
  }
  return groups;
}
function runoff(r) {
  const rounds=[],votes=Object.values(r.users);
  let alive=r.items.map((_,i)=>i);
  while (votes.length && alive.length) {
    const scores=r.items.map(()=>0);
    for(const v of votes) scores[v.rank.find(i=>alive.includes(i))]++;
    const top=Math.max(...alive.map(i=>scores[i]));
    const low=Math.min(...alive.map(i=>scores[i]));
    const round={alive,scores};
    rounds.push(round);
    if(top>votes.length/2||low===top) {
      round.winners=alive.filter(i=>scores[i]===top);
      break;
    }
    // Eliminate just one lowest choice. Break a last-place tie by reverse listing order.
    round.out=alive.filter(i=>scores[i]===low).at(-1);
    alive=alive.filter(i=>i!==round.out);
  }
  return rounds;
}
function apply(k,r,ctx,x,now=Date.now()) {
  const {user,manager}=ctx;
  const a=x.action;
  check(/^[0-9]{16,22}$/.test(user),403);
  if (['start','close','clear','final','moderate','erase'].includes(a)) check(manager,403);
  if(a==='start') {
    check(!r,409);
    return create(k,x,now);
  }
  check(r && x.room===r.id,409);
  if(a==='clear') {
    check(r.closed && x.sure==='yes',409);
    return null;
  }
  if (k==='chronicle' && a==='moderate') {
    const row=r.items.find(i=>i.id===x.entry);
    check(row,409);
    if (x.decision==='approve') {check(!r.closed);row.approved=true;}
    else {check(x.decision==='delete');r.items=r.items.filter(i=>i!==row);}
    return r;
  }
  if(k==='chronicle' && a==='remove') {
    r.items=r.items.filter(i=>i.id!==x.entry||i.user!==user);
    return r;
  }
  if (a==='close') {
    check(!r.closed && x.sure==='yes',409);
    r.closed=now;
    return r;
  }
  check(!r.closed,409);
  const old=r.users[user],name=String(ctx.name||'').slice(0,64);
  if (a==='leave' && ['mentor','balance','sync','radar','quest','council'].includes(k)) {
    delete r.users[user];
    if(k==='mentor') for (const p of Object.values(r.users)) if (p.choice===old?.id) delete p.choice;
    return r;
  }
  check(old || Object.keys(r.users).length<500,429);
  const array=v=>Array.isArray(v)?v:[v];
  const indices=v=>{
    const ids=array(v).map(i=>num(i,0,r.items.length-1));
    check(new Set(ids).size===ids.length);
    return ids;
  };
  if(k==='sync' && a==='final') {
    const i=num(x.index,0,r.items.length-1);
    check(r.items[i]>now && totals(r)[i]>0);
    r.selected=i;r.closed=now;
  } else if(k==='sync' && a==='save') {
    const selected=indices(x.pick);
    check(selected.length && selected.every(i=>r.items[i]>now));
    r.users[user]={selected};
  } else if(k==='balance' && a==='save') {
    r.users[user]={name,level:num(x.level,1,5),role:num(x.role,0,3),seed:old?.seed||uid()};
  } else if(k==='mentor' && a==='save') {
    check(!old && ['coach','student'].includes(x.side));
    r.users[user]={name,id:uid(),skill:num(x.skill,0,skills.length-1),side:x.side};
  } else if(k==='mentor' && a==='match') {
    const p=Object.values(r.users).find(v=>v.id===x.target);
    check(old && p && p.skill===old.skill && p.side!==old.side,409);
    check(!Object.values(r.users).some(v=>v.id===p.choice && v.choice===p.id && v.id!==old.id),409);
    old.choice=p.id;
  } else if(k==='mentor' && a==='cancel') {
    check(old);delete old.choice;
  } else if(k==='quest' && a==='save') {
    const selected=indices(x.pick||[]);
    r.users[user]={selected};
  } else if(k==='radar' && a==='save') {
    r.users[user]={score:num(x.score,1,5),topic:num(x.topic,0,topics.length-1)};
  } else if(k==='council' && a==='save') {
    const rank=indices(x.rank);
    check(rank.length===r.items.length);
    r.users[user]={rank};
  } else if(k==='academy' && a==='save') {
    const picks=array(x.answer).map(i=>num(i,0,2));
    check(picks.length===r.items.length);
    const marks=r.items.map((q,i)=>q.correct===picks[i]);
    const score=Math.floor(100*marks.filter(Boolean).length/marks.length);
    r.users[user]={marks,score,best:Math.max(old?.best||0,score),tries:(old?.tries||0)+1};
  } else if(k==='mosaic' && (a==='save'||a==='erase')) {
    if (a==='save') check(!old || now>=old.at+r.value*1000,429);
    const i=num(x.index,0,255);
    r.items[i]=a==='erase'?0:num(x.color,0,palette.length-1);
    r.users[user]={at:now,edits:(old?.edits||0)+1};
  } else if(k==='chronicle' && a==='save') {
    check(r.items.length<150 && r.items.filter(i=>i.user===user && !i.approved).length<3,429);
    const date=String(x.day||'');
    check(/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0,10)===date && date>='2015-05-13' && date<=new Date(now).toISOString().slice(0,10));
    r.items.push({user,id:uid(),day:date,text:line(x.entry,200),approved:false});

  } else if(k==='escape' && a==='save') {
    check(Number(x.index)===r.solved.length && r.start+r.value*60000>now,409);
    check(!old || old.index!==r.solved.length || now-old.at>=5000,429);
    const answer=norm(x.answer);
    check(answer && answer.length<=150);
    const ok=r.items[r.solved.length].answer===answer;
    r.users[user]={at:now,index:r.solved.length,attempts:(old?.attempts||0)+1,ok};
    if(ok) r.solved.push(now);
    if(r.solved.length===r.items.length)r.closed=now;
  } else check(false);
  return r;
}
function trial(k,hu,now=Date.now()) {
  const r=create(k,defaults(k,hu),now-20000);
  const names=['Luna','Vega','Kira','Orion','Bolt','Sky','Zen','Nova'];
  for (let i=0;i<names.length;i++) {
    const player={user:'90000000000000000'+i,name:names[i]};
    const actions={
      balance:{level:1+i%5,role:i%4},mentor:{skill:i%6,side:i<6?'coach':'student'},
      quest:{pick:i%2?[1,2]:[0]},sync:{pick:[0,1+i%5]},radar:{score:1+i%5,topic:i%3},
      academy:{answer:[1,2,i%3]},council:{rank:i<3?[0,2,1]:i<6?[1,0,2]:[2,0,1]}
    };
    if (actions[k]) apply(k,r,player,{action:'save',room:r.id,...actions[k]},now);
  }
  if (k==='mosaic') for(let y=2;y<14;y++)for(let x=2;x<14;x++)if(x===3||x===12||x===y)r.items[16*y+x]=x===y?2:4;
  if (k==='chronicle') r.items.push({id:uid(),day:'2026-03-19',text:hu?'Az első közös versenyünk':'Our first tournament',approved:true});
  return r;
}
module.exports={apply,trial,defaults,draft,runoff,totals,params,roles,skills,topics,palette};
