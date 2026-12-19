'use strict';

const { ChannelType, PermissionFlagsBits: P, escapeMarkdown } = require('discord.js');
const { isStaff } = require('./utils');
const config = require('./config');
const events = require('./community-events');
const { sensitive } = require('./ai-tools');
const { createWindowLimiter } = require('./rate-limit');
const publishLimit = createWindowLimiter({ windowMs: 60_000, limit: 1 });
const zone = 'Europe/Budapest';
const hour = 3600_000;
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', hourCycle:'h23' });
const slotsCache = new Map();

// Aggregate timestamps only. Cap each day's score so a single burst cannot
// outrank a recurring weekly window. Neither the data nor counts go to Gemini.
const activitySql = `WITH hours AS (
  SELECT (created_at AT TIME ZONE 'Europe/Budapest')::date AS day,
         EXTRACT(HOUR FROM created_at AT TIME ZONE 'Europe/Budapest')::int AS hr, COUNT(*) AS n
  FROM nexabot_activity_receipts
  WHERE guild_id=$1 AND event='message'
    AND created_at >= (($2::date-28)::timestamp AT TIME ZONE 'Europe/Budapest')
    AND created_at < ($2::date::timestamp AT TIME ZONE 'Europe/Budapest')
  GROUP BY 1,2
) SELECT EXTRACT(DOW FROM day)::int AS weekday, hr, COUNT(*)::int AS weeks,
  SUM(LEAST(n,30))::int AS score FROM hours WHERE hr BETWEEN 15 AND 22
  GROUP BY 1,2 HAVING COUNT(*)>=2 ORDER BY weeks DESC, score DESC, weekday, hr`;

function timeSlots(rows, now = Date.now()) {
  // Iterating UTC instants also handles a DST change between now and the event.
  const upcoming = new Map();
  for (let k = 37; k <= 37 + 8 * 24; k++) {
    const ms = (Math.floor(now / hour) + k) * hour;
    const [day, localHour] = dateFormat.format(ms).split(' ');
    const hr = Number(localHour);
    if (hr < 15 || hr > 22) continue;
    const key = new Date(day).getUTCDay() + '/' + hr;
    if (!upcoming.has(key)) upcoming.set(key, { ms, day, hr });
  }
  const slots = [];
  const fallback = [{weekday:5,hr:19},{weekday:6,hr:18},{weekday:0,hr:17},{weekday:3,hr:19}];
  for (const row of [...rows, ...fallback]) {
    const slot = upcoming.get(row.weekday + '/' + row.hr);
    if (!slot || slots.some(item => item.day === slot.day)) continue;
    slots.push({ ...slot, weeks: row.weeks || 0 });
    if (slots.length === 3) break;
  }
  return slots.sort((a,b) => a.ms - b.ms);
}

async function recommend(guildId) {
  const day = dateFormat.format(Date.now()).slice(0,10);
  let entry = slotsCache.get(guildId);
  if (!entry || entry.day !== day) {
    if (slotsCache.size >= 300) slotsCache.delete(slotsCache.keys().next().value);
    const promise = config.dbQuery(activitySql, [guildId, day]).then(data => data?.rows || []).catch(() => []);
    entry = { day, promise };
    slotsCache.set(guildId, entry);
  }
  return timeSlots(await entry.promise);
}

const templates = [
  [
    ['🎮 Fordított játékszabályok','A nézők minden kör előtt választanak egy vicces nehezítést.',
      'Alkossatok vegyes csapatokat, és gyűjtsetek ötleteket a chatben.',
      'Játsszatok három rövid kört. Például az elsőben csak suttogva lehet taktikázni.',
      'Szavazzatok a legviccesebb pillanatra. A győztes válassza ki a következő játékot.'],
    ['🎮 The rule remix','Spectators choose a playful twist before each round.',
      'Mix newcomers and regulars into teams and collect ideas in chat.',
      'Play three short rounds. Start with a round where all tactics must be whispered.',
      'Vote for the funniest moment. The winner picks the next game.']
  ],[
    ['🧩 Három nyom, egy válasz','Találjátok ki egymás kedvenc játékát, filmjét vagy zenéjét három nyomból.',
      'Mindenki írjon három nyomot a nehéztől a könnyűig.',
      'Egyesével jöjjenek a nyomok. Az első nyom után 3, a második után 2, az utolsó után 1 pont jár.',
      'A legtöbb pontot szerző játékos mutassa be a kedvenc megfejtését.'],
    ['🧩 Three clues, one answer','Guess a favourite game, film or song from three clues.',
      'Everyone writes three hints, from hardest to easiest.',
      'Reveal one hint at a time. Award 3, 2 or 1 point based on how early someone guesses correctly.',
      'Invite the top scorer to share their favourite answer.']
  ],[
    ['🎨 Közös világépítés','Építsetek egy képzeletbeli várost közösen, rajzzal, szöveggel vagy játékban.',
      'Találjatok ki egy különleges szabályt a városnak, például hogy minden ház lebeg.',
      'Kis csapatokban tervezzetek egy-egy városrészt. Félidőben kapcsoljátok össze két csapat ötletét.',
      'Tartsatok rövid városnézést, majd szavazzatok a város nevéről.'],
    ['🎨 Build a world together','Create a fictional city through drawings, writing or a game.',
      'Choose a rule for your city, such as every building must float.',
      'Design one neighbourhood per team. Halfway through, connect two teams’ ideas.',
      'Take a quick city tour and vote on the city name.']
  ]
];

const fields = ['title', 'hook', 'intro', 'main', 'finale'];
const limits = [62, 155, 175, 245, 175];
const schema = { type: 'object', additionalProperties: false, required: fields,
  properties: Object.fromEntries(fields.map((key,n) => [key, { type: 'string', maxLength: limits[n] }])) };
const clean = value => typeof value === 'string' && value.trim().length >= 3 &&
  !sensitive(value) && !/[\p{Cc}\p{Cf}<>`]|(?:https?:|www\.|[\w-]+\.[a-z]{2,}\b)/iu.test(value);
function validate(data) {
  if (!fields.every((field,n) => clean(data?.[field]) && data[field].length <= limits[n])) return null;
  return fields.map(field => escapeMarkdown(data[field].trim()));
}

async function idea({ hu, generate }, theme, last = -1) {
  const language = hu ? 'Hungarian' : 'English';
  const prompt = `Create a specific fun 45-minute Discord group activity in ${language} for 4 to 20 people.
    Respect the theme, welcome new members, and include a non-voice participation option. Write an inviting title and one-sentence hook.
    Give concrete host instructions for a 5-minute intro, 30-minute main challenge with one example and 10-minute finale.
    Use plain text. No URLs, mentions, private data, dates, money, prizes, advertising or moderation actions.`;
  const ai = validate(await generate('planner', theme || 'Community game night', prompt, schema));
  if (ai) return { lines: ai, model: true, index: last };
  const lower = theme.toLowerCase();
  const index = last >= 0 ? (last + 1) % templates.length :
    /rajz|creativ|kreatív|minecraft|épít|build/.test(lower) ? 2 : /kv[ií]z|quiz|ismer|zene|music/.test(lower) ? 1 : 0;
  return { lines: templates[index][hu ? 0 : 1], model: false, index };
}

async function pollAccess(i, member, t) {
  if (!isStaff(member) || !config.moduleEnabled(i.guildId, 'suggestions')) {
    return t('Szavazáshoz staffjog és bekapcsolt javaslatmodul kell.', 'Publishing requires staff access and the Suggestions module.');
  }
  if (i.channel.type !== ChannelType.GuildText || /^nexabot-(?:ticket|web-support)/i.test(i.channel.topic || '')) {
    return t('A szavazáshoz normál szöveges csatornában indítsd a parancsot.', 'Run the command in a regular text channel to publish.');
  }
  for (const actor of [member, i.guild.members.me]) {
    if (!actor || !i.channel.permissionsFor(actor)?.has([P.ViewChannel,P.SendMessages,P.SendPolls])) {
      return t('A szavazáshoz neked és a botnak is üzenetküldési és szavazási jog kell.', 'Both you and NEXA need Send Messages and Send Polls.');
    }
  }
  try {
    await require('./platform-moderation').commandAccess({ guild:i.guild, guildId:i.guildId, user:i.user, commandName:'szavazas' });
  } catch {
    return t('A szavazási parancs itt nem érhető el számodra.', 'You cannot use the poll command here.');
  }
  return null;
}

function pollPayload(plan, t, nonce) {
  const [title,hook] = plan.lines;
  const answers = plan.slots.map(({ms}) => ({ text: new Intl.DateTimeFormat(t('hu-HU','en-GB'),
    { timeZone: zone, weekday:'short', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).format(ms) }));
  const stamps = plan.slots.map(({ms},n) => `**${n+1}.** <t:${ms/1000}:F>`).join('\n');
  return {
    content: `**${title}**  ·  45 ${t('perc','min')}\n${hook}\n\n${stamps}\n` +
      t('Jelöld az összes neked megfelelő időpontot. A listában a saját időzónádat látod, a szavazólapon a budapestit.',
        'Choose every time you can make. The list shows your local time. Poll options use Budapest time.'),
    poll: { question: { text: t('Mikor érnél rá? 🇭🇺 Budapesti idő', 'When can you join? 🇭🇺 Budapest time') },
      answers, duration: 24, allowMultiselect: true },
    nonce, enforceNonce: true, allowedMentions: { parse: [] }
  };
}

async function run(ctx) {
  const { i, member, t, session, action, start, warn } = ctx;
  const staff = isStaff(member);
  if (session.sent) {
    await warn(t('Ezt a szavazást már elindítottad.', 'This poll was already posted.'));
    return;
  }
  const id = 'nxai:' + session.id + ':';
  const button = (key, label, name, style = 2) => ({ type: 2, style, custom_id: id + key, label, emoji: { name } });
  const row = (...components) => [{ type: 1, components }];
  if (!start && /^(date|cap|abort|confirm)\d+$/.test(action)) return events.editDraft(ctx);
  delete session.draft;
  if (start || action === 'another') {
    const theme = start ? (i.options.getString('tema') || '').trim().slice(0,180) : '';
    const [plan, slots] = await Promise.all([
      idea(ctx, theme, session.plan?.index), staff ? recommend(i.guildId) : []
    ]);
    session.plan = { ...plan, slots };
    session.revision = (session.revision || 0) + 1;
    session.confirm = false;
  }
  const plan = session.plan;
  if (!plan) throw new Error('Missing plan');
  const [title, hook, intro, main, finale] = plan.lines;
  if (action === 'schedule' + session.revision && events.manager(ctx) && plan.slots.length === 3) {
    session.confirm = false;
    return events.openDraft(ctx,title,hook,plan.slots);
  }
  const preview = action === 'preview' + session.revision;
  const publish = action === 'publish' + session.revision;
  if (!start && !preview && !publish && !['another','back'].includes(action)) {
    await warn(t('Az előnézet időközben változott.', 'The preview has changed.'));
    return;
  }
  const reason = staff && plan.slots.length === 3 ? await pollAccess(i, member, t) : null;
  if (preview || publish) {
    if (!staff || !plan.slots.length || reason || (publish && !session.confirm)) {
      await warn(reason || t('Indíts új tervet a megfelelő jogosultsággal.', 'Start again with the required permissions.'));
      return;
    }
    const payload = pollPayload(plan, t, session.id);
    if (preview) {
      session.confirm = true;
      return { embeds: [{ title: t('🗳️  Szavazás előnézete','🗳️  Poll preview'), color:0xf3bd62,
        description: payload.content, fields: [
          { name: payload.poll.question.text, value: payload.poll.answers.map(a => '◯  ' + a.text).join('\n') },
          { name: t('Közzététel','Publication'), value: `<#${i.channelId}> · 24 ${t('óra, több válasz megjelölhető','hours, multiple choices allowed')}` }
        ] }], components: row(button('back', t('Vissza','Back'), '↩️'),
          button('publish' + session.revision, t('Szavazás közzététele itt','Post poll here'), '🗳️', 3)) };
    }
    if (!publishLimit.consume(i.guildId).allowed) {
      await warn(t('Percenként egy programszavazás indítható. Próbáld újra később.',
        'Only one event poll per minute. Try again shortly.'));
      return;
    }
    // A replay of this interaction must never publish another poll, even if
    // Discord accepted the message but the HTTP response was lost.
    session.sent = true;
    try {
      const sent = await i.channel.send(payload);
      const tracked = await events.savePoll(i,sent,plan,payload).then(()=>true).catch(()=>false);
      const next = tracked ? t('Lezárás után a szerverkezelő itt a `/nexa esemeny` paranccsal hirdetheti meg a nyertes időpontot.',
        'After voting closes, a manager can use `/nexa events` in this channel to schedule the winner.') :
        t('A szavazás él, de az eredményét nem sikerült összekapcsolni az eseménykezelővel.',
          'The poll was posted, but could not be linked to the event hub.');
      return { embeds: [{ title: t('✅  Szavazás elindítva','✅  Poll published'), color:0x23b589,
        description: `[${title}](${sent.url}) · <t:${Math.floor(Date.now()/1000)+86400}:R> ${t('lezárul','until voting closes')}`,
        fields: [{ name: t('A szervező terve','Host notes'), value: [intro,main,finale].join('\n') },
          {name:t('Következő lépés','Next step'),value:next}] }], components: [] };
    } catch {
      return { embeds: [{ title: t('A küldés nem igazolható','Could not verify delivery'),
        description: t('Nézz rá a csatornára új szavazás indítása előtt.', 'Check the channel before starting a new poll.') }], components: [] };
    }
  }
  session.confirm = false;
  const controls = [button('another', t('Másik ötlet','Another idea'), '🎲')];
  const blocks = [
    { name:t('👋  Bemelegítés  ·  5 perc','👋  Warm-up  ·  5 min'), value:intro },
    { name:t('🎯  Kihívás  ·  30 perc','🎯  Challenge  ·  30 min'), value:main },
    { name:t('🏁  Lezárás  ·  10 perc','🏁  Finale  ·  10 min'), value:finale }
  ];
  if (staff && plan.slots.length) {
    const options = plan.slots.map(({ ms,weeks }) => `<t:${ms/1000}:F>  ·  ` +
      (weeks ? t(`${weeks}/4 héten aktív`, `active in ${weeks}/4 weeks`) : t('mintaidőpont','sample time')));
    blocks.push({ name:t('📅  Ajánlott kezdés  ·  előző 28 nap','📅  Suggested starts  ·  last 28 days'),
      value: options.join('\n') + (reason ? '\n\n' + reason : '') });
    if (!reason) controls.push(button('preview' + session.revision,t('Szavazás előnézete','Preview poll'),'🗳️',1));
    if (events.manager(ctx)) controls.push(button('schedule' + session.revision,t('Esemény tervezése','Schedule event'),'📅',3));
  } else {
    blocks.push({ name:t('💡  Szervezés','💡  Hosting'),
      value:t('Küldd el az ötletet a staffnak. Ők itt időpontokat is javasolhatnak és szavazást indíthatnak.',
        'Share your idea with staff. They can use this tool to suggest times and start a poll.') });
  }
  return { embeds:[{ title, description:hook, color:0x7166ee, fields:blocks,
    footer:{text:(plan.model ? 'Gemini' : t('Helyi programötlet','Local event idea')) +
      t('  •  Privát terv  •  45 perc','  •  Private plan  •  45 min')} }], components:row(...controls) };
}

module.exports = { run, timeSlots, validate, pollPayload, activitySql };
