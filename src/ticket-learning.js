'use strict';

const {randomUUID}=require('node:crypto');
const {ChannelType,escapeMarkdown}=require('discord.js');
const {SUPPORT_GUILD_ID}=require('./constants');
const config=require('./config');
const core=require('./platform-core');
const {normalized}=require('./ticket-rules');

// Local extraction uses a closed vocabulary. The opening, names, IDs, staff
// replies, attachments and close notes can NEVER become output text. Detect
// the issue from the question and a specific remedy from the staff response.
const remedies=[
  [/\b(?:whitelist\w*|felvetel\w*|csatlakoz\w*|belepes\w*|verifikaci\w*|ellenorz\w*|verification|joining)\b/,[
    [/szabalyzat\w*|hazirend\w*|rules/,'Mit ellenőrizzek belépés előtt?','Olvasd el a szerver hivatalos szabályzatát és az ott megadott belépési feltételeket. Ha elakadsz, írd meg, melyik lépésnél történt a hiba.'],
    [/nyelv\w*|language/,'Miért nem látom a csatornákat belépés után?','A belépési felületen válassz nyelvet, majd ellenőrizd, hogy megjelentek-e a kiválasztott nyelv csatornái.'],
    [/jelentkezesi lap|urlap\w*|application form/,'Hogyan tudok jelentkezni a szerverre?','Töltsd ki a szerver hivatalos jelentkezési űrlapját, majd várd meg a staff visszajelzését.']
  ]],
  [/\b(?:minecraft|fivem|roblox|szerverre|game server)\b/,[
    [/verzio\w*|version/,'Miért nem indul el a játék a szerveren?','Ellenőrizd, hogy a játékod verziója megegyezik-e a szerver által támogatott verzióval.'],
    [/gyorsitotar\w*|cache/,'Hogyan háríthatok el betöltési hibát?','Ellenőrizd a játék gyorsítótárát a hivatalos kliensben, majd indítsd újra a játékot.']
  ]],
  [/\b(?:zene\w*|lejatsz\w*|hang\w*|music|audio|sound)\b/,[
    [/hanger\w*|volume/,'Miért nem hallom a zenét?','Ellenőrizd a Most szól panelen a hangerőt, majd a Discordban a bot helyi hangerejét. Ha valamelyik nulla, emeld meg.'],
    [/beszed|speak|nemitas|unmute/,'Miért néma a bot a hangcsatornában?','Ellenőrizd, hogy a bot nincs-e némítva, és megkapta-e a Beszéd jogot az adott hangcsatornában.'],
    [/audius|hangforras/,'Hogyan találok lejátszható zenét?','A Zenekeresés gombbal keress rá a címre az Audiuson, majd válassz egy lejátszható találatot.']
  ]],
  [/\b(?:rang\w*|role\w*|szint\w*|xp)\b/,[
    [/rangsort|rangsor|rangja fol|rangot fol|hierarch|above|rangja ala/,'Miért nem kaptam meg a rangot?','A szerver kezelője ellenőrizze, hogy a bot rangja a kiosztandó rang fölött van-e, és rendelkezik-e a Rangok kezelése joggal.'],
    [/varakozas|cooldown|idosav|idokoz/,'Miért nem jár minden üzenetért XP?','A Szintek oldalon ellenőrizhető az üzenetek közötti XP-várakozási idő. Az ezen belül küldött üzenetért nem jár újabb XP.'],
    [/mikrofon|nemit|mute/,'Miért nem kapok hangcsatornás XP-t?','Ellenőrizd a mikrofon némítását, majd a /nexa diagnozis paranccsal nézd meg a hangcsatornás feltételeket.']
  ]],
  [/\b(?:ticket\w*|hibajegy\w*|ugyintez\w*)\b/,[
    [/kategoria|category|csatornak kezelese|manage channels/,'Miért nem tudok ticketet nyitni?','A szerver kezelője ellenőrizze a ticketkategóriát és a bot Csatornák kezelése jogosultságát. Utána próbáld újra a ticketpanelen.']
  ]],
  [/\b(?:bejelentkez\w*|dashboard|weboldal\w*|login|kezelofe\w*)\b/,[
    [/kijelentkez|jelentkezz ki|log out|fiokvaltas|masik fiok/,'Miért nem látom a szervert a kezelőfelületen?','Jelentkezz ki a kezelőfelületről, majd azzal a Discord-fiókkal lépj vissza, amellyel a szervert kezeled.']
  ]],
  [/\b(?:esemeny\w*|varolista\w*|jelentkez\w*|event\w*)\b/,[
    [/nexa esemeny|nexa events|varolista/,'Hogyan ellenőrizhetem a jelentkezésemet?','A /nexa esemeny parancsban válaszd ki az eseményt. Ott látod, hogy van-e helyed, vagy hányadik vagy a várólistán.']
  ]]
];
function extract(question,response) {
  const q=normalized(question),a=normalized(response);
  if (!q || !a || /\b(?:jelszo\w*|token\w*|api key|penz\w*|bank\w*|fizet\w*|vasarl\w*|refund|password|ban|kitilt\w*|panasz|zaklat\w*|feljelent\w*|abuse|fenyeget\w*|szemelyes|nem sikerult|megoldatlan|unresolved)\b/.test(q+' '+a)) return null;
  const matches=remedies.filter(([re])=>re.test(q)).flatMap(([,group])=>group.filter(([re])=>re.test(a)));
  if (matches.length!==1) return null;
  const [,title,answer]=matches[0];
  return {title,answer};
}

async function propose(guild,ticket,staffId,web=false) {
  if (!guild?.ownerId || !config.moduleEnabled(guild.id,'tickets') || ticket.status!=='closed' || ticket.priority==='urgent') return;
  if (web ? guild.id!==SUPPORT_GUILD_ID || !['technical','bug','other'].includes(ticket.category) || ticket.user_id===staffId :
    guild.id!==ticket.guild_id || !['support','other'].includes(ticket.category) || ticket.owner_id===staffId) return;
  const category=ticket.category==='other'?'other':'support';
  if (/megoldatlan|nem sikerult|unresolved/.test(normalized(ticket.close_reason))) return;
  const ask=web?ticket.subject:ticket.form_data?.content || ticket.subject;
  let candidate=extract(ask,ticket.close_reason);
  if (!candidate) {
    // At most the closing staff member's last public response in this case.
    const msg=web?await core.query(`SELECT content FROM nexabot_web_support_messages WHERE ticket_id=$1 AND
      author_id=$2 AND source IN ('discord','web') AND NOT internal ORDER BY id DESC LIMIT 1`,[ticket.id,staffId]):
      await core.query(`SELECT content FROM nexabot_ticket_messages WHERE ticket_id=$1 AND guild_id=$2
        AND author_id=$3 AND NOT internal ORDER BY id DESC LIMIT 1`,[ticket.id,guild.id,staffId]);
    candidate=extract(ask,msg.rows[0]?.content);
  }
  if (!candidate) return;
  const {title,answer}=candidate;
  const id=randomUUID(),ownerId=guild.ownerId;
  const result=await core.query(`INSERT INTO nexabot_learning_reviews
    (id,guild_id,owner_id,category,title,answer,source_kind,source_id,source_revision)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
    WHERE NOT EXISTS (SELECT 1 FROM nexabot_autopilot_knowledge WHERE guild_id=$2 AND title=$5
      AND category IN ($4,'') AND retired_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM nexabot_learning_reviews WHERE guild_id=$2 AND created_at>NOW()-INTERVAL '1 hour')
    ON CONFLICT DO NOTHING RETURNING id`,[id,guild.id,ownerId,category,title,answer,web?'web':'discord',ticket.id,ticket.revision]);
  if (!result.rowCount) return;
  try {
    const owner=await guild.fetchOwner({force:true});
    if (owner?.id!==ownerId || guild.ownerId!==ownerId || owner.user?.bot) throw new Error('Recipient unavailable');
    const en=config.getGuildConfig(guild.id).language==='en';
    const t=(hu,english)=>en?english:hu;
    const message=await owner.send({
      embeds:[{color:0x8176ef,title:t('📚  Megjegyezhetem ezt a megoldást?','📚  Save this solution?'),
        description:'**'+escapeMarkdown(guild.name.slice(0,100))+'**\n'+t(
          'Egy lezárt ügy alapján készült általános javaslat. Csak jóváhagyás után használhatom a szerver hasonló ticketjeiben.',
          'A general suggestion from a resolved case. I can use it in similar tickets on this server only after approval.'),
        fields:[{name:t('Kérdés','Question'),value:title},{name:t('Javasolt válasz','Proposed answer'),value:answer}],
        footer:{text:t('7 napig dönthetsz. Válasz nélkül nem tanulom meg.','Expires in 7 days. No response means no approval.')}}],
      components:[{type:1,components:[{type:2,style:3,custom_id:'nxlearn:approve:'+id,label:t('Jóváhagyom','Approve')},
        {type:2,style:4,custom_id:'nxlearn:reject:'+id,label:t('Elutasítom','Reject')}]}],
      allowedMentions:{parse:[]},nonce:id.replaceAll('-','').slice(0,24),enforceNonce:true
    });
    await core.query("UPDATE nexabot_learning_reviews SET message_id=$2 WHERE id=$1 AND status='pending'",[id,message.id]);
    return id;
  } catch {
    await core.query("UPDATE nexabot_learning_reviews SET status='undelivered' WHERE id=$1 AND status='pending'",[id]);
  }
}

async function handle(i) {
  const parsed=/^nxlearn:(approve|reject):([0-9a-f-]{36})$/.exec(i.customId);
  const en=i.locale?.startsWith('en');
  const t=(hu,english)=>en?english:hu;
  const invalid=t('A javaslat már nem elérhető, vagy nem te vagy a szerver tulajdonosa.','This proposal is no longer available or you are not the server owner.');
  if (!parsed || i.guildId || (i.channel ? i.channel.type!==ChannelType.DM : i.context!==1) || i.message?.author?.id!==i.client.user.id)
    return i.reply({content:invalid,flags:64});
  await i.deferUpdate();
  const [,action,id]=parsed;
  const stale=()=>i.followUp({content:invalid,flags:64});
  const item=(await core.query(`SELECT guild_id FROM nexabot_learning_reviews WHERE id=$1 AND owner_id=$2 AND
    message_id=$3 AND status='pending' AND expires_at>NOW()`,[id,i.user.id,i.message.id])).rows[0];
  if (!item || !config.moduleEnabled(item.guild_id,'tickets')) return stale();
  const guild=await i.client.guilds.fetch({guild:item.guild_id,force:true}).catch(()=>null);
  if (!guild || guild.id!==item.guild_id || guild.ownerId!==i.user.id) return stale();
  const accept=action==='approve';
  // One decision owns the row. Publication and approval are one transaction,
  // conditioned on the original closure still being current.
  const result=await core.query(`WITH decision AS (
    UPDATE nexabot_learning_reviews r SET status=$5
    WHERE r.id=$1 AND r.guild_id=$2 AND r.owner_id=$3 AND r.message_id=$4 AND r.status='pending' AND expires_at>NOW()
    AND ($5='rejected' OR
      (r.source_kind='discord' AND EXISTS (SELECT 1 FROM nexabot_tickets t WHERE t.id=r.source_id
       AND t.guild_id=r.guild_id AND t.status='closed' AND t.revision=r.source_revision)) OR
      (r.source_kind='web' AND r.guild_id=$6 AND EXISTS(SELECT 1 FROM nexabot_web_support_tickets t WHERE t.id=r.source_id
       AND t.status='closed' AND t.revision=r.source_revision)))
    RETURNING *
  ), published AS (
    INSERT INTO nexabot_autopilot_knowledge(guild_id,actor_id,title,answer,category,request_key)
    SELECT guild_id,owner_id,title,answer,category,'review:'||id FROM decision WHERE status='approved' RETURNING id
  ) SELECT status FROM decision`,[id,guild.id,i.user.id,i.message.id,accept?'approved':'rejected',SUPPORT_GUILD_ID]);
  if (!result.rowCount) return stale();
  await i.editReply({components:[],content:accept?t('✅ Elmentettem a szerver tudásbázisába.','✅ Saved to the server knowledge base.'):
    t('Elutasítva. Ebből a javaslatból nem tanulok.','Declined. This suggestion will not be used.')});
}

function schedule(guild,ticket,staffId,web=false) {
  void propose(guild,ticket,staffId,web).catch(()=>require('./telemetry').recordError(
    new Error('Ticket learning unavailable'),{guildId:guild?.id,command:'ticket_learning'}).catch(()=>null));
}

module.exports={extract,propose,schedule,handle};
