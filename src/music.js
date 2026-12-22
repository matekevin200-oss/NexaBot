'use strict';

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  InteractionContextType, FileUploadBuilder, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits,
  SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, escapeMarkdown
} = require('discord.js');
const { localeFor } = require('./i18n');
const music = require('./music-player');
const { youtubeLink, WATCH_TOGETHER } = require('./music-youtube');
const { explicitRequest } = require('./music-search');
const { isAcknowledgement } = require('./conversation-filter');

const PREFIX = 'nexa_music:';
const MARKER = 'NEXA MUSIC';
const EPHEMERAL = MessageFlags.Ephemeral;
const EDIT_INTERVAL_MS = 4000;
const panelBindings = new Map();
const panelPublications = new Set();
const selections = new Map();
const subscribedClients = new WeakSet();
const english = value => ({ 'en-US': value, 'en-GB': value });

const COMMANDS = {
  play: ['Zenekeresés vagy lejátszás linkről.', 'Search or play a track by link.'],
  pause: ['A lejátszás szüneteltetése.', 'Pause playback.'],
  resume: ['A lejátszás folytatása.', 'Resume playback.'],
  skip: ['Ugrás a következő számra.', 'Skip to the next track.'],
  stop: ['A lejátszás leállítása és a várólista ürítése.', 'Stop playback and clear the queue.'],
  queue: ['A zenei várólista megtekintése.', 'View the music queue.'],
  nowplaying: ['Az aktuális szám és a lejátszás állapota.', 'View the current track and playback status.'],
  volume: ['A lejátszás hangerejének beállítása.', 'Set playback volume.'],
  loop: ['A szám vagy a várólista ismétlése.', 'Repeat a track or the queue.'],
  shuffle: ['A várólista megkeverése.', 'Shuffle the queue.'],
  remove: ['Egy szám eltávolítása a várólistából.', 'Remove a track from the queue.'],
  clearqueue: ['A várakozó számok törlése.', 'Remove all waiting tracks.'],
  join: ['A NEXA csatlakoztatása egy hangcsatornához.', 'Connect NEXA to a voice channel.'],
  leave: ['A NEXA leválasztása a hangcsatornáról.', 'Disconnect NEXA from voice.'],
  '247': ['A folyamatos hangkapcsolat beállítása szervertulajdonosként.', 'Configure continuous voice connection as the server owner.'],
  musicpanel: ['A NEXA MUSIC vezérlőpanel kihelyezése.', 'Publish the NEXA MUSIC control panel.']
};

const LEGACY = {
  hu: { panel: 'musicpanel', kereses: 'search', lejatszas: 'play', szunet: 'pause', folytatas: 'resume', kihagy: 'skip', lista: 'queue', kilepes: 'leave', hangeroszint: 'volume' },
  en: { panel: 'musicpanel', search: 'search', play: 'play', pause: 'pause', resume: 'resume', skip: 'skip', queue: 'queue', leave: 'leave', volume: 'volume' }
};

function isMusicCommand(name) {
  return name === 'zene' || name === 'music' || Object.hasOwn(COMMANDS, name);
}

function translate(language) {
  return (hu, en) => language === 'en' ? en : hu;
}

function voiceOption(command, name = 'channel') {
  return command.addChannelOption(option => option.setName(name)
    .setDescription('Hangcsatorna. Üresen a jelenlegi csatornád.')
    .setDescriptionLocalizations(english('Voice channel. Defaults to your current channel.'))
    .addChannelTypes(ChannelType.GuildVoice));
}

function panelOption(command, name = 'channel') {
  return command.addChannelOption(option => option.setName(name)
    .setDescription('Szöveges csatorna. Üresen ez a csatorna.')
    .setDescriptionLocalizations(english('Text channel. Defaults to this channel.'))
    .addChannelTypes(ChannelType.GuildText));
}

function queryOption(command, name = 'query') {
  return command.addStringOption(option => option.setName(name)
    .setDescription('Zenecím, előadó vagy forráshivatkozás.')
    .setDescriptionLocalizations(english('Track title, artist or source link.'))
    .setRequired(true).setMaxLength(2048));
}

function volumeOption(command, name = 'percent', legacy = false) {
  return command.addIntegerOption(option => option.setName(name)
    .setDescription('Hangerő százalékban.')
    .setDescriptionLocalizations(english('Volume percentage.'))
    .setRequired(true).setMinValue(legacy ? 1 : 0).setMaxValue(legacy ? 100 : 200));
}

function configureCommand(command, action) {
  switch (action) {
    case 'play':
      return voiceOption(queryOption(command));
    case 'join':
      return voiceOption(command);
    case 'musicpanel':
      return panelOption(command);
    case 'volume':
      return volumeOption(command);
    case 'loop':
      return command.addStringOption(option => option.setName('mode')
        .setDescription('Ismétlési mód. Üresen a következő módra vált.')
        .setDescriptionLocalizations(english('Repeat mode. Omit to cycle to the next mode.'))
        .addChoices({ name: 'Off', value: 'off' }, { name: 'Track', value: 'track' }, { name: 'Queue', value: 'queue' }));
    case 'remove':
      return command.addIntegerOption(option => option.setName('position')
        .setDescription('A szám sorszáma a várólistában.')
        .setDescriptionLocalizations(english('The track position in the queue.'))
        .setMinValue(1).setRequired(true));
    case '247':
      return voiceOption(command).addBooleanOption(option => option.setName('enabled')
        .setDescription('Folyamatos hangkapcsolat. Üresen vált az aktuális állapoton.')
        .setDescriptionLocalizations(english('Continuous connection. Omit to toggle.')))
        .addBooleanOption(option => option.setName('stay_when_empty')
          .setDescription('Üres csatornában is maradjon csatlakozva.')
          .setDescriptionLocalizations(english('Stay connected when the channel is empty.')));
    default:
      return command;
  }
}

function legacyCommand(language) {
  const hu = language === 'hu';
  const base = new SlashCommandBuilder().setName(hu ? 'zene' : 'music')
    .setDescription(hu ? 'A NEXA zenei parancsai.' : 'NEXA music commands.')
    .setContexts(InteractionContextType.Guild);
  for (const [name, action] of Object.entries(LEGACY[language])) {
    base.addSubcommand(item => {
      if (action === 'search') {
        return item.setName(name).setDescription(hu ? 'Találatok keresése cím vagy előadó alapján.' : 'Find tracks by title or artist.')
          .addStringOption(option => option.setName(hu ? 'cim' : 'query').setRequired(true).setMinLength(2).setMaxLength(200)
            .setDescription(hu ? 'A szám címe vagy az előadó neve.' : 'Song title or artist name.'));
      }
      item.setName(name).setDescription(COMMANDS[action][hu ? 0 : 1]);
      switch (action) {
        case 'musicpanel': return panelOption(item, hu ? 'csatorna' : 'channel');
        case 'play': return voiceOption(queryOption(item, 'url'), hu ? 'csatorna' : 'channel');
        case 'volume': return volumeOption(item, hu ? 'szazalek' : 'percent', true);
        default: return item;
      }
    });
  }
  return base;
}

function buildMusicCommands() {
  const commands = Object.entries(COMMANDS).map(([name, [hu, en]]) => configureCommand(
    new SlashCommandBuilder().setName(name).setDescription(hu)
      .setDescriptionLocalizations(english(en)).setContexts(InteractionContextType.Guild), name
  ));
  return [legacyCommand('hu'), legacyCommand('en'), ...commands];
}

function safeText(value, length = 140) {
  return escapeMarkdown(String(value || '').replace(/\s+/gu, ' ').trim().slice(0, length));
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const seconds = Math.floor(ms / 1000);
  const hh = Math.floor(seconds / 3600);
  const mm = Math.floor(seconds / 60) % 60;
  const ss = String(seconds % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function artworkUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function playbackEmbed(state, t, showProgress=false) {
  const current = state?.current;
  const queue = state?.queue || [];
  const labels = {
    idle: t('Várakozik', 'Idle'),
    connecting: t('Csatlakozik', 'Connecting'),
    playing: t('Lejátszás', 'Playing'),
    paused: t('Szünetel', 'Paused'),
    error: t('Lejátszási hiba', 'Playback error')
  };
  const repeats = { off: t('Ki', 'Off'), track: t('Szám', 'Track'), queue: t('Várólista', 'Queue') };
  const embed = new EmbedBuilder().setColor(state?.status === 'playing' ? 0x42b8e4 : 0x8176ef)
    .setTitle(MARKER)
    .setDescription(current ? `**${safeText(current.title) || '—'}**` : t('Nincs aktív lejátszás. Adj hozzá egy számot a `/play` paranccsal.', 'Nothing is playing. Add a track with `/play`.'))
    .addFields(
      { name: t('Előadó', 'Artist'), value: safeText(current?.artist) || '—', inline: true },
      { name: t('Időtartam', 'Duration'), value: formatDuration(current?.durationMs), inline: true },
      { name: t('Állapot', 'Status'), value: labels[state?.status] || labels.idle, inline: true },
      { name: t('Következő szám', 'Next track'), value: safeText(queue[0]?.title) || '—', inline: true },
      { name: t('Várakozó számok', 'Queued tracks'), value: String(queue.length), inline: true },
      { name: t('Hangerő', 'Volume'), value: `${state?.volume ?? 50}%`, inline: true }
    )
    .setFooter({ text: `${MARKER} · ${t('Ismétlés', 'Loop')} ${repeats[state?.loop] || repeats.off} · 24/7 ${state?.alwaysOn ? t('be', 'on') : t('ki', 'off')}` });
  if (showProgress && current && current.durationMs>0) {
    const elapsed=Math.max(0,Math.min(state.elapsedMs||0,current.durationMs));
    const marker=Math.min(15,Math.floor(elapsed/current.durationMs*16));
    const bar='━'.repeat(marker)+'●'+'─'.repeat(15-marker);
    embed.addFields({name:t('Lejátszási idő','Progress'),
      value:(elapsed<1000?'0:00':formatDuration(elapsed))+'  '+bar+'  '+formatDuration(current.durationMs)});
  }
  if (state?.status === 'error') embed.addFields({
    name: t('Lejátszási hiba', 'Playback problem'), value: t('A hangforrás nem indult el. Próbálj másik zenét vagy forrást.', 'The audio source could not start. Try another track or source.')
  });
  if (state?.connected && state.channelId) embed.addFields({
    name: t('Hangcsatorna', 'Voice channel'), value: `<#${state.channelId}>`, inline: true
  });
  const source = { youtube:'YouTube', dj:'YouTube · NEXA DJ', library:t('Szerver zenetára','Server library'), audius:'Audius', archive:'Internet Archive',
    direct:t('Hanglink','Audio link'),upload:t('Hangfájl','Audio file'),local:t('Hangfájl','Audio file'),tab:'NEXA Live' };
  if (current && Object.hasOwn(source,current.source)) {
    embed.addFields({ name:t('Hangforrás','Audio source'),value:source[current.source],inline:true });
  }
  const image = artworkUrl(current?.artworkUrl);
  if (image) embed.setThumbnail(image);
  return embed;
}

function queueEmbed(snapshot, t) {
  const queue = snapshot?.queue || [];
  const lines = queue.slice(0, 10).map((item, index) =>
    `${index + 1}. **${safeText(item.title, 90) || '—'}**${item.artist ? ` · ${safeText(item.artist, 45)}` : ''} · ${formatDuration(item.durationMs)}`);
  if (queue.length > 10) lines.push(t(`És még ${queue.length - 10} szám.`, `And ${queue.length - 10} more tracks.`));
  const now = snapshot?.current?.title ? `▶ **${safeText(snapshot.current.title, 100)}**\n\n` : '';
  return new EmbedBuilder().setTitle(t('NEXA MUSIC · Várólista', 'NEXA MUSIC · Queue')).setColor(0x8176ef)
    .setDescription(now + (lines.join('\n') || t('A várólista üres.', 'The queue is empty.')));
}

// Public panels must never reveal the title, queue or ID of a restricted voice room.
function visibleOnPanel(guild, item) {
  if (!guild || !item.channelId) return true;
  const ch=guild.channels.cache.get(item.channelId);
  const everyone=guild.roles?.everyone;
  const access=[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect];
  return ch?.guildId===guild.id && everyone && !ch.nsfw && !ch.parent?.nsfw &&
    ch.permissionsFor(everyone)?.has(access) && !ch.permissionOverwrites?.cache?.some(entry=>entry.deny.any(access));
}

function musicPanel(guild, language = 'hu', state = {}) {
  const t = translate(language);
  const active = guild ? music.activeRooms(guild.id) : [];
  const rooms = active.length ? active : [state];
  const visible = rooms.filter(item => visibleOnPanel(guild, item));
  const paused = rooms.every(room => room.status === 'paused');
  const current = rooms.some(room => room.current);
  const queued = rooms.some(room => room.queue?.length);
  const button = (action, label, emoji, style = ButtonStyle.Secondary, disabled = false) =>
    new ButtonBuilder().setCustomId(`${PREFIX}v2_${action}:${language}`).setLabel(label)
      .setEmoji(emoji).setStyle(style).setDisabled(disabled);
  const playback = new ActionRowBuilder().addComponents(
    button('previous', t('Előző', 'Previous'), '⏮️', ButtonStyle.Secondary, !rooms.some(room=>room.historyLength>0)),
    button('toggle', paused ? t('Folytatás', 'Resume') : t('Szünet / folytatás', 'Pause / resume'), '⏯️', ButtonStyle.Primary, !current),
    button('skip', t('Következő', 'Next'), '⏭️', ButtonStyle.Secondary, !current),
    button('stop', t('Leállítás', 'Stop'), '⏹️', ButtonStyle.Danger, !current && !queued)
  );
  const preferences = new ActionRowBuilder().addComponents(
    button('shuffle', t('Keverés', 'Shuffle'), '🔀', ButtonStyle.Secondary, !queued),
    button('loop', t('Ismétlés', 'Loop'), '🔁', visible.some(room=>room.loop && room.loop!=='off') ? ButtonStyle.Primary : ButtonStyle.Secondary),
    button('queue', t('Várólista', 'Queue'), '📜'),
    button('search', t('Cím vagy link', 'Title or link'), '🔎', ButtonStyle.Success),
    button('upload', t('Hangfájl', 'Audio file'), '🎵')
  );
  const audio = new ActionRowBuilder().addComponents(
    button('volume_down','−10%', '🔉'),
    button('nowplaying',t('Most szól','Now playing'),'🎧',ButtonStyle.Primary),
    button('volume_up','+10%', '🔊'),
    button('leave',t('Kilépés','Leave voice'),'👋',ButtonStyle.Secondary,!rooms.some(room=>room.connected))
  );
  const embeds = visible.length ? visible.map(room => playbackEmbed(room, t)) :
    [new EmbedBuilder().setColor(0x8176ef).setTitle(MARKER).setDescription(t(
      'A **Most szól** gombbal privátban nézheted meg a hangcsatornád zenéjét.',
      'Choose **Now playing** to see a private view of your voice channel.'))];
  embeds[0].addFields({
    name: t('Zenekeresés', 'Search music'),
    value: t('Lépj be egy hangcsatornába, majd adj meg egy címet vagy YouTube-linket. A Hangfájl gombbal saját zenét is indíthatsz.',
      'Join voice, then enter a title or YouTube link. Use Audio file to play your own music.')
  });
  return { embeds, components: [playback, preferences, audio], allowedMentions: { parse: [] } };
}

function panelChannel(channel) {
  if (channel.type!==ChannelType.GuildText || channel.nsfw || channel.parent?.nsfw ||
      /^nexabot-(?:ticket|web-support)/i.test(channel.topic||'')) return false;
  const name=require('./ticket-rules').normalized(channel.name).replaceAll(' ','');
  return /^(?:(?:nexa|bot)?(?:zene|zenek|music)(?:parancs(?:ok)?|keres(?:ek)?|vezerlo|lejatszo|szoba|bot|room|controls?|commands?|requests?|player|panel)?|zenelo|zenebotparancsok|musicbotcommands)$/.test(name);
}

function isPanelMessage(message, botId) {
  if (!botId || message?.author?.id!==botId) return false;
  if (message.embeds?.some(embed=>[MARKER,'🎵 NEXA zenevezérlő','🎵 NEXA Music Control'].includes(embed.title))) return true;
  const controls=[];
  const read=items=>{ for(const item of items||[]) {
    const id=item.customId || item.custom_id;
    if (typeof id==='string' && id.startsWith(PREFIX)) controls.push(id.split(':')[1]);
    if (item.components) read(item.components);
  }};
  read(message.components);
  return controls.includes('v2_search') && controls.includes('v2_queue');
}

function editPanel(message,payload) {
  return message.edit(require('./next-design').prepareEdit(message,payload,message.guildId));
}

function panelFingerprint(payload) {
  return JSON.stringify([...payload.embeds, ...payload.components].map(item => item.toJSON()));
}

function bindPanel(guild, message, language, payload) {
  const old = panelBindings.get(guild.id);
  if (old?.timer) clearTimeout(old.timer);
  panelBindings.set(guild.id, { guild, message, language, signature: panelFingerprint(payload), editedAt: Date.now() });
}

function updatePanel(guildId, snapshot) {
  const panel = panelBindings.get(guildId);
  if (!panel) return;
  panel.pending = snapshot;
  if (panel.timer || panel.updating) return;
  panel.timer = setTimeout(async () => {
    panel.timer = null;
    if (panelBindings.get(guildId) !== panel) return;
    panel.updating = true;
    const pending = panel.pending;
    delete panel.pending;
    try {
      const payload = musicPanel(panel.guild, panel.language, pending);
      const signature = panelFingerprint(payload);
      if (signature !== panel.signature) {
        panel.editedAt = Date.now();
        await editPanel(panel.message,payload);
        panel.signature = signature;
      }
    } catch (error) {
      if ([10003, 10008].includes(Number(error.code)) && panelBindings.get(guildId) === panel) {
        panelBindings.delete(guildId);
      } else {
        console.warn('NEXA MUSIC panel update failed:', error.message);
      }
    } finally {
      panel.updating = false;
      if (panelBindings.get(guildId) === panel && panel.pending) updatePanel(guildId, panel.pending);
    }
  }, Math.max(0, panel.editedAt + EDIT_INTERVAL_MS - Date.now()));
  panel.timer.unref?.();
}

async function configuredMessage(guild, settings) {
  if (!settings?.panelChannelId || !settings.panelMessageId) return null;
  try {
    const channel = await guild.channels.fetch(settings.panelChannelId);
    if (!channel || channel.guildId !== guild.id || channel.type !== ChannelType.GuildText) return null;
    const message = await channel.messages.fetch({ message: settings.panelMessageId, force: true });
    return isPanelMessage(message, guild.client.user.id) ? message : null;
  } catch (error) {
    if ([10003, 10008].includes(Number(error.code))) return null;
    throw error;
  }
}

// Startup may only bind an existing bot-authored panel. Creating a new
// message is reserved for an authorized /musicpanel or /zene panel request.
async function restoreGuildPanel(guild, clicked) {
  if (panelBindings.has(guild.id) || panelPublications.has(guild.id)) return;
  const settings = await music.getSettings(guild.id);
  const saved = clicked && settings.panelChannelId === clicked.channelId && settings.panelMessageId === clicked.id;
  const removed = settings.panelChannelId && !guild.channels.cache.has(settings.panelChannelId) && !clicked;
  let message = saved ? clicked : removed ? null : await configuredMessage(guild, settings);
  if (!message) {
    const candidates = [...guild.channels.cache.values()].filter(channel =>
      channel.type === ChannelType.GuildText &&
      (removed ? channel.guildId===guild.id && panelChannel(channel) :
        settings.panelChannelId ? channel.id === settings.panelChannelId : channel.name === 'zene-parancs'));
    if (candidates.length !== 1) return;
    const [channel] = candidates;
    if (removed && !channel.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory])) return;
    const recent = await channel.messages.fetch({ limit: 100 });
    message = recent.find(item => isPanelMessage(item, guild.client.user.id));
    if (!message && clicked?.channelId === channel.id && isPanelMessage(clicked, guild.client.user.id)) {
      message = clicked;
    }
  }
  if (!message || panelBindings.has(guild.id) || panelPublications.has(guild.id)) return;
  const language = localeFor(guild.id);
  const payload = musicPanel(guild, language, music.snapshot(guild.id));
  await editPanel(message,payload);
  // A concurrent /musicpanel publication always wins over recovery.
  if (!panelBindings.has(guild.id) && !panelPublications.has(guild.id)) bindPanel(guild, message, language, payload);
}

async function ensureMusicPanel(client) {
  if (!subscribedClients.has(client)) {
    music.onChange((guildId, snapshot) => {
      if (client.guilds.cache.has(guildId)) updatePanel(guildId, snapshot);
    });
    subscribedClients.add(client);
  }
  let restored = 0;
  for (const guild of client.guilds.cache.values()) {
    try {
      await restoreGuildPanel(guild);
      if (panelBindings.has(guild.id)) restored++;
    } catch (error) {
      console.warn('NEXA MUSIC panel restore failed:', error.message);
    }
  }
  console.log(`NEXA MUSIC active panels: ${restored}`);
}

function replyPayload(content) {
  return { content, allowedMentions: { parse: [] } };
}

function userError(t, hu, en, status = 400) {
  return Object.assign(new Error(t(hu, en)), { status });
}

function errorMessage(error, t) {
  if (error.userSafe || (error.status >= 400 && error.status < 500)) {
    return t(error.hungarian || error.message, error.message);
  }
  console.warn('NEXA MUSIC interaction failed:', Number(error.status||error.code)||'unavailable');
  return t('A zenevezérlő átmenetileg nem elérhető. Próbáld újra később.', 'Music controls are temporarily unavailable. Try again shortly.');
}

function assertGuild(interaction, t) {
  if (!interaction.guild || interaction.guild.id !== interaction.guildId) {
    throw userError(t, 'A zenevezérlés Discord-szerveren használható.', 'Use music controls inside a Discord server.');
  }
}

async function publishPanel(interaction, channelId, t, language) {
  const { guildId } = interaction;
  if (panelPublications.has(guildId)) throw userError(t, 'A panel kihelyezése már folyamatban van.', 'A panel publication is already in progress.', 409);
  panelPublications.add(guildId);
  try {
    return await publishGuildPanel(interaction, channelId, t, language);
  } finally {
    panelPublications.delete(guildId);
  }
}

async function publishGuildPanel(interaction, channelId, t, language) {
  const { guild, user } = interaction;
  if (!await music.canManage(guild, user.id)) {
    throw userError(t, 'A panel kihelyezéséhez Szerver kezelése jogosultság kell.', 'Manage Server permission is required to publish a panel.', 403);
  }
  const [target, member, bot] = await Promise.all([
    guild.channels.fetch(channelId, { force: true }),
    guild.members.fetch({ user: user.id, force: true }),
    guild.members.me || guild.members.fetchMe()
  ]);
  if (target?.guildId !== guild.id || target.type !== ChannelType.GuildText
    || !target.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)
    || !target.permissionsFor(bot)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
    throw userError(t, 'Válassz olyan szöveges csatornát, amelyet látsz és ahová a NEXA írhat.', 'Choose a text channel you can see and where NEXA can post.', 403);
  }
  const settings = await music.getSettings(guild.id);
  const payload = musicPanel(guild, language, await music.snapshot(guild.id));
  const adopted = panelBindings.get(guild.id)?.message;
  let message = settings?.panelChannelId === channelId ? await configuredMessage(guild, settings) : null;
  if (!message && adopted?.channelId === channelId && isPanelMessage(adopted, guild.client.user.id)) message = adopted;
  const created = !message;
  if (created) message = await target.send(payload);
  else await editPanel(message,payload);
  let state;
  try {
    state = await music.act(guild, user.id, 'settings', { panelChannelId: channelId, panelMessageId: message.id });
  } catch (error) {
    if (created) {
      // Only remove this operation's own new message if its binding was not saved.
      const current = await music.getSettings(guild.id).catch(() => undefined);
      if (current !== undefined && current?.panelMessageId !== message.id) await message.delete().catch(() => null);
    }
    throw error;
  }
  bindPanel(guild, message, language, payload);
  if (state) updatePanel(guild.id, state);
  return message;
}

function selectionKey(interaction) {
  return `${interaction.guildId}:${interaction.user.id}`;
}

function selectedVoice(interaction) {
  const key = selectionKey(interaction);
  const selection = selections.get(key);
  selections.delete(key);
  return selection?.until > Date.now() ? selection.channelId : undefined;
}

function inputFor(interaction, action, legacy, language) {
  const { options } = interaction;
  const hu = legacy && language === 'hu';
  const voice = () => options.getChannel(hu ? 'csatorna' : 'channel')?.id;
  switch (action) {
    case 'play': return { input: options.getString(legacy ? 'url' : 'query', true), channelId: voice() || selectedVoice(interaction) };
    case 'join': return { channelId: voice() };
    case 'volume': return { value: options.getInteger(hu ? 'szazalek' : 'percent', true) };
    case 'remove': return { position: options.getInteger('position', true) };
    case 'loop': return { value: options.getString('mode') || undefined };
    case '247': return {
      enabled: options.getBoolean('enabled') ?? undefined,
      stayWhenEmpty: options.getBoolean('stay_when_empty') ?? undefined,
      channelId: voice()
    };
    default: return {};
  }
}

function acknowledgement(action, state, t) {
  const messages = {
    play: state.status === 'error' ? t('A hangforrás nem indult el.', 'The audio source could not start.')
      : t('Hozzáadva a lejátszáshoz · ', 'Added to playback · ') + safeText(state.queue?.at(-1)?.title || state.current?.title),
    pause: t('A lejátszás szünetel.', 'Playback paused.'),
    resume: t('A lejátszás folytatódik.', 'Playback resumed.'),
    toggle: state.status === 'paused' ? t('A lejátszás szünetel.', 'Playback paused.') : t('A lejátszás folytatódik.', 'Playback resumed.'),
    skip: t('A következő számra ugrottam.', 'Skipped to the next track.'),
    previous: t('Visszaléptem az előző számra.', 'Returned to the previous track.'),
    stop: t('A lejátszás leállt.', 'Playback stopped.'),
    volume: t(`Hangerő: ${state.volume}%.`, `Volume: ${state.volume}%.`),
    loop: {
      off: t('Az ismétlés ki van kapcsolva.', 'Loop is off.'),
      track: t('Az aktuális szám ismétlődik.', 'The current track loops.'),
      queue: t('A várólista ismétlődik.', 'The queue loops.')
    }[state.loop],
    shuffle: t('A várólistát megkevertem.', 'Queue shuffled.'),
    remove: t('A számot eltávolítottam a várólistából.', 'Track removed from the queue.'),
    clearqueue: t('A várólistát kiürítettem.', 'Queue cleared.'),
    join: t('A NEXA csatlakozott a hangcsatornához.', 'NEXA joined voice.'),
    leave: t('A NEXA kilépett a hangcsatornából.', 'NEXA left voice.'),
    '247': state.alwaysOn ? t('A 24/7 hangkapcsolat be van kapcsolva.', '24/7 voice connection is on.')
      : t('A 24/7 hangkapcsolat ki van kapcsolva.', '24/7 voice connection is off.')
  };
  return messages[action] || t('A művelet megtörtént.', 'Action completed.');
}

// These controls belong to an ephemeral /play reply. They must never be
// adopted as a guild panel or operate the room a listener moved into later.
function privatePlayer(state, t, language, showQueue=false) {
  const active = !!state.current;
  const paused = state.status === 'paused';
  const live = state.current?.source === 'tab';
  const pending = state.queue?.length || 0;
  const button = (action, emoji, label, disabled=false, style=ButtonStyle.Secondary) => {
    const control = new ButtonBuilder().setStyle(style).setEmoji(emoji).setDisabled(disabled)
      .setCustomId(`${PREFIX}deck_${action}:${language}:${state.channelId}`);
    return label ? control.setLabel(label) : control;
  };
  const rows = [
    new ActionRowBuilder().addComponents(
      button('previous','⏮️',null,!state.historyLength || live),
      button('toggle',paused?'▶️':'⏸️',paused?t('Folytatás','Resume'):t('Szünet','Pause'),!active || live,ButtonStyle.Primary),
      button('skip','⏭️',t('Tovább','Skip'),!active && !pending),
      button('stop','⏹️',t('Leállítás','Stop'),!active && !pending,ButtonStyle.Danger)),
    new ActionRowBuilder().addComponents(
      button('volume_down','🔉','−10%',state.volume===0),
      button('volume_up','🔊','+10%',state.volume===200),
      button('loop','🔁',null,live,state.loop && state.loop!=='off' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      button('shuffle','🔀',null,pending<2),
      button(showQueue?'nowplaying':'queue',showQueue?'🎧':'📋',showQueue?t('Lejátszó','Player'):t('Lista','Queue'))),
    new ActionRowBuilder().addComponents(
      button('add','➕',t('Cím vagy link','Title or link'),false,ButtonStyle.Success),
      button(showQueue?'refresh':'nowplaying','🔄',t('Frissítés','Refresh')),
      button('leave','👋',t('Kilépés','Leave')))
  ];
  return { embeds:[showQueue ? queueEmbed(state,t) : playbackEmbed(state,t,true)],
    components:state.channelId ? rows : [], allowedMentions:{parse:[]} };
}

async function controlPrivatePlayer(interaction, action, language, channelId, t) {
  const {guild,user,message} = interaction;
  const requester = message.interactionMetadata?.user?.id ?? message.interaction?.user?.id;
  const fail = note => ({ ...replyPayload(note), flags:EPHEMERAL });
  const commands = ['previous','toggle','skip','stop','volume_down','volume_up','loop','shuffle','queue','nowplaying','refresh','leave','add'];
  if (!interaction.isButton() || !commands.includes(action) || !/^\d{16,22}$/.test(channelId||'') ||
      !(Number(message.flags?.bitfield ?? message.flags) & EPHEMERAL) || (requester && requester !== user.id) ||
      interaction.member?.voice?.channelId !== channelId) {
    await interaction.reply(fail(t('A saját hangcsatornádban nyisd meg a /nowplaying lejátszót.',
      'Open /nowplaying in your current voice channel.')));
    return true;
  }
  if (action==='add') {
    await interaction.showModal(legacyModal('play',language,t));
    return true;
  }
  await interaction.deferUpdate();
  try {
    const delta = action==='volume_down' ? -10 : action==='volume_up' ? 10 : 0;
    const command = delta ? 'volume' : action==='refresh' ? 'queue' : action;
    const state = await music.act(guild,user.id,command,delta ? {delta,channelId} : {channelId});
    if (state.channelId && state.channelId !== channelId) throw userError(t,'A lejátszó már másik szobában van.','The player has moved.');
    const payload = state.channelId
      ? privatePlayer(state,t,language,command==='queue')
      : { content:t('A lejátszó kilépett. Újraindítás a /play paranccsal.', 'Disconnected. Use /play to restart.'),
          embeds:[],components:[],allowedMentions:{parse:[]} };
    await interaction.editReply({content:null,...payload});
  } catch (error) {
    await interaction.followUp(fail(errorMessage(error,t)));
  }
  return true;
}


function actionReply(action, state, t, language) {
  if (['play','nowplaying','queue'].includes(action)) return {
    ...(action === 'play' ? replyPayload(acknowledgement(action, state, t)) : {}),
    ...privatePlayer(state,t,language,action==='queue')
  };
  return replyPayload(acknowledgement(action, state, t));
}

async function searchReply(guild, userId, query, language, options = {}) {
  const tracks = await music.search(guild, userId, query, options);
  if (!tracks?.length) return null;
  const t = translate(language);
  const menu = new StringSelectMenuBuilder().setCustomId(PREFIX + 'pick:' + language)
    .setPlaceholder(t('Válassz számot a lejátszáshoz', 'Pick a track to play'))
    .addOptions(tracks.map((track, i) => ({
      value: track.id,
      label: (i + 1 + '. ' + track.title).slice(0, 100),
      description: (formatDuration(track.durationMs) + ' · ' + (track.artist || 'Audius')).slice(0, 100)
    })));
  const lines = tracks.map((track, i) => (i + 1) + '. **' + safeText(track.title, 100) + '**\n' +
    safeText(track.artist || 'Audius', 70) + ' · ' + formatDuration(track.durationMs));
  const source=tracks[0].source==='library' ? t('Szerver zenetára','Server library') : 'Audius';
  const embed = new EmbedBuilder().setColor(0x8176ef).setTitle(t('Zenetalálatok · ', 'Music results · ')+source)
    .setDescription(lines.join('\n\n')).setFooter({ text: t('Csak az választhat, aki a zenét kérte. A lista 3 percig érvényes.', 'Only the requester can select for 3 minutes.') });
  if (tracks[0].artworkUrl) embed.setThumbnail(tracks[0].artworkUrl);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)], allowedMentions: { parse: [] } };
}

async function linkAlternatives(interaction,error,language,t,channelId) {
  const query=music.alternativeQuery(error);
  const result=query && await searchReply(interaction.guild,interaction.user.id,query,language,{channelId,videoFallback:!!error.videoId}).catch(()=>null);
  const response=result ? {...result, content:t(
    'A link hangja nem érhető el. Ezek hasonló Audius-találatok. Válaszd ki, melyiket indítsam.',
    'Audio from this link is unavailable. Pick a similar recording from Audius below.')} : replyPayload(errorMessage(error,t));
  if (error.loginRequired && result) response.content=t(
    'A YouTube bejelentkezést kér a bot szerverén. Az alábbi találatok közül te választhatsz.',
    'YouTube requires sign-in on the bot server. You can pick an alternative below.');
  if (error.status===422 && error.metadata && (!result || error.videoId)) {
    const row=new ActionRowBuilder();
    if (/^[\w-]{11}$/.test(error.videoId || '')) {
      const video = 'https://www.youtube.com/watch?v='+error.videoId;
      if (!result) {
        const problem = error.loginRequired
          ? t('A YouTube bejelentkezést kér a bot szerverén.', 'YouTube requires sign-in on the bot server.')
          : t('A bot nem talált lejátszható hangot.', 'The bot could not find playable audio.');
        response.content = safeText(error.metadata.title,150)+'\n'+problem;
      }
      // The app directory cannot start the activity or prefill the video.
      response.content += '\n\n'+t(
        'Az eredeti videóhoz a hangcsatornában nyisd meg a **🚀 Alkalmazások → Watch Together** menüt, és illeszd be ezt a linket. Hangmegosztás nem kell.',
        'For the original video, open **🚀 Apps → Watch Together** in voice and paste this link. No audio sharing is needed.'
      )+'\n`'+video+'`';
      row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(WATCH_TOGETHER)
        .setLabel(t('Watch Together adatlap','About Watch Together')));
      const base = require('./config').dashboardUrl?.(interaction.guild.id);
      if (/^https:\/\//.test(base || '')) {
        row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link)
          .setURL(base+'/music/dj#video='+error.videoId).setLabel(t('DJ-mód indítása','Start DJ mode')));
        row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link)
          .setURL(base+'/music#share='+error.videoId).setLabel(t('Böngészőlap hangja','Share tab audio')));
      }
    }
    row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Primary).setCustomId(PREFIX+'upload:'+language)
      .setLabel(t('Hangfájl lejátszása','Play audio file')));
    response.components=[...(response.components||[]),row];
  }
  return response;
}

async function handleMusicMessage(message) {
  const { guild, author, member } = message;
  if (!guild || !author || author.bot || message.webhookId || message.system || !member?.voice?.channelId) return;
  const panel = panelBindings.get(guild.id);
  if (!panel || panel.message.channelId !== message.channelId || /^nexabot-(?:ticket|web-support)\|/i.test(message.channel?.topic || '')) return;
  const text = message.content?.trim();
  // Only an explicit video link in the bound music channel can start playback.
  // Never send links or incidental chat to the title classifier.
  const link = text?.replace(/^(?:play|tedd be|rakd be|játszd le)\s+/iu,'').replace(/^<([^<>]+)>$/,'$1');
  const video = youtubeLink(link);
  if (video && !message.reference?.messageId) {
    try {
      await music.act(guild,author.id,'play',{input:link.startsWith('https://') ? link : video,channelId:member.voice.channelId});
    } catch (error) {
      const t=translate(panel.language);
      if (error.status===422 && error.metadata) {
        const response=await linkAlternatives({guild,user:author},error,panel.language,t,member.voice.channelId);
        await message.reply({...response,allowedMentions:{parse:[],repliedUser:false}});
        return true;
      }
      const note=error.status===422 ? t('A link hangja nem érhető el. Próbáld a Hangfájl gombot.', 'Audio from this link is unavailable. Try Audio file.') :
        t('Ezt a linket nem tudtam elindítani. A panelen privátban láthatod a részleteket.', 'Could not play this link. Use the panel to see details privately.');
      await message.reply({content:note,allowedMentions:{parse:[],repliedUser:false}});
    }
    return true;
  }
  if (!text || text.length < 2 || text.length > 200 || /^[!/.#?]/.test(text) || /[\r\n]|<@|@everyone|@here|https?:\/\/|youtu(?:be(?:-nocookie)?\.com|\.be)\b/i.test(text)) return;
  const requested = explicitRequest(text);
  if (!requested && (message.reference?.messageId || isAcknowledgement(text))) return;
  let result;
  try {
    result = await searchReply(guild, author.id, text, panel.language, { plainMessage: true });
  } catch (error) {
    // Don't post "no results" for an ordinary conversation in the music room.
    if (!requested) return;
    result = replyPayload(errorMessage(error, translate(panel.language)));
  }
  if (!result) return;
  await message.reply({ ...result, allowedMentions: { parse: [], repliedUser: false } });
  return true;
}

async function handleMusicCommand(interaction) {
  const { commandName, guildId } = interaction;
  const legacy = commandName === 'zene' || commandName === 'music';
  const language = commandName === 'zene' ? 'hu' : commandName === 'music' ? 'en' : localeFor(guildId);
  const t = translate(language);
  if (!interaction.deferred) await interaction.deferReply({ flags: EPHEMERAL });
  try {
    assertGuild(interaction, t);
    const action = legacy ? LEGACY[language][interaction.options.getSubcommand()] : commandName;
    if (action === 'search') {
      const query = interaction.options.getString(language === 'hu' ? 'cim' : 'query', true);
      const video = youtubeLink(query);
      if (video) {
        await checkPolicy(interaction, 'play');
        const state = await music.act(interaction.guild, interaction.user.id, 'play', { input: video });
        return interaction.editReply(actionReply('play', state, t, language));
      }
      return interaction.editReply(await searchReply(interaction.guild, interaction.user.id, query, language));
    }
    if (!Object.hasOwn(COMMANDS, action)) throw userError(t, 'Ismeretlen zeneparancs.', 'Unknown music command.');
    if (action === 'musicpanel') {
      const channelId = interaction.options.getChannel(commandName === 'zene' ? 'csatorna' : 'channel')?.id || interaction.channelId;
      const message = await publishPanel(interaction, channelId, t, language);
      return interaction.editReply(replyPayload(t(`A NEXA MUSIC panel elérhető itt: ${message.url}`, `NEXA MUSIC panel published: ${message.url}`)));
    }
    if (action === '247' && interaction.guild.ownerId !== interaction.user.id) {
      throw userError(t, 'A 24/7 módot a szerver tulajdonosa állíthatja be.', 'Only the server owner can configure 24/7 mode.', 403);
    }
    const state = await music.act(interaction.guild, interaction.user.id, action, inputFor(interaction, action, legacy, language));
    return interaction.editReply(actionReply(action, state, t, language));
  } catch (error) {
    const room=error?.metadata && (interaction.options.getChannel?.(commandName==='zene'?'csatorna':'channel')?.id || selectedVoice(interaction));
    return interaction.editReply(await linkAlternatives(interaction,error,language,t,room));
  }
}

function uploadModal(language,t) {
  return new ModalBuilder().setCustomId(PREFIX+'submit_file:'+language).setTitle(t('Hangfájl lejátszása','Play audio file'))
    .addLabelComponents(new LabelBuilder().setLabel(t('Saját hangfájl · max. 25 MB','Your audio file · 25 MB max'))
      .setDescription(t('A hangcsatornában mindenki hallja. Csak megosztható fájlt tölts fel.','Everyone in voice can hear it. Upload only files you may share.'))
      .setFileUploadComponent(new FileUploadBuilder().setCustomId('track').setRequired(true).setMinValues(1).setMaxValues(1)));
}

function legacyModal(action, language, t) {
  return new ModalBuilder().setCustomId(`${PREFIX}submit_${action}:${language}`)
    .setTitle(action === 'search' ? t('Zenekeresés', 'Find music') : t('Lejátszás', 'Play music'))
    .addLabelComponents(new LabelBuilder().setLabel(t('Cím, előadó vagy YouTube-link', 'Title, artist or YouTube link'))
      .setTextInputComponent(new TextInputBuilder().setCustomId('value').setStyle(TextInputStyle.Short)
        .setMinLength(2).setMaxLength(1000).setRequired(true)));
}

async function checkPolicy(interaction, action) {
  return require('./platform-moderation').commandAccess({
    guild: interaction.guild, guildId: interaction.guildId, user: interaction.user,
    commandName: action
  });
}

async function rememberLegacyVoice(interaction, t) {
  await checkPolicy(interaction, 'play');
  if (interaction.values?.length !== 1) return replyPayload(t('Válassz egy hangcsatornát.', 'Choose a voice channel.'));
  const [channel, user] = await Promise.all([
    interaction.guild.channels.fetch(interaction.values[0], { force: true }),
    interaction.guild.members.fetch({ user: interaction.user.id, force: true })
  ]);
  if (channel?.guildId !== interaction.guildId || channel.type !== ChannelType.GuildVoice
    || !channel.permissionsFor(user)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
    throw userError(t, 'Ez a hangcsatorna nem érhető el számodra.', 'This voice channel is unavailable to you.', 403);
  }
  if (selections.size >= 1000) selections.delete(selections.keys().next().value);
  selections.set(selectionKey(interaction), { channelId: channel.id, until: Date.now() + 600000 });
  return replyPayload(t(`Kiválasztott hangcsatorna: <#${channel.id}>.`, `Selected voice channel: <#${channel.id}>.`));
}

function validComponentMessage(interaction) {
  const { message, guildId, channelId, client } = interaction;
  return message?.author?.id === client.user.id && message.guildId === guildId && message.channelId === channelId;
}

function addPanelShortcut(interaction, output, t) {
  const { guild, message, member } = interaction;
  const active = panelBindings.get(guild.id)?.message;
  if (!active || active.id === message.id) return;
  const channel = guild.channels.cache.get(active.channelId);
  if (active.channelId !== message.channelId &&
      !channel?.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) return;
  const link = new ButtonBuilder().setStyle(ButtonStyle.Link)
    .setLabel(t('Aktuális zenepanel megnyitása', 'Open current music panel'))
    .setURL(`https://discord.com/channels/${guild.id}/${active.channelId}/${active.id}`);
  output.components = [...(output.components||[]), new ActionRowBuilder().addComponents(link)];
}

async function handleMusicComponent(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith(PREFIX)) return false;
  const [name, suppliedLanguage, sourceRoom] = id.slice(PREFIX.length).split(':');
  const language = ['hu', 'en'].includes(suppliedLanguage) ? suppliedLanguage : localeFor(interaction.guildId);
  const t = translate(language);
  const modern = name.startsWith('v2_');
  if (!interaction.guild || interaction.guild.id !== interaction.guildId || !validComponentMessage(interaction)
      || (modern && !isPanelMessage(interaction.message, interaction.client.user.id))) {
    await interaction.reply({ ...replyPayload(t('A NEXA zenepanelje a /zene panel paranccsal helyezhető ki.', 'Use /music panel to publish a NEXA music panel.')), flags: EPHEMERAL });
    return true;
  }
  if (name.startsWith('deck_')) return controlPrivatePlayer(interaction,name.slice(5),language,sourceRoom,t);
  if (interaction.isButton() && ['v2_upload','upload'].includes(name)) {
    await interaction.showModal(uploadModal(language,t));
    return true;
  }
  if (interaction.isButton() && ['v2_search', 'search', 'url'].includes(name)) {
    await interaction.showModal(legacyModal(modern ? 'search' : name, language, t));
    return true;
  }
  const quiet = modern && interaction.isButton() && !['v2_queue','v2_nowplaying'].includes(name)
    && panelBindings.get(interaction.guildId)?.message.id === interaction.message.id;
  if (quiet) await interaction.deferUpdate();
  else await interaction.deferReply({ flags: EPHEMERAL });
  let output;
  try {
    if (interaction.isStringSelectMenu() && name === 'pick') {
      const state = await music.act(interaction.guild, interaction.user.id, 'play', { choice: interaction.values[0] });
      output = actionReply('play', state, t, language);
    } else if (interaction.isStringSelectMenu() && name === 'channel') {
      output = await rememberLegacyVoice(interaction, t);
    } else if (interaction.isModalSubmit() && name === 'submit_file') {
      await checkPolicy(interaction, 'play');
      const file = interaction.fields.getUploadedFiles('track',true)?.first();
      if (!file) throw userError(t,'Válassz hangfájlt.','Select an audio file.');
      const state = await music.act(interaction.guild, interaction.user.id, 'play', {file, channelId:selectedVoice(interaction)});
      output = actionReply('play', state, t, language);
    } else if (interaction.isModalSubmit() && ['submit_url','submit_search','submit_play'].includes(name)) {
      const input=interaction.fields.getTextInputValue('value').trim();
      const channelId=selectedVoice(interaction);
      if (name==='submit_search' && !youtubeLink(input) && !/^<?https:\/\//i.test(input)) {
        output = await searchReply(interaction.guild,interaction.user.id,input,language,{channelId});
      } else {
        await checkPolicy(interaction, 'play');
        const state = await music.act(interaction.guild,interaction.user.id,'play',{input:input.replace(/^<(.+)>$/,'$1'),channelId});
        output = actionReply('play',state,t,language);
      }
    } else if (interaction.isButton()) {
      // Older bot-authored panels use the same permission and voice checks as slash commands.
      const action = modern ? name.slice(3) : name;
      const volumeChange = action === 'volume_down' ? -10 : action === 'volume_up' ? 10 : 0;
      if (!volumeChange && !['previous', 'toggle', 'pause', 'resume', 'skip', 'stop', 'shuffle', 'loop', 'queue', 'nowplaying', 'leave'].includes(action)) {
        throw userError(t, 'Ismeretlen zenei művelet.', 'Unknown music action.');
      }
      const command = volumeChange ? 'volume' : action === 'previous' ? 'skip' : action;
      const view = music.snapshot(interaction.guildId, interaction.member?.voice?.channelId);
      if (command === 'toggle') await checkPolicy(interaction, view.status === 'paused' ? 'resume' : 'pause');
      else await checkPolicy(interaction, command);
      const input = volumeChange ? { delta:volumeChange } : {};
      const state = await music.act(interaction.guild, interaction.user.id, volumeChange ? 'volume' : action, input);
      // The active panel refreshes through music.onChange. Restricted rooms
      // still need private feedback because their state is never published.
      if (quiet && state.status !== 'error' && visibleOnPanel(interaction.guild, state)
          && panelBindings.get(interaction.guildId)?.message.id === interaction.message.id) return true;
      output = state.status === 'error' && !['queue','nowplaying'].includes(action)
        ? replyPayload(t('A hangforrás nem indult el.', 'The audio source could not start.'))
        : actionReply(volumeChange ? 'volume' : action, state, t, language);
      if (modern) {
        await restoreGuildPanel(interaction.guild, interaction.message)
          .catch(error => console.warn('NEXA MUSIC panel restore failed:', error.message));
      }
    } else {
      throw userError(t, 'Ismeretlen zenei művelet.', 'Unknown music action.');
    }
  } catch (error) {
    output = await linkAlternatives(interaction,error,language,t,selectedVoice(interaction));
  }
  if (modern && interaction.isButton()) addPanelShortcut(interaction, output, t);
  if (quiet) await interaction.followUp({ ...output, flags: EPHEMERAL });
  else await interaction.editReply(output);
  return true;
}

module.exports = { buildMusicCommands, isMusicCommand, handleMusicCommand, handleMusicComponent, handleMusicMessage, musicPanel, ensureMusicPanel };
