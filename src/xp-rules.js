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

function xpRates(community) {
  const rules = community.activityXp;
  const lines = [];
  const { xpMin, xpMax, xpCooldownSeconds } = community;
  if (rules.messages) lines.push(`Üzenet • ${xpMin === xpMax ? xpMin : xpMin + '–' + xpMax} XP / ${xpCooldownSeconds} mp`);
  if (rules.voice) {
    lines.push(`Hangcsatorna • ${rules.voiceAmount} XP / ${rules.voiceMinutes} perc, legalább ${rules.minMembers} fő${rules.ignoreMuted ? ', nyitott mikrofonnal' : ''}`);
    if (rules.streamBonus) lines.push(`Képernyőmegosztás • +${rules.streamBonus} XP / ${rules.voiceMinutes} perc`);
  }
  if (rules.reactions) lines.push(`Kapott reakció • ${rules.reactionAmount} XP üzenetenként egyszer, ${rules.reactionCooldown} mp várakozás`);
  return lines.join('\n') || 'Minden XP-forrás ki van kapcsolva.';
}

module.exports = { activitySettings, limits, xpRates };
