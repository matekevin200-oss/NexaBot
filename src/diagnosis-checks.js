'use strict';

const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const config = require('./config');
const { NAMES } = require('./constants');
const community = require('./community');
const { rewardRoleIssue } = require('./level-rewards');
const { voiceExclusion } = require('./voice-xp');
const { ticketOptions } = require('./workflow-options');

const blocked = (code, fact, next) => ({ status: 'blocked', code, fact, next });
const ready = (fact, next) => ({ status: 'ready', code: 'ready', fact, next });
const hint = (code, fact, next) => ({ status: 'hint', code, fact, next });
const unknown = t => ({ status: 'unknown', code: 'unavailable',
  fact: t('Ezt most nem tudtam ellenőrizni.', 'Could not verify this check.'),
  next: t('Próbáld újra egy perc múlva.', 'Retest in one minute.') });

const join = t => blocked('room', t('Nem vagy normál hangcsatornában.', 'You are not in a regular voice channel.'),
  t('Lépj be egy hangcsatornába, majd tesztelj újra.', 'Join a voice channel and retest.'));

async function voiceXp(ctx, stream) {
  const { guild, voice, t, rules, progress } = ctx;
  if (!rules.voice) return blocked('disabled', t('A hangcsatornás XP ki van kapcsolva.', 'Voice XP is off.'),
    t('A szerver kezelője a Szintek alatt kapcsolhatja be.', 'A manager can enable it under Levels.'));
  if (stream && !rules.streamBonus) return blocked('bonus', t('A képernyőmegosztás bónusza 0 XP.', 'Screen sharing awards 0 bonus XP.'),
    t('A Szintek alatt állítható be pozitív bónusz.', 'Set a positive bonus under Levels.'));
  const reason = voiceExclusion(guild, voice, rules);
  if (reason === 'room') return join(t);
  if (reason === 'member') return unknown(t);
  if (reason === 'afk') return blocked('afk', t('Az AFK-szobában nem gyűlik XP.', 'The AFK channel earns no XP.'),
    t('Lépj át egy másik hangcsatornába.', 'Switch to another voice channel.'));
  if (reason === 'deaf') return blocked('deaf', t('A bejövő hang le van tiltva.', 'You are deafened.'),
    voice.serverDeaf ? t('Kérj feloldást a stafftól.', 'Ask staff to undeafen you.') : t('Kapcsold vissza a fejhallgatót.', 'Undeafen yourself.'));
  if (reason === 'mute') return blocked('mute', t('Itt csak bekapcsolt mikrofonnal jár XP.', 'This server requires an unmuted microphone.'),
    voice.serverMute ? t('Kérj feloldást a stafftól.', 'Ask staff to unmute you.') : t('Ha szeretnél beszélni, oldd fel a némítást.', 'Unmute when you are ready to talk.'));
  let count = 0;
  for (const other of guild.voiceStates.cache.values()) {
    if (other.channel?.id === voice.channel.id && !voiceExclusion(guild, other, rules)) count++;
  }
  if (count < rules.minMembers) {
    const missing = rules.minMembers - count;
    return blocked('people', t(`Beszámítható tagok száma **${count}/${rules.minMembers}**.`, `Eligible members **${count}/${rules.minMembers}**.`),
      t(`Még ${missing} aktív tag kell. A botok és a letiltott hangú tagok nem számítanak.`,
        `You need ${missing} more eligible member(s). Bots and deafened members do not count.`));
  }
  if (stream && !voice.streaming) return blocked('share', t('Nem látok aktív képernyőmegosztást.', 'No screen share is active.'),
    t('Indíts képernyőmegosztást a hangcsatornában.', 'Start sharing your screen in voice.'));
  const ms = (await progress())[stream ? 'stream' : 'voice'];
  const amount = stream ? rules.streamBonus : rules.voiceAmount;
  const seconds = Math.floor(ms / 1000), total = rules.voiceMinutes * 60;
  const bar = '▰'.repeat(Math.floor(10 * seconds / total)).padEnd(10, '▱');
  return ready(t(`Most jogosult vagy. **+${amount} XP** / ${rules.voiceMinutes} perc`, `Eligible now. **+${amount} XP** per ${rules.voiceMinutes} min`),
    t(`${bar}  ${seconds}/${total} mp mentve. A számláló kb. félpercenként frissül.`,
      `${bar}  ${seconds}/${total}s saved. Progress updates about every 30 seconds.`));
}

async function textXp({ i, t, rules, settings, progress }, reaction) {
  const { xpMin, xpMax, xpCooldownSeconds } = settings.community;
  if (!(reaction ? rules.reactions : rules.messages)) return blocked('disabled',
    t('Ez az XP-forrás ki van kapcsolva.', 'This XP source is off.'),
    t('A szerver kezelője a Szintek alatt engedélyezheti.', 'A manager can enable it under Levels.'));
  if (community.isAiMessage(i, settings)) return blocked('excluded', t('Ebben az AI-csatornában nem jár XP.', 'This AI channel does not award XP.'),
    t('Próbáld ki egy normál beszélgetésben.', 'Try a regular chat channel.'));
  const wait = reaction ? (await progress()).reactionWait : community.messageXpWait(i.guildId, i.user.id);
  if (wait) return blocked('wait', t(`Még **${wait} mp** a várakozási idő.`, `**${wait}s** left on cooldown.`),
    t('A lejárat után új üzenettel próbáld.', 'Try a new message after the cooldown.'));
  if (reaction) return ready(t(`+${rules.reactionAmount} XP **kapott** reakcióért, ${rules.reactionCooldown} mp várakozással.`,
    `+${rules.reactionAmount} XP for a reaction **received**, with a ${rules.reactionCooldown}s cooldown.`),
    t('Másik tag reagáljon a 24 óránál frissebb üzenetedre. Üzenetenként egyszer jár XP.',
      'Another member must react to your message within 24 hours. Only one award per message.'));
  return ready(t(`Üzenetenként ${xpMin}–${xpMax} XP, ${xpCooldownSeconds} mp várakozással.`,
    `${xpMin}–${xpMax} XP per message, with a ${xpCooldownSeconds}s cooldown.`),
    t('Küldj egy normál üzenetet, majd nézd meg a /szint paranccsal.', 'Send a normal message, then check /rank.'));
}

async function rewards({ guild, member, settings, t, rules, target }) {
  const xp = await community.userXp(guild.id, member.id);
  const level = community.levelForXp(xp);
  const milestones = [...settings.community.rewardRoles].sort((a, b) => a.level - b.level);
  const missing = milestones.filter(r => r.level <= level && !member.roles.cache.has(r.roleId));
  const invalid = missing.find(r => rewardRoleIssue(guild, guild.roles.cache.get(r.roleId), settings));
  if (invalid) {
    const role = guild.roles.cache.get(invalid.roleId);
    return blocked('role', t(`${invalid.level}. szint · A jutalom már járna, de nem osztható ki.`,
      `Your level ${invalid.level} reward cannot be assigned.`),
    role && !role.managed && !role.editable ?
      t('A staff tegye a NEXA rangját a jutalom fölé, és ellenőrizze a Rangok kezelése jogot.',
        'Staff should move NEXA above the reward and check Manage Roles.') :
      t('A staff válasszon létező, biztonságos jutalomrangot.', 'Staff should choose an existing, safe reward role.'));
  }
  if (missing.length) return hint('pending', t('Elérted a jutalomszintet, a rang még hiányzik.', 'Your reward is due but has not been granted.'),
    t('A következő XP-jóváíráskor a bot megpróbálja kiosztani. Utána tesztelj újra.',
      'NEXA retries on the next XP award. Retest afterwards.'));
  const next = target || milestones.find(r => r.level > level)?.level || level + 1;
  const need = community.xpForNextLevel(next - 1) - xp;
  const info = t(`**${xp} XP** · ${level}. szint`, `**${xp} XP** · level ${level}`);
  if (need <= 0) return ready(info, milestones.some(r => r.level === next) ?
    t('Az elért jutalomrangjaid megvannak.', 'You have all earned reward roles.') :
    t('Erre a szintre nincs jutalomrang beállítva.', 'There is no reward role at this level.'));
  const ways = [];
  if (rules.voice) {
    const minutes = Math.ceil(need / rules.voiceAmount) * rules.voiceMinutes;
    ways.push(t(`${minutes} perc jogosult hangidő`, `${minutes} eligible voice minutes`));
  }
  if (rules.messages) {
    const min = Math.ceil(need / settings.community.xpMax), max = Math.ceil(need / settings.community.xpMin);
    ways.push(t(`${min}–${max} jóváírt üzenet`, `${min}–${max} credited messages`));
  }
  if (rules.reactions) ways.push(t(`${Math.ceil(need / rules.reactionAmount)} kapott reakció jutalma`,
    `${Math.ceil(need / rules.reactionAmount)} reaction awards`));
  const forecast = ways.length ? t(`Becslés bónusz nélkül · ${ways.join(' vagy ')}.`, `Estimate without bonuses · ${ways.join(' or ')}.`)
    : t('Minden XP-forrás ki van kapcsolva.', 'All XP sources are off.');
  const reward = milestones.some(r => r.level === next);
  return hint('progress', info + t(` · cél · ${next}. szint, még **${need} XP**.`, ` · **${need} XP** to level ${next}.`),
    (reward ? t('🏅 Jutalomrang jár érte. ', '🏅 Includes a reward role. ') :
      t('Ehhez a szinthez nincs rang. ', 'No role at this level. ')) + forecast);
}

async function music({ guild, voice, t, member }, control) {
  const room = voice?.channel;
  if (room?.type !== ChannelType.GuildVoice) return join(t);
  if (!room.permissionsFor(member)?.has([P.ViewChannel, P.Connect])) return blocked('join',
    t('Nincs hozzáférésed ehhez a hangcsatornához.', 'You lack access to this voice channel.'),
    t('Ellenőriztesd a csatlakozási jogodat.', 'Ask staff to check your Connect permission.'));
  if (!control && voice.deaf) return blocked('deaf', t('A bejövő hang le van tiltva.', 'You are deafened.'),
    voice.serverDeaf ? t('Kérj feloldást a stafftól.', 'Ask staff to undeafen you.') : t('Kapcsold vissza a fejhallgatót.', 'Undeafen yourself.'));
  const state = await require('./music-player').inspectPlayer(guild, member, room, control);
  const issue = {
    policy: [t('A zenevezérlés korlátozva van.', 'Music control is restricted.'), t('A staff nézze meg a /music és /play jogosultságait.', 'Ask staff to check /music and /play access.')],
    dj: [t('A vezérléshez DJ-rang kell.', 'Music control requires a DJ role.'), t('Kérj segítséget egy DJ-től.', 'Ask a DJ to start playback.')],
    busy: [t('Mindkét lejátszó foglalt.', 'Both players are busy.'), t('Várd meg, amíg felszabadul egy lejátszó.', 'Wait for a player to become available.')],
    second: [t('Ehhez a szobához nincs szabad lejátszó.', 'No player is available for this room.'), t('Két egyidejű szobához a második NEXA zenei bot is kell.', 'Two simultaneous rooms require a second NEXA music bot.')]
  }[state.issue];
  if (issue) return blocked(state.issue, ...issue);
  if (!state.bot) return unknown(t);
  const permissions = room.permissionsFor(state.bot);
  const missing = [[P.ViewChannel, t('Megtekintés', 'View Channel')], [P.Connect, t('Csatlakozás', 'Connect')],
    [P.Speak, t('Beszéd', 'Speak')]].filter(([bit]) => !permissions?.has(bit)).map(([,label]) => label);
  if (missing.length) return blocked('rights', t('Hiányzó botjogok · ', 'Missing bot permissions · ') + missing.join(', '),
    t('A staff ellenőrizze a hangcsatorna jogosultságait.', 'Staff should check the voice channel permissions.'));
  const botVoice = guild.voiceStates.cache.get(state.bot.id);
  if (botVoice?.channelId === room.id && botVoice.serverMute) return blocked('muted',
    t('A szerver elnémította a lejátszót.', 'The server muted the player.'), t('A staff oldja fel a némítást.', 'Ask staff to unmute the player.'));
  if (state.volume === 0) return blocked('zero', t('A lejátszó hangereje 0%.', 'Player volume is 0%.'),
    t('A DJ emelje meg a hangerőt a /volume paranccsal.', 'Ask a DJ to raise the volume with /volume.'));
  if (state.status === 'paused') return blocked('paused', t('Szünetel a lejátszás.', 'Playback is paused.'),
    t('Folytatás a /resume paranccsal.', 'Use /resume to continue.'));
  if (state.status === 'error') return blocked('source', t('A legutóbbi lejátszás hibát jelzett.', 'The player reported an error.'),
    t('Próbálj ki másik forrást a /play paranccsal.', 'Try a different source with /play.'));
  if (state.status === 'playing' && state.connected) return ready(t(`Lejátszás aktív · ${state.volume}% hangerő.`, `Playing · ${state.volume}% volume.`),
    t('Ha néma, ellenőrizd a bot helyi hangerejét és a Discord kimeneti eszközét.',
      'If silent, check the bot’s local volume and your Discord output device.'));
  if (state.status !== 'idle') return hint('connecting', t('A kapcsolat még nem állt fel teljesen.', 'The connection is not ready yet.'),
    t('Tesztelj újra pár másodperc múlva.', 'Retest in a few seconds.'));
  return hint('idle', t('Ebben a hangcsatornában most nem szól zene.', 'No music is playing in your voice channel.'),
    t('Indíts egy számot a /play paranccsal.', 'Start a track with /play.'));
}

async function tickets({ guild, member, settings, t }) {
  if (!config.moduleEnabled(guild.id, 'tickets')) return blocked('disabled', t('A ticketek ki vannak kapcsolva.', 'Tickets are disabled.'),
    t('A szerver kezelője engedélyezheti a ticketmodult.', 'Ask a manager to enable tickets.'));
  if (!await config.dbQuery('SELECT 1 AS ready')) return unknown(t);
  const policy = ticketOptions(settings.tickets);
  const active = [...guild.channels.cache.values()].filter(ch => ch.topic?.startsWith(`nexabot-ticket|${member.id}|`) && !ch.name.startsWith('lezart-'));
  if (active.length >= policy.maxOpenPerUser) return blocked('limit',
    t(`Elérted a korlátot · ${active.length}/${policy.maxOpenPerUser} nyitott ügy.`, `Open ticket limit reached · ${active.length}/${policy.maxOpenPerUser}.`),
    t('Folytasd a meglévő ügyedet, vagy kérd a lezárását.', 'Continue your existing case or ask staff to close it.'));
  if (!guild.members.me) return unknown(t);
  if (!guild.members.me.permissions.has(P.ManageChannels)) return blocked('channels',
    t('A bot nem tud új csatornát létrehozni.', 'The bot cannot create a channel.'),
    t('A staff ellenőrizze a Csatornák kezelése jogot.', 'Ask staff to check Manage Channels.'));
  const staff = config.configuredRole(guild, 'staff', NAMES.staffRole);
  const roles = policy.categoryRoleIds.support?.length ? policy.categoryRoleIds.support : [staff?.id, ...policy.agentRoleIds];
  if (!roles.some(id => guild.roles.cache.has(id))) return blocked('staff',
    t('A segítségkéréshez hiányzik az ügyintézői rang.', 'The support category lacks an agent role.'),
    t('A szerver kezelője állítson be ügyintézői rangot.', 'A manager should configure a support role.'));
  return ready(t(`Nyitott ügyek · ${active.length}/${policy.maxOpenPerUser}. A fő feltételek teljesülnek.`,
    `Open tickets · ${active.length}/${policy.maxOpenPerUser}. Basic checks passed.`),
    t('Nyiss ügyet a szerver ticketpaneljén. Az egyes kategóriák feltételei eltérhetnek.',
      'Try the server ticket panel. Individual categories may have different requirements.'));
}

async function inspect({ i, t, member }, topics, target) {
  const guild = i.guild;
  const settings = config.getGuildConfig(guild.id);
  const rules = settings.community.activityXp;
  let progress;
  const ctx = { i, t, guild, settings, member, rules, target, voice: guild.voiceStates.cache.get(member.id),
    progress: () => (progress ??= community.xpProgress(guild.id, member.id, rules)) };
  async function check(topic) {
    if (topic === 'tickets') return tickets(ctx);
    if (topic === 'play' || topic === 'sound') return music(ctx, topic === 'play');
    if (!config.moduleEnabled(guild.id, 'levels')) return blocked('disabled',
      t('A szintrendszer ki van kapcsolva.', 'Levels are disabled.'),
      t('A szerver kezelője a Moduloknál kapcsolhatja be.', 'A manager can enable Levels under Modules.'));
    if (topic === 'rewards') return rewards(ctx);
    if (topic === 'messages' || topic === 'reactions') return textXp(ctx, topic === 'reactions');
    return voiceXp(ctx, topic === 'stream');
  }
  return Promise.all(topics.map(async topic => ({ topic, ...await check(topic).catch(() => unknown(t)) })));
}

module.exports = { inspect };
