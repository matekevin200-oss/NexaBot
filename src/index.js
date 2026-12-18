const {FACTIONS}=require('./mdt-factions');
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
  pruneExpiredPremium,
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
const { syncMdtGuildCommands, getSettings: getMdtSettings, BELV_GUILD_ID } = require('./belv-mdt');
const { syncMdtDiscord } = require('./mdt-discord');
const { retireLegacyCommands } = require('./platform-update');
const {
  auditSupportServer,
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
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  await rest.put(
    Routes.applicationCommands(process.env.CLIENT_ID),
    {
      body: [...new Map([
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
        require('./lfg').buildCommand(),
        ...communityCommands()
      ].map((item) => [item.name, item])).values()].map((item) => localizeCommandJson(item.toJSON()))
    }
  );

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
      const legacyBtk = Array.isArray(registered) ? registered.find((command) => command.name === 'btk') : null;
      if (legacyBtk?.id) {
        await rest.delete(Routes.applicationGuildCommand(process.env.CLIENT_ID, guild.id, legacyBtk.id));
      }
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
  voiceXp = require('./voice-xp').startVoiceXp(readyClient);
  networkReminders = require('./network-events').startReminders(readyClient);
  hamburgReports = require('./emergency-hamburg-reports').startReports(readyClient);
  require('./voice-rooms').restore(readyClient).catch((error) => console.error('Hangszobák visszaállítása sikertelen:', error));
  require('./music-player').restore(readyClient).catch(error => recordError(error, { command: 'music_restore' }));
  require('./music').ensureMusicPanel(readyClient).catch(error => recordError(error, { command: 'music_panel_restore' }));
  require('./game-voice').startCleanup(readyClient);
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
    readyClient.user.setPresence({ activities: [{ name: entries[index], type: ActivityType.Watching }], status: 'online' });
  };
  updatePresence();
  setInterval(updatePresence, 30_000).unref();
  try {
    await registerCommands(readyClient);
    readyClient.nexaCommandsReady=true;
    const supportGuild = readyClient.guilds.cache.get(SUPPORT_GUILD_ID);
    if (supportGuild) {
      try {
        const audit = auditSupportServer(supportGuild);
        if (audit.complete) {
          console.log(`A NEXA Support Center felismerve, újratelepítés kihagyva: ${SUPPORT_GUILD_ID}`);
        } else {
          const missing = [...audit.missingRoles, ...audit.missingCategories, ...audit.missingChannels];
          console.warn(`A NEXA Support Center hiányos (${missing.length} elem), de az újraindítás biztonsági okból nem módosítja. Futtasd kézzel: /support-szerver javitas`);
        }
      } catch (supportError) {
        console.error('A NEXA Support Center indítási ellenőrzése sikertelen:', supportError);
        await recordError(supportError, { command: 'support_server_startup_audit', guildId: SUPPORT_GUILD_ID });
      }
    }
    if (supportGuild) {
      try {
        const supportResources = require('./support-server').resolveSupportResources(supportGuild);
        await require('./support-status').ensureSchema();
        const statusPanel = await require('./support-status').publishPanel(supportResources.channels.ownerCenter, readyClient.user.id);
        console.log(`NEXA állapotközlemény-panel ellenőrizve: ${statusPanel.created ? 'létrehozva' : 'frissítve'}`);
      } catch (statusPanelError) {
        console.error('A NEXA állapotközlemény-panel indítási ellenőrzése sikertelen:', statusPanelError);
        await recordError(statusPanelError, { command: 'support_status_panel_startup', guildId: SUPPORT_GUILD_ID });
      }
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
    console.log('A NEXA Bot 25.0.3 MDT Network • öt frakció és közös RP-nyilvántartás használatra kész.');
  } catch (error) {
    console.error('A parancs regisztrálása nem sikerült:', error);
    await recordError(error, { command: 'registerCommands' });
  } finally {
    await retireLegacyCommands(readyClient);
    await syncMdtGuildCommands(readyClient);
    require('./belv-mdt').startBelvRosterMonitor(readyClient);
    require('./belv-activity').startJobs(readyClient);
    for(const faction of FACTIONS){
      const guild=readyClient.guilds.cache.get(faction.guildId);if(!guild)continue;
      try{
        const settings=await getMdtSettings(faction.guildId);
        if(settings.enabled){
          const {warning}=await syncMdtDiscord(guild,getBotOwnerId());
          if(warning) console.warn(faction.key+' · '+warning);
        }
      }
      catch(error){await recordError(error,{command:'mdt_startup_discord_sync',guildId:faction.guildId}).catch(()=>null);}
    }
  }
});

const {invalidateMember}=require('./mdt-network-auth');
client.on(Events.GuildMemberUpdate,(_old,member)=>{invalidateMember(member.guild.id,member.id);require('./belv-legal').syncAttorneyAggregate(member);});
client.on(Events.GuildMemberRemove,member=>invalidateMember(member.guild.id,member.id));
client.on(Events.InteractionCreate, handleInteraction);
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
let premiumTimer = null;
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
  if (premiumTimer) clearInterval(premiumTimer);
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
  const cleanupPremium = () => pruneExpiredPremium().catch(() => null);
  await cleanupPremium();
  premiumTimer = setInterval(cleanupPremium, 60 * 60 * 1000);
  premiumTimer.unref();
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
