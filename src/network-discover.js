const { randomBytes } = require('node:crypto');
const { dbQuery, getOwnerSettings, dashboardUrl, getGuildConfig, moduleEnabled } = require('./config');
const { recordAudit } = require('./telemetry');

const PROTECTED_GUILD_ID = '1461695326409719966';
const PROFILE_PAGE_SIZE = 24;
const MAX_CAMPAIGNS = 30;
const PROFILE_SLUG = '[a-z0-9][a-z0-9-]{0,80}';
const SHARE_CODE = '[a-f0-9]{16}';
const CATEGORY_OPTIONS = [
  ['gaming', 'Gaming', 'Játék'],
  ['roleplay', 'Roleplay', 'Szerepjáték'],
  ['esports', 'Esports', 'E-sport'],
  ['social', 'Social', 'Közösségi'],
  ['creator', 'Creators', 'Alkotók'],
  ['learning', 'Learning', 'Tanulás'],
  ['other', 'Other', 'Egyéb']
];
const LANGUAGE_OPTIONS = [
  ['hu', 'Hungarian', 'Magyar'],
  ['en', 'English', 'Angol'],
  ['multi', 'Multilingual', 'Többnyelvű'],
  ['other', 'Other', 'Egyéb']
];
const TYPE_OPTIONS = [
  ['community', 'Community', 'Közösség'],
  ['server', 'Game server', 'Játékszerver'],
  ['team', 'Team', 'Csapat'],
  ['organization', 'Organization', 'Szervezet'],
  ['other', 'Other', 'Egyéb']
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_home_servers (
  guild_id TEXT PRIMARY KEY,
  invite_code TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexabot_network_profiles (
  guild_id TEXT PRIMARY KEY,
  publication_owner_id TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  profile_game TEXT NOT NULL DEFAULT '',
  profile_category TEXT NOT NULL DEFAULT '',
  profile_language TEXT NOT NULL DEFAULT '',
  profile_type TEXT NOT NULL DEFAULT '',
  profile_rules TEXT NOT NULL DEFAULT '',
  profile_tags TEXT[] NOT NULL DEFAULT '{}',
  public_modules TEXT[] NOT NULL DEFAULT '{}',
  cover_url TEXT NOT NULL DEFAULT '',
  invite_url TEXT NOT NULL DEFAULT '',
  show_icon BOOLEAN NOT NULL DEFAULT FALSE,
  show_member_count BOOLEAN NOT NULL DEFAULT FALSE,
  views BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_network_profiles_public
  ON nexabot_network_profiles (display_name, slug) WHERE published;
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_network_profile_short_code
  ON nexabot_network_profiles (RIGHT(slug, 12));

CREATE TABLE IF NOT EXISTS nexabot_network_campaigns (
  code TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES nexabot_network_profiles (guild_id),
  publication_owner_id TEXT NOT NULL,
  event_slug TEXT,
  label TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  views BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_network_campaigns_guild
  ON nexabot_network_campaigns (guild_id, created_at DESC);
`;

const SCOPED_STYLE = `<style>
.network-discover{display:grid;gap:15px;max-width:1180px;margin:0 auto;width:100%;min-width:0}
.network-discover :is(h1,h2,h3,p){overflow-wrap:anywhere}
.network-discover h1{font-size:clamp(29px,5vw,47px);letter-spacing:-.04em;margin:0}
.network-discover h2{font-size:clamp(19px,3vw,26px);margin:0 0 8px}
.network-discover h3{margin:0;font-size:16px}
.network-discover p{margin:0;line-height:1.55}
.network-discover .discover-intro,.network-discover .discover-panel{min-width:0;border:1px solid #334463;border-radius:15px;background:#141e34;padding:clamp(13px,3vw,23px)}
.network-discover .discover-intro{display:grid;gap:10px;background:radial-gradient(ellipse at 98% 0%,#4c468a66,transparent 58%),linear-gradient(125deg,#162641,#111a2f)}
.network-discover .discover-intro p{max-width:66ch}
.network-discover .discover-filters,.network-discover .discover-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:end}
.network-discover .discover-filters label,.network-discover .discover-fields label{min-width:0;margin:0}
.network-discover label:not(.discover-confirm){display:grid;gap:5px}
.network-discover input,.network-discover select,.network-discover textarea{width:100%;min-width:0}
.network-discover input[type=checkbox]{width:auto;margin:0}
.network-discover .discover-filters{grid-template-columns:minmax(0,1fr) auto}
.network-discover .discover-filters .discover-actions{margin-top:0}
.network-discover .discover-advanced{grid-column:1/-1;border-top:1px solid #334463;padding-top:8px;min-width:0}
.network-discover .discover-advanced summary{width:fit-content;padding:6px 0;cursor:pointer;color:#c5d3f0}
.network-discover .discover-advanced .discover-fields{margin-top:8px;grid-template-columns:repeat(3,minmax(0,1fr))}
.network-discover .discover-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px}
.network-discover .discover-actions :is(a,button){min-height:44px}
.network-discover .discover-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.network-discover .discover-card{display:flex;flex-direction:column;justify-content:space-between;gap:10px}
.network-discover .discover-identity{display:flex;align-items:center;gap:9px;min-width:0}
.network-discover .discover-identity img{width:40px;height:40px;border-radius:10px;object-fit:cover;flex:none}
.network-discover .discover-profile-copy{white-space:pre-wrap}
.network-discover .discover-cover{display:block;width:100%;height:auto;max-height:270px;aspect-ratio:3/1;object-fit:cover;border-radius:11px}
.network-discover .discover-card .discover-cover{max-height:105px}
.network-discover .discover-tags{list-style:none;padding:0;margin:0;display:flex;gap:5px;flex-wrap:wrap}
.network-discover .discover-tags li{font-size:12px;padding:4px 7px;border:1px solid #465981;border-radius:7px;background:#1d2947;overflow-wrap:anywhere;max-width:100%}
.network-discover .discover-tabelless{display:grid;gap:7px}
.network-discover .discover-tabelless details{border:1px solid #3b4b6c;border-radius:10px;padding:10px}
.network-discover .discover-tabelless summary{cursor:pointer;overflow-wrap:anywhere}
.network-discover .discover-confirm{display:flex;align-items:flex-start;gap:8px;margin:6px 0}
.network-discover .discover-confirm input{flex:none}
.network-discover .discover-span{grid-column:1/-1}
.network-discover .discover-url{padding:7px 9px;border:1px solid #455579;border-radius:8px;overflow-wrap:anywhere}
.network-discover .discover-section{display:grid;gap:10px}
@media(max-width:940px){.network-discover .discover-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:650px){.network-discover .discover-grid,.network-discover .discover-fields,.network-discover .discover-advanced .discover-fields{grid-template-columns:minmax(0,1fr)}}
</style>`;

function publicGuildAllowed(client, guildId) {
  const guild = client?.guilds?.cache?.get(guildId);
  return Boolean(guild && guild.available !== false && guildId !== PROTECTED_GUILD_ID
    && !(getOwnerSettings().hiddenGuilds || []).includes(guildId));
}

async function database(sql, values) {
  const result = await dbQuery(sql, values);
  if (!result) throw new Error('network_discover_storage_unavailable');
  return result;
}

async function publicListing(client, guildId) {
  if (!publicGuildAllowed(client, guildId)) return null;
  const guild = client.guilds.cache.get(guildId);
  const { rows } = await database(
    'SELECT * FROM nexabot_network_profiles WHERE guild_id = $1 AND publication_owner_id = $2 AND published',
    [guildId, guild.ownerId]
  );
  return rows[0] || null;
}

function formText(value, limit) {
  return String(value || '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, limit);
}

function choose(options, value) {
  return options.some(([key]) => key === value) ? value : '';
}

function selectedLabel(options, value, hu) {
  const entry = options.find(([key]) => key === value);
  return entry?.[hu ? 2 : 1] || '';
}

function optionList(options, value, hu, emptyLabel) {
  return `<option value="">${emptyLabel}</option>` + options.map(([key, enLabel, huLabel]) =>
    `<option value="${key}"${key === value ? ' selected' : ''}>${hu ? huLabel : enLabel}</option>`).join('');
}

function localizedPath(path, language) {
  return `${path}?lang=${language}`;
}

function slugFor(name) {
  const base = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/g, '');
  return `${base || 'server'}-${randomBytes(6).toString('hex')}`;
}

function inviteCode(value) {
  return /^(?:https:\/\/)?(?:discord\.gg\/|discord\.com\/invite\/)([A-Za-z0-9-]{2,100})\/?$/.exec(value)?.[1] || '';
}

function imageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname)
      || url.username || url.password || url.port || url.hash
      || !/^\/(?:attachments|banners|icons)\//.test(url.pathname)
      || !/\.(?:png|jpe?g|webp|gif)$/i.test(url.pathname)) return '';
    return url.href;
  } catch {
    return '';
  }
}

function coverMarkup(listing, esc) {
  const cover = imageUrl(listing.cover_url);
  return cover ? `<img class="discover-cover" src="${esc(cover)}" alt="" width="780" height="260" loading="lazy" decoding="async">` : '';
}

function shareMetadata(html, metadata, esc) {
  const root = dashboardUrl().replace(/\/dashboard\/?$/, '');
  const absolute = (value) => new URL(value, root).href;
  const title = formText(metadata.title, 100);
  const description = formText(metadata.description, 250);
  const url = absolute(metadata.path);
  const image = absolute(metadata.image || '/assets/nexa-start-mark.webp');
  const label = metadata.language === 'hu' ? 'hu_HU' : 'en_GB';
  const properties = [
    ['og:type','website'], ['og:site_name','NEXA'], ['og:title',title],
    ['og:description',description], ['og:url',url], ['og:image',image], ['og:locale',label]
  ].map(([key, value]) => `<meta property="${key}" content="${esc(value)}">`).join('');
  const twitter = [
    ['twitter:card','summary_large_image'], ['twitter:title',title],
    ['twitter:description',description], ['twitter:image',image]
  ].map(([key, value]) => `<meta name="${key}" content="${esc(value)}">`).join('');
  const canonical = `<link rel="canonical" href="${esc(url)}">`;
  return html.replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${esc(description)}">`)
    .replace('</head>', () => properties + twitter + canonical + '</head>');
}

function isMeasuredRequest(request) {
  const purpose = `${request.headers?.purpose || ''} ${request.headers?.['sec-purpose'] || ''}`;
  return !/prefetch|prerender|preview/i.test(purpose)
    && !/bot|spider|crawler|preview/i.test(String(request.headers?.['user-agent'] || ''));
}

function dateLabel(value, language) {
  return new Intl.DateTimeFormat(language === 'hu' ? 'hu-HU' : 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Budapest'
  }).format(new Date(value));
}

function iconMarkup(client, listing, esc) {
  const guild = client.guilds.cache.get(listing.guild_id);
  if (!listing.show_icon || !guild?.icon) return '';
  const src = `/discover/server/${listing.slug}/icon`;
  return `<img alt="" src="${esc(src)}" width="40" height="40" loading="lazy" decoding="async">`;
}

function configuredPublicModules(guild, t) {
  const config = getGuildConfig(guild.id);
  const channelExists = id => Boolean(id && guild.channels.cache.has(id));
  const roleExists = id => Boolean(id && guild.roles.cache.has(id));
  const tickets = [...(config.tickets?.panelChannelIds || []), config.channels.ticketPanel];
  return [
    ['tickets', t('Support tickets', 'Ticket alapú segítségkérés'), moduleEnabled(guild.id, 'tickets')
      && tickets.some(channelExists) && channelExists(config.channels.ticketCategory)],
    ['welcome', t('Welcome messages', 'Üdvözlőüzenetek'), moduleEnabled(guild.id, 'welcome') && channelExists(config.channels.welcome)],
    ['auto-roles', t('Automatic roles', 'Automatikus rangok'), moduleEnabled(guild.id, 'welcome')
      && [config.roles.human, config.roles.bot, config.roles.auto].some(roleExists)],
    ['verification', t('Member verification', 'Tagellenőrzés'), moduleEnabled(guild.id, 'verification')
      && channelExists(config.channels.verification) && roleExists(config.roles.verified)],
    ['levels', t('Experience and levels', 'Tapasztalati pontok és szintek'), moduleEnabled(guild.id, 'levels')],
    ['suggestions', t('Community suggestions', 'Közösségi ötletek'), moduleEnabled(guild.id, 'suggestions') && channelExists(config.channels.suggestions)],
    ['temp-voice', t('Temporary voice channels', 'Ideiglenes hangcsatornák'), moduleEnabled(guild.id, 'tempVoice') && channelExists(config.channels.tempVoiceLobby)]
  ].filter(([, , active]) => active);
}

function moduleBadges(guild, listing, context) {
  const { esc, t } = context;
  const allowed = listing.public_modules || [];
  if (!guild || !allowed.length) return '';
  const badges = configuredPublicModules(guild, t).filter(([key]) => allowed.includes(key));
  return badges.length ? `<section class="discover-panel discover-section">
    <h2>${t('Enabled NEXA features', 'Aktív NEXA-funkciók')}</h2>
    <ul class="discover-tags">${badges.map(([, label]) => `<li>${esc(label)}</li>`).join('')}</ul>
  </section>` : '';
}

function profileTags(client, listing, context) {
  const { hu, t, esc } = context;
  const tags = [
    listing.profile_game,
    selectedLabel(CATEGORY_OPTIONS, listing.profile_category, hu),
    selectedLabel(LANGUAGE_OPTIONS, listing.profile_language, hu),
    selectedLabel(TYPE_OPTIONS, listing.profile_type, hu),
    ...(listing.profile_tags || [])
  ];
  const guild = client.guilds.cache.get(listing.guild_id);
  if (listing.show_member_count && Number.isInteger(guild?.memberCount)) {
    const count = guild.memberCount.toLocaleString(hu ? 'hu-HU' : 'en-GB');
    tags.push(`${count} ${t('members', 'tag')}`);
  }
  return `<ul class="discover-tags">${tags.filter(Boolean).map(tag => `<li>${esc(tag)}</li>`).join('')}</ul>`;
}

async function findListings(client, filters, page = null) {
  const identities = [...client.guilds.cache.values()]
    .filter(guild => publicGuildAllowed(client, guild.id))
    .map(guild => ({ guild_id: guild.id, owner_id: guild.ownerId }));
  if (!identities.length) return [];
  const { rows } = await database(`
    SELECT p.* FROM nexabot_network_profiles p
    JOIN jsonb_to_recordset($1::jsonb) AS live(guild_id TEXT, owner_id TEXT)
      ON live.guild_id = p.guild_id AND live.owner_id = p.publication_owner_id
    WHERE p.published
      AND ($2 = '' OR STRPOS(LOWER(p.display_name || ' ' || p.description || ' ' || ARRAY_TO_STRING(p.profile_tags, ' ')), LOWER($2)) > 0)
      AND ($3 = '' OR STRPOS(LOWER(p.profile_game), LOWER($3)) > 0)
      AND ($4 = '' OR p.profile_category = $4)
      AND ($5 = '' OR p.profile_language = $5)
      AND ($6 = '' OR p.profile_type = $6)
      AND (NOT $7::boolean AND $8 = '' OR EXISTS (
        SELECT 1 FROM nexabot_network_events e
        WHERE e.guild_id = p.guild_id AND e.publisher_id = p.publication_owner_id
          AND e.published AND e.starts_at > NOW()
          AND ($8 = '' OR STRPOS(LOWER(e.title), LOWER($8)) > 0)
      ))
    ORDER BY LOWER(p.display_name), p.slug
    LIMIT $9 OFFSET $10
  `, [JSON.stringify(identities), filters.q, filters.game, filters.category, filters.language,
    filters.type, Boolean(filters.upcoming), filters.event, page === null ? null : PROFILE_PAGE_SIZE + 1,
    page === null ? 0 : (page - 1) * PROFILE_PAGE_SIZE]);
  return rows;
}

function readFilters(params) {
  return {
    q: formText(params.get('q'), 80),
    game: formText(params.get('game'), 80),
    category: choose(CATEGORY_OPTIONS, params.get('category')),
    language: choose(LANGUAGE_OPTIONS, params.get('language')),
    type: choose(TYPE_OPTIONS, params.get('type')),
    event: formText(params.get('event'), 80),
    upcoming: params.get('upcoming') === '1' ? '1' : ''
  };
}

function discoverPageHref(filters, language, page) {
  const params = new URLSearchParams({ lang: language });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  if (page > 1) params.set('page', String(page));
  return `/discover?${params}`;
}

async function directoryPage(client, url, context) {
  const { hu, t, esc, language } = context;
  const filters = readFilters(url.searchParams);
  const page = Math.max(1, Math.min(1000, Number.parseInt(url.searchParams.get('page'), 10) || 1));
  const rows = await findListings(client, filters, page);
  const listings = rows.slice(0, PROFILE_PAGE_SIZE);
  const hasFilters = Object.values(filters).some(Boolean);
  const eventGuildIds = hasFilters
    ? (await findListings(client, filters)).map(listing => listing.guild_id)
    : undefined;
  const advancedActive = Object.entries(filters).some(([key, value]) => key !== 'q' && value);
  const events = await require('./network-events').upcomingForDiscover(client, { guildIds: eventGuildIds, query: filters.event, limit: 6 });
  const resultCards = listings.map(listing => `<article class="discover-panel discover-card">
    ${coverMarkup(listing, esc)}
    <div class="discover-identity">${iconMarkup(client, listing, esc)}<h3><a href="${localizedPath(`/discover/server/${listing.slug}`, language)}">${esc(listing.display_name)}</a></h3></div>
    ${listing.description ? `<p>${esc(listing.description.slice(0, 170))}${listing.description.length > 170 ? '…' : ''}</p>` : ''}
    ${profileTags(client, listing, context)}
    ${publicInvite(listing) ? `<div class="discover-actions"><a class="btn secondary" href="${localizedPath(`/discover/server/${listing.slug}/join`, language)}">${t('Join on Discord', 'Csatlakozás Discordon')}</a></div>` : ''}
  </article>`).join('');
  const eventCards = events.map(event => `<article class="discover-panel discover-card">
    <h3><a href="${localizedPath(`/network/events/${event.slug}`, language)}">${esc(event.title)}</a></h3>
    <p class="muted"><time datetime="${esc(new Date(event.starts_at).toISOString())}">${esc(dateLabel(event.starts_at, language))}</time></p>
  </article>`).join('');
  return `<header class="discover-intro"><h1>NEXA Discover</h1><p>${t('Find Discord communities that choose to publish a profile, and browse their upcoming events.', 'Fedezd fel a nyilvános profilt közzétevő Discord-közösségeket és közelgő eseményeiket.')}</p></header>
  <form class="discover-filters discover-panel" action="/discover">
    <input type="hidden" name="lang" value="${language}">
    <label>${t('Server name or description', 'Szerver neve vagy leírása')}<input type="search" name="q" maxlength="80" value="${esc(filters.q)}"></label>
    <div class="discover-actions"><button class="btn primary" type="submit">${t('Search', 'Keresés')}</button></div>
    <details class="discover-advanced"${advancedActive ? ' open' : ''}>
      <summary>${t('More filters', 'További szűrők')}</summary>
      <div class="discover-fields">
        <label>${t('Game', 'Játék')}<input type="search" name="game" maxlength="80" value="${esc(filters.game)}"></label>
        <label>${t('Category', 'Kategória')}<select name="category">${optionList(CATEGORY_OPTIONS, filters.category, hu, t('All categories', 'Minden kategória'))}</select></label>
        <label>${t('Community language', 'Közösség nyelve')}<select name="language">${optionList(LANGUAGE_OPTIONS, filters.language, hu, t('All languages', 'Minden nyelv'))}</select></label>
        <label>${t('Profile type', 'Profil típusa')}<select name="type">${optionList(TYPE_OPTIONS, filters.type, hu, t('All types', 'Minden típus'))}</select></label>
        <label>${t('Upcoming event name', 'Közelgő esemény neve')}<input type="search" name="event" maxlength="80" value="${esc(filters.event)}"></label>
        <label class="discover-confirm"><input type="checkbox" name="upcoming" value="1"${filters.upcoming ? ' checked' : ''}>${t('Only communities with upcoming events', 'Csak közelgő eseményt hirdető közösségek')}</label>
        <div class="discover-actions discover-span"><button class="btn primary" type="submit">${t('Apply filters', 'Szűrők alkalmazása')}</button></div>
      </div>
    </details>
    ${hasFilters ? `<a class="discover-span" href="${localizedPath('/discover', language)}">${t('Clear filters', 'Szűrők törlése')}</a>` : ''}
  </form>
  <section class="discover-section"><h2>${t('Community profiles', 'Közösségi profilok')}</h2>${resultCards ? `<div class="discover-grid">${resultCards}</div>` : `<p class="muted">${hasFilters ? t('No public profiles match these filters.', 'Egyetlen nyilvános profil sem felel meg a szűrőknek.') : t('No communities have published a profile yet.', 'Még nincs közzétett közösségi profil.')}</p>`}
    ${page > 1 || rows.length > PROFILE_PAGE_SIZE ? `<nav class="discover-actions" aria-label="${t('Profile pages', 'Profiloldalak')}">
      ${page > 1 ? `<a class="btn secondary" href="${esc(discoverPageHref(filters, language, page - 1))}">${t('Previous', 'Előző')}</a>` : ''}
      ${rows.length > PROFILE_PAGE_SIZE ? `<a class="btn secondary" href="${esc(discoverPageHref(filters, language, page + 1))}">${t('Next', 'Következő')}</a>` : ''}
    </nav>` : ''}
  </section>
  <section class="discover-section"><h2>${t('Upcoming events', 'Közelgő események')}</h2>
    ${eventCards ? `<div class="discover-grid">${eventCards}</div>` : `<p class="muted">${t('No upcoming public events match these filters.', 'A szűrőknek megfelelő nyilvános esemény jelenleg nincs.')}</p>`}
    <a href="${localizedPath('/network/events', language)}">${t('Open the events calendar', 'Eseménynaptár megnyitása')}</a>
  </section>`;
}

function profileSharePath(listing) {
  return `/p/${listing.slug.slice(-12)}`;
}

function profilePage(client, listing, events, context) {
  const { esc, t, language } = context;
  const shortLink = `${dashboardUrl().replace(/\/dashboard\/?$/, '')}${profileSharePath(listing)}`;
  const upcoming = events.map(event => `<article class="discover-panel discover-card">
    <h3><a href="${localizedPath(`/network/events/${event.slug}`, language)}">${esc(event.title)}</a></h3>
    <p class="muted"><time datetime="${esc(new Date(event.starts_at).toISOString())}">${esc(dateLabel(event.starts_at, language))}</time></p>
  </article>`).join('');
  return `<header class="discover-intro">
    ${coverMarkup(listing, esc)}
    <div class="discover-identity">${iconMarkup(client, listing, esc)}<h1>${esc(listing.display_name)}</h1></div>
    ${profileTags(client, listing, context)}
    ${listing.description ? `<p class="discover-profile-copy">${esc(listing.description)}</p>` : ''}
    <div class="discover-actions"><a class="btn secondary" href="${localizedPath('/discover', language)}">${t('Back to Discover', 'Vissza a felfedezéshez')}</a>
      ${inviteCode(listing.invite_url) ? `<a class="btn primary" href="${localizedPath(`/discover/server/${listing.slug}/join`, language)}">${t('Join on Discord', 'Csatlakozás Discordon')}</a>` : ''}
    </div>
    <p class="discover-url">${t('Share this community', 'Közösség megosztása')} · <a href="${esc(shortLink)}">${esc(shortLink)}</a></p>
  </header>
  ${moduleBadges(client.guilds.cache.get(listing.guild_id), listing, context)}
  ${listing.profile_rules ? `<section class="discover-panel"><h2>${t('Community rules', 'Közösségi szabályok')}</h2><p class="discover-profile-copy">${esc(listing.profile_rules)}</p></section>` : ''}
  ${upcoming ? `<section class="discover-section"><h2>${t('Upcoming community events', 'A közösség közelgő eseményei')}</h2><div class="discover-grid">${upcoming}</div></section>` : ''}
  <a href="${localizedPath('/network/events', language)}">${t('Browse all upcoming events', 'Az összes közelgő esemény')}</a>`;
}

function formCsrf(session, esc) {
  return `<input type="hidden" name="csrf" value="${esc(session.csrf)}">`;
}

function profileEditor(listing, guild, session, context, campaignContent) {
  const { esc, t, hu, language } = context;
  const path = `/dashboard/guild/${guild.id}/discover`;
  const displayName = listing?.display_name || guild.name;
  const choices = configuredPublicModules(guild, t);
  const publicModules = (listing?.public_modules || []);
  return `<header class="discover-intro"><h1>${t('Public server profile', 'Nyilvános szerverprofil')}</h1><p>${esc(guild.name)}</p>
    <div class="discover-actions"><a class="btn secondary" href="/dashboard/guild/${guild.id}/control">${t('Back to settings', 'Vissza a beállításokhoz')}</a>
      <a href="/dashboard/guild/${guild.id}/network/events">${t('Manage events', 'Események kezelése')}</a></div>
  </header>
  <section class="discover-panel discover-section"><h2>${listing?.published ? t('Published', 'Közzétéve') : t('Private draft', 'Privát piszkozat')}</h2>
    <p class="muted">${t('Publishing makes the fields below visible on the web. The server icon and current member count are optional.', 'Közzétételkor az alábbi mezők az interneten is láthatók lesznek. A szerverikon és az aktuális taglétszám megjelenítése választható.')}</p>
    ${listing?.published ? `<div class="discover-actions"><a href="${localizedPath(`/discover/server/${listing.slug}`, language)}">${t('Open public profile', 'Nyilvános profil megnyitása')}</a>
      <form method="post" action="${path}">${formCsrf(session, esc)}<button class="btn secondary" name="intent" value="unpublish" type="submit">${t('Unpublish', 'Közzététel visszavonása')}</button></form></div>` : ''}
    <form method="post" action="${path}" class="discover-fields">
      ${formCsrf(session, esc)}
      <label>${t('Public name', 'Nyilvános név')}<input name="display_name" maxlength="80" required value="${esc(displayName)}"></label>
      <label>${t('Game (optional)', 'Játék (opcionális)')}<input name="game" maxlength="80" value="${esc(listing?.profile_game || '')}"></label>
      <label>${t('Category', 'Kategória')}<select name="category">${optionList(CATEGORY_OPTIONS, listing?.profile_category, hu, t('Do not show', 'Elrejtés'))}</select></label>
      <label>${t('Community language', 'Közösség nyelve')}<select name="language">${optionList(LANGUAGE_OPTIONS, listing?.profile_language, hu, t('Do not show', 'Elrejtés'))}</select></label>
      <label>${t('Profile type', 'Profil típusa')}<select name="type">${optionList(TYPE_OPTIONS, listing?.profile_type, hu, t('Do not show', 'Elrejtés'))}</select></label>
      <label>${t('Public Discord invite (optional)', 'Nyilvános Discord-meghívó (opcionális)')}<input name="invite_url" maxlength="130" inputmode="url" value="${esc(listing?.invite_url || '')}" placeholder="https://discord.gg/…"></label>
      <label>${t('Public cover image (Discord CDN URL)', 'Nyilvános borítókép (Discord CDN-link)')}<input name="cover_url" maxlength="600" inputmode="url" value="${esc(listing?.cover_url || '')}" placeholder="https://cdn.discordapp.com/…"></label>
      <label>${t('Tags (up to 6, comma-separated)', 'Címkék (legfeljebb 6, vesszővel elválasztva)')}<input name="tags" maxlength="180" value="${esc((listing?.profile_tags || []).join(', '))}"></label>
      <label class="discover-span">${t('Public description (optional)', 'Nyilvános leírás (opcionális)')}<textarea name="description" rows="4" maxlength="600">${esc(listing?.description || '')}</textarea></label>
      <label class="discover-span">${t('Public community rules (optional)', 'Nyilvános közösségi szabályok (opcionális)')}<textarea name="rules" rows="4" maxlength="600">${esc(listing?.profile_rules || '')}</textarea></label>
      <label class="discover-confirm"><input type="checkbox" name="show_icon"${listing?.show_icon ? ' checked' : ''}>${t('Show server icon', 'Szerverikon megjelenítése')}</label>
      <label class="discover-confirm"><input type="checkbox" name="show_member_count"${listing?.show_member_count ? ' checked' : ''}>${t('Show member count', 'Taglétszám megjelenítése')}</label>
      ${choices.length ? `<fieldset class="discover-span"><legend>${t('Publish selected, active NEXA features', 'Kiválasztott, aktív NEXA-funkciók közzététele')}</legend>
        ${choices.map(([key, label]) => `<label class="discover-confirm"><input type="checkbox" name="public_modules" value="${key}"${publicModules.includes(key) ? ' checked' : ''}>${esc(label)}</label>`).join('')}
      </fieldset>` : ''}
      <label class="discover-confirm discover-span"><input type="checkbox" name="publish_confirm">${t('I want to publish this profile and its selected details.', 'Közzéteszem a profilt és a kiválasztott adatokat.')}</label>
      <div class="discover-actions discover-span">
        <button class="btn primary" name="intent" value="publish" type="submit">${t('Publish profile', 'Profil közzététele')}</button>
        <button class="btn secondary" name="intent" value="draft" type="submit">${t('Save as private draft', 'Mentés privát piszkozatként')}</button>
      </div>
    </form>
  </section>
  ${campaignContent}`;
}

function campaignEditor(client, listing, guild, session, context, campaigns, events) {
  const { esc, t, language } = context;
  const path = `/dashboard/guild/${guild.id}/discover#campaigns`;
  const campaignDomains = dashboardUrl().replace(/\/dashboard\/?$/, '');
  const targetOptions = (selected = '') => {
    const eventOptions = events.map(event =>
      `<option value="${esc(event.slug)}"${event.slug === selected ? ' selected' : ''}>${esc(event.title)}</option>`).join('');
    const staleOption = selected && !events.some(event => event.slug === selected)
      ? `<option selected value="${esc(selected)}">${t('Existing event (currently unavailable)', 'Korábbi esemény (jelenleg nem elérhető)')}</option>` : '';
    return `<option value="">${t('Server profile', 'Szerverprofil')}</option>${eventOptions}${staleOption}`;
  };
  const existing = campaigns.map(campaign => {
    const url = `${campaignDomains}/s/${campaign.code}`;
    return `<details class="discover-section"><summary><strong>${esc(campaign.label)}</strong> · ${campaign.active ? t('Active', 'Aktív') : t('Stopped', 'Leállítva')} · ${esc(campaign.views)} ${t('views', 'megtekintés')} · ${esc(campaign.clicks)} ${t('clicks', 'kattintás')}</summary>
      <p class="discover-url">${campaign.active ? `<a href="${localizedPath(`/s/${campaign.code}`, language)}">${esc(url)}</a>` : esc(url)}</p>
      <form method="post" action="${path}" class="discover-fields">${formCsrf(session, esc)}<input type="hidden" name="code" value="${esc(campaign.code)}">
        <label>${t('Private campaign name', 'Kampány belső neve')}<input name="label" maxlength="80" required value="${esc(campaign.label)}"></label>
        <label>${t('Destination', 'Céloldal')}<select name="event_slug">${targetOptions(campaign.event_slug || '')}</select></label>
        <label class="discover-confirm"><input type="checkbox" name="active"${campaign.active ? ' checked' : ''}>${t('Keep link active', 'Aktív megosztási link')}</label>
        <div class="discover-actions"><button class="btn secondary" name="intent" value="campaign_edit" type="submit">${t('Save campaign', 'Kampány mentése')}</button>
          ${campaign.active ? `<button class="btn secondary" name="intent" value="campaign_stop" formnovalidate type="submit">${t('Stop link', 'Link leállítása')}</button>` : ''}
        </div>
      </form>
    </details>`;
  }).join('');

  return `<section class="discover-panel discover-section" id="campaigns"><h2>${t('Share campaigns', 'Megosztási kampányok')}</h2>
    ${listing ? `<p class="muted">${t('Profile totals', 'Profil összesítése')} · ${esc(listing.views)} ${t('views', 'megtekintés')} · ${esc(listing.clicks)} ${t('Discord joins clicked', 'kattintás a Discord-csatlakozásra')}</p>` : ''}
    <p class="muted">${t('Each short link measures visits to its landing page and clicks on its destination button. Links work while the profile and destination are public.', 'Minden rövid link méri a megosztási oldal látogatásait és a céloldal gombjára leadott kattintásokat. A linkek addig működnek, amíg a profil és a céloldal nyilvános.')}</p>
    ${existing ? `<div class="discover-tabular discover-section">${existing}</div>` : ''}
    ${publicGuildAllowed(client, guild.id) && listing?.published && campaigns.length < MAX_CAMPAIGNS ? `<form method="post" action="${path}" class="discover-fields">
      ${formCsrf(session, esc)}<input type="hidden" name="code" value="${randomBytes(8).toString('hex')}">
      <label>${t('Private campaign name', 'Kampány belső neve')}<input name="label" maxlength="80" required></label>
      <label>${t('Destination', 'Céloldal')}<select name="event_slug">${targetOptions()}</select></label>
      <div class="discover-actions discover-span"><button class="btn primary" name="intent" value="campaign_create" type="submit">${t('Create short link', 'Rövid link létrehozása')}</button></div>
    </form>` : `<p class="muted">${campaigns.length >= MAX_CAMPAIGNS ? t('This server has reached its campaign limit.', 'Ez a szerver elérte a kampánylimitet.') : t('Publish the profile to create short links.', 'A rövid linkekhez tedd közzé a profilt.')}</p>`}
  </section>`;
}

class DiscoverInputError extends Error {}

async function saveProfile(client, guild, form, publish, context) {
  const { t } = context;
  const name = formText(form.get('display_name'), 80);
  const description = formText(form.get('description'), 600);
  const game = formText(form.get('game'), 80);
  const category = choose(CATEGORY_OPTIONS, form.get('category'));
  const language = choose(LANGUAGE_OPTIONS, form.get('language'));
  const type = choose(TYPE_OPTIONS, form.get('type'));
  const chosenModules = form.getAll('public_modules');
  const publicModules = configuredPublicModules(guild, t).map(([key]) => key).filter(key => chosenModules.includes(key));
  const rules = formText(form.get('rules'), 600);
  const tags = [...new Set(formText(form.get('tags'), 180).split(',').map(tag => formText(tag, 24)).filter(Boolean))].slice(0, 6);
  const cover = formText(form.get('cover_url'), 600);
  const coverUrl = imageUrl(cover);
  const invite = formText(form.get('invite_url'), 130);
  const code = inviteCode(invite);
  if (!name) throw new DiscoverInputError(t('Enter a profile name.', 'Adj meg egy profilnevet.'));
  if (cover && !coverUrl) throw new DiscoverInputError(t('Use an HTTPS image link from the Discord CDN.', 'Használj HTTPS képmeghivatkozást a Discord CDN-ről.'));
  if (invite && !code) throw new DiscoverInputError(t('Enter a valid Discord invite URL.', 'Adj meg érvényes Discord-meghívólinket.'));
  if (publish && !form.has('publish_confirm')) throw new DiscoverInputError(t('Confirm that the profile can be public.', 'Erősítsd meg a profil közzétételét.'));
  if (publish && code) {
    const checkedInvite = await client.fetchInvite(code).catch(() => null);
    if (checkedInvite?.guild?.id !== guild.id) {
      throw new DiscoverInputError(t('This invite must be active and point to this server.', 'A meghívónak működnie kell, és erre a szerverre kell mutatnia.'));
    }
  }
  await database(`
    INSERT INTO nexabot_network_profiles
      (guild_id, publication_owner_id, slug, published, display_name, description, profile_game,
       profile_category, profile_language, profile_type, profile_rules, profile_tags, public_modules, cover_url, invite_url, show_icon, show_member_count)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
    ON CONFLICT (guild_id) DO UPDATE SET
      slug = CASE WHEN nexabot_network_profiles.publication_owner_id = EXCLUDED.publication_owner_id THEN nexabot_network_profiles.slug ELSE EXCLUDED.slug END,
      views = CASE WHEN nexabot_network_profiles.publication_owner_id = EXCLUDED.publication_owner_id THEN nexabot_network_profiles.views ELSE 0 END,
      clicks = CASE WHEN nexabot_network_profiles.publication_owner_id = EXCLUDED.publication_owner_id THEN nexabot_network_profiles.clicks ELSE 0 END,
      publication_owner_id = EXCLUDED.publication_owner_id, published = EXCLUDED.published,
      display_name = EXCLUDED.display_name, description = EXCLUDED.description, profile_game = EXCLUDED.profile_game,
      profile_category = EXCLUDED.profile_category, profile_language = EXCLUDED.profile_language, profile_type = EXCLUDED.profile_type,
      profile_rules = EXCLUDED.profile_rules, profile_tags = EXCLUDED.profile_tags, public_modules = EXCLUDED.public_modules,
      cover_url = EXCLUDED.cover_url,
      invite_url = EXCLUDED.invite_url, show_icon = EXCLUDED.show_icon, show_member_count = EXCLUDED.show_member_count,
      updated_at = NOW()
  `, [guild.id, guild.ownerId, slugFor(name), publish, name, description, game, category, language, type, rules, tags, publicModules, coverUrl,
    code ? `https://discord.gg/${code}` : '', form.has('show_icon'), form.has('show_member_count')]);
}

async function saveCampaign(client, guild, form, intent, context) {
  const { t } = context;
  const code = String(form.get('code') || '');
  if (!new RegExp(`^${SHARE_CODE}$`).test(code)) throw new DiscoverInputError(t('The campaign link is invalid.', 'A kampánylink érvénytelen.'));
  if (intent === 'campaign_stop') {
    await database('UPDATE nexabot_network_campaigns SET active = FALSE, updated_at = NOW() WHERE code = $1 AND guild_id = $2 AND publication_owner_id = $3', [code, guild.id, guild.ownerId]);
    return;
  }
  const label = formText(form.get('label'), 80);
  const eventSlug = formText(form.get('event_slug'), 81) || null;
  const active = intent === 'campaign_create' || form.has('active');
  if (!label) throw new DiscoverInputError(t('Enter a campaign name.', 'Adj meg egy kampánynevet.'));
  if (active && !await publicListing(client, guild.id)) {
    throw new DiscoverInputError(t('Publish this server profile to activate the link.', 'Aktiválás előtt tedd közzé a szerverprofilt.'));
  }
  if (eventSlug) {
    const event = new RegExp(`^${PROFILE_SLUG}$`).test(eventSlug)
      ? await require('./network-events').publicEventTarget(client, eventSlug) : null;
    const saved = intent === 'campaign_edit' && !active
      ? (await database('SELECT event_slug FROM nexabot_network_campaigns WHERE code = $1 AND guild_id = $2 AND publication_owner_id = $3', [code, guild.id, guild.ownerId])).rows[0]
      : null;
    if (event?.guild_id !== guild.id && saved?.event_slug !== eventSlug) {
      throw new DiscoverInputError(t('Choose a public event on this server.', 'Válassz nyilvános eseményt erről a szerverről.'));
    }
  }
  if (intent === 'campaign_create') {
    const { rows } = await database(`
      INSERT INTO nexabot_network_campaigns (code, guild_id, publication_owner_id, event_slug, label)
      SELECT $1,$2,$3,$4,$5 FROM nexabot_network_profiles
      WHERE guild_id = $2 AND published AND publication_owner_id = $3
        AND (SELECT COUNT(*) FROM nexabot_network_campaigns WHERE guild_id = $2 AND publication_owner_id = $3) < $6
      ON CONFLICT (code) DO NOTHING RETURNING code
    `, [code, guild.id, guild.ownerId, eventSlug, label, MAX_CAMPAIGNS]);
    if (rows.length === 0) {
      const existing = (await database('SELECT code FROM nexabot_network_campaigns WHERE code = $1 AND guild_id = $2 AND publication_owner_id = $3', [code, guild.id, guild.ownerId])).rows[0];
      if (!existing) throw new DiscoverInputError(t('Could not create this short link. Reload and check the campaign limit.', 'A rövid link nem hozható létre. Töltsd újra az oldalt, és ellenőrizd a kampánylimitet.'));
    }
  } else {
    await database(`
      UPDATE nexabot_network_campaigns SET label = $3, event_slug = $4, active = $5, updated_at = NOW()
      WHERE code = $1 AND guild_id = $2 AND publication_owner_id = $6
    `, [code, guild.id, label, eventSlug, active, guild.ownerId]);
  }
}

async function publicProfile(client, code, short, helpers) {
  const { rows } = await database(`SELECT * FROM nexabot_network_profiles WHERE ${short ? 'RIGHT(slug, 12)' : 'slug'} = $1 AND published`, [code]);
  const listing = rows[0];
  const guild = listing && client.guilds.cache.get(listing.guild_id);
  if (!guild || !publicGuildAllowed(client, guild.id) || guild.ownerId !== listing.publication_owner_id
    || helpers.guildHiddenFromUser?.(getOwnerSettings(), guild.id, null, guild.ownerId)) return null;
  return listing;
}

async function serveIcon(response, client, listing) {
  const hash = client.guilds.cache.get(listing.guild_id)?.icon;
  if (!listing.show_icon || !/^(?:a_)?[a-z0-9]{32}$/i.test(hash || '')) return false;
  const src = `https://cdn.discordapp.com/icons/${listing.guild_id}/${hash}.png?size=80`;
  const image = await fetch(src, { signal: AbortSignal.timeout(3500), redirect: 'error' }).catch(() => null);
  if (!image?.ok || !/^image\/png(?:;|$)/i.test(image.headers.get('content-type') || '')) return false;
  const sizeLimit = 1024 * 120;
  const length = Number(image.headers.get('content-length'));
  if (!length || length > sizeLimit) {
    await image.body?.cancel().catch(() => null);
    return false;
  }
  const bytes = Buffer.from(await image.arrayBuffer());
  if (bytes.length > sizeLimit) return false;
  response.writeHead(200, {
    'Content-Type': 'image/png',
    'Cache-Control': 'private, max-age=120',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(bytes);
  return true;
}

function publicInvite(listing) {
  const code = inviteCode(listing.invite_url);
  return code ? `https://discord.gg/${code}` : null;
}

function publicCampaignPage(listing, event, code, context) {
  const { esc, t, language } = context;
  return `<header class="discover-intro">${coverMarkup(listing, esc)}<h1>${esc(event?.title || listing.display_name)}</h1>
   ${event ? `<p>${esc(listing.display_name)}</p>` : listing.description ? `<p class="discover-profile-copy">${esc(listing.description)}</p>` : ''}
   ${event?.starts_at ? `<p>${esc(dateLabel(event.starts_at, language))}</p>` : ''}
   <div class="discover-actions"><a class="btn primary" href="${localizedPath(`/s/${code}/go`, language)}">${event
      ? t('Open event', 'Esemény megnyitása') : publicInvite(listing)
        ? t('Join on Discord', 'Csatlakozás Discordon') : t('Open server profile', 'Szerverprofil megnyitása')}</a>
     <a href="${localizedPath('/discover', language)}">${t('Browse Discover', 'Fedezd fel a közösségeket')}</a>
   </div>
  </header>`;
}

async function activeCampaign(client, code, helpers) {
  const { rows } = await database('SELECT * FROM nexabot_network_campaigns WHERE code = $1 AND active', [code]);
  const campaign = rows[0];
  if (!campaign) return null;
  const listing = await publicListing(client, campaign.guild_id);
  if (!listing || campaign.publication_owner_id !== listing.publication_owner_id
    || helpers.guildHiddenFromUser?.(getOwnerSettings(), listing.guild_id, null, listing.publication_owner_id)) return null;
  const event = campaign.event_slug
    ? await require('./network-events').publicEventTarget(client, campaign.event_slug) : null;
  if (campaign.event_slug && event?.guild_id !== listing.guild_id) return null;
  return { campaign, listing, event };
}

async function handleManagement(client, request, response, helpers, url, session, guildId, context) {
  const { esc, t } = context;
  const path = `/dashboard/guild/${guildId}/discover`;
  const title = t('Public server profile', 'Nyilvános szerverprofil');
  if (!session) return helpers.redirect(response, `/login?returnTo=${encodeURIComponent(path)}`);
  const guild = client.guilds.cache.get(guildId);
  if (!publicGuildAllowed(client, guildId) || helpers.guildHiddenFromUser?.(getOwnerSettings(), guildId, null, guild?.ownerId)) {
    return helpers.sendHtml(response, 404, helpers.errorPage(t('Server not found', 'A szerver nem található'),
      t('This server is unavailable for Discover.', 'Ez a szerver nem használható a Discoverben.'), session));
  }
  if (guild.ownerId !== session.user.id) {
    return helpers.sendHtml(response, 403, helpers.errorPage(title,
      t('Only the Discord server owner can publish this profile or manage its campaigns.', 'A profilt és a kampányokat kizárólag a Discord-szerver tulajdonosa kezelheti.'), session));
  }
  let message = '';
  let status = 200;
  if (request.method === 'POST') {
    const form = await helpers.readBody(request);
    if (!session.csrf || form.get('csrf') !== session.csrf) {
      return helpers.sendHtml(response, 403, helpers.errorPage(title, t('Invalid session. Reload the page.', 'Érvénytelen munkamenet. Töltsd újra az oldalt.'), session));
    }
    const intent = form.get('intent');
    try {
      if (intent === 'draft' || intent === 'publish') {
        await saveProfile(client, guild, form, intent === 'publish', context);
      } else if (intent === 'unpublish') {
        await database('UPDATE nexabot_network_profiles SET published = FALSE, updated_at = NOW() WHERE guild_id = $1 AND publication_owner_id = $2', [guild.id, guild.ownerId]);
      } else if (['campaign_create', 'campaign_edit', 'campaign_stop'].includes(intent)) {
        await saveCampaign(client, guild, form, intent, context);
      } else {
        throw new DiscoverInputError(t('Unknown action.', 'Ismeretlen művelet.'));
      }
      await recordAudit(`network_discover_${intent}`, { actorId: session.user.id, guildId: guild.id });
      return helpers.redirect(response, `${path}?saved=1${intent.startsWith('campaign_') ? '#campaigns' : ''}`, null, 303);
    } catch (error) {
      if (!(error instanceof DiscoverInputError)) throw error;
      message = error.message;
      status = 400;
    }
  } else if (request.method !== 'GET') {
    return helpers.sendHtml(response, 405, helpers.errorPage(title, t('Method not allowed.', 'Ez a művelet nem érhető el.'), session), { Allow: 'GET, POST' });
  }
  const [profiles, campaigns] = await Promise.all([
    database('SELECT * FROM nexabot_network_profiles WHERE guild_id = $1 AND publication_owner_id = $2', [guild.id, guild.ownerId]),
    database('SELECT * FROM nexabot_network_campaigns WHERE guild_id = $1 AND publication_owner_id = $2 ORDER BY created_at DESC', [guild.id, guild.ownerId])
  ]);
  const listing = profiles.rows[0];
  const events = listing?.published
    ? await require('./network-events').upcomingForDiscover(client, { guildIds: [guild.id], limit: 30 }) : [];
  const campaignsHtml = campaignEditor(client, listing, guild, session, context, campaigns.rows, events);
  const flash = message ? `<p class="notice error" role="alert">${esc(message)}</p>`
    : url.searchParams.get('saved') === '1' ? `<p class="notice" role="status">${t('Changes saved.', 'Módosítások mentve.')}</p>` : '';
  return helpers.sendHtml(response, status, helpers.layout(title,
    `${SCOPED_STYLE}<div class="network-discover">${flash}${profileEditor(listing, guild, session, context, campaignsHtml)}</div>`,
    session, null, context.language));
}

async function route(client, request, response, url, session, helpers) {
  const manage = /^\/dashboard\/guild\/(\d{16,22})\/discover$/.exec(url.pathname);
  const profile = new RegExp(`^/discover/server/(${PROFILE_SLUG})(?:/(join|icon))?$`).exec(url.pathname);
  const shortProfile = /^\/p\/([a-f0-9]{12})$/.exec(url.pathname);
  const share = new RegExp(`^/s/(${SHARE_CODE})(/go)?$`).exec(url.pathname);
  if (url.pathname !== '/discover' && !manage && !profile && !shortProfile && !share) return false;
  const explicitLanguage = url.searchParams.get('lang');
  const preferred = manage ? session?.language : (['hu', 'en'].includes(explicitLanguage) ? explicitLanguage : helpers.pageLanguage || session?.language);
  const language = preferred === 'hu' ? 'hu' : 'en';
  const hu = language === 'hu';
  const t = (en, hg) => hu ? hg : en;
  const context = { hu, t, language, esc: helpers.escapeHtml };
  const title = 'NEXA Discover';
  const send = (status, pageTitle, content, metadata) => {
    const html = helpers.layout(pageTitle, `${SCOPED_STYLE}<div class="network-discover">${content}</div>`, session, null, language, 'discover');
    return helpers.sendHtml(response, status, metadata
      ? shareMetadata(html, { ...metadata, title: pageTitle, path: localizedPath(metadata.path || url.pathname, language), language }, context.esc)
      : html);
  };
  const notFound = () => helpers.sendHtml(response, 404, helpers.errorPage(
    t('Page not found', 'Az oldal nem található'), t('This Discover link is unavailable.', 'Ez a Discover-hivatkozás nem érhető el.'), session));

  try {
    if (manage) {
      await handleManagement(client, request, response, helpers, url, session, manage[1], context);
    } else if (request.method !== 'GET' && request.method !== 'HEAD') {
      helpers.sendHtml(response, 405, helpers.errorPage(title, t('Method not allowed.', 'Ez a művelet nem érhető el.'), session), { Allow: 'GET, HEAD' });
    } else if (profile || shortProfile) {
      const listing = await publicProfile(client, (profile || shortProfile)[1], Boolean(shortProfile), helpers);
      if (!listing) {
        notFound();
      } else if (profile?.[2] === 'icon') {
        if (!await serveIcon(response, client, listing)) notFound();
      } else if (profile?.[2] === 'join') {
        const invite = publicInvite(listing);
        if (!invite) notFound();
        else {
          if (request.method === 'GET' && isMeasuredRequest(request)) {
            await database('UPDATE nexabot_network_profiles SET clicks = clicks + 1 WHERE guild_id = $1 AND published', [listing.guild_id]);
          }
          helpers.redirect(response, invite);
        }
      } else {
        if (request.method === 'GET' && isMeasuredRequest(request)) {
          await database('UPDATE nexabot_network_profiles SET views = views + 1 WHERE guild_id = $1 AND published', [listing.guild_id]);
        }
        const events = await require('./network-events').upcomingForDiscover(client, { guildIds: [listing.guild_id], limit: 6 });
        send(200, listing.display_name, profilePage(client, listing, events, context), {
          path: profileSharePath(listing),
          description: listing.description || t('Public Discord community profile on NEXA Discover.', 'Nyilvános Discord-közösségi profil a NEXA Discoverben.'),
          image: imageUrl(listing.cover_url)
        });
      }
    } else if (share) {
      const match = await activeCampaign(client, share[1], helpers);
      if (!match) {
        notFound();
      } else {
        const { campaign, listing, event } = match;
        const column = share[2] ? 'clicks' : 'views';
        if (request.method === 'GET' && isMeasuredRequest(request)) {
          const result = await database(`UPDATE nexabot_network_campaigns SET ${column} = ${column} + 1 WHERE code = $1 AND active`, [campaign.code]);
          if (result.rowCount === 0) {
            notFound();
            return true;
          }
        }
        if (share[2]) {
          const destination = event
            ? localizedPath(`/network/events/${encodeURIComponent(campaign.event_slug)}`, language)
            : publicInvite(listing) || localizedPath(`/discover/server/${listing.slug}`, language);
          helpers.redirect(response, destination);
        } else {
          send(200, event?.title || listing.display_name, publicCampaignPage(listing, event, campaign.code, context), {
            description: event?.description || listing.description || t('Public Discord community on NEXA Discover.', 'Nyilvános Discord-közösség a NEXA Discoverben.'),
            image: imageUrl(listing.cover_url)
          });
        }
      }
    } else {
      send(200, title, await directoryPage(client, url, context));
    }
  } catch (error) {
    await require('./telemetry').recordError(error, { command: 'network_discover' }).catch(() => null);
    helpers.sendHtml(response, 503, helpers.errorPage(title,
      t('Discover is temporarily unavailable.', 'A Discover átmenetileg nem érhető el.'), session));
  }
  return true;
}

module.exports = { SCHEMA, route, inviteCode, publicGuildAllowed, publicListing, shareMetadata };
