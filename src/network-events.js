const crypto = require('node:crypto');
const { escapeMarkdown } = require('discord.js');
const { dbQuery, getOwnerSettings, isOwnerUser, dashboardUrl } = require('./config');
const { recordAudit, recordError } = require('./telemetry');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS nexabot_network_events (
    slug text PRIMARY KEY, guild_id text NOT NULL, publisher_id text NOT NULL,
    title text NOT NULL, description text NOT NULL, kind text NOT NULL,
    starts_at timestamptz NOT NULL, ends_at timestamptz,
    published boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (kind IN ('tournament','recruitment','community','other')),
    CHECK (ends_at IS NULL OR ends_at > starts_at)
  );
  CREATE INDEX IF NOT EXISTS nx_network_event_guild ON nexabot_network_events(guild_id,starts_at DESC);
  CREATE INDEX IF NOT EXISTS nx_network_event_calendar ON nexabot_network_events(starts_at,slug) WHERE published;
  CREATE TABLE IF NOT EXISTS nexabot_network_event_rsvps (
    event_slug text NOT NULL REFERENCES nexabot_network_events(slug) ON DELETE CASCADE,
    user_id text NOT NULL, user_name text NOT NULL, language text NOT NULL,
    active boolean NOT NULL DEFAULT true, remind boolean NOT NULL DEFAULT false,
    reminded_for timestamptz, lease_token text, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_slug,user_id)
  );
  CREATE INDEX IF NOT EXISTS nx_network_event_reminders ON nexabot_network_event_rsvps(event_slug,next_attempt_at)
    WHERE active AND remind;
`;

const PROTECTED_GUILD = '1461695326409719966';
const EVENT_SLUG = /^[a-f0-9]{16}$/;
const TIME_ZONE = 'Europe/Budapest';
const EVENTS_PER_PAGE = 24;
const ATTENDEES_PER_PAGE = 50;
const EVENT_KINDS = {
  tournament: ['Verseny', 'Tournament'], recruitment: ['TGF / toborzás', 'Recruitment'],
  community: ['Közösségi program', 'Community event'], other: ['Egyéb', 'Other']
};
const PUBLIC_PROJECTION = 'e.slug,e.guild_id,e.title,e.description,e.kind,e.starts_at,e.ends_at,p.display_name,p.slug AS guild_slug';
const PUBLIC_GUARD = 'p.published AND e.published AND p.publication_owner_id=e.publisher_id';
const calendarPath = '/network/events';
const kindLabel = (kind, en) => EVENT_KINDS[kind]?.[en ? 1 : 0] || EVENT_KINDS.other[en ? 1 : 0];
function withLang(path, en) {
  const [base, fragment] = path.split('#', 2);
  return base + (base.includes('?') ? '&' : '?') + 'lang=' + (en ? 'en' : 'hu') + (fragment ? '#' + fragment : '');
}

function publicScope(client, guildIds) {
  const { publicGuildAllowed } = require('./network-discover');
  return [...new Set(guildIds || client.guilds.cache.keys())].flatMap(id => {
    const guild = client.guilds.cache.get(String(id));
    return guild?.ownerId && guild.id !== PROTECTED_GUILD && publicGuildAllowed(client, guild.id)
      ? [{ guild_id: guild.id, owner_id: guild.ownerId }] : [];
  });
}

async function upcomingForDiscover(client, { guildIds, query = '', kind = '', from = '', limit = 60, offset = 0 } = {}) {
  const scope = publicScope(client, guildIds);
  if (!scope.length) return [];
  const found = await dbQuery(
    `SELECT ${PUBLIC_PROJECTION} FROM nexabot_network_events e
     JOIN nexabot_network_profiles p ON p.guild_id=e.guild_id
     JOIN jsonb_to_recordset($1::jsonb) AS live(guild_id text,owner_id text)
       ON live.guild_id=e.guild_id AND live.owner_id=p.publication_owner_id
     WHERE ${PUBLIC_GUARD} AND e.starts_at>NOW()
       AND ($2='' OR strpos(lower(e.title || ' ' || e.description || ' ' || p.display_name),lower($2))>0)
       AND ($3='' OR e.kind=$3)
       AND (NULLIF($4,'') IS NULL OR e.starts_at>=(NULLIF($4,'')::date::timestamp AT TIME ZONE 'Europe/Budapest'))
     ORDER BY e.starts_at,e.slug LIMIT $5 OFFSET $6`,
    [JSON.stringify(scope), query, kind, from, Math.min(120, Math.max(1, Number(limit) || 60)), offset]
  );
  const liveOwners = new Map(publicScope(client,scope.map(guild => guild.guild_id)).map(guild => [guild.guild_id,guild.owner_id]));
  const searchOwners = new Map(scope.map(guild => [guild.guild_id,guild.owner_id]));
  return (found?.rows || []).filter(event => liveOwners.get(event.guild_id) === searchOwners.get(event.guild_id));
}

async function publicEventTarget(client, slug) {
  if (!EVENT_SLUG.test(String(slug))) return null;
  const found = await dbQuery(
    `SELECT ${PUBLIC_PROJECTION},e.publisher_id FROM nexabot_network_events e
     JOIN nexabot_network_profiles p ON p.guild_id=e.guild_id WHERE e.slug=$1 AND ${PUBLIC_GUARD}`,
    [slug]
  );
  const event = found?.rows[0];
  return event && publicScope(client, [event.guild_id])[0]?.owner_id === event.publisher_id ? event : null;
}

function localValue(date) {
  if (!date) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(date)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function validLocalTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + ':00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === value;
}

function showDate(value, en) {
  return new Intl.DateTimeFormat(en ? 'en-GB' : 'hu-HU', {
    timeZone: TIME_ZONE, dateStyle: 'medium', timeStyle: 'short'
  }).format(new Date(value));
}

const STYLE = `<style>
.network-events{--nx-line:#33476c;--nx-card:#111d35;--nx-muted:#b8c5e0;display:grid;gap:14px;min-width:0}
.network-events .nx-events-hero{padding:clamp(16px,4vw,36px);border:1px solid #47588a;border-radius:16px;background:radial-gradient(ellipse at 98% 20%,#2d285a,transparent 58%),linear-gradient(125deg,#142643,#101c33);min-width:0}
.network-events h1,.network-events h2,.network-events h3{margin:0 0 7px;line-height:1.13;color:#eef3ff;overflow-wrap:anywhere}
.network-events h1{font-size:clamp(30px,5vw,47px)}.network-events h2{font-size:clamp(20px,3vw,27px)}.network-events h3{font-size:19px}
.network-events p{margin:0;color:var(--nx-muted);line-height:1.6;overflow-wrap:anywhere}
.network-events .nx-events-filter,.network-events .nx-events-panel,.network-events .nx-event-item{padding:clamp(13px,3vw,21px);border:1px solid var(--nx-line);border-radius:11px;background:var(--nx-card);min-width:0}
.network-events .nx-events-filter form,.network-events .nx-event-form .nx-event-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:10px;align-items:end}
.network-events input,.network-events select,.network-events textarea{min-width:0;max-width:100%}
.network-events .nx-event-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(270px,100%),1fr));gap:11px}
.network-events .nx-event-item{display:flex;flex-direction:column;gap:7px;border-top:2px solid #a68afb}
.network-events .nx-event-item:nth-child(3n+2){border-top-color:#6fd6f4}.network-events .nx-event-item:nth-child(3n){border-top-color:#819fff}
.network-events .nx-event-item a{align-self:flex-start;margin-top:auto}.network-events .nx-events-link{min-height:44px;display:inline-flex;align-items:center;color:#b9d3ff}
.network-events .nx-events-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:13px}
.network-events .nx-events-actions form{margin:0}.network-events .nx-events-note{font-size:.88rem;color:#c1b6ee}
.network-events .nx-events-date{color:#8ed8f6;font-weight:650}.network-events .nx-event-copy{white-space:pre-wrap}
.network-events .nx-event-form label{display:block}.network-events .nx-event-opt{display:flex;gap:9px;align-items:center;min-height:44px}
.network-events .nx-event-opt input[type=checkbox]{accent-color:#7797fe;width:18px;height:18px;flex:none}
.network-events .nx-event-attendee-list{padding-left:22px;overflow-wrap:anywhere}
.network-events .nx-events-pagination{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:8px}
.network-events :is(a,button,input,textarea,select):focus-visible{outline:2px solid #90daff;outline-offset:3px}
</style>`;

function page(title, contents, session, en, helpers, isPublic = true) {
  return helpers.layout(title, `${STYLE}<div class="network-events">${contents}</div>`, session, null,
    en ? 'en' : 'hu', isPublic ? 'network-events' : '');
}

function choices(selected, en, e, allowAll = false) {
  return (allowAll ? `<option value="">${en ? 'All event types' : 'Minden eseménytípus'}</option>` : '') +
    Object.keys(EVENT_KINDS).map(kind => `<option value="${kind}"${kind === selected ? ' selected' : ''}>${e(kindLabel(kind,en))}</option>`).join('');
}

function parsePage(value, pageSize) {
  return Math.min(Math.floor(2_147_483_647 / pageSize), Math.max(1, Number.parseInt(value,10) || 1));
}

function pagination(currentPage, more, base, query, en, e) {
  if (currentPage === 1 && !more) return '';
  const href = page => `${base}?${new URLSearchParams({ ...query, page, lang: en ? 'en' : 'hu' })}`;
  return `<nav class="nx-events-pagination" aria-label="${en ? 'Pages' : 'Oldalak'}">
    ${currentPage > 1 ? `<a class="nx-events-link" href="${e(href(currentPage - 1))}">${en ? 'Previous' : 'Előző'}</a>` : ''}
    <span>${en ? `Page ${currentPage}` : `${currentPage}. oldal`}</span>
    ${more ? `<a class="nx-events-link" href="${e(href(currentPage + 1))}">${en ? 'Next' : 'Következő'}</a>` : ''}</nav>`;
}

function calendarView(events, filters, currentPage, en, e) {
  const list = events.slice(0,EVENTS_PER_PAGE).map(event => `<article class="nx-event-item">
    <div><time class="nx-events-date" datetime="${new Date(event.starts_at).toISOString()}">${e(showDate(event.starts_at,en))}</time></div>
    <h3>${e(event.title)}</h3><p>${e(event.display_name)} · ${e(kindLabel(event.kind,en))}</p>
    <a class="nx-events-link" href="${withLang(calendarPath + '/' + event.slug,en)}">${en ? 'Event details' : 'Esemény részletei'} →</a>
  </article>`).join('');
  return `<section class="nx-events-hero"><h1>${en ? 'NEXA event calendar' : 'NEXA eseménynaptár'}</h1>
    <p>${en ? 'Upcoming events published by Discord communities.' : 'Discord-közösségek közelgő, nyilvános eseményei.'}</p>
    <a class="nx-events-link" href="${withLang('/discover',en)}">${en ? 'Discover servers' : 'Szerverek felfedezése'} →</a></section>
  <section class="nx-events-filter"><form action="${calendarPath}" method="get">
    <input type="hidden" name="lang" value="${en ? 'en' : 'hu'}">
    <label>${en ? 'Search' : 'Keresés'}<input type="search" name="q" maxlength="80" value="${e(filters.query)}"></label>
    <label>${en ? 'Event type' : 'Eseménytípus'}<select name="kind">${choices(filters.kind,en,e,true)}</select></label>
    <label>${en ? 'From (Budapest)' : 'Ettől a naptól (Budapest)'}<input type="date" name="from" value="${e(filters.from)}"></label>
    <button class="btn" type="submit">${en ? 'Filter' : 'Szűrés'}</button>
  </form></section>
  ${list ? `<section class="nx-event-grid" aria-label="${en ? 'Upcoming events' : 'Közelgő események'}">${list}</section>`
    : `<p>${en ? 'No matching upcoming events.' : 'Nincs közelgő esemény ezzel a szűréssel.'}</p>`}
  ${pagination(currentPage,events.length > EVENTS_PER_PAGE,calendarPath,{q:filters.query,kind:filters.kind,from:filters.from},en,e)}`;
}

function detailView(event, current, session, en, e, saved) {
  const eventPath = calendarPath + '/' + event.slug;
  const available = new Date(event.starts_at).getTime() > Date.now();
  const login = '/login?returnTo=' + encodeURIComponent(eventPath);
  const reminder = `<label class="nx-event-opt"><input type="checkbox" name="remind" value="1"${current?.active && current.remind ? ' checked' : ''}>
    ${en ? 'Send me a Discord reminder in the hour before the event' : 'Kérek Discord-emlékeztetőt az esemény előtti egy órában'}</label>`;
  const form = !available ? `<p>${en ? 'Registration has ended.' : 'A jelentkezés lezárult.'}</p>` : session
    ? `<form method="post" action="${withLang(eventPath,en)}">
        <input type="hidden" name="csrf" value="${e(session.csrf)}">${reminder}
        <div class="nx-events-actions"><button class="btn" name="action" value="rsvp">${current?.active
          ? (en ? 'Save reminder preference' : 'Emlékeztető mentése') : (en ? 'Register' : 'Jelentkezem')}</button>
        ${current?.active ? `<button class="btn secondary" name="action" value="cancel">${en ? 'Cancel registration' : 'Jelentkezés lemondása'}</button>` : ''}</div>
      </form>`
    : `<a class="btn" href="${login}">${en ? 'Sign in with Discord to register' : 'Jelentkezés Discord-bejelentkezéssel'}</a>`;
  return `<section class="nx-events-hero"><h1>${e(event.title)}</h1>
    <p>${e(event.display_name)} · ${e(kindLabel(event.kind,en))}</p>
    <p><time class="nx-events-date" datetime="${new Date(event.starts_at).toISOString()}">${e(showDate(event.starts_at,en))}</time>
      ${event.ends_at ? ` – <time datetime="${new Date(event.ends_at).toISOString()}">${e(showDate(event.ends_at,en))}</time>` : ''} · Budapest</p>
    <div class="nx-events-actions"><a class="btn secondary" href="${withLang(calendarPath,en)}">${en ? 'Event calendar' : 'Eseménynaptár'}</a>
    <a class="nx-events-link" href="${withLang('/discover/server/' + encodeURIComponent(event.guild_slug),en)}">${en ? 'Server profile' : 'Szerverbemutató'} →</a></div>
  </section>
  ${event.description ? `<section class="nx-events-panel"><p class="nx-event-copy">${e(event.description)}</p></section>` : ''}
  <section class="nx-events-panel"><h2>${en ? 'Registration' : 'Jelentkezés'}</h2>
  ${saved ? `<p role="status">${en ? 'Your registration preference was saved.' : 'A jelentkezési beállításod mentve.'}</p>` : ''}
  ${current?.active ? `<p>${en ? 'You are registered for this event.' : 'Jelentkeztél erre az eseményre.'}</p>` : ''}${form}</section>`;
}

function manageView(guild, list, currentPage, selected, attendees, session, en, e, path, notice = '') {
  const title = en ? 'Manage community events' : 'Közösségi események kezelése';
  const eventList = list.slice(0,EVENTS_PER_PAGE).map(event => `<article class="nx-event-item"><h3>${e(event.title)}</h3>
    <p>${e(showDate(event.starts_at,en))} · ${event.published ? (en ? 'Published' : 'Közzétéve') : (en ? 'Draft or stopped' : 'Piszkozat vagy leállítva')}</p>
    <p>${en ? 'Registrations' : 'Jelentkezések'}: ${Number(event.participants || 0)}</p>
    <a class="nx-events-link" href="${e(withLang(path + '?edit=' + event.slug + '&page=' + currentPage,en))}">${en ? 'Edit and view attendees' : 'Szerkesztés és jelentkezők'} →</a>
  </article>`).join('');
  const people = attendees.people.map(person => `<li><strong>${e(person.user_name)}</strong> · <code>${e(person.user_id)}</code>
    · ${e(showDate(person.created_at,en))}${person.remind ? (en ? ' · Reminder requested' : ' · Emlékeztetőt kért') : ''}</li>`).join('');
  const revision = selected ? `<input type="hidden" name="slug" value="${e(selected.slug)}"><input type="hidden" name="revision" value="${selected.revision}">` : '';
  return `<section class="nx-events-hero"><h1>${title}</h1><p>${e(guild.name)}</p>
    <div class="nx-events-actions"><a class="btn secondary" href="${withLang('/dashboard/guild/' + guild.id + '/discover#campaigns',en)}">${en ? 'Campaigns and share links' : 'Kampányok és megosztólinkek'}</a>
    <a class="nx-events-link" href="${withLang(calendarPath,en)}">${en ? 'Public calendar' : 'Nyilvános naptár'} →</a></div>
  </section>
  ${notice ? `<p class="nx-events-panel" role="status">${e(notice)}</p>` : ''}
  <section class="nx-events-panel"><h2>${selected ? (en ? 'Edit event' : 'Esemény szerkesztése') : (en ? 'Create event' : 'Új esemény')}</h2>
  <form class="nx-event-form" method="post" action="${withLang(path,en)}">
    <input type="hidden" name="csrf" value="${e(session.csrf)}">${revision}
    <div class="nx-event-fields">
      <label>${en ? 'Title' : 'Cím'}<input name="title" maxlength="120" value="${e(selected?.title || '')}" required></label>
      <label>${en ? 'Type' : 'Típus'}<select name="kind">${choices(selected?.kind || 'community',en,e)}</select></label>
      <label>${en ? 'Starts (Budapest)' : 'Kezdés (Budapest)'}<input type="datetime-local" name="starts" value="${localValue(selected?.starts_at)}" required></label>
      <label>${en ? 'Ends (Budapest, optional)' : 'Befejezés (Budapest, opcionális)'}<input type="datetime-local" name="ends" value="${localValue(selected?.ends_at)}"></label>
    </div>
    <label>${en ? 'Description' : 'Leírás'}<textarea name="description" rows="4" maxlength="1800">${e(selected?.description || '')}</textarea></label>
    <label class="nx-event-opt"><input name="published" type="checkbox" value="1"${selected?.published ? ' checked' : ''}>
      ${en ? 'Publish in the public calendar' : 'Közzététel a nyilvános naptárban'}</label>
    <p class="nx-events-note">${en ? 'Public events require an active Discover profile owned by your account.' : 'Nyilvános eseményhez a te fiókodhoz tartozó aktív Discover-profil kell.'}</p>
    <div class="nx-events-actions"><button class="btn" type="submit" name="action" value="save">${en ? 'Save event' : 'Esemény mentése'}</button>
    ${selected?.published ? `<button class="btn secondary" type="submit" formnovalidate name="action" value="stop">${en ? 'Unpublish event' : 'Esemény leállítása'}</button>` : ''}
    ${selected ? `<a class="nx-events-link" href="${withLang(path,en)}">${en ? 'New event' : 'Új esemény'}</a>` : ''}</div>
  </form></section>
  ${selected ? `<section class="nx-events-panel"><h2>${en ? 'Attendees' : 'Jelentkezők'}</h2>
  ${selected.published ? `<a class="nx-events-link" href="${withLang(calendarPath + '/' + selected.slug,en)}">${en ? 'Public event link' : 'Nyilvános eseménylink'} →</a>` : ''}
  ${people ? `<ol class="nx-event-attendee-list" start="${attendees.offset + 1}">${people}</ol>` : `<p>${en ? 'There are no attendees on this page.' : 'Ezen az oldalon nincsenek jelentkezők.'}</p>`}
  <div class="nx-events-actions">
    ${attendees.offset ? `<a class="nx-events-link" href="${e(withLang(path + '?edit=' + selected.slug + '&page=' + currentPage + '&attendees=' + Math.max(0,attendees.offset-ATTENDEES_PER_PAGE),en))}">${en ? 'Previous' : 'Előző'}</a>` : ''}
    ${attendees.more ? `<a class="nx-events-link" href="${e(withLang(path + '?edit=' + selected.slug + '&page=' + currentPage + '&attendees=' + (attendees.offset+ATTENDEES_PER_PAGE),en))}">${en ? 'Next' : 'Következő'}</a>` : ''}
  </div></section>` : ''}
  <section class="nx-events-panel"><h2>${en ? 'Your events' : 'Saját eseményeid'}</h2>
  ${eventList ? `<div class="nx-event-grid">${eventList}</div>` : `<p>${en ? 'No events on this page.' : 'Ezen az oldalon nincsenek események.'}</p>`}
  ${pagination(currentPage,list.length > EVENTS_PER_PAGE,path,selected ? {edit:selected.slug} : {},en,e)}</section>`;
}

async function changeEvent(client, guild, publisherId, form, en) {
  const message = (english,hungarian) => en ? english : hungarian;
  const action = form.get('action');
  const slug = String(form.get('slug') || '');
  const revision = Number(form.get('revision'));
  if (!['save','stop'].includes(action) || (slug && (!EVENT_SLUG.test(slug) || !Number.isInteger(revision) || revision < 1))) {
    return { status: 400, label: message('Invalid event operation.','Érvénytelen eseményművelet.') };
  }
  if (action === 'stop') {
    const stopped = await dbQuery(
      'UPDATE nexabot_network_events SET published=false,revision=revision+1,updated_at=NOW() WHERE slug=$1 AND guild_id=$2 AND revision=$3 AND publisher_id=$4 RETURNING slug',
      [slug,guild.id,revision,publisherId]);
    if (!stopped?.rowCount) return { status: stopped ? 409 : 503, label: message('The event could not be changed. Reload the page.','Az eseményt nem sikerült módosítani. Töltsd újra az oldalt.') };
    await recordAudit('network_event_unpublished',{ guildId:guild.id,actorId:publisherId,targetId:slug });
    return { slug };
  }
  const title = String(form.get('title') || '').trim();
  const description = String(form.get('description') || '').trim();
  const kind = String(form.get('kind') || '');
  const starts = String(form.get('starts') || '');
  const ends = String(form.get('ends') || '');
  const published = form.get('published') === '1';
  if (!title || title.length > 120 || description.length > 1800 || !Object.hasOwn(EVENT_KINDS,kind)
      || !validLocalTime(starts) || (ends && (!validLocalTime(ends) || ends <= starts))) {
    return { status: 400, label: message('Enter a title, an event type and valid start and end times.','Adj meg címet, eseménytípust és érvényes kezdési és befejezési időt.') };
  }
  if (published && !publicScope(client,[guild.id]).length) {
    return { status: 409, label: message('This guild is unavailable for public discovery.','Ez a szerver jelenleg nem jelenhet meg nyilvánosan.') };
  }
  const nextSlug = slug || crypto.randomBytes(8).toString('hex');
  const args = [nextSlug,guild.id,publisherId,title,description,kind,starts,ends,published];
  if (slug) args.push(revision);
  const statement = slug
    ? `UPDATE nexabot_network_events SET publisher_id=$3,title=$4,description=$5,kind=$6,
         starts_at=($7::timestamp AT TIME ZONE 'Europe/Budapest'),ends_at=(NULLIF($8,'')::timestamp AT TIME ZONE 'Europe/Budapest'),
         published=$9,revision=revision+1,updated_at=NOW()
       WHERE slug=$1 AND guild_id=$2 AND publisher_id=$3 AND revision=$10`
    : `INSERT INTO nexabot_network_events(slug,guild_id,publisher_id,title,description,kind,starts_at,ends_at,published)
       SELECT $1,$2,$3,$4,$5,$6,($7::timestamp AT TIME ZONE 'Europe/Budapest'),
           (NULLIF($8,'')::timestamp AT TIME ZONE 'Europe/Budapest'),$9
       WHERE ($7::timestamp AT TIME ZONE 'Europe/Budapest')>NOW()`;
  let changed;
  try {
    changed = await dbQuery(
      `${statement} AND (NOT $9 OR EXISTS(SELECT 1 FROM nexabot_network_profiles p
          WHERE p.guild_id=$2 AND p.published AND p.publication_owner_id=$3)) RETURNING slug`,args);
  } catch (error) {
    if (error.code === '23514') return { status: 400, label: message('The end time must be after the start.','A befejezésnek a kezdés után kell lennie.') };
    throw error;
  }
  if (!changed?.rowCount) return { status: changed ? 409 : 503, label: message('Check the publication setting and event dates, then reload the page.','Ellenőrizd a nyilvános profilt, az időpontokat, majd töltsd újra az oldalt.') };
  await recordAudit(slug ? 'network_event_updated' : 'network_event_created',{
    guildId:guild.id,actorId:publisherId,targetId:nextSlug,metadata:{published}
  });
  return { slug:nextSlug };
}

async function saveRsvp(event, session, form, en) {
  const user = session.user;
  const cancel = form.get('action') === 'cancel';
  const displayName = String(user.global_name || user.username || user.id).slice(0,100);
  if (cancel) {
    return dbQuery(
      `UPDATE nexabot_network_event_rsvps SET active=false,remind=false,lease_token=NULL,lease_until=NULL,updated_at=NOW()
       WHERE event_slug=$1 AND user_id=$2`,[event.slug,user.id]);
  }
  if (form.get('action') !== 'rsvp') return null;
  return dbQuery(
    `INSERT INTO nexabot_network_event_rsvps AS current(event_slug,user_id,user_name,language,remind)
     SELECT e.slug,$2,$3,$4,$5 FROM nexabot_network_events e JOIN nexabot_network_profiles p ON p.guild_id=e.guild_id
     WHERE e.slug=$1 AND e.starts_at>NOW() AND ${PUBLIC_GUARD} AND e.publisher_id=$6
     ON CONFLICT(event_slug,user_id) DO UPDATE SET user_name=EXCLUDED.user_name,language=EXCLUDED.language,
       active=true,remind=EXCLUDED.remind,updated_at=NOW(),
       lease_token=CASE WHEN NOT EXCLUDED.remind THEN NULL ELSE current.lease_token END,
       lease_until=CASE WHEN NOT EXCLUDED.remind THEN NULL ELSE current.lease_until END,
       next_attempt_at=CASE WHEN NOT current.remind AND EXCLUDED.remind THEN NULL ELSE current.next_attempt_at END,
       attempts=CASE WHEN NOT current.remind AND EXCLUDED.remind THEN 0 ELSE current.attempts END
     RETURNING event_slug`,[event.slug,user.id,displayName,en?'en':'hu',form.get('remind')==='1',event.publisher_id]);
}

async function route(client, request, response, url, session, helpers) {
  const manage = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/network\/events$/);
  const detail = url.pathname.match(/^\/network\/events\/([a-f0-9]{16})$/);
  const calendar = url.pathname === calendarPath;
  if (!manage && !detail && !calendar) return false;
  const en = (helpers.pageLanguage || url.searchParams.get('lang') || session?.language) === 'en';
  const e = helpers.escapeHtml;
  const title = en ? 'NEXA events' : 'NEXA események';
  const manageTitle = en ? 'Community events' : 'Közösségi események';
  const message = (english,hungarian) => en ? english : hungarian;
  const allowed = manage ? ['GET','POST'] : detail ? ['GET','HEAD','POST'] : ['GET','HEAD'];
  const show = (status, contents, pageTitle = title, metadata = null) => {
    let html = page(pageTitle,contents,session,en,helpers,!manage);
    if (metadata) {
      const { shareMetadata } = require('./network-discover');
      html = shareMetadata(html, { ...metadata, title:pageTitle, path:withLang(url.pathname,en), language:en?'en':'hu' },e);
    }
    helpers.sendHtml(response,status,html,status === 405 ? {Allow:allowed.join(', ')} : {});
    return true;
  };
  const errorPage = (status, text) => show(status,`<section class="nx-events-panel"><h1>${e(title)}</h1><p>${e(text)}</p></section>`);
  if (!allowed.includes(request.method)) {
    return errorPage(405,message('This operation is unavailable.','Ez a művelet nem érhető el.'));
  }
  try {
    if (calendar) {
      const rawFrom = String(url.searchParams.get('from') || '');
      const requestedKind = url.searchParams.get('kind');
      const filters = {
        query: String(url.searchParams.get('q') || '').trim().slice(0,80),
        kind: Object.hasOwn(EVENT_KINDS,requestedKind) ? requestedKind : '',
        from: validLocalTime(rawFrom + 'T00:00') ? rawFrom : ''
      };
      const currentPage = parsePage(url.searchParams.get('page'),EVENTS_PER_PAGE);
      const events = await upcomingForDiscover(client,{ ...filters, limit:EVENTS_PER_PAGE+1, offset:(currentPage-1)*EVENTS_PER_PAGE });
      return show(200,calendarView(events,filters,currentPage,en,e),title,{
        description:message('Browse upcoming events from Discord communities across NEXA Network.',
          'A NEXA Network Discord-közösségeinek közelgő eseményei.')
      });
    }
    if (detail) {
      const event = await publicEventTarget(client,detail[1]);
      if (!event) return errorPage(404,message('The event is unavailable.','Az esemény nem érhető el.'));
      if (request.method === 'POST') {
        if (!session) return errorPage(401,message('Sign in to register.','A jelentkezéshez jelentkezz be.'));
        const form = await helpers.readBody(request);
        if (!session.csrf || form.get('csrf') !== session.csrf) return errorPage(403,message('Your form session expired. Reload the event.','Az űrlap munkamenete lejárt. Töltsd újra az eseményt.'));
        const saved = await saveRsvp(event,session,form,en);
        if (!saved || form.get('action') === 'rsvp' && !saved.rowCount) return errorPage(409,message('Registration is unavailable.','A jelentkezés nem érhető el.'));
        helpers.redirect(response,withLang(url.pathname + '?saved=1',en),null,303);
        return true;
      }
      const result = session ? await dbQuery('SELECT active,remind FROM nexabot_network_event_rsvps WHERE event_slug=$1 AND user_id=$2',[event.slug,session.user.id]) : null;
      return show(200,detailView(event,result?.rows[0],session,en,e,url.searchParams.get('saved')==='1'),event.title,{
        description:`${event.display_name} · ${showDate(event.starts_at,en)} · ${kindLabel(event.kind,en)}${event.description ? ' · ' + event.description : ''}`
      });
    }
    if (!session) {
      helpers.redirect(response,'/login');
      return true;
    }
    const publisherId = session.user.id;
    const access = () => {
      const guild = client.guilds.cache.get(manage[1]);
      const settings = getOwnerSettings();
      if (!guild || guild.id === PROTECTED_GUILD || guild.available === false ||
          helpers.guildHiddenFromUser?.(settings,guild.id,publisherId,guild.ownerId)) return {status:404};
      if (guild.ownerId !== publisherId || helpers.ownerCanSeeGuild && isOwnerUser(publisherId) &&
          !helpers.ownerCanSeeGuild(publisherId,guild.id,settings,guild.ownerId)) return {status:403};
      return {guild};
    };
    const accessError = status => errorPage(status,status === 404
      ? message('This server is unavailable.','Ez a szerver nem érhető el.')
      : message('Only the Discord server owner may manage these events.','Az eseményeket csak a Discord-szerver tulajdonosa kezelheti.'));
    const { guild, status } = access();
    if (status) return accessError(status);
    if (request.method === 'POST') {
      const form = await helpers.readBody(request);
      if (!session.csrf || form.get('csrf') !== session.csrf) return errorPage(403,message('Your form session expired. Reload the page.','Az űrlap munkamenete lejárt. Töltsd újra az oldalt.'));
      const current = access();
      if (current.status) return accessError(current.status);
      const result = await changeEvent(client,current.guild,publisherId,form,en);
      if (result.status) return errorPage(result.status,result.label);
      helpers.redirect(response,withLang(url.pathname + '?edit=' + result.slug + '&saved=1',en),null,303);
      return true;
    }
    const edit = url.searchParams.get('edit') || '';
    if (edit && !EVENT_SLUG.test(edit)) return errorPage(404,message('Event not found.','Az esemény nem található.'));
    const currentPage = parsePage(url.searchParams.get('page'),EVENTS_PER_PAGE);
    const [list,selected] = await Promise.all([
      dbQuery(`SELECT e.*, (SELECT count(*)::integer FROM nexabot_network_event_rsvps r WHERE r.event_slug=e.slug AND r.active) AS participants
        FROM nexabot_network_events e WHERE e.guild_id=$1 AND e.publisher_id=$2 ORDER BY e.starts_at DESC,e.slug LIMIT $3 OFFSET $4`,
      [guild.id,publisherId,EVENTS_PER_PAGE+1,(currentPage-1)*EVENTS_PER_PAGE]),
      edit ? dbQuery('SELECT * FROM nexabot_network_events WHERE guild_id=$1 AND slug=$2 AND publisher_id=$3',[guild.id,edit,publisherId]) : null
    ]);
    if (!list) return errorPage(503,message('Persistent storage is unavailable.','A tartós adattárolás nem érhető el.'));
    if (edit && !selected?.rows.length) return errorPage(404,message('Event not found.','Az esemény nem található.'));
    const offset = Math.min(2_147_483_647-ATTENDEES_PER_PAGE,Math.max(0,Number.parseInt(url.searchParams.get('attendees'),10) || 0));
    const attendeeResult = edit ? await dbQuery(
      'SELECT r.user_id,r.user_name,r.created_at,r.remind FROM nexabot_network_event_rsvps r JOIN nexabot_network_events e ON e.slug=r.event_slug WHERE r.event_slug=$1 AND e.guild_id=$3 AND e.publisher_id=$4 AND r.active ORDER BY r.created_at,r.user_id LIMIT $5 OFFSET $2',
      [edit,offset,guild.id,publisherId,ATTENDEES_PER_PAGE+1]
    ) : null;
    if (edit && !attendeeResult) return errorPage(503,message('Persistent storage is unavailable.','A tartós adattárolás nem érhető el.'));
    const current = access();
    if (current.status) return accessError(current.status);
    const attendees = { people:(attendeeResult?.rows || []).slice(0,ATTENDEES_PER_PAGE), offset, more:(attendeeResult?.rows.length || 0)>ATTENDEES_PER_PAGE };
    return show(200,manageView(guild,list.rows,currentPage,selected?.rows[0],attendees,session,en,e,url.pathname,
      url.searchParams.get('saved') === '1' ? message('Event saved.','Esemény mentve.') : ''),manageTitle);
  } catch (error) {
    await recordError(error,{command:'network_events',userId:session?.user?.id,guildId:manage?.[1]}).catch(()=>null);
    return errorPage(503,message('Events are temporarily unavailable.','Az események átmenetileg nem érhetők el.'));
  }
}

async function leaseReminder(scope, token) {
  const claimed = await dbQuery(
    `WITH due AS (
       SELECT r.event_slug,r.user_id FROM nexabot_network_event_rsvps r
       JOIN nexabot_network_events e ON e.slug=r.event_slug JOIN nexabot_network_profiles p ON p.guild_id=e.guild_id
       JOIN jsonb_to_recordset($2::jsonb) AS live(guild_id text,owner_id text)
         ON live.guild_id=e.guild_id AND live.owner_id=p.publication_owner_id
       WHERE ${PUBLIC_GUARD} AND r.active AND r.remind
         AND e.starts_at>NOW() AND e.starts_at<=NOW()+INTERVAL '1 hour'
         AND r.reminded_for IS DISTINCT FROM e.starts_at
         AND (r.next_attempt_at IS NULL OR r.next_attempt_at<=NOW())
         AND (r.lease_until IS NULL OR r.lease_until<=NOW())
       ORDER BY e.starts_at,r.event_slug,r.user_id LIMIT 1 FOR UPDATE OF r SKIP LOCKED
     )
     UPDATE nexabot_network_event_rsvps r SET lease_token=$1,lease_until=NOW()+INTERVAL '3 minutes'
     FROM due WHERE r.event_slug=due.event_slug AND r.user_id=due.user_id
     RETURNING r.event_slug,r.user_id,r.language,r.attempts`,
    [token,JSON.stringify(scope)]
  );
  return claimed?.rows[0];
}

async function currentReminder(client, job, token) {
  const result = await dbQuery(
    `SELECT e.slug,e.guild_id,e.publisher_id,e.title,e.starts_at,p.display_name,r.language
     FROM nexabot_network_event_rsvps r JOIN nexabot_network_events e ON e.slug=r.event_slug
     JOIN nexabot_network_profiles p ON p.guild_id=e.guild_id
     WHERE r.event_slug=$1 AND r.user_id=$2 AND r.lease_token=$3 AND r.active AND r.remind
       AND ${PUBLIC_GUARD} AND e.starts_at>NOW() AND e.starts_at<=NOW()+INTERVAL '1 hour'
       AND r.reminded_for IS DISTINCT FROM e.starts_at`,
    [job.event_slug,job.user_id,token]
  );
  const event = result?.rows[0];
  return event && publicScope(client,[event.guild_id])[0]?.owner_id === event.publisher_id ? event : null;
}

async function reminderCycle(client) {
  const scope = publicScope(client);
  if (!scope.length) return;
  for (let count=0; count<12; count++) {
    const token = crypto.randomUUID();
    const job = await leaseReminder(scope,token);
    if (!job) break;
    try {
      const recipient = await client.users.fetch(job.user_id);
      // Re-read consent and publication after resolving the Discord recipient.
      const event = await currentReminder(client,job,token);
      if (!event) {
        await dbQuery(`UPDATE nexabot_network_event_rsvps SET lease_token=NULL,lease_until=NULL,
          next_attempt_at=NOW()+INTERVAL '5 minutes' WHERE event_slug=$1 AND user_id=$2 AND lease_token=$3`,
        [job.event_slug,job.user_id,token]);
        continue;
      }
      const en = event.language === 'en';
      const when = Math.floor(new Date(event.starts_at).getTime() / 1000);
      const root = dashboardUrl().replace(/\/dashboard$/, '');
      const title = escapeMarkdown(String(event.title).replace(/[\r\n]/g,' '));
      const path = `${root}${calendarPath}/${event.slug}?lang=${en?'en':'hu'}`;
      const nonce = 'nxe:' + crypto.createHash('sha256').update(`${event.slug}:${job.user_id}:${when}`).digest('hex').slice(0,20);
      await recipient.send({
        content: en ? `NEXA event reminder: **${title}** starts <t:${when}:F>.\n${path}`
          : `NEXA-eseményemlékeztető: **${title}** kezdése <t:${when}:F>.\n${path}`,
        allowedMentions:{parse:[]},nonce,enforceNonce:true
      });
      await dbQuery(
        `UPDATE nexabot_network_event_rsvps SET reminded_for=$4,attempts=0,next_attempt_at=NULL,
          lease_token=NULL,lease_until=NULL WHERE event_slug=$1 AND user_id=$2 AND lease_token=$3`,
        [job.event_slug,job.user_id,token,event.starts_at]
      );
    } catch (error) {
      const delay = Math.min(20,2 ** Math.min(job.attempts + 1,5));
      await dbQuery(
        `UPDATE nexabot_network_event_rsvps SET attempts=attempts+1,next_attempt_at=NOW()+($4::integer*INTERVAL '1 minute'),
           lease_token=NULL,lease_until=NULL WHERE event_slug=$1 AND user_id=$2 AND lease_token=$3`,
        [job.event_slug,job.user_id,token,delay]
      );
      if (!job.attempts) await recordError(error,{command:'network_event_reminder',userId:job.user_id}).catch(()=>null);
    }
  }
}

function startReminders(client) {
  let running = false;
  const tick = async () => {
    if (running || !client.isReady()) return;
    running = true;
    try {
      await reminderCycle(client);
    } catch (error) {
      await recordError(error,{command:'network_event_reminders'}).catch(()=>null);
    } finally { running = false; }
  };
  const timer = setInterval(tick,60_000);
  timer.unref();
  void tick();
  return { stop:()=>clearInterval(timer), tick };
}

module.exports = {
  SCHEMA, schema:SCHEMA, route, startReminders, publicEventTarget, upcomingForDiscover
};
