const { syncBelvGuildCommands } = require('./belv-roster');
require('dotenv').config();
const { buildTicketCommand }=require('./ticket-operations');
const {
  ActivityType,
  Client,
  Events,
  GatewayIntentBits,
  Options,
  Partials,
  REST,
  Routes
} = require('discord.js');
const { handleInteraction } = require('./interactions');
const { registerEvents } = require('./events');
const { buildSecurityCommand, registerSecurity } = require('./security');
const { buildSettingsCommand, buildRpCommands, startDashboardServer, forceCommandLocale } = require('./dashboard');
const {
  initConfigStore,
  getBotOwnerId,
  checkDatabaseConnection,
  closeConfigStore
} = require('./config');
const { buildAiCommand } = require('./ai');
const { buildShiftCommand } = require('./shifts');
const { communityCommands, restoreGiveaways } = require('./community');
const { moderationCommands } = require('./moderation');
const { buildHelpCommand } = require('./help');
const { engagementCommands, startEngagementJobs } = require('./engagement');
const { recordError, pruneTelemetry } = require('./telemetry');
const { createRuntimeSupervisor, positiveInteger } = require('./runtime');
const { buildChronoGuardCommand, startChronoGuardJobs } = require('./chronoguard');
const { buildAegisCommand } = require('./aegis');
const { retireLegacyCommands } = require('./platform-update');
const {
  buildCiaSetupCommand,
  buildSupportSetupCommand,
  registerCiaCommandInOwnerGuilds,
  registerSupportCommandInOwnerGuilds,
  SUPPORT_GUILD_ID
} = require('./support-server');
const { localizeCommandJson } = require('./command-localizations');
const gameVoice = require('./game-voice-discord');
const power = require('./next-power');

const requiredVariables = ['DISCORD_TOKEN', 'CLIENT_ID'];
const missingVariables = requiredVariables.filter((name) => !process.env[name]);
if (missingVariables.length) {
  console.error(`Hiányzó környezeti változók: ${missingVariables.join(', ')}`);
  process.exit(1);
}

const client = new Client({
  shards: process.env.SHARD_COUNT ? Array.from({ length: Math.max(1, Number.parseInt(process.env.SHARD_COUNT, 10) || 1) }, (_, index) => index) : 'auto',
  shardCount: Math.max(1, Number.parseInt(process.env.SHARD_COUNT || '1', 10) || 1),
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildScheduledEvents,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User, Partials.GuildMember],
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 100,
    ReactionManager: 100,
    GuildMemberManager: {
      maxSize: 10_000,
      keepOverLimit: (member) => member.id === member.client.user.id
    }
  }),
  sweepers: {
    messages: { interval: 300, lifetime: 1800 },
    users: { interval: 1800, filter: () => (user) => user.bot && user.id !== user.client.user.id }
  }
});

const discordRequest = client.rest.request.bind(client.rest);
client.rest.request = (options) => {
  if (power.isPaused() && options.method !== 'GET') {
    return Promise.reject(Object.assign(new Error('NEXA is paused by its owner.'),{code:'NEXA_PAUSED'}));
  }
  return discordRequest(options);
};

async function registerCommands(readyClient) {
  const launchSignature=require('./launch-discord').signature();
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  await rest.put(
    Routes.applicationCommands(process.env.CLIENT_ID),
    {
      body: [...new Map([
        ...require('./new-year').buildCommands(),
        require('./capsule-ui').buildCommand(),
        buildSettingsCommand(),
        ...buildRpCommands(),
        buildSecurityCommand(),
        buildAiCommand(),
        buildShiftCommand(),
        require('./emergency-hamburg-discord').buildCommand(),
        buildHelpCommand(),
        buildTicketCommand(),
        buildChronoGuardCommand(),
        buildAegisCommand(),
        require('./staff-workflow').buildCommand(),
        buildSupportSetupCommand(),
        require('./update-announcements').buildCommand(),
        ...engagementCommands(),
        require('./platform-moderation').command(),
        ...require('./music').buildMusicCommands(),
        ...require('./voice-rooms').buildCommands(),
        gameVoice.buildCommand(),
        ...moderationCommands(),
        ...require('./launch-discord').definitions(),
        require('./arena-discord').buildCommand(),
        require('./lfg').buildCommand(),
        ...communityCommands()
      ].map((item) => [item.name, item])).values()].map((item) => localizeCommandJson(item.toJSON()))
    }
  );

  require('./launch-discord').registered(launchSignature);
  const lfgPayload = localizeCommandJson(require('./lfg').buildCommand().toJSON());
  for (const guild of readyClient.guilds.cache.values()) {
    try {
      await rest.post(Routes.applicationGuildCommands(process.env.CLIENT_ID, guild.id), { body: lfgPayload });
    } catch (error) {
      console.error(`A /csapatkereso guild-regisztrációja sikertelen (${guild.id}):`, error.message);
      await recordError(error, { command: 'lfg_guild_registration', guildId: guild.id });
    }
  }

  let gameVoiceCount = 0;
  for (const guild of readyClient.guilds.cache.values()) {
    try {
      await gameVoice.syncGuildCommand(guild);
      gameVoiceCount++;
    } catch (error) {
      console.error(`A /jatekvc szerverregisztrációja sikertelen (${guild.id}):`, error.message);
      await recordError(error, { command: 'game_voice_guild_registration', guildId: guild.id });
    }
  }
  console.log(`A /jatekvc szerverregisztrációja kész (${gameVoiceCount}/${readyClient.guilds.cache.size}).`);

  // Global slash-command updates can take a while to propagate in Discord.
  // Publish the complete /nexa command at guild scope as well so `/nexa elo`
  // appears immediately without replacing any of the guild's other commands.
  const nexaGuildPayload = localizeCommandJson(buildAiCommand().toJSON());
  for (const guild of readyClient?.guilds?.cache?.values?.() || []) {
    try {
      await rest.post(Routes.applicationGuildCommands(process.env.CLIENT_ID, guild.id), {
        body: nexaGuildPayload
      });
      console.log(`A /nexa parancs azonnali guild-regisztrációja kész: ${guild.id}`);
    } catch (error) {
      console.error(`A /nexa guild-regisztrációja sikertelen (${guild.id}):`, error);
      await recordError(error, { command: 'nexa_guild_registration', guildId: guild.id });
    }
  }

  // Keep the five role selectors available immediately in every server; global
  // command-option changes can otherwise take Discord some time to propagate.
  const rolePanelCommand = localizeCommandJson(communityCommands().find((command) => command.name === 'rangpanel').toJSON());
  for (const guild of readyClient?.guilds?.cache?.values?.() || []) {
    try {
      const route = Routes.applicationGuildCommands(process.env.CLIENT_ID, guild.id);
      const registered = await rest.get(route);
      const existing = Array.isArray(registered) ? registered.find((command) => command.name === 'rangpanel') : null;
      if (existing?.id) {
        await rest.patch(Routes.applicationGuildCommand(process.env.CLIENT_ID, guild.id, existing.id), { body: rolePanelCommand });
      } else {
        await rest.post(route, { body: rolePanelCommand });
      }
      console.log(`A /rangpanel azonnali guild-regisztrációja kész: ${guild.id}`);
      // Older guild-specific settings commands shadow the updated global command.
      for (const command of Array.isArray(registered) ? registered : []) {
        if (!['settings', 'beallitas'].includes(command.name) || !command.options?.some((o) => o.name === 'attekintes')) continue;
        if (command.options.find((o) => o.name === 'szintek')?.options?.some((o) => o.name === 'hang-xp')) continue;
        const body = forceCommandLocale(localizeCommandJson(buildSettingsCommand().toJSON()), command.name === 'settings' ? 'en' : 'hu');
        await rest.patch(Routes.applicationGuildCommand(process.env.CLIENT_ID, guild.id, command.id), { body })
          .catch((error) => recordError(error, { command: 'level_settings_registration', guildId: guild.id }));
      }
    } catch (error) {
      console.error(`A /rangpanel guild-regisztrációja sikertelen (${guild.id}):`, error);
      await recordError(error, { command: 'rangpanel_guild_registration', guildId: guild.id });
    }
  }

  const ownerGuildRegistration = await registerSupportCommandInOwnerGuilds({
    rest,
    guilds: readyClient?.guilds?.cache,
    applicationId: process.env.CLIENT_ID,
    ownerId: process.env.BOT_OWNER_ID || process.env.OWNER_ID
  });
  for (const failure of ownerGuildRegistration.failed) {
    console.error(`A /support-szerver azonnali regisztrációja sikertelen (${failure.guildId}):`, failure.error);
    await recordError(failure.error, {
      command: 'support_server_guild_registration',
      guildId: failure.guildId
    });
  }
  if (ownerGuildRegistration.registered.length) {
    console.log(`A /support-szerver parancs azonnal regisztrálva: ${ownerGuildRegistration.registered.join(', ')}`);
  } else {
    console.warn('A /support-szerver azonnali regisztrációjához nem található BOT_OWNER_ID által tulajdonolt szerver.');
  }

  const ciaGuildRegistration = await registerCiaCommandInOwnerGuilds({
    rest,
    guilds: readyClient?.guilds?.cache,
    applicationId: process.env.CLIENT_ID,
    ownerId: process.env.BOT_OWNER_ID || process.env.OWNER_ID
  });
  for (const failure of ciaGuildRegistration.failed) {
    console.error(`A /cia azonnali regisztrációja sikertelen (${failure.guildId}):`, failure.error);
    await recordError(failure.error, { command: 'cia_guild_registration', guildId: failure.guildId });
  }
  if (ciaGuildRegistration.registered.length) {
    console.log(`A /cia tulajdonosi parancs azonnal regisztrálva: ${ciaGuildRegistration.registered.join(', ')}`);
  } else {
    console.warn('A /cia parancshoz nem található olyan szerver, ahol a BOT_OWNER_ID fiók Rendszergazda vagy szervertulajdonos.');
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  const evolution=require('./evolution-theme');
  const aiConfig=require('./config');
  try {
    const changed=await require('./ai-member-rollout').activate(readyClient,aiConfig);
    if(changed)console.log(`NEXA AI modules activated once: ${changed}`);
  } catch(error) {
    console.error('NEXA member AI rollout failed',error.code||'storage');
  }
  const aiSettings=aiConfig.getOwnerSettings();
  const activeAi=[...readyClient.guilds.cache.values()].filter(guild=>
    !aiSettings.blacklistedGuilds.includes(guild.id) && aiConfig.moduleEnabled(guild.id,'ai')).length;
  console.log(`NEXA member AI: ${aiSettings.aiGlobalAccess?'members':'allowlist'}, active modules ${activeAi}/${readyClient.guilds.cache.size}`);
  evolution.start(readyClient);
  require('./server-learning').start(readyClient);
  voiceXp = require('./voice-xp').startVoiceXp(readyClient);
  networkReminders = require('./network-events').startReminders(readyClient);
  hamburgReports = require('./emergency-hamburg-reports').startReports(readyClient);
  require('./voice-rooms').restore(readyClient).catch((error) => console.error('Hangszobák visszaállítása sikertelen:', error));
  require('./music-player').restore(readyClient).catch(error => recordError(error, { command: 'music_restore' }));
  require('./music').ensureMusicPanel(readyClient).catch(error => recordError(error, { command: 'music_panel_restore' }));
  require('./game-voice').startCleanup(readyClient);
  require('./arena-discord').start();
  await require('./launch-registry').start(readyClient);
  require('./orbit-service').start();
  require('./ai-questions').start();
  require('./lfg').startCleanup(readyClient);
  require('./rp-server-provision').runConfiguredRpProvision(readyClient).catch(error => {
    console.error('NEXA RP telepítés sikertelen:', error.message);
    return recordError(error, { command: 'nexa_rp_provision', guildId: process.env.NEXA_RP_INSTALL_GUILD });
  });
  const updatePresence = () => {
    const users = readyClient.guilds.cache.reduce((sum, guild) => sum + Number(guild.memberCount || 0), 0);
    const entries = [
      `${readyClient.guilds.cache.size} szervert`,
      `${users.toLocaleString('hu-HU')} felhasználót`,
      '/help • nexabot'
    ];
    const index = Math.floor(Date.now() / 30_000) % entries.length;
    readyClient.user.setPresence({ activities: [{ name: evolution.current()?.activity || entries[index], type: ActivityType.Watching }], status: 'online' });
  };
  updatePresence();
  setInterval(updatePresence, 30_000).unref();
  try {
    await registerCommands(readyClient);
    readyClient.nexaCommandsReady=true;
    await require('./launch-discord').sync(readyClient).catch(()=>null);
    const supportGuild = readyClient.guilds.cache.get(SUPPORT_GUILD_ID);
    if (supportGuild) {
      const reconcile = (attempt=0) => {
        require('./support-hub').sync(supportGuild).then(async () => {
          const {channels}=require('./support-server').resolveSupportResources(supportGuild);
          await require('./support-status').ensureSchema();
          await require('./support-status').publishPanel(channels.ownerCenter,readyClient.user.id);
        }).catch(async error=>{
          await recordError(error,{command:'support_hub_sync',guildId:SUPPORT_GUILD_ID});
          if(attempt<2 && !power.isPaused()) setTimeout(()=>reconcile(attempt+1),30000*(attempt+1)).unref();
        });
      };
      reconcile();
    }
    console.log(`NexaBot elindult: ${readyClient.user.tag}`);
    await require('./btk').seedCanonicalDataset().then((count) => {
      console.log(`BTK-2026 betöltve: ${count} új paragrafus, 150 ellenőrzött forrástétel.`);
    }).catch((error) => recordError(error, { command: 'btk_seed' }));
    await require('./setup').syncRpApplicationPanels(readyClient).then((result) => {
      console.log(`BELV TGF csak a BELV-szerveren: ${result.updated} panel frissítve, ${result.created} közzétéve, ${result.removedElsewhere} más szerverről eltávolítva, ${result.missing} szerver nem érhető el, ${result.failed} hiba.`);
    }).catch((error) => recordError(error, { command: 'belv_main_written_panel_sync' }));
    await require('./belv-legal').migrateWrittenApplication(readyClient).then((migrated) => {
      if (migrated) console.log('A BELV írásbeli jelentkezési űrlap 25 kérdésre frissült, a panel megjelenése szinkronizálva.');
    }).catch((error) => recordError(error, { command: 'belv_written_application_migration', guildId: require('./belv-legal').BELV_GUILD_ID }));
    await require('./applications').syncApplicationPanels(readyClient).then(({ checked, failed }) => {
      console.log(`TGF-panelek megjelenésének szinkronja: ${checked} ellenőrizve, ${failed} hibás.`);
    }).catch((error) => recordError(error, { command: 'application_panel_sync' }));
    await require('./dashboard').syncAllTicketPanels(readyClient).then(({ checked, failed }) => {
      console.log(`Ticketpanelek megjelenésének szinkronja: ${checked} szerver ellenőrizve, ${failed} hibás.`);
    }).catch((error) => recordError(error, { command: 'ticket_panel_sync_all' }));
    // Apply currently saved branding to Gaming Community immediately on deploy.
    const brandingGuild=readyClient.guilds.cache.get(require('./game-voice').GAMING_COMMUNITY_ID);
    if(brandingGuild?.available){
      const dashboard=require('./dashboard'),config=require('./config').getGuildConfig(brandingGuild.id);
      const sync=await Promise.allSettled([
        dashboard.syncConfiguredPanels(brandingGuild,config,readyClient.user,{skipTickets:true}),
        dashboard.syncBrandingPanels(brandingGuild,config,readyClient.user)
      ]);
      for(const item of sync)if(item.status==='rejected')await recordError(item.reason,{command:'gaming_branding_startup',guildId:brandingGuild.id}).catch(()=>null);
      console.log('Gaming Community arculat szinkron: '+JSON.stringify(sync.map(item=>item.status==='fulfilled'?{status:item.status,result:item.value}:{status:item.status,error:String(item.reason?.message||item.reason)})));
    }
    await require('./ticket-operations').syncAllTicketMessages(readyClient).then(({ checked, failed }) => {
      console.log(`Aktív ticketüzenetek szinkronja: ${checked} frissítve, ${failed} hibás.`);
    }).catch((error) => recordError(error, { command: 'ticket_message_sync_all' }));
    await require('./amsz-setup').run(readyClient).then((result) => {
      if (result?.completed) console.log(`AMSZ teljes mentőszolgálati szerverbeállítása kész: ${JSON.stringify(result.report)}`);
      else if (result?.skipped) console.log(`AMSZ beállítás kihagyva: ${result.reason}`);
    }).catch((error) => recordError(error, { command: 'amsz_full_server_rebuild', guildId: require('./amsz-setup').GUILD_ID }));
    await require('./amsz-rank-info').ensure(readyClient).then((result) => {
      if (result?.channels?.length) console.log(`AMSZ rangtájékoztató csatornák ellenőrizve: ${result.channels.map((item) => `${item.key}=${item.channelId} ${item.created ? 'létrehozva' : 'már létezett'}`).join(', ')}`);
      else if (result?.skipped) console.log(`AMSZ rangtájékoztató kihagyva: ${result.reason}`);
    }).catch((error) => recordError(error, { command: 'amsz_rank_info', guildId: require('./amsz-rank-info').GUILD_ID }));
    await restoreGiveaways(readyClient);
    console.log('A NEXA Bot használatra kész.');
  } catch (error) {
    console.error('A parancs regisztrálása nem sikerült:', error);
    await recordError(error, { command: 'registerCommands' });
  } finally {
    const cleanup = await retireLegacyCommands(readyClient);
    console.log(`NEXA slash cleanup checked=${cleanup.checked} removed=${cleanup.removed.length} failed=${cleanup.failed.length}`);
    await syncBelvGuildCommands(readyClient);
    require('./belv-roster').startBelvRosterMonitor(readyClient);
    require('./belv-activity').startJobs(readyClient);
    require('./new-year').start(readyClient);
    require('./time-capsule').start();
  }
});

client.on(Events.GuildMemberUpdate,(_old,member)=>{require('./belv-legal').syncAttorneyAggregate(member);});
client.on(Events.InteractionCreate, async interaction => {
  const newYear = require('./new-year');
  if (!interaction.isChatInputCommand() || !newYear.isNewYearCommand(interaction.commandName)) return handleInteraction(interaction);
  try {
    const owner = require('./config').getOwnerSettings();
    if (owner.blacklistedUsers.includes(interaction.user.id) && interaction.user.id !== getBotOwnerId()) {
      return await interaction.reply({content:'A NEXA Bot használata ennél a fióknál le van tiltva.',flags:64});
    }
    await newYear.handleInteraction(interaction);
  } catch(error) {
    console.error('New Year countdown:',error.message);
    if (!interaction.replied && !interaction.deferred) await interaction.reply({content:'A visszaszámláló nem hozható létre.',flags:64}).catch(()=>{});
  }
});
registerEvents(client);
registerSecurity(client);

client.on(Events.Error, (error) => {
  console.error('Discord klienshiba:', error);
  recordError(error, { command: 'discord_client' }).catch(() => null);
});
client.on(Events.Warn, (message) => console.warn('Discord figyelmeztetés:', message));

const port = Number(process.env.PORT) || 3000;
let server = null;
let runtimeSupervisor = null;
let voiceXp = null;
let databaseTimer = null;
let telemetryTimer = null;
let powerTimer = null;
let platformJobs;
let monthlyReports;
let engagementJobs = null;
let chronoGuardJobs = null;
let rewindJobs = null;
let networkReminders = null;
let hamburgReports = null;
let stopping = false;
let restartRequested = false;

async function closeHttpServer() {
  if (!server?.listening) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(resolve, 4_000);
    timeout.unref();
    server.close(() => {
      clearTimeout(timeout);
      resolve();
    });
    server.closeIdleConnections?.();
  });
}

async function terminate(code, reason) {
  if (stopping) return;
  stopping = true;
  console.log(`${reason}: a NexaBot szabályosan leáll…`);
  if (databaseTimer) clearInterval(databaseTimer);
  if (telemetryTimer) clearInterval(telemetryTimer);
  if (powerTimer) clearInterval(powerTimer);
  platformJobs?.stop?.();
  monthlyReports?.stop();
  engagementJobs?.stop();
  chronoGuardJobs?.stop();
  rewindJobs?.stop();
  networkReminders?.stop();
  hamburgReports?.stop();
  runtimeSupervisor?.stop();
  const forcedExit = setTimeout(() => process.exit(code), 5_000);
  forcedExit.unref();
  await voiceXp?.stop();
  await require('./music-player').shutdown().catch(error => console.error('NEXA Music shutdown:', error.message));
  client.destroy();
  await Promise.allSettled([closeHttpServer(), closeConfigStore()]);
  clearTimeout(forcedExit);
  process.exit(code);
}

function requestRestart(reason, error = null) {
  if (restartRequested || stopping) return;
  restartRequested = true;
  const restartError = error instanceof Error ? error : new Error(reason);
  console.error(`Öngyógyító újraindítás: ${reason}`, error || '');
  recordError(restartError, { command: 'runtime_restart' }).catch(() => null);
  setTimeout(() => terminate(1, 'WATCHDOG'), 500);
}

runtimeSupervisor = createRuntimeSupervisor(client, { onRestart: requestRestart });
function powerRestart() {
  if (restartRequested || stopping) return;
  restartRequested = true;
  setTimeout(() => terminate(1, 'NEXA master switch'), 500);
}
server = startDashboardServer(client, port, {
  onPowerChanged: powerRestart,
  healthProvider() {
    const status = runtimeSupervisor.snapshot();
    if (power.isPaused()) return {...status,status:'paused',healthy:true};
    if (process.env.NEXA_EVOLUTION_ENABLED==='1' && !power.state().loaded) {
      return {...status,status:'starting',healthy:false};
    }
    if (!power.state().loaded) return {...status,status:status.healthy?'starting':'power_unavailable'};
    return status;
  }
});
server.on('error', (error) => requestRestart('A webkiszolgáló leállt.', error));

async function shutdown(signal) {
  await terminate(0, signal);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (error) => {
  console.error('Nem kezelt Promise-hiba:', error);
  recordError(error, { command: 'unhandledRejection' }).catch(() => null);
});
process.on('uncaughtException', (error) => {
  console.error('Nem kezelt futási hiba:', error);
  requestRestart('Nem kezelt futási hiba miatt biztonságos újraindítás szükséges.', error);
});

async function start() {
  await initConfigStore();
  let mode;
  while (!stopping) {
    try { mode = await power.refresh(); break; }
    catch {
      await new Promise(resolve=>setTimeout(resolve,3000));
      if (!stopping) await checkDatabaseConnection().catch(()=>null);
    }
  }
  if (stopping) return;
  powerTimer=setInterval(async ()=>{
    try {
      const observed=await power.refresh();
      if (observed.paused!==mode.paused) powerRestart();
    } catch (error) {
      await recordError(error,{command:'runtime_power_refresh'});
    }
  },5000);
  powerTimer.unref();
  if (mode.paused) {
    console.log('NEXA master switch is paused. Discord and workers are stopped.');
    return;
  }
  runtimeSupervisor.start();
  if (require('./evolution-theme').enabled()) {
    require('./next-design').setThemeReader(require('./evolution-theme').current);
    await require('./evolution-theme').refresh().catch(()=>console.warn('Evolution settings unavailable. Keeping existing branding.'));
  }
  await require('./next-design').prime().catch(error=>recordError(error,{command:'appearance_cache'}));
  const cleanupTelemetry = () => pruneTelemetry({
    usageDays: process.env.TELEMETRY_RETENTION_DAYS,
    errorDays: process.env.ERROR_RETENTION_DAYS,
    auditDays: process.env.AUDIT_RETENTION_DAYS,
    aiHistoryDays: process.env.AI_HISTORY_RETENTION_DAYS
  }).catch((error) => recordError(error, { command: 'telemetry_retention' }));
  await cleanupTelemetry();
  telemetryTimer = setInterval(cleanupTelemetry, 24 * 60 * 60 * 1000);
  telemetryTimer.unref();
  const databaseRetryMs = positiveInteger(process.env.DB_RETRY_MS, 60_000, 15_000, 15 * 60 * 1000);
  databaseTimer = setInterval(() => {
    checkDatabaseConnection().catch((error) => {
      console.error('Az adatbázis állapotellenőrzése sikertelen:', error.message);
    });
  }, databaseRetryMs);
  databaseTimer.unref();
  rewindJobs = require('./rewind').start(client);
  await client.login(process.env.DISCORD_TOKEN);
  engagementJobs = startEngagementJobs(client);
  platformJobs = require('./platform-jobs').start(client);
  monthlyReports = require('./monthly-report').start(client);
  const aiTicketRollout = require('./next-ticket-autopilot');
  const aiTicketServers = [...client.guilds.cache.values()].filter(guild=>aiTicketRollout.enabled(guild.id)).length;
  console.log(`NEXA ticket AI eligibility: ${aiTicketServers} of ${client.guilds.cache.size} connected server(s).`);
  chronoGuardJobs = startChronoGuardJobs(client);
}

start().catch((error) => {
  console.error('A bot nem tudott elindulni. Ellenőrizd a beállításokat.', error.message);
  requestRestart('A Discord kliens indulása sikertelen.', error);
});
