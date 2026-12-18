const { randomBytes } = require('node:crypto');
const { isBotOwner, getGuildPlan } = require('./config');
const { recordAudit, recordError } = require('./telemetry');

const pendingLeaves = new Set();
const confirmations = new WeakMap();
const receipts = new WeakMap();
const departed = new WeakSet();
const membershipPath = /^\/owner\/network\/servers(?:\/(\d{16,22})(\/leave)?)?$/;
const base = '/owner/network/servers';

function leaveLink(guild, hu, esc) {
  const label = hu ? 'NEXA kiléptetése' : 'Remove NEXA';
  return `<a class="btn secondary nexa-leave-link" data-nexa-leave href="${base}/${esc(guild.id)}/leave" aria-label="${label} · ${esc(guild.name || guild.id)}">${label}</a>`;
}

function confirmationPage(guild, session, t, esc) {
  const token = randomBytes(24).toString('hex');
  // Only the most recently reviewed membership in this owner session is actionable.
  confirmations.set(session, {
    token, guild, name: guild.name, joined: guild.joinedTimestamp, expires: Date.now() + 5 * 60_000
  });
  return `<style>
    .nx-departure{max-width:660px;margin:24px auto;overflow-wrap:anywhere}
    .nx-departure h1{font-size:clamp(22px,4vw,30px);line-height:1.25;margin:8px 0 16px}
    .nx-departure .nx-selected{margin:18px 0;padding:16px;border:1px solid #40537a;border-radius:12px;background:#111e36;color:#edf2ff}
    .nx-departure .nx-selected strong{display:block;font-size:19px;margin-bottom:6px}
    .nx-departure .nx-selected small{color:#b6c8ea;font-variant-numeric:tabular-nums;user-select:all}
    .nx-departure p{line-height:1.6}
    .nx-departure form{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:12px;margin:22px 0 0}
    .nx-departure form .btn{min-height:44px;white-space:normal}
    @media(max-width:600px){.nx-departure form .btn{width:100%}}
  </style>
  <section class="card nx-departure" data-leave-review>
    <div class="section-kicker">Owner Center</div>
    <h1>${t('Should NEXA leave this server?', 'Kilépjen a NEXA erről a szerverről?')}</h1>
    <div class="nx-selected">
      <strong><bdi>${esc(guild.name || guild.id)}</bdi></strong>
      <small>${t('Server ID','Szerverazonosító')} · ${esc(guild.id)}</small>
    </div>
    <p>${t('Once confirmed, NEXA leaves this server immediately. Its saved settings and member XP are kept. To bring the bot back, invite it again.',
      'Megerősítés után a NEXA azonnal kilép erről a szerverről. A mentett beállítások és a tagok XP-je megmaradnak. A botot új meghívással hozhatod vissza.')}</p>
    <form method="post" action="${base}/${esc(guild.id)}/leave">
      <input type="hidden" name="csrf" value="${esc(session.csrf)}">
      <input type="hidden" name="confirmation" value="${token}">
      <button type="submit" class="btn secondary" name="action" value="cancel">${t('Cancel', 'Mégse')}</button>
      <button type="submit" class="btn danger" name="action" value="leave">${t('Yes, remove NEXA', 'Igen, lépjen ki')}</button>
    </form>
  </section>`;
}

async function route(client, request, response, url, session, helpers) {
  const match = url.pathname.match(membershipPath);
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
  if (guildId && (!guild || departed.has(guild))) return fail(404, 'NEXA is no longer in this server.', 'A NEXA már nincs ezen a szerveren.');
  const review = Boolean(match[2]);
  if (request.method === 'POST' && review) {
    const form = await readBody(request);
    if (form.get('csrf') !== session.csrf) return fail(403, 'Refresh the page and try again.', 'Frissítsd az oldalt, majd próbáld újra.');
    const challenge = confirmations.get(session);
    if (!challenge || challenge.token !== form.get('confirmation') || challenge.guild !== guild ||
        challenge.expires <= Date.now() || challenge.name !== guild.name || challenge.joined !== guild.joinedTimestamp ||
        client.guilds.cache.get(guildId) !== guild || departed.has(guild)) {
      return fail(409, 'This confirmation is no longer valid. Select the server again.', 'Ez a megerősítés már nem érvényes. Válaszd ki újra a szervert.');
    }
    confirmations.delete(session);
    const action = form.get('action');
    if (action === 'cancel') {
      redirect(response, base, null, 303);
      return true;
    }
    if (action !== 'leave') return fail(400, 'Confirm the action.', 'Erősítsd meg a műveletet.');
    if (guild.available === false) return fail(503, 'Server unavailable. Try again later.', 'A szerver nem érhető el. Próbáld meg később.');
    if (pendingLeaves.has(guild.id)) return fail(409, 'Leaving this server is already in progress.', 'A kilépés már folyamatban van.');
    pendingLeaves.add(guild.id);
    try {
      await guild.leave();
      // Discord can send GuildDelete slightly after the REST request succeeds.
      departed.add(guild);
    } catch (error) {
      await recordError(error, { command: 'owner_guild_leave', guildId: guild.id, userId: session.user.id });
      return fail(502, 'Discord did not confirm the departure. Refresh the server list.', 'A Discord nem erősítette meg a kilépést. Frissítsd a szerverlistát.');
    } finally {
      pendingLeaves.delete(guild.id);
    }
    await recordAudit('owner_guild_leave', { actorId: session.user.id, guildId: guild.id, targetId: guild.id });
    receipts.set(session, { id: guild.id, name: challenge.name || guild.id });
    redirect(response, base, null, 303);
    return true;
  }
  if (request.method !== 'GET') return fail(405, 'Method not allowed.', 'Ez a művelet itt nem használható.');

  const label = t('Server membership', 'Szervertagság');
  let content;
  if (review) {
    content = confirmationPage(guild, session, t, esc);
  } else if (guild) {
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
      ${leaveLink(guild, hu, esc)}</section>`;
  } else {
    const left = receipts.get(session);
    receipts.delete(session);
    const search = String(url.searchParams.get('q') || '').trim().slice(0, 100);
    const guilds = [...client.guilds.cache.values()]
      .filter(item => !departed.has(item))
      .filter(item => item.id.includes(search) || item.name?.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), hu ? 'hu' : 'en'));
    content = `<header class="page-head"><div><h1>${label}</h1><p class="muted">${t('Open a server to see its Discord owner or make NEXA leave.', 'Nyiss meg egy szervert a Discord-tulajdonos adatainak megtekintéséhez vagy a bot kiléptetéséhez.')}</p></div><a class="btn secondary" href="/owner">Owner Center</a></header>
      ${left ? `<p class="notice" role="status">${t('NEXA left the server.', 'A NEXA kilépett a szerverről.')} <bdi>${esc(left.name)}</bdi> · ${esc(left.id)}</p>` : ''}
      <form method="get" action="${base}" class="actions"><input type="search" name="q" value="${esc(search)}" aria-label="${t('Server name or ID', 'Szervernév vagy azonosító')}" maxlength="100"><button class="btn secondary">${t('Search', 'Keresés')}</button></form>
      <div class="grid">${guilds.map(item => `<article class="card"><h2 style="overflow-wrap:anywhere"><bdi>${esc(item.name || item.id)}</bdi></h2>
        <p class="muted">${esc(item.id)} · ${esc(getGuildPlan(item.id).toUpperCase())}</p>
        <div class="actions"><a class="btn secondary" href="${base}/${item.id}">${t('Server owner', 'Szervertulajdonos')}</a>
        ${leaveLink(item, hu, esc)}</div></article>`).join('') || `<p>${t('No matching servers.', 'Nincs találat.')}</p>`}</div>`;
  }
  sendHtml(response, 200, layout(label, content, session, null, null, 'owner-workspace'));
  return true;
}

module.exports = { route, leaveLink, membershipPath };
