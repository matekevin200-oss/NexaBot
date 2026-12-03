'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { CATEGORIES, validateArticle, validateDataset, searchArticles, calculatePenalty, formatDuration } = require('./btk-core');
const btk = require('./btk');
const DATA = require('./btk-data');
const { isBotOwner } = require('./config');

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const list = (value) => String(value || '').split(/\r?\n|,/).map((part) => part.trim()).filter(Boolean);

function accessObject(guild, member, userId) {
  return {
    guildId: guild.id, guild, member, user: { id: userId },
    memberPermissions: { has: (permission) => member.permissions?.has(permission) || false }
  };
}

async function authorize(guild, session, action) {
  const member = await guild.members.fetch({ user: session.user.id, force: true }).catch(() => null);
  if (!member) throw Object.assign(new Error('Nem sikerült ellenőrizni a szerverrangjaidat.'), { status: 403 });
  const shim = accessObject(guild, member, session.user.id);
  const allowed = await btk.can(shim, action);
  if (!allowed) throw Object.assign(new Error('Ehhez a BTK-művelethez nincs beállított jogosultságod.'), { status: 403 });
  return shim;
}
async function webMember(guild, session) {
  const member = await guild.members.fetch({ user: session.user.id, force: true }).catch(() => null);
  if (!member) throw Object.assign(new Error('Nem sikerült ellenőrizni a szerverrangjaidat.'), { status: 403 });
  return accessObject(guild, member, session.user.id);
}

function shell(guild, session, h, title, content) {
  return h.layout(`${title} • BTK • ${guild?.name || 'Owner Center'}`, `<div class="page-head"><div><div class="section-kicker">NEXA • EGYSÉGES BTK • 2026</div><h1>${esc(title)}</h1><p class="muted">${esc(guild?.name || 'Tulajdonosi központ')} · ${DATA.documentId}</p></div><div class="actions"><a class="btn secondary" href="${guild ? `/dashboard/guild/${guild.id}` : '/owner'}">← Vissza</a></div></div>${content}`, session);
}

function articleForm(article, session, path) {
  const value = (key) => esc(Array.isArray(article[key]) ? article[key].join('\n') : article[key] ?? '');
  return `<section class="card section"><h2>§ ${article.number} – ${esc(article.title)}</h2><form method="post" action="${path}/save"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><input type="hidden" name="number" value="${article.number}"><label>Megnevezés<input name="title" maxlength="180" value="${value('title')}" required></label><label>Kategória<select name="category">${CATEGORIES.map((category) => `<option${category === article.category ? ' selected' : ''}>${esc(category)}</option>`).join('')}</select></label><label>Részletes meghatározás<textarea name="definition" rows="4" required>${value('definition')}</textarea></label><p class="help">${article.definitionProvided === false ? 'A forrás nem tartalmazott külön meghatározást. A szerkesztett szöveg saját kiegészítésként kerül naplózásra.' : 'A forrásból betöltött meghatározás.'}</p><div class="field-grid"><label>Börtönbüntetés, perc<input type="number" name="prisonMinutes" min="0" max="9999" value="${Number(article.prisonMinutes)}"></label><label>Pénzbírság, €<input type="number" name="fineEuros" min="0" max="8000" value="${Number(article.fineEuros)}"></label></div><label>Elkobzási rendelkezések – soronként<textarea name="confiscations" rows="2">${value('confiscations')}</textarea></label><label>Egyéb intézkedések – soronként<textarea name="measures" rows="2">${value('measures')}</textarea></label><label>Keresési kulcsszavak – soronként<textarea name="keywords" rows="2">${value('keywords')}</textarea></label><label>Átfedési csoportok – soronként<textarea name="overlapGroups" rows="2">${value('overlapGroups')}</textarea><small>Az azonos csoportban szereplő paragrafusoknál a kalkulátor figyelmeztet.</small></label><label>Azonos cselekmény kulcsa<input name="actKey" maxlength="120" value="${value('actKey')}"></label><label>Módosítás indoka<input name="reason" maxlength="500" required></label><div class="actions"><button class="btn green" type="submit">Módosítás mentése, új verzió naplózása</button><button class="btn secondary" type="submit" formaction="${path}/archive">Paragrafus archiválása</button></div></form></section>`;
}

async function handle(client, request, response, url, session, h, guild, isOwnerRoute) {
  const base = isOwnerRoute ? '/owner/btk' : `/dashboard/guild/${guild.id}/btk`;
  const serverKey = guild?.id || '__owner__';
  const owner = isOwnerRoute;
  const check = async (action) => {
    if (owner) return true;
    await authorize(guild, session, action);
    if (action !== 'manage' && !(await btk.getSettings(guild.id)).enabled) throw Object.assign(new Error('A BTK-modul ezen a szerveren ki van kapcsolva.'), { status: 403 });
    return true;
  };
  const download = async () => {
    await check('search');
    const articles = await btk.getArticles({ includeArchived: true });
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="nexa-btk-2026.json"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(JSON.stringify({ documentId: DATA.documentId, version: DATA.version, categories: CATEGORIES, sentencingRules: DATA.sentencingRules, supervisionRules: DATA.supervisionRules, articles }, null, 2));
  };
  if (request.method === 'GET' && url.pathname === `${base}/search.json`) {
    try {
      await check('search');
      const q = String(url.searchParams.get('q') || '').slice(0, 80);
      const category = url.searchParams.get('category') || '';
      const result = searchArticles(await btk.getArticles(), q, { category: CATEGORIES.includes(category) ? category : null, prisonMin: url.searchParams.get('prisonMin'), prisonMax: url.searchParams.get('prisonMax'), fineMin: url.searchParams.get('fineMin'), fineMax: url.searchParams.get('fineMax'), limit: 150 });
      return h.sendJson(response, 200, { total: result.total, results: result.results.map((article) => ({ number: article.number, title: article.title, category: article.category, prisonMinutes: article.prisonMinutes, fineEuros: article.fineEuros, active: article.active !== false })) });
    } catch (error) { return h.sendJson(response, error.status || 403, { error: error.message }); }
  }
  if (url.pathname === `${base}/export.json` && request.method === 'GET') return download();
  const requestedAction = request.method === 'POST' ? (url.pathname.slice(base.length + 1) || 'post') : '';
  if (request.method === 'POST' && url.pathname.startsWith(`${base}/`)) {
    const form = await h.readBody(request);
    if (form.get('csrf') !== session.csrf) return h.sendHtml(response, 403, h.errorPage('Lejárt munkamenet', 'Frissítsd az oldalt, majd próbáld újra.', session));
    try {
      if (requestedAction === 'settings') {
        await check('manage');
        const roles = {};
        for (const key of ['search', 'calculate', 'history', 'record', 'manage']) roles[key] = list(form.get(`roles_${key}`)).filter((id) => /^\d{16,22}$/.test(id));
        const maxPrisonMinutes = Number(form.get('maxPrisonMinutes'));
        if (!Number.isSafeInteger(maxPrisonMinutes) || maxPrisonMinutes < 0 || maxPrisonMinutes > 9999) throw new Error('A büntetésmaximum 0–9999 perc közötti egész szám legyen.');
        const reportChannelId = String(form.get('reportChannelId') || '').trim();
        if (reportChannelId && !/^\d{16,22}$/.test(reportChannelId)) throw new Error('Érvénytelen Discord-csatornaazonosító.');
        await btk.saveSettings(serverKey, session.user.id, { enabled: form.get('enabled') === 'true', maxPrisonMinutes, reportChannelId: reportChannelId || null, roles });
      } else if (requestedAction === 'save' || requestedAction === 'archive') {
        await check('manage');
        const number = Number(form.get('number'));
        const old = await btk.getArticle(number, { includeArchived: true });
        if (!old) throw Object.assign(new Error('A paragrafus nem található.'), { status: 404 });
        const article = requestedAction === 'archive' ? { ...old, active: false } : validateArticle({
          ...old, number, title: form.get('title'), category: form.get('category'), definition: form.get('definition'),
          prisonMinutes: Number(form.get('prisonMinutes')), fineEuros: Number(form.get('fineEuros')),
          confiscations: list(form.get('confiscations')), measures: list(form.get('measures')), keywords: list(form.get('keywords')),
          overlapGroups: list(form.get('overlapGroups')), actKey: form.get('actKey') || null, active: true,
          definitionProvided: old.definitionProvided !== false || String(form.get('definition') || '').trim() !== old.definition
        });
        await btk.saveArticle(serverKey, session.user.id, article, form.get('reason') || 'Paragrafus archiválása');
      } else if (requestedAction === 'import') {
        await check('manage');
        let parsed;
        try { parsed = JSON.parse(String(form.get('json') || '')); } catch { throw new Error('Az importfájl JSON-formátuma hibás.'); }
        const validated = validateDataset(Array.isArray(parsed) ? parsed : parsed.articles);
        for (const article of validated) await btk.saveArticle(serverKey, session.user.id, article, 'BTK-adatbázis importálása');
      } else if (requestedAction === 'restore') {
        await check('manage');
        await btk.restoreArticleVersion(serverKey, session.user.id, Number(form.get('number')), Number(form.get('version')), form.get('reason') || 'Verzió visszaállítása');
      } else if (requestedAction === 'calculate') {
        await check('calculate');
        const numbers = list(form.get('paragraphs')).map((value) => Number(value.replace(/^§\s*/, '')));
        const settings = await btk.getSettings(serverKey);
        const result = calculatePenalty(await btk.getArticles(), numbers, settings.maxPrisonMinutes);
        const summary = `§${result.articles.map((article) => article.number).join(', §')}\n${formatDuration(result.prisonMinutes)} · ${result.fineEuros.toLocaleString('hu-HU')} €\nElkobzás: ${result.confiscations.join(', ') || 'nincs'}\nIntézkedés: ${result.measures.join(', ') || 'nincs'}`;
        return h.redirect(response, `${base}?calc=${encodeURIComponent(summary)}`, null, 303);
      } else return h.sendHtml(response, 404, h.errorPage('BTK oldal', 'A kért művelet nem található.', session));
      return h.redirect(response, `${base}?saved=1`, null, 303);
    } catch (error) {
      await require('./telemetry').recordError(error, { command: `btk_web_${requestedAction}`, guildId: guild?.id, userId: session.user.id }).catch(() => null);
      return h.sendHtml(response, error.status || 400, h.errorPage('A BTK-művelet nem sikerült', error.message, session));
    }
  }
  if (request.method !== 'GET') return h.sendHtml(response, 405, h.errorPage('BTK oldal', 'Nem támogatott kérés.', session));
  try {
    const access = owner ? { guildId: null, user: { id: session.user.id } } : await webMember(guild, session);
    const canManage = owner || await btk.can(access, 'manage');
    const canHistory = owner || await btk.can(access, 'history');
    const settings = await btk.getSettings(serverKey);
    if (!owner && !settings.enabled && !canManage) throw Object.assign(new Error('A BTK-modul ezen a szerveren ki van kapcsolva.'), { status: 403 });
    if (!owner && settings.enabled && !canManage && !(await btk.can(access, 'search'))) throw Object.assign(new Error('Ehhez a BTK-kereséshez nincs jogosultságod.'), { status: 403 });
    const search = String(url.searchParams.get('q') || '').slice(0, 80);
    const category = url.searchParams.get('category') || '';
    const articles = await btk.getArticles({ includeArchived: owner });
    const result = searchArticles(articles, search, { category: CATEGORIES.includes(category) ? category : null, prisonMin: url.searchParams.get('prisonMin'), prisonMax: url.searchParams.get('prisonMax'), fineMin: url.searchParams.get('fineMin'), fineMax: url.searchParams.get('fineMax'), limit: 150 });
    const editNumber = Number(url.searchParams.get('edit'));
    const selected = Number.isInteger(editNumber) && editNumber >= 0 ? await btk.getArticle(editNumber, { includeArchived: true }) : null;
    const rows = result.results.map((article) => `<tr><td>§${article.number}</td><td><strong>${esc(article.title)}</strong><br><small>${esc(article.category)}</small></td><td>${Number(article.prisonMinutes)} p</td><td>${Number(article.fineEuros).toLocaleString('hu-HU')} €</td><td>${article.active === false ? 'Archivált' : 'Aktív'}</td><td>${canManage ? `<a class="btn secondary small" href="${base}?edit=${article.number}">Megnyitás</a>` : ''}</td></tr>`).join('');
    let statsHtml = '';
    let historyHtml = '';
    if (canHistory) {
      const stats = await require('./config').dbQuery(`SELECT COUNT(*)::int AS cases,COALESCE(SUM((penalty_snapshot->>'fineEuros')::bigint),0)::bigint AS fines,COALESCE(SUM((penalty_snapshot->>'prisonMinutes')::bigint),0)::bigint AS prison,COUNT(*) FILTER(WHERE created_at>=NOW()-INTERVAL '1 day')::int AS day_cases,COALESCE(SUM((penalty_snapshot->>'fineEuros')::bigint) FILTER(WHERE created_at>=NOW()-INTERVAL '1 day'),0)::bigint AS day_fines,COUNT(*) FILTER(WHERE created_at>=NOW()-INTERVAL '7 days')::int AS week_cases,COALESCE(SUM((penalty_snapshot->>'fineEuros')::bigint) FILTER(WHERE created_at>=NOW()-INTERVAL '7 days'),0)::bigint AS week_fines,COUNT(*) FILTER(WHERE created_at>=NOW()-INTERVAL '30 days')::int AS month_cases,COALESCE(SUM((penalty_snapshot->>'fineEuros')::bigint) FILTER(WHERE created_at>=NOW()-INTERVAL '30 days'),0)::bigint AS month_fines FROM nexabot_btk_sentences WHERE guild_id=$1`, [serverKey]);
      const popular = await require('./config').dbQuery(`SELECT p.value::text AS paragraph,COUNT(*)::int AS total FROM nexabot_btk_sentences s CROSS JOIN LATERAL jsonb_array_elements(s.paragraphs) p WHERE s.guild_id=$1 GROUP BY p.value ORDER BY total DESC LIMIT 10`, [serverKey]);
      const breakdown = await require('./config').dbQuery(`SELECT 'Frakció' AS kind,faction AS label,COUNT(*)::int AS cases FROM nexabot_btk_sentences WHERE guild_id=$1 GROUP BY faction UNION ALL SELECT 'Intézkedő',officer_name,COUNT(*)::int FROM nexabot_btk_sentences WHERE guild_id=$1 GROUP BY officer_name ORDER BY cases DESC LIMIT 24`, [serverKey]);
      const summary = stats?.rows?.[0] || {};
      const groups = (breakdown?.rows || []).map((row) => `<tr><td>${esc(row.kind)}</td><td>${esc(row.label)}</td><td>${row.cases}</td></tr>`).join('');
      statsHtml = `<section class="card section"><h2>Statisztika</h2><p>Összesen: <b>${summary.cases || 0} ügy</b> · <b>${Number(summary.fines || 0).toLocaleString('hu-HU')} €</b> bírság · <b>${Number(summary.prison || 0).toLocaleString('hu-HU')} perc</b> börtönidő</p><p>Napi: <b>${summary.day_cases || 0} ügy · ${Number(summary.day_fines || 0).toLocaleString('hu-HU')} €</b> · heti: <b>${summary.week_cases || 0} ügy · ${Number(summary.week_fines || 0).toLocaleString('hu-HU')} €</b> · havi: <b>${summary.month_cases || 0} ügy · ${Number(summary.month_fines || 0).toLocaleString('hu-HU')} €</b></p><p>Gyakori paragrafusok: ${popular?.rows?.map((row) => `§${esc(row.paragraph)} (${row.total})`).join(' · ') || 'még nincs rögzített ügy'}</p><div class="table-wrap"><table><thead><tr><th>Típus</th><th>Név</th><th>Ügyek</th></tr></thead><tbody>${groups || '<tr><td colspan="3">Nincs statisztikai adat.</td></tr>'}</tbody></table></div></section>`;
      const history = await require('./config').dbQuery(`SELECT id,offender_roblox,officer_name,faction,penalty_snapshot,created_at FROM nexabot_btk_sentences WHERE guild_id=$1 ORDER BY created_at DESC LIMIT 50`, [serverKey]);
      historyHtml = `<section class="card section"><h2>Büntetési előzmények</h2><div class="table-wrap"><table><thead><tr><th>Ügy</th><th>Elkövető</th><th>Intézkedő</th><th>Frakció</th><th>Büntetés</th><th>Időpont</th></tr></thead><tbody>${(history?.rows || []).map((row) => `<tr><td>${esc(row.id)}</td><td>${esc(row.offender_roblox)}</td><td>${esc(row.officer_name)}</td><td>${esc(row.faction)}</td><td>${formatDuration(row.penalty_snapshot?.prisonMinutes || 0)} · ${Number(row.penalty_snapshot?.fineEuros || 0).toLocaleString('hu-HU')} €</td><td>${new Date(row.created_at).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest' })}</td></tr>`).join('')}</tbody></table></div></section>`;
    }
    let settingsHtml = '';
    if (canManage) {
      settingsHtml = `<section class="card section"><h2>BTK-beállítások és jogosultságok</h2><form method="post" action="${base}/settings"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><label>Modulállapot<select name="enabled"><option value="true"${settings.enabled ? ' selected' : ''}>Bekapcsolva</option><option value="false"${!settings.enabled ? ' selected' : ''}>Kikapcsolva</option></select></label><div class="field-grid"><label>Összesített börtönmaximum, perc<input name="maxPrisonMinutes" type="number" min="0" max="9999" value="${settings.maxPrisonMinutes}"></label><label>Büntetési naplócsatorna ID<input name="reportChannelId" value="${esc(settings.reportChannelId || '')}" placeholder="Discord csatorna ID"></label></div><div class="field-grid">${['search','calculate','history','record','manage'].map((key) => `<label>${({search:'Keresés',calculate:'Kalkulátor',history:'Előzmények',record:'Jelentésrögzítés',manage:'BTK-módosítás'})[key]} rang ID-k – soronként<textarea rows="2" name="roles_${key}" placeholder="Discord rang ID">${esc((settings.roles[key] || []).join('\n'))}</textarea></label>`).join('')}</div><p class="help">A kereséshez, kalkulátorhoz és jelentésrögzítéshez rendelj szerepkört. Üres listánál csak a szervertulajdonos és az admin fér hozzá. Az előzményhez és a BTK módosításához is csak a szervertulajdonos, admin vagy beállított rang fér hozzá.</p><button class="btn green" type="submit">Jogosultságok mentése</button></form></section>`;
    }
    let editor = '';
    if (selected) {
      await check('manage');
      editor = articleForm(selected, session, base);
      const versions = await require('./config').dbQuery('SELECT version,reason,actor_id,created_at FROM nexabot_btk_article_versions WHERE paragraph=$1 ORDER BY version DESC LIMIT 30', [selected.number]);
      editor += `<section class="card section"><h2>Verzióelőzmények</h2>${(versions?.rows || []).map((version) => `<form method="post" action="${base}/restore"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><input type="hidden" name="number" value="${selected.number}"><input type="hidden" name="version" value="${version.version}"><span>v${version.version} · ${esc(version.reason)} · ${esc(new Date(version.created_at).toLocaleString('hu-HU'))}</span> <button class="btn secondary small" type="submit">Visszaállítás</button></form>`).join('')}</section>`;
    }
    const calc = url.searchParams.get('calc');
    const saved = url.searchParams.get('saved') === '1' ? '<div class="notice">A BTK-módosítás elmentve és naplózva.</div>' : '';
    const content = `${saved}${calc ? `<section class="card section"><h2>Kalkuláció eredménye</h2><pre>${esc(calc)}</pre></section>` : ''}${editor}<section class="card section"><h2>BTK keresése és kalkulátora</h2><form method="get" action="${base}" data-btk-search-form><div class="field-grid"><label>Keresés – paragrafus, név, kulcsszó<input name="q" value="${esc(search)}" placeholder="pl. menekülés" autocomplete="off" list="btk-suggestions" data-btk-live></label><datalist id="btk-suggestions">${articles.map((article) => `<option value="§${article.number} ${esc(article.title)}">`).join('')}</datalist><label>Kategória<select name="category" data-btk-category><option value="">Összes kategória</option>${CATEGORIES.map((name) => `<option value="${esc(name)}"${name === category ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label><label>Börtön, perc – minimum<input type="number" name="prisonMin" min="0" value="${esc(url.searchParams.get('prisonMin') || '')}"></label><label>Börtön, perc – maximum<input type="number" name="prisonMax" min="0" value="${esc(url.searchParams.get('prisonMax') || '')}"></label><label>Bírság, € – minimum<input type="number" name="fineMin" min="0" value="${esc(url.searchParams.get('fineMin') || '')}"></label><label>Bírság, € – maximum<input type="number" name="fineMax" min="0" value="${esc(url.searchParams.get('fineMax') || '')}"></label></div><button class="btn" type="submit">Keresés</button> <a class="btn secondary" href="${base}/export.json">JSON export</a></form><p class="muted" data-btk-count>${result.total} találat · ${DATA.documentId}</p><form method="post" action="${base}/calculate"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><label>Kalkulátor – paragrafusszámok vesszővel elválasztva<input name="paragraphs" placeholder="27, 37"></label><button class="btn" type="submit">Összesítés</button></form><div class="table-wrap"><table><thead><tr><th>§</th><th>Bűncselekmény / kategória</th><th>Börtön</th><th>Bírság</th><th>Állapot</th><th></th></tr></thead><tbody data-btk-results data-btk-manage="${canManage ? '1' : '0'}" data-btk-base="${esc(base)}">${rows || '<tr><td colspan="6">Nincs találat.</td></tr>'}</tbody></table></div></section>${settingsHtml}${historyHtml}${statsHtml}${owner ? `<section class="card section"><h2>BTK import</h2><p class="muted">JSON-import előtt a rendszer ellenőrzi a 0–149. § teljességét, az egyediséget és a 8 000 €-s tételenkénti bírságmaximumot.</p><form method="post" action="${base}/import"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><textarea name="json" rows="8" placeholder="Teljes BTK JSON"></textarea><button class="btn" type="submit">Importálás és verziózás</button></form></section>` : ''}`;
    return h.sendHtml(response, 200, shell(guild, session, h, owner ? 'Owner Center • BTK' : 'BTK Center', content));
  } catch (error) {
    return h.sendHtml(response, error.status || 403, h.errorPage('Nincs BTK-hozzáférés', error.message, session));
  }
}

async function route(client, request, response, url, session, helpers, userCanManageGuild) {
  if (!url.pathname.startsWith('/dashboard/guild/') && url.pathname !== '/owner/btk' && !url.pathname.startsWith('/owner/btk/')) return false;
  const match = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/btk(?:\/.*)?$/);
  const ownerRoute = url.pathname === '/owner/btk' || url.pathname.startsWith('/owner/btk/');
  if (!match && !ownerRoute) return false;
  if (!session) return helpers.sendHtml(response, 401, helpers.errorPage('Bejelentkezés szükséges', 'Jelentkezz be a NEXA kezelőfelületére.', null));
  if (ownerRoute) {
    if (!isBotOwner(session.user.id)) return helpers.sendHtml(response, 403, helpers.errorPage('Owner Center', 'A BTK tulajdonosi kezelése kizárólag a NEXA tulajdonosának érhető el.', session));
    await handle(client, request, response, url, session, helpers, null, true);
    return true;
  }
  const guild = client.guilds.cache.get(match[1]);
  const oauthGuild = session.guilds?.find((item) => item.id === match[1]) || (guild ? { id: guild.id, name: guild.name, permissions: '0' } : null);
  if (!guild || !(await userCanManageGuild(session, oauthGuild, guild))) {
    // A BTK page requires a configured action role; server owners and administrators retain access.
    if (!guild) return helpers.sendHtml(response, 404, helpers.errorPage('Szerver nem található', 'A bot nem érhető el ezen a szerveren.', session));
  }
  await handle(client, request, response, url, session, helpers, guild, false);
  return true;
}

async function canShow(guild, session) {
  try {
    if (!(await btk.getSettings(guild.id)).enabled) return false;
    await authorize(guild, session, 'search');
    return true;
  } catch {
    return false;
  }
}

module.exports = { route, canShow };
