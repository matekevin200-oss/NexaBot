'use strict';

const {
  ActionRowBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags
} = require('discord.js');
const { getGuildConfig, isBotOwner } = require('./config');
const { recordAudit } = require('./telemetry');

const PANEL_FOOTER = 'NEXA_SERVER_UPDATE_PANEL_V1';
const TYPES = Object.freeze({
  feature: { label: 'Új funkció', emoji: '✨', color: 0x7c5cff },
  improvement: { label: 'Fejlesztés', emoji: '🚀', color: 0x4388e8 },
  fix: { label: 'Hibajavítás', emoji: '🛠️', color: 0x36a979 },
  maintenance: { label: 'Karbantartás', emoji: '🔧', color: 0xe7a93e },
  notice: { label: 'Fontos közlemény', emoji: '📢', color: 0x607080 }
});

function canManage(interaction) {
  return Boolean(interaction.guild && (interaction.guild.ownerId === interaction.user.id || isBotOwner(interaction.user.id) || interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)));
}

function buildCommand() {
  const command = new SlashCommandBuilder()
    .setName('nexa-frissites')
    .setDescription('Igényes szerverfrissítés-közlemény közzététele vagy panel létrehozása.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub
      .setName('panel')
      .setDescription('Frissítésközlemény-panel telepítése egy csatornába.')
      .addChannelOption((option) => option.setName('csatorna').setDescription('A panel helye; alapból a bejelentési csatorna.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((sub) => sub
      .setName('kozlemeny')
      .setDescription('Új, formázott frissítés közzététele.')
      .addStringOption((option) => option.setName('cim').setDescription('A frissítés rövid címe.').setMaxLength(100).setRequired(true))
      .addStringOption((option) => option.setName('reszletek').setDescription('A változások leírása.').setMaxLength(3000).setRequired(true))
      .addStringOption((option) => option.setName('tipus').setDescription('Közlemény típusa.').addChoices(...Object.entries(TYPES).map(([value, item]) => ({ name: `${item.emoji} ${item.label}`, value }))))
      .addStringOption((option) => option.setName('verzio').setDescription('Opcionális verziószám, például 2.4.0.').setMaxLength(40))
      .addStringOption((option) => option.setName('kep').setDescription('Opcionális közvetlen HTTPS képlink.').setMaxLength(500))
      .addChannelOption((option) => option.setName('csatorna').setDescription('Közzétételi csatorna; alapból a beállított bejelentési csatorna.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)));
  return command;
}

function parseImageUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function panelPayload(guild) {
  const config = getGuildConfig(guild.id);
  const color = Number.parseInt(String(config.branding?.accent || '#7c5cff').slice(1), 16) || 0x7c5cff;
  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: `${guild.name} • KÖZLEMÉNYEK`, ...(guild.iconURL() ? { iconURL: guild.iconURL() } : {}) })
    .setTitle('✨ Frissítési központ')
    .setDescription('A szerver változásait egységes, könnyen átlátható közleményként teheted közzé.')
    .addFields(
      { name: 'Új funkciók', value: 'Mutasd be az új lehetőségeket.', inline: true },
      { name: 'Fejlesztések', value: 'Írd le, mi változott vagy lett jobb.', inline: true },
      { name: 'Hibajavítások', value: 'Tájékoztass az elhárított hibákról.', inline: true }
    )
    .setFooter({ text: PANEL_FOOTER });
  const row = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('nexa_update:type')
      .setPlaceholder('Válaszd ki a közlemény típusát')
      .addOptions(Object.entries(TYPES).map(([value, item]) => ({ label: item.label, value, emoji: item.emoji })))
  );
  return { embeds: [embed], components: [row] };
}

async function upsertPanel(channel, botId) {
  if (!channel?.isTextBased?.() || !channel.messages?.fetch) throw new Error('Válassz elérhető szöveges csatornát.');
  const messages = await channel.messages.fetch({ limit: 50 });
  const existing = messages.find((message) => message.author.id === botId && message.embeds.some((embed) => embed.footer?.text === PANEL_FOOTER));
  const payload = { ...panelPayload(channel.guild), allowedMentions: { parse: [] } };
  if (existing) {
    await existing.edit(payload);
    return { created: false, messageId: existing.id };
  }
  const message = await channel.send(payload);
  return { created: true, messageId: message.id };
}

function composeModal(type) {
  const details = TYPES[type];
  if (!details) throw new Error('Érvénytelen közleménytípus.');
  const input = (id, label, style, maxLength, placeholder, required) => new TextInputBuilder()
    .setCustomId(id).setLabel(label).setStyle(style).setMaxLength(maxLength).setPlaceholder(placeholder).setRequired(required);
  return new ModalBuilder()
    .setCustomId(`nexa_update:compose:${type}`)
    .setTitle(`${details.emoji} ${details.label}`.slice(0, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(input('title', 'Frissítés címe', TextInputStyle.Short, 100, 'Például: Megújult a szerver weboldala', true)),
      new ActionRowBuilder().addComponents(input('body', 'Mi változott? Részletes leírás', TextInputStyle.Paragraph, 3000, 'Foglaljad össze röviden és érthetően a változásokat.', true)),
      new ActionRowBuilder().addComponents(input('version', 'Verzió (opcionális)', TextInputStyle.Short, 40, 'Például: 2.4.0', false)),
      new ActionRowBuilder().addComponents(input('image', 'Kép közvetlen HTTPS-linkje (opcionális)', TextInputStyle.Short, 500, 'https://…/kep.png', false))
    );
}

function updateEmbed(guild, type, title, body, version, image) {
  const style = TYPES[type] || TYPES.notice;
  const config = getGuildConfig(guild.id);
  const accent = Number.parseInt(String(config.branding?.accent || '').slice(1), 16);
  const embed = new EmbedBuilder()
    .setColor(style.color || accent || 0x7c5cff)
    .setAuthor({ name: `${guild.name} • SZERVERFRISSÍTÉS`, ...(guild.iconURL() ? { iconURL: guild.iconURL() } : {}) })
    .setTitle(`${style.emoji} ${title}`.slice(0, 256))
    .setDescription(body.slice(0, 4096))
    .addFields({ name: 'Frissítés típusa', value: `${style.emoji} ${style.label}`, inline: true })
    .setTimestamp(new Date())
    .setFooter({ text: version ? `NEXA • ${version}` : 'NEXA • Hivatalos szerverközlemény' });
  const imageUrl = parseImageUrl(image);
  if (imageUrl) embed.setImage(imageUrl);
  return embed;
}

async function resolvePublishChannel(interaction, selected = null) {
  const channelId = getGuildConfig(interaction.guildId).channels.announcements;
  const channel = selected || (channelId ? await interaction.guild.channels.fetch(channelId).catch(() => null) : null) || interaction.channel;
  const permissions = channel?.permissionsFor(interaction.guild.members.me);
  if (!channel?.isTextBased?.() || !permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    throw new Error('A közzétételi csatorna nem érhető el, vagy a NEXA-nak hiányzik a küldési / embed jogosultsága.');
  }
  return channel;
}

async function publish(interaction, type, title, body, version = '', image = '', selectedChannel = null) {
  const channel = await resolvePublishChannel(interaction, selectedChannel);
  await channel.send({ embeds: [updateEmbed(interaction.guild, type, title, body, version, image)], allowedMentions: { parse: [] } });
  await recordAudit('server_update_announcement', {
    actorId: interaction.user.id,
    guildId: interaction.guildId,
    metadata: { channelId: channel.id, type, title: title.slice(0, 100), version: version.slice(0, 40), hasImage: Boolean(parseImageUrl(image)) }
  }).catch(() => null);
  return channel;
}

async function handleCommand(interaction) {
  if (!canManage(interaction)) return interaction.reply({ content: '⛔ A frissítési közleményeket a szerver tulajdonosa vagy Manage Server jogosultságú tag kezelheti.', flags: MessageFlags.Ephemeral });
  if (interaction.options.getSubcommand() === 'panel') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const chosen = interaction.options.getChannel('csatorna');
    const channel = await resolvePublishChannel(interaction, chosen);
    const result = await upsertPanel(channel, interaction.client.user.id);
    return interaction.editReply(`✅ A frissítési panel ${result.created ? 'létrejött' : 'frissült'} itt: ${channel}`);
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const channel = await publish(
    interaction,
    interaction.options.getString('tipus') || 'notice',
    interaction.options.getString('cim', true).trim(),
    interaction.options.getString('reszletek', true).trim(),
    interaction.options.getString('verzio') || '',
    interaction.options.getString('kep') || '',
    interaction.options.getChannel('csatorna')
  );
  return interaction.editReply(`✅ A frissítési közlemény közzétéve: ${channel}`);
}

async function handleComponent(interaction) {
  if (!canManage(interaction)) return interaction.reply({ content: '⛔ Ehhez a panelhez Manage Server jogosultság szükséges.', flags: MessageFlags.Ephemeral });
  if (interaction.isStringSelectMenu() && interaction.customId === 'nexa_update:type') {
    return interaction.showModal(composeModal(interaction.values[0]));
  }
  if (interaction.isModalSubmit() && interaction.customId.startsWith('nexa_update:compose:')) {
    const type = interaction.customId.split(':')[2];
    const title = interaction.fields.getTextInputValue('title').trim();
    const body = interaction.fields.getTextInputValue('body').trim();
    const version = interaction.fields.getTextInputValue('version').trim();
    const image = interaction.fields.getTextInputValue('image').trim();
    if (image && !parseImageUrl(image)) return interaction.reply({ content: 'A képlinknek érvényes HTTPS-címnek kell lennie.', flags: MessageFlags.Ephemeral });
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = await publish(interaction, type, title, body, version, image, interaction.channel);
    return interaction.editReply(`✅ A közlemény elkészült és megjelent itt: ${channel}`);
  }
  return null;
}

module.exports = { PANEL_FOOTER, TYPES, buildCommand, canManage, panelPayload, upsertPanel, composeModal, updateEmbed, resolvePublishChannel, publish, handleCommand, handleComponent };
