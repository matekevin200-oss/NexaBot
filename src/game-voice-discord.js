const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  ChannelSelectMenuBuilder, InteractionContextType, LabelBuilder, MessageFlags, ModalBuilder,
  RoleSelectMenuBuilder, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, escapeMarkdown
} = require('discord.js');
const { localeFor } = require('./i18n');
const { recordError } = require('./telemetry');

const COMMAND = 'jatekvc';
const GAMING_COMMUNITY_ID = '1461695326409719966';
const PREFIX = 'game_voice:';
const CHOOSE = `${PREFIX}choose`;
const PUBLIC_CHOOSE = `${PREFIX}public_choose`;
const SETUP_PREFIX = `${PREFIX}setup:`;
const PICKER = /^game_voice:open:([0-9]{16,22}):([0-9]{16,22}):([0-9a-z]{6,9}):([A-Za-z0-9_-]{22})$/;
const SETUP_CONTROL = /^game_voice:setup:(category|admin|clear|add|save|panel|edit|save-[0-9a-f-]{36}|bulk(?:select|save|cancel)-[0-9a-f]{16}-[0-9a-z]{1,6}):([0-9a-z]{6,9}):([A-Za-z0-9_-]{22})$/;
const GAME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COLOR = 0x6d63ed;
const pickerKey = process.env.SESSION_SECRET || process.env.DISCORD_TOKEN || randomBytes(32);
const english = value => ({ 'en-US': value, 'en-GB': value });
const bulkDrafts = new Map();
const BULK_DRAFT_MS = 10 * 60 * 1000;

function buildCommand({ guild = false, gamingCommunity = false } = {}) {
  const command = new SlashCommandBuilder()
    .setName(COMMAND).setNameLocalizations(null)
    .setDescription('Játékokhoz tartozó állandó hangcsatornák és rangok.')
    .setDescriptionLocalizations(english('Permanent game voice channels and roles.'));
  if (!guild) command.setContexts(InteractionContextType.Guild);
  if (guild && gamingCommunity) command.addSubcommand(sub => sub.setName('letrehozas')
    .setDescription('1–10 rang mentése a játékospanelhez; a VC-k csak kérésre jönnek létre.')
    .addChannelOption(option => option.setName('kategoria').setDescription('A hangcsatornák kategóriája').setRequired(true).addChannelTypes(ChannelType.GuildCategory))
    .addChannelOption(option => option.setName('csatorna').setDescription('A játékospanel helye').setRequired(true).addChannelTypes(ChannelType.GuildText))
    .addStringOption(option => option.setName('rangok').setDescription('1–10 rang neve vesszővel elválasztva, rangemlítése vagy ID-je').setRequired(true).setMaxLength(1000)));
  return command
    .addSubcommand(sub => sub.setName('beallitas').setNameLocalizations(null)
      .setDescription('A játékhangcsatornák vezetett beállítása.')
      .setDescriptionLocalizations(english('Open the guided game voice setup.'))
      .addChannelOption(option => option.setName('kategoria').setNameLocalizations(null)
        .setDescription('A játékhangcsatornák kategóriája').setDescriptionLocalizations(english('The category for game voice rooms'))
        .addChannelTypes(ChannelType.GuildCategory))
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
  const command = await guild.commands.create(buildCommand({ guild: true, gamingCommunity: guild.id === GAMING_COMMUNITY_ID }));
  console.log(`A /${COMMAND} parancs regisztrálva (${guild.id}, command=${command.id}).`);
  return command;
}

function panelPayload(t, temporary = false, branding = null) {
  const embed = new EmbedBuilder().setColor(branding?.primary || COLOR).setTitle(t('Game voice rooms', 'Játékos hangcsatornák'))
    .setDescription(temporary ? t('Choose a game to create one private voice room at a time (maximum two per game). A further click removes one empty room. Empty rooms are deleted after 10 minutes. Only the matching role can use them.', 'Válassz játékot egy privát hangcsatorna létrehozásához (játékonként maximum kettő). Ha már kettő van, újabb választással egy üres szobát törölhetsz. Az üres csatornák 10 perc után törlődnek. Csak a megfelelő játékosrang használhatja őket.') : t('Choose a game to create or open its two permanent voice rooms.', 'Válassz játékot a két állandó hangcsatornája létrehozásához vagy megnyitásához.'));
  if (branding?.logoUrl) embed.setThumbnail(branding.logoUrl);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setCustomId(CHOOSE).setStyle(ButtonStyle.Primary).setLabel(t('Choose a game', 'Játék kiválasztása')));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

function signature(...parts) {
  return createHmac('sha256', pickerKey).update(parts.join(':')).digest('base64url').slice(0, 22);
}

function pickerSignature(interaction, channelId, messageId, expiry) {
  return signature(interaction.guildId, interaction.user.id, channelId, messageId, expiry);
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

function setupSignature(interaction, action, expiry) {
  return signature('setup', interaction.guildId, interaction.user.id, channelOf(interaction), action, expiry);
}

function setupId(interaction, action) {
  const expiry = (Math.floor(Date.now() / 1000) + 600).toString(36);
  return `${SETUP_PREFIX}${action}:${expiry}:${setupSignature(interaction, action, expiry)}`;
}

function setupAction(interaction) {
  const match = SETUP_CONTROL.exec(interaction.customId);
  if (!match || !interaction.guild || interaction.guildId !== interaction.guild.id || !channelOf(interaction)
      || !interaction.message?.author?.id || interaction.message.author.id !== interaction.client.user?.id) return null;
  const [, action, expiry, signed] = match;
  if (Number.parseInt(expiry, 36) <= Math.floor(Date.now() / 1000)) return null;
  if (!timingSafeEqual(Buffer.from(signed), Buffer.from(setupSignature(interaction, action, expiry)))) return null;
  return action;
}

async function setupView(store, interaction, ctx, t, notice = '') {
  const { settings } = ctx;
  const games = settings ? await store.listGames(ctx, { manage: true }) : [];
  let nextStep = t('The member panel is active.', 'A játékospanel aktív.');
  if (!settings) nextStep = t('Choose a category for the voice rooms.', 'Válaszd ki a hangcsatornák kategóriáját.');
  else if (!games.length) nextStep = t('Add a game and select its player role.', 'Adj hozzá egy játékot, és válaszd ki a játékosrangját.');
  else if (!settings.panel_message_id) nextStep = t('Choose a text channel to publish the member panel.', 'Válassz szöveges csatornát a játékospanel kihelyezéséhez.');
  const missing = t('To be set', 'Beállításra vár');
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(t('Game voice setup', 'Játékos hangcsatornák beállítása'))
    .setDescription(nextStep)
    .addFields(
      { name: t('Category', 'Kategória'), value: settings?.category_id ? `<#${settings.category_id}>` : missing, inline: true },
      { name: t('Manager role', 'Kezelői rang'), value: settings?.admin_role_id ? `<@&${settings.admin_role_id}>` : t('Optional', 'Opcionális'), inline: true },
      { name: t('Games', 'Játékok'), value: games.length ? `${games.length} · ${games.slice(0, 3).map(game => escapeMarkdown(game.name)).join(', ')}${games.length > 3 ? '…' : ''}` : missing, inline: true },
      { name: t('Member panel', 'Játékospanel'), value: settings?.panel_message_id ? `[${t('Open panel', 'Panel megnyitása')}](https://discord.com/channels/${interaction.guildId}/${settings.panel_channel_id}/${settings.panel_message_id})` : missing, inline: true }
    );
  const rows = [];
  if (ctx.canSetup) {
    rows.push(new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(setupId(interaction, 'category'))
      .setPlaceholder(t('Choose a voice category', 'Hangcsatornák kategóriájának kiválasztása')).addChannelTypes(ChannelType.GuildCategory)));
    if (settings) rows.push(new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(setupId(interaction, 'admin'))
      .setPlaceholder(t('Choose a manager role (optional)', 'Kezelői rang kiválasztása (opcionális)'))));
  }
  if (settings) {
    const buttons = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(setupId(interaction, 'add'))
      .setLabel(t('Add game', 'Játék hozzáadása')).setStyle(ButtonStyle.Primary));
    if (ctx.canSetup && settings.admin_role_id) buttons.addComponents(new ButtonBuilder().setCustomId(setupId(interaction, 'clear'))
      .setLabel(t('Remove manager role', 'Kezelői rang levétele')).setStyle(ButtonStyle.Secondary));
    rows.push(buttons);
  }
  if (games.length) {
    rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(setupId(interaction, 'edit'))
      .setPlaceholder(t('Edit a saved game', 'Mentett játék szerkesztése'))
      .addOptions(games.slice(0, 25).map(game => ({ label: game.name.slice(0, 100), value: String(game.id) })))));
  }
  if (games.length) rows.push(new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(setupId(interaction, 'panel'))
    .setPlaceholder(t('Publish the panel in…', 'Panel kihelyezése ide…')).addChannelTypes(ChannelType.GuildText)));
  return { content: notice, embeds: [embed], components: rows, allowedMentions: { parse: [] } };
}

function roleLabel(name) {
  return String(name).normalize('NFKC').toLowerCase().replace(/^[^\p{L}\p{N}]+/u, '').trim();
}

function resolveRoleInput(input, roles, guildId) {
  const values = String(input || '').trim().split(/[,;\n]+|\s+(?=<@&\d+>)/u).map(value => value.trim()).filter(Boolean);
  if (!values.length || values.length > 10) throw new Error('Adj meg 1–10 rangot, vesszővel elválasztva.');
  const available = [...roles.values()].filter(role => role.id !== guildId && !role.managed);
  const ids = [];
  for (const value of values) {
    const id = /^(?:<@&(\d{16,22})>|(\d{16,22}))$/.exec(value);
    const plain = value.replace(/^@/, '').trim();
    let matches = id ? available.filter(role => role.id === (id[1] || id[2])) :
      available.filter(role => role.name.normalize('NFKC').toLowerCase() === plain.normalize('NFKC').toLowerCase());
    if (!matches.length && !id && roleLabel(plain)) matches = available.filter(role => roleLabel(role.name) === roleLabel(plain));
    if (matches.length !== 1) throw new Error((matches.length ? 'Több rang is egyezik: ' : 'Nem található rang: ') + value.slice(0, 100) + '. Használj pontos rangnevet vagy rang-ID-t.');
    if (!ids.includes(matches[0].id)) ids.push(matches[0].id);
  }
  return ids;
}

function bulkDraftPayload(interaction, draft) {
  const suffix = draft.id + '-' + draft.version.toString(36);
  const menu = new RoleSelectMenuBuilder().setCustomId(setupId(interaction, 'bulkselect-' + suffix))
    .setPlaceholder('Válassz legfeljebb 10 játékosrangot').setMinValues(0).setMaxValues(10);
  if (draft.roleIds.length) menu.setDefaultRoles(draft.roleIds);
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(setupId(interaction, 'bulksave-' + suffix))
      .setLabel('Rangok mentése').setStyle(ButtonStyle.Success).setDisabled(!draft.roleIds.length),
    new ButtonBuilder().setCustomId(setupId(interaction, 'bulkcancel-' + suffix))
      .setLabel('Mégse').setStyle(ButtonStyle.Secondary)
  );
  return {
    content: '**Játékosrangok beállítása**\nKategória: <#' + draft.categoryId + '>' + (draft.panelChannelId ? '\nPanel: <#' + draft.panelChannelId + '>' : '') + '\n\n' +
      (draft.roleIds.length ? '**Kiválasztott rangok (' + draft.roleIds.length + '/10):**\n' + draft.roleIds.map(id => '• <@&' + id + '>').join('\n') : 'Még nincs kiválasztott rang.') +
      '\n\nA választás még nincs mentve. A rangokat a **Rangok mentése** gombbal véglegesítheted. A VC-k csak a játékospanel használatakor, egyesével jönnek létre.',
    components: [new ActionRowBuilder().addComponents(menu), buttons], allowedMentions: { parse: [] }
  };
}

function bulkRolePicker(interaction, categoryId, roleIds = [], panelChannelId = null) {
  const now = Date.now();
  for (const [id, draft] of bulkDrafts) if (draft.expiresAt <= now) bulkDrafts.delete(id);
  // Limit abandoned drafts without changing any saved server settings.
  while (bulkDrafts.size >= 1000) bulkDrafts.delete(bulkDrafts.keys().next().value);
  const draft = { id: randomBytes(8).toString('hex'), version: 0, categoryId, roleIds: [...roleIds], panelChannelId,
    guildId: interaction.guildId, userId: interaction.user.id, channelId: channelOf(interaction),
    messageId: null, expiresAt: now + BULK_DRAFT_MS };
  bulkDrafts.set(draft.id, draft);
  return bulkDraftPayload(interaction, draft);
}

async function handleBulkDraft(store, interaction, action, t, message) {
  const [kind, id, revision] = action.split('-');
  const draft = store.loadDraft ? await store.loadDraft(id) : bulkDrafts.get(id);
  if (interaction.guildId !== GAMING_COMMUNITY_ID || !draft || draft.expiresAt <= Date.now() ||
      draft.guildId !== interaction.guildId || draft.userId !== interaction.user.id ||
      draft.channelId !== channelOf(interaction) || (draft.messageId && draft.messageId !== interaction.message?.id) ||
      draft.version.toString(36) !== revision || draft.busy) {
    return interaction.reply(message('Ez a választás lejárt vagy már módosult. Használd az aktuális menüt, vagy nyisd meg újra a /jatekvc letrehozas parancsot.'));
  }
  if (!interaction.message?.id) return interaction.reply(message('Nyisd meg újra a /jatekvc letrehozas parancsot.'));
  draft.messageId = interaction.message.id;
  if (kind === 'bulkselect' && interaction.isRoleSelectMenu()) {
    const ids = [...new Set(interaction.values || [])];
    if (ids.length > 10 || ids.some(roleId => !/^\d{16,22}$/.test(roleId) || roleId === interaction.guildId)) {
      return interaction.reply(message('Legfeljebb 10 normál rangot válassz. Az @everyone nem használható.'));
    }
    const previousVersion = draft.version;
    draft.roleIds = ids;
    draft.version++;
    if (store.advanceDraft && !await store.advanceDraft(draft, previousVersion)) return interaction.reply(message('A kiválasztás már megváltozott. Használd az aktuális menüt.'));
    return interaction.update(bulkDraftPayload(interaction, draft));
  }
  if (kind === 'bulkcancel' && interaction.isButton()) {
    draft.busy = true;
    if (store.advanceDraft && !await store.advanceDraft(draft, draft.version)) return interaction.reply(message('A kiválasztás már megváltozott.'));
    if (store.deleteDraft) await store.deleteDraft(id);
    bulkDrafts.delete(id);
    return interaction.update({ content: 'A rangok kiválasztása megszakítva. Semmit nem mentettem.', components: [], allowedMentions: { parse: [] } });
  }
  if (kind !== 'bulksave' || !interaction.isButton() || !draft.roleIds.length) {
    return interaction.reply(message('Előbb válassz ki legalább egy rangot.'));
  }
  draft.busy = true;
  await interaction.deferUpdate();
  try {
    if (store.advanceDraft && !await store.advanceDraft(draft, draft.version)) return interaction.followUp(message('A kiválasztás már megváltozott vagy mentés alatt áll.'));
    await commandAccess(interaction);
    const ctx = await store.context(interaction.guild, interaction.user.id);
    if (!ctx.canSetup) {
      if (store.deleteDraft) await store.deleteDraft(id);
      bulkDrafts.delete(id);
      return await interaction.editReply({ content: 'Ehhez szervertulajdonosi vagy adminisztrátori jogosultság szükséges.', components: [] });
    }
    await interaction.editReply({ content: 'A kiválasztott rangok mentése folyamatban van…', components: [] });
    if (draft.panelChannelId) await store.validatePanelTarget(ctx, { id: draft.panelChannelId });
    const results = await store.provisionRolePairs(ctx, { categoryId: draft.categoryId, roleIds: [...draft.roleIds] });
    const lines = results.map(result => result.error
      ? '⚠️ <@&' + result.roleId + '> — ' + result.error
      : '✅ <@&' + result.roleId + '> — Panelről létrehozható');
    const success = results.filter(result => !result.error).length;
    let panelNote = '';
    if (draft.panelChannelId && success === results.length) {
      try {
        const panel = await publishGamePanel(store, ctx, { id: draft.panelChannelId }, t);
        panelNote = '\n\n✅ Játékospanel kihelyezve: <#' + draft.panelChannelId + '> ' + (panel.url || '');
      } catch (error) {
        panelNote = '\n\n⚠️ A rangok mentve, de a panel kihelyezése sikertelen: ' + gameVoiceError(error, t) + ' Használd a /jatekvc panel parancsot.';
      }
    } else if (draft.panelChannelId) panelNote = '\n\n⚠️ A panel nem került ki, mert nem sikerült minden rangot menteni.';
    if (store.deleteDraft) await store.deleteDraft(id);
    bulkDrafts.delete(id);
    return await interaction.editReply({ content: '**Játékos VC-k: ' + success + '/' + results.length + ' rang mentve**\n' + lines.join('\n') + panelNote, components: [], allowedMentions: { parse: [] } });
  } catch (error) {
    bulkDrafts.delete(id);
    if (store.deleteDraft) await store.deleteDraft(id).catch(() => null);
    if (!error.status) await recordError(error, { command: 'game_voice_role_pairs', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
    return interaction.editReply({ content: gameVoiceError(error, t), components: [], allowedMentions: { parse: [] } });
  }
}

function newGameModal(interaction, t, game = null) {
  const name = new TextInputBuilder().setCustomId('name').setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(80).setRequired(true);
  const role = new RoleSelectMenuBuilder().setCustomId('role').setRequired(true).setMinValues(1).setMaxValues(1);
  const first = new TextInputBuilder().setCustomId('first').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(false);
  const second = new TextInputBuilder().setCustomId('second').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(false);
  if (game) {
    name.setValue(game.name);
    role.setDefaultRoles(game.role_id);
    if (game.first_name !== `${game.name} 1`) first.setValue(game.first_name);
    if (game.second_name !== `${game.name} 2`) second.setValue(game.second_name);
  }
  return new ModalBuilder()
    .setTitle(game ? t('Edit a game', 'Játék szerkesztése') : t('Add a game', 'Játék hozzáadása'))
    .setCustomId(setupId(interaction, game ? `save-${game.id}` : 'save'))
    .addLabelComponents(
      new LabelBuilder().setLabel(t('Game name', 'Játék neve')).setTextInputComponent(name),
      new LabelBuilder().setLabel(t('Player role', 'Játékosrang')).setRoleSelectMenuComponent(role),
      new LabelBuilder().setLabel(t('First voice room (optional)', 'Első hangcsatorna (opcionális)'))
        .setDescription(t('Leave empty to use the game name + 1.', 'Üresen a játék neve + 1 lesz.')).setTextInputComponent(first),
      new LabelBuilder().setLabel(t('Second voice room (optional)', 'Második hangcsatorna (opcionális)'))
        .setDescription(t('Leave empty to use the game name + 2.', 'Üresen a játék neve + 2 lesz.')).setTextInputComponent(second)
    );
}

function commandAccess(interaction) {
  return require('./platform-moderation').commandAccess({
    guild: interaction.guild, guildId: interaction.guildId, user: interaction.user, commandName: COMMAND
  });
}

function gameVoiceError(error, t) {
  return error.status ? t(error.message, error.hungarian || error.message)
    : t('The game voice rooms are temporarily unavailable.', 'A játékos hangcsatornák átmenetileg nem érhetők el.');
}

async function handleSetup(store, interaction, t) {
  const action = setupAction(interaction);
  const message = content => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const selected = interaction.values?.length === 1 ? interaction.values[0] : null;
  if (action?.startsWith('bulk')) return handleBulkDraft(store, interaction, action, t, message);
  if (action === 'add' && interaction.isButton()) return interaction.showModal(newGameModal(interaction, t));
  if (action === 'edit' && interaction.isStringSelectMenu() && GAME_ID.test(selected || '')) {
    // A modal must be the initial response; keep this lookup short.
    try {
      await commandAccess(interaction);
      const ctx = await store.context(interaction.guild, interaction.user.id);
      const games = await store.listGames(ctx, { manage: true });
      const game = games.find(item => String(item.id) === selected);
      if (!game) return interaction.reply(message(t('This game no longer exists.', 'Ez a játék már nem létezik.')));
      return await interaction.showModal(newGameModal(interaction, t, game));
    } catch (error) {
      return interaction.reply(message(gameVoiceError(error, t)));
    }
  }
  const editingId = action?.startsWith('save-') ? action.slice(5) : null;
  const save = (action === 'save' || GAME_ID.test(editingId || '')) && interaction.isModalSubmit() && interaction.isFromMessage();
  const category = action === 'category' && interaction.isChannelSelectMenu() && selected;
  const panel = action === 'panel' && interaction.isChannelSelectMenu() && selected;
  const admin = action === 'admin' && interaction.isRoleSelectMenu() && selected;
  const clear = action === 'clear' && interaction.isButton();
  if (!(save || category || panel || admin || clear)) {
    return interaction.reply(message(t('Open a fresh setup with `/jatekvc beallitas`.', 'Nyiss új beállítást a `/jatekvc beallitas` paranccsal.')));
  }
  await interaction.deferUpdate();
  try {
    await commandAccess(interaction);
    const ctx = await store.context(interaction.guild, interaction.user.id);
    let notice;
    if (category || admin || clear) {
      ctx.settings = await store.configure(ctx, { categoryId: category || undefined, adminRoleId: admin || (clear ? null : undefined) });
      notice = t('Settings saved.', 'A beállítások mentve.');
    } else if (save) {
      const name = interaction.fields.getTextInputValue('name');
      const roleId = interaction.fields.getSelectedRoles('role', true).firstKey();
      const firstName = interaction.fields.getTextInputValue('first').trim() || `${name.trim()} 1`;
      const secondName = interaction.fields.getTextInputValue('second').trim() || `${name.trim()} 2`;
      const game = await store.saveGame(ctx, { id: editingId, name, roleId, firstName, secondName, createOnly: !editingId });
      notice = editingId
        ? t(`Updated **${escapeMarkdown(game.name)}**.`, `**${escapeMarkdown(game.name)}** módosítva.`)
        : t(`Added **${escapeMarkdown(game.name)}**.`, `**${escapeMarkdown(game.name)}** hozzáadva.`);
    } else {
      const posted = await publishGamePanel(store, ctx, { id: panel }, t);
      ctx.settings = { ...ctx.settings, panel_channel_id: panel, panel_message_id: posted.id };
      notice = t(`Panel published in <#${panel}>.`, `A panel megjelent itt: <#${panel}>.`);
    }
    return await interaction.editReply(await setupView(store, interaction, ctx, t, notice));
  } catch (error) {
    if (!error.status) await recordError(error, { command: 'game_voice_setup', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
    return interaction.followUp(message(gameVoiceError(error, t)));
  }
}

async function publishGamePanel(store, ctx, channel, t) {
  return store.publishPanel(ctx, channel, panelPayload(t, ctx.guild.id === GAMING_COMMUNITY_ID, require('./config').getGuildConfig(ctx.guild.id).branding));
}

async function handlePublicChoice(store, interaction) {
  // Acknowledge the public menu without creating a reply or changing it for other players.
  await interaction.deferUpdate();
  try {
    if (interaction.guildId !== GAMING_COMMUNITY_ID || !interaction.guild ||
        interaction.guild.id !== interaction.guildId ||
        interaction.message?.author?.id !== interaction.client.user?.id) return;
    const channelId = channelOf(interaction);
    const messageId = interaction.message?.id;
    const gameId = interaction.values?.[0];
    if (!channelId || !messageId || interaction.values?.length !== 1 || !GAME_ID.test(gameId || '')) return;
    await commandAccess(interaction);
    const ctx = await store.context(interaction.guild, interaction.user.id);
    // The visible public options are not authorization: check the member's current roles every time.
    const games = await store.getPanelGameContext(ctx, { channelId, messageId });
    if (!games.some(game => String(game.id) === gameId)) return;
    await store.openGame(ctx, gameId);
  } catch (error) {
    // Keep player interactions silent, but retain server-side diagnostics.
    if (!error.status || error.status >= 500) await recordError(error, { command: 'game_voice_public_choose', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
  }
}

async function handlePersonalChoice(store, interaction, t) {
  const opening = interaction.isButton();
  if (opening) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  else {
    // Never delete a shared message. Only a personal ephemeral picker can be consumed.
    if (!interaction.message?.flags?.has(MessageFlags.Ephemeral)) { await interaction.deferUpdate(); return; }
    await interaction.deferUpdate();
  }
  let keepPicker = false;
  try {
    if (interaction.guildId !== GAMING_COMMUNITY_ID || !interaction.guild ||
        interaction.guild.id !== interaction.guildId ||
        interaction.message?.author?.id !== interaction.client.user?.id) return;
    await commandAccess(interaction);
    const ctx = await store.context(interaction.guild, interaction.user.id);
    const panel = opening ? { channelId: channelOf(interaction), messageId: interaction.message?.id } : parsePicker(interaction);
    if (!panel?.channelId || !panel.messageId) return;
    const games = await store.getPanelGameContext(ctx, panel);
    if (!games.length) return;
    if (opening) {
      // Only a private selector, without text, embed, or operation-feedback message.
      const picker = gameMenu(interaction, panel.channelId, panel.messageId, games, t);
      await interaction.editReply({ content: null, embeds: [], components: picker.components, allowedMentions: { parse: [] } });
      keepPicker = true;
      return;
    }
    const gameId = interaction.values?.[0];
    if (interaction.values?.length !== 1 || !GAME_ID.test(gameId || '') || !games.some(game => String(game.id) === gameId)) return;
    await store.openGame(ctx, gameId);
  } catch (error) {
    if (!error.status || error.status >= 500) await recordError(error, { command: 'game_voice_personal_choose', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
  } finally {
    if (!keepPicker) await interaction.deleteReply().catch(() => null);
  }
}

async function handleInteraction(interaction) {
  const store = require('./game-voice');
  const locale = localeFor(interaction.guildId);
  const t = (en, hu) => locale === 'en' ? en : hu;
  const autocomplete = interaction.isAutocomplete();
  if (String(interaction.customId || '').startsWith(SETUP_PREFIX)) return handleSetup(store, interaction, t);
  if (interaction.guildId === GAMING_COMMUNITY_ID && ((interaction.customId === CHOOSE && interaction.isButton()) || (PICKER.test(String(interaction.customId || '')) && interaction.isStringSelectMenu()))) return handlePersonalChoice(store, interaction, t);
  if (interaction.guildId === GAMING_COMMUNITY_ID && interaction.customId === PUBLIC_CHOOSE && interaction.isStringSelectMenu()) return handlePublicChoice(store, interaction);
  if (!autocomplete) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reply = (content, components) => interaction.editReply({ content, components, allowedMentions: { parse: [] } });
  try {
    if (!interaction.guild || interaction.guildId !== interaction.guild.id) {
      return autocomplete ? interaction.respond([]) : reply(t('Use this feature inside a Discord server.', 'A funkciót Discord-szerveren belül használhatod.'));
    }
    await commandAccess(interaction);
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
      if (interaction.guildId === GAMING_COMMUNITY_ID) {
        // Discord still requires an acknowledgement; remove the private response instead of posting success messages.
        await interaction.deleteReply().catch(() => null);
        return;
      }
      return reply(t(`**${escapeMarkdown(game.name)}** · Your two voice rooms are ready.`, `**${escapeMarkdown(game.name)}** · A két hangcsatorna elérhető.`),
        [voiceRoomLinks(interaction.guildId, channels, t)]);
    }
    if (!interaction.isChatInputCommand()) return reply(t('Open the current game panel.', 'Nyisd meg az aktuális játékpanelt.'));
    const options = interaction.options;
    switch (options.getSubcommand()) {
      case 'letrehozas': {
        if (interaction.guildId !== GAMING_COMMUNITY_ID || !ctx.canSetup) return reply('Ez a funkció csak a Gaming Community szerver adminisztrátorainak elérhető.');
        const category = options.getChannel('kategoria', true);
        const panelChannel = options.getChannel('csatorna', true);
        let roleIds;
        try { roleIds = resolveRoleInput(options.getString('rangok', true), await interaction.guild.roles.fetch(), interaction.guildId); }
        catch (error) { return reply(error.message); }
        const payload = bulkRolePicker(interaction, category.id, roleIds, panelChannel.id);
        const draftId = SETUP_CONTROL.exec(payload.components[0].components[0].data.custom_id)?.[1]?.split('-')[1];
        const draft = bulkDrafts.get(draftId);
        if (!draft) throw Error('Game voice setup draft missing');
        await store.saveDraft(draft);
        bulkDrafts.delete(draftId);
        return interaction.editReply(payload);
      }
      case 'beallitas': {
        const category = options.getChannel('kategoria');
        const admin = options.getRole('admin');
        const clearAdmin = options.getBoolean('admin_torles');
        if (!category && !admin && !clearAdmin) {
          if (!ctx.manages) return reply(t('You need the configured game voice manager role.', 'A beállításhoz a kijelölt kezelői rang kell.'));
          return interaction.editReply(await setupView(store, interaction, ctx, t));
        }
        if (admin && clearAdmin) return reply(t('Choose an administrator role or remove the current role in this command.', 'A parancsban válassz kezelői rangot, vagy kérd a jelenlegi rang visszavonását.'));
        await store.configure(ctx, { categoryId: category?.id, adminRoleId: clearAdmin ? null : admin?.id });
        return reply(category
          ? t(`Game category saved at <#${category.id}>.`, `A játékok kategóriája mentve itt: <#${category.id}>.`)
          : t('Manager role saved.', 'A kezelői rang beállítása mentve.'));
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
        const message = await publishGamePanel(store, ctx, channel, t);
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
    return reply(gameVoiceError(error, t));
  }
}

module.exports = { COMMAND, PREFIX, buildCommand, syncGuildCommand, handleInteraction, panelPayload, newGameModal, setupView, bulkRolePicker, handleSetup, resolveRoleInput, handlePublicChoice, publishGamePanel, handlePersonalChoice };
