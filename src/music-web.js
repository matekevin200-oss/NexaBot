'use strict';

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { localeFor } = require('./i18n');
const player = require('./music-player');
const companion = require('./music-companion');
const { audiusArt } = require('./music-sources');
const { WATCH_TOGETHER } = require('./music-youtube');

const SNOWFLAKE = /^\d{16,22}$/;
const VOICE_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect];
const ART_HOSTS = new Set(['i.scdn.co', 'mosaic.scdn.co', 'i.ytimg.com', 'img.youtube.com']);
const ACTIONS = new Set(['search', 'play', 'toggle', 'pause', 'resume', 'previous', 'skip', 'stop', 'shuffle', 'volume', 'loop', 'clearqueue', 'join', 'leave', '247', 'settings']);
const STATES = new Set(['idle', 'connecting', 'playing', 'paused', 'error', 'private']);
const LOOP_MODES = new Set(['off', 'track', 'queue']);

const STYLE = `<style>
.nexa-music .music-share{display:grid;gap:12px;padding:17px;border-radius:14px;border:1px solid var(--music-border);background:var(--soft,#172744);scroll-margin-top:100px}
.nexa-music .music-share[data-active]{border-color:#5ed6c4}
.nexa-music .music-share :is(p,output){font-size:.92rem;line-height:1.55}
.nexa-music .music-share a{color:var(--mint,#88cdff);font-weight:600}
.nexa-music .music-share [hidden]{display:none!important}
.nexa-music .music-share output:empty{display:none}
.nexa-music{--music-ink:#eff3ff;--music-muted:#b1bfdf;--music-border:#344265;--music-panel:#151d32;--music-accent:#a8acff;display:grid;gap:14px;min-width:0;color:var(--music-ink)}
.nexa-music :is(h1,h2,h3,p,ol,dl,dd){margin:0;min-width:0;overflow-wrap:anywhere}
.nexa-music .music-card,.nexa-music .music-hero{border:1px solid var(--music-border);border-radius:16px;padding:clamp(14px,3vw,25px);min-width:0;background:var(--music-panel);display:grid;align-content:start;gap:13px}
.nexa-music .music-hero{background:radial-gradient(ellipse at 74% -35%,#463d81 0,transparent 71%),linear-gradient(125deg,#182847,#171b33);border-color:#495a8a}
.nexa-music .music-hero h1{font-size:clamp(26px,4vw,36px);line-height:1.16}
.nexa-music .btn:has(svg){display:inline-flex;align-items:center;justify-content:center;gap:7px}
.nexa-music [data-status=paused] [data-music-toggle] path:first-child,.nexa-music [data-status]:not([data-status=paused]) .music-resume{display:none}
.nexa-music .music-titlebar,.nexa-music .music-actions,.nexa-music .music-inline{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.nexa-music .music-titlebar{justify-content:space-between}
.nexa-music .music-timeline:not([hidden]){display:flex;align-items:center;gap:12px;margin:6px 0 12px;color:#d9e3ff;font-size:.86rem;font-variant-numeric:tabular-nums}
.nexa-music .music-timeline span{white-space:nowrap;flex:none}
.nexa-music .music-timeline progress{display:block;flex:1;width:auto;min-width:0;height:7px;accent-color:#7fdafa}
.nexa-music .music-now{display:grid;grid-template-columns:clamp(68px,13vw,118px) minmax(0,1fr);align-items:center;gap:14px}
.nexa-music .music-now h2{color:#f7f8ff;font-size:clamp(19px,4vw,30px);line-height:1.2}
.nexa-music .music-art{aspect-ratio:1;border:1px solid #5366a0;background:linear-gradient(145deg,#293656,#534997);border-radius:13px;overflow:hidden;display:grid;place-items:center;font-size:clamp(29px,6vw,48px);font-weight:600;color:#d9deff}
.nexa-music .music-art img{height:100%;width:100%;object-fit:cover}
.nexa-music .music-state{display:inline-flex;align-items:center;gap:7px;min-height:32px;padding:3px 11px;background:#282c53;border:1px solid #535989;border-radius:20px;font-size:.81rem;font-weight:650;color:#efeaff}
.nexa-music .music-state::before{content:'';width:7px;height:7px;background:#ac9bff;border-radius:50%}
.nexa-music [data-status=playing] .music-state::before{background:#75d8ef}
.nexa-music [data-status=error] .music-state::before{background:#f3b486}
.nexa-music .music-muted,.nexa-music label,.nexa-music small{color:var(--music-muted);line-height:1.5}
.nexa-music .music-facts{display:flex;gap:13px;flex-wrap:wrap;margin-top:8px;font-size:.84rem;color:var(--music-muted)}
.nexa-music .music-grid{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);gap:14px;min-width:0}
.nexa-music .music-card:nth-child(2){border-top-color:#638db7}
.nexa-music .music-form,.nexa-music .music-field{display:grid;gap:8px;min-width:0}
.nexa-music .music-controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}
.nexa-music :is(button,input,select,textarea):not([type=checkbox]){min-height:40px}
.nexa-music :is(input,textarea,select){max-width:100%;min-width:0}
.nexa-music button.btn{flex:0 1 auto;padding:8px 13px;font-size:.86rem;line-height:1.3;border-radius:10px;font-weight:650;cursor:pointer;background:#a5ecfa;border:1px solid #a5ecfa;color:#0b223d}
.nexa-music button.btn.secondary{background:#213155;color:#e3eaff;border-color:#485b88}
.nexa-music button.btn[value=stop]{background:#41243b;color:#ffcfda;border-color:#814861}
.nexa-music button.btn:hover:not(:disabled){filter:brightness(1.13)}
.nexa-music button.btn:disabled{opacity:.55;cursor:progress}
.nexa-music :is(input[type=search],select,textarea){background:#0d162d;padding:10px 12px;border:1px solid #485b88;border-radius:10px;color:#eff3ff;font-size:.95rem}
.nexa-music input[type=search]::placeholder{color:#9eafce}
.nexa-music input[type=range]{accent-color:#86dff6;margin:0}
.nexa-music .music-timeline progress{appearance:none;overflow:hidden;border:none;border-radius:8px;background:#334366}
.nexa-music progress::-webkit-progress-bar{background:#334366}
.nexa-music progress::-webkit-progress-value{background:linear-gradient(to right,#a99aff,#7be8f9);border-radius:8px}
.nexa-music .music-hero .music-actions{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px}
.nexa-music .music-hero .music-actions button{padding:9px 5px}
@media(max-width:720px){.nexa-music .music-hero .music-actions{grid-template-columns:repeat(6,minmax(0,1fr))}.nexa-music .music-hero .music-actions button{grid-column:span 2}.nexa-music .music-hero .music-actions button:nth-child(n+4){grid-column:span 3}}
.nexa-music button:focus-visible,.nexa-music :is(input,select,textarea,summary):focus-visible{outline:2px solid #91d6f5;outline-offset:3px}
.nexa-music .music-list{padding:0 0 0 24px;display:grid;gap:4px;max-height:300px;overflow:auto}
.nexa-music .music-list li{padding:6px;border-bottom:1px solid #2b3a5b}
.nexa-music .music-list small{display:block}
.nexa-music .music-results{display:grid;gap:6px;min-width:0}
.nexa-music .music-result{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;text-align:left;gap:3px 10px;border:1px solid var(--music-border);border-radius:10px;background:#1c2945;color:var(--music-ink);padding:10px 12px;cursor:pointer}
.nexa-music .music-result:hover{background:#293965;border-color:#909afa}
.nexa-music .music-result img{grid-column:1;grid-row:1/3;width:46px;height:46px;object-fit:cover;border-radius:6px}
.nexa-music .music-result strong,.nexa-music .music-result small{grid-column:2;overflow-wrap:anywhere;min-width:0}
.nexa-music .music-result span{grid-column:3;grid-row:1/3;color:#b9c9ff;font-weight:600}
.nexa-music .music-roles{max-height:156px;overflow:auto;display:grid;gap:8px;border:1px solid #3c4b71;border-radius:8px;padding:10px}
.nexa-music .music-roles label,.nexa-music .music-check{display:flex;align-items:start;gap:7px;min-width:0;overflow-wrap:anywhere}
.nexa-music :is(p[data-music-feedback],p[data-music-sync]):empty{display:none}
.nexa-music [data-kind=error]{color:#ffc49f}
.nexa-music details>summary{cursor:pointer;color:var(--music-accent);padding:4px}
.nexa-music details[open]>summary{margin-bottom:10px}
.nexa-music [hidden]{display:none!important}
@media(max-width:720px){.nexa-music .music-grid,.nexa-music .music-controls{grid-template-columns:1fr}}
.music-drop{padding:18px;border:1px dashed var(--music-accent);background:var(--soft,#ffffff07);border-radius:11px;cursor:pointer}
.nexa-music .music-drop :is(strong,span){display:block}
.music-drop strong{color:var(--music-ink);font-size:16px}
.music-drop input{width:100%;margin-top:12px}
.music-drop input::file-selector-button{padding:6px 12px;border:none;border-radius:6px;background:var(--music-accent);color:#06150f;margin-right:10px;cursor:pointer}
.music-drop.over{outline:2px solid var(--music-accent)}
.nexa-music .music-next{font-size:14px;color:var(--music-muted)}
.music-stage{width:100vw;max-width:none;height:100dvh;max-height:none;inset:0;margin:0;padding:clamp(16px,5vw,70px);border:0;
  background:radial-gradient(ellipse at 30% center,color-mix(in srgb,var(--music-accent) 10%,transparent),transparent 65%),var(--ink,#0b1425);color:var(--music-ink)}
.music-stage[open]{display:grid;align-items:safe center;justify-items:center;overflow:auto;overscroll-behavior:contain}
.music-stage::backdrop{background:var(--ink,#0b1425)}
body:has(.music-stage[open]){overflow:hidden}
.nexa-music .music-stage .music-hero{width:min(100%,1020px);gap:clamp(14px,3.8vh,40px)}
.music-stage .music-now{grid-template-columns:min(32vw,44vh,360px) minmax(0,1fr);gap:clamp(16px,5vw,62px)}
.music-stage .music-art{position:relative;isolation:isolate}
.music-stage .music-art::before{content:'';position:absolute;inset:0;z-index:-1;background:repeating-radial-gradient(circle,#111e2c 0 2px,#ffffff26 2px 3px),conic-gradient(#102033,#375468,#102033,#375468,#102033)}
.music-stage .music-art>:is(img,span){position:absolute;inset:17%;width:66%;height:66%;border-radius:50%;overflow:hidden;display:grid;place-items:center}
.music-stage .music-art img{object-fit:cover}
.music-art [data-music-art-empty] img{filter:hue-rotate(-34deg) saturate(.82)}
.music-stage .music-next{font-size:16px}
.music-stage .music-facts{margin-top:20px;gap:14px 36px}
.music-stage .music-facts dd{font-size:19px;color:var(--music-ink)}
@layer evolution{
  .n6 .n6-content .music-stage .music-hero{background:none!important;padding:0!important;border:0!important;box-shadow:none!important}
  .n6 .n6-content .music-stage .music-hero .music-art{border-radius:50%!important;border-color:var(--line)!important;box-shadow:0 12px 40px #01071670!important}
  .n6 .n6-content .music-stage .music-hero .music-now h2{font-size:clamp(27px,4.4vw,63px)!important;letter-spacing:-.05em!important}
  .n6 .n6-content .music-stage .music-hero .music-now p{font-size:clamp(16px,2.4vw,27px)!important;margin:8px 0!important;color:var(--mint)!important}
}
@media(max-width:680px){
  .music-stage .music-now{grid-template-columns:1fr;text-align:center}
  .music-stage .music-art{width:min(55vw,28vh);margin:auto}
  .music-stage .music-facts{justify-content:center;margin-top:12px}
  .music-stage .music-inline{width:100%;justify-content:space-between}
  .music-stage .music-titlebar>.label{display:none}
}
@keyframes nexa-record{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:no-preference){
  body[data-mode=auto] .music-stage[open] [data-status=playing] .music-art::before{animation:nexa-record 14s linear infinite}
}
@media(prefers-reduced-motion:reduce){.nexa-music *{animation:none!important;transition:none!important}}
</style>`;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function failure(status, message, hungarian) {
  return Object.assign(new Error(message), { status, hungarian });
}

async function memberFor(guild, actorId) {
  if (!guild || guild.available === false || !SNOWFLAKE.test(actorId || '')) {
    throw failure(403, 'You need access to this server.', 'Ehhez a szerverhez hozzáférés szükséges.');
  }
  // The dashboard route refreshes authorization before entering this module.
  const member = await guild.members.fetch({ user: actorId }).catch(() => null);
  if (!member || member.user?.bot) {
    throw failure(403, 'You need access to this server.', 'Ehhez a szerverhez hozzáférés szükséges.');
  }
  return member;
}

function artworkUrl(value) {
  if (typeof value !== 'string' || value.length > 1000) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && ART_HOSTS.has(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

function trackForBrowser(track) {
  if (!track) return null;
  return {
    title: String(track.title || '').slice(0, 180),
    artist: String(track.artist || '').slice(0, 140),
    durationMs: Number.isFinite(track.durationMs) && track.durationMs > 0 ? track.durationMs : null,
    artworkUrl: artworkUrl(track.artworkUrl) || audiusArt(track.artworkUrl)
  };
}

function browserPlayer(guild, member, snapshot) {
  const view = snapshot || {};
  const voice = view.channelId ? guild.channels.cache.get(view.channelId) : null;
  const hidden = Boolean(view.channelId && !voice?.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel));
  return {
    status: hidden ? 'private' : STATES.has(view.status) ? view.status : 'idle',
    current: hidden ? null : trackForBrowser(view.current),
    elapsedMs: hidden || !view.current ? 0 : Math.max(0,Number(view.elapsedMs)||0),
    queue: hidden || !Array.isArray(view.queue) ? [] : view.queue.slice(0, 50).map(trackForBrowser).filter(Boolean),
    queueLength: hidden || !Array.isArray(view.queue) ? 0 : view.queue.length,
    volume: Number.isFinite(view.volume) ? Math.min(200, Math.max(0, view.volume)) : 100,
    loop: LOOP_MODES.has(view.loop) ? view.loop : 'off',
    channel: hidden ? null : voice?.name || null
  };
}

async function state(guild, actorId, channelId) {
  const member = await memberFor(guild, actorId);
  const room = channelId || member.voice?.channelId;
  return { player: browserPlayer(guild, member, player.snapshot(guild.id, room)) };
}

function approvedLinks(value) {
  const links = {}, titles = {};
  const entries = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (entries.length > 50) throw failure(400, 'Enter up to 50 audio mappings.', 'Legfeljebb 50 hangforrás-hozzárendelés adható meg.');
  for (const entry of entries) {
    const [page, audio, label, extra] = entry.split(/\s*\|\s*/);
    if (!page || !audio || extra !== undefined) {
      throw failure(400, 'Enter one provider URL and audio URL per line, separated by |.', 'Soronként egy szolgáltatói linket és egy hang URL-t adj meg, | jellel elválasztva.');
    }
    if (!/^https:\/\//i.test(page) || !/^https:\/\//i.test(audio)) {
      throw failure(400, 'Mappings must use two HTTPS URLs.', 'A hozzárendelés mindkét linkjének HTTPS URL-nek kell lennie.');
    }
    if (Object.hasOwn(links, page)) {
      throw failure(400, 'A provider URL can have only one audio mapping.', 'Egy szolgáltatói linkhez egy hangforrás tartozhat.');
    }
    links[page] = audio;
    if (label) titles[page] = label;
  }
  return { sourceLinks:links, sourceTitles:titles };
}

let receiving = 0;
async function receiveFile(guild, actorId, request, readRawBody) {
  const { MAX_UPLOAD } = require('./music-sources');
  const length = Number(request.headers['content-length']);
  if (!Number.isSafeInteger(length) || length < 32 || length > MAX_UPLOAD) {
    throw failure(413,'Choose an audio file up to 12 MB.','Legfeljebb 12 MB-os hangfájlt válassz.');
  }
  const channelId = request.headers['x-nexa-room'] || undefined;
  let name;
  try { name = decodeURIComponent(request.headers['x-nexa-name'] || ''); } catch {}
  if (!name || name.length>240 || /[\x00-\x1f\\/]/.test(name) || (channelId && !SNOWFLAKE.test(channelId)) ||
      request.headers['content-type'] !== 'application/octet-stream') {
    throw failure(400,'Invalid music upload.','Érvénytelen hangfeltöltés.');
  }
  if (receiving >= 2) throw failure(429,'Another upload is in progress. Try again shortly.',
    'Másik feltöltés folyamatban. Próbáld újra hamarosan.');
  receiving++;
  try {
    const bytes=await readRawBody(request,MAX_UPLOAD);
    if (bytes.length!==length) throw failure(400,'Incomplete audio file.','Hiányos hangfájl.');
    await player.act(guild,actorId,'play',{channelId,audio:{name,bytes}});
    return state(guild,actorId,channelId);
  } finally { receiving--; }
}

async function mutate(guild, actorId, form) {
  const video = require('./music-youtube').youtubeLink(form.get('input'));
  const action = video && form.get('action') === 'search' ? 'play' : form.get('action');
  if (!ACTIONS.has(action)) throw failure(400, 'Unknown music action.', 'Ismeretlen zenei művelet.');
  const channelId = form.get('channelId') || undefined;
  if (action === 'search') {
    const results = await player.search(guild, actorId, form.get('input'), { channelId });
    return { ...await state(guild, actorId, channelId), results };
  }
  const input = {
    play: () => ({ input: video || form.get('input'), choice: form.get('choice') }),
    volume: () => ({ value: Number(form.get('value') || NaN) }),
    loop: () => ({ value: form.get('value') }),
    '247': () => ({ enabled: form.get('enabled') === '1', channelId: form.get('channelId') || undefined, stayWhenEmpty: form.get('stayWhenEmpty') === '1' }),
    settings: () => ({
      djRoleIds: form.getAll('djRoleIds'), requireSameVoice: form.get('requireSameVoice') === '1',
      sourceHosts: String(form.get('sourceHosts') || '').split(/[\s,]+/).filter(Boolean),
      ...approvedLinks(form.get('sourceLinks'))
    })
  };
  if (action === 'settings') await player.canManage(guild, actorId);
  try { await player.act(guild, actorId, action, { channelId, ...input[action]?.() }); }
  catch (error) {
    const query=action==='play' && player.alternativeQuery(error);
    if (!query) throw error;
    const results=await player.search(guild,actorId,query,{channelId,videoFallback:!!error.videoId}).catch(()=>null);
    if (!results?.length) throw error;
    return {...await state(guild,actorId,channelId),results};
  }
  return state(guild, actorId, channelId);
}

function lengthText(value) {
  if (!value) return '—';
  const seconds = Math.floor(value / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function channelSelect(channels, selected, placeholder) {
  return `<select name="channelId"><option value="">${esc(placeholder)}</option>${channels.map(channel =>
    `<option value="${esc(channel.id)}"${selected === channel.id ? ' selected' : ''}>${esc(channel.name)}</option>`
  ).join('')}</select>`;
}

const controls = {
  previous: 'M6 5v14M19 5 9 12l10 7Z',
  skip: 'M18 5v14M5 5l10 7-10 7Z',
  toggle: 'M8 5v14m8-14v14',
  stop: 'M5 5h14v14H5Z',
  shuffle: 'M3 6h2q3 0 7 6t7 6h2l-3-3m3 3-3 3M3 18h2q2 0 4-2m6-8q2-2 4-2h2l-3-3m3 3-3 3',
  leave: 'M11 4H4v16h7m-1-8h11m-5-5 5 5-5 5'
};
function submit(label, action, secondary = true, extra = '') {
  const svg = controls[action] ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${controls[action]}"/>
    ${action === 'toggle' ? '<path d="M6 4l13 8-13 8Z" class="music-resume"/>' : ''}</svg>` : '';
  return `<button type="submit" class="btn${secondary ? ' secondary' : ''}"${action ? ` name="action" value="${esc(action)}"` : ''}${extra}>${svg}${esc(label)}</button>`;
}

async function render(guild, session, { readOnly = false } = {}) {
  const member = await memberFor(guild, session.user.id);
  const owner = member.id === guild.ownerId;
  const manager = owner || Boolean(member.permissions?.has(PermissionFlagsBits.ManageGuild));
  const language = ['hu','en'].includes(session.language) ? session.language : localeFor(guild);
  const t = (hu, en) => language === 'hu' ? hu : en;
  const view = browserPlayer(guild, member, player.snapshot(guild.id, member.voice?.channelId));
  const invite = manager && !readOnly ? companion.invite(guild) : null;
  const settings = !readOnly && manager ? await player.getSettings(guild.id) : null;
  const channels = [...guild.channels.cache.values()].filter(channel => channel.type === ChannelType.GuildVoice &&
    channel.permissionsFor(member)?.has(VOICE_PERMISSIONS)).sort((a, b) => a.rawPosition - b.rawPosition || a.name.localeCompare(b.name, language));
  const roles = settings ? [...guild.roles.cache.values()].filter(role => role.id !== guild.id && !role.managed)
    .sort((a, b) => b.position - a.position) : [];
  const route = `/dashboard/guild/${guild.id}/music`;
  const form = action => `<form method="post" action="${route}" class="music-form" data-music-form><input type="hidden" name="csrf" value="${esc(session.csrf)}">${action ? `<input type="hidden" name="action" value="${esc(action)}">` : ''}`;
  const states = {
    idle: t('Tétlen', 'Idle'), connecting: t('Csatlakozás', 'Connecting'), playing: t('Lejátszás', 'Playing'),
    paused: t('Szünetel', 'Paused'), error: t('Lejátszási hiba', 'Playback error'), private: t('Privát hangcsatorna', 'Private voice channel')
  };
  const labels = {
    states, empty: t('Nincs aktív zeneszám', 'Nothing playing'), emptyQueue: t('A várólista üres.', 'The queue is empty.'),
    results: t('Válassz számot a lejátszáshoz', 'Pick a track to play'),
    copy:t('Link másolása','Copy link'), copied:t('Link másolva','Link copied'),
    selectLink:t('Másold ki a kijelölt linket.','Copy the selected link.'),
    alternatives: t('A link hangja nem érhető el. Válassz a találatok közül.', 'Audio from this link is unavailable. Choose a result.'),
    liveUnsupported:t('Használj asztali Chrome-ot vagy Edge-et a laphanghoz.','Use desktop Chrome or Edge to share tab audio.'),
    liveTab:t('Egy böngészőlapot válassz, és engedélyezd a lap hangját.','Select a browser tab and enable tab audio.'),
    liveJoining:t('Csatlakozás a saját hangcsatornádhoz…','Connecting to your voice channel…'),
    liveBusy:t('Már szól valami. Várd meg a végét vagy állítsd le a lejátszást.','The player is busy. Wait for the track to finish or stop playback.'),
    liveWaiting:t('A megosztás aktív, még nem érkezett hang. Indítsd el a zenét a kiválasztott lapon és ellenőrizd a némítást.','Sharing is active, waiting for sound. Start playback in the selected tab and check that it is unmuted.'),
    liveOn:t('A NEXA hangot kap a kiválasztott lapról. A zenét azon a lapon vezéreld.','NEXA is receiving audio from the selected tab. Control playback in that tab.'),
    liveOff:t('A hangmegosztás véget ért.','Audio sharing ended.'),
    liveError:t('Nem sikerült a hangátvitel. Ellenőrizd a hangcsatornát, a DJ-jogot és a böngésző engedélyét.','Could not share audio. Check your voice channel, DJ access and browser permission.'),
    uploading:t('Hangfájl küldése a lejátszónak…','Sending audio to the player…'),
    large:t('Legfeljebb 12 MB-os hangfájlt válassz.','Choose an audio file up to 12 MB.'),
    next:t('Következik','Up next'), stage:t('Színpad','Stage'), closeStage:t('Vissza a lejátszóhoz','Back to player'),
    opening: t('Hangforrás megnyitása…','Opening audio source…'),
    searching: t('Zeneszámok keresése…', 'Searching for tracks…'), play: t('Lejátszás', 'Play'),
    added: t('A számot hozzáadtam a lejátszáshoz.', 'Track added to playback.'),
    saved: t('Beállítások mentve.', 'Settings saved.'), failure: t('A művelet nem sikerült.', 'The action failed.'),
    disconnected: t('A kapcsolat szünetel. A felület újrapróbálja.', 'The connection is interrupted. The page will retry.'),
    forbidden: t('A felület használatához jelentkezz be újra vagy ellenőrizd a jogosultságod.', 'Sign in again or check your permission to use this page.'),
    pause: t('Szünet', 'Pause'), resume: t('Folytatás', 'Resume')
  };
  const playToolbar = readOnly ? '' : `${form()}<div class="music-actions">
    ${submit(t('Előző','Previous'), 'previous')}
    ${submit(view.status === 'paused' ? labels.resume : labels.pause, 'toggle', false, ' data-music-toggle')}
    ${submit(t('Következő','Next'), 'skip')}
    ${submit(t('Leállítás','Stop'), 'stop')}
    ${submit(t('Kilépés','Leave voice'), 'leave')}
  </div></form>`;
  const add = readOnly ? '' : `<section class="music-card"><h2>${t('Lejátszás indítása', 'Start playback')}</h2>
    ${form()}<label class="music-field">${t('Számcím, előadó vagy hangforrás linkje', 'Track, artist or audio URL')}<input type="search" name="input" placeholder="${t('Milyen zenét hallgatnál?', 'What would you like to hear?')}" maxlength="1000" required data-music-input></label>
    <label class="music-field">${t('Hangcsatorna', 'Voice channel')}${channelSelect(channels, '', t('Saját hangcsatorna', 'Your voice channel'))}</label>
    <div class="music-actions">${submit(t('Keresés','Search'), 'search', false)}${submit(t('Lejátszás', 'Play'), 'play')}${submit(t('Csatlakozás', 'Join voice'), 'join', true, ' formnovalidate')}</div>
    <small>${t('Lépj be egy hangcsatornába, majd illeszd be a YouTube-linket (Ctrl+V). A kijelölt szám azonnal indul vagy a sorba kerül. Rádiólinkből is csak ezt az egy számot kérjük.',
      'Join voice, then paste a YouTube link (Ctrl+V) to play or queue the selected track. Radio links add only that track.')}</small>
    <div class="music-results" data-music-results aria-live="polite" hidden></div>
    </form>
    <div class="music-share" data-music-together hidden>
      <h3>Watch Together</h3>
      <p>${t('A hangcsatornában nyisd meg a 🚀 Alkalmazások menüt, indítsd el a Watch Togethert, és illeszd be a linket. A többiek a Csatlakozás gombbal léphetnek be. Hangmegosztás nem kell.',
        'Open 🚀 Apps in voice, start Watch Together and paste this link. Others can select Join. No audio sharing is needed.')}</p>
      <label class="music-field">${t('YouTube-link','YouTube link')}<input type="text" readonly data-music-video></label>
      <div class="music-actions"><button type="button" class="btn" data-music-copy>${labels.copy}</button>
        <a target="_blank" rel="noopener noreferrer" href="${WATCH_TOGETHER}">${t('Watch Together adatlap','About Watch Together')} ↗</a></div>
      <output data-music-copied role="status"></output>
    </div>
    <div class="music-share">
      <h3>🎧 NEXA DJ</h3>
      <p>${t('Egy megosztással több számot is kérhettek a Discordon. Maradj a hangcsatornában és hagyd nyitva a DJ lapot.','Share once and request more videos from Discord. Stay in voice and keep the DJ tab open.')}</p>
      <a class="btn" target="_blank" rel="noopener" href="${route}/dj">${t('DJ-mód megnyitása','Open DJ mode')} ↗</a>
    </div>
    <div class="music-share" id="share" data-music-share>
      <h3>${t('Böngészőlap hangja','Share tab audio')}</h3>
      <p>${t('Maradj a saját Discord-hangcsatornádban. Chrome-ban vagy Edge-ben válassz egy másik lapot, és kapcsold be a lap hangját. Csak olyan hangot ossz meg, amit továbbíthatsz.',
        'Stay in your Discord voice channel. In desktop Chrome or Edge, select another tab with tab audio enabled. Only share audio you have permission to broadcast.')}</p>
      <a data-music-original hidden target="_blank" rel="noopener noreferrer">${t('Videó megnyitása új lapon','Open video in a new tab')} ↗</a>
      <div class="music-actions">
        <button class="btn secondary" data-music-broadcast type="button">${t('Lap kiválasztása és megosztás','Choose tab and share')}</button>
        <button class="btn danger" data-music-end type="button" hidden>${t('Megosztás leállítása','Stop sharing')}</button>
      </div>
      <output data-music-live role="status" aria-live="polite"></output>
      <small>${t('A hangot a VC minden tagja hallhatja, legfeljebb 30 percig. Képet és mikrofonhangot nem küldünk. A lap bezárása leállítja a megosztást.',
        'Everyone in your voice channel can hear the audio for up to 30 minutes. No video or microphone is sent. Closing this page ends sharing.')}</small>
    </div>
    ${form('upload')}
      <label class="music-drop" data-music-drop>
        <strong>${t('Húzd ide a saját zenédet','Drop your own audio here')}</strong>
        <span>MP3 · M4A · WAV · OGG · FLAC · 12 MB</span>
        <input type="file" accept=".mp3,.m4a,.wav,.ogg,.flac,.aac,.opus,.webm" required data-music-file>
      </label>
      <small>${t('Csak megosztható fájlt válassz. A fájl neve látható lehet a zenepanelen. A NEXA a hangot csak a lejátszáshoz tartja memóriában.',
        'Use audio you may share. Its filename may appear on the music panel. NEXA keeps the audio in memory only for playback.')}</small>
      ${submit(t('Fájl lejátszása','Play file'),null)}
    </form>
    ${invite ? '<a class="btn secondary" href="' + esc(invite) + '">' + t('Második NEXA bot meghívása', 'Invite second NEXA bot') + '</a>' : ''}
    <div class="music-controls">
      ${form('volume')}<label class="music-field">${t('Hangerő', 'Volume')} <output data-music-volume-label>${view.volume}%</output>
      <input type="range" min="0" max="200" step="1" value="${view.volume}" name="value" data-music-volume></label>
      ${submit(t('Hangerő mentése', 'Save volume'), null)}</form>
      ${form('loop')}<label class="music-field">${t('Ismétlés', 'Loop')}<select name="value" data-music-loop>
        ${[['off', t('Kikapcsolva', 'Off')], ['track', t('Egy szám', 'One track')], ['queue', t('Teljes várólista', 'Whole queue')]]
          .map(([value,label]) => `<option value="${value}"${view.loop === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}
      </select></label>${submit(t('Ismétlés mentése', 'Save loop'), null)}</form>
    </div>
  </section>`;
  const queueControls = readOnly ? '' : `${form()}<div class="music-actions">
    ${submit(t('Keverés','Shuffle'), 'shuffle')}${submit(t('Várólista törlése','Clear queue'), 'clearqueue')}
  </div></form>`;
  const queue = `<section class="music-card"><h2>${t('Várólista', 'Queue')} <span class="music-state" data-music-count>${view.queueLength}</span></h2>
    <p class="music-muted" data-music-queue-empty${view.queue.length ? ' hidden' : ''}>${esc(labels.emptyQueue)}</p>
    <ol class="music-list" data-music-queue>${view.queue.map(track => `<li><strong>${esc(track.title || '—')}</strong>${track.artist ? `<small>${esc(track.artist)}</small>` : ''}</li>`).join('')}</ol>${queueControls}
  </section>`;
  const alwaysOn = !settings || !owner ? '' : `<section class="music-card"><h2>${t('24/7 mód', '24/7 mode')}</h2>${form('247')}
    <label class="music-check"><input type="checkbox" name="enabled" value="1"${settings.alwaysOn ? ' checked' : ''}> ${t('Automatikus csatlakozás', 'Connect automatically')}</label>
    <label class="music-field">${t('Állandó hangcsatorna', 'Dedicated voice channel')}${channelSelect(channels, settings.channelId, t('Válassz hangcsatornát', 'Select a voice channel'))}</label>
    <label class="music-check"><input type="checkbox" name="stayWhenEmpty" value="1"${settings.stayWhenEmpty ? ' checked' : ''}> ${t('Maradjon az üres csatornában is', 'Stay when the channel is empty')}</label>
    ${submit(t('24/7 beállítás mentése', 'Save 24/7 settings'), null)}</form></section>`;
  const policy = settings ? `<section class="music-card"><details><summary>${t('Jogosultságok és hangforrások', 'Permissions and audio sources')}</summary>${form('settings')}
    <label class="music-check"><input type="checkbox" name="requireSameVoice" value="1"${settings.requireSameVoice ? ' checked' : ''}> ${t('Vezérlés csak a megfelelő hangcsatornából', 'Require the matching voice channel')}</label>
    <fieldset class="music-roles"><legend>${t('DJ-rangok', 'DJ roles')}</legend>
      ${roles.map(role => `<label><input type="checkbox" name="djRoleIds" value="${esc(role.id)}"${settings.djRoleIds?.includes(role.id) ? ' checked' : ''}> ${esc(role.name)}</label>`).join('')}
      ${roles.length ? '' : `<small>${t('Nincs kiválasztható rang.', 'No roles are available to select.')}</small>`}
    </fieldset>
    <label class="music-field">${t('Engedélyezett hangforrás-domainek', 'Allowed audio source hosts')}
      <textarea name="sourceHosts" rows="3" maxlength="4000" placeholder="audio.example.org">${esc((settings.sourceHosts || []).join('\n'))}</textarea>
      <small>${t('Domainenként külön sor. Csak olyan forrást adj hozzá, amelynek lejátszására van engedélyed.', 'Use one host per line. Only add sources you have permission to play.')}</small>
    </label>
    <label class="music-field">${t('Engedélyezett hangforrás-hozzárendelés', 'Licensed audio mappings')}
      <textarea name="sourceLinks" rows="4" maxlength="12000">${esc(Object.entries(settings.sourceLinks || {}).map(([page, audio]) => [page,audio,settings.sourceTitles?.[page]].filter(Boolean).join(' | ')).join('\n'))}</textarea>
      <small>${t('Opcionálisan add meg az előadót és a címet is, így a /play a linket és a címet is felismeri. Minta', 'Optionally name the recording so /play can find it by link or title. Example')}<br><code>https://youtu.be/9y_Qf_0inKk | https://audio.example.org/song.mp3 | T. Danny - Padka</code></small>
      <small>${t('Soronként egy Spotify- vagy YouTube-link és a hozzá tartozó közvetlen HTTPS hang URL, | jellel elválasztva.', 'Use one Spotify or YouTube URL and its direct HTTPS audio URL per line, separated by |.')}</small>
    </label>${submit(t('Beállítások mentése', 'Save settings'), null)}</form></details></section>` : '';
  const web=require('./evolution-web');
  const lead=web.enabled()?web.musicHeading(language,guild):'';
  return `${STYLE}${lead}<section class="nexa-music" aria-label="NEXA Music Center" data-music-root data-endpoint="${route}" data-labels="${esc(JSON.stringify(labels))}">
    <dialog class="music-stage" data-music-stage aria-label="NEXA Stage"></dialog>
    <section class="music-hero" data-music-playing data-status="${view.status}">
      <div class="music-titlebar">${lead?`<span class="label">${t('Lejátszó','Player')}</span>`:'<h1>NEXA Music Center</h1>'}<div class="music-inline"><span class="music-state" data-music-state>${esc(states[view.status])}</span>
        <button type="button" class="btn secondary" data-music-expand aria-haspopup="dialog"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg><span data-music-stage-label>${labels.stage}</span></button></div></div>
      <div class="music-now"><div class="music-art">
        <span aria-hidden="true" data-music-art-empty${view.current?.artworkUrl ? ' hidden' : ''}>${lead?'<img alt="" src="/assets/nexa-prism.svg">':'♫'}</span>
        <img alt="" decoding="async" referrerpolicy="no-referrer" data-music-art${view.current?.artworkUrl ? ` src="${esc(view.current.artworkUrl)}"` : ' hidden'}>
      </div><div>
        <h2 data-music-title>${esc(view.current?.title || labels.empty)}</h2>
        <p class="music-muted" data-music-artist>${esc(view.current?.artist || '')}</p>
        <dl class="music-facts"><div><dt>${t('Időtartam', 'Duration')}</dt><dd data-music-duration>${lengthText(view.current?.durationMs)}</dd></div>
        <div><dt>${t('Hangcsatorna', 'Voice channel')}</dt><dd data-music-channel>${esc(view.channel || '—')}</dd></div></dl>
      </div></div>
      <div class="music-timeline" data-music-timeline ${view.current?.durationMs?'':'hidden'}>
        <span data-music-elapsed>${view.elapsedMs>=1000?lengthText(view.elapsedMs):'0:00'}</span>
        <progress data-music-progress aria-label="${t('Lejátszási idő','Playback progress')}" max="${view.current?.durationMs||1}" value="${view.elapsedMs}"></progress>
        <span data-music-total>${lengthText(view.current?.durationMs)}</span>
      </div>${playToolbar}
      <p class="music-next" data-music-next${view.queue.length?'':' hidden'}>${view.queue.length?labels.next+' · '+esc(view.queue[0].title):''}</p>
      <p class="music-muted" data-music-feedback role="status" aria-live="polite"></p>
      <p class="music-muted" data-music-sync role="status" aria-live="polite"></p>
    </section>
    <div class="music-grid">${add}${queue}</div>
    ${alwaysOn || policy ? `<div class="music-grid">${alwaysOn}${policy}</div>` : ''}
  </section><script src="/assets/nexa-music.js?v=audio5" defer></script>`;
}

// Isolate the opt-in display capture from the dashboard. No remote script
// runs in this origin and only this page may frame the YouTube player.
function djPage(session,room,en) {
  const t=(hu,english)=>en?english:hu;
  return `<!doctype html><html lang="${en?'en':'hu'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>NEXA DJ</title><style>
*{box-sizing:border-box}body{margin:0;color:#eaf4ff;font:16px/1.5 system-ui,sans-serif;background:radial-gradient(ellipse at 12% 0,#123769,transparent 58%),#040c1b;min-height:100vh}
main{width:min(1060px,93%);margin:auto;padding:28px 0}header,.state{display:flex;align-items:center;gap:12px}header{justify-content:space-between;margin-bottom:24px}
header b{font-size:21px;letter-spacing:3px}header span{color:#91dfff}a{color:#b6dcff;text-decoration:none}
section{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(290px,1fr);background:#0b192f;border-radius:22px;border:1px solid #26466d;box-shadow:0 24px 80px #0005;overflow:hidden}
aside,article{padding:clamp(18px,3vw,34px);min-width:0}article{background:linear-gradient(135deg,#102c53,#091527);display:flex;flex-direction:column;justify-content:center}
aside{border-left:1px solid #26466d}h1{font-size:clamp(25px,3vw,34px);line-height:1.15;letter-spacing:-.7px;margin:12px 0}p,small,ol{color:#b3cae5}small{display:block;font-size:13px;margin-top:16px}ol{padding-left:20px}li+li{margin-top:9px}
.state{color:#a7cdff;font-weight:650;font-size:14px;overflow-wrap:anywhere}.state:before{content:'';flex:none;width:9px;height:9px;border-radius:50%;background:#7890b5}
[data-active] .state:before{background:#45efd0;box-shadow:0 0 15px #45efd0}
#stage{min-height:230px;aspect-ratio:16/9;display:grid;place-items:center;position:relative;background:radial-gradient(ellipse at 50% 30%,#194c89,#061227 80%);border-radius:14px}
#stage img{width:100%;height:100%;position:absolute;inset:0;object-fit:cover;border-radius:inherit}iframe{display:block;border:0;width:100%;height:100%;position:absolute;inset:0;border-radius:14px}
button{font:inherit;font-weight:700;width:100%;border:0;padding:13px 10px;border-radius:12px;color:#02122b;background:linear-gradient(120deg,#65e1ff,#85acff);cursor:pointer}button:disabled{opacity:.5;cursor:default}
#stop{background:#502336;color:#ffd3d9}code{color:#d9faff;font-weight:700}output{color:#9edbff;display:block;margin-top:14px;min-height:3em;font-size:15px}
@media(max-width:780px){section{grid-template-columns:1fr}aside{border:0}main{padding-top:12px}header{margin-bottom:14px}article{padding-bottom:0}#stage{min-height:204px}header b{font-size:17px}}
</style></head><body><main>
<header><b>NEXA <span>DJ</span></b><a href="../music">← ${t('Zene','Music')}</a></header>
<section><article>
<div id="stage"><img src="/assets/nexa-start-mark.webp" alt="NEXA"></div>
<output aria-live="polite">${t('Indítás után ebben az ablakban jelenik meg a kért videó.','Requested videos will appear here once you start.')}</output>
</article><aside>
<div class="state">${esc(room || t('Lépj be egy hangcsatornába','Join a voice channel'))}</div>
<h1>${t('Közös zenehallgatás','Listen together')}</h1>
<ol><li>${t('Asztali Chrome-ban vagy Edge-ben indítsd el a DJ-módot.','Start DJ mode in desktop Chrome or Edge.')}</li>
<li>${t('Ezt a NEXA DJ lapot válaszd, a lap hangjával együtt.','Select this NEXA DJ tab and include tab audio.')}</li>
<li>${t('A szobában a zenevezérlésre jogosult tagok a','Listeners with music access in this room can use')} <code>/play</code> ${t('paranccsal küldhetnek YouTube-linkeket.','with a YouTube link.')}</li></ol>
<input type="hidden" id="csrf" value="${esc(session.csrf)}">
<button id="start" ${room?'':'disabled'}>${t('DJ-mód indítása','Start DJ mode')}</button>
<button id="stop" hidden>${t('Megosztás befejezése','End sharing')}</button>
<small>${t('Hagyd nyitva ezt a lapot. A bot csak a lap hangját továbbítja. A mikrofon és a képernyőkép privát marad. Csak megosztható tartalmat játssz le. 30 perc tétlenség után a kapcsolat lezárul.',
'Keep this tab open. Only tab audio is transmitted. Your screen and microphone stay private. Only share content you may broadcast. The connection ends after 30 minutes of inactivity.')}</small>
</aside></section></main><script src="/assets/nexa-dj.js" defer></script></body></html>`;
}


module.exports = { djPage, render, state, mutate, receiveFile };
