'use strict';

const { dbQuery, getOwnerSettings, isBotOwner, isPersistentStore } = require('./config');
const { inviteCode, publicGuildAllowed } = require('./network-discover');
const { recordAudit, recordError } = require('./telemetry');

const path = '/owner/home-servers';

async function query(sql, values = []) {
  if (!isPersistentStore()) throw new Error('Public server promotion requires PostgreSQL.');
  const result = await dbQuery(sql, values);
  if (!result) throw new Error('Server promotion storage is unavailable.');
  return result.rows;
}

function eligible(client, guildId, settings) {
  return publicGuildAllowed(client, guildId) && !settings.blacklistedGuilds.includes(guildId);
}

function statusFor(client, guildId, settings, row, now = Date.now()) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return ['missing', 'A NEXA nincs a szerveren'];
  if (guild.available === false) return ['unavailable', 'Discord átmenetileg nem elérhető'];
  if ((settings.hiddenGuilds || []).includes(guildId)) return ['hidden', 'Elrejtett szerver'];
  if ((settings.blacklistedGuilds || []).includes(guildId)) return ['blocked', 'Letiltott szerver'];
  if (!row) return ['ready', 'Hirdethető'];
  if (row.expires_at && new Date(row.expires_at).getTime() <= now) return ['expired', 'Lejárt meghívó'];
  if (!inviteCode(`https://discord.gg/${row.invite_code}`)) return ['invalid', 'Hibás meghívókód'];
  return ['live', 'Közzétéve'];
}

function searchKey(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('hu');
}

async function list(client) {
  if (!isPersistentStore()) return [];
  const settings = getOwnerSettings();
  const rows = await query(`SELECT guild_id,invite_code FROM nexabot_home_servers
    WHERE expires_at IS NULL OR expires_at>NOW() ORDER BY published_at DESC,guild_id`);
  return rows.flatMap((row) => {
    if (!eligible(client, row.guild_id, settings)) return [];
    const code = inviteCode(`https://discord.gg/${row.invite_code}`);
    if (!code) return [];
    const guild = client.guilds.cache.get(row.guild_id);
    return [{ name: guild.name, icon: guild.iconURL?.({ size: 128 }), invite: `https://discord.gg/${code}` }];
  });
}

function carousel(servers, language, escape) {
  if (!servers.length) return '';
  const t = (en, hu) => language === 'en' ? en : hu;
  const cards = servers.map((server) => `<article class="start-promoted-card start-feature" data-server-slide>
    ${server.icon ? `<img src="${escape(server.icon)}" alt="" width="64" height="64" decoding="async">` : '<span aria-hidden="true" class="start-promoted-placeholder">✦</span>'}
    <h3>${escape(server.name)}</h3>
    <a class="start-button start-primary" href="${escape(server.invite)}" target="_blank" rel="noopener noreferrer">${t('Join on Discord', 'Csatlakozás Discordon')} <span aria-hidden="true">↗</span></a>
  </article>`).join('');
  return `<section class="start-section start-promoted" id="featured-servers" data-server-carousel aria-labelledby="featured-servers-title">
    <style>
      .start-promoted [hidden]{display:none!important}
      .start-promoted .start-promoted-card{display:grid;grid-template-columns:64px minmax(0,1fr) auto;align-items:center;gap:18px;margin-block:8px;min-height:110px}
      .start-promoted .start-promoted-card h3{margin:0;overflow-wrap:anywhere}
      .start-promoted .start-promoted-card img,.start-promoted-placeholder{border-radius:16px;width:64px;height:64px;background:#1a2a46}
      .start-promoted-placeholder{display:grid;place-items:center;font-size:26px;color:#a6cfff}
      .start-promoted .start-promoted-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
      @media(max-width:620px){.start-promoted .start-promoted-card{grid-template-columns:64px minmax(0,1fr)}.start-promoted-card .start-button{grid-column:1/-1;justify-self:start}}
    </style>
    <header class="start-section-head"><h2 id="featured-servers-title">${t('Featured servers', 'Kiemelt Discord-szerverek')}</h2></header>
    <div class="start-promoted-controls" data-server-controls hidden>
      <button class="start-button start-secondary" type="button" data-server-prev aria-label="${t('Previous server', 'Előző szerver')}">←</button>
      <button class="start-button start-secondary" type="button" data-server-next aria-label="${t('Next server', 'Következő szerver')}">→</button>
      <button class="start-button start-secondary" type="button" data-server-toggle data-pause="${t('Pause', 'Szünet')}" data-play="${t('Play', 'Indítás')}">${t('Pause', 'Szünet')}</button>
      <span class="muted" data-server-count></span>
    </div>
    <div data-server-slides aria-live="off">${cards}</div>
  </section>`;
}

async function route(client, request, response, url, session, helpers) {
  if (url.pathname !== path) return false;
  await serve(client, request, response, url, session, helpers);
  return true;
}

async function serve(client, request, response, url, session, helpers) {
  const { sendHtml, errorPage, escapeHtml: esc, layout, redirect, readBody } = helpers;
  const title = 'Kezdőlapi szerverhirdetések';
  const fail = (status, message) => sendHtml(response, status, errorPage(title, message, session));
  if (!isBotOwner(session?.user?.id)) return fail(403, 'A hirdetések kezeléséhez a NexaBot fő tulajdonosi hozzáférése szükséges.');
  try {
    const settings = getOwnerSettings();
    if (request.method === 'POST') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return fail(403, 'A munkamenet lejárt. Frissítsd az oldalt.');
      const id = String(form.get('guild') || '');
      if (!/^\d{16,22}$/.test(id)) return fail(400, 'Válassz Discord-szervert.');
      const action = form.get('operation');
      if (action === 'remove') {
        await query('DELETE FROM nexabot_home_servers WHERE guild_id=$1', [id]);
      } else if (action === 'publish') {
        if (!eligible(client, id, settings)) return fail(400, statusFor(client, id, settings, null)[1]);
        const code = inviteCode(String(form.get('invite') || '').trim());
        if (!code) return fail(400, 'Adj meg egy érvényes Discord-meghívólinket.');
        const invite = await client.fetchInvite(code).catch(() => null);
        const expires = invite?.expiresTimestamp;
        if (invite?.guild?.id !== id || (expires && expires <= Date.now())) {
          return fail(400, 'A meghívó legyen érvényes, és a kiválasztott szerverre mutasson.');
        }
        await query(`INSERT INTO nexabot_home_servers(guild_id,invite_code,expires_at) VALUES($1,$2,$3)
          ON CONFLICT(guild_id) DO UPDATE SET invite_code=EXCLUDED.invite_code,expires_at=EXCLUDED.expires_at,published_at=NOW()`,
        [id, code, expires ? new Date(expires).toISOString() : null]);
      } else return fail(400, 'Ismeretlen művelet.');
      await recordAudit(`home_server_${action}`, { actorId: session.user.id, guildId: id });
      return redirect(response, `${path}?saved=1`, null, 303);
    }
    if (request.method !== 'GET') return fail(405, 'Nem támogatott kérés.');
    const guilds = [...client.guilds.cache.values()].sort((a, b) => a.name.localeCompare(b.name, 'hu'));
    const rows = await query('SELECT guild_id, invite_code, expires_at FROM nexabot_home_servers ORDER BY published_at DESC,guild_id');
    const byId = new Map(rows.map(row => [row.guild_id, row]));
    const allIds = [...new Set([...guilds.map(guild => guild.id), ...byId.keys()])];
    const entries = allIds.map(id => {
      const guild = client.guilds.cache.get(id);
      const row = byId.get(id);
      const [state, label] = statusFor(client, id, settings, row);
      return { id, guild, row, state, label, name: guild?.name || id };
    });
    const requested = String(url.searchParams.get('guild') || '');
    const selected = entries.find(entry => entry.id === requested && eligible(client, entry.id, settings));
    const q = String(url.searchParams.get('q') || '').slice(0,100);
    const filter = ['all','live','ready','problem'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'all';
    const liveCount = entries.filter(entry => entry.state === 'live').length;
    const readyCount = entries.filter(entry => entry.state === 'ready').length;
    const problemCount = entries.length - liveCount - readyCount;
    const matches = entries.filter(entry => (!q || searchKey(entry.name + ' ' + entry.id).includes(searchKey(q)))
      && (filter === 'all' || entry.state === filter || (filter === 'problem' && !['live','ready'].includes(entry.state))));
    const options = guilds.filter(guild => eligible(client, guild.id, settings)).map(guild =>
      `<option value="${esc(guild.id)}"${selected?.id === guild.id ? ' selected' : ''}>${esc(guild.name)}</option>`).join('');
    const csrf = `<input type="hidden" name="csrf" value="${esc(session.csrf)}">`;
    const items = matches.map(entry => {
      const { id, guild, row, state, label, name } = entry;
      const manage = eligible(client, id, settings) ? `<a class="btn secondary" href="${path}?guild=${encodeURIComponent(id)}#promotion-form">${row ? 'Meghívó cseréje' : 'Hirdetés beállítása'}</a>` : '';
      const remove = row ? `<form method="post" action="${path}">${csrf}<input type="hidden" name="guild" value="${esc(id)}"><button class="btn secondary" type="submit" name="operation" value="remove">Levétel</button></form>` : '';
      const icon = guild?.iconURL?.({size:64});
      return `<tr><td><div class="promotion-identity">${icon ? `<img src="${esc(icon)}" alt="" width="34" height="34" loading="lazy">` : ''}<div><strong>${esc(name)}</strong><small>${esc(id)}</small></div></div></td>
        <td>${Number.isInteger(guild?.memberCount) ? guild.memberCount.toLocaleString('hu-HU') : '—'}</td>
        <td><span class="promotion-status" data-state="${state}">${esc(label)}</span></td>
        <td>${row ? `<code>https://discord.gg/${esc(row.invite_code)}</code><small>${row.expires_at ? esc(new Date(row.expires_at).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'})) : 'Nincs lejárati dátum'}</small>` : '—'}</td>
        <td><div class="promotion-actions">${manage}${remove || (!manage ? '—' : '')}</div></td></tr>`;
    }).join('');
    return sendHtml(response, 200, layout(title, `<style>
      .promotion-identity,.promotion-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .promotion-identity img{border-radius:9px;object-fit:cover}.promotion-identity small,.promotion-table td small{display:block;color:var(--muted);font-size:12px;overflow-wrap:anywhere}
      .promotion-status{display:inline-block;padding:5px 9px;border-radius:8px;border:1px solid var(--line);font-size:12px;font-weight:600}
      .promotion-status[data-state=live]{color:#79e3ab;background:#16352b}.promotion-status[data-state=ready]{color:#b4a1ff;background:#2c2347}
      .promotion-status:not([data-state=live]):not([data-state=ready]){color:#ffbd8b;background:#402b2a}
      .promotion-table td{vertical-align:middle}.promotion-table code{overflow-wrap:anywhere}.promotion-actions form{margin:0}
      .promotion-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:16px}
      .promotion-metrics>a{display:block;border:1px solid var(--line);border-radius:12px;padding:14px;text-decoration:none}
      .promotion-metrics strong{display:block;font-size:26px}.promotion-metrics span{color:var(--muted)}
      .promotion-filter{display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-bottom:12px}.promotion-filter label{flex:1;min-width:150px}
      </style><div class="page-head"><div><h1>${title}</h1><p class="muted">Hirdetések, meghívók és szerverállapotok egy helyen.</p></div>
      <a class="btn secondary" href="/#featured-servers">Kezdőlap megnyitása</a></div>
      ${url.searchParams.get('saved') === '1' ? '<div class="notice">A hirdetési lista frissült.</div>' : ''}
      <div class="promotion-metrics">${[['all','Nyilvántartott',entries.length],['live','Közzétéve',liveCount],['ready','Hirdethető',readyCount],['problem','Figyelmet igényel',problemCount]].map(([key,label,count])=>`<a class="card" href="${path}?status=${key}"><strong>${count}</strong><span>${label}</span></a>`).join('')}</div>
      <section class="card section" id="promotion-form"><h2>Szerver kiemelése</h2><form method="post" action="${path}">${csrf}
        <div class="field-grid"><label>Discord-szerver<select name="guild" required><option value="">Válassz szervert</option>${options}</select></label>
        <label>Nyilvános Discord-meghívó<input name="invite" type="text" inputmode="url" maxlength="130" required placeholder="https://discord.gg/…" value="${selected?.row ? esc('https://discord.gg/'+selected.row.invite_code) : ''}"></label></div>
        <p class="muted">A meghívót mentéskor ellenőrizzük a Discordon. Csak a kiválasztott szerverhez tartozó érvényes meghívó menthető.</p>
        <button class="btn" type="submit" name="operation" value="publish">Közzététel a kezdőlapon</button></form></section>
      <section class="card section"><h2>Összes szerver állapota</h2>
      <form class="promotion-filter" method="get" action="${path}"><label>Keresés név vagy ID alapján<input type="search" name="q" value="${esc(q)}" maxlength="100" placeholder="Szerver neve vagy azonosítója"></label><label>Állapot<select name="status">${[['all','Összes'],['live','Közzétéve'],['ready','Hirdethető'],['problem','Figyelmet igényel']].map(([key,label])=>`<option value="${key}"${filter===key?' selected':''}>${label}</option>`).join('')}</select></label><button class="btn secondary" type="submit">Szűrés</button><a class="btn secondary" href="${path}">Törlés</a></form>
      <p class="muted">${matches.length} találat. A közzétett állapot a tárolt meghívó és a bot szervertagsága alapján értendő; a visszavont meghívó mentéskor ellenőrizhető újra.</p>
      <div class="table-wrap"><table class="promotion-table"><thead><tr><th>Szerver</th><th>Tagok</th><th>Állapot</th><th>Meghívó / lejárat</th><th>Művelet</th></tr></thead><tbody>${items || '<tr><td colspan="5">Nincs találat.</td></tr>'}</tbody></table></div></section>`, session));
  } catch (error) {
    await recordError(error, { command: 'home_server_promotion', userId: session.user.id }).catch(() => null);
    return fail(503, 'A szerverhirdetések átmenetileg nem érhetők el.');
  }
}

module.exports = { carousel, list, route, statusFor, searchKey };
