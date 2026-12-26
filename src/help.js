const {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder
} = require('discord.js');
const { COLORS } = require('./constants');
const { localeFor } = require('./i18n');

const CATEGORIES = Object.freeze({
  moderation: {
    emoji: '🛡️',
    title: 'Moderáció',
    text: '`/ban` `/unban` `/kick` `/timeout` `/untimeout` `/warn` `/warnings` `/clearwarns` `/clear` `/slowmode` `/lock` `/unlock` `/nick`',
    en: 'Complete case-based moderation: `/ban` `/unban` `/kick` `/timeout` `/untimeout` `/warn` `/warnings` `/clearwarns` `/clear` `/slowmode` `/lock` `/unlock` `/nick`'
  },
  utility: {
    emoji: '🧰',
    title: 'Utility',
    text: '`/idokapszula` – privát levél a jövőbe, a `mikor` mezővel választhatsz időpontot.\n`/userinfo` `/serverinfo` `/avatar` `/beallitas`\n`/emlekezteto letrehozas|lista|torles`\n`/hitelesites panel` – admin tagellenőrző panel',
    en: '`/time-capsule` – choose `when` to write a private letter to yourself.\n`/userinfo` `/serverinfo` `/avatar` `/beallitas`\n`/emlekezteto letrehozas|lista|torles`\n`/hitelesites panel` – admin verification panel'
  },
  security: {
    emoji: '🔒',
    title: 'Security',
    text: '`/vedelem statusz` – állapot\n`/vedelem feloldas` – kézi raidfeloldás\n`/chronoguard statusz|vizsgalat|pillanatkep` – Owner digitális szerveriker\n`/aegis statusz|vizsgalat|bazis` – Owner Permission DNA\nA részletes Automod, Anti-Nuke, ChronoGuard és AEGIS a webes kezelőből állítható.',
    en: '`/vedelem statusz` – status\n`/vedelem feloldas` – manual raid unlock\n`/chronoguard statusz|vizsgalat|pillanatkep` – Owner digital server twin\n`/aegis statusz|vizsgalat|bazis` – Owner Permission DNA\nConfigure Automod, Anti-Nuke, ChronoGuard and AEGIS on the web dashboard.'
  },
  tickets: {
    emoji: '🎫',
    title: 'Tickets',
    text: 'A Discord Control Centerből vagy a szerver ticketpaneljéről nyitható. Claim, lezárás, transcript és törlés gombokkal.',
    en: 'Open tickets from the Discord Control Center or ticket panel. Includes claim, close, transcript and delete controls.'
  },
  tasks: {emoji:'📌',title:'Staff Feladatközpont',text:`/feladat kiosztas — felelős, leírás és opcionális határidő
/feladat sajat — saját nyitott feladatok
/feladat allapot — átvétel, lezárás vagy vezetői újranyitás
/feladat attekintes — Staff-only szerverlista`,en:`/feladat kiosztas — assign an owner, clear steps and optional deadline
/feladat sajat — your open tasks
/feladat allapot — accept, complete or reopen with Staff access
/feladat attekintes — staff-only server task board`},
  levels: {
    emoji: '⭐',
    title: 'Levels',
    text: '`/szint` – XP forrásonként, szint és következő jutalom\n`/szint-ranglista` – szerver ranglista\n`/beallitas szintek` – üzenet, hangcsatorna, képernyőmegosztás, reakciók és jutalmak\n`/beallitas szint-rang` – válassz szintet és rangot. A NEXA rangja legyen a jutalomrang felett.\n⭐ Starboard – automatikus kiemelés a beállított reakciószámnál',
    en: '`/szint` – XP by source, level and next reward\n`/szint-ranglista` – server leaderboard\n`/settings levels` – message, voice, streaming and reaction XP, rewards\n`/settings level-role` – choose a level and a role below NEXA in the hierarchy.\n⭐ Starboard – automatic highlights at the configured reaction threshold'
  },
  arena: {emoji:'🏆',title:'NEXA Arena',text:'`/arena` – versenypanel és élő ágrajz. Szervezőként a `nev` mezővel indíthatsz nevezést. A Meccsem gombbal jelöld a győztest. Eltérésnél a szervező dönt.',
    en:'`/arena` – tournament panel and live bracket. Organizers can set `name` to open signups. Use My match to report the winner. Organizers resolve disputes.'},
  lfg: {emoji:'🎮',title:'Csapatkereső / LFG',text:'`/csapatkereso` – közös játék vagy program, létszámkorlát, hangcsatorna, kép, saját játékrang értesítése és gombos jelentkezés.',en:'`/csapatkereso` – find teammates for a game or activity, with capacity, voice channel, image, own game role notification and join/leave/close buttons.'},
  giveaway: {
    emoji: '🎁',
    title: 'Giveaway',
    text: '`/nyeremenyjatek` vagy a közösségi panel. A részvétel gombbal történik, a sorsolás automatikus.',
    en: 'Use `/nyeremenyjatek` or the community panel. Members enter with a button and winners are drawn automatically.'
  },
  ai: {
    emoji: '✨',
    title: 'Nexa AI',
    text: '🔎 `/nexa diagnozis` – privát hibakeresés, újratesztelés és másolható jelentés\n🎉 `/nexa program` – programötlet, szavazás és eseménytervezés\n📅 `/nexa esemeny` – jelentkezés, várólista és szavazási eredmény\n📚 `/nexa tema` és `/nexa tanit` – szervertéma és jóváhagyott ticketválaszok kezelése\n`/nexa kerdes` – csak neked látható válasz. Tulajdonosi engedéllyel írj a NEXA-nak privátban, vagy jelöld meg egy közös szerveren. Privátban: !szerverek, !szerver név és !új.',
    en: '🔎 `/nexa diagnose` – private checks, retesting and a shareable report\n🎉 `/nexa event` – plan an activity, start a poll or schedule an event\n📅 `/nexa events` – signups, waitlists and poll results\n📚 `/nexa topic` and `/nexa teach` – manage the server theme and approved ticket answers\nUse `/nexa ask` for a private answer. With owner approval, DM NEXA or mention it in a shared server. In DMs: !servers, !server name and !new.'
  },
  admin: {
    emoji: '⚙️',
    title: 'Admin',
    text: '`/beallitas` – webes dashboard\nDiscord Control Center – parancsok nélküli gombos vezérlés\n`/telepites` és `/dokumentum-panelek` – csak Owner által engedélyezett RP-szerveren\nAz Owner Center csak a bot tulajdonosának és kijelölt kezelőinek érhető el.',
    en: '`/beallitas` – web dashboard\nDiscord Control Center – button-based management\n`/telepites` and `/dokumentum-panelek` – only on an Owner-approved RP server\nOwner Center is available only to the bot owner and approved operators.'
  }
});

function helpMenu(selected = null, language = 'hu') {
  const englishTitles = { arena:'NEXA Arena', lfg:'Looking for group', moderation: 'Moderation', utility: 'Utility', security: 'Security', tickets: 'Tickets', tasks:'Staff Tasks', levels: 'Levels', giveaway: 'Giveaway', ai: 'AI', admin: 'Admin' };
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('nexabot_help_category')
      .setPlaceholder(language === 'en' ? 'Choose a category…' : 'Válassz egy kategóriát…')
      .addOptions(Object.entries(CATEGORIES).map(([value, item]) => ({
        label: language === 'en' ? (englishTitles[value] || item.title) : item.title,
        value,
        emoji: item.emoji,
        default: value === selected
      })))
  );
}

function helpEmbed(category = null, language = 'hu') {
  if (!category || !CATEGORIES[category]) {
    return new EmbedBuilder()
      .setColor(COLORS.primary)
      .setTitle(language === 'en' ? '✨ NEXA Bot Help Center' : '✨ NEXA Bot Súgóközpont')
      .setDescription(language === 'en' ? 'Choose a category below. I will show only the commands and usage for that system.' : 'Válassz egy kategóriát az alábbi menüből. Csak az adott rendszer parancsait és használatát mutatom meg.')
      .addFields({ name: language === 'en' ? 'Tip' : 'Tipp', value: language === 'en' ? 'Most features are also available through buttons in the Discord Control Center and the web dashboard.' : 'A legtöbb funkció a Discord Control Center gombjaival és a webes dashboardon is használható.' })
    .setFooter({ text: 'NEXA Bot 20.1.1 • AEGIS Platform' });
  }
  const item = CATEGORIES[category];
  const englishTitles = { arena:'NEXA Arena', lfg:'Looking for group', moderation: 'Moderation', utility: 'Utility', security: 'Security', tickets: 'Tickets', tasks:'Staff Tasks', levels: 'Levels', giveaway: 'Giveaway', ai: 'AI', admin: 'Admin' };
  return new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(`${item.emoji} ${language === 'en' ? (englishTitles[category] || item.title) : item.title}`)
    .setDescription(language === 'en' ? item.en : item.text)
    .setFooter({ text: language === 'en' ? 'NEXA Bot 20.1.1 • Choose another category from the menu' : 'NEXA Bot 20.1.1 • Válassz másik kategóriát a menüből' });
}

function buildHelpCommand() {
  return new SlashCommandBuilder()
    .setName('help')
    .setDescription('Megnyitja a NEXA Bot interaktív súgóközpontját.')
    .setDescriptionLocalizations({ 'en-US': 'Open the interactive NEXA Bot help center.', 'en-GB': 'Open the interactive NEXA Bot help centre.' });
}

async function handleHelpCommand(interaction) {
 await interaction.deferReply({flags:MessageFlags.Ephemeral});return require('./next-discord').send(interaction,await require('./next-discord').help(interaction));
}

async function handleHelpSelect(interaction) {
  const selected = interaction.values[0];
  const language = localeFor(interaction.guildId);
  await interaction.update({ embeds: [helpEmbed(selected, language)], components: [helpMenu(selected, language)] });
}

module.exports = { CATEGORIES, buildHelpCommand, handleHelpCommand, handleHelpSelect, helpEmbed, helpMenu };
