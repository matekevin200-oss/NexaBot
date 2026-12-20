'use strict';

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  InteractionContextType, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits,
  SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, escapeMarkdown
} = require('discord.js');
const { localeFor } = require('./i18n');
const music = require('./music-player');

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
    .setRequired(true).setMaxLength(500));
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

function musicPanel(guild, language = 'hu', state = {}) {
  const t = translate(language);
  const active = guild ? music.activeRooms(guild.id) : [];
  const rooms = active.length ? active : [state];
  // Public panels must never reveal the title, queue or ID of a restricted voice room.
  const visible = rooms.filter(item=>{
    if (!guild || !item.channelId) return true;
    const ch=guild.channels.cache.get(item.channelId);
    const everyone=guild.roles?.everyone;
    const access=[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.Connect];
    return ch?.guildId===guild.id && everyone && !ch.nsfw && !ch.parent?.nsfw &&
      ch.permissionsFor(everyone)?.has(access) && !ch.permissionOverwrites?.cache?.some(entry=>entry.deny.any(access));
  });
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
    button('search', t('Zenekeresés', 'Search music'), '🔎', ButtonStyle.Success)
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
    value: t('Lépj be egy hangcsatornába, majd írd ide a címet vagy az előadót. A gombok a saját hangcsatornádat vezérlik.',
      'Join voice, then type a title or artist here. The buttons control your own voice channel.')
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

// The former Gaming Community music channel was deleted. This migration
// has authority for just its old binding. Never provision a channel or use
// a general chat. A later manual relocation permanently supersedes this job.
const migratedGuild='1461695326409719966';
const retiredRoom='1582819715628142592';
async function recoverGamingPanel(guild,settings) {
  const channels=await guild.channels.fetch();
  if (channels.has(retiredRoom)) return;
  const matches=[...channels.values()].filter(ch=>ch?.guildId===guild.id && panelChannel(ch));
  if (matches.length!==1) {
    console.log('NEXA MUSIC recovery · matching text rooms='+matches.length);
    return;
  }
  const [ch]=matches;
  const access=ch.permissionsFor(guild.members.me);
  if (!access?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.SendMessages,PermissionFlagsBits.EmbedLinks])) {
    console.log('NEXA MUSIC recovery · missing panel permission');
    return;
  }
  if (panelPublications.has(guild.id) || panelBindings.has(guild.id)) return;
  panelPublications.add(guild.id);
  try {
    const current=await music.getSettings(guild.id);
    if (current.panelChannelId!==retiredRoom || current.panelMessageId!==settings.panelMessageId) return;
    const recent=await ch.messages.fetch({limit:100,cache:false});
    let message=recent.find(item=>isPanelMessage(item,guild.client.user.id));
    const payload=musicPanel(guild,'hu',music.snapshot(guild.id));
    const core=require('./platform-core');
    const key='recover-music:'+retiredRoom;
    if (!message) {
      const job=await core.reserve(guild.id,guild.client.user.id,key,'music_recovery',{channel:ch.id});
      if (!job.fresh) return;
      message=await ch.send({...payload,nonce:'nm'+retiredRoom,enforceNonce:true});
    } else await editPanel(message,payload);
    if (message.channelId!==ch.id || message.author?.id!==guild.client.user.id) throw new Error('Unconfirmed music panel.');
    const saved=await core.query(`UPDATE nexabot_music_settings
      SET config=config || jsonb_build_object('panelChannelId',$2::text,'panelMessageId',$3::text),updated_at=NOW()
      WHERE guild_id=$1 AND config->>'panelChannelId'=$4 AND config->>'panelMessageId'=$5 RETURNING guild_id`,
      [guild.id,ch.id,message.id,retiredRoom,settings.panelMessageId]);
    if (!saved.rowCount) return;
    bindPanel(guild,message,'hu',payload);
    await core.finish(guild.id,key,'done',{channel:ch.id,message:message.id});
    console.log('NEXA MUSIC recovery · saved');
  } finally { panelPublications.delete(guild.id); }
}

async function restoreGuildPanel(guild, clicked) {
  if (panelBindings.has(guild.id) || panelPublications.has(guild.id)) return;
  const settings = await music.getSettings(guild.id);
  if (!clicked && guild.id===migratedGuild && settings.panelChannelId===retiredRoom && !guild.channels.cache.has(retiredRoom))
    return recoverGamingPanel(guild,settings);
  const saved = clicked && settings.panelChannelId === clicked.channelId && settings.panelMessageId === clicked.id;
  let message = saved ? clicked : await configuredMessage(guild, settings);
  if (!message) {
    const candidates = [...guild.channels.cache.values()].filter(channel =>
      channel.type === ChannelType.GuildText &&
      (settings.panelChannelId ? channel.id === settings.panelChannelId : channel.name === 'zene-parancs'));
    if (candidates.length !== 1) return;
    const [channel] = candidates;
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

function actionReply(action, state, t) {
  if (action === 'queue') return { embeds: [queueEmbed(state, t)], allowedMentions: { parse: [] } };
  if (action === 'nowplaying' || action === 'play') return {
    ...(action === 'play' ? replyPayload(acknowledgement(action, state, t)) : {}),
    embeds: [playbackEmbed(state, t, true)], allowedMentions: { parse: [] }
  };
  return replyPayload(acknowledgement(action, state, t));
}

async function searchReply(guild, userId, query, language, options = {}) {
  const tracks = await music.search(guild, userId, query, options);
  if (!tracks) return null;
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
  const embed = new EmbedBuilder().setColor(0x8176ef).setTitle(t('Zenetalálatok · Audius', 'Music results · Audius'))
    .setDescription(lines.join('\n\n')).setFooter({ text: t('Csak az választhat, aki a zenét kérte. A lista 3 percig érvényes.', 'Only the requester can select for 3 minutes.') });
  if (tracks[0].artworkUrl) embed.setThumbnail(tracks[0].artworkUrl);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)], allowedMentions: { parse: [] } };
}

async function linkAlternatives(interaction,error,language,t,channelId) {
  const query=music.alternativeQuery(error);
  if (query) {
    const result=await searchReply(interaction.guild,interaction.user.id,query,language,{channelId}).catch(()=>null);
    if (result) return {...result, content:t(
      'A linkhez nincs beállított hangforrás. Ezek hasonló Audius-találatok. Válaszd ki, melyiket indítsam.',
      'This link has no configured audio. Pick a similar recording from Audius below.')};
  }
  return replyPayload(errorMessage(error,t));
}

async function handleMusicMessage(message) {
  const { guild, author, member } = message;
  if (!guild || !author || author.bot || message.webhookId || message.system || !member?.voice?.channelId) return;
  const panel = panelBindings.get(guild.id);
  if (!panel || panel.message.channelId !== message.channelId || /^nexabot-(?:ticket|web-support)\|/i.test(message.channel?.topic || '')) return;
  const text = message.content?.trim();
  if (!text || text.length < 2 || text.length > 200 || /^[!/.#?]/.test(text) || /[\r\n]|<@|@everyone|@here|https?:\/\//i.test(text)) return;
  try {
    const result = await searchReply(guild, author.id, text, panel.language, { plainMessage: true });
    if (result) await message.reply({ ...result, allowedMentions: { parse: [], repliedUser: false } });
  } catch (error) {
    if (error.status === 404 || error.userSafe && error.status === 503) {
      await message.reply({ ...replyPayload(errorMessage(error, translate(panel.language))), allowedMentions: { parse: [], repliedUser: false } });
    }
  }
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
    return interaction.editReply(actionReply(action, state, t));
  } catch (error) {
    const room=error?.metadata && (interaction.options.getChannel?.(commandName==='zene'?'csatorna':'channel')?.id || selectedVoice(interaction));
    return interaction.editReply(await linkAlternatives(interaction,error,language,t,room));
  }
}

function legacyModal(action, language, t) {
  return new ModalBuilder().setCustomId(`${PREFIX}${action === 'search' ? 'submit_search' : 'submit_url'}:${language}`)
    .setTitle(action === 'search' ? t('Zenekeresés', 'Find music') : t('Lejátszás linkről', 'Play from link'))
    .addLabelComponents(new LabelBuilder().setLabel(action === 'search' ? t('Szám vagy előadó', 'Track or artist') : t('Forráshivatkozás', 'Source link'))
      .setTextInputComponent(new TextInputBuilder().setCustomId('value').setStyle(TextInputStyle.Short)
        .setMinLength(2).setMaxLength(action === 'search' ? 200 : 500).setRequired(true)));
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
  output.components = [new ActionRowBuilder().addComponents(link)];
}

async function handleMusicComponent(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith(PREFIX)) return false;
  const [name, suppliedLanguage] = id.slice(PREFIX.length).split(':');
  const language = ['hu', 'en'].includes(suppliedLanguage) ? suppliedLanguage : localeFor(interaction.guildId);
  const t = translate(language);
  const modern = name.startsWith('v2_');
  if (!interaction.guild || interaction.guild.id !== interaction.guildId || !validComponentMessage(interaction)
      || (modern && !isPanelMessage(interaction.message, interaction.client.user.id))) {
    await interaction.reply({ ...replyPayload(t('A NEXA zenepanelje a /zene panel paranccsal helyezhető ki.', 'Use /music panel to publish a NEXA music panel.')), flags: EPHEMERAL });
    return true;
  }
  if (interaction.isButton() && ['v2_search', 'search', 'url'].includes(name)) {
    await interaction.showModal(legacyModal(modern ? 'search' : name, language, t));
    return true;
  }
  await interaction.deferReply({ flags: EPHEMERAL });
  let output;
  try {
    if (interaction.isStringSelectMenu() && name === 'pick') {
      const state = await music.act(interaction.guild, interaction.user.id, 'play', { choice: interaction.values[0] });
      output = actionReply('play', state, t);
    } else if (interaction.isStringSelectMenu() && name === 'channel') {
      output = await rememberLegacyVoice(interaction, t);
    } else if (interaction.isModalSubmit() && name === 'submit_search') {
      output = await searchReply(interaction.guild, interaction.user.id, interaction.fields.getTextInputValue('value'), language,
        { channelId: selectedVoice(interaction) });
    } else if (interaction.isModalSubmit() && name === 'submit_url') {
      await checkPolicy(interaction, 'play');
      const state = await music.act(interaction.guild, interaction.user.id, 'play', {
        input: interaction.fields.getTextInputValue('value').trim(), channelId: selectedVoice(interaction)
      });
      output = actionReply('play', state, t);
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
      output = actionReply(volumeChange ? 'volume' : action, state, t);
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
  await interaction.editReply(output);
  return true;
}

module.exports = { buildMusicCommands, isMusicCommand, handleMusicCommand, handleMusicComponent, handleMusicMessage, musicPanel, ensureMusicPanel };
