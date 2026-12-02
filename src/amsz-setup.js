const {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');
const { dbQuery, getGuildConfig, setGuildConfig } = require('./config');

const GUILD_ID = '1538593417334890509';
const KEY = 'amsz-full-rebuild-v3';
const COLORS = { navy: 0x17365d, blue: 0x2457a7, light: 0x73a5dc, red: 0x9d2933, gold: 0xc5a34a, green: 0x2d7d64, gray: 0x7d8790 };

const SERVICE_ROLE_DEFS = [
  { key: 'director', name: '🚑 Főigazgató', color: COLORS.gold, hoist: true, permissions: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.KickMembers, PermissionFlagsBits.ModerateMembers] },
  { key: 'deputy', name: '🩺 Főigazgató-helyettes', color: COLORS.gold, hoist: true, permissions: [] },
  { key: 'medical', name: '⚕️ Orvosigazgató', color: COLORS.navy, hoist: true, permissions: [] },
  { key: 'dispatch', name: '📡 Mentésirányító', color: COLORS.blue, hoist: true, permissions: [] },
  { key: 'paramedic', name: '🚨 Mentőtiszt', color: COLORS.blue, hoist: true, permissions: [] },
  { key: 'nurse', name: '🩹 Mentőápoló', color: COLORS.light, hoist: true, permissions: [] },
  { key: 'technician', name: '🧰 Mentőtechnikus', color: COLORS.light, hoist: false, permissions: [] },
  { key: 'driver', name: '🚐 Gépkocsivezető', color: COLORS.gray, hoist: false, permissions: [] },
  { key: 'trainee', name: '🎓 Mentőszolgálati tanuló', color: COLORS.green, hoist: false, permissions: [] },
  { key: 'candidate', name: '📝 TGF-jelölt', color: COLORS.green, hoist: false, permissions: [] },
  { key: 'member', name: '🚑 Mentőszolgálati állomány', color: COLORS.blue, hoist: false, permissions: [] },
  { key: 'public', name: '👤 Lakosság', color: COLORS.gray, hoist: false, permissions: [] }
];
const RANK_LABELS = {
  director:'FŐIGAZGATÓ', deputy:'FŐIGAZGATÓ-HELYETTES', medical:'ORVOSIGAZGATÓ', dispatch:'MENTÉSIRÁNYÍTÓ',
  paramedic:'MENTŐTISZT', nurse:'MENTŐÁPOLÓ', technician:'MENTŐTECHNIKUS', driver:'GÉPKOCSIVEZETŐ',
  trainee:'TANULÓ', candidate:'TGF-JELÖLT', member:'ÁLLOMÁNY', public:'LAKOSSÁG'
};
const ROLE_DEFS = SERVICE_ROLE_DEFS.flatMap((role, index) => {
  if (index === SERVICE_ROLE_DEFS.length - 1) return [role];
  const next = SERVICE_ROLE_DEFS[index + 1];
  return [role, {
    key: `divider_${role.key}`,
    name: `──── ${RANK_LABELS[role.key]} / ${RANK_LABELS[next.key]} ────`,
    color: COLORS.gray, hoist: false, permissions: [], mentionable: false, divider: true
  }];
});

const CATEGORY_DEFS = [
  { key: 'public', name: '🚑 00 • NYILVÁNOS INFORMÁCIÓK', access: 'public', channels: [
    ['welcome', '👋・üdvözlünk', 'text'], ['rules', '📜・szabályzat', 'text'], ['announcements', '📢・közlemények', 'text'],
    ['about', 'ℹ️・szolgálati-tájékoztató', 'text'], ['tgf', '📝・jelentkezés-tgf', 'text'], ['support', '🎫・ügyintézés-űrlap', 'text']
  ]},
  { key: 'staff', name: '🏥 01 • ÁLLOMÁNY ÉS SZOLGÁLAT', access: 'staff', channels: [
    ['roster', '👥・állomány', 'text'], ['staffchat', '💬・állományi-chat', 'text'], ['schedule', '🗓️・beosztás-és-szabadság', 'text'],
    ['equipment', '🧰・felszerelés-igénylés', 'text'], ['vehicles', '🚑・jármű-nyilvántartás', 'text'], ['staffvoice', '🔊・állományi-iroda', 'voice']
  ]},
  { key: 'dispatch', name: '📡 02 • IRÁNYÍTÁS ÉS ESETKEZELÉS', access: 'staff', channels: [
    ['radio', '📡・szolgálati-irányítás', 'text'], ['incidents', '🚨・esetjelentések', 'text'], ['cases', '📂・eset-nyilvántartás', 'text'],
    ['dispatchvoice', '🎙️・irányító-központ', 'voice']
  ]},
  { key: 'training', name: '🎓 03 • KÉPZÉS ÉS VIZSGÁK', access: 'training', channels: [
    ['training', '📚・képzési-anyagok', 'text'], ['exams', '📝・vizsgák-és-gyakorlatok', 'text'], ['trainingvoice', '🎓・oktatóterem', 'voice']
  ]},
  { key: 'leadership', name: '🔐 04 • VEZETŐSÉG ÉS NAPLÓZÁS', access: 'leadership', channels: [
    ['leadership', '👑・vezetőségi-iroda', 'text'], ['applications', '📥・jelentkezések-elbírálása', 'text'],
    ['discipline', '⚖️・fegyelmi-ügyek', 'text'], ['logs', '🔒・nexa-naplózás', 'text'], ['leadvoice', '👑・vezetőségi-hang', 'voice']
  ]}
];

const TGF_QUESTIONS = [
  'Miért szeretnél az Alföldi Mentőszolgálat állományához csatlakozni, és mit vársz a szolgálattól?',
  'Mutasd be röviden a karakteredet és az eddigi RP-tapasztalatodat. Milyen szerepet játszottál eddig?',
  'Mit jelent számodra a hiteles, együttműködő mentőszolgálati szerepjáték?',
  'Milyen feladatokat láthat el egy mentőegység a szerver szabályai szerint? Hol húzódik a hatásköre?',
  'Hogyan különbözteted meg a játékbeli RP-helyzetet a valós egészségügyi tanácsadástól?',
  'Egy helyszínen több sérült és sok kíváncsiskodó van. Milyen sorrendben szervezed meg a helyszín biztosítását és az ellátást?',
  'A beteg nem akarja, hogy megvizsgálják vagy elszállítsák. Hogyan reagálsz RP-ben, és hogyan tartod tiszteletben a döntését?',
  'A rendőrség lezárta a helyszínt, de a sérült a lezárt területen van. Mit teszel, mielőtt belépsz?',
  'Egy társad a helyszínen nem megfelelően viselkedik vagy megszegi a szerver szabályát. Hogyan kezeled a helyzetet?',
  'Mit teszel, ha egy másik frakció vezetője olyan utasítást ad, amely a mentőegység feladatkörén kívül esik?',
  'Hogyan kommunikálsz a mentésirányítóval egy több egységet érintő eseménynél? Milyen adatokat jelentesz?',
  'Milyen információkat kell egy esetjelentésben pontosan rögzíteni, és miért fontos az időrend?',
  'Hogyan őrzöd meg a beteg és az érintettek bizalmas adatait a szolgálat alatt és után?',
  'Egy játékos OOC vitába kezd az ellátás közben. Hogyan választod szét az OOC kommunikációt az RP-től?',
  'Mit teszel, ha nincs elérhető rendőr, de a helyszín veszélyesnek tűnik?',
  'Hogyan reagálsz, ha egyszerre több riasztás érkezik, de csak egy egység áll rendelkezésre?',
  'Milyen módon kérsz segítséget, ha a saját egységed feladata meghaladja a kompetenciádat vagy felszerelésedet?',
  'Mit jelent a szolgálati hierarchia, és hogyan jelzed kulturáltan, ha egy utasítás nem egyértelmű?',
  'Hogyan kezelnéd, ha egy ismerősöd kérésére jogosulatlanul adnál ki szolgálati információt?',
  'Írj le egy példát, amikor egy nyugodt, rövid és egyértelmű rádióüzenet segíti a közös munkát.',
  'Mit tennél, ha szolgálat közben megszakad az interneted vagy el kell hagynod a játékot?',
  'Hogyan fogadod a vezetői visszajelzést, és mit teszel, ha hibát követtél el egy RP-intézkedés során?',
  'Milyen aktivitást tudsz vállalni, és hogyan jelzed előre, ha hosszabb ideig nem tudsz szolgálatot teljesíteni?',
  'Összetett helyzet: közlekedési baleset történt, a helyszín részben veszélyes, két sérült van, a hozzátartozók vitatkoznak, és a rendőri egység késik. Írd le lépésenként, hogyan működnél együtt és mit kommunikálnál.',
  'Miért téged válasszon a vezetőség? Milyen erősségeden dolgozol még, és hogyan fogadod el, ha a jelentkezést most elutasítják?'
].map((label) => ({ label, required: true, maxLength: 1000 }));

function normalize(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('hu-HU');
}
function matchesRole(oldName, def) {
  const n = normalize(oldName);
  const rules = {
    director: /foigazgato|tulajdonos|owner|igazgato/.test(n), deputy: /helyettes|alelnok/.test(n),
    medical: /orvos|foorvos|medical/.test(n), dispatch: /iranyito|diszpecser|dispatch/.test(n),
    paramedic: /mentotiszt|tiszt/.test(n), nurse: /apolo|apolono/.test(n), technician: /technikus/.test(n),
    driver: /gepkocsivezeto|sof[oő]r|driver/.test(n), trainee: /tanulo|gyakornok|trainee/.test(n),
    candidate: /jelolt|tgf|jelentkezo/.test(n), member: /mento|ment[oő]szolgalat|allomany|dolgozo/.test(n)
  };
  return rules[def.key] || false;
}

async function ensureSchema() {
  const result = await dbQuery(`CREATE TABLE IF NOT EXISTS nexa_amsz_migrations (
    guild_id TEXT PRIMARY KEY, migration_key TEXT NOT NULL, state TEXT NOT NULL,
    backup JSONB, resources JSONB NOT NULL DEFAULT '{}'::jsonb, report JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  if (!result) throw new Error('Az AMSZ átalakítás tartós mentési adatbázisa nem érhető el.');
}
async function save(guildId, state, backup, resources, report) {
  const result = await dbQuery(`INSERT INTO nexa_amsz_migrations(guild_id,migration_key,state,backup,resources,report,updated_at)
    VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,NOW()) ON CONFLICT(guild_id) DO UPDATE SET
    migration_key=EXCLUDED.migration_key,state=EXCLUDED.state,backup=COALESCE(EXCLUDED.backup,nexa_amsz_migrations.backup),
    resources=EXCLUDED.resources,report=EXCLUDED.report,updated_at=NOW()`,
  [guildId, KEY, state, backup ? JSON.stringify(backup) : null, JSON.stringify(resources || {}), JSON.stringify(report || {})]);
  if (!result) throw new Error('Az AMSZ átalakítás állapota nem menthető tartósan.');
}
async function load(guildId) {
  const result = await dbQuery('SELECT * FROM nexa_amsz_migrations WHERE guild_id=$1', [guildId]);
  return result?.rows?.[0] || null;
}
function permission(overwrite) {
  return { id: overwrite.id, type: overwrite.type, allow: overwrite.allow?.bitfield?.toString?.() || '0', deny: overwrite.deny?.bitfield?.toString?.() || '0' };
}
async function takeSnapshot(guild) {
  await guild.roles.fetch(); await guild.channels.fetch();
  const members = await guild.members.fetch().catch(() => null);
  if (!members) throw new Error('A tagok/rang-hozzárendelések mentése sikertelen, ezért nem indul törlés.');
  return {
    guildId: guild.id, guildName: guild.name, capturedAt: new Date().toISOString(),
    roles: guild.roles.cache.map((r) => ({ id: r.id, name: r.name, color: r.hexColor, position: r.position, permissions: r.permissions.bitfield.toString(), hoist: r.hoist, mentionable: r.mentionable, managed: r.managed, memberIds: members.filter((m) => m.roles.cache.has(r.id)).map((m) => m.id) })),
    channels: guild.channels.cache.map((c) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parentId, position: c.position, topic: c.topic || null, nsfw: c.nsfw || false, permissionOverwrites: c.permissionOverwrites?.cache?.map(permission) || [] })),
    memberCount: members.size
  };
}

function roleOverwrite(id, allow = [], deny = []) { return { id, allow, deny }; }
function everyonePublic(guild) { return roleOverwrite(guild.roles.everyone.id, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], []); }
function botAccess(guild) { return roleOverwrite(guild.members.me.id, [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ManageChannels], []); }

async function ensureRole(guild, def) {
  let role = guild.roles.cache.get(def.id);
  const options = { name: def.name, color: def.color, hoist: def.hoist, mentionable: false, permissions: def.permissions, reason: 'AMSZ mentőszolgálati struktúra kialakítása NEXA-val' };
  if (!role) role = await guild.roles.create(options);
  else await role.edit(options);
  return role;
}
async function ensureCategory(guild, def, overwrites) {
  let channel = guild.channels.cache.get(def.id);
  if (!channel) channel = await guild.channels.create({ name: def.name, type: ChannelType.GuildCategory, permissionOverwrites: overwrites, reason: 'AMSZ mentőszolgálati struktúra kialakítása NEXA-val' });
  else await channel.permissionOverwrites.set(overwrites, 'AMSZ kategória jogosultságainak beállítása');
  return channel;
}
async function ensureChannel(guild, channelDef, parent, overwrites) {
  let channel = guild.channels.cache.get(channelDef.id);
  const apiOverwrites = overwrites.map((o) => ({ ...o, allow: BigInt(o.allow || '0'), deny: BigInt(o.deny || '0') }));
  const opts = { name: channelDef[1], type: channelDef[2] === 'voice' ? ChannelType.GuildVoice : ChannelType.GuildText, parent: parent.id, permissionOverwrites: apiOverwrites, reason: 'AMSZ mentőszolgálati struktúra kialakítása NEXA-val' };
  if (!channel) channel = await guild.channels.create(opts);
  else { if (channel.parentId !== parent.id) await channel.setParent(parent.id, { lockPermissions: false }); await channel.permissionOverwrites.set(overwrites, 'AMSZ csatornajogok beállítása'); }
  if (channelDef[2] === 'text') await channel.setTopic(`Alföldi Mentőszolgálat • ${channelDef[1].replace(/[📡🚨📂🔒📚🎓🗓️🧰🚑👥💬🔊🎫👋📜📢ℹ️📝👑⚖️]/gu, '').replace(/[・]/g, '').trim()}`.slice(0, 1024)).catch(() => null);
  return channel;
}

function channelEmbed(title, description, color = COLORS.navy) {
  return new EmbedBuilder().setColor(color).setAuthor({ name: 'ALFÖLDI MENTŐSZOLGÁLAT' }).setTitle(title).setDescription(description).setFooter({ text: 'AMSZ • NEXA szolgálati rendszer' }).setTimestamp();
}
async function upsertNotice(channel, marker, embed, components = []) {
  const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const existing = messages?.find((m) => m.author.id === channel.client.user.id && m.embeds.some((e) => e.footer?.text?.includes(marker)));
  const payload = { embeds: [embed.setFooter({ text: marker })], components };
  if (existing) await existing.edit(payload); else await channel.send(payload);
}
async function publishPublicPanels(guild, channels, template) {
  await upsertNotice(channels.welcome, 'AMSZ • Üdvözlő panel', channelEmbed('🚑 Üdvözlünk az Alföldi Mentőszolgálatnál!', 'Ez a szerver a mentőszolgálat közösségi, szolgálati és szerepjátékos felülete.\n\n**Kezdés:** olvasd el a szabályzatot, nézd át a szolgálati tájékoztatót, majd a jelentkezési csatornában indítsd el az írásbeli TGF-et.\n\nA szolgálati utasítások, képzések és esetjelentések kizárólag a szerveren, RP-keretek között érvényesek.', COLORS.navy));
  await upsertNotice(channels.rules, 'AMSZ • Alapszabályzat', channelEmbed('📜 Szolgálati és közösségi alapszabályzat', '• Tartsd be a szerver és a frakció szabályait; maradj tiszteletteljes.\n• Válaszd külön az IC és OOC kommunikációt.\n• Ne lépd túl a karaktered és a mentőszolgálat RP-hatáskörét.\n• Veszélyes helyszínre csak a megfelelő egységgel és koordinációval lépj be.\n• Tartsd tiszteletben a beteg döntését és a többi frakció jogkörét.\n• Esetet, panaszt vagy szolgálati hibát tényszerűen dokumentálj; ne módosíts bizonyítékot.\n• Bizalmas szolgálati adatot ne tegyél közzé.\n• Vezetői utasítást kérdezz vissza, ha nem egyértelmű; szabályellenes utasítást jelezz a vezetőségnek.\n• Valós egészségügyi vészhelyzetben RP helyett hívd a helyi segélyhívót.', COLORS.red));
  await upsertNotice(channels.about, 'AMSZ • Szolgálati tájékoztató', channelEmbed('ℹ️ Szolgálati rend és ügyintézés', '**Szervezeti rend:** Főigazgató → Főigazgató-helyettes → Orvosigazgató / Mentésirányítás → Mentőtiszt → Mentőápoló / Mentőtechnikus / Gépkocsivezető → Tanuló.\n\n**Űrlapok:** a nyilvános ügyintézési panelen válaszd ki a szabadság, képzés, felszerelés, jármű, panasz vagy általános ügy típusát. A privát csatornát a NEXA nyitja.\n\n**Esetjelentés:** rögzítsd az időpontot, helyszínt, egységet, résztvevőket, intézkedési sorrendet és az elérhető RP-bizonyítékot. Tényleges személyes vagy egészségügyi adatot ne küldj.', COLORS.blue));
  await upsertNotice(channels.tgf, 'AMSZ • Írásbeli TGF útmutató', channelEmbed('📝 Mentőszolgálati írásbeli TGF', 'A jelentkezés 25 kérdésből áll, 5 rövid szakaszban. Minden választ a saját szavaiddal, a szerver RP-szabályai alapján írj meg. A beadás után az AMSZ vezetősége bírálja el; az elfogadás nem jelent automatikus kinevezést vagy szolgálatkezdést.\n\n**A jelentkezés indítása a NEXA űrlapgombjával történik.**', COLORS.green));
  const ticketPanel = require('./panels').ticketPanel('Válaszd ki az ügytípust. A NEXA privát, csak az érintett és az illetékes állomány által látható ügycsatornát nyit.', 'hu', ['support','application','report',...template.customTypes.map((x)=>x.key)], Object.fromEntries(template.customTypes.map((x)=>[x.key,x.label])), template.customTypes, guild.id);
  const msgs = await channels.support.messages.fetch({ limit: 50 }).catch(() => null);
  const old = msgs?.find((m) => m.author.id === guild.client.user.id && m.embeds.some((e) => /NexaBot|ügyintézési központ/i.test(`${e.title || ''} ${e.footer?.text || ''}`)));
  if (old) await old.edit(ticketPanel); else await channels.support.send(ticketPanel);
}

function tgfTemplate(guild, resources) {
  const rid = (key) => resources.roles[key];
  const cid = (key) => resources.channels[key];
  return { key: 'tgf_amsz_2026', title: 'Alföldi Mentőszolgálat • írásbeli TGF', emoji: '🚑',
    description: '25 kérdéses, öt szakaszból álló írásbeli jelentkezés. Válaszolj önállóan és a szerver RP-szabályai szerint.',
    openChannelId: cid('tgf'), reviewChannelId: cid('applications'), resultChannelId: cid('tgf'),
    reviewerRoleId: rid('director'), reviewerRoleIds: [rid('director'),rid('deputy'),rid('medical')], acceptedRoleId: rid('trainee'),
    accessRoleId: null, notificationRoleId: null, blindReview: true, active: true, cooldownHours: 72, questions: TGF_QUESTIONS };
}

async function configure(guild, resources, publicRoles) {
  const current = getGuildConfig(guild.id);
  const copy = JSON.parse(JSON.stringify(current));
  copy.language = 'hu';
  copy.modules.tickets = true; copy.modules.welcome = true; copy.modules.logging = true; copy.modules.shift = true;
  copy.channels.welcome = resources.channels.welcome;
  copy.channels.announcements = resources.channels.announcements;
  copy.channels.logs = resources.channels.logs;
  copy.channels.securityLogs = resources.channels.logs;
  copy.channels.ticketPanel = resources.channels.support;
  copy.channels.ticketCategory = resources.categories.staff;
  copy.roles.staff = resources.roles.dispatch;
  copy.roles.auto = resources.roles.public;
  copy.roles.human = resources.roles.public;
  copy.roles.verified = resources.roles.public;
  copy.tickets = {
    ...copy.tickets, panelChannelIds: [resources.channels.support],
    panelChannelTypes: { [resources.channels.support]: ['support','application','report',...publicRoles.customTypes.map((x)=>x.key)] },
    fallbackCategoryId: resources.categories.staff, categoryIds: { support:resources.categories.staff, application:resources.categories.leadership, report:resources.categories.dispatch,
      szabadsag:resources.categories.staff, kepzes:resources.categories.training, felszereles:resources.categories.staff, jarmu:resources.categories.staff, eset:resources.categories.dispatch, panasz:resources.categories.leadership },
    agentRoleIds: [resources.roles.dispatch,resources.roles.director,resources.roles.deputy],
    categoryRoleIds: { support:[resources.roles.dispatch,resources.roles.director], application:[resources.roles.director,resources.roles.deputy,resources.roles.medical], report:[resources.roles.dispatch,resources.roles.director],
      szabadsag:[resources.roles.director,resources.roles.deputy], kepzes:[resources.roles.medical,resources.roles.director], felszereles:[resources.roles.dispatch,resources.roles.director],
      jarmu:[resources.roles.dispatch,resources.roles.director], eset:[resources.roles.dispatch,resources.roles.director], panasz:[resources.roles.director,resources.roles.deputy] },
    enabledTypes:['support','application','report',...publicRoles.customTypes.map((x)=>x.key)], customTypes:publicRoles.customTypes,
    labels:{...copy.tickets.labels, support:'Általános segítség', application:'TGF / jelentkezés', report:'Eset- vagy szolgálati jelentés',
      szabadsag:'Szabadság / távollét', kepzes:'Képzés / vizsga', felszereles:'Felszerelés-igénylés', jarmu:'Járműügyintézés', eset:'Esetjelentés', panasz:'Panasz / vezetőségi ügy'},
    questions:[{label:'Írd le röviden az ügyet, a dátumot és az érintett egységet.',required:true},{label:'Milyen intézkedést vagy választ kérsz? Csak RP-adatot és biztonságos bizonyítéklinket adj meg.',required:true}],
    requireCloseReason:true, transcriptOnClose:true, ratingEnabled:false, maxOpenPerUser:2
  };
  copy.applications.templates = [...(copy.applications.templates || []).filter((item) => item.key !== 'tgf_amsz_2026'), tgfTemplate(guild, resources)];
  copy.branding = { ...copy.branding, title:'Alföldi Mentőszolgálat', primary:'#17365d', accent:'#c5a34a' };
  await setGuildConfig(guild.id, copy);
}

async function run(client) {
  if (process.env.AMSZ_SETUP_ENABLED !== 'true') return { skipped:true, reason:'AMSZ telepítő szüneteltetve; kézi állapotellenőrzés szükséges.' };
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return { skipped:true, reason:'NEXA nincs jelen az AMSZ guildben.' };
  await ensureSchema();
  const previous = await load(GUILD_ID);
  if (previous?.migration_key === KEY && previous.state === 'complete') return { skipped:true, reason:'Az AMSZ új struktúrája már telepítve van.' };
  const botMember = guild.members.me || await guild.members.fetchMe().catch(() => null);
  if (!botMember || !botMember.permissions.has(PermissionFlagsBits.ManageChannels) || !botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    throw new Error('A NEXA-nak Manage Channels és Manage Roles jogosultság kell az AMSZ teljes átalakításához. Semmit nem töröltem.');
  }
  await guild.roles.fetch();
  await guild.channels.fetch();
  let backup = previous?.backup || null;
  let resources = previous?.resources || {};
  let report = previous?.report || { deletedChannels:[], deletedRoles:[], skippedRoles:[], errors:[] };
  if (!backup) {
    backup = await takeSnapshot(guild);
    await save(GUILD_ID, 'snapshot_saved', backup, resources, report);
    console.log(`[AMSZ setup] Mentés elkészült: ${backup.roles.length} rang, ${backup.channels.length} csatorna, ${backup.memberCount} tag.`);
  }
  const roles = {};
  for (const def of ROLE_DEFS) {
    roles[def.key] = resources.roles?.[def.key] || null;
    const role = await ensureRole(guild, { ...def, id: roles[def.key] });
    roles[def.key] = role.id; resources.roles = { ...roles };
    await save(GUILD_ID, 'roles_building', null, resources, report);
  }
  const byCategory = {};
  for (const def of CATEGORY_DEFS) {
    const overwrites = [botAccess(guild)];
    if (def.access === 'public') overwrites.push(everyonePublic(guild));
    else overwrites.push(roleOverwrite(guild.roles.everyone.id, [], [PermissionFlagsBits.ViewChannel]));
    if (def.access === 'staff') for (const k of ['director','deputy','medical','dispatch','paramedic','nurse','technician','driver','trainee','member']) overwrites.push(roleOverwrite(roles[k],[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.Connect,PermissionFlagsBits.Speak]));
    if (def.access === 'training') for (const k of ['director','deputy','medical','dispatch','paramedic','nurse','technician','driver','trainee','member','candidate']) overwrites.push(roleOverwrite(roles[k],[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.Connect,PermissionFlagsBits.Speak]));
    if (def.access === 'leadership') for (const k of ['director','deputy','medical']) overwrites.push(roleOverwrite(roles[k],[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.SendMessages,PermissionFlagsBits.Connect,PermissionFlagsBits.Speak]));
    const category = await ensureCategory(guild, { ...def, id: resources.categories?.[def.key] }, overwrites);
    byCategory[def.key] = category.id; resources.categories = { ...byCategory };
    await save(GUILD_ID, 'categories_building', null, resources, report);
  }
  resources.categories = byCategory;
  resources.channels = {};
  for (const cat of CATEGORY_DEFS) for (const item of cat.channels) {
    const category = guild.channels.cache.get(byCategory[cat.key]);
    let overwrites = category.permissionOverwrites.cache.map(permission);
    if (item[0] === 'logs') overwrites = overwrites.map((o)=>o.id === guild.roles.everyone.id ? { ...o, deny:(BigInt(o.deny||'0') | BigInt(PermissionFlagsBits.ViewChannel) | BigInt(PermissionFlagsBits.SendMessages)).toString(), allow:'0' } : o.id === botMember.id ? o : { ...o, allow:(BigInt(o.allow||'0') & ~BigInt(PermissionFlagsBits.SendMessages)).toString(), deny:(BigInt(o.deny||'0') | BigInt(PermissionFlagsBits.SendMessages)).toString() });
    const ch = await ensureChannel(guild, { ...item, id: resources.channels?.[item[0]] }, category, overwrites);
    resources.channels[item[0]] = ch.id;
    await save(GUILD_ID, 'channels_building', null, resources, report);
  }
  await save(GUILD_ID, 'structure_ready', null, resources, report);
  const template = { customTypes:[{key:'szabadsag',label:'Szabadság / távollét'},{key:'kepzes',label:'Képzés / vizsga'},{key:'felszereles',label:'Felszerelés-igénylés'},{key:'jarmu',label:'Járműügyintézés'},{key:'eset',label:'Esetjelentés'},{key:'panasz',label:'Panasz / vezetőségi ügy'}] };
  await configure(guild, resources, template);
  const namedChannels = Object.fromEntries(Object.entries(resources.channels).map(([k,id])=>[k,guild.channels.cache.get(id)]));
  await publishPublicPanels(guild, namedChannels, template);
  await require('./applications').installApplicationPanel(guild, tgfTemplate(guild, resources), client.user);
  await save(GUILD_ID, 'panels_ready', null, resources, report);

  const legacyGeneratedRoles = guild.roles.cache
    .filter((role) => !role.managed && ROLE_DEFS.some((def) => def.name === role.name) && !Object.values(roles).includes(role.id))
    .map((role) => ({ id: role.id, name: role.name, memberIds: [] }));
  const oldRoles = [...new Map([...backup.roles, ...legacyGeneratedRoles]
    .filter((r) => !r.managed && r.id !== guild.roles.everyone.id && !Object.values(roles).includes(r.id))
    .map((r) => [r.id, r])).values()];
  const oldRoleIds = new Set(oldRoles.map((r)=>r.id));
  const members = await guild.members.fetch().catch(() => null);
  if (!members) throw new Error('A tagszerepek rendezése nem végezhető el; a korábbi rangokat egyelőre nem töröltem.');
  const topRolePosition = guild.members.me?.roles.highest?.position || 0;
  for (const member of members.values()) {
    if (member.user.bot) continue;
    const removable = member.roles.cache.filter((role) => !role.managed && role.id !== guild.roles.everyone.id && role.id !== roles.public && role.position < topRolePosition);
    const protectedManual = member.roles.cache.filter((role) => !role.managed && role.id !== guild.roles.everyone.id && role.id !== roles.public && role.position >= topRolePosition);
    if (removable.size) await member.roles.remove([...removable.keys()], 'AMSZ átalakítás: a nyilvános szerveren a tagok Lakosság rangot kapnak').catch((e) => report.errors.push(`member-role-remove:${member.id}:${e.message}`));
    await member.roles.add(roles.public, 'AMSZ szerveralapú Lakosság rang kiosztása').catch((e) => report.errors.push(`member-resident-role:${member.id}:${e.message}`));
    for (const role of protectedManual.values()) report.skippedRoles.push({ id:role.id, name:role.name, memberId:member.id, reason:'NEXA ranghierarchiája fölött van; a tag kézi rangját a Discord nem engedi módosítani' });
  }
  await save(GUILD_ID, 'members_migrated', null, resources, report);

  for (const channel of [...guild.channels.cache.values()].filter((c)=>c.id !== guild.id && !Object.values(resources.channels).includes(c.id) && !Object.values(resources.categories).includes(c.id))) {
    try { await channel.delete('AMSZ teljes, jóváhagyott szerverstruktúra-csere'); report.deletedChannels.push({id:channel.id,name:channel.name}); }
    catch (error) { report.errors.push(`channel:${channel.id}:${error.message}`); }
  }
  await save(GUILD_ID, 'channels_cleaned', null, resources, report);
  const botHighest = guild.members.me?.roles.highest?.position || 0;
  for (const old of oldRoles) {
    const role = guild.roles.cache.get(old.id);
    if (!role) continue;
    if (role.position >= botHighest) { report.skippedRoles.push({id:role.id,name:role.name,reason:'NEXA ranghierarchiája fölött vagy azonos szinten van'}); continue; }
    try { await role.delete('AMSZ teljes, jóváhagyott rangrendszer-csere'); report.deletedRoles.push({id:old.id,name:old.name}); }
    catch (error) { report.errors.push(`role:${old.id}:${error.message}`); }
  }
  const positions = ROLE_DEFS.map((def,index)=>({role:guild.roles.cache.get(roles[def.key]),position:Math.max(1,botHighest-2-index)})).filter(x=>x.role&&x.role.position<botHighest);
  await guild.roles.setPositions(positions).catch((error)=>report.errors.push(`role-order:${error.message}`));
  await save(GUILD_ID, 'complete', null, resources, report);
  console.log(`[AMSZ setup] Kész: ${report.deletedChannels.length} csatorna, ${report.deletedRoles.length} rang törölve; ${report.skippedRoles.length} hierarchia miatt megmaradt; ${report.errors.length} hiba.`);
  return { completed:true, report, resources };
}

module.exports = { GUILD_ID, run };
