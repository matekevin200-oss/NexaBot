'use strict';

const { Client, Events, GatewayIntentBits, PermissionFlagsBits } = require('discord.js');

let secondClient = null;

// Discord keeps one voice state per user and guild. Only the main client
// receives commands. The second account supplies a separate gateway adapter.
async function start(primary) {
  const token = process.env.NEXA_MUSIC_SECOND_BOT_TOKEN?.trim().replace(/^Bot\s+/i, '');
  if (!token || secondClient) return;
  if (token === primary.token || token === process.env.DISCORD_TOKEN?.trim()) {
    console.warn('NEXA Music needs a distinct second bot account.');
    return;
  }
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
  secondClient = client;
  client.on(Events.Error, () => console.warn('NEXA Music second gateway error.'));
  client.once(Events.ClientReady, () => console.log('NEXA Music second voice client ready.'));
  try {
    await client.login(token);
  } catch {
    if (secondClient === client) secondClient = null;
    await client.destroy();
    console.warn('NEXA Music second bot login failed. Check NEXA_MUSIC_SECOND_BOT_TOKEN.');
  }
}

function guildFor(guild) {
  if (!secondClient?.isReady() || secondClient.user.id === guild.client.user.id) return null;
  const secondGuild = secondClient.guilds.cache.get(guild.id);
  return secondGuild?.available ? secondGuild : null;
}

function invite(guild) {
  if (!secondClient?.isReady() || guildFor(guild) || secondClient.user.id === guild.client.user.id) return null;
  const permissions = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect | PermissionFlagsBits.Speak;
  const params = new URLSearchParams({
    client_id: secondClient.user.id, scope: 'bot', permissions: String(permissions),
    guild_id: guild.id, disable_guild_select: 'true'
  });
  return 'https://discord.com/oauth2/authorize?' + params;
}

async function stop() {
  const client = secondClient;
  secondClient = null;
  await client?.destroy();
}

module.exports = { start, guildFor, invite, stop };
