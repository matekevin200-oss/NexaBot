'use strict';

// Offline nearest-neighbour intent classifier. The only training examples are
// curated help questions. No message, user, ticket or inference is kept.
const { normalized } = require('./ticket-rules');
const data = [
  [
    ['nem szól a zene','miért nem szól a zene','nem hallom a zenét','miért nincs hang','a bot bent van de nem hallom','néma a bot','akadozik a zene','a zene nem indul el','nincs hang a zenénél','nem működik a zene'],
    'Lépj be a saját hangcsatornádba, és nyomd meg a **Most szól** gombot. Ha 0% a hangerő, emeld meg. Ha fut a szám, ellenőrizd a bot némítását és a Beszéd jogát. A `/nexa diagnozis` zenei ellenőrzése megmutatja, hol akadt el a lejátszás.',
    ['no sound from music','bot joined but no audio','music is not playing','music is silent','why is there no sound'],
    'Join your voice channel and open **Now playing**. Raise the volume if it is at 0%. If the track is running, check server mute and Speak permission. Run `/nexa diagnose` and select music.'
  ],
  [
    ['hogyan rakom be a botot vc be','hogy tudok zenét lejátszani','zene keresés','zenét szeretnék hallgatni','hogyan játszok le zenét','hogy indítsak zenét','zenekeresés'],
    'Lépj be egy hangcsatornába. A **Zenekeresés** gombbal keress címre és előadóra, majd válassz a listából. A `/play` az első találatot indítja. A lejátszó automatikusan csatlakozik.',
    ['how do i play music','how to search for music','join my voice channel','play a song'],
    'Join voice, open **Search music**, enter a title and artist, then pick a result. `/play` starts the first match and connects automatically.'
  ],
  [
    ['youtube link nem működik','spotify link','youtube zene','miért nem játssza le a youtube linket'],
    'A YouTube- és Spotify-linkből a NEXA a szám adatait olvassa ki. Közvetlen lejátszáshoz beállított hangforrás kell. A címmel az Audiuson is kereshetsz.',
    ['youtube link not working','spotify link not playing','how to play youtube music'],
    'YouTube and Spotify links provide metadata. Playback requires a configured audio source. You can also search Audius by title.'
  ],
  [
    ['nem kapok xp t','miért nem kapok xp t','nem működik a szintrendszer','nem jön az xp','hangcsatorna xp','mennyi xp jár'],
    'Futtasd a `/nexa diagnozis` parancsot, és válaszd az XP-t. A szerver kezelője a Szintek oldalon külön állítja az üzenetek, reakciók, hangcsatornás idő és képernyőmegosztás értékét.',
    ['why am i not getting xp','no voice xp','how much xp do i get','xp is not working'],
    'Run `/nexa diagnose` and select XP. The server manager sets rewards for messages, reactions, voice time and screen sharing on the Levels page.'
  ],
  [
    ['nem kaptam meg a rangot','szintlépés után nem adott rangot','jutalomrang beállítás','hogyan állítom be a szinteket','szint rang'],
    'A Szintek oldalon rendeld a rangot a kívánt szinthez. A NEXA rangja legyen a jutalomrang fölött, és legyen Rangok kezelése joga. A `/nexa diagnozis` paranccsal ellenőrizheted a jutalomrangot.',
    ['missing level role','did not receive my role','set up level rewards'],
    'Assign the reward on the Levels page. Move the bot role above the reward and grant Manage Roles. Check the setup with `/nexa diagnose`.'
  ],
  [
    ['hol tudok ticketet nyitni','hogyan nyissak ticketet','hibajegy nyitása','nem tudok ticketet nyitni','ticket nem működik'],
    'A szerver ticketpaneljén válassz kategóriát, majd írd le a hibát. Ha nem nyílik meg, a `/nexa diagnozis` ticketellenőrzésével nézd meg a panelt és a jogosultságokat.',
    ['how to open a ticket','cannot open a ticket','ticket panel not working'],
    'Select a category on the ticket panel and describe the problem. If the panel fails, use the ticket check in `/nexa diagnose`.'
  ],
  [
    ['hogyan jelentkezhetek eseményre','várólista helyem','hol látom az eseményeket','jelentkezés lemondása','közösségi programok'],
    'A `/nexa esemeny` megmutatja a programokat, a helyedet és a várólistát. Válassz eseményt a jelentkezéshez vagy a lemondáshoz. A Discord Érdekel gombja külön működik.',
    ['how to join an event','event waitlist','cancel my registration'],
    'Open `/nexa events`, select an event and sign up or withdraw. You can check your waitlist position there. Discord’s Interested button is separate.'
  ],
  [
    ['hogyan működik az ai','az ai hogyan működik','melyik ai van bekötve','mivel működik a nexa ai','elfogyott az ai kredit','hogyan működik a nexa ai'],
    'Az egyszerű kérdésekre helyben válaszolok. Összetett kérdésnél a Gemini megkapja a kérdést és a szükséges, engedélyezett hátteret. Ha a Gemini nem érhető el, helyben keresek a súgóban. A `/nexa kerdes` válaszát csak te látod.',
    ['how does nexa ai work','which ai do you use','how does the ai work'],
    'I handle simple questions locally. For complex requests Gemini receives your question and permitted context. Local help remains available if Gemini is unavailable. Only you can see your `/nexa ask` response.'
  ]
];

function vector(text) {
  const values = new Set();
  for (const word of normalized(text).split(' ')) {
    if (!word) continue;
    const padded='^'+word+'$';
    for (let i=0;i<padded.length-2;i++) values.add(padded.slice(i,i+3));
  }
  return values;
}
const training = data.flatMap(([hu,answer,en,english],id) =>
  [...hu.map(q=>({q,answer,lang:'hu'})),...en.map(q=>({q,answer:english,lang:'en'}))]
    .map(row=>({...row,id,features:vector(row.q)})));
const df=new Map();
for (const row of training) for (const term of row.features) df.set(term,(df.get(term)||0)+1);
const weight=term=>(1+Math.log((1+training.length)/(1+(df.get(term)||0))))**2;
const length=set=>Math.sqrt([...set].reduce((sum,term)=>sum+weight(term),0));
for (const row of training) row.norm=length(row.features);

function match(text,threshold=0.61) {
  if (typeof text!=='string' || text.length>170) return null;
  const features=vector(text.replace(/^(?:szia|hell[oó]|hello|hi|hey)[,!. ]+/iu,'')),norm=length(features);
  if (!norm) return null;
  const scores=new Map();
  for (const row of training) {
    let dot=0;
    for (const term of row.features) if (features.has(term)) dot+=weight(term);
    const score=dot/(norm*row.norm);
    if (score>(scores.get(row.id)?.score||0)) scores.set(row.id,{score,answer:row.answer,language:row.lang});
  }
  const [best,other]=[...scores.values()].sort((a,b)=>b.score-a.score);
  return best && best.score>=threshold && best.score-(other?.score||0)>=0.09 ? best : null;
}

function temporary(error) {
  const status=Number(error?.providerStatus);
  return status===429 || status===408 || status>=500 ||
    ['TimeoutError','AbortError'].includes(error?.name) || error?.code==='AI_NETWORK';
}
function localReply(question) {
  const found=match(question);
  if (found) return (found.language==='hu'?'📚 **Helyi súgó**\n':'📚 **Local help**\n')+found.answer;
  return /^(how|where|why|what|can|when|who|my|could|is|do|please)\b/i.test(question)
    ? 'Gemini is unavailable and I couldn’t find a reliable local answer. Which feature, error or rule do you need help with?'
    : 'A Gemini most nem érhető el, és nem találtam biztos helyi választ. Melyik funkcióról, hibaüzenetről vagy szabályról van szó?';
}

// Only private replies can cite a channel whose audience may be restricted.
// Validate both the current text and membership before returning a quotation.
async function serverReply(guild,userId,text,privateReply) {
  if (!guild) return null;
  const q=normalized(text);
  if (/^(?:hany(?:an)? (?:tagja van a szervernek|tag van|vagyunk)|mekkora a szerver|how many members)(?: itt| a szerveren| are there| on this server)?$/.test(q) &&
      Number.isInteger(guild.memberCount)) {
    return q.startsWith('how') ? `Discord reports **${guild.memberCount} members**, including bots.` :
      `A Discord szerint **${guild.memberCount} tag** van a szerveren a botokkal együtt.`;
  }
  if (/^(?:itt |ezen a szerveren )?(?:mennyi xp (?:jar|kaphato)|mennyi xp t kapok|miert jar xp|hogyan (?:kapok|szerezhetek) xp t)\b/.test(q) && !/szabaly|tilos|buntet|rang|szint/.test(q)) {
    const config=require('./config');
    return config.moduleEnabled(guild.id,'levels') ? require('./xp-rules').xpRates(config.getGuildConfig(guild.id).community) :
      'A szintrendszer ezen a szerveren ki van kapcsolva.';
  }
  const policy=require('./ticket-rules').interpret(text);
  if (!policy.policy || !/\b(?:itt|nalatok|szerver\w*|szabaly\w*|mit ir|tilos|szabad|engedelyez\w*|lehet e|hazi\s?rend\w*|server|rules?|allowed|permitted|forbidden|can i post)\b/.test(q)) return null;
  const en=/\b(?:rules?|on this server|allowed|permitted|forbidden|can i post)\b/.test(q);
  if (!privateReply) return en ? 'Use `/nexa ask` to look up this server’s rules privately.' :
    'Írd be ezt a kérdést a `/nexa kerdes` paranccsal. A szabályzatból vett idézetet és a forrást csak neked mutatom meg.';
  const posts=require('./ticket-announcements');
  const none=en?'I couldn’t verify the relevant rule. Ask a moderator before proceeding.':
    'Nem találtam ellenőrizhető szabálypontot erre a kérdésre. Kérdezd meg a moderátorokat, mielőtt továbblépsz.';
  const found=await posts.matching(guild,userId,text).catch(()=>[]);
  for (const post of found) {
    if (!post.rules || !/^discord:\d{16,22}$/.test(post.id) || !/^\d{16,22}$/.test(post.channelId)) continue;
    const url='https://discord.com/channels/'+guild.id+'/'+post.channelId+'/'+post.id.slice(8);
    if (post.url!==url) continue;
    const location=/\b(?:hol|where)\b/.test(q) && !policy.signals.length && !policy.section;
    const line=post.quote?.trim();
    if (!location) {
      if (!line || !post.answer?.includes(line) || line.length>420 || /https?:|@everyone|@here|<[@#]/i.test(line) ||
          require('./ai').looksSensitive(line)) continue;
      if (policy.section ? !normalized(line).startsWith(policy.section+' ') :
        !policy.signals.some(key=>normalized(line).includes(key))) continue;
    }
    if (!await posts.stillVisible(guild,userId,post).catch(()=>false)) continue;
    const link=(en?'[Server rules]':'[Szerver szabályzata]')+'(<'+url+'>)';
    if (location) return link;
    return (en?'📖 **From the server rules**':'📖 **Részlet a szabályzatból**')+'\n> '+
      require('discord.js').escapeMarkdown(line.replace(/\s+/g,' '))+'\n'+link;
  }
  return none;
}

module.exports={match,temporary,localReply,serverReply};
