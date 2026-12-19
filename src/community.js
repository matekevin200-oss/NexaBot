const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder
} = require('discord.js');
const {
  configuredChannel,
  dbQuery,
  getGuildConfig,
  moduleEnabled
} = require('./config');
const { COLORS } = require('./constants');
const { baseEmbed, isStaff, safeChannelName } = require('./utils');
const { safeSelfRole, grantLevelRewards, rewardRoleIssue } = require('./level-rewards');

const EPHEMERAL = MessageFlags.Ephemeral;
const xpCooldowns = new Map();
const { xpRates } = require('./xp-rules');
const xpStore = require('./xp-store').createXpStore(dbQuery);
const giveawayFallback = new Map();
const giveawayTimers = new Map();
const tempVoiceChannels = new Map();

function communityCommands() {
  return [
    new SlashCommandBuilder()
      .setName('szint')
      .setDescription('Megmutatja a közösségi szintedet.')
      .setDMPermission(false)
      .addUserOption((option) => option.setName('tag').setDescription('Másik tag szintje.')),
    new SlashCommandBuilder()
      .setName('szint-ranglista')
      .setDescription('Megmutatja a szerver XP-ranglistáját.')
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName('rank')
      .setDescription('Megmutatja a közösségi szintedet.')
      .setDescriptionLocalizations({ 'en-US': 'Show your community rank.', 'en-GB': 'Show your community rank.' })
      .setDMPermission(false)
      .addUserOption((option) => option.setName('tag').setDescription('Másik tag szintje.')),
    new SlashCommandBuilder()
      .setName('leaderboard')
      .setDescription('Megmutatja a szerver XP-ranglistáját.')
      .setDescriptionLocalizations({ 'en-US': 'Show the server XP leaderboard.', 'en-GB': 'Show the server XP leaderboard.' })
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName('otlet')
      .setDescription('Beküld egy ötletet a szavazócsatornába.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('szoveg').setDescription('Az ötleted.').setRequired(true).setMaxLength(1500)),
    new SlashCommandBuilder()
      .setName('szavazas')
      .setDescription('Többválaszos szavazást indít.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('kerdes').setDescription('A szavazás kérdése.').setRequired(true).setMaxLength(250))
      .addStringOption((option) => option.setName('valaszok').setDescription('Válaszok | jellel elválasztva, legfeljebb 10.').setRequired(true).setMaxLength(1000)),
    new SlashCommandBuilder()
      .setName('bejelentes')
      .setDescription('Igényes bejelentést küld a bot nevében.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('cim').setDescription('A bejelentés címe.').setRequired(true).setMaxLength(250))
      .addStringOption((option) => option.setName('szoveg').setDescription('A bejelentés szövege.').setRequired(true).setMaxLength(3500))
      .addStringOption((option) => option.setName('kep').setDescription('Opcionális HTTPS-kép, felülírja a mentett képet.').setMaxLength(500))
      .addChannelOption(option => option.setName('csatorna').setDescription('Célcsatorna, alapból a mentett bejelentési csatorna.').addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement)),
    new SlashCommandBuilder()
      .setName('embed')
      .setDescription('Egyedi, Dyno-stílusú információs embed készítése.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('leiras').setDescription('A fő szöveg vagy bevezető.').setRequired(true).setMaxLength(4000))
      .addChannelOption((option) => option.setName('csatorna').setDescription('A célcsatorna; üresen hagyva ez a csatorna lesz.'))
      .addStringOption((option) => option.setName('cim').setDescription('Az embed címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('szin').setDescription('Opcionális szín HEX-kóddal, például #57F287.').setMaxLength(7))
      .addStringOption((option) => option.setName('kep').setDescription('Nagy kép HTTPS-linkje.').setMaxLength(500))
      .addStringOption((option) => option.setName('minikep').setDescription('Kis bélyegkép HTTPS-linkje.').setMaxLength(500))
      .addStringOption((option) => option.setName('szerzo').setDescription('A fejlécben megjelenő szerző.').setMaxLength(256))
      .addStringOption((option) => option.setName('lablec').setDescription('Az embed alsó szövege.').setMaxLength(2048))
      .addBooleanOption((option) => option.setName('ido').setDescription('Jelenítse meg az aktuális dátumot és időt?'))
      .addStringOption((option) => option.setName('mezocim1').setDescription('1. információs blokk címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('mezotartalom1').setDescription('1. információs blokk szövege.').setMaxLength(1024))
      .addStringOption((option) => option.setName('mezocim2').setDescription('2. információs blokk címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('mezotartalom2').setDescription('2. információs blokk szövege.').setMaxLength(1024))
      .addStringOption((option) => option.setName('mezocim3').setDescription('3. információs blokk címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('mezotartalom3').setDescription('3. információs blokk szövege.').setMaxLength(1024))
      .addStringOption((option) => option.setName('mezocim4').setDescription('4. információs blokk címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('mezotartalom4').setDescription('4. információs blokk szövege.').setMaxLength(1024))
      .addStringOption((option) => option.setName('mezocim5').setDescription('5. információs blokk címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('mezotartalom5').setDescription('5. információs blokk szövege.').setMaxLength(1024)),
    new SlashCommandBuilder()
      .setName('auto-valasz')
      .setDescription('Automatikus válaszok kezelése ezen a szerveren.')
      .setDMPermission(false)
      .addSubcommand((subcommand) => subcommand.setName('hozzaad').setDescription('Automatikus válasz létrehozása.')
        .addStringOption((option) => option.setName('trigger').setDescription('A kiváltó szó vagy rövid kifejezés.').setRequired(true).setMaxLength(80))
        .addStringOption((option) => option.setName('mod').setDescription('Mikor egyezzen a trigger?').setRequired(true).addChoices(
          { name: 'Tartalmazza', value: 'contains' }, { name: 'Pontos egyezés', value: 'exact' }, { name: 'Ezzel kezdődik', value: 'starts' }
        ))
        .addStringOption((option) => option.setName('valasz').setDescription('A bot válasza. Használható: {tag}, {username}, {server}.').setRequired(true).setMaxLength(1800))
        .addIntegerOption((option) => option.setName('varakozas').setDescription('Várakozás ugyanannál a tagnál (másodperc, 0–3600).').setMinValue(0).setMaxValue(3600)))
      .addSubcommand((subcommand) => subcommand.setName('lista').setDescription('A szerver automatikus válaszainak listája.'))
      .addSubcommand((subcommand) => subcommand.setName('torol').setDescription('Automatikus válasz törlése a trigger alapján.')
        .addStringOption((option) => option.setName('trigger').setDescription('A törlendő trigger.').setRequired(true).setMaxLength(80))),
    new SlashCommandBuilder()
      .setName('afk')
      .setDescription('AFK-állapot beállítása vagy törlése.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('uzenet').setDescription('Opcionális AFK-üzenet; üresen hagyva törli az AFK-állapotot.').setMaxLength(200)),
    new SlashCommandBuilder()
      .setName('rangpanel')
      .setDescription('Kihelyezi az önkiszolgáló rangválasztó panelt.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('tipus').setDescription('A panel vezérlési módja.').addChoices(
        { name: 'Select Menu', value: 'select' },
        { name: 'Gombok', value: 'button' },
        { name: 'Emoji reakciók', value: 'reaction' }
      ))
      .addStringOption((option) => option.setName('cim').setDescription('A panel címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('leiras').setDescription('Rövid bevezető szöveg.').setMaxLength(1200))
      .addStringOption((option) => option.setName('utmutato').setDescription('Részletes leírás és útmutató.').setMaxLength(3000))
      .addStringOption((option) => option.setName('zaroszoveg').setDescription('Záró sor a panel alján.').setMaxLength(800))
      .addStringOption((option) => option.setName('kep').setDescription('Opcionális HTTPS-kép URL-je.').setMaxLength(500))
      .addRoleOption((option) => option.setName('rang1').setDescription('Az első kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang2').setDescription('A második kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang3').setDescription('A harmadik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang4').setDescription('A negyedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang5').setDescription('Az ötödik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang6').setDescription('A hatodik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang7').setDescription('A hetedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang8').setDescription('A nyolcadik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang9').setDescription('A kilencedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang10').setDescription('A tizedik kiosztható rang.')),
    new SlashCommandBuilder()
      .setName('rangpanel')
      .setDescription('Kihelyezi az önkiszolgáló rangválasztó panelt.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('tipus').setDescription('A panel vezérlési módja.').addChoices(
        { name: 'Select Menu', value: 'select' },
        { name: 'Gombok', value: 'button' },
        { name: 'Emoji reakciók', value: 'reaction' }
      ))
      .addStringOption((option) => option.setName('cim').setDescription('A panel címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('leiras').setDescription('Rövid bevezető szöveg.').setMaxLength(1200))
      .addStringOption((option) => option.setName('utmutato').setDescription('Részletes leírás és útmutató.').setMaxLength(3000))
      .addStringOption((option) => option.setName('zaroszoveg').setDescription('Záró sor a panel alján.').setMaxLength(800))
      .addStringOption((option) => option.setName('kep').setDescription('Opcionális HTTPS-kép URL-je.').setMaxLength(500))
      .addRoleOption((option) => option.setName('rang1').setDescription('Az első kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang2').setDescription('A második kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang3').setDescription('A harmadik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang4').setDescription('A negyedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang5').setDescription('Az ötödik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang6').setDescription('A hatodik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang7').setDescription('A hetedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang8').setDescription('A nyolcadik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang9').setDescription('A kilencedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang10').setDescription('A tizedik kiosztható rang.')),
    new SlashCommandBuilder()
      .setName('rangpanel')
      .setDescription('Kihelyezi az önkiszolgáló rangválasztó panelt.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('tipus').setDescription('A panel vezérlési módja.').addChoices(
        { name: 'Select Menu', value: 'select' },
        { name: 'Gombok', value: 'button' },
        { name: 'Emoji reakciók', value: 'reaction' }
      ))
      .addStringOption((option) => option.setName('cim').setDescription('A panel címe.').setMaxLength(256))
      .addStringOption((option) => option.setName('leiras').setDescription('Rövid bevezető szöveg.').setMaxLength(1200))
      .addStringOption((option) => option.setName('utmutato').setDescription('Részletes leírás és útmutató.').setMaxLength(3000))
      .addStringOption((option) => option.setName('zaroszoveg').setDescription('Záró sor a panel alján.').setMaxLength(800))
      .addStringOption((option) => option.setName('kep').setDescription('Opcionális HTTPS-kép URL-je.').setMaxLength(500))
      .addRoleOption((option) => option.setName('rang1').setDescription('Az első kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang2').setDescription('A második kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang3').setDescription('A harmadik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang4').setDescription('A negyedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang5').setDescription('Az ötödik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang6').setDescription('A hatodik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang7').setDescription('A hetedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang8').setDescription('A nyolcadik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang9').setDescription('A kilencedik kiosztható rang.'))
      .addRoleOption((option) => option.setName('rang10').setDescription('A tizedik kiosztható rang.')),
    new SlashCommandBuilder()
      .setName('nyeremenyjatek')
      .setDescription('Nyereményjátékot indít.')
      .setDMPermission(false)
      .addStringOption((option) => option.setName('nyeremeny').setDescription('Mit lehet nyerni?').setRequired(true).setMaxLength(250))
      .addIntegerOption((option) => option.setName('percek').setDescription('Időtartam percben.').setRequired(true).setMinValue(1).setMaxValue(10080))
      .addIntegerOption((option) => option.setName('nyertesek').setDescription('Nyertesek száma.').setMinValue(1).setMaxValue(10))
    ,
    new SlashCommandBuilder()
      .setName('giveaway')
      .setDescription('Nyereményjáték létrehozása és kezelése.')
      .setDescriptionLocalizations({ 'en-US': 'Create and manage giveaways.', 'en-GB': 'Create and manage giveaways.' })
      .setDMPermission(false)
      .addSubcommand((sub) => sub.setName('create').setDescription('Új nyereményjáték.')
        .addStringOption((o) => o.setName('prize').setDescription('Nyeremény.').setRequired(true).setMaxLength(250))
        .addIntegerOption((o) => o.setName('minutes').setDescription('Időtartam percben.').setRequired(true).setMinValue(1).setMaxValue(10080))
        .addIntegerOption((o) => o.setName('winners').setDescription('Nyertesek száma.').setMinValue(1).setMaxValue(10))
        .addRoleOption((o) => o.setName('required_role').setDescription('Szükséges rang.'))
        .addStringOption((o) => o.setName('required_server').setDescription('Szükséges másik szerver ID-je.'))
        .addIntegerOption((o) => o.setName('min_account_age').setDescription('Minimum fiókkor napban.').setMinValue(0).setMaxValue(3650)))
      .addSubcommand((sub) => sub.setName('end').setDescription('Nyereményjáték azonnali lezárása.').addStringOption((o) => o.setName('message_id').setDescription('A nyereményjáték üzenetének ID-je.').setRequired(true)))
      .addSubcommand((sub) => sub.setName('reroll').setDescription('Új nyertest sorsol.').addStringOption((o) => o.setName('message_id').setDescription('A lezárt nyereményjáték üzenetének ID-je.').setRequired(true)))
  ];
}

function levelForXp(xp) {
  return Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 100));
}

function xpForNextLevel(level) {
  return (Math.max(0, level) + 1) ** 2 * 100;
}

function xpKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

async function userXp(guildId, userId) {
  return (await xpStore.stats(guildId, userId)).total;
}

async function xpLeaderboard(guildId, limit = 10) {
  return xpStore.leaderboard(guildId, limit);
}

function isAiMessage(message, config) {
  const channelId = message.channel?.isThread?.() ? message.channel.parentId : message.channel?.id ?? message.channelId;
  return Boolean(config.channels.ai && channelId === config.channels.ai);
}

function messageXpWait(guildId, userId, now = Date.now()) {
  return Math.max(0, Math.ceil(((xpCooldowns.get(xpKey(guildId, userId)) || 0) - now) / 1000));
}

async function handleMessageXp(message) {
  if (!message.guild || message.author.bot || message.webhookId || !moduleEnabled(message.guild.id, 'levels')) return;
  const config = getGuildConfig(message.guild.id);
  if (!config.community.activityXp.messages || isAiMessage(message, config)) return;
  const key = xpKey(message.guild.id, message.author.id);
  const now = Date.now();
  if (messageXpWait(message.guild.id, message.author.id, now)) return;
  xpCooldowns.set(key, now + config.community.xpCooldownSeconds * 1000);
  const amount = crypto.randomInt(config.community.xpMin, config.community.xpMax + 1);
  const result = await xpStore.message(message.guild.id, message.author.id, amount);
  await applyLevelResult(message, result, 'üzenet');
}

async function handleReactionXp(reaction, user) {
  const guild = reaction.message?.guild;
  if (!guild || !user || user.bot || !moduleEnabled(guild.id, 'levels')) return;
  const config = getGuildConfig(guild.id);
  if (!config.community.activityXp.reactions) return;
  // Limit receipts to recent messages so expired deduplication records can be pruned.
  if (!(reaction.message.createdTimestamp > Date.now() - 86400000)) return;
  const message = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : reaction.message;
  if (!message?.author || message.author.bot || message.author.id === user.id || message.webhookId || message.system) return;
  const reactor = user.partial ? await user.fetch().catch(() => null) : user;
  if (!reactor || reactor.bot) return;
  const member = message.member || await guild.members.fetch(message.author.id).catch(() => null);
  if (!member || !moduleEnabled(guild.id, 'levels')) return;
  const latest = getGuildConfig(guild.id);
  const rules = latest.community.activityXp;
  if (!rules.reactions || isAiMessage(message, latest)) return;
  const result = await xpStore.reaction(guild.id, message.author.id, message.id, rules);
  await applyLevelResult({ guild, author: message.author, channel: message.channel, member }, result, 'kapott reakció');
}

async function handleVoiceXp({ member, channel, start, end, streaming, rules }) {
  const { guild, user: author } = member;
  if (!moduleEnabled(guild.id, 'levels') || !getGuildConfig(guild.id).community.activityXp.voice) return;
  const result = await xpStore.voice(guild.id, member.id, start, end, streaming, rules);
  const source = result?.bonus ? (result.gain === result.bonus ? 'képernyőmegosztás' : 'hangcsatorna és képernyőmegosztás') : 'hangcsatorna';
  await applyLevelResult({ guild, author, member, channel }, result, source);
}

async function applyLevelResult({ guild, author, member, channel }, result, source) {
  if (!result?.gain || !moduleEnabled(guild.id, 'levels')) return;
  const config = getGuildConfig(guild.id);
  const previousLevel = levelForXp(result.xp - result.gain);
  const currentLevel = levelForXp(result.xp);
  const granted = await grantLevelRewards(member, currentLevel, config);
  if (currentLevel <= previousLevel || !config.community.announceLevelUps) return;
  const destination = configuredChannel(guild, 'levels') || channel;
  const values = {
    tag: String(author), username: author.username, level: currentLevel, source, gain: result.gain,
    server: guild.name, xp: result.xp, role: granted.join(', ') || '—'
  };
  const text = config.messages.levelUp.replace(/\{(tag|username|level|server|xp|role|source|gain)\}/g, (_, key) => values[key]);
  const embed = baseEmbed('🎉 Szintlépés!', text, COLORS.success);
  if (granted.length && !config.messages.levelUp.includes('{role}')) {
    embed.addFields({ name: config.language === 'hu' ? 'Új rang' : 'New role', value: values.role });
  }
  await destination?.send?.({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

function assertStaff(interaction) {
  if (isStaff(interaction.member)) return null;
  return interaction.reply({ content: '❌ Ezt csak Staff vagy adminisztrátor használhatja.', flags: EPHEMERAL });
}

function roleEmoji(role) {
  const name = String(role?.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const matches = [
    [/\b(belv|belvedelmi|vedelmi|security|guard)\b/, '🛡️'],
    [/\b(kio|kozuti|kozlekedesi|rendor|police)\b/, '🚓'],
    [/\b(ria|riaszt|veszely|emergency|urgent)\b/, '🚨'],
    [/\b(s z k a|szka|koordin|szervezet)\b/, '🏛️'],
    [/\b(bomo|muvelet|taktikai|operation)\b/, '⚔️'],
    [/\b(owner|tulaj|tulajdonos|foigazgato|igazgato|elnok)\b/, '👑'],
    [/\b(admin|administrator|vezeto|vezetoseg|management|staff)\b/, '🛡️'],
    [/\b(moderator|moderator|moderacio|mod)\b/, '🔨'],
    [/\b(vip|premium|booster|donator|tamogato)\b/, '💎'],
    [/\b(dev|developer|fejleszto|builder|epito)\b/, '💻'],
    [/\b(bot|robot)\b/, '🤖'],
    [/\b(music|zene|dj|radio)\b/, '🎵'],
    [/\b(roblox|gaming|gamer|jatek|player)\b/, '🎮'],
    [/\b(event|esemeny|ping|notification|ertesites)\b/, '🔔'],
    [/\b(verified|hiteles|ellenorzott|tag|member)\b/, '✅'],
    [/\b(guest|vendeg|new|uj)\b/, '👋'],
    [/\b(artist|design|muvesz|designer)\b/, '🎨'],
    [/\b(creator|content|video|stream)\b/, '📺']
  ];
  return matches.find(([pattern]) => pattern.test(name))?.[1] || null;
}

function panelRoleEntries(roles) {
  const fallback = ['🎭', '✨', '🌟', '🎯', '🚀', '🌙', '🔥', '🎨', '🎵', '💠'];
  const used = new Set();
  return roles.map((role, index) => {
    let emoji = roleEmoji(role);
    if (!emoji || used.has(emoji)) emoji = fallback.find((item) => !used.has(item)) || '🏷️';
    used.add(emoji);
    return { role, emoji, index };
  });
}

function rolePanel(guild, roleIds, type = 'select', copy = {}) {
  const roles = roleIds.map((id) => guild.roles.cache.get(id)).filter(Boolean).slice(0, 10);
  const entries = panelRoleEntries(roles);
  const english = getGuildConfig(guild.id).language === 'en';
  const title = copy.title || (english ? '🏷️ Choose your roles' : '🏷️ Rangválasztó');
  const description = copy.description || (english
    ? 'Choose the roles that fit you. You can change your selection at any time.'
    : 'Válaszd ki a hozzád illő rangokat. A választásodat bármikor módosíthatod.');
  const instructions = copy.instructions || (english
    ? '🎮 Click the matching button or choose roles from the menu.\n🔄 You can select multiple roles and update them later.'
    : '🎮 Kattints a megfelelő gombra, vagy válassz a menüből.\n🔄 Több rangot is kiválaszthatsz, és később módosíthatod őket.');
  const closing = copy.closing || (english ? 'Have fun in the community!' : 'Jó szórakozást a közösségben!');
  const embed = baseEmbed(
    title,
    [description, instructions, closing].filter(Boolean).join('\n\n'),
    getGuildConfig(guild.id).branding.primary
  );
  if (entries.length) {
    embed.addFields({
      name: english ? 'Available roles' : 'Választható rangok',
      value: entries.map(({ role, emoji }) => `${emoji} **${role.name.slice(0, 78)}**`).join('\n').slice(0, 1024)
    });
  }
  if (copy.image) embed.setImage(copy.image);
  if (type === 'button') {
    const rows = [];
    for (let index = 0; index < entries.length; index += 5) {
      rows.push(new ActionRowBuilder().addComponents(entries.slice(index, index + 5).map(({ role, emoji }) => new ButtonBuilder()
        .setCustomId(`community_role_toggle:${role.id}`)
        .setLabel(role.name.slice(0, 80))
        .setEmoji(emoji)
        .setStyle(ButtonStyle.Secondary))));
    }
    return { embeds: [embed], components: rows };
  }
  if (type === 'reaction') {
    return { embeds: [embed], components: [], reactionRoles: entries.map(({ role, emoji }) => ({ emoji, roleId: role.id })) };
  }
  const menu = new StringSelectMenuBuilder()
    .setCustomId('community_self_roles')
    .setPlaceholder(english ? 'Select your roles…' : 'Válaszd ki a rangjaidat…')
    .setMinValues(0)
    .setMaxValues(Math.max(1, roles.length))
    .addOptions(entries.map(({ role, emoji }) => ({
      label: role.name.slice(0, 100),
      value: role.id,
      description: english ? 'Select to enable or disable this role.' : 'Kattints a rang ki- vagy bekapcsolásához.',
      emoji: { name: emoji }
    })));
  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(menu)]
  };
}

function pollEmojis(index) {
  return ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'][index];
}

async function createSuggestion(guild, user, text, member=null) {
  let channel = configuredChannel(guild, 'suggestions');
  let en = false;
  if(guild.id===require('./constants').SUPPORT_GUILD_ID){
    const lang=require('./support-languages').languageOf(member);
    if(!lang)throw new Error('Válassz nyelvet. • Please choose a language.');
    en=lang==='en';
    const rooms=require('./support-hub').current(guild)?.channels;
    channel=en?rooms?.suggestions:rooms?.huIdeas;
  }
  if (!channel?.isTextBased()) throw new Error('Az ötletcsatorna nincs beállítva a webpanelen.');
  const message = await channel.send({ embeds: [baseEmbed(en?'💡 New suggestion':'💡 Új közösségi ötlet', text, COLORS.primary).addFields({ name: en?'Submitted by':'Beküldte', value: `${user}` })] });
  await message.react('👍');
  await message.react('👎');
  return message;
}

async function createPoll(channel, user, question, answerText) {
  const answers = String(answerText).split('|').map((item) => item.trim()).filter(Boolean).slice(0, 10);
  if (answers.length < 2) throw new Error('Legalább két választ adj meg `|` jellel elválasztva.');
  const embed = baseEmbed('📊 Szavazás', question, COLORS.primary)
    .addFields({ name: 'Lehetőségek', value: answers.map((answer, index) => `${pollEmojis(index)} ${answer}`).join('\n') }, { name: 'Indította', value: `${user}` });
  const message = await channel.send({ embeds: [embed] });
  for (let index = 0; index < answers.length; index += 1) await message.react(pollEmojis(index));
  return message;
}

function announcementPayload(guild,user,input={}){
 const b=getGuildConfig(guild.id).branding||{};
 const title=String(input.title||'').trim(),body=String(input.text||'').trim();
 const color=String(input.color||b.announcementColor||b.primary||'#5865f2').trim();
 const image=String(input.image||b.announcementImageUrl||'').trim();
 const thumbnail=String(input.thumbnail||'').trim(),footer=String(input.footer||b.announcementFooter||guild.name+' • NEXA').trim();
 if(!body||body.length>4000||title.length>256||footer.length>2048)throw Error('Érvénytelen cím, szöveg vagy lábléc.');
 if(!/^#[0-9a-f]{6}$/i.test(color))throw Error('Hibás színkód. A formátum #RRGGBB.');
 for(const link of [image,thumbnail])if(link){let url;try{url=new URL(link);}catch{}if(!url||url.protocol!=='https:'||url.username||url.password||link.length>500)throw Error('Érvényes, közvetlen HTTPS-képlinket adj meg.');}
 const embed=new EmbedBuilder().setColor(color).setDescription(body);
 if(title)embed.setTitle(title);
 if(b.announcementProfile!==false&&user?.displayAvatarURL){
   const avatar=user.displayAvatarURL({extension:'png',size:256});
   embed.setAuthor({name:String(user.globalName||user.username||user.id).slice(0,256),iconURL:avatar});
   if(!thumbnail)embed.setThumbnail(avatar);
 }
 if(thumbnail)embed.setThumbnail(thumbnail);
 if(footer)embed.setFooter({text:footer});
 if(input.timestamp??(b.announcementTimestamp!==false))embed.setTimestamp();
 if(image)embed.setImage(image);
 return {embeds:[embed],allowedMentions:{parse:[]}};
}
async function assertAnnouncementChannel(guild,channel,user){
 if(!channel?.isTextBased?.()||channel.guildId!==guild.id)throw Error('Válassz szöveges csatornát ugyanerről a szerverről.');
 const member=await guild.members.fetch({user:user.id,force:true});
 const bot=guild.members.me||await guild.members.fetchMe();
 const required=[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.EmbedLinks];
 if(!isStaff(member)||!channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages])||!channel.permissionsFor(bot)?.has(required))throw Error('Nincs megfelelő Staff- vagy csatornajogosultság.');
}
async function createAnnouncement(guild, fallbackChannel, user, title, text, image = null, explicitChannel = null) {
 const channel=explicitChannel||configuredChannel(guild,'announcements')||fallbackChannel;
 await assertAnnouncementChannel(guild,channel,user);
 const input={title,text,image};
 await channel.send(await require('./announcement-art').applyArt(guild,channel,input,announcementPayload(guild,user,input)));
 return channel;
}

async function startGiveaway(client, guildId, channel, prize, minutes, winners = 1, requirements = {}) {
  const endsAt = new Date(Date.now() + Number(minutes) * 60_000);
  const message = await channel.send(giveawayPayload(prize, endsAt, winners, false, '', requirements));
  await saveGiveaway({ messageId: message.id, guildId, channelId: channel.id, prize, winners, endsAt, entrants: [], ...requirements });
  scheduleGiveaway(client, message.id, endsAt);
  return message;
}

async function handleCommunityCommand(interaction) {
  const name = interaction.commandName;
  if (name === 'auto-valasz') {
    const subcommand = interaction.options.getSubcommand();
    const denied = assertStaff(interaction);
    if (denied) return denied;
    try {
      await ensureCommunityAutomationSchema();
      if (subcommand === 'hozzaad') {
        const trigger = interaction.options.getString('trigger', true).trim().toLowerCase();
        const mode = interaction.options.getString('mod', true);
        const response = interaction.options.getString('valasz', true).trim();
        const cooldown = interaction.options.getInteger('varakozas') ?? 5;
        if (!trigger || !response) return interaction.reply({ content: '❌ A trigger és a válasz nem lehet üres.', flags: EPHEMERAL });
        const saved = await dbQuery(
          `INSERT INTO nexabot_auto_responses(guild_id,trigger,match_type,response,cooldown_seconds,created_by)
           VALUES($1,$2,$3,$4,$5,$6)
           ON CONFLICT(guild_id,trigger) DO UPDATE SET match_type=EXCLUDED.match_type,response=EXCLUDED.response,cooldown_seconds=EXCLUDED.cooldown_seconds,created_by=EXCLUDED.created_by
           RETURNING trigger`,
          [interaction.guildId, trigger, mode, response, cooldown, interaction.user.id]
        );
        if (!saved) throw new Error('Az adatbázis nem elérhető.');
        autoResponseRuleCache.delete(interaction.guildId);
        return interaction.reply({ content: `✅ Automatikus válasz mentve: **${trigger}** (${mode}, ${cooldown} mp várakozás).`, flags: EPHEMERAL });
      }
      if (subcommand === 'torol') {
        const trigger = interaction.options.getString('trigger', true).trim().toLowerCase();
        const result = await dbQuery('DELETE FROM nexabot_auto_responses WHERE guild_id=$1 AND trigger=$2 RETURNING trigger', [interaction.guildId, trigger]);
        autoResponseRuleCache.delete(interaction.guildId);
        return interaction.reply({ content: result?.rowCount ? `✅ Töröltem az automatikus választ: **${trigger}**.` : 'Nem találtam ilyen triggert ezen a szerveren.', flags: EPHEMERAL });
      }
      const result = await dbQuery('SELECT trigger,match_type,cooldown_seconds FROM nexabot_auto_responses WHERE guild_id=$1 ORDER BY trigger LIMIT 40', [interaction.guildId]);
      const lines = (result?.rows || []).map((row) => `• **${row.trigger}** — ${row.match_type}, ${row.cooldown_seconds} mp`);
      return interaction.reply({ content: `🗂️ **Automatikus válaszok (${lines.length})**\n${lines.join('\n') || 'Még nincs beállított válasz.'}`.slice(0, 1900), flags: EPHEMERAL });
    } catch (error) {
      console.error('NEXA automatikus válasz beállítási hiba:', error);
      return interaction.reply({ content: '❌ Nem sikerült menteni. Ellenőrizd az adatbázis kapcsolatát, majd próbáld újra.', flags: EPHEMERAL });
    }
  }

  if (name === 'afk') {
    try {
      await ensureCommunityAutomationSchema();
      const status = interaction.options.getString('uzenet')?.trim() || null;
      if (status) {
        const saved = await dbQuery(`INSERT INTO nexabot_afk(guild_id,user_id,status) VALUES($1,$2,$3)
          ON CONFLICT(guild_id,user_id) DO UPDATE SET status=EXCLUDED.status,created_at=NOW()`,
          [interaction.guildId, interaction.user.id, status]);
        if (!saved) throw new Error('Az adatbázis nem elérhető.');
        return interaction.reply({ content: '🌙 Beállítottam az AFK-üzenetedet. A következő üzenetednél automatikusan törlődik.', flags: EPHEMERAL });
      }
      await dbQuery('DELETE FROM nexabot_afk WHERE guild_id=$1 AND user_id=$2', [interaction.guildId, interaction.user.id]);
      return interaction.reply({ content: '✅ Töröltem az AFK-állapotodat.', flags: EPHEMERAL });
    } catch (error) {
      console.error('NEXA AFK beállítási hiba:', error);
      return interaction.reply({ content: '❌ Az AFK-állapot mentése most nem sikerült.', flags: EPHEMERAL });
    }
  }

  if (['szint', 'szint-ranglista', 'rank', 'leaderboard'].includes(name)) {
    if (!moduleEnabled(interaction.guildId, 'levels')) return interaction.reply({ content: '❌ A szintrendszer ki van kapcsolva.', flags: EPHEMERAL });
    if (name === 'szint' || name === 'rank') {
      const target = interaction.options.getUser('tag') || interaction.user;
      const stats = await xpStore.stats(interaction.guildId, target.id);
      const xp = stats.total;
      const level = levelForXp(xp);
      const previous = level ** 2 * 100;
      const next = xpForNextLevel(level);
      const progress = Math.max(0, xp - previous);
      const embed = baseEmbed('⭐ Közösségi szint', `${target}`, COLORS.primary).addFields(
        { name: 'Szint', value: String(level), inline: true },
        { name: 'XP', value: `${xp}`, inline: true },
        { name: 'Következő szint', value: `${progress} / ${next - previous} XP` }
      );
      const config = getGuildConfig(interaction.guildId);
      embed.addFields(
        { name: 'Szerzett XP', value: `Üzenet • ${stats.message} XP\nHangcsatorna • ${stats.voice} XP\nKépernyőmegosztás • ${stats.stream} XP\nKapott reakció • ${stats.reaction} XP` },
        { name: 'Miért jár XP?', value: xpRates(config.community) }
      );
      const upcoming = config.community.rewardRoles.filter((reward) =>
        reward.level > level && !rewardRoleIssue(interaction.guild, interaction.guild.roles.cache.get(reward.roleId), config));
      if (upcoming.length) {
        const threshold = upcoming[0].level;
        const roles = upcoming.filter((r) => r.level === threshold).map((r) => `<@&${r.roleId}>`);
        embed.addFields({ name: `Következő jutalom • ${threshold}. szint`, value: `${roles.join(', ')} • még ${threshold ** 2 * 100 - xp} XP` });
      }
      return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
    }
    const rows = await xpLeaderboard(interaction.guildId);
    const text = rows.map((row, index) => `**${index + 1}.** <@${row.userId}> — ${row.xp} XP • ${levelForXp(row.xp)}. szint`).join('\n');
    return interaction.reply({ embeds: [baseEmbed('🏆 XP-ranglista', text || 'Még nincs ranglistaadat.', COLORS.primary)] });
  }

  if (['nyeremenyjatek', 'giveaway'].includes(name) && !moduleEnabled(interaction.guildId, 'giveaways')) {
    return interaction.reply({ content: '❌ A nyereményjáték modul ezen a szerveren ki van kapcsolva.', flags: EPHEMERAL });
  }
  if (['otlet', 'szavazas', 'bejelentes'].includes(name) && !moduleEnabled(interaction.guildId, 'suggestions')) {
    return interaction.reply({ content: '❌ A közösségi extrák ezen a szerveren ki vannak kapcsolva.', flags: EPHEMERAL });
  }

  if (name === 'otlet') {
    const message = await createSuggestion(interaction.guild, interaction.user, interaction.options.getString('szoveg', true),interaction.member);
    return interaction.reply({ content: `✅ Az ötleted megjelent itt: ${message.url}`, flags: EPHEMERAL });
  }

  if (name === 'rangpanel') {
    const denied = assertStaff(interaction);
    if (denied) return denied;
    await interaction.guild.roles.fetch();
    const selectedRoleIds = [...new Set(Array.from({ length: 10 }, (_, index) => index + 1)
      .map((index) => interaction.options.getRole(`rang${index}`)?.id)
      .filter(Boolean))];
    const roleIds = (selectedRoleIds.length ? selectedRoleIds : getGuildConfig(interaction.guildId).community.selfRoles).slice(0, 10);
    if (!roleIds.length) return interaction.reply({ content: '❌ Válassz legalább egy rangot a rang1–rang5 mezőkben.', flags: EPHEMERAL });
    const roles = roleIds.map((id) => interaction.guild.roles.cache.get(id));
    const invalidRoles = roles.filter((role) => !role || !role.editable || !safeSelfRole(role));
    if (invalidRoles.length) {
      const names = invalidRoles.map((role) => `**${role?.name || 'Ismeretlen rang'}**`).join(', ');
      return interaction.reply({ content: `❌ Ezeket a rangokat a bot nem oszthatja ki: ${names}. Ellenőrizd a rangsorrendet, és válassz biztonságos rangokat.`, flags: EPHEMERAL });
    }
    if (selectedRoleIds.length) {
      const config = getGuildConfig(interaction.guildId);
      config.community.selfRoles = roleIds;
      await require('./config').setGuildConfig(interaction.guildId, config);
    }
    const type = interaction.options.getString('tipus') || 'select';
    const image = interaction.options.getString('kep')?.trim() || null;
    if (image) {
      let parsedImage;
      try { parsedImage = new URL(image); } catch {}
      if (!parsedImage || parsedImage.protocol !== 'https:' || !parsedImage.hostname) {
        return interaction.reply({ content: '❌ A képhez érvényes HTTPS-képlinket adj meg.', flags: EPHEMERAL });
      }
    }
    if (selectedRoleIds.length) {
      const config = getGuildConfig(interaction.guildId);
      config.community.selfRoles = roleIds;
      await require('./config').setGuildConfig(interaction.guildId, config);
    }
    const panelCopy = {
      title: interaction.options.getString('cim')?.trim(),
      description: interaction.options.getString('leiras')?.trim(),
      instructions: interaction.options.getString('utmutato')?.trim(),
      closing: interaction.options.getString('zaroszoveg')?.trim(),
      image
    };
    const payload = rolePanel(interaction.guild, roleIds, type, panelCopy);
    payload.allowedMentions = { parse: [] };
    const reactionRoles = payload.reactionRoles || [];
    delete payload.reactionRoles;
    const message = await interaction.channel.send(payload);
    if (reactionRoles.length) {
      for (const item of reactionRoles) await message.react(item.emoji);
    }
    await dbQuery(
      `INSERT INTO nexabot_role_panels (guild_id, channel_id, message_id, panel_type, roles)
       VALUES ($1, $2, $3, $4, $5::jsonb) ON CONFLICT (message_id) DO UPDATE SET roles = EXCLUDED.roles`,
      [interaction.guildId, interaction.channelId, message.id, type, JSON.stringify(type==='reaction'?reactionRoles:roleIds)]
    );
    const selectedCount = roleIds.length;
    const mode = type === 'button' ? 'gombbal' : type === 'reaction' ? 'reakcióval' : 'választómenüvel';
    return interaction.reply({ content: `✅ A rangpanel elkészült: **${selectedCount} rang**, ${mode}.`, flags: EPHEMERAL });
  }

  const denied = assertStaff(interaction);
  if (denied) return denied;

  if (name === 'szavazas') {
    await createPoll(interaction.channel, interaction.user, interaction.options.getString('kerdes', true), interaction.options.getString('valaszok', true));
    return interaction.reply({ content: '✅ A szavazás elindult.', flags: EPHEMERAL });
  }

  if (name === 'bejelentes') {
    const denied=assertStaff(interaction);if(denied)return denied;
    await interaction.deferReply({flags:EPHEMERAL});
    const image = interaction.options.getString('kep');
    try {const channel = await createAnnouncement(interaction.guild, interaction.channel, interaction.user, interaction.options.getString('cim', true), interaction.options.getString('szoveg', true), image,interaction.options.getChannel('csatorna'));
    return interaction.editReply({ content: `✅ A bejelentés megjelent itt: ${channel}` });}catch(error){return interaction.editReply({content:'❌ '+error.message});}
  }

  if (name === 'embed') {
    const channel = interaction.options.getChannel('csatorna') || interaction.channel;
    if (!channel?.isTextBased?.() || channel.guildId !== interaction.guildId) {
      return interaction.reply({ content: '❌ Válassz egy szöveges csatornát ugyanerről a szerverről.', flags: EPHEMERAL });
    }
    const denied = assertStaff(interaction);
    if (denied) return denied;

    const colorText = interaction.options.getString('szin')?.trim();
    if (colorText && !/^#[0-9a-fA-F]{6}$/.test(colorText)) {
      return interaction.reply({ content: '❌ A szín formátuma #RRGGBB legyen, például #57F287.', flags: EPHEMERAL });
    }
    const image = interaction.options.getString('kep')?.trim();
    const thumbnail = interaction.options.getString('minikep')?.trim();
    for (const [label, url] of [['Nagy kép', image], ['Minikép', thumbnail]]) {
      if (!url) continue;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' || !parsed.hostname) throw new Error('invalid');
      } catch {
        return interaction.reply({ content: `❌ A ${label.toLowerCase()} mezőhöz érvényes HTTPS-képlink kell.`, flags: EPHEMERAL });
      }
    }

    let payload;
    try{payload=announcementPayload(interaction.guild,interaction.user,{title:interaction.options.getString('cim'),text:interaction.options.getString('leiras',true),color:colorText,image,thumbnail,footer:interaction.options.getString('lablec'),timestamp:interaction.options.getBoolean('ido')});}catch(error){return interaction.reply({content:'❌ '+error.message,flags:EPHEMERAL});}
    const embed=payload.embeds[0];
    const author=interaction.options.getString('szerzo')?.trim();
    if(author&&getGuildConfig(interaction.guildId).branding.announcementProfile!==false)embed.setAuthor({name:String(interaction.user.globalName||interaction.user.username)+' • '+author.slice(0,100),iconURL:interaction.user.displayAvatarURL()});

    const fields = [];
    for (let index = 1; index <= 5; index += 1) {
      const nameValue = interaction.options.getString(`mezocim${index}`)?.trim();
      const fieldValue = interaction.options.getString(`mezotartalom${index}`)?.trim();
      if (nameValue && fieldValue) fields.push({ name: nameValue, value: fieldValue, inline: false });
      else if (nameValue || fieldValue) return interaction.reply({ content: `❌ A ${index}. információs blokkhoz a címet és a szöveget is add meg.`, flags: EPHEMERAL });
    }
    if (fields.length) embed.addFields(fields);

    await interaction.deferReply({flags:EPHEMERAL});
    try{await assertAnnouncementChannel(interaction.guild,channel,interaction.user);}catch(error){return interaction.editReply({content:'❌ '+error.message});}
    const me = interaction.guild.members.me || await interaction.guild.members.fetchMe().catch(() => null);
    const permissions = me && channel.permissionsFor(me);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      return interaction.editReply({ content: `❌ A NEXA-nak a ${channel} csatornában **Csatorna megtekintése**, **Üzenetek küldése** és **Beágyazott linkek** jogosultság kell.` });
    }
    const artInput={title:interaction.options.getString('cim'),text:[interaction.options.getString('leiras',true),...fields.map(f=>f.name+' '+f.value)].join('\n'),image,color:colorText};
    await channel.send(await require('./announcement-art').applyArt(interaction.guild,channel,artInput,{embeds:[embed],allowedMentions:{parse:[]}}));
    return interaction.editReply({ content: `✅ Az embed elkészült: ${channel}.` });
  }

  if (name === 'nyeremenyjatek') {
    const minutes = interaction.options.getInteger('percek', true);
    const prize = interaction.options.getString('nyeremeny', true);
    const winners = interaction.options.getInteger('nyertesek') || 1;
    await startGiveaway(interaction.client, interaction.guildId, interaction.channel, prize, minutes, winners);
    return interaction.reply({ content: '✅ A nyereményjáték elindult.', flags: EPHEMERAL });
  }

  if (name === 'giveaway') {
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') {
      const requirements = {
        requiredRoleId: interaction.options.getRole('required_role')?.id || null,
        requiredServerId: interaction.options.getString('required_server') || null,
        minAccountAgeDays: interaction.options.getInteger('min_account_age') || 0
      };
      await startGiveaway(interaction.client, interaction.guildId, interaction.channel, interaction.options.getString('prize', true), interaction.options.getInteger('minutes', true), interaction.options.getInteger('winners') || 1, requirements);
      return interaction.reply({ content: '✅ A nyereményjáték elindult.', flags: EPHEMERAL });
    }
    const messageId = interaction.options.getString('message_id', true);
    const giveaway = await getGiveaway(messageId);
    if (!giveaway || giveaway.guildId !== interaction.guildId) return interaction.reply({ content: '❌ Nem található ilyen nyereményjáték ezen a szerveren.', flags: EPHEMERAL });
    if (sub === 'end') {
      await finishGiveaway(interaction.client, messageId);
      return interaction.reply({ content: '✅ A nyereményjáték lezárva.', flags: EPHEMERAL });
    }
    const winners = randomWinners(giveaway.entrants, giveaway.winners);
    const mentions = winners.map((id) => `<@${id}>`).join(', ');
    await interaction.reply({ content: mentions ? `🎉 Újrasorsolás nyertese: ${mentions}` : '❌ Nincs elegendő jelentkező.', allowedMentions: { users: winners }, flags: EPHEMERAL });
    return;
  }
}

let communityAutomationSchemaPromise = null;
const autoResponseCooldowns = new Map();
const autoResponseRuleCache = new Map();
const afkNoticeCooldowns = new Map();
async function ensureCommunityAutomationSchema() {
  if (!communityAutomationSchemaPromise) {
    communityAutomationSchemaPromise = Promise.all([
      dbQuery(`CREATE TABLE IF NOT EXISTS nexabot_auto_responses(
        id BIGSERIAL PRIMARY KEY,guild_id VARCHAR(22) NOT NULL,trigger VARCHAR(80) NOT NULL,
        match_type VARCHAR(12) NOT NULL DEFAULT 'contains',response VARCHAR(1800) NOT NULL,
        cooldown_seconds INTEGER NOT NULL DEFAULT 5,created_by VARCHAR(22),created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT nexabot_auto_responses_mode CHECK(match_type IN ('contains','exact','starts')),
        CONSTRAINT nexabot_auto_responses_cooldown CHECK(cooldown_seconds BETWEEN 0 AND 3600),
        UNIQUE(guild_id,trigger))`),
      dbQuery(`CREATE TABLE IF NOT EXISTS nexabot_afk(
        guild_id VARCHAR(22) NOT NULL,user_id VARCHAR(22) NOT NULL,status VARCHAR(200) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(guild_id,user_id))`)
    ]).then((results) => {
      if (results.some((result) => !result)) throw new Error('Az automatikus válaszok adatbázisa nem elérhető.');
    }).catch((error) => { communityAutomationSchemaPromise = null; throw error; });
  }
  return communityAutomationSchemaPromise;
}

async function getAutoResponseRules(guildId) {
  const cached = autoResponseRuleCache.get(guildId);
  if (cached && cached.expiresAt > Date.now()) return cached.rows;
  const result = await dbQuery('SELECT id,trigger,match_type,response,cooldown_seconds FROM nexabot_auto_responses WHERE guild_id=$1 ORDER BY length(trigger) DESC LIMIT 100', [guildId]);
  const rows = result?.rows || [];
  autoResponseRuleCache.set(guildId, { rows, expiresAt: Date.now() + 15_000 });
  return rows;
}

async function handleAutoResponse(message) {
  if (!message.guild || message.author?.bot || !String(message.content || '').trim()) return;
  try {
    await ensureCommunityAutomationSchema();
    const content = String(message.content).trim().toLocaleLowerCase();
    const rule = (await getAutoResponseRules(message.guild.id)).find((item) => item.match_type === 'exact'
      ? content === item.trigger
      : item.match_type === 'starts'
        ? content.startsWith(item.trigger)
        : content.includes(item.trigger));
    if (!rule) return;
    const key = `${message.guild.id}:${message.author.id}:${rule.id}`;
    const now = Date.now();
    if ((autoResponseCooldowns.get(key) || 0) > now) return;
    autoResponseCooldowns.set(key, now + Math.max(0, Number(rule.cooldown_seconds) || 0) * 1000);
    const response = String(rule.response)
      .replaceAll('{tag}', `${message.author}`)
      .replaceAll('{username}', message.author.globalName || message.author.username)
      .replaceAll('{server}', message.guild.name)
      .slice(0, 1900);
    await message.channel.send({ content: response, allowedMentions: { parse: [] } });
  } catch (error) {
    console.warn('NEXA automatikus válasz átmenetileg nem érhető el:', String(error.message || error));
  }
}

async function handleAfkMessage(message) {
  if (!message.guild || message.author?.bot) return;
  try {
    await ensureCommunityAutomationSchema();
    const own = await dbQuery('DELETE FROM nexabot_afk WHERE guild_id=$1 AND user_id=$2 RETURNING status', [message.guild.id, message.author.id]);
    if (own?.rows?.[0]) await message.reply({ content: '👋 Üdv újra! Töröltem az AFK-állapotodat.', allowedMentions: { parse: [] } }).catch(() => null);
    for (const user of message.mentions?.users?.values?.() || []) {
      if (user.bot) continue;
      const result = await dbQuery('SELECT status FROM nexabot_afk WHERE guild_id=$1 AND user_id=$2', [message.guild.id, user.id]);
      const afk = result?.rows?.[0];
      if (!afk) continue;
      const key = `${message.guild.id}:${message.author.id}:${user.id}`;
      if ((afkNoticeCooldowns.get(key) || 0) > Date.now()) continue;
      afkNoticeCooldowns.set(key, Date.now() + 60_000);
      await message.reply({ content: `🌙 **${user.username}** jelenleg AFK: ${String(afk.status).slice(0, 180)}`, allowedMentions: { parse: [] } }).catch(() => null);
      break;
    }
    if (autoResponseCooldowns.size > 5000) for (const [key, expiresAt] of autoResponseCooldowns) if (expiresAt < Date.now()) autoResponseCooldowns.delete(key);
    if (afkNoticeCooldowns.size > 5000) for (const [key, expiresAt] of afkNoticeCooldowns) if (expiresAt < Date.now()) afkNoticeCooldowns.delete(key);
  } catch {}
}


async function handleSelfRoleSelect(interaction) {
  await interaction.deferUpdate();
  const reportFailure = (content) => interaction.followUp({ content, flags: EPHEMERAL });
  await interaction.guild.roles.fetch();
  const config = getGuildConfig(interaction.guildId);
  const english = config.language === 'en';
  const allowed = require('./support-languages').selfRoles(interaction.guild, config.community.selfRoles);
  if (!allowed.length) {
    return reportFailure(english ? '❌ No self-assignable roles are configured on this server.' : '❌ Nincsenek beállítva választható rangok ezen a szerveren.');
  }
  const selected = [...new Set(interaction.values.filter((id) => allowed.includes(id)))];
  if (selected.length !== interaction.values.length) {
    return reportFailure(english ? '❌ This role panel is outdated. Ask the owner to run `/support-szerver javitas`.' : '❌ Ez a rangpanel elavult. Kérd meg a tulajdonost, hogy futtassa a `/support-szerver javitas` parancsot.');
  }
  const member = await interaction.guild.members.fetch({user:interaction.user.id,force:true});
  const roles = new Map(allowed.map((id) => [id, interaction.guild.roles.cache.get(id)]));
  const missing = allowed.filter((id) => !roles.get(id));
  if (missing.length) {
    return reportFailure(english ? '❌ One of the panel roles no longer exists. Run `/support-szerver javitas`.' : '❌ A panel egyik rangja már nem létezik. Futtasd a `/support-szerver javitas` parancsot.');
  }
  const languageRoleIds = allowed.filter((id) => /🇭🇺|🇬🇧/.test(roles.get(id)?.name || ''));
  if (selected.filter((id) => languageRoleIds.includes(id)).length > 1) {
    return reportFailure(english ? '❌ Select only one language: English or Hungarian.' : '❌ Csak egy nyelvet válassz: angolt vagy magyart.');
  }
  const current = allowed.filter((id) => member.roles.cache.has(id));
  const add = selected.filter((id) => !current.includes(id));
  const remove = selected.filter((id) => current.includes(id));
  const blocked = [...add, ...remove].filter((id) => !roles.get(id)?.editable || add.includes(id)&&!safeSelfRole(roles.get(id)));
  if (blocked.length) {
    const names = blocked.map((id) => `**${roles.get(id)?.name || id}**`).join(', ');
    return reportFailure(english
      ? `❌ The bot cannot manage this role: ${names}. Move the **NEXA Bot** role above it, then run \`/support-szerver javitas\`.`
      : `❌ A bot nem tudja kezelni ezt a rangot: ${names}. A Discord ranglistában helyezd a **NEXA Bot** rangját ezek fölé, majd futtasd a \`/support-szerver javitas\` parancsot.`);
  }
  if (!add.length && !remove.length) return;
  const failures = [];
  for (const id of add) {
    await member.roles.add(id, 'NexaBot önkiszolgáló rang').catch((error) => failures.push({ id, error }));
  }
  for (const id of remove) {
    await member.roles.remove(id, 'NexaBot önkiszolgáló rang').catch((error) => failures.push({ id, error }));
  }
  const refreshed = await interaction.guild.members.fetch(interaction.user.id).catch(() => member);
  const failedIds = new Set([
    ...failures.map((item) => item.id),
    ...add.filter((id) => !refreshed.roles.cache.has(id)),
    ...remove.filter((id) => refreshed.roles.cache.has(id))
  ]);
  if (failedIds.size) {
    const names = [...failedIds].map((id) => `**${roles.get(id)?.name || id}**`).join(', ');
    return reportFailure(english
      ? `❌ Discord rejected the role update: ${names}. Check the NEXA Bot **Manage Roles** permission and role order.`
      : `❌ A Discord nem engedte a rang módosítását: ${names}. Ellenőrizd a NEXA Bot **Rangok kezelése** jogosultságát és a rangsorrendet.`);
  }
}

async function handleRoleButton(interaction) {
  await interaction.deferUpdate();
  const reportFailure = (content) => interaction.followUp({ content, flags: EPHEMERAL });
  const roleId = interaction.customId.split(':')[1];
  const allowed = require('./support-languages').selfRoles(interaction.guild, getGuildConfig(interaction.guildId).community.selfRoles);
  if (!allowed.includes(roleId)) return reportFailure('❌ Ez a rang már nem választható.');

  await interaction.guild.roles.fetch();
  const role = interaction.guild.roles.cache.get(roleId);
  if (!role) return reportFailure('❌ Ez a rang már nem létezik a szerveren.');
  const member = await interaction.guild.members.fetch({ user: interaction.user.id, force: true });
  const hadRole = member.roles.cache.has(roleId);
  if (!role.editable) {
    return reportFailure(`❌ A NEXA nem tudja kezelni a **${role.name}** rangot. Adj a botnak **Rangok kezelése** jogot, és helyezd a NEXA botrangját e rang fölé.`);
  }
  if (!hadRole && !safeSelfRole(role)) {
    return reportFailure(`❌ A **${role.name}** rang túl magas jogosultságú az önkiszolgáló kiosztáshoz.`);
  }

  try {
    if (hadRole) await member.roles.remove(roleId, 'NEXA önkiszolgáló rangpanel');
    else await member.roles.add(roleId, 'NEXA önkiszolgáló rangpanel');
  } catch (error) {
    console.error(`NEXA rangpanel: ${role.name} módosítása sikertelen a ${interaction.guildId} szerveren (hibakód: ${error.code || 'ismeretlen'}).`, error);
    return reportFailure(error.code === 50013
      ? `❌ A Discord nem engedte a **${role.name}** rang módosítását. Ellenőrizd a **Rangok kezelése** jogot és a NEXA botrang helyét.`
      : `❌ Nem sikerült módosítani a **${role.name}** rangot. Próbáld újra később.`);
  }

  const refreshed = await interaction.guild.members.fetch({ user: interaction.user.id, force: true }).catch(() => null);
  const hasRole = refreshed?.roles.cache.has(roleId) ?? !hadRole;
  if (hasRole === hadRole) {
    return reportFailure(`❌ A Discord nem erősítette meg a **${role.name}** rang módosítását. Ellenőrizd a bot jogosultságát és rangsorát.`);
  }
}

async function handleReactionRole(reaction, user, add) {
  if (user.bot) return;
  if (reaction.partial) await reaction.fetch().catch(() => null);
  if (!reaction.message.guild) return;
  const result = await dbQuery('SELECT roles FROM nexabot_role_panels WHERE message_id = $1 AND panel_type = $2', [reaction.message.id, 'reaction']).catch(() => null);
  const roles = result?.rows?.[0]?.roles;
  if (!Array.isArray(roles)) return;
  const key = reaction.emoji.id || reaction.emoji.name;
  const mapping = roles.find((item) => item.emoji === key);
  if (!mapping || !require('./support-languages').selfRoles(reaction.message.guild, getGuildConfig(reaction.message.guild.id).community.selfRoles).includes(mapping.roleId)) return;
  const member = await reaction.message.guild.members.fetch(user.id).catch(() => null);
  await reaction.message.guild.roles.fetch();
  const role = reaction.message.guild.roles.cache.get(mapping.roleId);
  if (!member || !role?.editable || add&&!safeSelfRole(role)) return;
  if (add) await member.roles.add(role, 'NEXA Bot reaction role').catch(() => null);
  else await member.roles.remove(role, 'NEXA Bot reaction role').catch(() => null);
}

function giveawayPayload(prize, endsAt, winners, ended, winnerMentions = '', requirements = {}) {
  const embed = baseEmbed(ended ? '🎉 Nyereményjáték lezárva' : '🎁 Nyereményjáték', `**Nyeremény:** ${prize}`, ended ? COLORS.success : COLORS.primary)
    .addFields(
      { name: 'Nyertesek száma', value: String(winners), inline: true },
      { name: ended ? 'Eredmény' : 'Lejárat', value: ended ? (winnerMentions || 'Nem volt jelentkező.') : `<t:${Math.floor(endsAt.getTime() / 1000)}:R>`, inline: true }
    );
  const requirementText = [
    requirements.requiredRoleId ? `Rang: <@&${requirements.requiredRoleId}>` : null,
    requirements.requiredServerId ? `Szerver: ${requirements.requiredServerId}` : null,
    requirements.minAccountAgeDays ? `Fiókkor: ${requirements.minAccountAgeDays} nap` : null
  ].filter(Boolean).join('\n');
  if (requirementText) embed.addFields({ name: 'Feltételek', value: requirementText });
  const button = new ButtonBuilder()
    .setCustomId('giveaway_join')
    .setLabel(ended ? 'Lezárva' : 'Jelentkezem')
    .setEmoji('🎉')
    .setStyle(ButtonStyle.Primary)
    .setDisabled(ended);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(button)] };
}

async function saveGiveaway(data) {
  const result = await dbQuery(
    `INSERT INTO nexabot_giveaways (message_id, guild_id, channel_id, prize, winner_count, ends_at, entrants, required_role_id, required_server_id, min_account_age_days)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
    [data.messageId, data.guildId, data.channelId, data.prize, data.winners, data.endsAt, JSON.stringify(data.entrants), data.requiredRoleId || null, data.requiredServerId || null, data.minAccountAgeDays || 0]
  );
  if (!result) giveawayFallback.set(data.messageId, data);
}

async function getGiveaway(messageId) {
  const result = await dbQuery('SELECT * FROM nexabot_giveaways WHERE message_id = $1', [messageId]);
  if (result) {
    const row = result.rows[0];
    return row ? { messageId: row.message_id, guildId: row.guild_id, channelId: row.channel_id, prize: row.prize, winners: row.winner_count, endsAt: new Date(row.ends_at), entrants: row.entrants || [], ended: row.ended, winnerIds: row.winner_ids || [], requiredRoleId: row.required_role_id, requiredServerId: row.required_server_id, minAccountAgeDays: Number(row.min_account_age_days || 0) } : null;
  }
  return giveawayFallback.get(messageId) || null;
}

async function addGiveawayEntrant(messageId, userId, context = {}) {
  const giveaway = await getGiveaway(messageId);
  if (!giveaway || giveaway.ended || giveaway.endsAt <= new Date()) return { ok: false, joined: false };
  if (giveaway.requiredRoleId && !context.member?.roles?.cache?.has(giveaway.requiredRoleId)) return { ok: false, joined: false, reason: 'A részvételhez nincs meg a szükséges rangod.' };
  if (giveaway.minAccountAgeDays && Date.now() - context.user.createdTimestamp < giveaway.minAccountAgeDays * 86_400_000) return { ok: false, joined: false, reason: `A fiókodnak legalább ${giveaway.minAccountAgeDays} naposnak kell lennie.` };
  if (giveaway.requiredServerId) {
    const requiredGuild = context.client?.guilds?.cache?.get(giveaway.requiredServerId);
    const present = requiredGuild && await requiredGuild.members.fetch(userId).then(() => true).catch(() => false);
    if (!present) return { ok: false, joined: false, reason: 'Nem vagy tagja a szükséges Discord-szervernek.' };
  }
  const joined = !giveaway.entrants.includes(userId);
  giveaway.entrants = joined ? [...giveaway.entrants, userId] : giveaway.entrants.filter((id) => id !== userId);
  const result = await dbQuery('UPDATE nexabot_giveaways SET entrants = $2::jsonb WHERE message_id = $1', [messageId, JSON.stringify(giveaway.entrants)]);
  if (!result) giveawayFallback.set(messageId, giveaway);
  return { ok: true, joined };
}

async function handleGiveawayButton(interaction) {
  const result = await addGiveawayEntrant(interaction.message.id, interaction.user.id, { member: interaction.member, user: interaction.user, client: interaction.client });
  if (!result.ok) return interaction.reply({ content: `❌ ${result.reason || 'Ez a nyereményjáték már lezárult.'}`, flags: EPHEMERAL });
  return interaction.reply({ content: result.joined ? '✅ Részt veszel a nyereményjátékban!' : '✅ Visszavontad a jelentkezésedet.', flags: EPHEMERAL });
}

function randomWinners(entrants, count) {
  const pool = [...new Set(entrants)];
  const winners = [];
  while (pool.length && winners.length < count) {
    winners.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
  }
  return winners;
}

async function finishGiveaway(client, messageId) {
  const existingTimer = giveawayTimers.get(messageId);
  if (existingTimer) clearTimeout(existingTimer);
  giveawayTimers.delete(messageId);
  const giveaway = await getGiveaway(messageId);
  if (!giveaway || giveaway.ended) return;
  const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
  const message = await channel?.messages.fetch(messageId).catch(() => null);
  const winners = randomWinners(giveaway.entrants, giveaway.winners);
  const mentions = winners.map((id) => `<@${id}>`).join(', ');
  if (message) await message.edit(giveawayPayload(giveaway.prize, giveaway.endsAt, giveaway.winners, true, mentions, giveaway)).catch(() => null);
  if (mentions) await channel?.send(`🎉 Gratulálok ${mentions}! Megnyertétek: **${giveaway.prize}**`).catch(() => null);
  const result = await dbQuery('UPDATE nexabot_giveaways SET ended = TRUE, winner_ids = $2::jsonb WHERE message_id = $1', [messageId, JSON.stringify(winners)]);
  if (!result) giveawayFallback.set(messageId, { ...giveaway, ended: true, winnerIds: winners });
}

function scheduleGiveaway(client, messageId, endsAt) {
  const delay = Math.max(0, new Date(endsAt).getTime() - Date.now());
  const timer = setTimeout(() => finishGiveaway(client, messageId).catch((error) => console.error('Nyereményjáték lezárási hiba:', error)), Math.min(delay, 2_147_000_000));
  timer.unref();
  giveawayTimers.set(messageId, timer);
}

async function restoreGiveaways(client) {
  const result = await dbQuery('SELECT message_id, ends_at FROM nexabot_giveaways WHERE ended = FALSE');
  if (!result) return;
  for (const row of result.rows) scheduleGiveaway(client, row.message_id, row.ends_at);
}

async function handleTempVoice(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!moduleEnabled(guild.id, 'tempVoice')) return;
  const config = getGuildConfig(guild.id);
  if (newState.channelId && newState.channelId === config.channels.tempVoiceLobby && newState.member) {
    const lobby = newState.channel;
    const categoryId = config.channels.tempVoiceCategory || lobby.parentId;
    const channel = await guild.channels.create({
      name: `🔊-${safeChannelName(newState.member.displayName)}`.slice(0, 100),
      type: ChannelType.GuildVoice,
      parent: categoryId || null,
      permissionOverwrites: [...lobby.permissionOverwrites.cache.values()].map((overwrite) => ({ id: overwrite.id, allow: overwrite.allow.bitfield, deny: overwrite.deny.bitfield })),
      reason: `NexaBot ideiglenes hangcsatorna: ${newState.member.user.tag}`
    }).catch(() => null);
    if (channel) {
      tempVoiceChannels.set(channel.id, newState.member.id);
      await newState.setChannel(channel, 'NexaBot ideiglenes hangcsatorna').catch(() => null);
    }
  }
  const left = oldState.channel;
  if (left && tempVoiceChannels.has(left.id) && left.members.size === 0) {
    tempVoiceChannels.delete(left.id);
    await left.delete('Üres NexaBot ideiglenes hangcsatorna').catch(() => null);
  }
}

module.exports = { safeSelfRole,
  communityCommands,
  handleCommunityCommand,
  handleMessageXp, messageXpWait, isAiMessage, xpProgress: xpStore.progress,
  handleVoiceXp,
  handleReactionXp,
  handleAutoResponse,
  handleAfkMessage,
  handleSelfRoleSelect,
  handleRoleButton,
  handleReactionRole,
  handleGiveawayButton,
  handleTempVoice,
  restoreGiveaways,
  levelForXp,
  xpForNextLevel,
  randomWinners,
  rolePanel,
  userXp,
  xpLeaderboard,
  createSuggestion,
  createPoll,
  createAnnouncement,
  announcementPayload,
  startGiveaway
};
