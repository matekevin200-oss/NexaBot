const { PermissionFlagsBits, PermissionsBitField } = require('discord.js');
const core = require('./platform-core');

function permissions(guild, roles, channel) {
  const net = new PermissionsBitField([guild.roles.everyone.permissions, ...roles.map(role => role.permissions)]);
  if (net.has(PermissionFlagsBits.Administrator, false)) return new PermissionsBitField(PermissionsBitField.All);
  if (!channel) return net;
  const overrides = channel.permissionOverwrites.cache;
  const all = overrides.get(guild.id);
  if (all) net.remove(all.deny).add(all.allow);
  const selected = roles.map(role => overrides.get(role.id)).filter(overwrite => overwrite?.type === 0);
  return net.remove(selected.map(overwrite => overwrite.deny)).add(selected.map(overwrite => overwrite.allow));
}

function select(guild, roles, ids) {
  if (!Array.isArray(ids) || ids.length > 25) core.fail(400, 'Choose at most 25 roles / Legfeljebb 25 rangot válassz.');
  return [...new Set(ids)].map(id => {
    const role = roles.get(core.id(id));
    if (!role || role.managed || role.id === guild.id) core.fail(400, 'Invalid virtual role / Érvénytelen virtuális rang.');
    return role;
  });
}

async function compare(guild, actor, { before, after, channelId }) {
  await core.manager(guild, actor);
  const roles = await guild.roles.fetch();
  let channel = null;
  if (channelId) {
    channel = await guild.channels.fetch(core.id(channelId)).catch(() => null);
    if (!channel || channel.guild?.id !== guild.id || !channel.permissionOverwrites?.cache) {
      core.fail(400, 'Choose a server channel with permission overwrites / Válassz jogosultság-felülírással rendelkező szervercsatornát.');
    }
  }

  const original = permissions(guild, select(guild, roles, before), channel);
  const proposed = permissions(guild, select(guild, roles, after), channel);
  const result = { granted: [], removed: [], retained: [] };
  for (const [name, flag] of Object.entries(PermissionFlagsBits)) {
    const hasBefore = original.has(flag, false);
    const hasAfter = proposed.has(flag, false);
    if (hasAfter) result[hasBefore ? 'retained' : 'granted'].push(name);
    else if (hasBefore) result.removed.push(name);
  }
  return result;
}

module.exports = { compare, select, permissions };
