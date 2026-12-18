const { MessageFlags, PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');
const { getGuildConfig, getModuleState, setGuildConfig } = require('./config');
const { xpRates, channelKind, channelSettings } = require('./xp-rules');

function safeSelfRole(role) {
  if (!role || role.managed) return false;
  const permissions = new PermissionsBitField(role.permissions?.bitfield ?? role.permissions ?? 0);
  return !permissions.any([
    P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks,
    P.BanMembers, P.KickMembers, P.ModerateMembers, P.ManageMessages, P.ViewAuditLog
  ]);
}

function rewardRoleIssue(guild, role, config) {
  if (!role || role.id === guild.id || role.managed) return 'Válassz egy létező, kézzel kiosztható rangot.';
  const protectedRoles = [
    config.roles.staff, config.roles.dashboard, ...config.tickets.agentRoleIds,
    ...Object.values(config.tickets.categoryRoleIds || {}).flat(), ...(config.documents?.managerRoleIds || [])
  ];
  if (!safeSelfRole(role) || protectedRoles.includes(role.id)) {
    return 'Kiemelt jogosultságú vagy személyzeti rang nem adható szintjutalomként.';
  }
  if (!role.editable) return 'A NEXA rangja legyen a jutalomrang felett, és kapjon Rangok kezelése jogot.';
  return null;
}

function canManageRewards(guild, actor) {
  return Boolean(actor && (actor.id === guild.ownerId ||
    (actor.permissions?.has(P.ManageGuild) && actor.permissions.has(P.ManageRoles))));
}

function canAssignReward(guild, actor, role) {
  return canManageRewards(guild, actor) &&
    (actor.id === guild.ownerId || actor.roles.highest.comparePositionTo(role) > 0);
}

// A deleted or inaccessible old role can still be removed without blocking unrelated saves.
function rewardSettingsIssue(guild, actor, config, previous) {
  const rewards = config.community.rewardRoles;
  if (rewards.length > 25) return 'Legfeljebb 25 jutalom állítható be.';
  const matches = (list, reward) => list.some((item) => item.level === reward.level && item.roleId === reward.roleId);
  if (rewards.length === previous.length && rewards.every((r) => matches(previous, r)) &&
      new Set(rewards.map((r) => r.roleId)).size === rewards.length) return null;
  if (!canManageRewards(guild, actor)) return 'A jutalmak módosításához Szerver kezelése és Rangok kezelése jog szükséges.';
  const seen = new Set();
  for (const reward of rewards) {
    if (!Number.isInteger(reward.level) || reward.level < 1 || reward.level > 1000) return 'A szint 1 és 1000 közötti egész szám legyen.';
    if (seen.has(reward.roleId)) return 'Egy rangot csak egy szinthez rendelhetsz.';
    seen.add(reward.roleId);
    if (matches(previous, reward)) continue;
    const role = guild.roles.cache.get(reward.roleId);
    const issue = rewardRoleIssue(guild, role, config);
    if (issue) return issue;
    if (!canAssignReward(guild, actor, role)) return 'Csak a legmagasabb rangod alatti rangot választhatsz.';
  }
  return null;
}

async function grantLevelRewards(member, level, config) {
  const granted = [];
  if (!member) return granted;
  for (const reward of config.community.rewardRoles) {
    if (reward.level > level || member.roles.cache.has(reward.roleId)) continue;
    const role = member.guild.roles.cache.get(reward.roleId);
    if (rewardRoleIssue(member.guild, role, config)) continue;
    try {
      await member.roles.add(role, `NEXA szintjutalom • ${reward.level}. szint`);
      granted.push(`<@&${role.id}>`);
    } catch (error) {
      console.warn('NEXA szintjutalom kiosztása sikertelen', member.guild.id, role.id, error.code || error.name);
    }
  }
  return granted;
}

function levelSettingsSummary(guild, config) {
  const state = getModuleState(guild.id, 'levels');
  const status = !state.planAllowed ? 'PRO vagy ULTIMATE csomag szükséges.' :
    state.remotelyDisabled ? 'Központilag kikapcsolva.' : state.enabled ? 'Bekapcsolva' : 'Kikapcsolva • /beallitas szintek aktiv:True';
  const { announceLevelUps, rewardRoles } = config.community;
  const channel = config.channels.levels ? `<#${config.channels.levels}>` : 'aktuális csatorna';
  const rows = rewardRoles.map(({ level, roleId }) => {
    const role = guild.roles.cache.get(roleId);
    const warning = rewardRoleIssue(guild, role, config) ? ' ⚠️' : '';
    return `${level}. szint → ${role ? `<@&${roleId}>` : 'törölt rang'}${warning}`;
  });
  return [
    `**Szintek** • ${status}`,
    xpRates(config.community),
    'Csatornánkénti XP • /beallitas csatorna-xp',
    `Értesítés • ${announceLevelUps ? channel : 'kikapcsolva'}`,
    ...rows,
    rows.some((row) => row.includes('⚠️')) ? '⚠️ Ezt a rangot a NEXA nem tudja kiosztani. Ellenőrizd a jogosultságokat és a rangsorrendet.' : '',
    'Jutalmak beállítása • /beallitas szint-rang'
  ].filter(Boolean).join('\n');
}

async function handleLevelSettings(interaction) {
  const { guild, options, member, user } = interaction;
  const config = getGuildConfig(guild.id);
  const community = { ...config.community };
  const next = { ...config, community, modules: { ...config.modules } };
  const reply = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  let message = '';
  if (options.getSubcommand() === 'csatorna-xp') {
    const id = options.getChannel('csatorna', true).id;
    const channel = guild.channels.cache.get(id);
    if (!channelKind(channel)) return reply('❌ Válassz egy szöveg- vagy hangcsatornát erről a szerverről.');
    const remove = options.getBoolean('torles');
    const fields = [
      ['messageAmount','uzenet-xp','Üzenet'], ['reactionAmount','reakcio-xp','Kapott reakció'],
      ['voiceAmount','hang-xp','Hangidő'], ['voiceMinutes','hang-perc','Időszak'],
      ['streamBonus','megosztas-xp','Megosztás']
    ];
    const changes = {};
    for (const [key, name] of fields) {
      const value = options.getInteger(name);
      if (value != null) changes[key] = value;
    }
    if (remove && Object.keys(changes).length) return reply('❌ Törléskor ne adj meg új értéket.');
    community.channelXp = { ...community.channelXp };
    if (remove) delete community.channelXp[id];
    else if (Object.keys(changes).length) {
      try {
        const row = { ...community.channelXp[id], ...changes };
        community.channelXp[id] = channelSettings({ [id]: row }, guild)[id];
      } catch (error) { return reply('❌ ' + error.message); }
    }
    const changed = remove || Object.keys(changes).length > 0;
    if (changed) await setGuildConfig(guild.id, next, { actorId: user.id });
    const row = community.channelXp[id] || {};
    const lines = fields.filter(([key]) => Object.hasOwn(row, key)).map(([key,,label]) =>
      `${label} • ${row[key]} ${key === 'voiceMinutes' ? 'perc' : 'XP'}`);
    return reply([
      `${changed ? '✅ Mentve' : 'XP'} • <#${id}>`,
      lines.join('\n') || 'A szerver alapértékei érvényesek.',
      'Csak a /beallitas szintek alatt bekapcsolt forrásokért jár XP.',
      channel.id === guild.afkChannelId ? 'Az AFK-csatornában nincs hangidőért járó XP.' : '',
      channel.id === config.channels.ai ? 'Az AI-csatornában nincs szöveges XP.' : '',
      config.modules.levels ? '' : 'A szintrendszer jelenleg ki van kapcsolva.'
    ].filter(Boolean).join('\n'));
  } else if (options.getSubcommand() === 'szint-rang') {
    const level = options.getInteger('szint', true);
    const roleId = options.getRole('rang', true).id;
    const remove = options.getBoolean('torles');
    const existing = community.rewardRoles.find((reward) => reward.roleId === roleId);
    if (remove && existing?.level !== level) return reply('❌ Ehhez a szinthez nincs ilyen jutalom.');
    community.rewardRoles = community.rewardRoles.filter((reward) => reward.roleId !== roleId);
    if (!remove) community.rewardRoles.push({ level, roleId });
    const error = rewardSettingsIssue(guild, member, next, config.community.rewardRoles);
    if (error) return reply('❌ ' + error);
    message = remove ? '✅ A jutalmat töröltem. A kiosztott rangok megmaradnak.' :
      `✅ A(z) ${level}. szinttől járó rang • <@&${roleId}>`;
  } else {
    const active = options.getBoolean('aktiv');
    const announce = options.getBoolean('ertesites');
    const min = options.getInteger('minimum');
    const max = options.getInteger('maximum');
    const cooldown = options.getInteger('varakozas');
    const sources = {
      messages: options.getBoolean('uzenetek'), voice: options.getBoolean('hang'),
      voiceAmount: options.getInteger('hang-xp'), voiceMinutes: options.getInteger('hang-perc'),
      minMembers: options.getInteger('letszam'), ignoreMuted: options.getBoolean('nemitott-kizaras'),
      streamBonus: options.getInteger('megosztas-xp'), reactions: options.getBoolean('reakciok'),
      reactionAmount: options.getInteger('reakcio-xp'), reactionCooldown: options.getInteger('reakcio-varakozas')
    };
    if ([active, announce, min, max, cooldown, ...Object.values(sources)].every((v) => v == null)) {
      return reply(levelSettingsSummary(guild, config));
    }
    const state = getModuleState(guild.id, 'levels');
    if (active && !state.planAllowed) return reply('❌ A szintrendszerhez PRO vagy ULTIMATE csomag szükséges.');
    if (active && state.remotelyDisabled) return reply('❌ A szintrendszer központilag ki van kapcsolva.');
    next.modules.levels = active ?? config.modules.levels;
    community.announceLevelUps = announce ?? community.announceLevelUps;
    community.xpMin = min ?? community.xpMin;
    community.xpMax = max ?? community.xpMax;
    community.xpCooldownSeconds = cooldown ?? community.xpCooldownSeconds;
    community.activityXp = { ...community.activityXp };
    for (const [key, value] of Object.entries(sources)) if (value != null) community.activityXp[key] = value;
    if (community.xpMin > community.xpMax) return reply('❌ A minimum XP nem lehet nagyobb a maximumnál.');
    message = '✅ A szintbeállításokat mentettem.';
  }
  const saved = await setGuildConfig(guild.id, next, { actorId: user.id });
  return reply(message + '\n' + levelSettingsSummary(guild, saved));
}

module.exports = {
  safeSelfRole, rewardRoleIssue, canManageRewards, canAssignReward, rewardSettingsIssue,
  grantLevelRewards, handleLevelSettings
};
