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
        if (!eligible(client, id, settings)) return fail(400, 'Ez a szerver nem jeleníthető meg nyilvánosan.');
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
    const guilds = [...client.guilds.cache.values()].filter((guild) => eligible(client, guild.id, settings))
      .sort((a, b) => a.name.localeCompare(b.name, 'hu'));
    const options = guilds.map((guild) => `<option value="${esc(guild.id)}">${esc(guild.name)}</option>`).join('');
    const rows = await query('SELECT guild_id, invite_code, expires_at FROM nexabot_home_servers ORDER BY published_at DESC,guild_id');
    const csrf = `<input type="hidden" name="csrf" value="${esc(session.csrf)}">`;
    const items = rows.map((row) => {
      const guild = client.guilds.cache.get(row.guild_id);
      const isVisible = eligible(client, row.guild_id, settings) && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now());
      return `<tr><td>${esc(guild?.name || row.guild_id)}</td><td><code>https://discord.gg/${esc(row.invite_code)}</code></td>
        <td>${isVisible ? 'Megjelenik' : 'Inaktív'}</td><td><form method="post" action="${path}">${csrf}
        <input type="hidden" name="guild" value="${esc(row.guild_id)}"><button class="btn secondary" type="submit" name="operation" value="remove">Levétel</button></form></td></tr>`;
    }).join('');
    return sendHtml(response, 200, layout(title, `<div class="page-head"><div><h1>${title}</h1></div>
      <a class="btn secondary" href="/#featured-servers">Kezdőlap megnyitása</a></div>
      ${url.searchParams.get('saved') === '1' ? '<div class="notice">A hirdetési lista frissült.</div>' : ''}
      <section class="card section"><h2>Szerver kiemelése</h2><form method="post" action="${path}">${csrf}
        <div class="field-grid"><label>Discord-szerver<select name="guild" required><option value="">Válassz szervert</option>${options}</select></label>
        <label>Nyilvános Discord-meghívó<input name="invite" type="text" inputmode="url" maxlength="130" required placeholder="https://discord.gg/…"></label></div>
        <button class="btn" type="submit" name="operation" value="publish">Közzététel a kezdőlapon</button></form></section>
      ${items ? `<section class="card section"><h2>Kijelölt szerverek</h2><div class="table-wrap"><table>
        <thead><tr><th>Szerver</th><th>Meghívó</th><th>Állapot</th><th>Művelet</th></tr></thead><tbody>${items}</tbody></table></div></section>` : ''}`, session));
  } catch (error) {
    await recordError(error, { command: 'home_server_promotion', userId: session.user.id }).catch(() => null);
    return fail(503, 'A szerverhirdetések átmenetileg nem érhetők el.');
  }
}

module.exports = { carousel, list, route };
