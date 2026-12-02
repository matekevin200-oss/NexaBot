'use strict';

const {
  ActionRowBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');
const { SUPPORT_GUILD_ID } = require('./constants');
const { dbQuery, getGuildConfig, isBotOwner } = require('./config');
const { recordAudit } = require('./telemetry');

const PANEL_FOOTER = 'NEXA_STATUS_BROADCAST_PANEL_V1';
const STATUS_OPTIONS = Object.freeze({
  operational: { label: 'Működik', emoji: '✅', color: 0x35b779, title: 'A NEXA szolgáltatásai működnek' },
  partial: { label: 'Részleges hiba', emoji: '⚠️', color: 0xf0ad4e, title: 'Részleges szolgáltatáskiesés' },
  outage: { label: 'Nem működik', emoji: '🔴', color: 0xe34b5f, title: 'Szolgáltatáskiesés' },
  maintenance: { label: 'Frissítés / karbantartás', emoji: '🛠️', color: 0x5577dd, title: 'Frissítés és karbantartás' },
  resolved: { label: 'Frissítés kész, működik', emoji: '✅', color: 0x35b779, title: 'A frissítés befejeződött' }
});

async function ensureSchema() {
  await dbQuery(`CREATE TABLE IF NOT EXISTS nexabot_support_status_broadcasts (
    id BIGSERIAL PRIMARY KEY,
    actor_id TEXT NOT NULL,
    status_key TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    sent_count INTEGER NOT NULL DEFAULT 0,
    skipped JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
}

function statusPanel() {
  const embed = new EmbedBuilder()
    .setColor(0x7c5cff)
    .setTitle('📡 NEXA • Globális állapotközlemény')
    .setDescription('Válassz állapotot, majd add meg a rövid címet és a közlemény szövegét. A bot az üzenetet az elérhető szerverek beállított közleménycsatornáiba küldi ki.')
    .addFields(
      { name: 'Célközönség', value: 'Minden olyan szerver, ahol a NEXA jelen van, és van biztonságosan azonosított közleménycsatorna.', inline: false },
      { name: 'Biztonság', value: 'Csak a bot tulajdonosa használhatja. Nincs automatikus @everyone ping; minden kihagyást és hibát jelent.', inline: false }
    )
    .setFooter({ text: PANEL_FOOTER });
  const select = new StringSelectMenuBuilder()
    .setCustomId('nexa_status:select')
    .setPlaceholder('Válassz szolgáltatási állapotot')
    .addOptions(Object.entries(STATUS_OPTIONS).map(([value, status]) => ({
      label: status.label,
      value,
      emoji: status.emoji,
      description: status.title.slice(0, 100)
    })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(select)] };
}

async function publishPanel(channel, botId) {
  if (!channel?.isTextBased?.() || !channel.messages?.fetch) throw new Error('Az Owner Center szöveges csatornája nem érhető el.');
  const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const existing = messages?.filter((message) => message.author.id === botId && message.embeds.some((embed) => embed.footer?.text === PANEL_FOOTER));
  if (existing?.size) {
    const newest = existing.first();
    await newest.edit({ ...statusPanel(), allowedMentions: { parse: [] } });
    for (const duplicate of existing.values()) if (duplicate.id !== newest.id) await duplicate.delete().catch(() => null);
    return { created: false, messageId: newest.id };
  }
  const message = await channel.send({ ...statusPanel(), allowedMentions: { parse: [] } });
  return { created: true, messageId: message.id };
}

function buildComposeModal(statusKey) {
  const status = STATUS_OPTIONS[statusKey];
  if (!status) throw new Error('Ismeretlen állapot.');
  const title = new TextInputBuilder().setCustomId('title').setLabel('Rövid cím').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true).setValue(status.title);
  const body = new TextInputBuilder().setCustomId('body').setLabel('Részletek / közlemény').setStyle(TextInputStyle.Paragraph).setMaxLength(3500).setRequired(true).setPlaceholder('Írd le, mi működik vagy milyen hiba/frissítés érinti a botot.');
  return new ModalBuilder()
    .setCustomId(`nexa_status:compose:${statusKey}`)
    .setTitle(`${status.emoji} ${status.label}`.slice(0, 45))
    .addComponents(new ActionRowBuilder().addComponents(title), new ActionRowBuilder().addComponents(body));
}

function findAnnouncementChannel(guild) {
  const config = getGuildConfig(guild.id);
  const candidates = [];
  const configuredId = String(config?.channels?.announcements || '').trim();
  if (configuredId) candidates.push(guild.channels.cache.get(configuredId));
  const safeName = /^(?:📢[-・]?|nexa[-_ ]?)?(?:announcements?|announcements?[-_ ]?(?:en|hu)|közlemények|koezlemenyek|system[-_ ]?status|nexa[-_ ]?status)$/iu;
  candidates.push(...guild.channels.cache.filter((channel) => safeName.test(channel.name || '')).values());
  const unique = [...new Map(candidates.filter(Boolean).map((channel) => [channel.id, channel])).values()];
  return unique.find((channel) => [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) && channel.viewable && channel.permissionsFor(guild.members.me)?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) || null;
}

async function broadcast(client, interaction, statusKey, title, body) {
  const status = STATUS_OPTIONS[statusKey];
  if (!status) throw new Error('Ismeretlen állapot.');
  await ensureSchema();
  const guilds = [...client.guilds.cache.values()];
  const skipped = [];
  let sentCount = 0;
  for (const guild of guilds) {
    const channel = findAnnouncementChannel(guild);
    if (!channel) {
      skipped.push({ guildId: guild.id, guildName: guild.name, reason: 'Nincs beállított vagy felismerhető közleménycsatorna, illetve nincs küldési jogosultság.' });
      continue;
    }
    const embed = new EmbedBuilder()
      .setColor(status.color)
      .setTitle(`${status.emoji} ${title}`.slice(0, 256))
      .setDescription(body.slice(0, 4096))
      .addFields({ name: 'Állapot', value: `${status.emoji} ${status.label}`, inline: true })
      .setTimestamp(new Date())
      .setFooter({ text: 'NEXA • Szolgáltatási közlemény' });
    try {
      await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
      sentCount += 1;
    } catch (error) {
      skipped.push({ guildId: guild.id, guildName: guild.name, reason: `Küldési hiba: ${String(error.message || error).slice(0, 180)}` });
    }
  }
  await dbQuery(
    `INSERT INTO nexabot_support_status_broadcasts(actor_id,status_key,title,body,sent_count,skipped)
     VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
    [interaction.user.id, statusKey, title, body, sentCount, JSON.stringify(skipped)]
  );
  await recordAudit('support_status_broadcast', {
    actorId: interaction.user.id,
    guildId: SUPPORT_GUILD_ID,
    metadata: { status: statusKey, sentCount, skippedCount: skipped.length, skippedGuildIds: skipped.map((entry) => entry.guildId) }
  });
  return { sentCount, skipped };
}

async function handleInteraction(interaction) {
  if (interaction.guildId !== SUPPORT_GUILD_ID || !isBotOwner(interaction.user.id)) {
    const reply = { content: '⛔ Ez a NEXA-tulajdonosi funkció kizárólag a Support szerveren, a bot tulajdonosának érhető el.', ephemeral: true };
    return interaction.replied || interaction.deferred ? interaction.followUp(reply) : interaction.reply(reply);
  }
  if (interaction.isStringSelectMenu() && interaction.customId === 'nexa_status:select') {
    return interaction.showModal(buildComposeModal(interaction.values[0]));
  }
  if (interaction.isModalSubmit() && interaction.customId.startsWith('nexa_status:compose:')) {
    const statusKey = interaction.customId.split(':')[2];
    const title = interaction.fields.getTextInputValue('title').trim();
    const body = interaction.fields.getTextInputValue('body').trim();
    if (!title || !body) return interaction.reply({ content: 'A cím és a közlemény szövege kötelező.', ephemeral: true });
    await interaction.deferReply({ ephemeral: true });
    const result = await broadcast(interaction.client, interaction, statusKey, title, body);
    const skippedLines = result.skipped.slice(0, 12).map((entry) => `• ${entry.guildName}: ${entry.reason}`);
    const more = result.skipped.length > 12 ? `\n…és még ${result.skipped.length - 12} kihagyott szerver.` : '';
    return interaction.editReply(`✅ Közlemény elküldve **${result.sentCount}** szerverre.\n⏭️ Kihagyva / hibás: **${result.skipped.length}**.${skippedLines.length ? `\n${skippedLines.join('\n')}${more}` : ''}`.slice(0, 1950));
  }
  return null;
}

module.exports = { PANEL_FOOTER, STATUS_OPTIONS, ensureSchema, statusPanel, publishPanel, findAnnouncementChannel, broadcast, handleInteraction };
