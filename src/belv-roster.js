const {ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder} = require('discord.js');
const {dbQuery,isBotOwner,isPersistentStore,getGuildConfig} = require('./config');
const {recordAudit,recordError} = require('./telemetry');
const {BELV_GUILD_ID} = require('./constants');
const { classifyBelvRole, rankForMember, configuredRankRoleMap, badgeCode, badgeRange, isConfiguredRoleHolder, stripManagedNickname } = require('./belv-roster-rules');
const BELV_ROSTER_MARKER = 'NEXA_BELV_ROSTER_V1';
const BELV_ROSTER = Object.freeze([
  { id: '1221443482829193270', rank: 'Főigazgató', nickRank: 'Főigazgató', badge: 'BELV-01', group: 'Felsővezetés' },
  { id: '1256537413229084735', rank: 'Főigazgató-Helyettes', nickRank: 'Fő Igazgató-H.', badge: 'BELV-02', group: 'Felsővezetés' },
  { id: '1366460534966452345', rank: 'Igazgató', nickRank: 'Igazgató', badge: 'BELV-03', group: 'Felsővezetés' },
  { id: '1177622372589772871', rank: 'Igazgatóhelyettes', nickRank: 'Igazgató-H.', badge: 'BELV-04', group: 'Felsővezetés' },
  { id: '1411032720770863225', rank: 'Főosztályvezető', nickRank: 'Főoszt. vez.', badge: 'BELV-10', group: 'Vezetői állomány' },
  { id: '1074961156256567386', rank: 'Főosztályvezető', nickRank: 'Főoszt. vez.', badge: 'BELV-11', group: 'Vezetői állomány' },
  { id: '1278116261468835964', rank: 'Műveleti Vezető', nickRank: 'Műveleti vez.', badge: 'BELV-15', group: 'Vezetői állomány' },
  { id: '1479930076459176039', rank: 'Műveleti Vezető', nickRank: 'Műveleti vez.', badge: 'BELV-16', group: 'Vezetői állomány' },
  { id: '1334868399268040706', rank: 'Műveleti Vezető', nickRank: 'Műveleti vez.', badge: 'BELV-17', group: 'Vezetői állomány' },
  { id: '1027203605213749359', rank: 'Ellenőrzési Vezető', nickRank: 'Ellenőrzési V.', badge: 'BELV-20', group: 'Vezetői állomány' },
  { id: '415704440385830922', rank: 'Vezető Tiszt', nickRank: 'Vezető Tiszt', badge: 'BVI-35', group: 'Hivatásos állomány' },
  { id: '1012658793072570529', rank: 'Vezető Tiszt', nickRank: 'Vezető Tiszt', badge: 'BVI-36', group: 'Hivatásos állomány' },
  { id: '1182693366497021995', rank: 'Belvédelmi Tiszt', nickRank: 'Belv. Tiszt', badge: 'BVI-40', group: 'Hivatásos állomány' },
  { id: '1219659632503558237', rank: 'Vezető Ügynök', nickRank: 'Vezető Ügynök', badge: 'BVI-50', group: 'Hivatásos állomány' },
  { id: '1147202198627963010', rank: 'Vezető Ügynök', nickRank: 'Vezető Ügynök', badge: 'BVI-51', group: 'Hivatásos állomány' },
  { id: '1467747923294027790', rank: 'Különleges Ügynök', nickRank: 'Különl. Ügynök', badge: 'BVI-60', group: 'Hivatásos állomány' },
  { id: '1191824346486935563', rank: 'Különleges Ügynök', nickRank: 'Különl. Ügynök', badge: 'BVI-61', group: 'Hivatásos állomány' },
  { id: '1200432042505150602', rank: 'Belvédelmi Ügynök', nickRank: 'Belv. Ügynök', badge: 'BVI-70', group: 'Hivatásos állomány' },
  { id: '1563584488477302874', rank: 'Belvédelmi Ügynök', nickRank: 'Belv. Ügynök', badge: 'BVI-71', group: 'Hivatásos állomány' },
  { id: '1422651451418738731', rank: 'Belvédelmi Jelölt', nickRank: 'Belv. Jelölt', badge: 'BVI-90', group: 'Képzési állomány' }
]);
const belvRosterLocks = new Set();
let belvRosterBadgeSchemaPromise = null;
const belvRosterMonitorClients = new WeakSet();
const belvRosterNoticeAt = new Map();
function fail(status,message) { throw Object.assign(new Error(message), {status}); }
function requireDatabase() { if (!isPersistentStore()) fail(503, 'Az állománykezeléshez működő PostgreSQL-adatbázis szükséges.'); }
async function query(sql, values = []) {
  requireDatabase();
  const result = await dbQuery(sql, values);
  if (!result) fail(503, 'Az állománykezelés-adatbázis átmenetileg nem érhető el.');
  return result;
}
async function freshMember(guild, userId) {
  return guild.members.fetch({ user: userId, force: true }).catch(() => null);
}
function normalizedRosterChannel(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function belvNickname(member, entry, previous = null) {
  const current = String(member.nickname || member.user.globalName || member.user.username || 'Tag').trim();
  const badgeNumber = previous ? String(previous.badge).padStart(2, '0') : null;
  const oldBadges = previous ? ['BELV-', 'BVI-', 'BV-'].map((prefix) => prefix + badgeNumber) : [];
  const identity = oldBadges.reduce((name, badge) => stripManagedNickname(name, previous.nick_rank, badge), current);
  const suffix = ` | ${entry.nickRank} | ${entry.badge}`;
  const room = Math.max(1, 32 - Array.from(suffix).length);
  return `${Array.from(identity || member.user.username || 'Tag').slice(0, room).join('')}${suffix}`;
}
function hasBelvPersonnelRole(member, roleIdMap = configuredRankRoleMap(process.env.BELV_RANK_ROLE_IDS)) {
  return Boolean(rankForMember(member, roleIdMap));
}
function belvRosterEmbed(roster = BELV_ROSTER) {
  const embed = new EmbedBuilder()
    .setColor(0x1f4968)
    .setTitle('🏛️ BELVÉDELMI IGAZGATÓSÁG')
    .setDescription('**HIVATALOS JELVÉNYSZÁM- ÉS ÁLLOMÁNYI NYILVÁNTARTÁS**\nA lista csak a hivatalos BELV-rendfokozattal rendelkező tagokat mutatja. Ha valakiről lekerül az összes BELV-rangja, a bejegyzés automatikusan kikerül. A vezetőség BELV-, az állomány BVI-jelvényszámot kap. A becenév formátuma: `név | rang | BELV-XX / BVI-XX`.')
    .setFooter({ text: BELV_ROSTER_MARKER });
  for (const group of ['Felsővezetés', 'Vezetői állomány', 'Ellenőrzési állomány', 'Hivatásos állomány', 'Képzési állomány']) {
    const members = roster.filter((entry) => entry.group === group);
    embed.addFields({
      name: group,
      value: members.map((entry) => `<@${entry.id}> — **${entry.rank}** · **${entry.badge}**`).join('\n') || '—',
      inline: false
    });
  }
  embed.addFields({
    name: 'Jelvényszám-tartományok',
    value: 'Főigazgató **BELV-01** · Főigazgató-helyettes **BELV-02** · Igazgató **BELV-03** · Igazgatóhelyettes **BELV-04–09**\nFőosztályvezető **BVI-10–14** · Műveleti vezető **BVI-15–19** · Ellenőrzési vezető **BVI-20–24** · Főellenőr **BVI-25–34**\nVezető tiszt **BVI-35–39** · Belvédelmi tiszt **BVI-40–49** · Vezető ügynök **BVI-50–59** · Különleges ügynök **BVI-60–69** · Belvédelmi ügynök **BVI-70–89** · Belvédelmi jelölt **BVI-90–99**',
    inline: false
  }).addFields({
    name: 'Szabály',
    value: 'Előléptetéskor a régi azonosító visszavonandó, és az új rangtartományból kell kiosztani a következőt. Jelvényszám önállóan nem választható vagy adható át. ',
    inline: false
  }).setTimestamp();
  return embed;
}
async function ensureBelvRosterBadgeTable() {
  if (!belvRosterBadgeSchemaPromise) {
    belvRosterBadgeSchemaPromise = (async () => {
      await query('CREATE TABLE IF NOT EXISTS nexabot_belv_roster_badges (guild_id TEXT NOT NULL,user_id TEXT NOT NULL,badge SMALLINT NOT NULL,rank_name TEXT NOT NULL,nick_rank TEXT NOT NULL,group_name TEXT NOT NULL,range_min SMALLINT NOT NULL,range_max SMALLINT NOT NULL,role_id TEXT,active BOOLEAN NOT NULL DEFAULT FALSE,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(guild_id,user_id))');
      await query('CREATE UNIQUE INDEX IF NOT EXISTS nexabot_belv_active_badge_idx ON nexabot_belv_roster_badges(guild_id,badge) WHERE active=TRUE');
    })().catch((error) => { belvRosterBadgeSchemaPromise = null; throw error; });
  }
  await belvRosterBadgeSchemaPromise;
}
async function fetchBelvRosterMembers(guild) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return await guild.members.fetch(); }
    catch (error) {
      lastError = error;
      const rateLimited = Number(error?.status) === 429 || /rate.?limit/i.test(String(error?.message || ''));
      if (!rateLimited || attempt === 2) break;
      const retryMatch = String(error?.message || '').match(/retry after ([\\d.]+) seconds/i);
      const retryAfter = Number(error?.retry_after ?? error?.retryAfter ?? error?.rawError?.retry_after ?? retryMatch?.[1]);
      const delayMs = Math.min(30000, Math.max(6000, Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter * 1000) + 250 : 8000));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw Object.assign(new Error('A dinamikus BELV-állomány lekéréséhez a Discord szervertaglista-hozzáférés szükséges. ' + (lastError?.message || '')), { status: 403, cause: lastError });
}
async function syncBelvRosterUnlocked(guild, actorId, botUserId) {
  if (guild?.id !== BELV_GUILD_ID) fail(403, 'Az állományi frissítés kizárólag a Belvédelmi Igazgatóság szerverén futtatható.');
  await guild.channels.fetch();
  const matches = [...guild.channels.cache.values()].filter((channel) => channel.type === ChannelType.GuildText && normalizedRosterChannel(channel.name).includes('allomanyi-nyilvantartas'));
  if (!matches.length) fail(404, 'Nem találom az állományi-nyilvántartás szövegcsatornát. A bot nem hozott létre másik csatornát.');
  if (matches.length > 1) fail(409, 'Több állományi-nyilvántartás csatornát találtam; nem választottam találomra.');
  const channel = matches[0];
  const bot = guild.members.me || await guild.members.fetchMe();
  if (!channel.permissionsFor(bot)?.has(PermissionFlagsBits.ViewChannel, true) || !channel.permissionsFor(bot)?.has(PermissionFlagsBits.SendMessages, true) || !channel.permissionsFor(bot)?.has(PermissionFlagsBits.EmbedLinks, true) || !channel.permissionsFor(bot)?.has(PermissionFlagsBits.ReadMessageHistory, true)) fail(403, 'A botnak látási, küldési, embed- és előzményolvasási jog kell az állományi nyilvántartás csatornában.');
  const recent = await channel.messages.fetch({ limit: 50 });
  const prior = [...recent.values()].find((message) => message.author?.id === botUserId && (message.embeds || []).some((embed) => (embed.footer?.text || embed.data?.footer?.text) === BELV_ROSTER_MARKER));
  const legacy = [...recent.values()].find((message) => {
    if (message.author?.id === botUserId) return false;
    const body = (message.content || '') + '\n' + (message.embeds || []).map((embed) => (embed.title || embed.data?.title || '') + '\n' + (embed.description || embed.data?.description || '') + '\n' + (embed.fields || embed.data?.fields || []).map((field) => field.value).join('\n')).join('\n');
    return body.includes('BELVÉDELMI IGAZGATÓSÁG') && body.includes('ÖSSZESEN: 25 BEJEGYZÉS') && body.includes('FBI');
  });
  await ensureBelvRosterBadgeTable();
  const seedValues = [], seedRows = [];
  for (const entry of BELV_ROSTER) {
    const number = Number(String(entry.badge).match(/(\d+)$/)?.[1]);
    if (!Number.isInteger(number) || number < 1 || number > 99) continue;
    const rankInfo = classifyBelvRole({ id: 'legacy-' + entry.id, name: entry.rank + ' ' + entry.badge });
    if (!rankInfo) continue;
    const offset = seedValues.length;
    seedValues.push(guild.id, entry.id, number, entry.rank, entry.nickRank, entry.group, rankInfo.min, rankInfo.max, null);
    seedRows.push('($' + (offset+1) + ',$' + (offset+2) + ',$' + (offset+3) + ',$' + (offset+4) + ',$' + (offset+5) + ',$' + (offset+6) + ',$' + (offset+7) + ',$' + (offset+8) + ',$' + (offset+9) + ',FALSE)');
  }
  if (seedRows.length) await query('INSERT INTO nexabot_belv_roster_badges(guild_id,user_id,badge,rank_name,nick_rank,group_name,range_min,range_max,role_id,active) VALUES ' + seedRows.join(',') + ' ON CONFLICT(guild_id,user_id) DO NOTHING', seedValues);
  const rows = (await query('SELECT user_id,badge,rank_name,nick_rank,group_name,range_min,range_max,role_id FROM nexabot_belv_roster_badges WHERE guild_id=$1', [guild.id])).rows;
  const previousByUser = new Map(rows.map((row) => [String(row.user_id), row]));
  const roleMap = configuredRankRoleMap(process.env.BELV_RANK_ROLE_IDS);
  const members = await fetchBelvRosterMembers(guild);
  const ranked = [], rankByUser = new Map(), failed = [], updated = [], unchanged = [], skipped = [], inactive = [];
  for (const member of members.values()) {
    if (member.user?.bot) continue;
    const rank = rankForMember(member, roleMap);
    if (rank) { ranked.push({ member, rank }); rankByUser.set(String(member.id), rank); }
  }
  ranked.sort((a, b) => a.member.id.localeCompare(b.member.id));
  const occupied = new Map(rows.filter((row) => rankByUser.has(String(row.user_id))).map((row) => [Number(row.badge), String(row.user_id)]));
  await query('UPDATE nexabot_belv_roster_badges SET active=FALSE WHERE guild_id=$1', [guild.id]);
  const activeEntries = [], writes = [];
  for (const { member, rank } of ranked) {
    const previous = previousByUser.get(String(member.id));
    const allowedRange = badgeRange(rank);
    let badgeNumber = null;
    if (previous && Number(previous.badge) >= allowedRange.min && Number(previous.badge) <= allowedRange.max && occupied.get(Number(previous.badge)) === String(member.id)) badgeNumber = Number(previous.badge);
    else {
      if (previous && occupied.get(Number(previous.badge)) === String(member.id)) occupied.delete(Number(previous.badge));
      const exactBadgeNumber = rank.exactBadge ? Number(String(rank.badge || '').match(/(\d+)$/)?.[1]) : null;
      if (Number.isInteger(exactBadgeNumber) && !occupied.has(exactBadgeNumber) && exactBadgeNumber >= allowedRange.min && exactBadgeNumber <= allowedRange.max) badgeNumber = exactBadgeNumber;
      if (badgeNumber == null) for (let candidate = allowedRange.min; candidate <= allowedRange.max; candidate += 1) if (!occupied.has(candidate)) { badgeNumber = candidate; break; }
    }
    if (badgeNumber == null) { failed.push({ id: member.id, reason: rank.group === 'Felsővezetés' || rank.group === 'Vezetői állomány' ? 'a BELV-01–BELV-24 vezetőségi tartományban nincs szabad jelvényszám' : 'a jelenlegi rendfokozati tartományban nincs szabad jelvényszám' }); continue; }
    occupied.set(badgeNumber, String(member.id));
    const badge = badgeCode(rank, badgeNumber);
    const entry = { id: member.id, rank: rank.rank, nickRank: rank.nickRank, badge, group: rank.group };
    activeEntries.push(entry);
    writes.push([guild.id, member.id, badgeNumber, rank.rank, rank.nickRank, rank.group, allowedRange.min, allowedRange.max, rank.roleId]);
    if (member.id === guild.ownerId) { skipped.push(member.id); continue; }
    if (!bot.permissions.has(PermissionFlagsBits.ManageNicknames)) { failed.push({ id: member.id, reason: 'a botnak nincs Becenevek kezelése jogosultsága; az állománylista ettől még frissült' }); continue; }
    if (member.id === guild.ownerId || bot.roles.highest.comparePositionTo(member.roles.highest) <= 0) { failed.push({ id: member.id, reason: 'a bot szerepköre nem jogosult a becenév módosítására' }); continue; }
    const nickname = belvNickname(member, entry, previous);
    if (member.nickname === nickname) { unchanged.push(member.id); continue; }
    try { await member.setNickname(nickname, 'Belv hivatalos állományfrissítés • ' + badge + ' • ' + actorId); updated.push(member.id); }
    catch (error) { failed.push({ id: member.id, reason: error?.message || 'Discord elutasította a becenév módosítását' }); }
  }
  for (let offset = 0; offset < writes.length; offset += 50) {
    const chunk = writes.slice(offset, offset + 50), values = [], valueSql = [];
    for (const write of chunk) {
      const base = values.length;
      values.push(...write);
      valueSql.push('($' + (base+1) + ',$' + (base+2) + ',$' + (base+3) + ',$' + (base+4) + ',$' + (base+5) + ',$' + (base+6) + ',$' + (base+7) + ',$' + (base+8) + ',$' + (base+9) + ',TRUE,NOW())');
    }
    await query('INSERT INTO nexabot_belv_roster_badges(guild_id,user_id,badge,rank_name,nick_rank,group_name,range_min,range_max,role_id,active,updated_at) VALUES ' + valueSql.join(',') + ' ON CONFLICT(guild_id,user_id) DO UPDATE SET badge=EXCLUDED.badge,rank_name=EXCLUDED.rank_name,nick_rank=EXCLUDED.nick_rank,group_name=EXCLUDED.group_name,range_min=EXCLUDED.range_min,range_max=EXCLUDED.range_max,role_id=EXCLUDED.role_id,active=TRUE,updated_at=NOW()', values);
  }
  for (const member of members.values()) {
    if (member.user?.bot || rankByUser.has(String(member.id))) continue;
    const previous = previousByUser.get(String(member.id));
    if (!previous) continue;
    inactive.push(member.id);
    if (!bot.permissions.has(PermissionFlagsBits.ManageNicknames) || member.id === guild.ownerId || bot.roles.highest.comparePositionTo(member.roles.highest) <= 0) continue;
    const oldBadges = ['BELV-', 'BVI-', 'BV-'].map((prefix) => prefix + String(previous.badge).padStart(2, '0'));
    const sourceName = member.nickname || member.user.globalName || member.user.username;
    const cleaned = oldBadges.reduce((name, badge) => stripManagedNickname(name, previous.nick_rank, badge), String(sourceName || '').trim());
    if (cleaned === String(sourceName || '').trim()) continue;
    try { await member.setNickname(cleaned.slice(0, 32), 'Belv rang megszűnt; a NEXA által kezelt rangrészt eltávolította'); }
    catch (error) { failed.push({ id: member.id, reason: error?.message || 'A korábbi BELV-névrészt nem sikerült eltávolítani' }); }
  }
  const payload = { embeds: [belvRosterEmbed(activeEntries)], allowedMentions: { parse: [] } };
  const rosterMessage = prior ? await prior.edit(payload) : await channel.send(payload);
  const canDeleteLegacy = Boolean(legacy && channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageMessages, true));
  const oldMessageRemoved = canDeleteLegacy ? await legacy.delete('NEXA: régi kézi Belv állománylista lecserélése').then(() => true).catch(() => false) : false;
  await recordAudit('belv_roster_synced', { guildId: guild.id, actorId, targetId: rosterMessage.id, metadata: { updated: updated.length, unchanged: unchanged.length, skipped, failed: failed.map((item) => item.id), members: activeEntries.length, inactive: inactive.length } }).catch((error) => recordError(error, { command: 'belv_roster_audit', guildId: guild.id, userId: actorId }));
  return { channel, rosterMessage, updated, unchanged, skipped, inactive, activeRoster: activeEntries, missing: [], failed, total: activeEntries.length, oldMessageRemoved, legacyMessageKept: Boolean(legacy && !canDeleteLegacy) };
}
async function syncBelvRoster(guild, actorId, botUserId) {
  if (belvRosterLocks.has(guild?.id)) fail(409, 'Az állomány frissítése már folyamatban van. Várd meg az eredményt.');
  belvRosterLocks.add(guild?.id);
  try { return await syncBelvRosterUnlocked(guild, actorId, botUserId); }
  finally { belvRosterLocks.delete(guild?.id); }
}
function belvRankSignature(member) {
  const rank = rankForMember(member, configuredRankRoleMap(process.env.BELV_RANK_ROLE_IDS));
  return rank ? `${rank.roleId || ''}:${rank.key}:${rank.min}-${rank.max}` : '';
}
function belvRankRoleSignature(role) {
  const rank = classifyBelvRole(role, configuredRankRoleMap(process.env.BELV_RANK_ROLE_IDS));
  return rank ? `${role.id}:${rank.key}:${rank.min}-${rank.max}:${Number(role.position || 0)}` : '';
}
function belvRankRoleChanged(oldRole, newRole) {
  return belvRankRoleSignature(oldRole) !== belvRankRoleSignature(newRole);
}
function startBelvRosterMonitor(client) {
  if (!client || belvRosterMonitorClients.has(client)) return false;
  belvRosterMonitorClients.add(client);
  let pending = null, running = false;
  const notifyOwner = async (guild, message) => {
    if (!guild) return;
    const now = Date.now(), last = belvRosterNoticeAt.get(guild.id) || 0;
    if (now - last < 30 * 60 * 1000) return;
    belvRosterNoticeAt.set(guild.id, now);
    const owner = await guild.fetchOwner().catch(() => null);
    await owner?.send(`🏛️ **Belv állományfigyelő**\n${message}`).catch(() => null);
  };
  const run = async (reason) => {
    if (running) return;
    running = true;
    try {
      const guild = client.guilds.cache.get(BELV_GUILD_ID);
      if (!guild) return;
      const result = await syncBelvRoster(guild, client.user.id, client.user.id);
      const blocked = result.failed.filter((item) => item.reason.includes('szerepköre nem jogosult'));
      if (blocked.length) await notifyOwner(guild, `A rangsorrend miatt **${blocked.length}** tagnál nem tudtam becenevet frissíteni. Tedd a bot rangját az érintett tagok rangjai fölé, és ellenőrizd a „Becenevek kezelése” jogosultságot. A következő ellenőrzés automatikusan újrapróbálja.`);
    } catch (error) {
      await recordError(error, { command: 'belv_roster_monitor', guildId: BELV_GUILD_ID, reason }).catch(() => null);
      await notifyOwner(client.guilds.cache.get(BELV_GUILD_ID), 'Az automatikus állományfrissítés nem sikerült. Ellenőrizd az állományi-nyilvántartás csatornát és a bot jogosultságait. A bot később újra próbálja.');
    } finally { running = false; }
  };
  const schedule = (reason) => {
    if (pending) clearTimeout(pending);
    pending = setTimeout(() => { pending = null; run(reason); }, 5000);
    pending.unref?.();
  };
  client.on('guildMemberUpdate', (oldMember, newMember) => {
    if (newMember.guild?.id !== BELV_GUILD_ID) return;
    if (belvRankSignature(oldMember) !== belvRankSignature(newMember)) schedule('member-rank-change');
  });
  client.on('guildMemberRemove', (member) => {
    if (member.guild?.id === BELV_GUILD_ID && belvRankSignature(member)) schedule('ranked-member-left');
  });
  client.on('guildMemberAdd', (member) => { if (member.guild?.id === BELV_GUILD_ID && belvRankSignature(member)) schedule('ranked-member-joined'); });
  client.on('guildRoleUpdate', (oldRole, newRole) => { if (newRole.guild?.id === BELV_GUILD_ID && belvRankRoleChanged(oldRole, newRole)) schedule('rank-role-updated'); });
  client.on('guildRoleCreate', (role) => { if (role.guild?.id === BELV_GUILD_ID && belvRankRoleSignature(role)) schedule('rank-role-created'); });
  client.on('guildRoleDelete', (role) => { if (role.guild?.id === BELV_GUILD_ID && belvRankRoleSignature(role)) schedule('rank-role-deleted'); });
  if (client.guilds.cache.has(BELV_GUILD_ID)) schedule('startup-reconcile');
  return true;
}

function buildBelvRosterCommand() {
  return new SlashCommandBuilder().setName('allomany').setDescription('Belv hivatalos állományi nyilvántartása és jelvényszámai.')
    .setDMPermission(false).setDefaultMemberPermissions(null)
    .addSubcommand((sub) => sub.setName('frissites').setDescription('BVI-jelvényszámok, becenevek és a Belv állományi nyilvántartás frissítése.'));
}
async function handleBelvRosterCommand(interaction) {
  if (!interaction.deferred && !interaction.replied) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (!interaction.guild || interaction.guildId !== BELV_GUILD_ID) fail(403, 'Ez a parancs kizárólag a Belvédelmi Igazgatóság Discord-szerverén használható.');
    const member = await freshMember(interaction.guild, interaction.user.id);
    if (!member || member.id !== interaction.guild.ownerId && !isBotOwner(member.id)) fail(403, 'Az állományi nyilvántartást csak a Belv szerver tulajdonosa vagy a NEXA fő ownere frissítheti.');
    const result = await syncBelvRoster(interaction.guild, member.id, interaction.client.user.id);
    const errors = result.failed.length ? `\n**Nem módosult:** ${result.failed.map((entry) => `<@${entry.id}> — ${entry.reason}`).join('\n').slice(0, 900)}` : '';
    const missing = result.missing.length ? `\n**Nem található a szerveren:** ${result.missing.map((id) => `<@${id}>`).join(', ')}` : '';
    return interaction.editReply(`✅ **Belv állomány frissítve**\nCsatorna: ${result.channel}\nNyilvántartás: ${result.rosterMessage.url}\nAktív tag a listában: **${result.total}** · rang nélkül kikerült: **${result.inactive.length}**\nBecenév módosítva: **${result.updated.length}** · már megfelelő: **${result.unchanged.length}** · kihagyva: **${result.skipped.length}**${result.oldMessageRemoved ? '\nA régi kézi nyilvántartás lecserélve.' : ''}${missing}${errors}\n\nA vezetőségi tagok BELV-01–BELV-24 tartományból kapnak szabad jelvényszámot. A bot BELV-rangváltozáskor és újraindulás után szinkronizál; más szerepek változása nem indít állományfrissítést.`);
  } catch (error) {
    if (!error.status) await recordError(error, { command: 'belv_roster_sync', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => {});
    return interaction.editReply(`❌ ${error.status ? error.message : 'Az állományi frissítés nem sikerült. Ellenőrizd a bot naplóját.'}`);
  }
}
async function syncBelvGuildCommand(guild) {
  if (!guild?.commands) return;
  if (guild.id === BELV_GUILD_ID) {
    try { await require('./belv-legal').syncGuildCommands(guild); }
    catch (error) { await require('./telemetry').recordError(error, { module: 'belv_legal_command_sync', guildId: guild.id }).catch(() => null); }
  }
  if (guild.id === BELV_GUILD_ID) {
    try {
      const payload = require('./belv-kio').buildCommand().toJSON(), current = await guild.commands.fetch();
      const existing = [...current.values()].find((command) => command.name === payload.name);
      if (existing) await existing.edit(payload); else await guild.commands.create(payload);
    } catch (error) { await require('./telemetry').recordError(error, { module: 'belv_kio_command_sync', guildId: guild.id }).catch(() => null); }
  }
  if (guild.id === BELV_GUILD_ID) {
    try { await require('./holiday-theme').syncGuildCommand(guild); }
    catch (error) { await require('./telemetry').recordError(error, { module: 'belv_holiday_command_sync', guildId: guild.id }).catch(() => null); }
  }
  await require('./belv-oral-exam').syncGuildCommand(guild);
  if (guild.id === BELV_GUILD_ID) {
    try { await require('./bomo').syncSetupCommand(guild); }
    catch (error) { await require('./telemetry').recordError(error, { module: 'bomo_setup_sync', guildId: guild.id }).catch(() => null); }
  }
  if (guild.id === BELV_GUILD_ID) {
    try { await require('./belv-activity').syncGuildCommands(guild); }
    catch (error) { await require('./telemetry').recordError(error, { module: 'belv_activity_command_sync', guildId: guild.id }).catch(() => null); }
  }
  const commands = await guild.commands.fetch(), existing = [...commands.values()].find((command) => command.name === 'mdt');
  const rosterCommand = [...commands.values()].find((command) => command.name === 'allomany');
  const disciplineCommand = [...commands.values()].find((command) => command.name === 'belv-rendszer');
  const kioCommand = [...commands.values()].find((command) => command.name === 'belv-kio');
  if (existing) await existing.delete();
  if (guild.id!==BELV_GUILD_ID) {
    if (rosterCommand) await rosterCommand.delete();
    if (disciplineCommand) await disciplineCommand.delete();
    if (kioCommand) await kioCommand.delete();
    return;
  }
  if (guild.id === BELV_GUILD_ID) {
    const rosterPayload = buildBelvRosterCommand().toJSON();
    if (rosterCommand) await rosterCommand.edit(rosterPayload); else await guild.commands.create(rosterPayload);
  } else if (rosterCommand) {
    await rosterCommand.delete();
  }
  if (guild.id === BELV_GUILD_ID) {
    const payload = require('./belv-discipline').buildCommand().toJSON();
    if (disciplineCommand) await disciplineCommand.edit(payload); else await guild.commands.create(payload);
  } else if (disciplineCommand) {
    await disciplineCommand.delete();
  }
  if (guild.id === BELV_GUILD_ID) {
    const payload = require('./belv-kio').buildCommand().toJSON();
    if (kioCommand) await kioCommand.edit(payload); else await guild.commands.create(payload);
  } else if (kioCommand) {
    await kioCommand.delete();
  }
  if (guild.id === BELV_GUILD_ID) {
    await require('./belv-divisions').syncGuildCommand(guild);
  }
}
async function syncBelvGuildCommands(client) {
  const result = { synced: [], failed: [] };
  for (const guild of client.guilds.cache.values()) {
    try { await syncBelvGuildCommand(guild); result.synced.push(guild.id); }
    catch (error) {
      result.failed.push(guild.id);
      await recordError(error, { command: 'belv_guild_registration', guildId: guild.id }).catch(() => {});
    }
  }
  return result;
}

module.exports={BELV_GUILD_ID,buildBelvRosterCommand,handleBelvRosterCommand,syncBelvGuildCommand,syncBelvGuildCommands,
  startBelvRosterMonitor,belvRankSignature,belvRankRoleChanged};
