const { isBotOwner, getGuildPlan } = require('./config');
const { recordAudit, recordError } = require('./telemetry');

const pendingLeaves = new Set();

async function route(client, request, response, url, session, helpers) {
  const match = url.pathname.match(/^\/owner\/network\/servers(?:\/(\d{16,22}))?$/);
  if (!match) return false;
  const { sendHtml, redirect, errorPage, layout, readBody, escapeHtml: esc } = helpers;
  if (!session) {
    redirect(response, '/login?returnTo=' + encodeURIComponent(url.pathname));
    return true;
  }
  const hu = session.language === 'hu';
  const t = (en, localized) => hu ? localized : en;
  const fail = (status, english, hungarian) => {
    sendHtml(response, status, errorPage(t('Server management', 'Szerverkezelés'), t(english, hungarian), session));
    return true;
  };
  if (!isBotOwner(session.user.id)) {
    return fail(403, 'Only the primary bot owner can access server membership controls.', 'A bot szervertagságát a fő bot-owner kezelheti.');
  }
  const guildId = match[1];
  const guild = guildId && client.guilds.cache.get(guildId);
  if (guildId && !guild) return fail(404, 'NEXA is no longer in this server.', 'A NEXA már nincs ezen a szerveren.');
  const base = '/owner/network/servers';
  if (request.method === 'POST' && guild) {
    const form = await readBody(request);
    if (form.get('csrf') !== session.csrf) return fail(403, 'Refresh the page and try again.', 'Frissítsd az oldalt, majd próbáld újra.');
    if (form.get('action') !== 'leave' || form.get('confirmation')?.trim() !== guild.id) {
      return fail(400, 'Enter the server ID to confirm leaving.', 'A kilépéshez írd be a szerver azonosítóját.');
    }
    if (pendingLeaves.has(guild.id)) return fail(409, 'Leaving this server is already in progress.', 'A kilépés már folyamatban van.');
    pendingLeaves.add(guild.id);
    try {
      await guild.leave();
    } catch (error) {
      await recordError(error, { command: 'owner_guild_leave', guildId: guild.id, userId: session.user.id });
      return fail(502, 'Discord did not confirm the departure. Refresh the server list.', 'A Discord nem erősítette meg a kilépést. Frissítsd a szerverlistát.');
    } finally {
      pendingLeaves.delete(guild.id);
    }
    await recordAudit('owner_guild_leave', { actorId: session.user.id, guildId: guild.id, targetId: guild.id });
    redirect(response, base + '?left=1', null, 303);
    return true;
  }
  if (request.method !== 'GET') return fail(405, 'Method not allowed.', 'Ez a művelet itt nem használható.');

  const label = t('Server membership', 'Szervertagság');
  let content;
  if (guild) {
    const member = await guild.fetchOwner().catch(() => null);
    const user = member?.id === guild.ownerId ? member.user : null;
    const profile = user ? `https://discord.com/users/${esc(user.id)}` : '';
    const avatar = user ? esc(user.displayAvatarURL({ size: 96, extension: 'png' })) : '';
    const date = value => Number.isFinite(value) ? new Intl.DateTimeFormat(hu ? 'hu-HU' : 'en-GB', {
      dateStyle: 'medium', timeZone: 'Europe/Budapest'
    }).format(new Date(value)) : '—';
    content = `<header class="page-head"><div><h1>${esc(guild.name)}</h1><p class="muted">${esc(guild.id)}</p></div><a class="btn secondary" href="${base}">${label}</a></header>
      <section class="card section"><h2>${t('Discord server owner', 'Discord-szervertulajdonos')}</h2>
      ${user ? `<div class="actions"><img src="${avatar}" width="48" height="48" alt=""><div><strong>${esc(user.globalName || user.username)}</strong><p>@${esc(user.username)}</p></div><a class="btn secondary" href="${profile}">${t('Open Discord profile', 'Discord-profil megnyitása')}</a></div>` : `<p class="muted">${t('Discord profile details are currently unavailable.', 'A Discord-profil részletei jelenleg nem érhetők el.')}</p>`}
      <dl><dt>Discord ID</dt><dd>${esc(guild.ownerId || '—')}</dd>${user ? `<dt>${t('Account created', 'Fiók létrehozása')}</dt><dd>${date(user.createdTimestamp)}</dd><dt>${t('Joined the server', 'Csatlakozott a szerverhez')}</dt><dd>${date(member.joinedTimestamp)}</dd>` : ''}</dl>
      </section>
      <section class="card section"><h2>${t('Remove NEXA from this server', 'NEXA kiléptetése a szerverről')}</h2>
      <p>${t('The bot will leave this Discord server. The stored configuration will be kept.', 'A bot kilép erről a Discord-szerverről. A mentett beállítások megmaradnak.')}</p>
      <form method="post" action="${base}/${guild.id}"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><input type="hidden" name="action" value="leave">
        <label for="confirm-guild">${t('Enter this server ID', 'Írd be ezt a szerverazonosítót')} <code>${guild.id}</code></label>
        <input id="confirm-guild" name="confirmation" inputmode="numeric" maxlength="22" autocomplete="off" required>
        <button type="submit" class="btn danger">${t('Confirm departure', 'Kilépés megerősítése')}</button>
      </form></section>`;
  } else {
    const search = String(url.searchParams.get('q') || '').trim().slice(0, 100);
    const guilds = [...client.guilds.cache.values()]
      .filter(item => item.id.includes(search) || item.name?.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), hu ? 'hu' : 'en'));
    content = `<header class="page-head"><div><h1>${label}</h1><p class="muted">${t('Open a server to see its Discord owner or make NEXA leave.', 'Nyiss meg egy szervert a Discord-tulajdonos adatainak megtekintéséhez vagy a bot kiléptetéséhez.')}</p></div><a class="btn secondary" href="/owner">Owner Center</a></header>
      ${url.searchParams.get('left') === '1' ? `<p class="notice">${t('NEXA left the server.', 'A NEXA kilépett a szerverről.')}</p>` : ''}
      <form method="get" action="${base}" class="actions"><input type="search" name="q" value="${esc(search)}" aria-label="${t('Server name or ID', 'Szervernév vagy azonosító')}" maxlength="100"><button class="btn secondary">${t('Search', 'Keresés')}</button></form>
      <div class="grid">${guilds.map(item => `<article class="card"><h2 style="overflow-wrap:anywhere">${esc(item.name || item.id)}</h2><p class="muted">${esc(item.id)} · ${esc(getGuildPlan(item.id).toUpperCase())}</p><a class="btn secondary" href="${base}/${item.id}">${t('Owner and membership', 'Tulajdonos és szervertagság')}</a></article>`).join('') || `<p>${t('No matching servers.', 'Nincs találat.')}</p>`}</div>`;
  }
  sendHtml(response, 200, layout(label, content, session, null, null, 'owner-workspace'));
  return true;
}

module.exports = { route };
