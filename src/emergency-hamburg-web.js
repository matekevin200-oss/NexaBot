const { ChannelType } = require('discord.js');
const roster = require('./emergency-hamburg');
const duty = require('./emergency-hamburg-duty');
const reports = require('./emergency-hamburg-reports');
const observations = require('./emergency-hamburg-observations');
const { getGuildConfig, getOwnerSettings, isOwnerUser } = require('./config');
const { recordError } = require('./telemetry');

const TITLE = 'Emergency Hamburg';
const TIME_ZONE = 'Europe/Budapest';
const DOCUMENTATION = 'https://wiki.emergency-hamburg.com/private-servers/webhook-logging';
const HISTORY_SIZE = 25;
const VIEWS = new Set(['duty', 'factions', 'weekly', 'account', 'settings', 'observe']);
const OBSERVER_ACTIONS = new Set(['observe_start', 'observe_names', 'observe_stop']);
const WEEK_DAYS = [
  ['Monday', 'Hétfő'], ['Tuesday', 'Kedd'], ['Wednesday', 'Szerda'],
  ['Thursday', 'Csütörtök'], ['Friday', 'Péntek'], ['Saturday', 'Szombat'], ['Sunday', 'Vasárnap']
];

const STYLE = `<style>
.hamburg-workspace{--eh-surface:#151c32;--eh-edge:#364463;--eh-text:#b7c5e0;--eh-bright:#eef3ff;--eh-accent:#ac9bff;display:grid;gap:14px;min-width:0}
.hamburg-workspace .eh-hero,.hamburg-workspace .eh-pane{background:var(--eh-surface);border:1px solid var(--eh-edge);border-radius:14px;padding:clamp(13px,3vw,23px);min-width:0}
.hamburg-workspace .eh-hero{background:radial-gradient(ellipse at 93% -60%,#413788 3%,transparent 66%),linear-gradient(115deg,#182948,#111b31);border-left:3px solid #8e87f5;display:grid;gap:8px}
.hamburg-workspace .eh-hero h2{color:var(--eh-bright);font-size:clamp(22px,4vw,36px);line-height:1.13}
.hamburg-workspace .eh-pane{display:grid;gap:12px}
.hamburg-workspace :is(h2,h3,p,h4,dl,dd){margin:0;min-width:0;overflow-wrap:anywhere}
.hamburg-workspace :is(p,small,dt,legend){color:var(--eh-text);line-height:1.55}
.hamburg-workspace small{display:block}
.hamburg-workspace .eh-tabs,.hamburg-workspace .eh-actions,.hamburg-workspace .eh-badges{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.hamburg-workspace .eh-tabs{padding:7px;background:#11182b;border:1px solid var(--eh-edge);border-radius:12px;gap:4px}
.hamburg-workspace .eh-tabs a{display:inline-flex;min-height:44px;align-items:center;padding:7px 12px;color:#c5d1ef;border:1px solid transparent;border-radius:8px;text-decoration:none}
.hamburg-workspace .eh-tabs a[aria-current=page]{background:#263458;color:#edf0ff;border-color:#536ba1}
.hamburg-workspace .eh-actions :is(a,button){min-height:44px;max-width:100%;overflow-wrap:anywhere}
.hamburg-workspace .eh-link{color:#aaceff;text-decoration:underline;text-underline-offset:3px}
.hamburg-workspace .eh-grid,.hamburg-workspace .eh-form,.hamburg-workspace .eh-metrics{display:grid;gap:10px;grid-template-columns:repeat(2,minmax(0,1fr));min-width:0}
.hamburg-workspace .eh-metrics{grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr))}
.hamburg-workspace .eh-metrics>div,.hamburg-workspace .eh-item,.hamburg-workspace .eh-fold{padding:12px;border:1px solid #314363;border-radius:10px;background:#111a2e;min-width:0}
.hamburg-workspace .eh-metrics dd{color:var(--eh-bright);font-size:1.25rem;font-weight:700}
.hamburg-workspace .eh-item{display:grid;gap:8px}
.hamburg-workspace .eh-item:nth-child(3n+1){border-top:2px solid #ac9bff}
.hamburg-workspace .eh-item:nth-child(3n+2){border-top:2px solid #79d4ec}
.hamburg-workspace .eh-item:nth-child(3n){border-top:2px solid #8daaff}
.hamburg-workspace .eh-item h3{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.hamburg-workspace .eh-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(125px,100%),1fr));gap:7px}
.hamburg-workspace .eh-facts dt{font-size:.77rem}
.hamburg-workspace .eh-facts dd{color:var(--eh-bright)}
.hamburg-workspace .eh-badge{display:inline-block;padding:3px 7px;border-radius:6px;border:1px solid #465680;background:#243050;color:#d9e8ff;font-size:.73rem;font-weight:700;overflow-wrap:anywhere}
.hamburg-workspace .eh-badge[data-kind=attention]{background:#3a2844;border-color:#6b486e;color:#ffe2f5}
.hamburg-workspace .eh-form{align-items:end}
.hamburg-workspace .eh-wide{grid-column:1/-1}
.hamburg-workspace .eh-form label{display:grid;gap:5px;margin:0;min-width:0}
.hamburg-workspace .eh-form label.eh-check{display:flex;align-items:center;min-height:44px;gap:8px}
.hamburg-workspace .eh-form :is(input,textarea,select){min-width:0;width:100%;max-width:100%}
.hamburg-workspace input[type=checkbox]{width:18px;height:18px;accent-color:#9588fa;flex:none}
.hamburg-workspace .eh-fold summary{display:list-item;cursor:pointer;min-height:35px;font-weight:700;color:#d7e3ff;overflow-wrap:anywhere}
.hamburg-workspace .eh-fold[open]>*+*{margin-top:8px}
.hamburg-workspace .eh-code{display:inline-block;color:#d0f0ff;background:#172b44;padding:5px 8px;border-radius:6px;max-width:100%;overflow-wrap:anywhere}
.hamburg-workspace .eh-message{padding:12px;border-left:3px solid #6bd4ee;background:#152740;border-radius:8px;color:#ddf0ff}
.hamburg-workspace .eh-message[data-error=true]{border-left-color:#ed8fae;background:#34213b;color:#ffe6ee}
.hamburg-workspace .eh-observer-crop{grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--eh-edge);border-radius:8px;padding:10px}
.hamburg-workspace .eh-observer-preview{display:block;width:100%;max-width:680px;max-height:380px;object-fit:contain;background:#0b1120;border:1px solid var(--eh-edge);border-radius:8px}
.hamburg-workspace .eh-observer-preview[hidden]{display:none}
html body.nexa-v153 .workspace-content .hamburg-workspace .eh-observer-table{width:100%;min-width:0;table-layout:fixed;border-collapse:collapse}
.hamburg-workspace .eh-observer-table :is(td,th){padding:8px 6px;border-bottom:1px solid var(--eh-edge);text-align:left;overflow-wrap:anywhere;vertical-align:top}
.hamburg-workspace :is(a,button,input,textarea,select,summary):focus-visible{outline:2px solid #91dfff;outline-offset:3px}
@media(max-width:670px){.hamburg-workspace .eh-grid,.hamburg-workspace .eh-form{grid-template-columns:minmax(0,1fr)}.hamburg-workspace .eh-tabs a{padding:6px 9px}}
@media(max-width:670px){.hamburg-workspace .eh-observer-crop{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>`;

function pageModel(path, session, ctx, helpers) {
  const language = ctx.language === 'en' ? 'en' : 'hu';
  const e = helpers.escapeHtml;
  const t = (en, hu) => roster.t(language, en, hu);
  const href = (view, fields = {}) => {
    const query = new URLSearchParams({ view });
    for (const [key, value] of Object.entries(fields)) {
      if (value !== '' && value !== undefined && value !== null) query.set(key, String(value));
    }
    return `${path}?${query}`;
  };
  return {
    ctx, path, language, e, t, href, csrf: session.csrf,
    token: `<input type="hidden" name="csrf" value="${e(session.csrf)}">`
  };
}

function post(page, action, content, identifiers = {}, cssClass = 'eh-form') {
  const { e, token, path } = page;
  const fields = Object.entries({ action, ...identifiers }).map(([name, value]) =>
    `<input type="hidden" name="${e(name)}" value="${e(value)}">`).join('');
  return `<form method="post" action="${e(path)}" class="${cssClass}">${token}${fields}${content}</form>`;
}

function button(label, type = 'primary') {
  return `<button class="btn ${type}" type="submit">${label}</button>`;
}

function badge(text, kind = '') {
  return `<span class="eh-badge"${kind ? ' data-kind="attention"' : ''}>${text}</span>`;
}

function lesson(page) {
  const { t, e, ctx } = page;
  return `<header class="eh-hero"><h2>${e(ctx.guild.name)}</h2>
    <p>${t('Members start, pause, resume and finish duty in Discord with the panel or the', 'A tagok Discordon, a panelen vagy a')} <code class="eh-code">/hamburg</code> ${t('command.', 'paranccsal indítják, szüneteltetik, folytatják és zárják le a szolgálatot.')}</p>
    <p>${t('The official webhook documents administrator activity. In-game joins, departures and faction changes are unavailable through that feed. Reports show duty recorded manually in Discord.', 'A hivatalos webhook az adminisztrátori műveleteket naplózza. A játékbeli belépésről, kilépésről és frakcióváltásról nincs dokumentált esemény. A jelentések a Discordon kézzel rögzített szolgálatokat mutatják.')}
      <a class="eh-link" href="${DOCUMENTATION}" target="_blank" rel="noopener noreferrer">${t('Official webhook documentation', 'Hivatalos webhook-dokumentáció')}</a></p>
  </header>`;
}

function tabs(page, view, showObserver) {
  const { ctx, e, t, href } = page;
  const entries = [
    ['duty',t('My duty','Szolgálataim')], ['factions',t('Factions','Frakciók')],
    ['weekly',t('Weekly activity','Heti kimutatás')], ['account',t('Roblox account','Roblox-fiók')]
  ];
  if (showObserver) entries.push(['observe', t('Roster observation','Játékoslista megfigyelése')]);
  if (ctx.owner) entries.push(['settings', t('Settings','Beállítások')]);
  return `<nav class="eh-tabs" aria-label="${t('Emergency Hamburg navigation','Emergency Hamburg navigáció')}">${entries.map(([key, label]) =>
    `<a href="${e(href(key))}"${view === key ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
}

function section(title, content, attributes = '') {
  return `<section class="eh-pane"${attributes}><h2>${title}</h2>${content}</section>`;
}

function facts(entries) {
  return `<dl class="eh-facts">${entries.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}

function metrics(entries) {
  return `<dl class="eh-metrics">${entries.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}

function fmtDate(page, value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? page.e(new Intl.DateTimeFormat(page.language === 'en' ? 'en-GB' : 'hu-HU',
    { dateStyle: 'medium', timeStyle: 'short', timeZone: TIME_ZONE }).format(date)) : '—';
}

function fmtDuration(page, value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60];
  return `${parts[0]} ${page.t('h', 'óra')} ${parts[1]} ${page.t('m', 'perc')}${parts[0] || parts[1] ? '' : ` ${parts[2]} ${page.t('s', 'mp')}`}`;
}

function servicesStatus(page, shift) {
  const { t } = page;
  if (shift.ended_at) return badge(t('Completed', 'Lezárt'));
  if (shift.pause_started_at) return badge(t('On break', 'Szünetel'), true);
  return badge(t('In progress', 'Folyamatban'));
}

function timeEdit(page, shift, factionId) {
  const { t } = page;
  const open = !shift.ended_at;
  const fields = [
    [open ? 'ended_at' : 'started_at', open ? t('End time', 'Befejezés') : t('Start time', 'Kezdés')],
    ...(!open ? [
      ['ended_at',t('End time','Befejezés')], ['break_started_at',t('Corrected break start','Javított szünet kezdete')],
      ['break_ended_at',t('Corrected break end','Javított szünet vége')]
    ] : [])
  ];
  return `<details class="eh-fold"><summary>${open ? t('Close forgotten duty', 'Elfelejtett szolgálat lezárása') : t('Correct duty', 'Szolgálat javítása')}</summary>
    <p>${open ? t('Leave the end time empty to record the current time.', 'A befejezés üresen hagyásával a jelenlegi idő kerül a naplóba.')
      : t('Leave a time blank to keep it. Providing both break times replaces the recorded break intervals. The change and reason are logged.', 'Az üres időmezők megtartják a jelenlegi értéket. Ha mindkét szünetidőt megadod, az felváltja a rögzített szüneteket. A változás és az indok naplózva lesz.')}</p>
    <small>${t('Enter Budapest local time in YYYY-MM-DDTHH:mm format. Add a UTC offset such as +01:00 if the local time occurs twice.', 'Add meg a budapesti időt ÉÉÉÉ-HH-NNTÓÓ:PP alakban. Az óraátállításkor ismétlődő időponthoz adj meg UTC-eltolást, például +01:00.')}</small>
    ${post(page, open ? 'shift_close' : 'shift_adjust', `
      ${fields.map(([name, title]) => `<label>${title}<input name="${name}" maxlength="29" placeholder="2026-10-25T02:30+01:00"></label>`).join('')}
      <label class="eh-wide">${t('Reason', 'Indok')}<textarea name="reason" minlength="5" maxlength="400" rows="2" required></textarea></label>
      <div class="eh-actions eh-wide">${button(open ? t('Close duty','Szolgálat lezárása') : t('Save correction','Javítás mentése'))}</div>`,
    { faction: factionId, shift: shift.id, revision: shift.revision })}</details>`;
}

function historySection(page, rows, { view, factionId = '', offset = 0, manages = false, title }) {
  const { e, t, href } = page;
  const previous = offset >= HISTORY_SIZE;
  const next = rows.length > HISTORY_SIZE;
  const records = rows.slice(0, HISTORY_SIZE).map(shift => {
    const elapsed = duty.shiftDuration(shift);
    const activeSeconds = elapsed?.activeSeconds ?? elapsed?.active ?? shift.active_seconds;
    const breakSeconds = elapsed?.breakSeconds ?? elapsed?.breaks ?? shift.break_seconds;
    const label = manages && shift.roblox_username ? shift.roblox_username : shift.faction_name;
    return `<article class="eh-item">
      <h3>${e(label || t('Duty record','Szolgálati rekord'))} ${servicesStatus(page,shift)}</h3>
      ${facts([
        [t('Start','Kezdés'), fmtDate(page, shift.started_at)], [t('End','Befejezés'), fmtDate(page, shift.ended_at)],
        [t('Active duty','Tényleges szolgálat'), fmtDuration(page, activeSeconds)], [t('Breaks','Szünetek'), fmtDuration(page, breakSeconds)]
      ])}${manages ? timeEdit(page,shift,factionId) : ''}
    </article>`;
  }).join('');
  const nav = previous || next ? `<nav class="eh-actions" aria-label="${t('Duty history pages','Szolgálati előzmények lapozása')}">
    ${previous ? `<a class="btn secondary" href="${e(href(view,{faction:factionId,offset:offset-HISTORY_SIZE}))}">${t('Newer','Újabbak')}</a>` : ''}
    ${next ? `<a class="btn secondary" href="${e(href(view,{faction:factionId,offset:offset+HISTORY_SIZE}))}">${t('Older','Régebbiek')}</a>` : ''}
  </nav>` : '';
  return section(title, records ? `<div class="eh-grid">${records}</div>${nav}` : `<p>${t('No duty records for this view.','Ehhez a nézethez nincs szolgálati előzmény.')}</p>${nav}`);
}

async function personalDuty(page, query) {
  const { ctx, t, e, href } = page;
  const offset = parseOffset(query);
  const [active, rows] = await Promise.all([
    duty.currentDuty(ctx.guild, ctx.actorId),
    duty.dutyHistory(ctx.guild, ctx.actorId, { limit: HISTORY_SIZE + 1, offset, own: true })
  ]);
  const records = rows.filter(row => row.discord_id === ctx.actorId);
  return section(t('Current duty','Aktuális szolgálat'), active ? `
    <div class="eh-badges"><strong>${e(active.faction_name || TITLE)}</strong>${servicesStatus(page,active)}</div>
    ${facts([[t('Started','Kezdés'),fmtDate(page,active.started_at)]])}` : `<p>${t('You have no open duty.','Nincs nyitott szolgálatod.')}</p>
    <div class="eh-actions"><a class="eh-link" href="${e(href('account'))}">${t('Check your Roblox account link','Roblox-fiókkapcsolat ellenőrzése')}</a></div>`)
    + historySection(page, records, { view: 'duty', offset, title: t('My recent duty records','Saját szolgálati előzmények') });
}

function choices(page, rows, current, empty, prefix = '') {
  const selected = String(current || '');
  const options = rows.map(row => `<option value="${page.e(row.id)}"${String(row.id) === selected ? ' selected' : ''}>${page.e(prefix + row.name)}</option>`);
  if (selected && !rows.some(row => String(row.id) === selected)) {
    options.push(`<option selected value="${page.e(selected)}">${page.e(prefix+selected)}</option>`);
  }
  return `<option value="">${empty}</option>${options.join('')}`;
}

function roles(guild) {
  return Array.from(guild.roles?.cache?.values() || []).filter(role => role.id !== guild.id && !role.managed);
}

function channels(guild) {
  return Array.from(guild.channels?.cache?.values() || []).filter(channel =>
    [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)
  );
}

function factionForm(page, faction = {}) {
  const { ctx, e, t } = page;
  const blank = t('Unassigned','Nincs hozzárendelve');
  return post(page,'faction_save',`
    <label class="eh-wide">${t('Faction name','Frakció neve')}<input name="name" minlength="2" maxlength="72" value="${e(faction.name || '')}" required></label>
    <label>${t('Discord role','Discord-rang')}<select name="role_id">${choices(page,roles(ctx.guild),faction.role_id,blank)}</select></label>
    <label>${t('Log channel','Naplócsatorna')}<select name="log_channel_id">${choices(page,channels(ctx.guild),faction.log_channel_id,blank,'#')}</select></label>
    <div class="eh-actions eh-wide">${button(faction.id ? t('Save faction','Frakció mentése') : t('Create faction','Frakció létrehozása'))}</div>`,
    faction.id ? {faction: faction.id} : {});
}

function archiveForm(page, faction) {
  const { t } = page;
  return `<details class="eh-fold"><summary>${t('Archive faction','Frakció archiválása')}</summary>
    <p>${t('Archiving removes the faction from the active roster and keeps its records. Close any open duty first.', 'Az archiválás kiveszi a frakciót az aktív listából, az előzményeket pedig megőrzi. Először zárd le a nyitott szolgálatokat.')}</p>
    ${post(page,'faction_archive',`
      <label class="eh-check"><input type="checkbox" name="confirm" value="yes" required>${t('Confirm archive','Megerősítem az archiválást')}</label>
      <div class="eh-actions">${button(t('Archive faction','Frakció archiválása'),'danger')}</div>`,{faction:faction.id})}
  </details>`;
}

function rosterMemberCard(page, faction, member) {
  const { e, t } = page;
  const ids = { faction: faction.id, member: member.id };
  return `<article class="eh-item">
    <h3>${e(member.roblox_username || t('Discord member','Discord-tag'))} ${member.is_leader ? badge(t('Faction leader','Frakcióvezető')) : ''}</h3>
    ${facts([['Roblox User ID',member.roblox_id ? `<code>${e(member.roblox_id)}</code>` : t('Unlinked','Nincs összekapcsolva')],
      ['Discord ID',member.discord_id ? `<code>${e(member.discord_id)}</code>` : t('Unlinked','Nincs összekapcsolva')]])}
    <details class="eh-fold"><summary>${t('Manage member','Tag kezelése')}</summary>
      ${post(page,'member_update',`
        <label class="eh-wide">${t('Discord user ID (optional)','Discord-felhasználói azonosító (opcionális)')}
          <input name="discord_id" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22" value="${e(member.discord_id || '')}"></label>
        <label class="eh-check eh-wide"><input type="checkbox" name="leader" value="yes"${member.is_leader ? ' checked' : ''}>${t('Faction leader','Frakcióvezető')}</label>
        <div class="eh-actions eh-wide">${button(t('Save member','Tag mentése'))}</div>`,ids)}
      ${post(page,'member_remove', `
        <label class="eh-check"><input type="checkbox" name="confirm" value="yes" required>${t('Confirm removal','Megerősítem az eltávolítást')}</label>
        <div class="eh-actions">${button(t('Remove from faction','Eltávolítás a frakcióból'),'danger')}</div>`,ids)}
    </details>
  </article>`;
}

function addMemberForm(page, faction, preview = null) {
  const { t, e, href } = page;
  if (!preview) return post(page,'member_preview',`
    <label>${t('Roblox username or User ID','Roblox-felhasználónév vagy User ID')}<input name="roblox" maxlength="20" required></label>
    <div class="eh-actions">${button(t('Look up with Roblox','Ellenőrzés a Robloxnál'))}</div>`,{ faction: faction.id })
    + `<details class="eh-fold"><summary>${t('Add a Discord member without a Roblox account','Discord-tag felvétele Roblox-fiók nélkül')}</summary>
      ${post(page,'member_add',`
        <label>${t('Discord user ID','Discord-felhasználói azonosító')}<input name="discord_id" required inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22"></label>
        <label class="eh-check"><input type="checkbox" name="leader" value="yes">${t('Appoint as faction leader','Kinevezés frakcióvezetővé')}</label>
        <div class="eh-actions eh-wide">${button(t('Add Discord member','Discord-tag hozzáadása'))}</div>`,{ faction:faction.id })}
      </details>`;
  return `<div class="eh-message" role="status">${t('Roblox account found','A Roblox-fiók megtalálható')}
    <strong>${e(preview.username)}</strong> · <code>${e(preview.id)}</code></div>
    ${post(page,'member_add',`
      <label>${t('Discord user ID (optional)','Discord-felhasználói azonosító (opcionális)')}
        <input name="discord_id" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22"></label>
      <small class="eh-wide">${t('You can assign this Roblox account to the member directly. They can use the roster entry without a profile code.', 'A Roblox-fiókot közvetlenül hozzárendelheted a taghoz. Ehhez a tagnak nem kell profilkódot beírnia.')}</small>
      <label class="eh-check"><input type="checkbox" name="leader" value="yes">${t('Appoint as faction leader','Kinevezés frakcióvezetővé')}</label>
      <div class="eh-actions eh-wide">${button(t('Add confirmed account','Ellenőrzött fiók hozzáadása'))}
        <a class="eh-link" href="${e(href('factions',{faction:faction.id}))}">${t('Look up another account','Másik fiók keresése')}</a></div>`,
    { faction: faction.id, roblox: preview.id })}`;
}

function factionSelect(page, factions, selected, view, extra = '') {
  const { path, e, t } = page;
  return `<form class="eh-form" method="get" action="${e(path)}">
    <input type="hidden" name="view" value="${view}">
    <label>${t('Faction','Frakció')}<select name="faction" required>${factions.map(row =>
      `<option value="${e(row.id)}"${String(row.id) === String(selected) ? ' selected' : ''}>${e(row.name)}</option>`).join('')}</select></label>
    ${extra}<div class="eh-actions">${button(t('Open','Megnyitás'),'secondary')}</div>
  </form>`;
}

async function factionsView(page, query, factions, preview = null) {
  const { ctx, e, t } = page;
  const id = selectedFaction(query, factions);
  const setup = ctx.owner || ctx.manager ? `<details class="eh-pane eh-fold"${!factions.length ? ' open' : ''}>
    <summary>${t('Create a faction','Új frakció létrehozása')}</summary>${factionForm(page)}</details>` : '';
  if (!id) return setup + section(t('Factions','Frakciók'), `<p>${t('You have no assigned faction on this server.','Ezen a szerveren nincs hozzád rendelt frakció.')}</p>`);
  const { faction, manages, member } = await roster.factionScope(ctx,id);
  const offset = parseOffset(query);
  const factionPanel = section(t('Factions','Frakciók'), factionSelect(page,factions,id,'factions'));
  const info = section(e(faction.name), `
    <div class="eh-badges">${member ? badge(t('Member','Tag')) : ''}${manages ? badge(t('Management access','Kezelési jogosultság')) : ''}</div>
    ${manages ? `
      <details class="eh-fold"><summary>${t('Faction settings','Frakcióbeállítások')}</summary>${factionForm(page,faction)}</details>${archiveForm(page,faction)}` : ''}`);
  const [rows,members,audit] = await Promise.all([
    duty.dutyHistory(ctx.guild,ctx.actorId,{factionId:id,limit:HISTORY_SIZE+1,offset}),
    manages ? roster.listMembers(ctx,id) : [],
    manages ? duty.dutyAudit(ctx.guild,ctx.actorId,id) : []
  ]);
  const history = historySection(page, rows, {
    view:'factions',factionId:id,offset,manages,title:manages ? t('Faction duty history','Frakció szolgálati előzményei') : t('My recent duty records','Saját szolgálati előzmények')
  });
  if (!manages) return factionPanel + info + history;
  const rosterPanel = section(t('Faction roster','Frakció taglistája'),
    members.length ? `<div class="eh-grid">${members.map(memberRow => rosterMemberCard(page,faction,memberRow)).join('')}</div>`
      : `<p>${t('This faction has no active members.','Ennek a frakciónak még nincs aktív tagja.')}</p>`);
  return setup + factionPanel + info
    + section(t('Add a member or leader','Tag vagy vezető hozzáadása'),addMemberForm(page,faction,preview))
    + rosterPanel + history + `<details class="eh-pane eh-fold"><summary>${t('Staff correction log','Vezetői javítások naplója')}</summary>
      ${audit.length ? `<div class="eh-grid">${audit.map(entry => `<article class="eh-item">
        <h3>${entry.action === 'close' ? t('Closed by staff','Vezetői lezárás') : t('Corrected by staff','Vezetői javítás')} · #${e(entry.shift_id)}</h3>
        ${facts([[t('Recorded','Rögzítve'),fmtDate(page,entry.created_at)],[t('Staff Discord ID','Vezető Discord-azonosítója'),e(entry.actor_id)]])}
        <p>${e(entry.reason)}</p></article>`).join('')}</div>` : `<p>${t('There are no recent corrections.','Nincs friss javítás.')}</p>`}
    </details>`;
}

function parseOffset(query) {
  const offset = Number.parseInt(query.get('offset'),10);
  return Number.isSafeInteger(offset) && offset > 0 ? Math.min(offset,10000) : 0;
}

function selectedFaction(query, factions) {
  return query.get('faction') || (factions[0] ? String(factions[0].id) : '');
}

function localWeek(now = new Date()) {
  const values = new Intl.DateTimeFormat('en-CA',{timeZone:TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit'})
    .formatToParts(now).filter(part => part.type !== 'literal');
  const date = Object.fromEntries(values.map(({type, value}) => [type, value]));
  const monday = new Date(`${date.year}-${date.month}-${date.day}T12:00:00Z`);
  monday.setUTCDate(monday.getUTCDate()-((monday.getUTCDay()+6)%7));
  return monday.toISOString().slice(0,10);
}

function weekLabel(value, language) {
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'hu-HU',
    {dateStyle:'medium',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z'));
}

function weekStep(week, delta) {
  const date = new Date(week+'T12:00:00Z');
  date.setUTCDate(date.getUTCDate()+delta*7);
  return date.toISOString().slice(0,10);
}

function readWeek(query) {
  const value = query.get('week') || localWeek();
  const date = new Date(value+'T12:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0,10) === value && date.getUTCDay() === 1 && value <= localWeek()
    ? value : null;
}

function weeklyFactRows(page, rows, staff) {
  const { t, e } = page;
  return rows.map(row => `<article class="eh-item">
    <h3>${e(row.username || t('My duty','Szolgálataim'))}
      ${row.missing ? badge(t('No duty recorded','Nincs rögzített szolgálat'),true) : ''}</h3>
    ${staff && row.robloxId ? `<p>Roblox ID · <code>${e(row.robloxId)}</code></p>` : ''}
    ${facts([
      [t('Shifts','Szolgálatok'), e(row.shifts || 0)],
      [t('Active duty','Tényleges szolgálat'), fmtDuration(page,row.activeSeconds)],
      [t('Breaks','Szünetek'), fmtDuration(page,row.breakSeconds)],
      [t('Unclosed duty','Lezáratlan szolgálatok'), e(row.openShifts || 0)]
    ])}
  </article>`).join('');
}

async function weeklyView(page, query, factions) {
  const {ctx,t,e,href,language} = page;
  const id = selectedFaction(query,factions);
  if (!id) return section(t('Weekly activity','Heti kimutatás'), `<p>${t('Weekly activity appears once you have a faction.','Frakcióhoz rendelés után jelenik meg a heti kimutatás.')}</p>`);
  const {faction,manages,member} = await roster.factionScope(ctx,id);
  const week = readWeek(query);
  if (!week) return section(t('Weekly activity','Heti kimutatás'), `<p class="eh-message" data-error="true" role="alert">${t('Choose a Monday in the current week or earlier.','Válassz egy hétfőt a jelenlegi vagy egy korábbi hétről.')}</p>
    <a class="eh-link" href="${e(href('weekly',{faction:id}))}">${t('Open this week','Aktuális hét megnyitása')}</a>`);
  const stats = await reports.weeklyStats(ctx.guildId,id,week,manages ? {} : {memberId:member.id,discordId:ctx.actorId});
  const { members:rows, totals:sums } = stats;
  return section(t('Weekly activity','Heti kimutatás'), factionSelect(page,factions,id,'weekly',`
    <label>${t('Week of (Monday)','Hét kezdete (hétfő)')}<input type="date" name="week" value="${week}" max="${localWeek()}" required></label>`)
    + `<div class="eh-actions">
      <a class="btn secondary" href="${e(href('weekly',{faction:id,week:weekStep(week,-1)}))}">${t('Previous week','Előző hét')}</a>
      ${week < localWeek() ? `<a class="btn secondary" href="${e(href('weekly',{faction:id,week:weekStep(week,1)}))}">${t('Next week','Következő hét')}</a>` : ''}
    </div>`)
  + section(`${e(faction.name)} · ${e(weekLabel(week,language))}`,`
    <p>${t('Weeks run from Monday to Sunday in Budapest time. Missing duty is counted after the week closes.', 'A hét hétfőtől vasárnapig tart, budapesti idő szerint. A szolgálat nélküli tagokat a hét lezárása után számolja a rendszer.')}</p>
    ${metrics([
      [t('Shifts','Szolgálatok'), e(sums.shifts)], [t('Active duty','Tényleges szolgálat'),fmtDuration(page,sums.activeSeconds)],
      [t('Breaks','Szünetek'),fmtDuration(page,sums.breakSeconds)], [t('Members without duty','Szolgálat nélküli tagok'),e(sums.missingMembers)]
    ])}
    ${rows.length ? `<div class="eh-grid">${weeklyFactRows(page,rows,manages)}</div>`
      : `<p>${t('There are no member records for this week.','Erre a hétre nincs tagi bejegyzés.')}</p>`}`);
}

async function accountView(page) {
  const { ctx, e, t } = page;
  const {account,pending} = await roster.getLink(ctx);
  return section(t('Roblox account link','Roblox-fiók összekapcsolása'), `
    ${account ? `<p>${t('Linked account','Összekapcsolt fiók')} <strong>${e(account.username)}</strong> · <code>${e(account.id)}</code></p>` : ''}
    <p>${t('Enter your Roblox username or User ID. Prove you control the account by temporarily placing the verification code in your Roblox profile description.', 'Add meg a Roblox-felhasználónevedet vagy a User ID-dat. A fiók igazolásához ideiglenesen helyezd el az ellenőrzőkódot a Roblox-profilod bemutatkozásában.')}</p>
    ${pending ? `<div class="eh-item">
      <p>${t('Pending account','Ellenőrzésre váró fiók')} <strong>${e(pending.username)}</strong> · <code>${e(pending.id)}</code></p>
      <p>${t('Code','Kód')} <code class="eh-code">${e(pending.code)}</code> · ${t('Expires','Lejárat')} ${fmtDate(page,pending.expiresAt)}</p>
      <a class="eh-link" href="https://www.roblox.com/users/${e(pending.id)}/profile" target="_blank" rel="noopener noreferrer">${t('Open Roblox profile','Roblox-profil megnyitása')}</a>
      <p>${t('After verification, you can remove the code from your Roblox profile.', 'Sikeres ellenőrzés után törölheted a kódot a Roblox-profilodról.')}</p>
      ${post(page,'link_verify',`<div class="eh-actions eh-wide">${button(t('Verify profile','Profil ellenőrzése'))}</div>`)}
    </div>` : ''}
    ${post(page,'link_begin',`
      <label>${t('Roblox username or User ID','Roblox-felhasználónév vagy User ID')}<input name="roblox" maxlength="20" required></label>
      <div class="eh-actions">${button(t('Get verification code','Ellenőrzőkód kérése'))}</div>`)}
  `);
}

function settingsView(page) {
  const { ctx, t, e } = page;
  const settings = ctx.settings || {};
  const rawTime = String(settings.report_time || '18:00');
  return section(t('Server settings','Szerverbeállítások'),`
    <p>${t('Choose Discord roles for faction administration and roster observation. Select a restricted reporting channel for roster data and service times.', 'Válassz Discord-rangot a frakciókezeléshez és a játékoslista megfigyeléséhez. Olyan zárt jelentéscsatornát válassz, ahol a tagadatokat és szolgálati időket a jogosultak látják.')}</p>
    ${post(page,'settings_save',`
      <label>${t('Faction manager role','Frakciókezelő rang')}<select name="manager_role_id">${choices(page,roles(ctx.guild),settings.manager_role_id,t('Owner only for server-wide management','Szerver szinten csak a tulajdonos'))}</select></label>
      <label>${t('Observer Discord role','Megfigyelő Discord-rang')}<select name="observer_role_id">${choices(page,roles(ctx.guild),settings.observer_role_id,t('No extra observer role','Nincs külön megfigyelői rang'))}</select></label>
      <small class="eh-wide">${t('This role grants roster observation. Staff can open it with', 'Ez a rang a játékoslista megfigyelésére jogosít. Az adminok a következő paranccsal nyithatják meg:')} <code class="eh-code">/hamburg observe</code>. ${t('They can use their Discord account for access.', 'A hozzáféréshez a Discord-fiókjuk elegendő.')}</small>
      <label>${t('Weekly report channel','Heti jelentés csatornája')}<select name="report_channel_id">${choices(page,channels(ctx.guild),settings.report_channel_id,t('Automatic reports disabled','Automatikus jelentés kikapcsolva'),'#')}</select></label>
      <label>${t('Report day','Jelentés napja')}<select name="report_day">${WEEK_DAYS.map(([en,hu],index) =>
        `<option value="${index+1}"${Number(settings.report_day || 1) === index+1 ? ' selected' : ''}>${t(en,hu)}</option>`).join('')}</select></label>
      <label>${t('Report time in Budapest','Jelentés időpontja Budapesten')}<input type="time" name="report_time" value="${e(rawTime.slice(0,5))}" required></label>
      <div class="eh-actions eh-wide">${button(t('Save settings','Beállítások mentése'))}</div>`)}
  `);
}

async function observerView(page, query, observerFactions) {
  const { ctx, path, language, csrf, t, e } = page;
  const title = t('Roster observation','Játékoslista megfigyelése');
  if (!observerFactions.length && !ctx.owner && !ctx.manager && !ctx.observer) {
    throw new roster.EhError(403, 'You need roster observation permission on this server.', 'A játékoslista megfigyeléséhez jogosultság szükséges ezen a szerveren.');
  }
  const id = selectedFaction(query, observerFactions);
  if (!id) return section(title, `<p>${t('Create a faction before starting an observation.','A megfigyelés indítása előtt hozz létre egy frakciót.')}</p>`);

  const quickStart = query.get('quick') === '1';
  const { faction } = await roster.factionScope(ctx,id,{observe:true});
  const rows = await observations.listObservations(ctx,id);
  const cropFields = [
    ['left',t('Left','Bal'),62], ['top',t('Top','Felső'),6],
    ['width',t('Width','Szélesség'),36], ['height',t('Height','Magasság'),88]
  ].map(([name,label,value]) => `<label>${label} (%)<input type="number" min="${name === 'left' || name === 'top' ? 0 : 1}" max="100" value="${value}" data-observer-crop="${name}"></label>`).join('');
  const feed = `<table class="eh-observer-table"><thead><tr>
      <th scope="col">Roblox</th><th scope="col">${t('Observed at','Észlelés ideje')}</th><th scope="col">${t('Type','Típus')}</th>
    </tr></thead><tbody data-observer-results>${rows.length ? rows.map(row => `<tr><td>@${e(String(row.username).replace(/^@/,''))}</td>
      <td>${fmtDate(page,row.observed_at)}</td><td>${row.is_baseline ? t('Initial roster snapshot','Kezdő pillanatkép') : t('First observed','Először észlelve')}</td></tr>`).join('')
      : `<tr data-observer-empty><td colspan="3">${t('No observations yet.','Még nincs megfigyelés.')}</td></tr>`}</tbody></table>`;
  return section(title, factionSelect(page,observerFactions,id,'observe',quickStart ? '<input type="hidden" name="quick" value="1">' : '')) + section(e(faction.name), `
    <p>${t('Share the Roblox window while you are on the correct private server. Open the roster and keep the exact @usernames visible. Adjust the crop to exclude the rest of the window.',
      'A megfelelő privát szerveren oszd meg a Roblox-ablakot. Nyisd meg a játékoslistát, és hagyd láthatóan a pontos @felhasználóneveket. Állítsd be a kivágást úgy, hogy csak a névlista legyen benne.')}</p>
    ${quickStart ? `<p>${t('The first time, set the crop and start reading names. With a saved crop, reading starts when you allow window sharing.', 'Első alkalommal állítsd be a kivágást, majd indítsd el a névolvasást. Mentett kivágással a névolvasás elindul, miután engedélyezted a Roblox-ablak megosztását.')}</p>` : ''}
    <p>${t('The browser reads the crop locally. The server saves matches from this faction only. The first reading is a snapshot. Later rows show when a visible name was first observed in this session. The service clock is started in Discord.',
      'A kivágott képet a böngésző helyben olvassa. A szerver csak ennek a frakciónak az egyező tagjait menti. Az első olvasás kezdő pillanatkép. A későbbi sorok a látható nevek első észlelésének idejét mutatják. A szolgálatot a tagok a Discordon indítják.')}</p>
    <div class="eh-actions">
      <button class="btn primary" type="button" data-observer-share>${t('Share Roblox window','Roblox-ablak megosztása')}</button>
      <button class="btn primary" type="button" data-observer-start disabled>${t('Start reading names','Nevek olvasásának indítása')}</button>
      <button class="btn secondary" type="button" data-observer-stop disabled>${t('Stop and close sharing','Leállítás és a megosztás bezárása')}</button>
    </div>
    <p class="eh-message" data-observer-status role="status" aria-live="polite">${t('Window sharing is off.','Az ablakmegosztás ki van kapcsolva.')}</p>
    <video class="eh-observer-preview" data-observer-preview playsinline autoplay muted hidden aria-label="${t('Shared Roblox window','Megosztott Roblox-ablak')}"></video>
    <fieldset class="eh-observer-crop eh-form"><legend>${t('Name-list crop','Játékoslista kivágása')}</legend>${cropFields}</fieldset>
    <canvas class="eh-observer-preview" data-observer-crop-preview hidden aria-label="${t('Roster crop preview','A kivágott játékoslista előnézete')}"></canvas>
    <h3>${t('Recent observations','Legutóbbi megfigyelések')}</h3>${feed}
    <script defer src="/assets/eh-ocr/tesseract.min.js"></script>
    <script defer src="/assets/nexa-eh-observer.js"></script>
  `, ` data-eh-observer${quickStart ? ' data-observer-quick-start="true"' : ''} data-action="${e(path)}" data-faction-id="${e(faction.id)}" data-csrf="${e(csrf)}" data-language="${e(language)}"`);
}

async function observe(ctx, action, form) {
  const faction = form.get('faction');
  if (action === 'observe_start') return observations.startObservation(ctx,faction);
  const run = form.get('run_id');
  if (action === 'observe_stop') return { closed: await observations.stopObservation(ctx,faction,run) };
  return observations.observationReport(ctx,faction,run,form.getAll('username'));
}

async function change(page, form, render) {
  const { ctx, href } = page;
  const action = form.get('action');
  const faction = String(form.get('faction') || '');
  const discordId = form.get('discord_id') || null;
  switch (action) {
    case 'faction_save': {
      const row = await roster.saveFaction(ctx,{id:faction || undefined,name:form.get('name'),roleId:form.get('role_id'),logChannelId:form.get('log_channel_id')});
      return href('factions',{faction:row.id,saved:1});
    }
    case 'faction_archive':
      if (form.get('confirm') !== 'yes') throw new roster.EhError(400,'Confirm archiving this faction.','Erősítsd meg a frakció archiválását.');
      await roster.archiveFaction(ctx,faction);
      return href('factions',{saved:1});
    case 'member_preview': {
      await roster.factionScope(ctx,faction,{manage:true});
      const preview = await roster.lookupRoblox(form.get('roblox'));
      return render(200,'factions',new URLSearchParams({faction}),undefined,preview);
    }
    case 'member_add':
      await roster.addMember(ctx,faction,{roblox:form.get('roblox'),discordId,isLeader:form.get('leader') === 'yes'});
      return href('factions',{faction,saved:1});
    case 'member_update':
      await roster.updateMember(ctx,faction,form.get('member'),{discordId,isLeader:form.get('leader') === 'yes'});
      return href('factions',{faction,saved:1});
    case 'member_remove':
      if (form.get('confirm') !== 'yes') throw new roster.EhError(400,'Confirm removing this member.','Erősítsd meg a tag eltávolítását.');
      await roster.removeMember(ctx,faction,form.get('member'));
      return href('factions',{faction,saved:1});
    case 'settings_save':
      await roster.saveSettings(ctx,{
        managerRoleId:form.get('manager_role_id'),observerRoleId:form.get('observer_role_id'),reportChannelId:form.get('report_channel_id'),
        reportDay:form.get('report_day'),reportTime:form.get('report_time')
      });
      return href('settings',{saved:1});
    case 'link_begin':
      await roster.beginLink(ctx,form.get('roblox'));
      return href('account');
    case 'link_verify':
      await roster.verifyLink(ctx);
      return href('account',{saved:1});
    case 'shift_close':
    case 'shift_adjust':
      await roster.factionScope(ctx,faction,{manage:true});
      await duty.correctDuty(ctx.guild,ctx.actorId,{
        shiftId:form.get('shift'),revision:form.get('revision'),reason:form.get('reason'),
        action:action === 'shift_close' ? 'close' : 'adjust',
        factionId:faction,
        startedAt:duty.parseDutyLocal(form.get('started_at')),endedAt:duty.parseDutyLocal(form.get('ended_at')),
        breakStartedAt:duty.parseDutyLocal(form.get('break_started_at')),breakEndedAt:duty.parseDutyLocal(form.get('break_ended_at'))
      });
      return href('factions',{faction,saved:1});
    default:
      throw new roster.EhError(400,'This action is unavailable.','Ez a művelet nem érhető el.');
  }
}

async function route(client, request, response, url, session, helpers) {
  const match = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/emergency-hamburg$/);
  if (!match) return false;
  if (!session?.user?.id) {
    helpers.redirect(response,'/login?returnTo='+encodeURIComponent(url.pathname));
    return true;
  }
  const viewerId = session.user.id;
  const guild = client.guilds.cache.get(match[1]);
  const settings = getOwnerSettings();
  const defaultLanguage = guild && getGuildConfig(guild.id).language === 'en' ? 'en' : 'hu';
  let page = pageModel(url.pathname,session,{language:defaultLanguage,guild},helpers);
  let observerRequest = false;
  const sendObserver = (status, data) => {
    helpers.sendJson(response,status,data);
    return true;
  };
  const send = (status, contents, headers) => {
    helpers.sendHtml(response,status,helpers.layout(TITLE,`${STYLE}<div class="hamburg-workspace">${contents}</div>`,
      session,null,page.language,'emergency-hamburg'),headers);
    return true;
  };
  const errorPage = (status, message, headers) => observerRequest ? sendObserver(status,{ok:false,message})
    : send(status,`<div role="alert" class="eh-message" data-error="true">${page.e(message)}</div>
    <div><a class="eh-link" href="${page.e(page.href('duty'))}">${page.t('Return to Emergency Hamburg','Vissza az Emergency Hamburg felületre')}</a></div>`,headers);
  if (!['GET','POST'].includes(request.method)) return errorPage(405,page.t('This method is not allowed.','Ez a művelet nem érhető el.'),{Allow:'GET, POST'});
  if (!guild || guild.available === false || helpers.guildHiddenFromUser?.(settings,guild.id,viewerId,guild.ownerId) ||
      helpers.ownerCanSeeGuild && isOwnerUser(viewerId) && !helpers.ownerCanSeeGuild(viewerId,guild.id,settings,guild.ownerId)) {
    return errorPage(404,page.t('This server is unavailable.','Ez a szerver nem érhető el.'));
  }
  try {
    page = pageModel(url.pathname,session,await roster.context(guild,viewerId),helpers);
    const render = async (status, view, query, notice, preview) => {
      const { ctx } = page;
      const factions = view === 'observe' ? await roster.listObservationFactions(ctx) : await roster.listFactions(ctx);
      let content;
      switch (view) {
        case 'factions': content = await factionsView(page,query,factions,preview); break;
        case 'weekly': content = await weeklyView(page,query,factions); break;
        case 'account': content = await accountView(page); break;
        case 'settings': content = settingsView(page); break;
        case 'observe': content = await observerView(page,query,factions); break;
        default: content = await personalDuty(page,query);
      }
      const showObserver = ctx.owner || ctx.manager || ctx.observer || view === 'observe' || factions.some(faction => faction.manages);
      const headers = view === 'observe' ? helpers.observerHeaders : undefined;
      return send(status,lesson(page)+tabs(page,view,showObserver)+(notice ? `<p role="status" class="eh-message">${page.e(notice)}</p>` : '')+content,headers);
    };
    if (request.method === 'POST') {
      const form = await helpers.readBody(request);
      const action = form.get('action');
      observerRequest = OBSERVER_ACTIONS.has(action);
      if (!session.csrf || form.get('csrf') !== session.csrf) {
        return errorPage(403,page.t('Your form session expired. Reload the page.','Az űrlap munkamenete lejárt. Töltsd újra az oldalt.'));
      }
      if (observerRequest) return sendObserver(200,{ok:true,...await observe(page.ctx,action,form)});
      const result = await change(page,form,render);
      if (typeof result === 'string') helpers.redirect(response,result,null,303);
      return true;
    }
    const requestedView = url.searchParams.get('view');
    const view = VIEWS.has(requestedView) ? requestedView : 'duty';
    if (view === 'settings' && !page.ctx.owner) return errorPage(403,page.t('Only the server owner can open these settings.','Ezekhez a beállításokhoz a szervertulajdonos fér hozzá.'));
    const saved = url.searchParams.get('saved') === '1' ? page.t('Changes saved.','Módosítások mentve.') : '';
    return await render(200,view,url.searchParams,saved);
  } catch (error) {
    if (error instanceof roster.EhError) return errorPage(error.status,roster.errorText(error,page.language));
    await recordError(error,{ command:'emergency_hamburg_web',userId:viewerId,guildId:guild.id }).catch(()=>null);
    return errorPage(503,page.t('Emergency Hamburg is temporarily unavailable.','Az Emergency Hamburg felület átmenetileg nem érhető el.'));
  }
}

module.exports = { route };
