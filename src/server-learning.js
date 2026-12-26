'use strict';
const {PermissionFlagsBits:P,ChannelType,escapeMarkdown,MessageFlags}=require('discord.js');
const {normalized}=require('./ticket-rules');
const core=require('./platform-core');
const config=require('./config');
const {SUPPORT_GUILD_ID}=require('./constants');

// Only fixed labels can be inferred. Even a malicious channel topic cannot
// become a saved instruction. The raw sample never leaves this process.
const topics=[
  ['FiveM','fivem|five m|gta v rp|gta rp'],
  ['GTA','gta|grand theft auto|gta5|gtaonline|gta v'],
  ['Rendvédelem','rendorseg|rendorsegi|rendorok|rendor\\w*kapitanysag|sheriff|police|lspd|orfk|brfk|terrorelharitas'],
  ['Mentőszolgálat','mentoszolgalat|mentoallomas|ambulance|omsz'],
  ['Tűzoltóság','tuzoltosag|katasztrofavedelem|fire department'],
  ['Szimulátor','szimulator|simulator|euro truck|ets2|sim racing|farm simulator'],
  ['Közösségi szerver','community|barati tarsasag|kozosseg|hangout|tarsalgo|kozossegi szerver'],
  ['Csapat és klán','klan|clan|guild|esports team|e sport csapat'],
  ['Discord-bot','discord bot|discordbot|nexabot|bot fejlesztes'],
  ['Minecraft','minecraft|mc szerver|skyblock|bedwars|survival szerver'],
  ['Roblox','roblox|erlc|emergency hamburg'],
  ['Fortnite','fortnite|battle royale'],
  ['Valorant','valorant'],
  ['Counter-Strike','cs2|csgo|counter strike'],
  ['Szerepjáték (RP)','rp|role ?play(?:ing)?|szerepjatek\\w*|whitelist|frakcio\\w*|karakterlap\\w*|belv|ic ooc'],
  ['Játékközösség','gaming|gamer\\w*|esport\\w*|jatek\\w*|csapattars\\w*|lfg|game community'],
  ['Fejlesztés','coding|developer\\w*|fejleszt\\w*|github|javascript|programoz\\w*'],
  ['Ügyfélszolgálat','ugyfelszolgalat\\w*|support server|bot support|customer support|help ?desk'],
  ['Zene','zenei\\w*|musicians|zeneszek|hangszer\\w*|music production|music community'],
  ['Tartalomkészítés','streamer\\w*|streameles|youtube\\w*|twitch|tartalomkeszit\\w*'],
  ['Tanulás','iskol\\w*|school|tanulas|tananyag\\w*|study group|osztaly\\w*']
].map(([label,pattern])=>[label,new RegExp('\\b(?:'+pattern+')\\b')]);
const types=new Set([ChannelType.GuildText,ChannelType.GuildAnnouncement,ChannelType.GuildForum,ChannelType.GuildVoice]);
function publicRoom(guild,ch) {
  const role=guild.roles?.everyone;
  const read=[P.ViewChannel,P.ReadMessageHistory];
  return role && ch.guildId===guild.id && types.has(ch.type) && !ch.nsfw && !ch.parent?.nsfw &&
    !/^nexabot-(?:ticket|web-support)/i.test(ch.topic||'') &&
    ch.permissionsFor?.(role)?.has(read) && !ch.permissionOverwrites?.cache?.some(x=>x.deny.any(read));
}
function infer(guild) {
  if (guild.id===SUPPORT_GUILD_ID) return ['NEXA Bot · ügyfélszolgálat'];
  const header=normalized([guild.name,guild.description,/🎮/.test(guild.name)?'gaming':''].join(' '));
  const rooms=[...guild.channels.cache.values()].filter(ch=>publicRoom(guild,ch))
    .map(ch=>normalized(ch.name+' '+(ch.topic||'').slice(0,320)));
  return topics.map(([label,pattern])=>({label,score:(pattern.test(header)?6:0)+
      Math.min(5,rooms.filter(s=>pattern.test(s)).length)}))
    .filter(x=>x.score>=2).sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.label);
}
const pending=new Map();
async function profile(guild) {
  if (guild?.available===false || !guild?.channels?.cache ||
      !config.moduleEnabled(guild.id,'tickets')) return null;
  if (pending.has(guild.id)) return pending.get(guild.id);
  const detected=infer(guild);
  const job=(async()=>{
    const result=await core.query(`WITH saved AS (
      INSERT INTO nexabot_server_topics(guild_id,detected) VALUES($1,$2::jsonb)
      ON CONFLICT(guild_id) DO UPDATE SET detected=EXCLUDED.detected, updated_at=NOW()
      WHERE nexabot_server_topics.detected IS DISTINCT FROM EXCLUDED.detected RETURNING override_topic
    ) SELECT override_topic FROM saved UNION ALL
      SELECT override_topic FROM nexabot_server_topics WHERE guild_id=$1 AND NOT EXISTS(SELECT 1 FROM saved) LIMIT 1`,
      [guild.id,JSON.stringify(detected)]);
    const manual=result.rows[0]?.override_topic;
    return {theme:manual || detected.join(', '),inferred:!manual};
  })();
  pending.set(guild.id,job);
  try {return await job;} finally {pending.delete(guild.id);}
}
async function context(guild) {
  const info=await profile(guild).catch(()=>null);
  return info?.theme ? info : null;
}
function question(text) {
  return /^(?:(?:mi|milyen) (?:ez|ennek|a szerver|a szerverunk|ennek a szervernek|itt|a) (?:a )?(?:temaja|tematikaja|tema|tematika|szerver)|milyen szerver ez|mirol szol (?:ez )?(?:a )?szerver(?:unk)?|what is this server about|what kind of server is this)$/.test(normalized(text));
}
function describe(info,en) {
  if (!info?.theme) return en?'The server theme is unclear. A manager can set it with `/nexa topic`.':
    'A szerver témája még nem egyértelmű. A szerver kezelője a `/nexa tema` paranccsal adhatja meg.';
  const label=info.inferred?(en?'Likely theme':'Valószínű téma'):(en?'Server theme':'A szerver témája');
  return label+' · **'+escapeMarkdown(info.theme)+'**';
}
function safe(value) {
  return value && !require('./ai').looksSensitive(value) &&
    !/(?:@|https?:|discord\.gg\/|[\r\n]|\d{9,}|<[#@]|\p{Bidi_Control})/iu.test(value);
}
async function handle(i) {
  if (!i.deferred) await i.deferReply({flags:MessageFlags.Ephemeral});
  const t=(hu,en)=>i.locale?.startsWith('en')?en:hu;
  const reply=content=>i.editReply({content,allowedMentions:{parse:[]}});
  const guild=i.guild;
  if (!guild || !config.moduleEnabled(guild.id,'tickets')) return reply(t('A ticketmodul nincs bekapcsolva.','Tickets are disabled.'));
  try {
    await core.manager(guild,i.user.id);
    if (i.options.getSubcommand()==='tanit') {
      const title=i.options.getString('kerdes',true).trim(),answer=i.options.getString('valasz',true).trim();
      if (!safe(title)||!safe(answer)||i.options.getBoolean('jovahagyom',true)!==true) return reply(t(
        'Csak jóváhagyott, nyilvánosan megosztható választ adj meg, említés, link és személyes adat nélkül.',
        'Approve a public answer without links, mentions or personal data.'));
      await require('./next-autopilot').publish(guild,i.user.id,{title,answer,category:'',approved:true,requestKey:'learn:'+i.id});
      return reply(t('✅ Elmentettem a szerver ticketes tudásbázisába. A bejegyzést a webes tudásbázisban vonhatod vissza.',
        '✅ Saved to this server’s ticket knowledge base. You can retire this answer in the web dashboard.'));
    }
    const input=i.options.getString('leiras')?.trim();
    if (input!==undefined) {
      if (!safe(input) || input.length>140) return reply(t('Adj meg egy rövid, nyilvános témát link, említés és személyes adat nélkül.',
        'Enter a short public topic without links, mentions or personal data.'));
      await core.query(`INSERT INTO nexabot_server_topics(guild_id,override_topic) VALUES($1,$2)
        ON CONFLICT(guild_id) DO UPDATE SET override_topic=EXCLUDED.override_topic,updated_at=NOW()`,
        [guild.id,input.toLowerCase()==='auto'?null:input]);
      await core.audit('server_topic_updated',{guildId:guild.id,actorId:i.user.id});
    }
    await pending.get(guild.id);
    const info=await profile(guild);
    const {rows}=await core.query('SELECT count(*)::int AS total FROM nexabot_autopilot_knowledge WHERE guild_id=$1 AND retired_at IS NULL',[guild.id]);
    return reply(describe(info,i.locale?.startsWith('en'))+'\n'+t('Jóváhagyott válaszok','Approved answers')+' · '+rows[0].total+'\n\n'+
      t('A `/nexa tema leiras:auto` visszaállítja a felismerést. A `/nexa tanit` egy ellenőrzött választ ment a ticketekhez.',
        'Use `/nexa topic description:auto` for automatic detection. Use `/nexa teach` to save an approved ticket answer.'));
  } catch(error) {
    if (error.status!==403) void require('./telemetry').recordError(new Error('Server topic operation failed'),{guildId:guild.id,command:'server_topic'}).catch(()=>null);
    return reply(error.status===403?t('A Szerver kezelése jog szükséges.','Manage Server is required.'):
      t('A mentést nem sikerült ellenőrizni. Nézd meg a beállítást.','Could not verify the operation. Check your settings.'));
  }
}

function start(client) {
  let running=false;
  async function sync() {
    if (running) return;
    running=true;
    let count=0, detected=0, failed=0;
    try {
      await core.query('DELETE FROM nexabot_learning_reviews WHERE expires_at<=NOW()').catch(()=>{failed++;});
      for (const guild of client.guilds.cache.values()) {
        try {
          const info=await profile(guild);
          if (info) {count++;if (info.theme) detected++;}
        } catch {failed++;}
      }
      console.log('NEXA ticket topics · servers='+count+' classified='+detected+' failed='+failed);
    } finally { running=false; }
  }
  void sync();
  setInterval(sync,15*60_000).unref();
}
module.exports={publicRoom,infer,profile,context,question,describe,handle,start};
