const { ChannelType } = require('discord.js');

// Public configuration for the extra XP sources. Existing guilds keep message XP only.
const defaults = Object.freeze({
  messages: true, voice: false, voiceAmount: 10, voiceMinutes: 5, minMembers: 2,
  ignoreMuted: false, streamBonus: 0, reactions: false, reactionAmount: 3, reactionCooldown: 60
});
const limits = Object.freeze({
  voiceAmount: [1, 500], voiceMinutes: [1, 60], minMembers: [1, 25], streamBonus: [0, 500],
  reactionAmount: [1, 100], reactionCooldown: [15, 3600]
});

function activitySettings(input) {
  const values = { ...defaults };
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = input?.[key];
    if (typeof fallback === 'boolean') {
      if (typeof value === 'boolean') values[key] = value;
    } else {
      const [min, max] = limits[key];
      if (Number.isInteger(value) && value >= min && value <= max) values[key] = value;
    }
  }
  return values;
}

const channelLimits = Object.freeze({
  messageAmount: [0, 100], reactionAmount: [0, limits.reactionAmount[1]],
  voiceAmount: [0, limits.voiceAmount[1]], voiceMinutes: limits.voiceMinutes, streamBonus: limits.streamBonus
});
const channelTypes = [
  ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum,
  ChannelType.GuildMedia, ChannelType.GuildVoice
];
const voiceFields = ['voiceAmount', 'voiceMinutes', 'streamBonus'];
function channelKind(channel) {
  if (!channel || !channelTypes.includes(channel.type)) return null;
  return channel.type === ChannelType.GuildVoice ? 'voice' : 'text';
}

// Persist only explicit amounts. Missing fields follow subsequent changes to the guild defaults.
function channelSettings(input, guild = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Érvénytelen csatornalista.');
  const result = {};
  for (const [id, raw] of Object.entries(input)) {
    const channel = guild?.channels.cache.get(id);
    if (!/^\d{16,22}$/.test(id) || (guild && !channelKind(channel)) ||
        !raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (guild) throw new Error('Válassz egy létező szöveg- vagy hangcsatornát erről a szerverről.');
      continue;
    }
    const row = {};
    for (const [field, value] of Object.entries(raw)) {
      const range = Object.hasOwn(channelLimits, field) && channelLimits[field];
      if (!range || (guild && voiceFields.includes(field) && channelKind(channel) !== 'voice')) {
        if (guild) throw new Error('Hangidőt és megosztási bónuszt csak hangcsatornához adhatsz meg.');
        continue;
      }
      if (!Number.isInteger(value) || value < range[0] || value > range[1]) {
        if (guild) throw new Error(`A csatorna értéke ${range[0]} és ${range[1]} közötti egész szám legyen.`);
        continue;
      }
      row[field] = value;
    }
    if (Object.keys(row).length) result[id] = row;
  }
  return result;
}

function xpChannelId(channel, fallback) {
  return channel?.isThread?.() ? channel.parentId : channel?.id ?? fallback;
}

function effectiveXp(community, id) {
  const settings = community.channelXp?.[id] || {};
  const rules = { ...community.activityXp, ...settings };
  rules.xpMin = settings.messageAmount ?? community.xpMin;
  rules.xpMax = settings.messageAmount ?? community.xpMax;
  rules.messages = rules.messages && rules.xpMax > 0;
  rules.reactions = rules.reactions && rules.reactionAmount > 0;
  rules.voice = rules.voice && (rules.voiceAmount > 0 || rules.streamBonus > 0);
  // Never convert time from a cheaper channel to a higher award by switching rooms.
  if (voiceFields.some((key) => Object.hasOwn(settings, key))) rules.voiceBucket = id;
  return rules;
}

function xpRates(community, textId, voiceId) {
  const rules = effectiveXp(community, textId);
  const voice = effectiveXp(community, voiceId);
  const lines = [];
  const range = rules.xpMin === rules.xpMax ? rules.xpMin : `${rules.xpMin}–${rules.xpMax}`;
  if (rules.messages) lines.push(`Üzenet • ${range} XP / ${community.xpCooldownSeconds} mp`);
  if (voice.voice) {
    lines.push(`Hangcsatorna • ${voice.voiceAmount} XP / ${voice.voiceMinutes} perc, legalább ${voice.minMembers} fő${voice.ignoreMuted ? ', nyitott mikrofonnal' : ''}`);
    if (voice.streamBonus) lines.push(`Képernyőmegosztás • +${voice.streamBonus} XP / ${voice.voiceMinutes} perc`);
  }
  if (rules.reactions) lines.push(`Kapott reakció • ${rules.reactionAmount} XP üzenetenként egyszer, ${rules.reactionCooldown} mp várakozás`);
  if (!lines.length) lines.push('Minden XP-forrás ki van kapcsolva.');
  const count = Object.keys(community.channelXp || {}).length;
  if (count) lines.push(`Egyedi XP-beállítás • ${count} csatorna`);
  return lines.join('\n');
}

module.exports = {
  activitySettings, limits, xpRates, channelLimits, channelTypes, channelKind, channelSettings, xpChannelId, effectiveXp
};
