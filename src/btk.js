'use strict';

const crypto = require('node:crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { dbQuery, isPersistentStore, isBotOwner } = require('./config');
const { recordAudit, recordError } = require('./telemetry');
const { CATEGORIES, validateDataset, searchArticles, calculatePenalty, formatDuration } = require('./btk-core');
const DATA = require('./btk-data');

const EPHEMERAL = MessageFlags.Ephemeral;
const COLOR = 0x7865f4;
const BTK_PUBLISHER_ID = '1221443482829193270';
function canPublish(userId) { return String(userId || '') === BTK_PUBLISHER_ID; }
const SETTINGS_DEFAULTS = Object.freeze({
  enabled: true,
  maxPrisonMinutes: 240,
  reportChannelId: null,
  roles: { search: [], calculate: [], history: [], record: [], manage: [] }
});

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
async function query(sql, values = []) {
  if (!isPersistentStore()) fail('A BTK-hoz működő, tartós PostgreSQL-adatbázis szükséges.', 503);
  const result = await dbQuery(sql, values);
  if (!result) fail('A BTK-adatbázis átmenetileg nem érhető el.', 503);
  return result;
}

function mergeSettings(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const roles = input.roles && typeof input.roles === 'object' && !Array.isArray(input.roles) ? input.roles : {};
  return {
    ...SETTINGS_DEFAULTS, ...input,
    maxPrisonMinutes: Number.isSafeInteger(Number(input.maxPrisonMinutes)) && Number(input.maxPrisonMinutes) >= 0 ? Number(input.maxPrisonMinutes) : SETTINGS_DEFAULTS.maxPrisonMinutes,
    roles: Object.fromEntries(Object.keys(SETTINGS_DEFAULTS.roles).map((key) => [key, [...new Set((Array.isArray(roles[key]) ? roles[key] : []).filter((id) => /^\d{16,22}$/.test(String(id))).map(String))]]))
  };
}

async function seedCanonicalDataset() {
  const articles = validateDataset(DATA.articles);
  const result = await query(`WITH source AS (
    SELECT value AS article, (value->>'number')::smallint AS paragraph
    FROM jsonb_array_elements($1::jsonb) AS value
  ), inserted AS (
    INSERT INTO nexabot_btk_articles(paragraph,article,version,active,updated_by)
    SELECT paragraph,article,1,TRUE,'NEXA/BTK/2026' FROM source
    ON CONFLICT(paragraph) DO NOTHING RETURNING paragraph,article,version
  )
  INSERT INTO nexabot_btk_article_versions(paragraph,version,snapshot,actor_id,reason)
  SELECT paragraph,version,article,'NEXA/BTK/2026','A felhasználó által megadott BTK-2026-forrás első betöltése.' FROM inserted
  ON CONFLICT(paragraph,version) DO NOTHING`, [JSON.stringify(articles)]);
  return result.rowCount || 0;
}

async function getArticles({ includeArchived = false } = {}) {
  await seedCanonicalDataset();
  const result = await query(`SELECT paragraph,article,version,active FROM nexabot_btk_articles ${includeArchived ? '' : 'WHERE active=TRUE'} ORDER BY paragraph`);
  return result.rows.map((row) => ({ ...row.article, number: Number(row.paragraph), version: Number(row.version), active: Boolean(row.active) }));
}

async function getArticle(number, { includeArchived = false } = {}) {
  await seedCanonicalDataset();
  const result = await query(`SELECT paragraph,article,version,active FROM nexabot_btk_articles WHERE paragraph=$1 ${includeArchived ? '' : 'AND active=TRUE'}`, [Number(number)]);
  const row = result.rows[0];
  return row ? { ...row.article, number: Number(row.paragraph), version: Number(row.version), active: Boolean(row.active) } : null;
}

async function getSettings(guildId) {
  const row = (await query('SELECT settings FROM nexabot_btk_settings WHERE guild_id=$1', [String(guildId)])).rows[0];
  return mergeSettings(row?.settings);
}

async function isInstalled(guildId) {
  const result = await query('SELECT 1 FROM nexabot_btk_installations WHERE guild_id=$1', [String(guildId)]);
  return result.rows.length > 0;
}

async function saveSettings(guildId, actorId, patch) {
  const current = await getSettings(guildId);
  const next = mergeSettings({ ...current, ...patch, roles: { ...current.roles, ...(patch.roles || {}) } });
  await query(`INSERT INTO nexabot_btk_settings(guild_id,settings,updated_by,updated_at) VALUES($1,$2::jsonb,$3,NOW())
    ON CONFLICT(guild_id) DO UPDATE SET settings=EXCLUDED.settings,updated_by=EXCLUDED.updated_by,updated_at=NOW()`, [String(guildId), JSON.stringify(next), String(actorId)]);
  await recordAudit('btk_settings_changed', { guildId, actorId, metadata: { keys: Object.keys(patch) } }).catch(() => null);
  return next;
}

async function publishedPanel(guildId) {
  return (await query('SELECT channel_id,message_id FROM nexabot_btk_panels WHERE guild_id=$1', [guildId])).rows[0];
}

async function recoverPublishedPanel(interaction, channelId) {
  const { guildId, message, client } = interaction;
  if (!channelId || !message?.id || !client.user?.id || message.author?.id !== client.user.id || message.flags.has(EPHEMERAL)) return null;

  // The former cleanup removed panel registrations but retained the publication audit and installation scope.
  const result = await query(`WITH latest AS (
      SELECT target_id, metadata->>'channelId' AS channel_id
      FROM nexabot_audit_logs WHERE guild_id=$1 AND action='btk_panel_published' AND target_id IS NOT NULL
      ORDER BY created_at DESC,id DESC LIMIT 1
    )
    INSERT INTO nexabot_btk_panels(guild_id,channel_id,message_id)
    SELECT $1,$2,target_id FROM latest WHERE target_id=$3 AND (channel_id IS NULL OR channel_id=$2)
      AND EXISTS (SELECT 1 FROM nexabot_btk_installations WHERE guild_id=$1)
    ON CONFLICT(guild_id) DO NOTHING RETURNING channel_id,message_id`, [guildId, channelId, message.id]);
  return result.rows[0] || await publishedPanel(guildId);
}

async function enabledSettings(guildId) {
  const settings = await getSettings(guildId);
  if (!settings.enabled) fail('A BTK-modul ezen a Discord-szerveren ki van kapcsolva.', 403);
  return settings;
}

async function requireAccess(interaction) {
  if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionFlagsBits.ViewChannel)) {
    fail('Ehhez a BTK-művelethez látnod kell a panel csatornáját.', 403);
  }
  const message = interaction.message;
  // discord.js can lack interaction.channelId when Discord omits the embedded channel object.
  const channelId = interaction.channelId || message?.channelId;
  if (!channelId || (message?.channelId && message.channelId !== channelId) ||
      (message?.guildId && message.guildId !== interaction.guildId)) {
    fail('A BTK-panel csatornája nem ellenőrizhető. Nyisd meg újra a panelt.', 403);
  }
  let panel = await publishedPanel(interaction.guildId);
  let settings;
  if (!panel && interaction.isButton()) {
    settings = await enabledSettings(interaction.guildId);
    panel = await recoverPublishedPanel(interaction, channelId);
  }
  if (panel?.channel_id !== channelId ||
      (message && !message.flags.has(EPHEMERAL) && message.id !== panel.message_id)) {
    const currentPanel = panel?.channel_id === channelId
      ? ` https://discord.com/channels/${interaction.guildId}/${channelId}/${panel.message_id}` : '';
    const guidance = !panel && canPublish(interaction.user.id) ? ' Helyezd ki újra a panelt a /nexa panel paranccsal.' : '';
    fail(`A szerver aktuális BTK-paneljéről indítsd a műveletet.${currentPanel}${guidance}`, 403);
  }
  return settings || await enabledSettings(interaction.guildId);
}

function formatArticle(article, { compact = false } = {}) {
  const parts = [
    `**${article.category}**`,
    article.definitionProvided === false ? '*A kiadott BTK-forrás nem ad külön meghatározást ehhez a tételhez.*' : article.definition,
    `⏱️ ${formatDuration(article.prisonMinutes)}  ·  💶 ${Number(article.fineEuros).toLocaleString('hu-HU')} €`
  ];
  if (article.confiscations?.length) parts.push(`📦 **Elkobzás:** ${article.confiscations.join(', ')}`);
  if (article.measures?.length) parts.push(`🚫 **Intézkedés:** ${article.measures.join(', ')}`);
  return compact ? parts.filter(Boolean).join('\n').slice(0, 900) : parts.filter(Boolean).join('\n\n').slice(0, 1024);
}

function articleEmbed(article) {
  return new EmbedBuilder().setColor(COLOR).setTitle(`§ ${article.number} – ${article.title}`)
    .setDescription(formatArticle(article)).addFields({ name: 'Forrás', value: DATA.sourceTitle, inline: true }, { name: 'Verzió', value: String(article.version || DATA.version), inline: true })
    .setFooter({ text: 'NEXA • Egységes BTK • A döntés az intézkedő személy felelőssége' });
}

function resultsEmbed(items, queryText, page, total) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(queryText ? `🔎 BTK-keresés: ${queryText}` : '📚 BTK-találatok')
    .setDescription(items.length ? items.map((article) => `### § ${article.number} – ${article.title}\n${formatArticle(article, { compact: true })}`).join('\n\n').slice(0, 4000) : 'Nincs találat a keresésre.')
    .setFooter({ text: `${total} találat • ${page + 1}. oldal • ${DATA.documentId}` });
  return embed;
}

function resultButtons(sessionId, page, total) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`btk:page:${sessionId}:${Math.max(0, page - 1)}`).setLabel('← Előző').setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
    new ButtonBuilder().setCustomId(`btk:page:${sessionId}:${page + 1}`).setLabel('Következő →').setStyle(ButtonStyle.Secondary).setDisabled((page + 1) * 10 >= total)
  );
}

async function makeSearchSession(guildId, userId, queryText = '', category = null, filters = {}) {
  const id = crypto.randomUUID();
  await query(`DELETE FROM nexabot_btk_search_sessions WHERE expires_at<NOW()`);
  await query(`INSERT INTO nexabot_btk_search_sessions(id,guild_id,user_id,query,category,filters,expires_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,NOW()+INTERVAL '20 minutes')`, [id, String(guildId), String(userId), String(queryText || '').slice(0, 80), category, JSON.stringify(filters)]);
  return id;
}

async function searchSession(id, guildId, userId, page = 0) {
  const row = (await query(`SELECT query,category,filters FROM nexabot_btk_search_sessions WHERE id=$1 AND guild_id=$2 AND user_id=$3 AND expires_at>NOW()`, [id, String(guildId), String(userId)])).rows[0];
  if (!row) fail('A keresés lejárt. Indíts új keresést.', 410);
  const articles = await getArticles();
  const result = searchArticles(articles, row.query, { ...(row.filters || {}), category: row.category, offset: Math.max(0, page) * 10, limit: 10 });
  return { embed: resultsEmbed(result.results, row.query || row.category || '', Math.max(0, page), result.total), components: [resultButtons(id, Math.max(0, page), result.total)] };
}

async function replySearch(interaction, queryText, category = null, page = 0, filters = {}) {
  const articles = await getArticles();
  const result = searchArticles(articles, queryText, { ...filters, category, offset: page * 10, limit: 10 });
  const id = await makeSearchSession(interaction.guildId, interaction.user.id, queryText, category, filters);
  return interaction.reply({ embeds: [resultsEmbed(result.results, queryText || category || '', page, result.total)], components: [resultButtons(id, page, result.total)], flags: EPHEMERAL });
}

function panelPayload() {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btk:search').setLabel('🔍 Keresés').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('btk:categories').setLabel('📚 Kategóriák').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('btk:calculator').setLabel('⚖️ Büntetéskalkulátor').setStyle(ButtonStyle.Secondary)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btk:book').setLabel('📜 Teljes törvénykönyv').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('btk:history').setLabel('📋 Büntetési előzmények').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('btk:rules').setLabel('📖 Szabályzat').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('btk:manage').setLabel('⚙️ BTK kezelése').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [new EmbedBuilder().setColor(COLOR).setTitle('⚖️ NEXA | BTK Center')
    .setDescription('Alföld RP • Egységes Büntető Törvénykönyv 2026\n\nKeresd meg a paragrafusokat, böngéssz kategóriánként, vagy számítsd ki több tétel összesített büntetését. A BTK és az előzmények az adatbázisban tárolódnak.')
    .addFields({ name: 'Tételek', value: `${DATA.articleCount} paragrafus · 0–149. §`, inline: true }, { name: 'Tételenkénti bírságmaximum', value: `${DATA.maxFineEuros.toLocaleString('hu-HU')} €`, inline: true })
    .setFooter({ text: `${DATA.documentId} • ${DATA.version}` })], components: [row1, row2], allowedMentions: { parse: [] } };
}

async function savePublication(guildId, channelId, messageId, previousId, actorId) {
  const saved = await query(`WITH saved AS (
    INSERT INTO nexabot_btk_panels(guild_id,channel_id,message_id)
    VALUES($1,$2,$3) ON CONFLICT(guild_id) DO UPDATE SET
      channel_id=EXCLUDED.channel_id,message_id=EXCLUDED.message_id,updated_at=NOW()
    WHERE nexabot_btk_panels.message_id=$4 RETURNING guild_id,message_id
  ), installation AS (
    INSERT INTO nexabot_btk_installations(guild_id) SELECT guild_id FROM saved
    ON CONFLICT(guild_id) DO NOTHING
  ), enabled AS (
    INSERT INTO nexabot_btk_settings(guild_id,settings,updated_by)
    SELECT guild_id,'{"enabled":true}'::jsonb,$5 FROM saved
    ON CONFLICT(guild_id) DO UPDATE SET
      settings=nexabot_btk_settings.settings || '{"enabled":true}'::jsonb,
      updated_by=EXCLUDED.updated_by,updated_at=NOW()
    WHERE nexabot_btk_settings.settings->>'enabled'='false'
  ) SELECT message_id FROM saved`, [guildId,channelId,messageId,previousId,actorId]);
  if (!saved.rows.length) fail('A panel közben máshová került. Próbáld újra.', 409);
}

async function publishPanel(interaction) {
  if (!canPublish(interaction.user?.id)) fail('A BTK-panelt csak a kijelölt tulajdonosi fiók helyezheti ki.', 403);
  const { guild, guildId, channel } = interaction;
  const previous = await publishedPanel(guildId);
  const payload = panelPayload();
  let message;
  if (previous?.channel_id === channel.id) {
    try {
      message = await channel.messages.fetch({ message: previous.message_id, force: true });
    } catch (error) {
      if (error.code !== 10008) throw error;
    }
  }
  if (message?.author.id === interaction.client.user.id) {
    const edited = await message.edit(payload);
    await savePublication(guildId,channel.id,message.id,previous.message_id,interaction.user.id);
    return edited;
  }

  const created = await channel.send(payload);
  try {
    await savePublication(guildId, channel.id, created.id, previous?.message_id || null, interaction.user.id);
  } catch (error) {
    await created.delete().catch(() => null);
    throw error;
  }

  if (previous) {
    try {
      const oldChannel = await guild.channels.fetch(previous.channel_id);
      const oldMessage = await oldChannel?.messages?.fetch(previous.message_id);
      if (oldMessage?.author.id === interaction.client.user.id) await oldMessage.delete();
    } catch (error) {
      if (![10003, 10008].includes(error.code)) {
        await recordError(error, { command: 'btk_old_panel_cleanup', guildId }).catch(() => null);
      }
    }
  }
  await recordAudit('btk_panel_published', { guildId, actorId: interaction.user.id, targetId: created.id,
    metadata: { channelId: channel.id } }).catch(() => null);
  return created;
}

async function openSearchModal(interaction) {
  const modal = new ModalBuilder().setCustomId('btk:search:submit').setTitle('BTK-paragrafus keresése')
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('query').setLabel('Paragrafusszám, bűncselekmény vagy kulcsszó').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true).setPlaceholder('Például: 27, menekülés, fegyver')));
  return interaction.showModal(modal);
}

async function beginCalculator(interaction, settings) {
  const id = crypto.randomUUID();
  await query(`DELETE FROM nexabot_btk_calculations WHERE expires_at<NOW()`);
  await query(`INSERT INTO nexabot_btk_calculations(id,guild_id,user_id,paragraphs,expires_at) VALUES($1,$2,$3,'[]'::jsonb,NOW()+INTERVAL '2 hours')`, [id, interaction.guildId, interaction.user.id]);
  return renderCalculator(interaction, id, settings, false);
}

async function loadCalculator(id, interaction) {
  const row = (await query(`SELECT paragraphs FROM nexabot_btk_calculations WHERE id=$1 AND guild_id=$2 AND user_id=$3 AND expires_at>NOW()`, [id, interaction.guildId, interaction.user.id])).rows[0];
  if (!row) fail('Ez a kalkuláció lejárt vagy másik felhasználóhoz tartozik.', 410);
  return (Array.isArray(row.paragraphs) ? row.paragraphs : []).map(Number);
}

function calcSummaryEmbed(selected, total, overlaps, maxMinutes) {
  const detail = selected.length ? selected.map((a) => `§${a.number} · ${a.title} — ${formatDuration(a.prisonMinutes)}, ${a.fineEuros.toLocaleString('hu-HU')} €`).join('\n') : 'Még nem választottál paragrafust.';
  const lines = [`**Tételek (${selected.length})**\n${detail}`, `**Összesített büntetés**\n${formatDuration(total.prisonMinutes)} · ${total.fineEuros.toLocaleString('hu-HU')} €`];
  if (total.confiscations.length) lines.push(`**Elkobzás**\n${total.confiscations.join(', ')}`);
  if (total.measures.length) lines.push(`**Egyéb intézkedés**\n${total.measures.join(', ')}`);
  if (overlaps.length) lines.push(`⚠️ **Lehetséges átfedés:** ${overlaps.join(', ')}. Ellenőrizd, hogy önálló cselekményekről van-e szó.`);
  lines.push(`Szervermaximum: ${formatDuration(maxMinutes)}. A kalkuláció nem szab ki automatikusan büntetést.`);
  return new EmbedBuilder().setColor(COLOR).setTitle('⚖️ Büntetéskalkulátor').setDescription(lines.join('\n\n').slice(0, 4000)).setFooter({ text: DATA.documentId });
}

async function renderCalculator(interaction, id, settings, update) {
  const numbers = await loadCalculator(id, interaction);
  const articles = await getArticles();
  const selected = numbers.map((number) => articles.find((article) => article.number === number)).filter(Boolean);
  let total = { prisonMinutes: 0, fineEuros: 0, confiscations: [], measures: [], overlaps: [] };
  if (selected.length) total = calculatePenalty(articles, numbers, settings.maxPrisonMinutes);
  const rows = [];
  const controls = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`btk:calc:add:${id}`).setLabel('＋ Tétel hozzáadása').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`btk:calc:remove:${id}`).setLabel('− Tétel eltávolítása').setStyle(ButtonStyle.Secondary).setDisabled(!numbers.length),
    new ButtonBuilder().setCustomId(`btk:calc:report:${id}`).setLabel('📋 Jelentés rögzítése').setStyle(ButtonStyle.Success).setDisabled(!numbers.length),
    new ButtonBuilder().setCustomId(`btk:calc:close:${id}`).setLabel('Bezárás').setStyle(ButtonStyle.Secondary)
  );
  rows.push(controls);
  const payload = { embeds: [calcSummaryEmbed(selected, total, total.overlaps, settings.maxPrisonMinutes)], components: rows, allowedMentions: { parse: [] } };
  if (update) return interaction.update(payload);
  return interaction.reply({ ...payload, flags: EPHEMERAL });
}

async function categoryPicker(interaction, calcId = null) {
  const menu = new StringSelectMenuBuilder().setCustomId(calcId ? `btk:calc:category:${calcId}` : 'btk:category')
    .setPlaceholder('Válassz egy BTK-kategóriát').setMinValues(1).setMaxValues(1)
    .addOptions(CATEGORIES.map((category, index) => ({ label: category.slice(0, 100), value: String(index) })));
  return interaction.reply({ content: 'Válassz kategóriát:', components: [new ActionRowBuilder().addComponents(menu)], flags: EPHEMERAL });
}

async function showCategoryArticles(interaction, categoryIndex, calcId) {
  const category = CATEGORIES[Number(categoryIndex)];
  if (!category) fail('Érvénytelen BTK-kategória.');
  const articles = (await getArticles()).filter((article) => article.category === category);
  if (!articles.length) fail('Ebben a kategóriában nincs aktív paragrafus.');
  const options = articles.slice(0, 25).map((article) => ({
    label: `§${article.number} · ${article.title}`.slice(0, 100), value: String(article.number),
    description: `${article.prisonMinutes} perc · ${article.fineEuros.toLocaleString('hu-HU')} €`.slice(0, 100)
  }));
  const menu = new StringSelectMenuBuilder().setCustomId(`btk:calc:articles:${calcId}`).setPlaceholder(`${category} • válassz paragrafust`)
    .setMinValues(1).setMaxValues(Math.min(5, options.length)).addOptions(options);
  const text = articles.length > 25 ? `A Discord egy listában legfeljebb 25 tételt jelenít meg; ebben a kategóriában ${articles.length} találat van. A teljes kereséshez használd a /btk keresés parancsot.` : 'Egyszerre legfeljebb öt külön paragrafust választhatsz ki.';
  return interaction.update({ content: text, components: [new ActionRowBuilder().addComponents(menu)] });
}

async function setCalculationArticles(interaction, id, selectedValues) {
  const oldNumbers = await loadCalculator(id, interaction);
  const add = selectedValues.map(Number);
  const duplicates = add.filter((number) => oldNumbers.includes(number));
  if (duplicates.length) fail(`Már hozzáadtad: ${duplicates.map((n) => `§${n}`).join(', ')}.`);
  const combined = [...oldNumbers, ...add];
  if (combined.length > 25) fail('Egy kalkuláció legfeljebb 25 külön paragrafust tartalmazhat.');
  const articles = await getArticles();
  const settings = await getSettings(interaction.guildId);
  calculatePenalty(articles, combined, settings.maxPrisonMinutes);
  await query('UPDATE nexabot_btk_calculations SET paragraphs=$1::jsonb,expires_at=NOW()+INTERVAL \'2 hours\' WHERE id=$2 AND guild_id=$3 AND user_id=$4', [JSON.stringify(combined), id, interaction.guildId, interaction.user.id]);
  await renderCalculator(interaction, id, settings, true);
}

async function removeCalculationArticles(interaction, id, values) {
  const numbers = await loadCalculator(id, interaction);
  const remove = new Set(values.map(Number));
  await query('UPDATE nexabot_btk_calculations SET paragraphs=$1::jsonb,expires_at=NOW()+INTERVAL \'2 hours\' WHERE id=$2 AND guild_id=$3 AND user_id=$4', [JSON.stringify(numbers.filter((n) => !remove.has(n))), id, interaction.guildId, interaction.user.id]);
  await renderCalculator(interaction, id, await getSettings(interaction.guildId), true);
}

async function openRemovalPicker(interaction, id) {
  const numbers = await loadCalculator(id, interaction);
  const articles = await getArticles();
  const options = numbers.map((number) => articles.find((article) => article.number === number)).filter(Boolean).map((article) => ({ label: `§${article.number} · ${article.title}`.slice(0, 100), value: String(article.number) }));
  const menu = new StringSelectMenuBuilder().setCustomId(`btk:calc:remove-select:${id}`).setPlaceholder('Eltávolítandó paragrafus(ok)').setMinValues(1).setMaxValues(Math.min(options.length, 25)).addOptions(options);
  return interaction.reply({ content: 'Válaszd ki az eltávolítandó tételeket:', components: [new ActionRowBuilder().addComponents(menu)], flags: EPHEMERAL });
}

async function openReportModal(interaction, id) {
  const numbers = await loadCalculator(id, interaction);
  if (!numbers.length) fail('Előbb adj legalább egy paragrafust a kalkulátorhoz.');
  const modal = new ModalBuilder().setCustomId(`btk:report:${id}`).setTitle('Büntetési jelentés rögzítése')
    .addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('roblox').setLabel('Elkövető Roblox-neve').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('discord').setLabel('Elkövető Discord-neve / ID (ha ismert)').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(false)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('badge').setLabel('Intézkedő jelvényszáma').setStyle(TextInputStyle.Short).setMaxLength(32).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('faction').setLabel('Rendvédelmi frakció').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel('Indoklás és bizonyítéklink(ek)').setStyle(TextInputStyle.Paragraph).setMaxLength(1800).setRequired(true))
    );
  return interaction.showModal(modal);
}

function reportId(sequence) {
  const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `BTK-${date}-${String(sequence).padStart(6, '0')}`;
}

async function recordSentence(interaction, settings) {
  const id = interaction.customId.split(':')[2];
  const numbers = await loadCalculator(id, interaction);
  const all = await getArticles();
  const penalty = calculatePenalty(all, numbers, settings.maxPrisonMinutes);
  const offender = interaction.fields.getTextInputValue('roblox').trim();
  const offenderDiscord = interaction.fields.getTextInputValue('discord').trim() || null;
  const badge = interaction.fields.getTextInputValue('badge').trim();
  const faction = interaction.fields.getTextInputValue('faction').trim();
  const reasonText = interaction.fields.getTextInputValue('reason').trim();
  const separator = reasonText.match(/\n(?:bizony[ií]t[eé]k(?:ok)?|evidence)\s*:\s*/i);
  const reason = (separator ? reasonText.slice(0, separator.index) : reasonText).trim();
  const evidenceText = separator ? reasonText.slice(separator.index).replace(/^\n[^:]+:\s*/i, '').trim() : '';
  const evidence = evidenceText ? evidenceText.split(/\s+/).filter((item) => /^https?:\/\//i.test(item)).slice(0, 10) : [];
  const sequence = Number((await query("SELECT nextval('nexabot_btk_case_seq') AS value")).rows[0]?.value);
  const caseId = reportId(sequence);
  const snapshot = { documentId: DATA.documentId, dataVersion: DATA.version, articleVersions: penalty.articles.map((article) => ({ ...article })), prisonMinutes: penalty.prisonMinutes, fineEuros: penalty.fineEuros, confiscations: penalty.confiscations, measures: penalty.measures, overlaps: penalty.overlaps };
  const insert = await query(`INSERT INTO nexabot_btk_sentences(id,guild_id,request_key,offender_roblox,offender_discord,officer_name,officer_discord_id,badge_number,faction,paragraphs,penalty_snapshot,reason,evidence,report_channel_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13::jsonb,$14)
    ON CONFLICT(guild_id,request_key) DO NOTHING RETURNING id`, [caseId, interaction.guildId, interaction.id, offender, offenderDiscord, interaction.member?.displayName || interaction.user.globalName || interaction.user.username, interaction.user.id, badge, faction, JSON.stringify(numbers), JSON.stringify(snapshot), reason, JSON.stringify(evidence), null]);
  if (!insert.rows.length) fail('Ezt a jelentést már rögzítettük.', 409);
  await query('DELETE FROM nexabot_btk_calculations WHERE id=$1 AND guild_id=$2 AND user_id=$3', [id, interaction.guildId, interaction.user.id]);
  await recordAudit('btk_sentence_recorded', { guildId: interaction.guildId, actorId: interaction.user.id, targetId: caseId, metadata: { paragraphCount: numbers.length, fineEuros: penalty.fineEuros, prisonMinutes: penalty.prisonMinutes } }).catch(() => null);
  return interaction.reply({ content: `✅ A büntetési jelentés rögzítve: **${caseId}**\n${formatDuration(penalty.prisonMinutes)} · ${penalty.fineEuros.toLocaleString('hu-HU')} €`, flags: EPHEMERAL });
}

async function showHistory(interaction, page = 0, filter = '') {
  const offset = Math.max(0, Math.min(99, page)) * 10;
  const search = `%${String(filter || '').slice(0, 80)}%`;
  const result = await query(`SELECT id,offender_roblox,offender_discord,officer_name,badge_number,faction,paragraphs,penalty_snapshot,created_at
    FROM nexabot_btk_sentences WHERE guild_id=$1 AND ($2='' OR offender_roblox ILIKE $3 OR id ILIKE $3)
    ORDER BY created_at DESC LIMIT 10 OFFSET $4`, [interaction.guildId, String(filter || ''), search, offset]);
  const lines = result.rows.map((row) => {
    const snap = row.penalty_snapshot || {};
    return `**${row.id}** · ${new Date(row.created_at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' })}\nElkövető: ${row.offender_roblox} · ${row.faction} · ${formatDuration(snap.prisonMinutes || 0)} · ${Number(snap.fineEuros || 0).toLocaleString('hu-HU')} €`;
  });
  const embed = new EmbedBuilder().setColor(COLOR).setTitle('📋 Büntetési előzmények').setDescription(lines.join('\n\n').slice(0, 4000) || 'Nincs megjeleníthető rögzített büntetés.').setFooter({ text: `${page + 1}. oldal • jogosultság-ellenőrzött` });
  return interaction.reply({ embeds: [embed], flags: EPHEMERAL });
}

async function showRules(interaction) {
  const sections = [
    ['Büntetéskiszabási és eljárási szabályzat', DATA.sentencingRules],
    ['Felügyeleti és záró rendelkezések', DATA.supervisionRules]
  ];
  const description = sections.map(([name, rules]) => `## ${name}\n${rules.map((rule) => `**${rule.title}**\n${rule.text}`).join('\n\n')}`).join('\n\n');
  const embed = new EmbedBuilder().setColor(COLOR).setTitle('📜 BTK • Külön rendelkezések').setDescription(description.slice(0, 4000)).setFooter({ text: `${DATA.documentId} • ${DATA.version}` });
  return interaction.reply({ embeds: [embed], flags: EPHEMERAL });
}

async function showManagement(interaction, settings) {
  const count = await query('SELECT COUNT(*)::int AS total,COUNT(*) FILTER(WHERE active=TRUE)::int AS active FROM nexabot_btk_articles');
  const embed = new EmbedBuilder().setColor(COLOR).setTitle('⚙️ BTK-kezelés')
    .setDescription(`**Állapot:** ${settings.enabled ? 'bekapcsolva' : 'kikapcsolva'}\n**Betöltött paragrafusok:** ${count.rows[0]?.active || 0}/150\n**Maximum összesített börtönidő:** ${formatDuration(settings.maxPrisonMinutes)}\n**Büntetési napló:** BTK-előzmények\n\nA panelt a csatornát látó tagok használhatják.\n\nA jogszabály szövegének kezelése az Owner Center BTK-felületén történik.`);
  return interaction.reply({ embeds: [embed], flags: EPHEMERAL });
}

async function openPanel(interaction) {
  try {
    if (!interaction.guildId || !canPublish(interaction.user?.id)) {
      fail('A BTK-panelt csak a kijelölt tulajdonosi fiók helyezheti ki.', 403);
    }
    if (!interaction.channel?.isSendable?.() || interaction.channel.isThread?.()) {
      fail('A BTK-panelt egy szervercsatornában helyezd ki.', 400);
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    const message = await publishPanel(interaction);
    return interaction.editReply(`✅ A BTK-panel elérhető ebben a csatornában. ${message.url}`);
  } catch (error) {
    if (!error.status) await recordError(error, { command: 'btk_panel_publish', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
    const content = error.status ? `❌ ${error.message}` : '❌ A panel kihelyezése nem sikerült. Ellenőrizd a bot csatornajogosultságait.';
    if (interaction.deferred) return interaction.editReply(content);
    return interaction.reply({ content, flags: EPHEMERAL });
  }
}

async function handleButton(interaction) {
  const parts = String(interaction.customId || '').split(':');
  const action = parts[1];
  try {
    const settings = await requireAccess(interaction);
    if (action === 'search') return await openSearchModal(interaction);
    if (action === 'categories') return await categoryPicker(interaction);
    if (action === 'category') {
      const selected = interaction.values[0];
      return await replySearch(interaction, '', CATEGORIES[Number(selected)]);
    }
    if (action === 'calculator') return await beginCalculator(interaction, settings);
    if (action === 'book') {
      return await replySearch(interaction, '');
    }
    if (action === 'history') return await showHistory(interaction);
    if (action === 'manage') {
      if (!isBotOwner(interaction.user.id)) fail('A BTK beállításait a NexaBot tulajdonosa kezelheti.', 403);
      return await showManagement(interaction, settings);
    }
    if (action === 'rules') return await showRules(interaction);
    if (action === 'page') {
      const result = await searchSession(parts[2], interaction.guildId, interaction.user.id, Number(parts[3]));
      return interaction.update({ embeds: [result.embed], components: result.components });
    }
    if (action === 'calc') {
      const operation = parts[2], id = parts[3];
      if (operation === 'add') return await categoryPicker(interaction, id);
      if (operation === 'remove') return await openRemovalPicker(interaction, id);
      if (operation === 'remove-select') return await removeCalculationArticles(interaction, id, interaction.values);
      if (operation === 'articles') return await setCalculationArticles(interaction, id, interaction.values);
      if (operation === 'category') return await showCategoryArticles(interaction, interaction.values[0], id);
      if (operation === 'report') return await openReportModal(interaction, id);
      if (operation === 'close') {
        await loadCalculator(id, interaction);
        await query('DELETE FROM nexabot_btk_calculations WHERE id=$1 AND guild_id=$2 AND user_id=$3', [id, interaction.guildId, interaction.user.id]);
        return interaction.update({ content: 'A kalkuláció bezárva.', embeds: [], components: [] });
      }
    }
    return false;
  } catch (error) {
    if (!error.status) await recordError(error, { command: 'btk_component', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
    const message = error.status ? error.message : 'A BTK-művelet nem sikerült. A hiba naplózva lett.';
    if (interaction.deferred || interaction.replied) return interaction.followUp({ content: `❌ ${message}`, flags: EPHEMERAL });
    return interaction.reply({ content: `❌ ${message}`, flags: EPHEMERAL });
  }
}

async function handleModal(interaction) {
  try {
    const settings = await requireAccess(interaction);
    const [, action] = String(interaction.customId || '').split(':');
    if (action === 'search') {
      return await replySearch(interaction, interaction.fields.getTextInputValue('query'));
    }
    if (action === 'report') return await recordSentence(interaction, settings);
    return false;
  } catch (error) {
    if (!error.status) await recordError(error, { command: 'btk_modal', guildId: interaction.guildId, userId: interaction.user.id }).catch(() => null);
    const message = error.status ? error.message : 'A BTK-művelet nem sikerült. A hiba naplózva lett.';
    if (interaction.deferred || interaction.replied) return interaction.followUp({ content: `❌ ${message}`, flags: EPHEMERAL });
    return interaction.reply({ content: `❌ ${message}`, flags: EPHEMERAL });
  }
}

async function saveArticle(guildId, actorId, article, reason = '') {
  const { validateArticle } = require('./btk-core');
  const clean = validateArticle(article);
  const existing = await getArticle(clean.number, { includeArchived: true });
  if (!existing) fail(`A ${clean.number}. § nem található.`, 404);
  const nextVersion = Number(existing.version || 1) + 1;
  const sql = `WITH old AS (
      SELECT article FROM nexabot_btk_articles WHERE paragraph=$1 FOR UPDATE
    ), updated AS (
      UPDATE nexabot_btk_articles SET article=$2::jsonb,version=$3,active=$4,updated_by=$5,updated_at=NOW()
      WHERE paragraph=$1 AND EXISTS(SELECT 1 FROM old)
      RETURNING paragraph,article,version
    ), versioned AS (
      INSERT INTO nexabot_btk_article_versions(paragraph,version,snapshot,actor_id,reason)
      SELECT paragraph,version,article,$5,$6 FROM updated RETURNING paragraph
    ), audited AS (
      INSERT INTO nexabot_btk_audit(paragraph,actor_id,reason,previous,next_value)
      SELECT $1,$5,$6,old.article,updated.article FROM old,updated RETURNING paragraph
    ) SELECT paragraph FROM versioned`;
  await query(sql, [clean.number, JSON.stringify(clean), nextVersion, clean.active, String(actorId), String(reason || 'BTK-kezelőfelületi módosítás').slice(0, 500)]);
  await recordAudit('btk_article_changed', { guildId, actorId, targetId: String(clean.number), metadata: { version: nextVersion } }).catch(() => null);
  return { ...clean, version: nextVersion };
}

async function restoreArticleVersion(guildId, actorId, paragraph, version, reason = '') {
  const snapshot = (await query('SELECT snapshot FROM nexabot_btk_article_versions WHERE paragraph=$1 AND version=$2', [Number(paragraph), Number(version)])).rows[0]?.snapshot;
  if (!snapshot) fail('A kért BTK-verzió nem található.', 404);
  return saveArticle(guildId, actorId, { ...snapshot, number: Number(paragraph), active: true }, reason || `Visszaállítás a ${version}. verzióból`);
}

module.exports = { DATA, canPublish, openPanel, handleButton, handleModal, isInstalled, getArticles, getArticle, getSettings, saveSettings, saveArticle, restoreArticleVersion, seedCanonicalDataset };
