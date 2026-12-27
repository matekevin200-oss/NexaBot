// Runs in the standalone offline demo only. All scores, ballots and badges use the production rules.
function trial(rules) {
  let now,run,crew,me;
  const votes=()=>rules.tally(run,crew);
  const earn=(p,k)=>rules.earn(run,p,k,now,crew.indexOf(p)%2===1,votes());
  function wave(size) {
    for(let i=1;i<crew.length && size && !run.closed;i++){
      const p=crew[i];
      if (!rules.available(p,'signal',now)) continue;
      earn(p,'signal');
      size--;
    }
  }
  function seed(){
    now=Date.parse('2027-01-08T17:00:00Z');
    run=rules.launch({title:'Horizont expedíció',goal:500,days:14},now);
    crew=Array.from({length:26},()=>rules.pilot());
    me=crew[0];
    me.tracking=true;
    for (let i=0;i<2;i++) {
      for (const p of crew.slice(1,12)) rules.vote(run,p,i,i?'lunar':'solar');
      earn(me,'signal');wave(25);now+=rules.dayMs;
    }
    for (let i=1;i<15;i++)rules.vote(run,crew[i],2,i%2?'solar':'lunar');
    wave(2);
  }
  seed();
  function request(type,input) {
    let result={};
    if (type==='restart') seed();
    if (type==='signal') result=earn(me,'signal');
    if (type==='vote') rules.vote(run,me,input.sector,input.route);
    if (type==='track') me.tracking=input.enabled;
    if (type==='leave') {me.active=false;me.tracking=false;me.vote='';}
    if (type==='join') me.active=true;
    if (type==='wave') {
      if (!crew.slice(1).some(p=>rules.available(p,'signal',now))) now+=rules.dayMs;
      if (now<run.end) {
        wave(11);
        if (!run.closed && rules.available(me,'voice',now)) earn(me,'voice');
      }
    }
    if (type==='nextDay')now+=rules.dayMs;
    const state={guild:'NEXA Community',manager:false,ai:false,sources:['message','voice','reaction','stream'],archive:[],run:null};
    if (run.closed||now>=run.end) {
      const {title,points,goal}=run;
      state.archive.push({id:'demo',log:run.log,started:run.started,title,points,goal,worlds:run.log.length,end:run.closed||run.end,reason:run.reason||'timeout',score:me.score});
    } else state.run={...rules.snapshot(run,me,votes(),crew.filter(p=>p.active).length,now),id:'demo',host:true,ally:'Luna Station'};
    return {state,result};
  }
  return {clock:()=>now,request};
}
module.exports=trial;
