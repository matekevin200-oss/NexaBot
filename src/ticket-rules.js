'use strict';

// Normalize decorative Discord fonts and Hungarian suffixes without translating
// a policy into a blanket allow/deny decision. Only the server can supply that.
const smallCaps=Object.fromEntries([...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘꞯʀꜱᴛᴜᴠᴡxʏᴢ'].map((char,index)=>[char,'abcdefghijklmnopqrstuvwxyz'[index]]));
function normalized(value) {
  return String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘꞯʀꜱᴛᴜᴠᴡʏᴢ]/gu,c=>smallCaps[c]).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

const topics=[
  ['reklam','hirdet','onpromo','promoz','advertis','promot'],
  ['meghiv','invite','discord gg'],
  ['spamm','spam','flood','uzenetaras'],
  ['karomkod','csunya beszed','csunyan beszel','tragar','karomlas','szitkoz','swear'],
  ['sertes','serteget','zaklat','gyulolet','bully','harass'],
  ['pingel','ping','emlit','everyone'],
  ['korhatar','eves','eletkor','age limit','minimum age'],
  ['hangcsatorn','voice','vc ben','mikrofon'],
  ['kitilt','bann','ban','kizar'],
  ['nemitas','lenemit','timeout','mute'],
  ['csalas','csalni','cheat','hackel'],
  ['nsfw','felnott tartalom','18 as'],
  ['szankcio','buntet','kovetkezmeny','figyelmeztet','penalty']
];

function isRulesChannel(channel) {
  return channel.guild?.rulesChannelId===channel.id ||
    /\b(?:szabaly\w*|hazi\s?rend\w*|szerverszabaly\w*|rules?|guidelines?|code of conduct)\b/.test(normalized(channel.name));
}

function interpret(text) {
  const q=normalized(text);
  const words=q.split(' ');
  const related=topics.filter(group=>group.some(term=>term.includes(' ')?q.includes(term):
    words.some(token=>term==='ban'?token===term:token.startsWith(term))));
  const explicit=/\b(?:szabaly\w*|hazi\s?rend\w*|szabad|engedelyez\w*|megenged\w*|tilos|tiltott|lehet e|rules?|allowed|permitted|forbidden|guidelines?|can i post)\b/.test(q);
  const section=q.match(/(?:^| )(\d{1,2}) (?:pont|szabaly|paragrafus)/)?.[1];
  const policy=Boolean(section) || explicit || related.some(group=>!['hangcsatorn','meghiv'].includes(group[0])) ||
    /\b(?:lehet|szabad|kuldhet\w*|kirakhat\w*|posztolhat\w*|oszthat\w*)\b.*\b(?:link\w*|meghiv\w*|invite\w*)/.test(q);
  const signals=policy?[...new Set(related.flat())]:[];
  return {policy,signals,section};
}

function passage(content,query,keys) {
  const lines=content.split('\n');
  let score=-1, best=0;
  for (let i=0;i<lines.length;i++) {
    const line=normalized(lines[i]);
    let hits=keys.reduce((sum,key)=>sum+Number(line.includes(key)),0);
    if (query.policy) {
      hits+=query.signals.reduce((sum,key)=>sum+Number(line.includes(key))*4,0);
      if (query.section && line.startsWith(query.section+' ')) hits+=100;
    }
    if (hits>score) { score=hits; best=i; }
  }
  const focus=lines[best];
  const needle=[...query.signals,...keys].find(term=>normalized(focus).includes(term));
  const index=needle?normalized(focus).indexOf(needle):0;
  const offset=lines.slice(0,best).reduce((n,line)=>n+line.length+1,0)+Math.max(index,0);
  const start=Math.max(0,Math.min(offset-800,content.length-2500));
  const fragment=focus.split(/(?<=[.!?])\s+/).find(s=>needle&&normalized(s).includes(needle))||focus;
  const quote=score>0 && fragment.trim().length>=12 && fragment.length<=420 &&
    (!query.signals.length || query.signals.some(key=>normalized(fragment).includes(key))) ? fragment.trim():null;
  return {answer:content.slice(start,start+2500),quote};
}

module.exports={normalized,isRulesChannel,interpret,passage};
