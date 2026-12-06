const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  InteractionContextType, MessageFlags, SlashCommandBuilder, StringSelectMenuBuilder, escapeMarkdown
} = require('discord.js');
const { localeFor } = require('./i18n');
const { recordError } = require('./telemetry');

const COMMAND = 'jatekvc';
const PREFIX = 'game_voice:';
const CHOOSE = `${PREFIX}choose`;
const PICKER = /^game_voice:open:([0-9]{16,22}):([0-9]{16,22}):([0-9a-z]{6,9}):([A-Za-z0-9_-]{22})$/;
const GAME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COLOR = 0x6d63ed;
const pickerKey = process.env.SESSION_SECRET || randomBytes(32);
const english = value => ({ 'en-US': value, 'en-GB': value });

function buildCommand({ guild = false } = {}) {
  const command = new SlashCommandBuilder()
    .setName(COMMAND).setNameLocalizations(null)
    .setDescription('Játékokhoz tartozó állandó hangcsatornák és rangok.')
    .setDescriptionLocalizations(english('Permanent game voice channels and roles.'));
  if (!guild) command.setContexts(InteractionContextType.Guild);
  return command
    .addSubcommand(sub => sub.setName('beallitas').setNameLocalizations(null)
      .setDescription('Kategória és játékhang-adminisztrátori rang beállítása.')
      .setDescriptionLocalizations(english('Configure the category and gaming administrator role.'))
      .addChannelOption(option => option.setName('kategoria').setNameLocalizations(null)
        .setDescription('A játékhangcsatornák kategóriája').setDescriptionLocalizations(english('The category for game voice rooms'))
        .setRequired(true).addChannelTypes(ChannelType.GuildCategory))
      .addRoleOption(option => option.setName('admin').setDescription('Opcionális Discord-rang a játékhangcsatornák kezeléséhez')
        .setDescriptionLocalizations(english('Optional Discord role that can manage game rooms')))
      .addBooleanOption(option => option.setName('admin_torles').setNameLocalizations(null)
        .setDescription('A kijelölt kezelői rang visszavonása').setDescriptionLocalizations(english('Remove the designated administrator role'))))
    .addSubcommand(sub => sub.setName('jatek').setNameLocalizations(null)
      .setDescription('Játék, játékosrang és két csatornanév mentése.')
      .setDescriptionLocalizations(english('Save a game, its player role, and two room names.'))
      .addStringOption(option => option.setName('nev').setNameLocalizations(null)
        .setDescription('Játék neve').setDescriptionLocalizations(english('Game name')).setRequired(true).setMinLength(2).setMaxLength(80))
      .addRoleOption(option => option.setName('rang').setNameLocalizations(null)
        .setDescription('A játékhoz tartozó Discord-rang').setDescriptionLocalizations(english('Discord role for this game')).setRequired(true))
      .addStringOption(option => option.setName('azonosito').setNameLocalizations(null)
        .setDescription('Meglévő játék kiválasztása a szerkesztéshez').setDescriptionLocalizations(english('Choose an existing game to edit')).setAutocomplete(true))
      .addStringOption(option => option.setName('elso').setNameLocalizations(null)
        .setDescription('Az első hangcsatorna neve').setDescriptionLocalizations(english('Name of the first voice room')).setMaxLength(90))
      .addStringOption(option => option.setName('masodik').setNameLocalizations(null)
        .setDescription('A második hangcsatorna neve').setDescriptionLocalizations(english('Name of the second voice room')).setMaxLength(90)))
    .addSubcommand(sub => sub.setName('panel').setDescription('Játékválasztó panel kihelyezése egy Discord-csatornába.')
      .setDescriptionLocalizations(english('Publish the game picker in a Discord channel.'))
      .addChannelOption(option => option.setName('csatorna').setNameLocalizations(null)
        .setDescription('A panel szöveges csatornája').setDescriptionLocalizations(english('Text channel where the panel will be posted'))
        .setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(sub => sub.setName('lista').setNameLocalizations(null)
      .setDescription('Az elérhető játékok és játékosrangok listája.')
      .setDescriptionLocalizations(english('List available games and their player roles.')));
}

async function syncGuildCommand(guild) {
  const command = await guild.commands.create(buildCommand({ guild: true }));
  console.log(`A /${COMMAND} parancs regisztrálva (${guild.id}, command=${command.id}).`);
  return command;
}

function panelPayload(t) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(t('Game voice rooms', 'Játékos hangcsatornák'))
    .setDescription(t('Choose a game to create or open its two permanent voice rooms.', 'Válassz játékot a két állandó hangcsatornája létrehozásához vagy megnyitásához.'));
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setCustomId(CHOOSE).setStyle(ButtonStyle.Primary).setLabel(t('Choose a game', 'Játék kiválasztása')));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

function pickerSignature(interaction, channelId, messageId, expiry) {
  const context = [interaction.guildId, interaction.user.id, channelId, messageId, expiry].join(':');
  return createHmac('sha256', pickerKey).update(context).digest('base64url').slice(0, 22);
}

function pickerId(interaction, channelId, messageId) {
  const expiry = (Math.floor(Date.now() / 1000) + 600).toString(36);
  return `${PREFIX}open:${channelId}:${messageId}:${expiry}:${pickerSignature(interaction, channelId, messageId, expiry)}`;
}

function channelOf(interaction) {
  const { channelId, message } = interaction;
  if ((channelId && message?.channelId && channelId !== message.channelId)
      || (message?.guildId && message.guildId !== interaction.guildId)) return null;
  return channelId || message?.channelId || null;
}

function parsePicker(interaction) {
  const match = PICKER.exec(interaction.customId);
  if (!match) return null;
  const [, channelId, messageId, expiry, signature] = match;
  if (channelOf(interaction) !== channelId || Number.parseInt(expiry, 36) <= Math.floor(Date.now() / 1000)) return null;
  const expected = pickerSignature(interaction, channelId, messageId, expiry);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  return { channelId, messageId };
}

function gameMenu(interaction, channelId, messageId, games, t) {
  const menu = new StringSelectMenuBuilder().setCustomId(pickerId(interaction, channelId, messageId))
    .setPlaceholder(t('Choose an available game', 'Válassz egy elérhető játékot'))
    .addOptions(games.slice(0, 25).map(game => ({ label: game.name.slice(0, 100), value: String(game.id) })));
  return { content: t('Choose a game to open its voice rooms.', 'Válassz játékot a hangcsatornái megnyitásához.'), components: [new ActionRowBuilder().addComponents(menu)] };
}

function voiceRoomLinks(guildId, channels, t) {
  const row = new ActionRowBuilder();
  channels.forEach((channel, index) => {
    row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link)
      .setURL(`https://discord.com/channels/${guildId}/${channel.id}`)
      .setLabel(channel.name?.slice(0, 80) || t(`Voice room ${index + 1}`, `Hangcsatorna ${index + 1}`)));
  });
  return row;
}

async function handleInteraction(interaction) {
  const store = require('./game-voice');
  const locale = localeFor(interaction.guildId);
  const t = (en, hu) => locale === 'en' ? en : hu;
  const autocomplete = interaction.isAutocomplete();
  if (!autocomplete) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reply = (content, components) => interaction.editReply({ content, components, allowedMentions: { parse: [] } });
  try {
    if (!interaction.guild || interaction.guildId !== interaction.guild.id) {
      return autocomplete ? interaction.respond([]) : reply(t('Use this feature inside a Discord server.', 'A funkciót Discord-szerveren belül használhatod.'));
    }
    await require('./platform-moderation').commandAccess({ guild: interaction.guild, guildId: interaction.guildId, user: interaction.user, commandName: COMMAND });
    const ctx = await store.context(interaction.guild, interaction.user.id);
    if (autocomplete) {
      const focused = String(interaction.options.getFocused()).trim().toLowerCase();
      const games = await store.listGames(ctx, { manage: true });
      return interaction.respond(games.filter(game => game.name.toLowerCase().includes(focused) || String(game.id).includes(focused))
        .slice(0, 25).map(game => ({ name: game.name.slice(0, 100), value: String(game.id) })));
    }
    if (interaction.isButton() && interaction.customId === CHOOSE) {
      const channelId = channelOf(interaction);
      const messageId = interaction.message?.id;
      if (!channelId || !messageId || interaction.message?.author?.id !== interaction.client.user?.id) {
        return reply(t('Open the current game panel.', 'Nyisd meg az aktuális játékpanelt.'));
      }
      const games = await store.getPanelGameContext(ctx, { channelId, messageId });
      if (!games.length) return reply(t('You currently have no game roles for this panel.', 'Jelenleg nincs a panelhez tartozó játékosrangod.'));
      return interaction.editReply({ ...gameMenu(interaction, channelId, messageId, games, t), allowedMentions: { parse: [] } });
    }
    if (interaction.isStringSelectMenu()) {
      const panel = parsePicker(interaction);
      const gameId = interaction.values?.[0];
      if (!panel || interaction.values?.length !== 1 || !GAME_ID.test(gameId)) {
        return reply(t('Open the current game panel again to choose a game.', 'Nyisd meg újra az aktuális játékpanelt a választáshoz.'));
      }
      const games = await store.getPanelGameContext(ctx, panel);
      if (!games.some(game => String(game.id) === gameId)) {
        return reply(t('You do not have the role for this game.', 'Ehhez a játékhoz nincs meg a szerepköröd.'));
      }
      const { game, channels } = await store.openGame(ctx, gameId);
      return reply(t(`**${escapeMarkdown(game.name)}** · Your two voice rooms are ready.`, `**${escapeMarkdown(game.name)}** · A két hangcsatorna elérhető.`),
        [voiceRoomLinks(interaction.guildId, channels, t)]);
    }
    if (!interaction.isChatInputCommand()) return reply(t('Open the current game panel.', 'Nyisd meg az aktuális játékpanelt.'));
    const options = interaction.options;
    switch (options.getSubcommand()) {
      case 'beallitas': {
        const category = options.getChannel('kategoria', true);
        const admin = options.getRole('admin');
        const clearAdmin = options.getBoolean('admin_torles');
        if (admin && clearAdmin) return reply(t('Choose an administrator role or remove the current role in this command.', 'A parancsban válassz kezelői rangot, vagy kérd a jelenlegi rang visszavonását.'));
        await store.configure(ctx, { categoryId: category.id, adminRoleId: clearAdmin ? null : admin?.id });
        return reply(t(`Game category saved at <#${category.id}>. Add a game with \`/jatekvc jatek\`.`, `A játékok kategóriája mentve itt: <#${category.id}>. Játék hozzáadásához használd a \`/jatekvc jatek\` parancsot.`));
      }
      case 'jatek': {
        const role = options.getRole('rang', true);
        const game = await store.saveGame(ctx, {
          id: options.getString('azonosito'), name: options.getString('nev', true), roleId: role.id,
          firstName: options.getString('elso'), secondName: options.getString('masodik')
        });
        return reply(t(`**${escapeMarkdown(game.name)}** saved with <@&${role.id}>.`, `A(z) **${escapeMarkdown(game.name)}** játék mentve ezzel a ranggal: <@&${role.id}>.`));
      }
      case 'panel': {
        const channel = options.getChannel('csatorna', true);
        const message = await store.publishPanel(ctx, channel, panelPayload(t));
        return reply(t(`Game panel published in <#${channel.id}>. ${message.url || ''}`, `A játékpanel megjelent itt: <#${channel.id}>. ${message.url || ''}`).trim());
      }
      case 'lista': {
        const games = await store.listGames(ctx);
        const lines = games.map(game => `• **${escapeMarkdown(game.name)}** · <@&${game.role_id}>`);
        if (!lines.length) return reply(t('No available games.', 'Nincs elérhető játék.'));
        const embed = new EmbedBuilder().setColor(COLOR).setTitle(t('Available games', 'Elérhető játékok')).setDescription(lines.join('\n').slice(0, 4000));
        return interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
      }
    }
  } catch (error) {
    if (!error.status) await recordError(error, { command: 'game_voice', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
    if (autocomplete) return interaction.respond([]);
    return reply(error.status ? t(error.message, error.hungarian || error.message)
      : t('The game voice rooms are temporarily unavailable.', 'A játékos hangcsatornák átmenetileg nem érhetők el.'));
  }
}

module.exports = { COMMAND, PREFIX, buildCommand, syncGuildCommand, handleInteraction };
