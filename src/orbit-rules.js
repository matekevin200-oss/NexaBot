'use strict';
// A single ruleset for Discord, the dashboard and the offline release sandbox.
const worlds=['Vega','Lyra','Aurora','Titan','NEXA Prime'];
const rewards={signal:3,message:2,reaction:3,voice:4,stream:2};
const bits={signal:1,message:2,reaction:4,voice:8,stream:16};
const dayMs=86400000;
const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Budapest',year:'numeric',month:'2-digit',day:'2-digit'});
const day=now=>Date.parse(fmt.format(now)+'T00:00:00Z')/dayMs;
const threshold=(goal,n)=>Math.ceil(goal*n/worlds.length);
function check(ok,code='invalid') {
  if (!ok) throw Object.assign(new Error('ORBIT '+code),{orbit:code});
}
function plan(title,goal,days) {
  title=String(title||'').trim();
  check(title && title.length<=48 && !/[\u0000-\u001f\u007f@<>]|https?:|discord\.gg/i.test(title));
  check(Number.isInteger(goal) && goal>=50 && goal<=50000 && [7,14,28].includes(days));
  return {title,goal,days};
}
function launch(settings,now) {
  const {title,goal,days}=plan(settings.title,settings.goal,settings.days);
  return {title,goal,started:now,end:now+days*dayMs,points:0,guestPoints:0,log:[],bonus:'',day:day(now),chain:0};
}
function pilot() {
  return {active:true,tracking:false,day:0,mask:0,score:0,signals:0,streak:0,last:0,sector:-1,vote:''};
}
function available(p,key,now) {
  return p?.active && (key==='signal'||p.tracking) && (p.day!==day(now)||!(p.mask & bits[key]));
}
function gain(state,key) {
  return rewards[key]+((state.bonus==='solar' && key==='signal')||(state.bonus==='lunar' && key!=='signal')?2:0);
}
function tally(state,crew) {
  const votes={solar:0,lunar:0};
  for (const p of crew) if (p.active && p.sector===state.log.length && p.vote) votes[p.vote]++;
  return votes;
}
function vote(state,p,sector,route) {
  check(p?.active,'join');
  check(sector===state.log.length && sector<4 && !state.closed,'stale');
  check(['solar','lunar'].includes(route));
  p.sector=sector;
  p.vote=route;
}
// One receipt per Budapest calendar day and source, regardless of how much XP was awarded.
function earn(s,p,key,now,guest,votes) {
  check(Object.hasOwn(bits,key));
  check(!s.closed && now<s.end,'stale');
  check(p?.active,'join');
  check(available(p,key,now),'used');
  const today=day(now);
  if (s.day!==today) {s.chain=0;s.day=today;}
  if (p.day!==today) {p.day=today;p.mask=0;}
  p.mask|=bits[key];
  const base=gain(s,key);
  let extra=0;
  if (key==='signal') {
    p.signals++;
    p.streak=p.last===today-1?p.streak+1:1;
    p.best=Math.max(p.best||0,p.streak);
    p.last=today;
    if (++s.chain%3===0) extra=3;
  }
  p.score+=base;
  s.points+=base+extra;
  if (guest) s.guestPoints+=base+extra;
  if (s.points>=threshold(s.goal,s.log.length+1)) {
    const route=s.log.length===4?'':votes.lunar>votes.solar?'lunar':votes.solar?'solar':'';
    s.log.push({at:now,points:s.points,route,solar:votes.solar,lunar:votes.lunar});
    s.bonus=route;
    if (s.log.length===worlds.length) {s.closed=now;s.reason='win';}
  }
  return {base,extra};
}
function badges(p,won) {
  if (!p) return [];
  return [p.signals && 'first',p.best>=3 && 'streak',p.score>=25 && 'pilot',won && p.score>0 && 'prime'].filter(Boolean);
}
function snapshot(s,p,votes,count,now) {
  const n=s.log.length;
  const me=p && {joined:p.active,tracking:p.tracking,score:p.score,signals:p.signals,
    streak:p.last>=day(now)-1?p.streak:0,vote:p.sector===n?p.vote:'',badges:badges(p,s.reason==='win')};
  return {title:s.title,started:s.started,end:s.end,closed:s.closed||null,reason:s.reason||'',
    goal:s.goal,points:s.points,guestPoints:s.guestPoints,log:s.log,bonus:s.bonus,count,votes,me,
    next:threshold(s.goal,Math.min(5,n+1)),chain:s.day===day(now)?s.chain:0,
    missions:Object.keys(bits).map(key=>({key,value:gain(s,key),done:p?.day===day(now) && !!(p.mask&bits[key])}))};
}
module.exports={worlds,dayMs,day,plan,launch,pilot,threshold,available,tally,vote,earn,badges,snapshot,check};
