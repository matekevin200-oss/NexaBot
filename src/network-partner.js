const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { escapeMarkdown } = require('discord.js');
const { dashboardUrl, dbQuery, isBotOwner } = require('./config');
const { recordAudit } = require('./telemetry');

const STUDIO_PATH = '/owner/partner-studio';
const STUDIO_SCRIPT_PATH = '/assets/nexa-partner-studio.js';
const CONSENT_PATH = /^\/dashboard\/guild\/(\d{16,22})\/partner-consent$/;
const GUILD_ID = /^\d{16,22}$/;
const REQUEST_ID = /^[a-f0-9]{24}$/;
const PREVIEW_AGE_MS = 15 * 60_000;
const DAILY_LIMIT = 5;
const CONTACT_DAYS = 30;
const previewKey = process.env.SESSION_SECRET || randomBytes(32);

const partnerStudioSchema = `
  CREATE TABLE IF NOT EXISTS nexabot_partner_consents (
    guild_id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS nexabot_partner_templates (
    template_key TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('hu','en')),
    body TEXT NOT NULL CHECK (CHAR_LENGTH(body) BETWEEN 1 AND 1300),
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (template_key, language)
  );
  CREATE TABLE IF NOT EXISTS nexabot_partner_relationships (
    guild_id TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN ('prepared','sent','replied','partner')),
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE TABLE IF NOT EXISTS nexabot_partner_contacts (
    request_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    template_key TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('hu','en')),
    state TEXT NOT NULL CHECK (state IN ('pending','sent','failed','uncertain','revoked')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ,
    discord_message_id TEXT
  );
  CREATE INDEX IF NOT EXISTS nexabot_partner_contact_guild
    ON nexabot_partner_contacts (guild_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS nexabot_partner_contact_recipient
    ON nexabot_partner_contacts (recipient_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS nexabot_partner_contact_time
    ON nexabot_partner_contacts (created_at DESC);

  CREATE OR REPLACE FUNCTION nexabot_partner_reserve(
    requested_id TEXT, requested_guild TEXT, requested_recipient TEXT, requested_sender TEXT,
    requested_template TEXT, requested_language TEXT
  ) RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $reservation$
  BEGIN
    PERFORM pg_advisory_xact_lock(724135019);
    IF EXISTS (SELECT 1 FROM nexabot_partner_contacts WHERE request_id = requested_id) THEN
      RETURN 'duplicate';
    END IF;
    PERFORM 1 FROM nexabot_partner_consents
      WHERE guild_id = requested_guild AND owner_id = requested_recipient AND enabled FOR UPDATE;
    IF NOT FOUND THEN
      RETURN 'no_consent';
    END IF;
    IF EXISTS (
      SELECT 1 FROM nexabot_partner_contacts
      WHERE (guild_id = requested_guild OR recipient_id = requested_recipient)
        AND created_at >= NOW() - INTERVAL '${CONTACT_DAYS} days'
    ) THEN
      RETURN 'cooldown';
    END IF;
    IF (
      SELECT COUNT(*) FROM nexabot_partner_contacts
      WHERE created_at >= NOW() - INTERVAL '24 hours'
    ) >= ${DAILY_LIMIT} THEN
      RETURN 'daily_limit';
    END IF;
    INSERT INTO nexabot_partner_contacts (request_id, guild_id, recipient_id, sender_id, template_key, language, state)
    VALUES (requested_id, requested_guild, requested_recipient, requested_sender, requested_template, requested_language, 'pending');
    RETURN 'reserved';
  END;
  $reservation$;
`;

const TEMPLATES = {
  introduction: {
    hu: ['Bemutatkozás', 'Szia, {{owner_name}}! A NEXA csapatától írunk a {{server_name}} szerver ügyében. {{nexa_description}} Ha szívesen beszélgetnél a NEXA közösségével, a Support szerveren tudsz elérni minket: {{support_url}}.'],
    en: ['Introduction', 'Hi {{owner_name}}! The NEXA team is reaching out about {{server_name}}. {{nexa_description}} If you would like to talk with the NEXA community, please contact us on our Support server: {{support_url}}.']
  },
  community: {
    hu: ['Közösségi együttműködés', 'Szia, {{owner_name}}! A {{server_name}} közösségét meghívjuk egy kötetlen beszélgetésre a NEXA csapatával közös közösségi programokról. Ha érdekel, írj nekünk a NEXA Support szerveren: {{support_url}}.'],
    en: ['Community collaboration', 'Hi {{owner_name}}! We would like to invite the {{server_name}} community to discuss joint community projects with the NEXA team. If you are interested, contact us on the NEXA Support server: {{support_url}}.']
  },
  partnership: {
    hu: ['Partneri meghívás', 'Szia, {{owner_name}}! Szeretnénk egyeztetni a {{server_name}} szerver és a NEXA közötti partnerségről. {{nexa_description}} Ha nyitott vagy rá, beszéljünk a részletekről a NEXA Support szerveren: {{support_url}}.'],
    en: ['Partnership invitation', 'Hi {{owner_name}}! We would like to discuss a partnership between {{server_name}} and NEXA. {{nexa_description}} If you are interested, let’s talk through the details on our Support server: {{support_url}}.']
  }
};

const RELATIONSHIP_STATES = ['prepared', 'sent', 'replied', 'partner'];

const STRINGS = {
  hu: {
    title: 'NEXA Partner Studio', consentTitle: 'Partneri megkeresések',
    studioLead: 'Válassz szervert és sablont, majd ellenőrizd a személyre szabott üzenetet.',
    consentLead: 'A beleegyezéseddel a NEXA fő tulajdonosa küldhet partneri megkeresést a Discord-fiókodnak ehhez a szerverhez.',
    owner: 'Szerver', language: 'Nyelv', template: 'Sablon', preview: 'Előnézet', choose: 'Előnézet frissítése',
    noServer: 'Jelenleg nincs megjeleníthető szerver.', enabled: 'Engedélyezve', disabled: 'Kikapcsolva',
    enable: 'Partneri üzenetek engedélyezése', disable: 'Partneri üzenetek letiltása',
    consentUnavailable: 'A beleegyezés tárolása jelenleg nem elérhető.',
    copyOnly: 'Ehhez a szerverhez nincs aktív beleegyezés. Az előnézet szövege másolható.',
    allowed: 'A Discord-szerver tulajdonosa engedélyezte a partneri megkeresést.',
    send: 'Előnézet küldése Discord-üzenetben', back: 'Vissza a szerverbeállításokhoz',
    updated: 'Hozzájárulás mentve.', waiting: 'Feldolgozás alatt',
    sent: 'Elküldve', failed: 'Sikertelen', uncertain: 'A kézbesítés bizonytalan', revoked: 'Hozzájárulás visszavonva',
    duplicate: 'Ezt az előnézetet már felhasználtad.', no_consent: 'A szerver tulajdonosának hozzájárulása már nem aktív.',
    cooldown: 'Erre a szerverre vagy ennek a tulajdonosnak már történt megkeresés az elmúlt 30 napban.',
    daily_limit: 'Az elmúlt 24 órára vonatkozó küldési keret betelt.',
    invalid: 'Az előnézet lejárt vagy megváltozott. Frissítsd az előnézetet.',
    copy: 'Szöveg másolása', copied: 'Szöveg a vágólapon.', selectCopy: 'A szöveg kijelölve, most másolható.',
    unavailable: 'A partneri üzenetküldés jelenleg nem elérhető.',
    history: 'A szerver megkeresései', historyEmpty: 'Ehhez a szerverhez még nincs megkeresés.',
    optOut: 'Partneri megkeresések beállítása',
    editTemplate: 'Sablon szerkesztése', saveTemplate: 'Sablon mentése',
    statusTitle: 'Partnerkapcsolat állapota', saveStatus: 'Állapot mentése',
    prepared: 'Előkészítve', replied: 'Válaszolt', partner: 'Partner',
    ownerFallback: 'szervertulajdonos',
    aboutNexa: 'A NEXA Discord-szerverkezelő bot moderációhoz, automatizáláshoz és ticketkezeléshez.'
  },
  en: {
    title: 'NEXA Partner Studio', consentTitle: 'Partnership outreach',
    studioLead: 'Select a server and template, then review the personalized message.',
    consentLead: 'With your permission, the primary NEXA owner can send partnership messages to your Discord account for this server.',
    owner: 'Server', language: 'Language', template: 'Template', preview: 'Preview', choose: 'Refresh preview',
    noServer: 'There are no servers to display.', enabled: 'Enabled', disabled: 'Disabled',
    enable: 'Allow partnership messages', disable: 'Disable partnership messages',
    consentUnavailable: 'Consent storage is currently unavailable.',
    copyOnly: 'This server has no active consent. You can copy the preview text.',
    allowed: 'The Discord server owner has opted in to partnership outreach.',
    send: 'Send this preview as a Discord message', back: 'Back to server settings',
    updated: 'Consent saved.', waiting: 'Processing',
    sent: 'Sent', failed: 'Failed', uncertain: 'Delivery uncertain', revoked: 'Consent revoked',
    duplicate: 'This preview has already been used.', no_consent: 'The server owner’s consent is no longer active.',
    cooldown: 'This server or its owner has already been contacted in the past 30 days.',
    daily_limit: 'The sending limit for the past 24 hours has been reached.',
    invalid: 'The preview expired or changed. Refresh the preview.',
    copy: 'Copy text', copied: 'Text copied.', selectCopy: 'Text selected and ready to copy.',
    unavailable: 'Partnership messaging is currently unavailable.',
    history: 'Outreach for this server', historyEmpty: 'There are no outreach attempts for this server yet.',
    optOut: 'Manage partnership messages',
    editTemplate: 'Edit template', saveTemplate: 'Save template',
    statusTitle: 'Partnership status', saveStatus: 'Save status',
    prepared: 'Prepared', replied: 'Replied', partner: 'Partner',
    ownerFallback: 'server owner',
    aboutNexa: 'NEXA is a Discord server management bot for moderation, automation and ticket handling.'
  }
};

function consentPath(guildId) {
  return `/dashboard/guild/${guildId}/partner-consent`;
}

function supportInvite() {
  const invite = String(process.env.NEXA_SUPPORT_INVITE_URL || process.env.SUPPORT_SERVER_INVITE_URL || '').trim();
  return /^https:\/\/(?:discord\.gg\/|discord\.com\/invite\/)[A-Za-z0-9-]+\/?$/.test(invite)
    ? invite : 'https://discord.gg/6fjQFAVqNz';
}

function renderTemplate(guild, owner, body, language) {
  const t = STRINGS[language];
  const invite = supportInvite();
  const consentUrl = new URL(consentPath(guild.id), dashboardUrl(guild.id));
  const root = new URL('/', consentUrl);
  const values = {
    server_name: escapeMarkdown(guild.name),
    owner_name: escapeMarkdown(owner?.globalName || owner?.username || t.ownerFallback),
    support_url: invite,
    nexa_description: t.aboutNexa,
    dashboard_url: root.toString()
  };
  const rendered = body.replace(/\{\{(server_name|owner_name|support_url|nexa_description|dashboard_url)\}\}/g, (_match, key) => values[key]);
  const supportLink = rendered.includes(invite) ? '' : `\n\nNEXA Support: ${invite}`;
  return `${rendered}${supportLink}\n\n${t.optOut}: <${consentUrl.toString()}>`;
}

async function readTemplate(template, language) {
  const result = await dbQuery('SELECT body FROM nexabot_partner_templates WHERE template_key = $1 AND language = $2', [template, language]).catch(() => null);
  return { body: result?.rows[0]?.body || TEMPLATES[template][language][1], available: Boolean(result) };
}

function readRelationship(guildId) {
  return dbQuery('SELECT state FROM nexabot_partner_relationships WHERE guild_id = $1', [guildId]).catch(() => null);
}

function previewSignature(session, guild, template, language, message, requestId, timestamp) {
  return createHmac('sha256', previewKey)
    .update(JSON.stringify([session.csrf, session.user.id, guild.id, guild.ownerId, template, language, message, requestId, timestamp]))
    .digest('hex');
}

function createPreview(session, guild, template, language, message) {
  const id = randomBytes(12).toString('hex');
  const timestamp = Date.now();
  return `${id}.${timestamp}.${previewSignature(session, guild, template, language, message, id, timestamp)}`;
}

function verifyPreview(token, session, guild, template, language, message) {
  const [id, issuedAt, signature, extra] = String(token || '').split('.');
  if (extra !== undefined || !REQUEST_ID.test(id) || !/^\d{13}$/.test(issuedAt || '') || !/^[a-f0-9]{64}$/.test(signature || '')) return null;
  const timestamp = Number(issuedAt);
  const age = Date.now() - timestamp;
  if (age < 0 || age > PREVIEW_AGE_MS) return null;
  const expected = previewSignature(session, guild, template, language, message, id, timestamp);
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? id : null;
}

function readConsent(guildId) {
  return dbQuery('SELECT owner_id, enabled FROM nexabot_partner_consents WHERE guild_id = $1', [guildId]).catch(() => null);
}

function activeConsent(result, ownerId) {
  return result?.rows[0]?.enabled === true && result.rows[0].owner_id === ownerId;
}

async function currentGuild(client, guildId) {
  if (!client.guilds.cache.has(guildId)) return null;
  return client.guilds.fetch({ guild: guildId, force: true, cache: false, withCounts: false }).catch(() => null);
}

function studioUrl({ guildId, language, template, receipt }) {
  const query = new URLSearchParams({ guild: guildId, language, template });
  if (receipt) query.set('receipt', receipt);
  return `${STUDIO_PATH}?${query}`;
}

const studioScript = `
(() => {
  const button = document.querySelector('[data-partner-copy]');
  const textarea = document.querySelector('#partner-message-preview');
  const status = document.querySelector('#partner-copy-status');
  if (!button || !textarea || !status) return;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(textarea.value);
      status.textContent = button.dataset.copied;
    } catch {
      textarea.focus();
      textarea.select();
      status.textContent = button.dataset.selected;
    }
  });
})();`;

const styles = `<style>
.partner-studio{display:grid;gap:14px;max-width:1180px;margin:0 auto}
.partner-studio-pane{min-width:0;padding:clamp(14px,2.4vw,25px);border:1px solid #334466;border-radius:14px;background:#111a30}
.partner-studio h1,.partner-studio h2{margin:0 0 10px;color:#edf3ff}
.partner-studio h1{font-size:clamp(28px,4vw,42px)}
.partner-studio h2{font-size:18px}
.partner-studio p{margin:0 0 12px;color:#adbedf}
.partner-studio-filters{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;gap:10px;align-items:end}
.partner-studio-filters label{display:grid;gap:6px;margin:0;font-size:13px;font-weight:650}
.partner-studio :is(select,textarea){min-width:0;width:100%;border:1px solid #425783;border-radius:8px;background:#0d1528;color:#edf3ff}
.partner-studio textarea{display:block;min-height:144px;margin:8px 0 12px;padding:13px;resize:vertical;line-height:1.55}
.partner-studio .btn{min-height:44px}
.partner-studio-history{margin:0;padding:0;list-style:none}
.partner-studio-history li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 12px;padding:8px 0;border-top:1px solid #2a3855;color:#b8c8e7}
.partner-studio-history strong{color:#d7e4ff}
.partner-studio-pane details,.partner-studio-pane summary{cursor:pointer}
.partner-studio-pane details form,.partner-studio-pane summary+form{margin-top:10px}
.partner-studio-status{font-weight:650;color:#a6e2fc}
.partner-studio-pane :is(button,a,select,textarea):focus-visible{outline:2px solid #aeb8ff;outline-offset:3px}
@media(max-width:850px){.partner-studio-filters{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.partner-studio-filters{grid-template-columns:minmax(0,1fr)}}
</style>`;

async function renderStudio(client, response, session, guilds, selected, h, options = {}) {
  const { guild, template, language } = selected;
  const { status = 200, message = '', receipt = '' } = options;
  const t = STRINGS[language];
  const esc = h.escapeHtml;
  const historyQuery = guild ? dbQuery(
    'SELECT request_id, template_key, language, state, created_at FROM nexabot_partner_contacts WHERE guild_id = $1 ORDER BY created_at DESC, request_id DESC LIMIT 10',
    [guild.id]
  ).catch(() => null) : null;
  const [consent, history, savedTemplate, relationship, owner] = await Promise.all([
    guild ? readConsent(guild.id) : null, historyQuery, readTemplate(template, language),
    guild ? readRelationship(guild.id) : null, guild ? client.users.fetch(guild.ownerId).catch(() => null) : null
  ]);
  const enabled = guild && activeConsent(consent, guild.ownerId);
  const preview = guild ? renderTemplate(guild, owner, savedTemplate.body, language) : '';
  const token = enabled ? createPreview(session, guild, template, language, preview) : '';
  const guildOptions = guilds.map(item => `<option value="${esc(item.id)}"${item.id === guild?.id ? ' selected' : ''}>${esc(item.name)}</option>`).join('');
  const templateOptions = Object.entries(TEMPLATES).map(([key, translations]) =>
    `<option value="${key}"${key === template ? ' selected' : ''}>${esc(translations[language][0])}</option>`).join('');
  const languageOptions = `<option value="hu"${language === 'hu' ? ' selected' : ''}>Magyar</option><option value="en"${language === 'en' ? ' selected' : ''}>English</option>`;
  const formatTime = new Intl.DateTimeFormat(language === 'hu' ? 'hu-HU' : 'en-GB', {
    timeZone: 'Europe/Budapest', dateStyle: 'medium', timeStyle: 'short'
  });
  const stateLabel = row => row.state === 'pending'
    ? (Date.now() - new Date(row.created_at).getTime() > 2 * 60_000 ? t.uncertain : t.waiting)
    : t[row.state];
  const receiptEvent = REQUEST_ID.test(receipt) && history?.rows.find(row => row.request_id === receipt);
  const feedback = message || (receiptEvent ? stateLabel(receiptEvent) : '');
  const historyItems = (history?.rows || []).map(row => `<li><strong>${esc(stateLabel(row))}</strong><span>${esc(TEMPLATES[row.template_key]?.[language]?.[0] || row.template_key)} · ${esc(row.language.toUpperCase())}</span><time datetime="${new Date(row.created_at).toISOString()}">${esc(formatTime.format(new Date(row.created_at)))}</time></li>`).join('');
  const formState = `<input type="hidden" name="csrf" value="${esc(session.csrf)}"><input type="hidden" name="guild" value="${esc(guild?.id || '')}"><input type="hidden" name="language" value="${language}"><input type="hidden" name="template" value="${template}">`;
  const relationState = relationship?.rows[0]?.state || 'prepared';
  const relationshipOptions = RELATIONSHIP_STATES.map(state => `<option value="${state}"${state === relationState ? ' selected' : ''}>${esc(t[state])}</option>`).join('');
  const content = `${styles}<div class="partner-studio">
    <section class="partner-studio-pane"><h1>${t.title}</h1><p>${t.studioLead}</p>
      ${feedback ? `<p class="partner-studio-status" role="status">${esc(feedback)}</p>` : ''}
      ${guild ? `<form class="partner-studio-filters" method="get" action="${STUDIO_PATH}">
        <label>${t.owner}<select name="guild">${guildOptions}</select></label>
        <label>${t.language}<select name="language">${languageOptions}</select></label>
        <label>${t.template}<select name="template">${templateOptions}</select></label>
        <button class="btn secondary" type="submit">${t.choose}</button>
      </form>` : `<p>${t.noServer}</p>`}
    </section>
    ${guild ? `<section class="partner-studio-pane"><h2>${t.preview}</h2><p>${consent ? (enabled ? t.allowed : t.copyOnly) : t.consentUnavailable}</p>
      <textarea id="partner-message-preview" readonly aria-label="${t.preview}">${esc(preview)}</textarea>
      <div class="actions"><button class="btn secondary" type="button" data-partner-copy data-copied="${t.copied}" data-selected="${t.selectCopy}">${t.copy}</button><span id="partner-copy-status" role="status"></span></div>
      <script src="${STUDIO_SCRIPT_PATH}" defer></script>
      ${token ? `<form method="post" action="${STUDIO_PATH}">${formState}<input type="hidden" name="preview" value="${esc(token)}"><button class="btn primary" name="operation" value="send" type="submit">${t.send}</button></form>` : ''}
    </section>
    ${relationship ? `<section class="partner-studio-pane"><h2>${t.statusTitle}</h2>
      <form class="actions" method="post" action="${STUDIO_PATH}">${formState}
        <select name="state" aria-label="${t.statusTitle}">${relationshipOptions}</select>
        <button class="btn secondary" name="operation" value="save_status" type="submit">${t.saveStatus}</button>
      </form>
    </section>` : ''}
    <section class="partner-studio-pane"><h2>${t.history}</h2>${historyItems ? `<ul class="partner-studio-history">${historyItems}</ul>` : `<p>${history ? t.historyEmpty : t.unavailable}</p>`}</section>` : ''}
    ${savedTemplate.available ? `<details class="partner-studio-pane"><summary>${t.editTemplate} · ${esc(TEMPLATES[template][language][0])}</summary>
      <form method="post" action="${STUDIO_PATH}">${formState}
        <p><code>{{server_name}}</code> <code>{{owner_name}}</code> <code>{{support_url}}</code> <code>{{nexa_description}}</code> <code>{{dashboard_url}}</code></p>
        <textarea name="body" aria-label="${t.editTemplate}" maxlength="1300" required>${esc(savedTemplate.body)}</textarea>
        <button class="btn secondary" name="operation" value="save_template" type="submit">${t.saveTemplate}</button>
      </form>
    </details>` : ''}
  </div>`;
  h.sendHtml(response, status, h.layout(t.title, content, { ...session, ownerPage: 'partner-studio' }, null, language, 'owner-workspace'));
}

async function serveConsent(client, request, response, url, session, guildId, h) {
  const language = session.language === 'en' ? 'en' : 'hu';
  const t = STRINGS[language];
  const guild = await currentGuild(client, guildId);
  if (!guild || guild.ownerId !== session.user.id) {
    return h.sendHtml(response, 404, h.errorPage(t.consentTitle, language === 'hu' ? 'A szerver nem érhető el ezen a fiókon.' : 'The server is unavailable for this account.', session));
  }

  if (request.method === 'POST') {
    const form = await h.readBody(request);
    if (!session.csrf || form.get('csrf') !== session.csrf) {
      return h.sendHtml(response, 403, h.errorPage(t.consentTitle, t.invalid, session));
    }
    const choice = form.get('consent');
    if (!['enable','disable'].includes(choice)) return h.sendHtml(response, 400, h.errorPage(t.consentTitle, t.invalid, session));
    const enabled = choice === 'enable';
    const result = await dbQuery(`
      INSERT INTO nexabot_partner_consents AS consent (guild_id, owner_id, enabled)
      VALUES ($1, $2, $3)
      ON CONFLICT (guild_id) DO UPDATE SET owner_id = EXCLUDED.owner_id, enabled = EXCLUDED.enabled, updated_at = NOW()
      WHERE (consent.owner_id, consent.enabled) IS DISTINCT FROM (EXCLUDED.owner_id, EXCLUDED.enabled)
    `, [guild.id, session.user.id, enabled]).catch(() => null);
    if (!result) return h.sendHtml(response, 503, h.errorPage(t.consentTitle, t.consentUnavailable, session));
    if (result.rowCount) await recordAudit(enabled ? 'partner_consent_enabled' : 'partner_consent_disabled', { guildId: guild.id, actorId: session.user.id });
    return h.redirect(response, consentPath(guild.id) + '?saved=1', null, 303);
  }

  const esc = h.escapeHtml;
  const consent = await readConsent(guild.id);
  const enabled = activeConsent(consent, session.user.id);
  const content = `${styles}<div class="partner-studio"><section class="partner-studio-pane">
    <h1>${t.consentTitle}</h1><h2>${esc(guild.name)}</h2><p>${t.consentLead}</p>
    ${consent ? `<p class="partner-studio-status" role="status">${url.searchParams.get('saved') === '1' ? t.updated + ' ' : ''}${enabled ? t.enabled : t.disabled}</p>
    <form method="post"><input type="hidden" name="csrf" value="${esc(session.csrf)}"><button class="btn ${enabled ? 'secondary' : 'primary'}" name="consent" value="${enabled ? 'disable' : 'enable'}" type="submit">${enabled ? t.disable : t.enable}</button></form>` : `<p>${t.consentUnavailable}</p>`}
    <div class="actions"><a class="btn secondary" href="/dashboard/guild/${esc(guild.id)}/control">${t.back}</a></div>
  </section></div>`;
  return h.sendHtml(response, consent ? 200 : 503, h.layout(t.consentTitle, content, session, null, language, 'partner-consent'));
}

async function serveStudio(client, request, response, url, session, h) {
  const defaultLanguage = session.language === 'en' ? 'en' : 'hu';
  if (!isBotOwner(session.user.id)) {
    return h.sendHtml(response, 403, h.errorPage(STRINGS[defaultLanguage].title, defaultLanguage === 'hu' ? 'A Partner Studio a NEXA fő tulajdonosának érhető el.' : 'Partner Studio is available to the primary NEXA owner.', session));
  }

  const isPost = request.method === 'POST';
  const params = isPost ? await h.readBody(request) : url.searchParams;
  const guilds = [...client.guilds.cache.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const language = Object.hasOwn(STRINGS, params.get('language')) ? params.get('language') : defaultLanguage;
  const template = Object.hasOwn(TEMPLATES, params.get('template')) ? params.get('template') : 'introduction';
  const guildId = params.get('guild') || (isPost ? '' : guilds[0]?.id);
  const guild = GUILD_ID.test(guildId || '') ? client.guilds.cache.get(guildId) : null;
  const selected = { guild, template, language };
  const t = STRINGS[language];
  const showError = (reason, status = 409) =>
    renderStudio(client, response, session, guilds, selected, h, { message: t[reason] || t.unavailable, status });

  if (!isPost) return renderStudio(client, response, session, guilds, selected, h, { receipt: params.get('receipt') || '' });
  if (!session.csrf || params.get('csrf') !== session.csrf) return h.sendHtml(response, 403, h.errorPage(t.title, t.invalid, session));
  const operation = params.get('operation');
  const redirectToStudio = receipt => h.redirect(response, studioUrl({ guildId: guild?.id || '', language, template, receipt }), null, 303);
  if (operation === 'save_template') {
    const body = String(params.get('body') || '').trim();
    if (!body || body.length > 1300) return showError('invalid', 400);
    const saved = await dbQuery(`
      INSERT INTO nexabot_partner_templates (template_key, language, body, updated_by)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (template_key, language) DO UPDATE SET body=EXCLUDED.body, updated_by=EXCLUDED.updated_by, updated_at=NOW()
    `, [template, language, body, session.user.id]).catch(() => null);
    if (!saved) return showError('unavailable', 503);
    await recordAudit('partner_template_saved', { actorId: session.user.id, metadata: { template, language } });
    return redirectToStudio();
  }
  if (operation === 'save_status') {
    const state = params.get('state');
    if (!guild || !RELATIONSHIP_STATES.includes(state)) return showError('invalid', 400);
    const saved = await dbQuery(`
      INSERT INTO nexabot_partner_relationships (guild_id, state, updated_by)
      VALUES ($1, $2, $3)
      ON CONFLICT (guild_id) DO UPDATE SET state=EXCLUDED.state, updated_by=EXCLUDED.updated_by, updated_at=NOW()
    `, [guild.id, state, session.user.id]).catch(() => null);
    if (!saved) return showError('unavailable', 503);
    await recordAudit('partner_relationship_updated', { guildId: guild.id, actorId: session.user.id, metadata: { status: state } });
    return redirectToStudio();
  }
  if (!guild || operation !== 'send') return showError('invalid', 400);

  const verifiedGuild = await currentGuild(client, guild.id);
  if (!verifiedGuild?.ownerId) return showError('unavailable', 503);
  const [recipient, savedTemplate] = await Promise.all([
    client.users.fetch(verifiedGuild.ownerId).catch(() => null), readTemplate(template, language)
  ]);
  if (!savedTemplate.available) return showError('unavailable', 503);
  const content = renderTemplate(verifiedGuild, recipient, savedTemplate.body, language);
  const requestId = verifyPreview(params.get('preview'), session, verifiedGuild, template, language, content);
  if (!requestId || content.length > 2000) return showError('invalid', 400);

  const reservation = await dbQuery('SELECT nexabot_partner_reserve($1, $2, $3, $4, $5, $6) AS result',
    [requestId, verifiedGuild.id, verifiedGuild.ownerId, session.user.id, template, language]).catch(() => null);
  const result = reservation?.rows[0]?.result;
  if (result !== 'reserved') return showError(result || 'unavailable', result === 'daily_limit' ? 429 : result ? 409 : 503);

  let messageId = null;
  let state = 'failed';
  if (recipient && !recipient.bot) {
    const consent = await readConsent(verifiedGuild.id);
    if (!activeConsent(consent, verifiedGuild.ownerId)) {
      state = consent ? 'revoked' : 'failed';
    } else {
      try {
        const sent = await recipient.send({
          content, allowedMentions: { parse: [] }, nonce: requestId, enforceNonce: true
        });
        messageId = sent.id;
        state = 'sent';
      } catch (error) {
        state = [10013, 50007, 50013].includes(Number(error.code)) ? 'failed' : 'uncertain';
      }
    }
  }

  const saved = await dbQuery(`
    WITH completed AS (
      UPDATE nexabot_partner_contacts SET state = $2, finished_at = NOW(), discord_message_id = $3
      WHERE request_id = $1 AND state = 'pending'
      RETURNING guild_id, sender_id, state
    ), advanced AS (
      INSERT INTO nexabot_partner_relationships AS relationship (guild_id, state, updated_by)
      SELECT guild_id, 'sent', sender_id FROM completed WHERE state = 'sent'
      ON CONFLICT (guild_id) DO UPDATE SET state=EXCLUDED.state, updated_by=EXCLUDED.updated_by, updated_at=NOW()
      WHERE relationship.state = 'prepared'
    )
    SELECT 1 FROM completed
  `, [requestId, state, messageId]).catch(() => null);
  if (!saved?.rowCount) return showError('uncertain', 503);
  await recordAudit('partner_outreach', {
    guildId: verifiedGuild.id, actorId: session.user.id, targetId: requestId,
    metadata: { template, language, outcome: state === 'sent' ? 'success' : state }
  });
  return redirectToStudio(requestId);
}

async function handlePartnerStudioRequest(client, request, response, url, session, h) {
  if (request.method === 'GET' && url.pathname === STUDIO_SCRIPT_PATH) {
    h.sendHtml(response, 200, studioScript, { 'Content-Type': 'text/javascript; charset=utf-8' });
    return true;
  }
  const consent = url.pathname.match(CONSENT_PATH);
  const studio = url.pathname === STUDIO_PATH;
  if (!consent && !studio) return false;

  if (!session) {
    h.redirect(response, '/login?returnTo=' + encodeURIComponent(url.pathname));
  } else if (!['GET','POST'].includes(request.method)) {
    h.sendHtml(response, 405, h.errorPage('NEXA Partner Studio', 'GET or POST required.', session));
  } else if (studio) {
    await serveStudio(client, request, response, url, session, h);
  } else {
    await serveConsent(client, request, response, url, session, consent[1], h);
  }
  return true;
}

module.exports = { partnerStudioSchema, handlePartnerStudioRequest };
