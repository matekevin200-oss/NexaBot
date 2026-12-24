'use strict';

/*
 * NEXA újévi visszaszámláló (2027).
 *
 * - Cél: 2027. január 1. 00:00, Europe/Budapest idő szerint.
 * - Discord: ugyanazt az üzenetet szerkeszti (nem küld újakat), újraindítás után is megmarad (adatbázis).
 * - Éjfélkor az üzenet ünnepi köszöntővé alakul, a kijelölt csatornákba köszöntő érkezik,
 *   a feliratkozott felhasználók privát üdvözletet kapnak.
 * - A modul nem tölti be a discord.js-t, ezért önállóan tesztelhető.
 */

const TIMEZONE = 'Europe/Budapest';
const TARGET_YEAR = 2027;
const GRACE_AFTER_MS = 3 * 86400000;
const STALE_CLAIM_MS = 10 * 60 * 1000;
const TICK_MS = 5000;
const EDIT_SPACING_MS = 250;
const DM_SPACING_MS = 600;
const DM_BATCH = 25;
const MAX_ATTEMPTS = 3;
const COLOR_ACTIVE = 0x7657ff;
const COLOR_PARTY = 0xffc83d;
const EPHEMERAL = 64;
const MANAGE_GUILD = String(1n << 5n);

/* ------------------------------------------------------------------ */
/* Időkezelés                                                          */
/* ------------------------------------------------------------------ */

function zoneOffsetMs(utcMs, timeZone = TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(utcMs));
  const v = Object.fromEntries(parts.filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  const asUtc = Date.UTC(v.year, v.month - 1, v.day, v.hour === 24 ? 0 : v.hour, v.minute, v.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

function zonedTimeToUtc(year, month, day, hour = 0, minute = 0, second = 0, timeZone = TIMEZONE) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = guess - zoneOffsetMs(guess, timeZone);
  return guess - zoneOffsetMs(first, timeZone);
}

const TARGET_MS = zonedTimeToUtc(TARGET_YEAR, 1, 1, 0, 0, 0, TIMEZONE);

function breakdown(msLeft) {
  const total = Math.max(0, Math.ceil(msLeft / 1000));
  return {
    total,
    days: Math.floor(total / 86400),
    hours: Math.floor(total / 3600) % 24,
    minutes: Math.floor(total / 60) % 60,
    seconds: total % 60
  };
}

const pad = (n) => String(n).padStart(2, '0');

function formatRemaining(msLeft, { seconds = false } = {}) {
  const b = breakdown(msLeft);
  const parts = [];
  if (b.days > 0) parts.push(`${b.days} nap`);
  parts.push(`${pad(b.hours)} óra`, `${pad(b.minutes)} perc`);
  if (seconds) parts.push(`${pad(b.seconds)} mp`);
  return parts.join(' ');
}

/** Milyen gyakran érdemes szerkeszteni az üzenetet (Discord-rátakorlátok miatt). */
function refreshDelay(msLeft) {
  if (msLeft > 3600000) return 60000;
  if (msLeft > 600000) return 15000;
  return 5000;
}

/* ------------------------------------------------------------------ */
/* Üzenetek                                                            */
/* ------------------------------------------------------------------ */

const NO_MENTIONS = Object.freeze({ parse: [] });

function countdownMessage(now = Date.now(), targetMs = TARGET_MS) {
  const left = targetMs - now;
  const ts = Math.floor(targetMs / 1000);
  const text = formatRemaining(left, { seconds: left <= 3600000 });
  return {
    embeds: [{
      title: '🎆 NEXA – Újévi visszaszámláló',
      description: `### 🕛 2027 kezdetéig\n# ${text}\n\n⏳ Élő visszaszámlálás: <t:${ts}:R>\n📅 <t:${ts}:F>\n🇭🇺 Magyar idő szerint: 2027. január 1., 00:00`,
      color: COLOR_ACTIVE,
      footer: { text: 'NEXA • ez az üzenet automatikusan frissül' }
    }],
    allowedMentions: NO_MENTIONS
  };
}

function celebrationEdit(guildName = 'közösség') {
  return {
    embeds: [{
      title: '🎆🥂 BOLDOG ÚJ ÉVET 2027! 🥂🎆',
      description: `# 🎉 Megérkezett 2027! 🎉\n\nA **${guildName}** közösségének minden tagjának boldog, egészséges és sikerekben gazdag új évet kíván a NEXA! ✨`,
      color: COLOR_PARTY,
      footer: { text: 'NEXA • Happy New Year 2027!' }
    }],
    allowedMentions: NO_MENTIONS
  };
}

function greetingMessage(guildName = 'közösség') {
  return {
    embeds: [{
      title: '🎇 Boldog új évet! 🎇',
      description: [
        `Kedves **${guildName}** közösség!`,
        '',
        'Elmúlt egy különleges év, és mi nagyon hálásak vagyunk, hogy együtt lehettünk benne. 💜',
        'Köszönjük a közös beszélgetéseket, a támogatást és a sok jó hangulatot.',
        '',
        '🥂 **2027** legyen tele új lehetőségekkel, szép pillanatokkal, jó barátokkal és még több közös élménnyel!',
        '',
        '✨ *Boldog új évet kíván a NEXA csapata!* ✨',
        '🎆 *Happy New Year!*'
      ].join('\n'),
      color: COLOR_PARTY,
      footer: { text: '2027. január 1. • NEXA' }
    }],
    allowedMentions: NO_MENTIONS
  };
}

function dmMessage(name = '') {
  const who = String(name || '').trim();
  return {
    embeds: [{
      title: '🎆 Boldog új évet! 🎆',
      description: [
        who ? `Kedves **${who}**!` : 'Kedves Felhasználó!',
        '',
        'Éjfélt ütött az óra, megérkezett **2027**. 🥂',
        'Köszönjük, hogy a NEXA közösség része vagy! Kívánunk neked boldog, egészséges, nyugodt és sikerekkel teli új évet, rengeteg jókedvvel és szép emlékekkel. ✨',
        '',
        '💜 *A NEXA csapata*',
        '',
        '_Ezt az üzenetet azért kaptad, mert feliratkoztál az újévi üdvözletre. Leiratkozás: `/ujev-ertesites leiratkozas`._'
      ].join('\n'),
      color: COLOR_PARTY
    }],
    allowedMentions: NO_MENTIONS
  };
}

function leaderNotice() {
  return {
    embeds: [{
      title: '🎆 Újdonság: NEXA újévi visszaszámláló',
      description: [
        'Szervervezetők figyelmébe: a NEXA új funkciója élő újévi visszaszámlálót tesz a szerveretekre.',
        '',
        '**Mit tud?**',
        '• Egyetlen üzenet, amely magától frissül (nap, óra, perc, a végén másodperc).',
        '• Újraindítás után is működik, bármikor törölhető vagy áthelyezhető.',
        '• Éjfélkor (magyar idő szerint) ünnepi köszöntővé alakul, és köszöntő üzenetet küld a kijelölt csatornákba.',
        '',
        '**Indítás:** `/visszaszamlalo inditas`',
        '**Áthelyezés / törlés:** `/visszaszamlalo athelyezes`, `/visszaszamlalo torles`',
        '**Tagoknak:** `/ujev-ertesites feliratkozas` – privát újévi üdvözlet, bármikor leiratkozható.',
        '',
        'Szükséges jogosultság: Szerver kezelése.'
      ].join('\n'),
      color: COLOR_ACTIVE,
      footer: { text: 'NEXA • egyszeri tájékoztató' }
    }],
    allowedMentions: NO_MENTIONS
  };
}

/* ------------------------------------------------------------------ */
/* Webes banner (főoldal)                                              */
/* ------------------------------------------------------------------ */

function webBannerVisible(now = Date.now()) {
  return now < TARGET_MS + GRACE_AFTER_MS;
}

function webBanner(language = 'hu', now = Date.now()) {
  const hu = language === 'hu';
  const labels = hu ? ['nap', 'óra', 'perc', 'másodperc'] : ['days', 'hours', 'minutes', 'seconds'];
  const t = {
    title: hu ? '🎆 Visszaszámlálás 2027-ig' : '🎆 Countdown to 2027',
    note: hu ? '2027. január 1., 00:00 (magyar idő szerint)' : 'January 1, 2027, 00:00 (Hungarian time)',
    done: hu ? '🎉 Boldog új évet 2027! 🎉' : '🎉 Happy New Year 2027! 🎉',
    doneNote: hu ? 'A NEXA csapata boldog, sikeres új évet kíván!' : 'The NEXA team wishes you a happy and successful new year!'
  };
  const cells = ['d', 'h', 'm', 's'].map((u, i) =>
    `<div class="nexa-ny-cell"><b data-u="${u}">--</b><span>${labels[i]}</span></div>`).join('');
  const css = '.nexa-ny{text-align:center;margin:16px auto;padding:22px 16px}'
    + '.nexa-ny h2{margin:0 0 14px}'
    + '.nexa-ny-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;max-width:560px;margin:0 auto}'
    + '.nexa-ny-cell{background:rgba(118,87,255,.14);border:1px solid rgba(118,87,255,.35);border-radius:14px;padding:12px 4px}'
    + '.nexa-ny-cell b{display:block;font-size:clamp(22px,6vw,40px);font-variant-numeric:tabular-nums;line-height:1.1}'
    + '.nexa-ny-cell span{font-size:clamp(11px,2.6vw,14px);opacity:.8}'
    + '.nexa-ny-note{margin:12px 0 0;opacity:.8;font-size:14px}'
    + '.nexa-ny.done{background:linear-gradient(135deg,rgba(255,200,61,.18),rgba(118,87,255,.18))}'
    + '.nexa-ny.done h2{font-size:clamp(24px,5vw,40px);animation:nexa-ny-pop 1.4s ease-in-out infinite alternate}'
    + '@keyframes nexa-ny-pop{from{transform:scale(1)}to{transform:scale(1.05)}}'
    + '@media (prefers-reduced-motion:reduce){.nexa-ny.done h2{animation:none}}';
  const js = '(function(){var root=document.getElementById("nexa-newyear");if(!root)return;'
    + 'var target=' + TARGET_MS + ',offset=' + now + '-Date.now();'
    + 'var q=function(u){return root.querySelector("[data-u="+u+"]")};'
    + 'var pad=function(n){return String(n).padStart(2,"0")};'
    + 'var done=' + JSON.stringify(t.done) + ',doneNote=' + JSON.stringify(t.doneNote) + ';'
    + 'var timer;function tick(){clearTimeout(timer);var now=Date.now()+offset;var n=Math.max(0,Math.ceil((target-now)/1000));'
    + 'if(n<=0){root.classList.add("done");root.querySelector("h2").textContent=done;'
    + 'root.querySelector(".nexa-ny-grid").hidden=true;root.querySelector(".nexa-ny-note").textContent=doneNote;return;}'
    + 'q("d").textContent=Math.floor(n/86400);q("h").textContent=pad(Math.floor(n/3600)%24);'
    + 'q("m").textContent=pad(Math.floor(n/60)%60);q("s").textContent=pad(n%60);'
    + 'if(!document.hidden)timer=setTimeout(tick,1000-((now%1000)+1000)%1000+5);}'
    + 'document.addEventListener("visibilitychange",tick);tick();})();';
  return `<section id="nexa-newyear" class="card section nexa-ny" aria-label="2027"><h2>${t.title}</h2>`
    + `<div class="nexa-ny-grid" role="timer" aria-live="off">${cells}</div>`
    + `<p class="nexa-ny-note">${t.note}</p></section><style>${css}</style><script>${js}</script>`;
}

/* ------------------------------------------------------------------ */
/* Parancsok                                                           */
/* ------------------------------------------------------------------ */

function wrapCommand(json) {
  return { name: json.name, toJSON: () => JSON.parse(JSON.stringify(json)) };
}

function buildCommand() {
  return wrapCommand({
    name: 'visszaszamlalo',
    description: 'Újévi visszaszámláló kezelése 2027-ig.',
    default_member_permissions: MANAGE_GUILD,
    dm_permission: false,
    options: [
      {
        type: 1, name: 'inditas', description: 'Élő újévi visszaszámláló indítása egy csatornában.',
        options: [
          { type: 7, name: 'csatorna', description: 'Ide kerül a visszaszámláló; alapból az aktuális csatorna.', channel_types: [0, 5] },
          { type: 7, name: 'koszonto_csatorna', description: 'Plusz csatorna az éjféli köszöntőnek (opcionális).', channel_types: [0, 5] }
        ]
      },
      {
        type: 1, name: 'athelyezes', description: 'A visszaszámláló áthelyezése másik csatornába.',
        options: [{ type: 7, name: 'csatorna', description: 'Az új csatorna.', required: true, channel_types: [0, 5] }]
      },
      { type: 1, name: 'torles', description: 'A visszaszámláló végleges törlése.' },
      { type: 1, name: 'allapot', description: 'A visszaszámláló állapotának megtekintése.' },
      {
        type: 1, name: 'tajekoztatas', description: 'Csak a NEXA tulajdonosa: egyszeri tájékoztató a szervervezetőknek.',
        options: [{ type: 5, name: 'kuldes', description: 'Igen: tényleges küldés. Nem (alap): csak előnézet a címzettekről.' }]
      }
    ]
  });
}

function buildSubscriptionCommand() {
  return wrapCommand({
    name: 'ujev-ertesites',
    description: 'Privát újévi üdvözlet a NEXA-tól.',
    dm_permission: true,
    options: [
      { type: 1, name: 'feliratkozas', description: 'Feliratkozás a privát újévi üdvözletre.' },
      { type: 1, name: 'leiratkozas', description: 'Leiratkozás a privát újévi üdvözletről.' }
    ]
  });
}

function buildCommands() {
  return [buildCommand(), buildSubscriptionCommand()];
}

const isNewYearCommand = (name) => name === 'visszaszamlalo' || name === 'ujev-ertesites';

/* ------------------------------------------------------------------ */
/* Adattárak                                                           */
/* ------------------------------------------------------------------ */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS nexabot_newyear_countdowns(
  guild_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  greeting_channel_ids JSONB NOT NULL DEFAULT '[]',
  greeted_channel_ids JSONB NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'active' CHECK(state IN('active','celebrating','celebrated','lost')),
  created_by TEXT NOT NULL,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  celebrated_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS nexabot_newyear_subscribers(
  user_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','sending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  greeted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nexabot_newyear_notices(
  guild_id TEXT PRIMARY KEY,
  channel_id TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

function sqlRepo(query) {
  const staleSeconds = Math.floor(STALE_CLAIM_MS / 1000);
  const json = (value) => JSON.stringify(value || []);
  return {
    async ensureSchema() { await query(SCHEMA); },
    async getCountdown(guildId) {
      return (await query('SELECT * FROM nexabot_newyear_countdowns WHERE guild_id=$1', [guildId])).rows[0] || null;
    },
    async createCountdown({ guildId, channelId, messageId, greetingChannelIds, createdBy }) {
      const result = await query(`INSERT INTO nexabot_newyear_countdowns(guild_id,channel_id,message_id,greeting_channel_ids,created_by)
        VALUES($1,$2,$3,$4::jsonb,$5)
        ON CONFLICT(guild_id) DO UPDATE SET channel_id=EXCLUDED.channel_id,message_id=EXCLUDED.message_id,
          greeting_channel_ids=EXCLUDED.greeting_channel_ids,greeted_channel_ids='[]'::jsonb,state='active',
          created_by=EXCLUDED.created_by,last_error=NULL,created_at=now(),updated_at=now(),celebrated_at=NULL
        WHERE nexabot_newyear_countdowns.state IN('lost','celebrated')
        RETURNING *`, [guildId, channelId, messageId, json(greetingChannelIds), createdBy]);
      return result.rows[0] || null;
    },
    async moveCountdown(guildId, channelId, messageId, greetingChannelIds) {
      const result = await query(`UPDATE nexabot_newyear_countdowns SET channel_id=$2,message_id=$3,greeting_channel_ids=$4::jsonb,
        state='active',last_error=NULL,updated_at=now() WHERE guild_id=$1 AND state IN('active','lost') RETURNING *`,
      [guildId, channelId, messageId, json(greetingChannelIds)]);
      return result.rows[0] || null;
    },
    async deleteCountdown(guildId) {
      return (await query('DELETE FROM nexabot_newyear_countdowns WHERE guild_id=$1 RETURNING *', [guildId])).rows[0] || null;
    },
    async listRunning() {
      return (await query(`SELECT * FROM nexabot_newyear_countdowns WHERE state IN('active','celebrating') ORDER BY guild_id`)).rows;
    },
    async claimCelebration(guildId) {
      const result = await query(`UPDATE nexabot_newyear_countdowns SET state='celebrating',updated_at=now()
        WHERE guild_id=$1 AND (state='active' OR (state='celebrating' AND updated_at<now()-make_interval(secs=>$2::int)))
        RETURNING *`, [guildId, staleSeconds]);
      return result.rows[0] || null;
    },
    async markGreeted(guildId, channelId) {
      await query(`UPDATE nexabot_newyear_countdowns SET greeted_channel_ids=greeted_channel_ids||$2::jsonb,updated_at=now()
        WHERE guild_id=$1`, [guildId, JSON.stringify([channelId])]);
    },
    async finishCelebration(guildId) {
      await query(`UPDATE nexabot_newyear_countdowns SET state='celebrated',celebrated_at=now(),updated_at=now()
        WHERE guild_id=$1 AND state='celebrating'`, [guildId]);
    },
    async markLost(guildId, reason) {
      await query(`UPDATE nexabot_newyear_countdowns SET state='lost',last_error=$2,updated_at=now()
        WHERE guild_id=$1 AND state='active'`, [guildId, String(reason || '').slice(0, 300)]);
    },
    async recordError(guildId, reason) {
      await query('UPDATE nexabot_newyear_countdowns SET last_error=$2 WHERE guild_id=$1', [guildId, String(reason || '').slice(0, 300)]);
    },
    async subscribe(userId) {
      const result = await query(`INSERT INTO nexabot_newyear_subscribers(user_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING user_id`, [userId]);
      return result.rows.length > 0;
    },
    async unsubscribe(userId) {
      return (await query('DELETE FROM nexabot_newyear_subscribers WHERE user_id=$1 RETURNING user_id', [userId])).rows.length > 0;
    },
    async isSubscribed(userId) {
      return (await query('SELECT 1 FROM nexabot_newyear_subscribers WHERE user_id=$1', [userId])).rows.length > 0;
    },
    async claimSubscriber() {
      const result = await query(`UPDATE nexabot_newyear_subscribers SET status='sending',attempts=attempts+1,updated_at=now()
        WHERE user_id=(SELECT user_id FROM nexabot_newyear_subscribers
          WHERE attempts<$2 AND (status='pending' OR (status='sending' AND updated_at<now()-make_interval(secs=>$1::int)))
          ORDER BY subscribed_at,user_id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING user_id,attempts`, [staleSeconds, MAX_ATTEMPTS]);
      return result.rows[0] || null;
    },
    async finishSubscriber(userId, status) {
      await query(`UPDATE nexabot_newyear_subscribers SET status=$2,
        greeted_at=CASE WHEN $2='sent' THEN now() ELSE greeted_at END,updated_at=now() WHERE user_id=$1`, [userId, status]);
    },
    async claimNotice(guildId, channelId) {
      const result = await query(`INSERT INTO nexabot_newyear_notices(guild_id,channel_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING guild_id`, [guildId, channelId]);
      return result.rows.length > 0;
    },
    async releaseNotice(guildId) {
      await query('DELETE FROM nexabot_newyear_notices WHERE guild_id=$1', [guildId]);
    },
    async hasNotice(guildId) {
      return (await query('SELECT 1 FROM nexabot_newyear_notices WHERE guild_id=$1', [guildId])).rows.length > 0;
    }
  };
}

/** Memóriabeli megvalósítás: tesztekhez, az SQL-adattárral azonos szerződéssel. */
function memoryRepo(clock = Date.now) {
  const countdowns = new Map();
  const subscribers = new Map();
  const notices = new Map();
  const copy = (row) => (row ? JSON.parse(JSON.stringify(row)) : null);
  return {
    _countdowns: countdowns, _subscribers: subscribers, _notices: notices,
    async ensureSchema() {},
    async getCountdown(guildId) { return copy(countdowns.get(guildId)); },
    async createCountdown({ guildId, channelId, messageId, greetingChannelIds, createdBy }) {
      const existing = countdowns.get(guildId);
      if (existing && !['lost', 'celebrated'].includes(existing.state)) return null;
      const row = {
        guild_id: guildId, channel_id: channelId, message_id: messageId,
        greeting_channel_ids: [...(greetingChannelIds || [])], greeted_channel_ids: [], state: 'active',
        created_by: createdBy, last_error: null, created_at: clock(), updated_at: clock(), celebrated_at: null
      };
      countdowns.set(guildId, row);
      return copy(row);
    },
    async moveCountdown(guildId, channelId, messageId, greetingChannelIds) {
      const row = countdowns.get(guildId);
      if (!row || !['active', 'lost'].includes(row.state)) return null;
      Object.assign(row, { channel_id: channelId, message_id: messageId, greeting_channel_ids: [...(greetingChannelIds || [])], state: 'active', last_error: null, updated_at: clock() });
      return copy(row);
    },
    async deleteCountdown(guildId) { const row = countdowns.get(guildId); countdowns.delete(guildId); return copy(row); },
    async listRunning() { return [...countdowns.values()].filter((r) => ['active', 'celebrating'].includes(r.state)).map(copy); },
    async claimCelebration(guildId) {
      const row = countdowns.get(guildId);
      if (!row) return null;
      if (row.state === 'active' || (row.state === 'celebrating' && row.updated_at < clock() - STALE_CLAIM_MS)) {
        row.state = 'celebrating'; row.updated_at = clock();
        return copy(row);
      }
      return null;
    },
    async markGreeted(guildId, channelId) { const row = countdowns.get(guildId); if (row) { row.greeted_channel_ids.push(channelId); row.updated_at = clock(); } },
    async finishCelebration(guildId) { const row = countdowns.get(guildId); if (row && row.state === 'celebrating') { row.state = 'celebrated'; row.celebrated_at = clock(); row.updated_at = clock(); } },
    async markLost(guildId, reason) { const row = countdowns.get(guildId); if (row && row.state === 'active') { row.state = 'lost'; row.last_error = String(reason || '').slice(0, 300); row.updated_at = clock(); } },
    async recordError(guildId, reason) { const row = countdowns.get(guildId); if (row) row.last_error = String(reason || '').slice(0, 300); },
    async subscribe(userId) {
      if (subscribers.has(userId)) return false;
      subscribers.set(userId, { user_id: userId, status: 'pending', attempts: 0, subscribed_at: clock(), greeted_at: null, updated_at: clock() });
      return true;
    },
    async unsubscribe(userId) { return subscribers.delete(userId); },
    async isSubscribed(userId) { return subscribers.has(userId); },
    async claimSubscriber() {
      const candidates = [...subscribers.values()]
        .filter((r) => r.attempts < MAX_ATTEMPTS && (r.status === 'pending' || (r.status === 'sending' && r.updated_at < clock() - STALE_CLAIM_MS)))
        .sort((a, b) => a.subscribed_at - b.subscribed_at || (a.user_id < b.user_id ? -1 : 1));
      const row = candidates[0];
      if (!row) return null;
      row.status = 'sending'; row.attempts += 1; row.updated_at = clock();
      return { user_id: row.user_id, attempts: row.attempts };
    },
    async finishSubscriber(userId, status) {
      const row = subscribers.get(userId);
      if (!row) return;
      row.status = status; row.updated_at = clock();
      if (status === 'sent') row.greeted_at = clock();
    },
    async claimNotice(guildId, channelId) { if (notices.has(guildId)) return false; notices.set(guildId, { channel_id: channelId }); return true; },
    async releaseNotice(guildId) { notices.delete(guildId); },
    async hasNotice(guildId) { return notices.has(guildId); }
  };
}

/* ------------------------------------------------------------------ */
/* Szolgáltatás                                                        */
/* ------------------------------------------------------------------ */

const errorCode = (error) => error?.code ?? error?.rawError?.code ?? null;
const PERMANENT_CHANNEL_ERRORS = new Set([10003, 10008, 50001, 50013]);
const NO_DM_ERRORS = new Set([50007, 10013]);

function createService({
  repo, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  targetMs = TARGET_MS, log = () => {}, isOwner = () => false, announcementChannelId = () => null
} = {}) {
  if (!repo) throw new Error('repo is required');
  let client = null;
  let busy = false;
  let timer = null;
  const nextEdit = new Map();

  const messageUrl = (row) => `https://discord.com/channels/${row.guild_id}/${row.channel_id}/${row.message_id}`;

  async function fetchChannel(id) {
    const channel = await client.channels.fetch(id);
    if (!channel) { const error = new Error('Unknown Channel'); error.code = 10003; throw error; }
    return channel;
  }

  async function refresh(row) {
    const due = nextEdit.get(row.guild_id) || 0;
    if (now() < due) return false;
    const left = targetMs - now();
    try {
      const channel = await fetchChannel(row.channel_id);
      await channel.messages.edit(row.message_id, countdownMessage(now(), targetMs));
      nextEdit.set(row.guild_id, now() + refreshDelay(left));
      return true;
    } catch (error) {
      const code = errorCode(error);
      if (code === 10008 || code === 10003) {
        await repo.markLost(row.guild_id, `A visszaszámláló üzenete vagy csatornája nem található (${code}).`);
        nextEdit.delete(row.guild_id);
        log('lost', row.guild_id, error);
      } else {
        await repo.recordError(row.guild_id, `Frissítési hiba: ${error?.message || code}`);
        nextEdit.set(row.guild_id, now() + (code === 50001 || code === 50013 ? 600000 : 60000));
        log('refresh_failed', row.guild_id, error);
      }
      return false;
    }
  }

  async function celebrate(row) {
    const claimed = await repo.claimCelebration(row.guild_id);
    if (!claimed) return false;
    const guildName = client.guilds?.cache?.get(row.guild_id)?.name || 'közösség';
    try {
      const channel = await fetchChannel(claimed.channel_id);
      await channel.messages.edit(claimed.message_id, celebrationEdit(guildName));
    } catch (error) {
      log('celebration_edit_failed', row.guild_id, error);
    }
    const targets = [...new Set([claimed.channel_id, ...(claimed.greeting_channel_ids || [])])];
    const done = new Set(claimed.greeted_channel_ids || []);
    let retry = false;
    for (const channelId of targets) {
      if (done.has(channelId)) continue;
      try {
        const channel = await fetchChannel(channelId);
        await channel.send(greetingMessage(guildName));
        await repo.markGreeted(row.guild_id, channelId);
      } catch (error) {
        const code = errorCode(error);
        log('greeting_failed', row.guild_id, error);
        if (PERMANENT_CHANNEL_ERRORS.has(code)) await repo.markGreeted(row.guild_id, channelId);
        else retry = true;
      }
      await sleep(EDIT_SPACING_MS);
    }
    if (!retry) await repo.finishCelebration(row.guild_id);
    nextEdit.delete(row.guild_id);
    return true;
  }

  async function drainSubscribers(limit = DM_BATCH) {
    let sent = 0;
    for (let i = 0; i < limit; i += 1) {
      const row = await repo.claimSubscriber();
      if (!row) break;
      try {
        const user = await client.users.fetch(row.user_id);
        await user.send(dmMessage(user.globalName || user.displayName || user.username));
        await repo.finishSubscriber(row.user_id, 'sent');
        sent += 1;
      } catch (error) {
        const code = errorCode(error);
        log('dm_failed', row.user_id, error);
        const final = NO_DM_ERRORS.has(code) || row.attempts >= MAX_ATTEMPTS;
        await repo.finishSubscriber(row.user_id, final ? 'failed' : 'pending');
      }
      await sleep(DM_SPACING_MS);
    }
    return sent;
  }

  async function tick() {
    if (busy || !client) return;
    busy = true;
    try {
      const t = now();
      const rows = await repo.listRunning();
      for (const row of rows) {
        if (t >= targetMs) await celebrate(row);
        else if (await refresh(row)) await sleep(EDIT_SPACING_MS);
      }
      if (t >= targetMs && t < targetMs + GRACE_AFTER_MS) await drainSubscribers();
    } catch (error) {
      log('tick_failed', null, error);
    } finally {
      busy = false;
    }
  }

  function start(readyClient) {
    if (client) return false;
    client = readyClient;
    repo.ensureSchema().then(() => tick()).catch((error) => log('schema_failed', null, error));
    timer = setInterval(() => { tick(); }, TICK_MS);
    timer.unref?.();
    return true;
  }

  function stop() { if (timer) clearInterval(timer); timer = null; client = null; }

  /* ----------------------------- parancsok ----------------------------- */

  const reply = (interaction, content) => interaction.reply({ content, flags: EPHEMERAL, allowedMentions: NO_MENTIONS });

  function canManage(interaction) {
    return Boolean(interaction.guild && (interaction.guild.ownerId === interaction.user.id
      || isOwner(interaction.user.id) || interaction.memberPermissions?.has('ManageGuild')));
  }

  function usableChannel(interaction, channel) {
    if (!channel || channel.guildId !== interaction.guildId || !channel.isTextBased?.() || channel.isThread?.()) {
      return 'Válassz egy szerveren lévő szöveges vagy hírcsatornát.';
    }
    const me = interaction.guild.members?.me;
    const permissions = channel.permissionsFor?.(me);
    if (!permissions?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) {
      return `A NEXA-nak a(z) <#${channel.id}> csatornában szüksége van a Csatorna megtekintése, Üzenetek küldése és Beágyazott linkek jogosultságra.`;
    }
    return null;
  }

  async function bestEffortDelete(channelId, messageId) {
    try {
      const channel = await fetchChannel(channelId);
      await channel.messages.delete(messageId);
      return true;
    } catch (error) {
      log('delete_failed', channelId, error);
      return false;
    }
  }

  async function handleManage(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'tajekoztatas') return handleNotice(interaction);
    if (!canManage(interaction)) return reply(interaction, 'Ehhez Szerver kezelése jogosultság szükséges.');
    const guildId = interaction.guildId;
    const existing = await repo.getCountdown(guildId);

    if (sub === 'allapot') {
      if (!existing) return reply(interaction, 'Ezen a szerveren még nincs visszaszámláló. Indítsd el a `/visszaszamlalo inditas` paranccsal.');
      const left = formatRemaining(targetMs - now(), { seconds: targetMs - now() <= 3600000 });
      const states = { active: '🟢 aktív', celebrating: '🎉 köszöntés folyamatban', celebrated: '✅ lezajlott', lost: '⚠️ az üzenet vagy csatorna elveszett' };
      return reply(interaction, [
        `Állapot: ${states[existing.state] || existing.state}`,
        `Csatorna: <#${existing.channel_id}>`,
        `Üzenet: ${messageUrl(existing)}`,
        existing.state === 'active' ? `Hátralévő idő: ${left}` : null,
        existing.last_error ? `Utolsó hiba: ${existing.last_error}` : null
      ].filter(Boolean).join('\n'));
    }

    if (sub === 'torles') {
      if (!existing) return reply(interaction, 'Nincs törölhető visszaszámláló ezen a szerveren.');
      await interaction.deferReply({ flags: EPHEMERAL });
      await repo.deleteCountdown(guildId);
      nextEdit.delete(guildId);
      const removed = await bestEffortDelete(existing.channel_id, existing.message_id);
      return interaction.editReply({ content: removed ? '🗑️ A visszaszámláló törölve.' : '🗑️ A visszaszámláló törölve a rendszerből. Az üzenetet nem tudtam eltávolítani (talán már nem létezik), töröld kézzel, ha még látszik.' });
    }

    if (sub === 'inditas') {
      if (now() >= targetMs) return reply(interaction, '🎉 Az újév már megérkezett, új visszaszámláló már nem indítható.');
      if (existing && ['active', 'celebrating'].includes(existing.state)) {
        return reply(interaction, `Ezen a szerveren már fut visszaszámláló: ${messageUrl(existing)}\nÁthelyezés: \`/visszaszamlalo athelyezes\`, törlés: \`/visszaszamlalo torles\`.`);
      }
      const channel = interaction.options.getChannel('csatorna') || interaction.channel;
      const extra = interaction.options.getChannel('koszonto_csatorna');
      for (const candidate of [channel, extra].filter(Boolean)) {
        const problem = usableChannel(interaction, candidate);
        if (problem) return reply(interaction, problem);
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      const sent = await channel.send(countdownMessage(now(), targetMs));
      const row = await repo.createCountdown({
        guildId, channelId: channel.id, messageId: sent.id,
        greetingChannelIds: [...new Set([channel.id, extra?.id].filter(Boolean))], createdBy: interaction.user.id
      });
      if (!row) {
        await bestEffortDelete(channel.id, sent.id);
        return interaction.editReply({ content: 'Közben már elindult egy visszaszámláló ezen a szerveren, ezért nem hoztam létre újat.' });
      }
      nextEdit.set(guildId, now() + refreshDelay(targetMs - now()));
      return interaction.editReply({ content: `✅ A visszaszámláló elindult: ${messageUrl(row)}\nÉjfélkor magától ünnepi köszöntővé alakul.` });
    }

    if (sub === 'athelyezes') {
      if (!existing || !['active', 'lost'].includes(existing.state)) return reply(interaction, 'Nincs áthelyezhető visszaszámláló ezen a szerveren.');
      if (now() >= targetMs) return reply(interaction, '🎉 Az újév már megérkezett, a visszaszámláló nem helyezhető át.');
      const channel = interaction.options.getChannel('csatorna', true);
      const problem = usableChannel(interaction, channel);
      if (problem) return reply(interaction, problem);
      await interaction.deferReply({ flags: EPHEMERAL });
      const sent = await channel.send(countdownMessage(now(), targetMs));
      const greeting = [...new Set([channel.id, ...(existing.greeting_channel_ids || []).filter((id) => id !== existing.channel_id)])];
      const moved = await repo.moveCountdown(guildId, channel.id, sent.id, greeting);
      if (!moved) {
        await bestEffortDelete(channel.id, sent.id);
        return interaction.editReply({ content: 'Az áthelyezés nem sikerült, mert a visszaszámláló állapota közben megváltozott.' });
      }
      await bestEffortDelete(existing.channel_id, existing.message_id);
      nextEdit.set(guildId, now() + refreshDelay(targetMs - now()));
      return interaction.editReply({ content: `📦 A visszaszámláló áthelyezve: ${messageUrl(moved)}` });
    }
    return reply(interaction, 'Ismeretlen alparancs.');
  }

  async function handleNotice(interaction) {
    if (!isOwner(interaction.user.id)) return reply(interaction, 'Ezt az alparancsot csak a NEXA tulajdonosa használhatja.');
    const actually = interaction.options.getBoolean('kuldes') === true;
    await interaction.deferReply({ flags: EPHEMERAL });
    const result = { eligible: 0, sent: 0, already: 0, skipped: 0, failed: 0 };
    for (const guild of client.guilds.cache.values()) {
      const channelId = announcementChannelId(guild);
      if (!channelId) { result.skipped += 1; continue; }
      if (await repo.hasNotice(guild.id)) { result.already += 1; continue; }
      result.eligible += 1;
      if (!actually) continue;
      if (!(await repo.claimNotice(guild.id, channelId))) { result.already += 1; continue; }
      try {
        const channel = await fetchChannel(channelId);
        await channel.send(leaderNotice());
        result.sent += 1;
      } catch (error) {
        await repo.releaseNotice(guild.id);
        result.failed += 1;
        log('notice_failed', guild.id, error);
      }
      await sleep(1000);
    }
    const head = actually ? 'Tájékoztató elküldve' : 'Előnézet (semmi nem lett elküldve)';
    return interaction.editReply({
      content: `${head}\nCímzett szerverek: ${result.eligible}\nElküldve: ${result.sent}\nMár megkapta: ${result.already}\nNincs bejelentési csatorna: ${result.skipped}\nSikertelen: ${result.failed}${actually ? '' : '\n\nTényleges küldés: `/visszaszamlalo tajekoztatas kuldes:igen`'}`
    });
  }

  async function handleSubscription(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'feliratkozas') {
      if (now() >= targetMs) return reply(interaction, '🎉 Az újév már megérkezett, erre már nem lehet feliratkozni.');
      const added = await repo.subscribe(interaction.user.id);
      return reply(interaction, added
        ? '🎆 Feliratkoztál! Éjfélkor privát újévi üdvözletet küldök neked. (Győződj meg róla, hogy a szerverektől érkező privát üzenetek engedélyezettek.) Leiratkozás: `/ujev-ertesites leiratkozas`.'
        : 'Már fel vagy iratkozva. 🎉');
    }
    const removed = await repo.unsubscribe(interaction.user.id);
    return reply(interaction, removed ? 'Leiratkoztál, nem küldök privát újévi üdvözletet.' : 'Nem voltál feliratkozva.');
  }

  async function handleInteraction(interaction) {
    try {
      if (interaction.commandName === 'ujev-ertesites') return await handleSubscription(interaction);
      if (!interaction.inGuild?.() && interaction.options.getSubcommand() !== 'tajekoztatas') {
        return await reply(interaction, 'Ez a parancs csak szerveren használható.');
      }
      return await handleManage(interaction);
    } catch (error) {
      log('command_failed', interaction.guildId, error);
      const content = 'A művelet most nem sikerült. Próbáld újra később.';
      if (interaction.deferred || interaction.replied) await interaction.editReply({ content }).catch(() => {});
      else await reply(interaction, content).catch(() => {});
    }
  }

  return { start, stop, tick, refresh, celebrate, drainSubscribers, handleInteraction, repo, _nextEdit: nextEdit };
}

/* ------------------------------------------------------------------ */
/* Éles bekötés (lusta betöltés, hogy a tesztek ne igényeljék a discord.js-t) */
/* ------------------------------------------------------------------ */

/** Tesztelés: a NEXA_NEWYEAR_TEST_TARGET_MS csak a valódi céldátumnál KORÁBBI időpontot fogadja el. */
function resolveTargetMs(env = process.env) {
  const value = Number(env.NEXA_NEWYEAR_TEST_TARGET_MS);
  return Number.isFinite(value) && value > 0 && value < TARGET_MS ? value : TARGET_MS;
}

let singleton = null;
function service() {
  if (singleton) return singleton;
  const config = require('./config');
  const telemetry = require('./telemetry');
  singleton = createService({
    targetMs: resolveTargetMs(),
    repo: sqlRepo(async (sql, values = []) => {
      const result = await config.dbQuery(sql, values);
      if (!result) throw new Error('Az adatbázis nem elérhető.');
      return result;
    }),
    isOwner: (id) => config.isBotOwner(id),
    announcementChannelId: (guild) => {
      const configured = config.getGuildConfig(guild.id)?.channels?.announcements;
      const canSend = ch => ch && [0,5].includes(ch.type) && ch.permissionsFor?.(guild.members.me)?.has(['ViewChannel','SendMessages','EmbedLinks']);
      const channels = [...guild.channels.cache.values()];
      const named = channels.filter(ch => /bejelent|közlemény|kozlemeny|hírek|hirek|announcement|news|general|általános|altalanos|chat|cseveg/i.test(ch.name || ''));
      return [guild.channels.cache.get(configured), guild.systemChannel, ...named].find(canSend)?.id || null;
    },
    log: (event, id, error) => {
      console.error(`[new-year] ${event}${id ? ` (${id})` : ''}:`, error?.message || error);
      telemetry.recordError(error instanceof Error ? error : new Error(String(error)), { command: `new_year_${event}`, guildId: /^\d{15,25}$/.test(String(id)) ? String(id) : undefined }).catch(() => {});
    }
  });
  return singleton;
}

module.exports = {
  TIMEZONE, TARGET_MS, GRACE_AFTER_MS,
  resolveTargetMs, zonedTimeToUtc, breakdown, formatRemaining, refreshDelay,
  countdownMessage, celebrationEdit, greetingMessage, dmMessage, leaderNotice,
  webBanner, webBannerVisible,
  buildCommand, buildSubscriptionCommand, buildCommands, isNewYearCommand,
  SCHEMA, sqlRepo, memoryRepo, createService,
  start: (client) => service().start(client),
  handleInteraction: (interaction) => service().handleInteraction(interaction)
};
