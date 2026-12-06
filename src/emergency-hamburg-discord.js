const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown
} = require('discord.js');
const { dashboardUrl } = require('./config');
const { localeFor } = require('./i18n');
const { recordAudit, recordError } = require('./telemetry');

const COMMAND = 'hamburg';
const ACTIONS = {
  start: ['Indítás', 'Start', 'inditas', 'Szolgálat indítása.', 'Start your duty.'],
  pause: ['Szünet', 'Pause', 'szunet', 'Szolgálat szüneteltetése.', 'Pause your duty.'],
  resume: ['Folytatás', 'Resume', 'folytatas', 'Szolgálat folytatása a szünet után.', 'Resume your duty after a break.'],
  end: ['Lezárás', 'End', 'lezaras', 'A saját szolgálat lezárása.', 'End your duty.']
};
const ID = /^[1-9]\d{0,17}$/;
const COMPONENT = /^eh:duty:(start|pause|resume|end):([1-9]\d{0,17})$/;
const PANEL_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

function buildCommand() {
  const command = new SlashCommandBuilder().setName(COMMAND)
    .setDescription('Emergency Hamburg factions and duty tracking.')
    .setDescriptionLocalization('hu', 'Emergency Hamburg-frakciók és szolgálatok kezelése.')
    .setContexts(InteractionContextType.Guild);
  const faction = (option, required) => option.setName('faction').setNameLocalization('hu', 'frakcio')
    .setDescription('Choose a faction').setDescriptionLocalization('hu', 'Válassz frakciót')
    .setRequired(required).setAutocomplete(true).setMaxLength(18);
  for (const [action, [, , huName, huDescription, enDescription]] of Object.entries(ACTIONS)) {
    command.addSubcommand(sub => {
      sub.setName(action).setNameLocalization('hu', huName)
        .setDescription(enDescription).setDescriptionLocalization('hu', huDescription);
      return action === 'start' ? sub.addStringOption(option => faction(option, false)) : sub;
    });
  }
  return command
    .addSubcommand(sub => sub.setName('status').setNameLocalization('hu', 'allapot')
      .setDescription('Show your current duty.').setDescriptionLocalization('hu', 'A saját aktuális szolgálat megtekintése.'))
    .addSubcommand(sub => sub.setName('observe').setNameLocalization('hu', 'megfigyeles')
      .setDescription('Open the shared roster observer for your staff account.')
      .setDescriptionLocalization('hu', 'Megnyitja a játékoslista megfigyelését a jogosult Discord-fiókodnak.')
      .addStringOption(option => faction(option, false)))
    .addSubcommand(sub => sub.setName('panel')
      .setDescription('Post the duty panel for a faction you manage.')
      .setDescriptionLocalization('hu', 'Szolgálatpanel közzététele az általad kezelt frakcióhoz.')
      .addStringOption(option => faction(option, true))
      .addChannelOption(option => option.setName('channel').setNameLocalization('hu', 'csatorna')
        .setDescription('Where to post. Defaults to this channel.').setDescriptionLocalization('hu', 'A célcsatorna. Alapból ez a csatorna.')
        .addChannelTypes(...PANEL_CHANNELS)))
    .addSubcommand(sub => sub.setName('link').setNameLocalization('hu', 'osszekapcsolas')
      .setDescription('Link your Roblox account by username or User ID.')
      .setDescriptionLocalization('hu', 'A saját Roblox-fiók összekapcsolása névvel vagy User ID-val.')
      .addStringOption(option => option.setName('account').setNameLocalization('hu', 'fiok')
        .setDescription('Roblox username or User ID').setDescriptionLocalization('hu', 'Roblox-felhasználónév vagy User ID')
        .setRequired(true).setMaxLength(20)))
    .addSubcommand(sub => sub.setName('verify').setNameLocalization('hu', 'ellenorzes')
      .setDescription('Verify your account after adding the code to your Roblox profile.')
      .setDescriptionLocalization('hu', 'Ellenőrizd a fiókot a Roblox-profilkód beillesztése után.'));
}

function duration(seconds, hu) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  return [hours && `${hours} ${hu ? 'óra' : 'h'}`, minutes && `${minutes} ${hu ? 'perc' : 'min'}`,
    (!hours && !minutes || total % 60 > 0) && `${total % 60} ${hu ? 'mp' : 's'}`].filter(Boolean).join(' ');
}

function dutyPanel(faction, guildId, hu) {
  const link = `${dashboardUrl(guildId).replace(/\/$/, '')}/emergency-hamburg`;
  const row = new ActionRowBuilder().addComponents(Object.entries(ACTIONS).map(([action, labels]) =>
    new ButtonBuilder().setCustomId(`eh:duty:${action}:${faction.id}`).setLabel(labels[hu ? 0 : 1])
      .setStyle(action === 'start' ? ButtonStyle.Primary : action === 'end' ? ButtonStyle.Danger : ButtonStyle.Secondary)));
  return {
    embeds: [new EmbedBuilder().setColor(0x7365ed).setTitle(`Emergency Hamburg · ${faction.name}`)
      .setDescription(hu ? 'A frakciótagok itt rögzíthetik a szolgálatukat.' : 'Faction members can record their duty here.')],
    components: [row, new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link)
      .setURL(link).setLabel(hu ? 'Szolgálati adatok' : 'Duty records'))],
    allowedMentions: { parse: [] }
  };
}

async function handleInteraction(interaction) {
  const roster = require('./emergency-hamburg');
  const duty = require('./emergency-hamburg-duty');
  const hu = localeFor(interaction.guildId) !== 'en';
  const t = (en, hg) => hu ? hg : en;
  const autocomplete = interaction.isAutocomplete();
  const component = interaction.isButton() && COMPONENT.exec(interaction.customId);
  const sub = component ? component[1] : interaction.options?.getSubcommand(false);
  if (!autocomplete) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reply = content => interaction.editReply({ content, allowedMentions: { parse: [] } });
  try {
    if (!interaction.guild || !sub) {
      if (autocomplete) return interaction.respond([]);
      return reply(t('Use this feature inside a Discord server.', 'A funkciót Discord-szerveren belül használhatod.'));
    }
    const { guild, user } = interaction;
    await require('./platform-moderation').commandAccess({ guild, guildId: guild.id, user, commandName: COMMAND });
    if (autocomplete) {
      const ctx = await roster.context(guild, user.id);
      const rows = sub === 'observe' ? await roster.listObservationFactions(ctx)
        : sub === 'panel' ? (await roster.listFactions(ctx)).filter(row => row.manages) : await roster.memberFactions(ctx);
      const search = String(interaction.options.getFocused()).trim().toLowerCase();
      return interaction.respond(rows.filter(row => row.name.toLowerCase().includes(search) || String(row.id).includes(search))
        .slice(0, 25).map(row => ({ name: row.name.slice(0, 100), value: String(row.id) })));
    }
    if (Object.hasOwn(ACTIONS, sub)) {
      const factionId = component ? component[2] : sub === 'start' ? interaction.options.getString('faction') : null;
      if (factionId && !ID.test(factionId)) {
        return reply(t('Choose a faction from the command suggestions.', 'Válassz frakciót a parancs javaslatai közül.'));
      }
      const row = await duty.dutyAction(guild, user.id, { action: sub, factionId });
      const status = {
        start: t('Duty started.', 'A szolgálat elindult.'), pause: t('Break started.', 'A szünet elindult.'),
        resume: t('Duty resumed.', 'A szolgálat folytatódik.'), end: t('Duty ended.', 'A szolgálat lezárult.')
      }[sub];
      const times = sub === 'end' ? `\n${t('Active duty', 'Tényleges szolgálat')} **${duration(row.active_seconds, hu)}** · ${t('Breaks', 'Szünetek')} **${duration(row.break_seconds, hu)}**` : '';
      return reply(`${status} **${escapeMarkdown(row.faction_name || '')}**${times}`.trim());
    }
    if (sub === 'status') {
      const row = await duty.currentDuty(guild, user.id);
      if (!row) return reply(t('You have no open duty.', 'Nincs nyitott szolgálatod.'));
      const state = row.pause_started_at ? t('On break', 'Szüneten') : t('On duty', 'Szolgálatban');
      const at = Math.floor(new Date(row.started_at).getTime() / 1000);
      return reply(`**${state}** · ${escapeMarkdown(row.faction_name)}\n${t('Started', 'Kezdés')} <t:${at}:f>`);
    }
    const ctx = await roster.context(guild, user.id);
    if (sub === 'observe') {
      const chosen = interaction.options.getString('faction');
      if (chosen && !ID.test(chosen)) return reply(t('Choose a valid faction.', 'Válassz érvényes frakciót.'));
      const faction = chosen ? (await roster.factionScope(ctx, chosen, { observe: true })).faction
        : (await roster.listObservationFactions(ctx))[0];
      if (!faction) {
        return reply(t('Ask the server owner for observation access to an active faction.', 'Kérj a szervertulajdonostól megfigyelési jogosultságot egy aktív frakcióhoz.'));
      }
      const target = new URL(`${dashboardUrl(guild.id).replace(/\/$/, '')}/emergency-hamburg`);
      target.search = new URLSearchParams({ view: 'observe', faction: String(faction.id), quick: '1' });
      return interaction.editReply({
        content: t(`**${escapeMarkdown(faction.name)}**\nOpen the observer and allow your browser to share the Roblox window with the player list visible.`,
          `**${escapeMarkdown(faction.name)}**\nNyisd meg a megfigyelőt, és engedélyezd a böngésződnek a Roblox-ablak megosztását úgy, hogy látszódjon a játékoslista.`),
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link)
          .setURL(target.toString()).setLabel(t('Open roster observer', 'Játékoslista megfigyelése')))],
        allowedMentions: { parse: [] }
      });
    }
    if (sub === 'link') {
      const pending = await roster.beginLink(ctx, interaction.options.getString('account', true));
      return reply(t(
        `To prove ownership of **${escapeMarkdown(pending.username)}** (${pending.id}), place \`${pending.code}\` in your public Roblox profile description. Then run \`/hamburg verify\`. You can remove the code after verification.`,
        `A(z) **${escapeMarkdown(pending.username)}** (${pending.id}) fiók ellenőrzéséhez írd a \`${pending.code}\` kódot a nyilvános Roblox-profilleírásodba, majd futtasd a \`/hamburg verify\` parancsot. Utána törölheted a kódot.`
      ));
    }
    if (sub === 'verify') {
      const linked = await roster.verifyLink(ctx);
      return reply(t(`Roblox account linked. **${escapeMarkdown(linked.username)}** (${linked.id})`,
        `A Roblox-fiók összekapcsolva. **${escapeMarkdown(linked.username)}** (${linked.id})`));
    }
    if (sub === 'panel') {
      const factionId = interaction.options.getString('faction', true);
      if (!ID.test(factionId)) return reply(t('Choose a valid faction.', 'Válassz érvényes frakciót.'));
      const { faction } = await roster.factionScope(ctx, factionId, { manage: true });
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      const me = guild.members.me;
      if (!me || channel?.guildId !== guild.id || !PANEL_CHANNELS.includes(channel.type) || !channel.permissionsFor(me)?.has([
        PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks
      ]) || !channel.permissionsFor(ctx.member)?.has(PermissionFlagsBits.ViewChannel)) {
        return reply(t('Choose a channel that you can see and where NEXA can post panels.', 'Válassz olyan csatornát, amelyet látsz, és ahová a NEXA is küldhet panelt.'));
      }
      const message = await channel.send(dutyPanel(faction, guild.id, hu));
      await recordAudit('eh_panel_posted', { guildId: guild.id, actorId: user.id, targetId: message.id, metadata: { factionId, channelId: channel.id } });
      return reply(t(`Panel posted in <#${channel.id}>.`, `A panel megjelent itt: <#${channel.id}>.`));
    }
  } catch (error) {
    if (autocomplete) return interaction.respond([]);
    if (!error.status) await recordError(error, { command: 'emergency_hamburg_discord', guildId: interaction.guildId, userId: interaction.user.id });
    const fallback = t('Emergency Hamburg is temporarily unavailable.', 'Az Emergency Hamburg átmenetileg nem érhető el.');
    return reply(error.status ? roster.errorText(error, hu ? 'hu' : 'en') : fallback);
  }
}

module.exports = { COMMAND, buildCommand, handleInteraction, dutyPanel };
