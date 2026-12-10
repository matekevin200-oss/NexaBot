'use strict';

const rewind = require('./rewind');
const backup = require('./rewind-backup');
const { recordError } = require('./telemetry');

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const date = new Intl.DateTimeFormat('hu-HU', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Budapest' });
const changeNames = { added: 'Új elem', missing: 'Hiányzik', modified: 'Módosult', permissions_lost: 'Jogosultságvesztés' };
const sources = { manual: 'Kézi', automatic: 'Automatikus', 'before-restore': 'Visszaállítás előtt', 'after-restore': 'Visszaállítás után', import: 'Importált mentés' };

function page(guild, session, helpers, body) {
  return helpers.layout(`NEXA REWIND • ${guild.name}`, `<div class="page-head"><div><h1>NEXA REWIND</h1>
    <p class="muted">${escape(guild.name)} · Ha valami elromlik, a NEXA visszavezet az utolsó jó állapothoz.</p></div>
    <a class="btn secondary" href="/dashboard/guild/${guild.id}/control">Vissza a szerverhez</a></div>${body}`, session);
}

function csrf(session) {
  return `<input type="hidden" name="csrf" value="${escape(session.csrf)}">`;
}

function changes(items, selectable = false) {
  const rows = items.map((item) => `<tr><td>${selectable && item.recoverable ?
    `<input type="checkbox" name="change" value="${escape(item.key)}" aria-label="${escape(item.label)} kijelölése">` : ''}</td>
    <td>${escape(item.label)}</td><td>${escape(changeNames[item.change] || item.change)}</td>
    <td>${escape(item.detail)}${item.change === 'missing' && item.recoverable ? ' Új Discord-azonosítóval jön létre.' : ''}
    ${item.values?.length ? `<ul>${item.values.map((value) => `<li>${escape(value)}</li>`).join('')}</ul>` : ''}</td></tr>`).join('');
  return rows ? `<div class="table-wrap"><table><thead><tr><th>${selectable ? 'Kijelölés' : ''}</th><th>Elem</th><th>Változás</th><th>Részletek</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<p>A vizsgált elemek megegyeznek a pillanatképpel.</p>';
}

async function route(client, request, response, url, session, helpers) {
  const match = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/rewind(?:\/(snapshot|dry-run|approve|export|import))?$/);
  if (!match) return false;
  const reply = (status, html) => {
    helpers.sendHtml(response, status, html);
    return true;
  };
  const errorPage = (status, message) => reply(status, helpers.errorPage('NEXA REWIND', message, session));
  const redirect = (location) => {
    helpers.redirect(response, location, null, 303);
    return true;
  };
  const guild = client.guilds.cache.get(match[1]);
  if (!session || !guild || guild.ownerId !== session.user.id) {
    return errorPage(403, 'A Rewind a Discord-szerver tulajdonosának érhető el.');
  }
  const base = `/dashboard/guild/${guild.id}/rewind`;
  const send = (body) => reply(200, page(guild, session, helpers, body));
  const [,, action] = match;
  try {
    if (request.method === 'GET' && action === 'export') {
      const id = url.searchParams.get('snapshot');
      const file = await rewind.exportSnapshot(guild, session.user.id, id);
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="nexa-rewind-${guild.id}-${id}.json"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(file);
      return true;
    }
    if (request.method === 'POST' && action === 'import') {
      const contentType = request.headers['content-type'] || '';
      if (!contentType.startsWith('multipart/form-data;')) {
        return errorPage(415, 'Válassz titkosított Rewind mentésfájlt.');
      }
      let bytes;
      try {
        bytes = await helpers.readRawBody(request, backup.MAX_FILE_BYTES + 16 * 1024);
      } catch (error) {
        if (error.message !== 'Túl nagy kérés') throw error;
        return errorPage(413, 'A mentés mérete legfeljebb 8 MiB lehet.');
      }
      const form = await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData().catch(() => null);
      if (!form) return errorPage(400, 'A feltöltött fájl nem olvasható.');
      if (form.get('csrf') !== session.csrf) return errorPage(403, 'Frissítsd az oldalt, majd próbáld újra.');
      const file = form.get('backup');
      if (!(file instanceof File) || !file.size) return errorPage(400, 'Válassz titkosított Rewind mentésfájlt.');
      if (file.size > backup.MAX_FILE_BYTES) return errorPage(413, 'A mentés mérete legfeljebb 8 MiB lehet.');
      const id = await rewind.importSnapshot(guild, session.user.id, await file.text());
      return redirect(base + '?snapshot=' + encodeURIComponent(id));
    }
    if (request.method === 'GET' && !action) {
      const overview = await rewind.overview(guild);
      const portable = backup.enabled();
      const reviewId = url.searchParams.get('snapshot');
      const reviewed = reviewId ? await rewind.review(guild, reviewId) : null;
      const snapshotOptions = overview.snapshots.map((item) => `<option value="${escape(item.id)}"${String(item.id) === reviewId ? ' selected' : ''}>${escape(date.format(new Date(item.created_at)))} · ${escape(sources[item.source] || item.source)}</option>`).join('');
      const eventRows = overview.events.map((item) => `<tr><td>${escape(date.format(new Date(item.created_at)))}</td>
        <td>${escape(item.label)}${item.target_id ? ` · ${escape(item.target_id)}` : ''}</td>
        <td>${escape(item.fields.join(', ') || '—')}</td><td>${escape(item.actor_id || 'Ismeretlen')}</td></tr>`).join('');
      return send(`<section class="card section"><h2>Pillanatképek</h2>
        <p>Az első mentés elindítja az óránkénti ellenőrzést. A Rewind változás esetén ment, és szerverenként legfeljebb 100 pillanatképet tart meg. Az üzenettartalom és a privát üzenetek kívül esnek a mentésen.</p>
        <form method="post" action="${base}/snapshot">${csrf(session)}<button class="btn" type="submit">Pillanatkép mentése</button></form>
        ${snapshotOptions ? `<form method="get" action="${base}"><label>Pillanatkép<select name="snapshot">${snapshotOptions}</select></label><button class="btn secondary" type="submit">Változások megtekintése</button></form>` : ''}
        ${portable ? `<form method="post" action="${base}/import" enctype="multipart/form-data">${csrf(session)}
          <label>Titkosított Rewind mentés (legfeljebb 8 MiB)<input type="file" name="backup" accept=".json,application/json" required></label>
          <button class="btn secondary" type="submit">Mentés importálása</button></form>
          <p>Az import új pillanatképet ad a listához. Visszaállítás előtt válaszd ki a módosításokat és futtasd a próbaüzemet.</p>` : ''}
        </section>
        ${reviewed ? `<section class="card section"><h2>Visszaállítható változások</h2><p>A visszaállítás a kijelölt meglévő elemeket módosítja vagy a hiányzókat újra létrehozza. Az időközben hozzáadott elemek megmaradnak.</p>
          ${portable ? `<a class="btn secondary" href="${base}/export?snapshot=${encodeURIComponent(reviewId)}">Titkosított mentés letöltése</a>` : ''}
          <form method="post" action="${base}/dry-run">${csrf(session)}
          <input type="hidden" name="snapshot" value="${escape(reviewId)}">
          <input type="hidden" name="fingerprint" value="${escape(reviewed.diff.currentHash)}">
          ${changes(reviewed.diff.changes, true)}
          ${reviewed.diff.changes.some((item) => item.recoverable) ? '<button class="btn" type="submit">Próbaüzem futtatása</button>' : ''}</form></section>` : ''}
        <section class="card section"><h2>Eseménynapló</h2>
        ${overview.snapshots.length && !overview.auditAvailable ? '<p class="muted">A Discord auditnapló most nem olvasható. A már rögzített események itt láthatók.</p>' : ''}
        ${eventRows ? `<div class="table-wrap"><table><thead><tr><th>Mikor</th><th>Esemény és cél</th><th>Mezők</th><th>Discord-fiók ID</th></tr></thead><tbody>${eventRows}</tbody></table></div>` : '<p>Még nincs megjeleníthető esemény.</p>'}</section>`);
    }
    if (request.method !== 'POST' || !action || action === 'export') return errorPage(405, 'Nem támogatott kérés.');
    const form = await helpers.readBody(request);
    if (form.get('csrf') !== session.csrf) return errorPage(403, 'Frissítsd az oldalt, majd próbáld újra.');
    if (action === 'snapshot') {
      await rewind.manualSnapshot(guild, session.user.id);
      return redirect(base);
    }
    if (action === 'dry-run') {
      const result = await rewind.dryRun(guild, session.user.id, form.get('snapshot'), form.getAll('change'), form.get('fingerprint'));
      return send(`<section class="card section"><h2>Próbaüzem kész</h2>
        <p>A próbaüzem alatt nem módosult a szerver. A jóváhagyás 10 percig használható, ha a szerver állapota közben változatlan.</p>
        ${changes(result.selected)}
        <form method="post" action="${base}/approve">${csrf(session)}<input type="hidden" name="plan" value="${escape(result.id)}">
        <button class="btn" type="submit">Visszaállítás jóváhagyása</button> <a class="btn secondary" href="${base}">Mégse</a></form></section>`);
    }
    const result = await rewind.approve(guild, session.user.id, String(form.get('plan') || ''));
    return send(`<section class="card section"><h2>A visszaállítás eredménye</h2>
      <p>${result.restoredRoles} módosított és ${result.createdRoles} újralétrehozott rang. ${result.restoredChannels} módosított és ${result.createdChannels} újralétrehozott csatorna. ${result.restoredSettings || 0} NEXA-beállításcsoport.</p>
      ${result.skipped ? `<p>Kihagyott elemek: ${result.skipped}.</p>` : ''}
      ${result.errors.length ? `<ul>${result.errors.map((error) => `<li>${escape(error)}</li>`).join('')}</ul>` : ''}
      <a class="btn secondary" href="${base}">Vissza a Rewind felületre</a></section>`);
  } catch (error) {
    if (!error.status) await recordError(error, { command: 'rewind_' + (action || 'view'), guildId: guild.id, userId: session.user.id }).catch(() => null);
    const message = error.status ? error.message : 'A művelet megszakadt. Ellenőrizd az aktuális állapotot, mielőtt új próbaüzemet futtatsz.';
    return errorPage(error.status || 500, message);
  }
}

module.exports = { route };
