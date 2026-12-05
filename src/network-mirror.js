const { randomUUID } = require('node:crypto');
const { ChannelType, OverwriteType, PermissionFlagsBits: P } = require('discord.js');
const config = require('./config');
const core = require('./platform-core');
const { clone, hash } = require('./next-config');
const { findSecurityChannel } = require('./security');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_mirror_plans (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  proposer_id text NOT NULL,
  kind text NOT NULL,
  before_value jsonb NOT NULL,
  after_value jsonb NOT NULL,
  base_hash text NOT NULL,
  base_version_id bigint NOT NULL,
  applied_version_id bigint,
  state text NOT NULL DEFAULT 'proposed'
    CHECK (state IN ('proposed', 'applying', 'applied', 'undoing', 'undone', 'stale', 'review')),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  expires_at timestamptz NOT NULL DEFAULT NOW() + INTERVAL '30 minutes'
);
CREATE INDEX IF NOT EXISTS nexabot_mirror_plans_guild ON nexabot_mirror_plans (guild_id, created_at DESC);
`;

const SCENARIOS = {
  raid: ['Raid readiness', 'Raidvédelem'],
  spam: ['Spam handling', 'Spamkezelés'],
  staff: ['Staff permissions', 'Staff-jogosultságok'],
  setup: ['Configuration gaps', 'Beállítási hiányok']
};
const CHANGE_FIELDS = {
  'alert-fresh': ['protection', 'freshAccounts'],
  'security-channel': ['channels', 'securityLogs']
};
const CHANGE_LABELS = {
  'alert-fresh': ['New-account alerts', 'Friss fiókok jelzése'],
  'security-channel': ['Security log channel', 'Biztonsági naplócsatorna']
};
const ERRORS = {
  invalidPlan: ["Invalid proposal ID.", "Érvénytelen javaslatazonosító."],
  missingPlan: ["This proposal was not found on this server.", "A javaslat nem található ezen a szerveren."],
  unavailableTarget: ["Check the protection settings and the permissions on the selected log channel.", "A javasolt beállítás jelenleg nem használható. Ellenőrizd a védelmet és a célcsatorna jogosultságát."],
  legacyConfig: ["This server uses an older configuration format. Save its settings in the main dashboard first.", "A mentett konfiguráció régebbi formátumú. Előbb mentsd a beállításokat a szokásos kezelőfelületen."],
  unknownChange: ["Unknown configuration change.", "Ismeretlen konfigurációs javaslat."],
  saveFirst: ["Save the server settings in the dashboard first.", "Előbb mentsd a szerver beállításait a kezelőfelületen."],
  alreadySet: ["This setting is already in effect.", "Ez a beállítás már érvényben van."],
  ownershipUnavailable: ["Discord could not verify the current server owner.", "A Discord szervertulajdonosát jelenleg nem lehet ellenőrizni."],
  ownerRequired: ["Only the current Discord server owner can approve or undo this change.", "A javaslatot csak a Discord-szerver jelenlegi tulajdonosa hagyhatja jóvá vagy vonhatja vissza."],
  planChanged: ["The proposal changed while you were reviewing it.", "A javaslat állapota közben megváltozott."],
  planExpired: ["This proposal expired or has already been processed.", "A javaslat lejárt vagy már feldolgozták."],
  missingConfig: ["The saved server settings are unavailable.", "A szerver mentett beállításai nem érhetők el."],
  newerConfig: ["The settings have changed. This action will not overwrite a newer save.", "A beállítások megváltoztak. A művelet nem írja felül a frissebb mentést."],
  valueChanged: ["The setting has changed since the proposal was created.", "A beállítás értéke időközben megváltozott."],
  checkHistory: ["Open the configuration history to verify the change.", "A módosítás ellenőrzéséhez nyisd meg a konfigurációs előzményeket."],
  login: ["Sign in to the NEXA dashboard.", "Jelentkezz be a NEXA kezelőfelületére."],
  guildUnavailable: ["This server is unavailable to your account.", "A szerver ezen a fiókon nem érhető el."],
  sessionExpired: ["Your session expired. Refresh the page.", "A munkamenet lejárt. Frissítsd az oldalt."],
  confirmationRequired: ["Confirm the configuration change before submitting it.", "Erősítsd meg a kért beállításmódosítást."],
  unsupported: ["This operation is not supported.", "A kért művelet nem támogatott."],
  manageRequired: ["Your current Discord server management permission could not be verified.", "A szerverhez szükséges aktuális Discord-kezelői jog nem ellenőrizhető."],
  configConflict: ["The configuration or proposal changed. Reload and review it again.", "A konfiguráció vagy a javaslat megváltozott. Frissítsd az oldalt, és ellenőrizd újra."],
  verifyAction: ["The operation could not be verified. Check the configuration history before trying again.", "A művelet nem ellenőrizhető. Újabb próbálkozás előtt nézd meg a konfigurációs előzményeket."],
};

function fail(status, code) {
  throw Object.assign(new Error(`Mirror: ${code}`), { status, mirrorCode: code });
}

const isScenario = value => Object.prototype.hasOwnProperty.call(SCENARIOS, value);
const isChange = value => Object.prototype.hasOwnProperty.call(CHANGE_FIELDS, value);
const planId = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(value || ''));

function canPost(channel, me) {
  return Boolean(channel?.isTextBased?.() && me && channel.permissionsFor(me)?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks]));
}

function privateLogChannel(guild, channel) {
  const everyone = guild.roles.everyone;
  const me = guild.members.me;
  if (!everyone || !channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)
      || channel.permissionsFor(everyone)?.has(P.ViewChannel) !== false || !canPost(channel, me)) return false;
  const selected = config.getGuildConfig(guild.id).roles;
  const authorized = new Set([selected.staff, selected.dashboard].filter(Boolean));
  const grants = channel.permissionOverwrites?.cache;
  return Boolean(grants && [...grants.values()].every(overwrite => {
    if (!overwrite.allow.has(P.ViewChannel)) return true;
    if (overwrite.type === OverwriteType.Role) {
      const role = guild.roles.cache.get(overwrite.id);
      return authorized.has(overwrite.id) || role?.tags?.botId === me.id || Boolean(role?.permissions?.has(P.Administrator));
    }
    const member = guild.members.cache.get(overwrite.id);
    return overwrite.id === me.id || overwrite.id === guild.ownerId || Boolean(member?.permissions?.has(P.Administrator))
      || [...authorized].some(id => member?.roles?.cache.has(id));
  }));
}

function simulate(guild, scenario, en = false) {
  const text = (english, hungarian) => en ? english : hungarian;
  const c = config.getGuildConfig(guild.id);
  const protection = config.getModuleState(guild.id, 'protection');
  const me = guild.members.me;
  const log = findSecurityChannel(guild);
  const canLog = canPost(log, me);
  const steps = [];
  const gaps = [];
  const step = (ok, title, detail) => steps.push({ ok, title, detail });
  const gap = (field, message) => gaps.push({ field, message });
  const operational = protection.enabled;

  if (scenario === 'raid' || scenario === 'spam') {
    step(operational, text('Check protection', 'Védelem ellenőrzése'), operational
      ? text('The protection module is active for this server.', 'A szerveren aktív a védelmi modul.')
      : text('The current subscription, module configuration or a central pause prevents automatic protection.', 'Az előfizetés, a modulbeállítás vagy egy központi szüneteltetés miatt az automatikus védelem inaktív.'));
    if (!operational) gap('module_protection', text('Review the protection module and the active subscription.', 'Ellenőrizd a védelmi modult és az aktív előfizetést.'));
  }
  if (scenario === 'raid') {
    const detection = operational && config.planAllows(guild.id, 'ultimate') && c.protection.raidDetection;
    const warning = operational && c.protection.freshAccounts && canLog;
    step(detection, text('Assess the modeled join event', 'A modellezett belépési esemény értékelése'), detection
      ? text('A burst already identified by the rules would open the anti-raid workflow.', 'A szabályok szerint már észlelt belépési hullám elindítaná az anti-raid folyamatot.')
      : text('The rule is inactive or the plan does not include raid detection.', 'A szabály inaktív, vagy a csomag nem tartalmaz raidészlelést.'));
    const lockdown = detection && c.protection.lockdown;
    const hasLog = Boolean(log?.isTextBased?.());
    step(!lockdown || (hasLog && Boolean(me?.permissions?.has(P.ManageRoles))), text('Check the response settings', 'Válaszbeállítások ellenőrzése'), lockdown && !hasLog
      ? text('The temporary restriction workflow requires a text destination for follow-up.', 'Az ideiglenes korlátozáshoz szöveges célcsatorna kell a vezetői döntéshez.')
      : lockdown
      ? text('NEXA would attempt the configured temporary restrictions. Discord permissions can limit which channels accept changes.', 'A NEXA megkísérelné a konfigurált ideiglenes korlátozást. A Discord-jogosultságok csatornánként befolyásolják a végrehajthatóságot.')
      : text('Automatic channel restrictions would not be attempted.', 'A csatornák automatikus korlátozása nem indulna el.'));
    step(detection && canLog, text('Notify server leadership', 'Vezetőség értesítése'), detection && canLog
      ? text('The anti-raid workflow routes the alert to the security log and asks authorized server staff to decide on follow-up.', 'Az anti-raid folyamat a biztonsági naplóba küldi a riasztást, és a jogosult vezetőségtől kér további döntést.')
      : text('Review the raid rule and writable log destination so leadership can receive alerts.', 'Ellenőrizd a raidszabályt és a bot számára írható naplócsatornát, hogy a vezetőség megkaphassa a riasztást.'));
    if (!detection) gap('protection_raidDetection', text('Review the raid detection setting for this server.', 'Ellenőrizd a szerver raidészlelési beállítását.'));
    if (!warning) gap('channel_securityLogs', text('Check new-account alerts and their log destination.', 'Ellenőrizd a friss fiókok jelzését és a napló célcsatornáját.'));
  }
  if (scenario === 'spam') {
    const detected = operational && Boolean(c.protection.spam || c.protection.flood || c.protection.repeatedMessage);
    step(detected, text('Evaluate the spam signal', 'Spamjelzés értékelése'), detected
      ? text('The selected spam rules can classify the modeled violation. The model assumes an ordinary, non-exempt member.', 'A bekapcsolt szabályok értékelik a modellezett eseményt. A modell kivétellel nem rendelkező taggal számol.')
      : text('Spam, message flood and repetition checks do not provide coverage in the current configuration.', 'A jelenlegi beállításokkal a spam-, üzenetáradat- és ismétlődésvizsgálat nem nyújt védelmet.'));
    const deleteReady = detected && c.protection.deleteMessages && Boolean(me?.permissions?.has(P.ManageMessages));
    step(deleteReady, text('Check message handling', 'Üzenetkezelés ellenőrzése'), deleteReady
      ? text('Deletion is enabled and guild-level permission is present. Channel overrides can still limit it.', 'A törlés be van kapcsolva és a szerverjogosultság elérhető. Csatornafelülírások korlátozhatják.')
      : text('Deletion is inactive or its required guild-level permission is unavailable.', 'A törlés inaktív vagy hiányzik a szükséges szerverjogosultság.'));
    step(detected && canLog, text('Review moderation and reporting', 'Moderáció és naplózás áttekintése'), text('Runtime actions depend on the selected moderation policy, Discord role hierarchy and the security log destination.', 'A futás közbeni művelet a moderációs módtól, a Discord-ranghierarchiától és a biztonsági naplócsatornától függ.'));
    if (!detected || !deleteReady) gap('protection_sensitivity', text('Review spam coverage and bot permissions on the channels you moderate.', 'Ellenőrizd a spamszűrés beállításait és a bot jogait a moderált csatornákon.'));
  }
  if (scenario === 'staff') {
    const dashboardRole = c.roles.dashboard && guild.roles.cache.get(c.roles.dashboard);
    const staffRole = c.roles.staff && guild.roles.cache.get(c.roles.staff);
    const privileged = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.BanMembers, P.KickMembers, P.ModerateMembers];
    const elevated = [...guild.roles.cache.values()].filter(role => !role.managed && privileged.some(bit => role.permissions?.has(bit)));
    const broadStaff = Boolean(staffRole?.permissions?.has(P.Administrator) || dashboardRole?.permissions?.has(P.Administrator));
    step((!c.roles.staff || Boolean(staffRole)) && (!c.roles.dashboard || Boolean(dashboardRole)), text('Review configured staff and dashboard roles', 'Kijelölt staff- és Dashboard-rangok áttekintése'), text('Discord membership and the configured ranks determine which accounts are admitted. The Mirror does not assign roles.', 'A tényleges szervertagság és a kijelölt rangok határozzák meg a hozzáférést. A próba nem oszt ki rangot.'));
    step(!broadStaff, text('Check for administrator grants', 'Adminisztrátori jog ellenőrzése'), broadStaff
      ? text('A selected staff or dashboard role carries Administrator privileges.', 'A kijelölt staff- vagy Dashboard-rang Adminisztrátor jogosultságot hordoz.')
      : text('No selected staff or dashboard role carries Administrator privileges.', 'A kijelölt staff- és Dashboard-rangok egyike sem hordoz Adminisztrátor jogosultságot.'));
    step(Boolean(me), text('Review Discord role hierarchy', 'A Discord-ranghierarchia áttekintése'), text(`${elevated.length} editable role(s) carry at least one elevated permission. Review their assignments in Discord.`, `${elevated.length} szerkeszthető rang rendelkezik emelt jogosultsággal. Ellenőrizd a kiosztásukat Discordon.`));
    if (broadStaff || (c.roles.dashboard && !dashboardRole) || (c.roles.staff && !staffRole)) gap('role_dashboard', text('Review the selected roles and use the minimum necessary permissions.', 'Ellenőrizd a kiválasztott rangokat és használd a szükséges legszűkebb jogosultságokat.'));
  }
  if (scenario === 'setup') {
    const selected = c.channels.securityLogs && guild.channels.cache.get(c.channels.securityLogs);
    const privateTarget = privateLogChannel(guild, selected);
    step(privateTarget, text('Check the configured security log', 'A kiválasztott biztonsági napló ellenőrzése'), privateTarget
      ? text('The configured destination allows the bot to post and is hidden from the default role.', 'A kiválasztott célba a bot írhat, az alapértelmezett rang számára pedig rejtett.')
      : text('The configured destination is missing, unwritable, or visible to the default role.', 'A kijelölt cél hiányzik, írásvédett a bot számára vagy látható az alapértelmezett rangnak.'));
    if (!privateTarget) gap('channel_securityLogs', text('Select a restricted staff channel that the bot can read and post to.', 'Válassz korlátozott staff-csatornát, amelyet a bot olvashat és amelybe írhat.'));
    const category = c.channels.ticketCategory && guild.channels.cache.get(c.channels.ticketCategory);
    const ticketsEnabled = config.moduleEnabled(guild.id, 'tickets');
    const ticketReady = !ticketsEnabled || category?.type === ChannelType.GuildCategory;
    step(ticketReady, text('Check ticket placement', 'Ticketkategória ellenőrzése'), !ticketsEnabled
      ? text('The ticket module is inactive.', 'A ticketmodul inaktív.')
      : ticketReady ? text('The configured ticket category exists.', 'A beállított ticketkategória létezik.') : text('The selected ticket category is unavailable.', 'A kiválasztott ticketkategória nem érhető el.'));
    if (!ticketReady) gap('channel_ticketCategory', text('Choose an existing category for new ticket channels.', 'Válassz létező kategóriát az új ticketcsatornákhoz.'));
    const welcomeEnabled = config.moduleEnabled(guild.id, 'welcome');
    const welcome = c.channels.welcome && guild.channels.cache.get(c.channels.welcome);
    const welcomeReady = !welcomeEnabled || canPost(welcome, me);
    step(welcomeReady, text('Check welcome delivery', 'Üdvözlőüzenetek célja'), !welcomeEnabled
      ? text('The welcome module is inactive.', 'Az üdvözlőmodul inaktív.')
      : welcomeReady ? text('The configured channel allows the bot to post.', 'A bot küldhet üzenetet a beállított csatornára.') : text('Check the configured destination and bot permissions.', 'Ellenőrizd a beállított célcsatornát és a bot jogosultságát.'));
    if (!welcomeReady) gap('channel_welcome', text('Select an accessible channel for welcome messages.', 'Válassz elérhető csatornát az üdvözlőüzenetekhez.'));
  }
  return { steps, gaps };
}

async function snapshot(guildId) {
  return (await core.query(`SELECT config, COALESCE((SELECT MAX(id) FROM nexabot_config_versions WHERE guild_id=$1), 0) AS version_id
    FROM nexabot_guild_configs WHERE guild_id=$1`, [guildId])).rows[0];
}

async function readPlan(guildId, id) {
  if (!planId(id)) fail(400, 'invalidPlan');
  const item = (await core.query('SELECT *, expires_at > NOW() AS current FROM nexabot_mirror_plans WHERE guild_id=$1 AND id=$2', [guildId, id])).rows[0];
  if (!item) fail(404, 'missingPlan');
  return item;
}

function changeValue(settings, kind) {
  const [group, field] = CHANGE_FIELDS[kind];
  return settings[group][field];
}

function proposedValue(guild, kind, value) {
  if (kind === 'alert-fresh' && value === true && config.moduleEnabled(guild.id, 'protection') && privateLogChannel(guild, findSecurityChannel(guild))) return true;
  if (kind === 'security-channel' && typeof value === 'string' && /^[1-9]\d{15,21}$/.test(value) && privateLogChannel(guild, guild.channels.cache.get(value))) return value;
  fail(409, 'unavailableTarget');
}

function normalizedSnapshot(guildId, raw) {
  const normalized = config.sanitizeConfig(guildId, raw);
  if (hash(normalized) !== hash(raw)) {
    fail(409, 'legacyConfig');
  }
  return normalized;
}

async function propose(guild, actorId, kind, value) {
  if (!isChange(kind)) fail(400, 'unknownChange');
  const state = await snapshot(guild.id);
  if (!state) fail(409, 'saveFirst');
  const next = proposedValue(guild, kind, kind === 'alert-fresh' ? true : value);
  const before = changeValue(normalizedSnapshot(guild.id, state.config), kind);
  if (before === next) fail(409, 'alreadySet');
  const id = randomUUID();
  await core.query(`WITH plan AS (
    INSERT INTO nexabot_mirror_plans (id,guild_id,proposer_id,kind,before_value,after_value,base_hash,base_version_id)
    VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8) RETURNING id
  ) INSERT INTO nexabot_audit_logs(action, actor_id, guild_id, target_id, metadata)
    SELECT 'mirror_proposed',$3,$2,id::text,jsonb_build_object('kind',$4::text) FROM plan`, [
    id, guild.id, actorId, kind, JSON.stringify(before), JSON.stringify(next), hash(state.config), state.version_id
  ]);
  return id;
}

async function currentOwner(guild, actorId) {
  const current = await guild.client.guilds.fetch({ guild: guild.id, force: true, cache: false }).catch(() => null);
  if (!current) fail(503, 'ownershipUnavailable');
  if (current.ownerId !== actorId) fail(403, 'ownerRequired');
}

async function finish(guildId, plan, from, to, actorId, version = null) {
  const change = await core.query(`WITH moved AS (
    UPDATE nexabot_mirror_plans SET state=$4, applied_version_id=COALESCE($6,applied_version_id)
    WHERE guild_id=$1 AND id=$2 AND state=$3 AND ($4 <> 'applying' OR expires_at > NOW()) RETURNING id,kind
  ) INSERT INTO nexabot_audit_logs(action,actor_id,guild_id,target_id,metadata)
    SELECT 'mirror_' || $4,$5,$1,id::text,jsonb_build_object('kind',kind,'version',$6::bigint) FROM moved RETURNING id`,
  [guildId, plan.id, from, to, actorId, version]);
  if (!change.rowCount) fail(409, 'planChanged');
}

async function execute(guild, actorId, id, undo) {
  await currentOwner(guild, actorId);
  const plan = await readPlan(guild.id, id);
  const expectedState = undo ? 'applied' : 'proposed';
  if (!isChange(plan.kind) || plan.state !== expectedState || (!undo && !plan.current)) fail(409, 'planExpired');
  const state = await snapshot(guild.id);
  if (!state) fail(409, 'missingConfig');
  const same = undo
    ? String(state.version_id) === String(plan.applied_version_id)
    : String(state.version_id) === String(plan.base_version_id) && hash(state.config) === plan.base_hash;
  if (!same) fail(409, 'newerConfig');
  const current = normalizedSnapshot(guild.id, state.config);
  const fromValue = undo ? plan.after_value : plan.before_value;
  if (changeValue(current, plan.kind) !== fromValue) fail(409, 'valueChanged');
  const next = clone(current);
  const [group, field] = CHANGE_FIELDS[plan.kind];
  next[group][field] = undo ? plan.before_value : proposedValue(guild, plan.kind, plan.after_value);
  const running = undo ? 'undoing' : 'applying';
  await finish(guild.id, plan, expectedState, running, actorId);
  let saved;
  try {
    // Existing config compare-and-swap and version history protect intervening changes.
    saved = await config.setGuildConfig(guild.id, next, { expectedConfig: state.config });
    const archived = (await core.query(`SELECT id FROM nexabot_config_versions
      WHERE guild_id=$1 AND id>$2 AND previous=$3::jsonb AND config=$4::jsonb ORDER BY id LIMIT 1`,
    [guild.id, state.version_id, JSON.stringify(state.config), JSON.stringify(saved)])).rows[0];
    if (!archived) fail(503, 'checkHistory');
    await finish(guild.id, plan, running, undo ? 'undone' : 'applied', actorId, undo ? null : archived.id);
  } catch (error) {
    // A write whose result is uncertain must not be blindly repeated after a restart or timeout.
    await finish(guild.id, plan, running, !saved && error.status === 409 ? 'stale' : 'review', actorId).catch(() => null);
    throw error;
  }
}

function page(guild, session, scenario, simulations, plans, selected, h, confirmationEnabled = true) {
  const en = session.language === 'en';
  const text = (english, hungarian) => en ? english : hungarian;
  const escape = h.escapeHtml;
  const base = `/dashboard/guild/${guild.id}/network/mirror`;
  const settings = `/dashboard/guild/${guild.id}/control`;
  const owner = session.user.id === guild.ownerId;
  const currentSettings = config.getGuildConfig(guild.id);
  const targetChannels = [...guild.channels.cache.values()].filter(channel => privateLogChannel(guild, channel));
  const form = (action, body) => `<form method="post" action="${base}"><input type="hidden" name="csrf" value="${escape(session.csrf)}"><input type="hidden" name="scenario" value="${scenario}"><input type="hidden" name="action" value="${action}">${body}</form>`;
  const label = kind => escape(isChange(kind) ? CHANGE_LABELS[kind][en ? 0 : 1] : text('Configuration', 'Konfiguráció'));
  const stateLabel = state => ({
    proposed: text('Awaiting approval', 'Jóváhagyásra vár'), applied: text('Applied', 'Alkalmazva'), undone: text('Undone', 'Visszavonva'),
    stale: text('Newer configuration', 'Újabb konfiguráció'), applying: text('Verification required', 'Ellenőrzés szükséges'),
    undoing: text('Verification required', 'Ellenőrzés szükséges'), review: text('Verification required', 'Ellenőrzés szükséges')
  })[state] || '—';
  const describe = value => value === true ? text('Enabled', 'Bekapcsolva') : value === false ? text('Disabled', 'Kikapcsolva') : value
    ? `#${escape(guild.channels.cache.get(value)?.name || value)}` : text('None selected', 'Nincs kijelölve');
  const buttons = Object.entries(SCENARIOS).map(([key, names]) => `<a href="${base}?scenario=${key}"${scenario === key ? ' aria-current="page"' : ''}>${names[en ? 0 : 1]}</a>`).join('');
  const timeline = simulations.steps.map(step => `<li><div><strong>${escape(step.title)}</strong><small>${step.ok ? text('Configured', 'Beállítva') : text('Review', 'Ellenőrizendő')}</small></div><p>${escape(step.detail)}</p></li>`).join('');
  const gaps = simulations.gaps.map(gap => `<li><a href="${settings}?focus=${escape(gap.field)}">${escape(gap.message)} <span aria-hidden="true">↗</span></a></li>`).join('');
  const eligible = targetChannels.filter(channel => channel.id !== currentSettings.channels.securityLogs);
  const choices = confirmationEnabled ? [
    eligible.length ? form('propose', `<input type="hidden" name="kind" value="security-channel"><label>${text('Private log channel', 'Korlátozott naplócsatorna')}<select name="channel" required><option value="">${text('Choose a channel', 'Válassz csatornát')}</option>${eligible.map(channel => `<option value="${escape(channel.id)}">#${escape(channel.name)}</option>`).join('')}</select></label><button class="btn secondary" type="submit">${text('Preview log routing', 'Naplóátirányítás előnézete')}</button>`) : '',
    !currentSettings.protection.freshAccounts && config.moduleEnabled(guild.id, 'protection') && privateLogChannel(guild, findSecurityChannel(guild))
      ? form('propose', `<input type="hidden" name="kind" value="alert-fresh"><button class="btn secondary" type="submit">${text('Preview new-account alerts', 'Friss fiókok jelzésének előnézete')}</button>`) : ''
  ].filter(Boolean).join('') : '';
  const history = plans.map(item => `<li><a href="${base}?scenario=${scenario}&amp;plan=${item.id}"><span>${label(item.kind)}</span><small>${escape(stateLabel(item.state))}</small></a></li>`).join('');
  const pending = selected?.state === 'proposed' && selected.current;
  const undo = selected?.state === 'applied';
  const review = ['review', 'applying', 'undoing'].includes(selected?.state);
  const approval = owner && (pending || undo) ? form(undo ? 'undo' : 'apply', `<input type="hidden" name="plan" value="${selected.id}"><label class="mirror-confirm"><input type="checkbox" name="confirmed" value="yes" required>${undo ? text('Restore the prior NEXA setting.', 'Visszaállítom a korábbi NEXA-beállítást.') : text('Approve the listed NEXA configuration change.', 'Jóváhagyom a fenti NEXA-beállítás módosítását.')}</label><button class="btn primary" type="submit">${undo ? text('Undo change', 'Módosítás visszavonása') : text('Approve and save', 'Jóváhagyás és mentés')}</button>`) : '';
  const detail = selected ? `<article class="card mirror-plan"><h2>${label(selected.kind)}</h2><p>${escape(selected.state === 'proposed' && !pending ? text('Expired', 'Lejárt') : stateLabel(selected.state))}</p><dl><div><dt>${text('Before', 'Korábban')}</dt><dd>${describe(selected.before_value)}</dd></div><div><dt>${text('Proposed', 'Javasolt')}</dt><dd>${describe(selected.after_value)}</dd></div></dl>${approval}${pending && !owner ? `<p>${text('Only the Discord server owner can approve this change.', 'A módosítást a Discord-szerver tulajdonosa hagyhatja jóvá.')}</p>` : ''}${review ? `<p>${text('Check the actual settings and their history before taking another action.', 'Újabb művelet előtt nézd meg a tényleges beállításokat és az előzményeket.')}</p><a href="/dashboard/guild/${guild.id}/next/history">${text('Review configuration history', 'Konfigurációs előzmények ellenőrzése')}</a>` : ''}</article>` : '';
  const body = `<section class="mirror-page"><style>
.mirror-page{max-width:1120px;margin:0 auto}.mirror-page h1,.mirror-page h2{color:#edf3ff}.mirror-title{padding:18px 20px;margin:0 0 12px;border:1px solid #3a4b77;border-radius:12px;background:linear-gradient(112deg,#152039,#242e5e)}
.mirror-title h1{margin:0;font-size:clamp(23px,3vw,34px)}.mirror-title p{margin:4px 0;color:#b8c6e8}.mirror-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}.mirror-tabs a{padding:7px 10px;border:1px solid #3b4d79;border-radius:7px;text-decoration:none}.mirror-tabs a[aria-current]{background:#273c66;color:#d9e8ff}
.mirror-grid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:12px}.mirror-grid>*{min-width:0}.mirror-page :is(.mirror-timeline,.mirror-links){padding:0;margin:0;list-style:none}.mirror-page li{overflow-wrap:anywhere}.mirror-timeline li{padding:9px 10px;margin-bottom:8px;border-left:3px solid #7bb6ff;border-radius:5px;background:#172440}.mirror-timeline li>div,.mirror-links a{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px}.mirror-timeline small,.mirror-links small{color:#abd2ff}.mirror-timeline p{margin:4px 0 0;font-size:14px}.mirror-links a{padding:8px 0;text-decoration:none}.mirror-plan,.mirror-history{margin-top:12px}.mirror-page form{padding:9px 0}.mirror-page form+form{border-top:1px solid #33466d}.mirror-page .mirror-confirm{display:flex;align-items:flex-start;gap:8px}.mirror-page input[type=checkbox]{accent-color:#86bfff}.mirror-plan dl{display:flex;gap:22px;flex-wrap:wrap}.mirror-plan dd{margin:3px 0;overflow-wrap:anywhere}
@media(max-width:760px){.mirror-grid{grid-template-columns:minmax(0,1fr)}}
</style><header class="mirror-title"><h1>NEXA Mirror</h1><p>${escape(guild.name)}</p><p>${text('Model how current settings respond to preset defensive scenarios. The simulation makes no changes in Discord.', 'Kövesd a jelenlegi beállítások válaszát előre meghatározott védelmi helyzetekben. A szimuláció nem módosít semmit Discordon.')}</p></header>
<nav class="mirror-tabs" aria-label="${text('Defensive scenarios', 'Védelmi forgatókönyvek')}">${buttons}</nav>
<div class="mirror-grid"><article class="card"><h2>${SCENARIOS[scenario][en ? 0 : 1]}</h2><ol class="mirror-timeline">${timeline}</ol></article><article class="card"><h2>${text('Configuration checks', 'Beállítások ellenőrzése')}</h2>${gaps ? `<ul class="mirror-links">${gaps}</ul>` : `<p>${text('The selected scenario found no gap in the modeled settings.', 'A kiválasztott forgatókönyv nem jelzett hiányt az ellenőrzött beállításokban.')}</p>`}<h2>${text('Configuration proposal', 'Konfigurációs javaslat')}</h2>${choices || `<p>${confirmationEnabled ? text('No eligible configuration change is available.', 'Jelenleg nincs előkészíthető beállításmódosítás.') : text('Proposals require a saved configuration and a working database.', 'A javaslatokhoz mentett konfiguráció és működő adatbázis szükséges.')}</p>`}</article></div>
${detail}${history ? `<section class="card mirror-history"><h2>${text('Recent proposals', 'Legutóbbi javaslatok')}</h2><ul class="mirror-links">${history}</ul></section>` : ''}</section>`;
  return h.layout(`NEXA Mirror • ${guild.name}`, body, session, null, en ? 'en' : 'hu');
}

async function route(client, request, response, url, session, h) {
  const match = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/network\/mirror\/?$/);
  if (!match) return false;
  try {
    if (!session?.user?.id) fail(401, 'login');
    const guild = client.guilds.cache.get(match[1]);
    const actorId = session.user.id;
    if (!guild || !(await h.userCanManageGuild(session, null, guild))) fail(404, 'guildUnavailable');
    if (!config.isBotOwner(actorId)) await core.manager(guild, actorId);
    if (request.method === 'POST') {
      const form = await h.readBody(request);
      if (form.get('csrf') !== session.csrf) fail(403, 'sessionExpired');
      const scenario = isScenario(form.get('scenario')) ? form.get('scenario') : 'raid';
      const action = form.get('action');
      let id = form.get('plan');
      if (action === 'propose') id = await propose(guild, actorId, form.get('kind'), form.get('channel'));
      else if ((action === 'apply' || action === 'undo') && form.get('confirmed') === 'yes') await execute(guild, actorId, id, action === 'undo');
      else fail(400, 'confirmationRequired');
      h.redirect(response, `/dashboard/guild/${guild.id}/network/mirror?scenario=${scenario}&plan=${id}`, null, 303);
    } else if (request.method === 'GET') {
      const scenario = isScenario(url.searchParams.get('scenario')) ? url.searchParams.get('scenario') : 'raid';
      const id = url.searchParams.get('plan');
      const plans = await config.dbQuery('SELECT id,kind,state FROM nexabot_mirror_plans WHERE guild_id=$1 ORDER BY created_at DESC LIMIT 10', [guild.id]).catch(() => null);
      const selected = id ? await readPlan(guild.id, id) : null;
      const available = Boolean(plans && await snapshot(guild.id).catch(() => null));
      h.sendHtml(response, 200, page(guild, session, scenario, simulate(guild, scenario, session.language === 'en'), plans?.rows || [], selected, h, available));
    } else fail(405, 'unsupported');
  } catch (error) {
    const status = Number(error.status || 500);
    if (status === 500) await require('./telemetry').recordError(error, { command: 'mirror_web', guildId: match[1], userId: session?.user?.id });
    const code = error.mirrorCode || (status === 403 ? 'manageRequired' : status === 409 ? 'configConflict' : 'verifyAction');
    const message = (ERRORS[code] || ERRORS.verifyAction)[session?.language === 'en' ? 0 : 1];
    h.sendHtml(response, status, h.errorPage('NEXA Mirror', message, session));
  }
  return true;
}

module.exports = { SCHEMA, route, simulate };
