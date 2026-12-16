const dns = require('node:dns/promises');
const https = require('node:https');
const { isIP } = require('node:net');

const permitHosts = Symbol('musicAllowedHosts');
const audiusStream = Symbol('audiusStream');
const AUDIUS_API = 'https://api.audius.co/v1/tracks/';
const AUDIUS_MEDIA_HOST = /(?:^|\.)(?:audius\.co|open-audio-validator\.com|figment\.io|theblueprint\.xyz|monophonic\.digital|audius\.rickyrombo\.com)$/;
const REQUEST_TIMEOUT_MS = 15_000;
const STREAM_IDLE_MS = 30_000;
const MAX_REDIRECTS = 4;
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_URL_LENGTH = 2_048;
const YOUTUBE_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com'
]);
const SPOTIFY_HOSTS = new Set(['open.spotify.com', 'spotify.link', 'link.spotify.com']);
const ARTWORK_HOSTS = new Set(['i.ytimg.com', 'img.youtube.com', 'i.scdn.co', 'image-cdn-ak.spotifycdn.com']);
const AUDIO_EXTENSIONS = /\.(?:aac|aif|aiff|alac|flac|m4a|mka|mp3|oga|ogg|opus|wav|webm|wma)$/iu;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

class MusicSourceError extends Error {
  constructor(status, message, hungarian) {
    super(message);
    this.name = 'MusicSourceError';
    this.status = status;
    this.hungarian = hungarian;
  }
}

function invalidUrl() {
  return new MusicSourceError(400, 'Enter a public HTTPS audio or supported music link without embedded credentials.',
    'Adj meg nyilvános HTTPS hangforrást vagy támogatott zenei linket beágyazott belépési adatok nélkül.');
}

function forbiddenHost() {
  return new MusicSourceError(403, 'This source host is not approved on this server.',
    'Ez a forrástartomány ezen a szerveren nincs engedélyezve.');
}

function unavailable() {
  return new MusicSourceError(502, 'The audio source could not be reached.',
    'A hangforrás jelenleg nem érhető el.');
}

function timedOut() {
  return new MusicSourceError(504, 'The audio source did not respond in time.',
    'A hangforrás nem válaszolt időben.');
}

function domain(raw) {
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (name.length > 253 || isIP(name) || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(name)) return null;
  if (/(?:^|\.)(?:localhost|local|internal|onion|invalid|test|alt)$/u.test(name) || name.endsWith('.home.arpa')) return null;
  return name;
}

function safeUrl(input) {
  if (typeof input !== 'string' || input.length > MAX_URL_LENGTH || /[\u0000-\u001f\u007f\\]/u.test(input)) throw invalidUrl();
  let url;
  try { url = new URL(input.trim()); } catch { throw invalidUrl(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !domain(url.hostname)) throw invalidUrl();
  url.hash = '';
  return url;
}

function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b < 32)
      || (a === 192 && ((b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99) || b === 168))
      || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
      || (a === 203 && b === 0 && c === 113));
  }
  if (family !== 6 || address.includes('%')) return false;
  const normalized = new URL('http://[' + address + ']/').hostname.slice(1, -1);
  const [first, second = '0'] = normalized.split(':', 2);
  const high = Number.parseInt(first, 16);
  const next = Number.parseInt(second || '0', 16);
  return high >= 0x2000 && high < 0x4000
    && high !== 0x2002
    && !(high === 0x2001 && (next < 0x0200 || next === 0x0db8))
    && !(high === 0x3fff && next < 0x1000);
}

function providerReference(url) {
  const host = url.hostname;
  if (YOUTUBE_HOSTS.has(host)) {
    const parts = url.pathname.split('/').filter(Boolean);
    let id = host === 'youtu.be' ? parts[0] : null;
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    if (['shorts', 'embed', 'live'].includes(parts[0])) id = parts[1];
    if (!/^[\w-]{11}$/u.test(id || '')) throw new MusicSourceError(400, 'Enter a link to a specific YouTube video.',
      'Egy adott YouTube-videó linkjét add meg.');
    return { provider: 'youtube', id, canonical: 'https://www.youtube.com/watch?v=' + id };
  }
  if (SPOTIFY_HOSTS.has(host)) {
    const match = url.pathname.match(/^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:embed\/)?(track|album|playlist|artist|episode|show)\/([a-zA-Z0-9]{22})\/?$/u);
    if (!match || host !== 'open.spotify.com') throw new MusicSourceError(400, 'Open the Spotify share link and use its full open.spotify.com address.',
      'Nyisd meg a Spotify-megosztólinket, és a teljes open.spotify.com címet add meg.');
    return { provider: 'spotify', id: match[2], canonical: 'https://open.spotify.com/' + match[1] + '/' + match[2] };
  }
  return null;
}

function allowedDomains(settings) {
  return new Set([...String(process.env.NEXA_MUSIC_ALLOWED_HOSTS || '').split(','), ...(Array.isArray(settings?.sourceHosts) ? settings.sourceHosts : [])].map(domain).filter(Boolean));
}

function sanitizeSourceSettings(sourceHosts = [], sourceLinks = {}) {
  if (!Array.isArray(sourceHosts) || sourceHosts.length > 30 || sourceHosts.some(host => !domain(host))) {
    throw new MusicSourceError(400, 'Use up to 30 exact public domain names without a scheme, port or path.',
      'Legfeljebb 30 pontos nyilvános tartománynevet adj meg, séma, port és útvonal nélkül.');
  }
  if (!sourceLinks || typeof sourceLinks !== 'object' || Array.isArray(sourceLinks) || Object.keys(sourceLinks).length > 50) {
    throw new MusicSourceError(400, 'Configure up to 50 mappings from provider links to approved audio.',
      'Legfeljebb 50 Spotify- vagy YouTube-linkhez állíthatsz be engedélyezett hangforrást.');
  }
  const normalizedHosts = [...new Set(sourceHosts.map(domain))];
  const hosts = allowedDomains({ sourceHosts: normalizedHosts });
  const mappings = new Map();
  for (const [source, media] of Object.entries(sourceLinks)) {
    const reference = providerReference(safeUrl(source));
    const audio = safeUrl(media);
    if (!reference || SPOTIFY_HOSTS.has(audio.hostname) || YOUTUBE_HOSTS.has(audio.hostname)) {
      throw new MusicSourceError(400, 'Map a provider link to a separate licensed audio URL.',
        'A szolgáltatói linkhez külön, jogtisztán használható hangforrást adj meg.');
    }
    if (!hosts.has(audio.hostname)) throw forbiddenHost();
    if (mappings.has(reference.canonical)) throw new MusicSourceError(400, 'A provider link can have only one audio mapping.',
      'Egy szolgáltatói linkhez egy hangforrás rendelhető.');
    mappings.set(reference.canonical, audio.href);
  }
  return { sourceHosts: normalizedHosts, sourceLinks: Object.fromEntries(mappings) };
}

function normalizeSettings(input = {}) {
  return sanitizeSourceSettings(input.sourceHosts, input.sourceLinks);
}

function withAbort(task, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(timedOut());
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function pinnedAddress(hostname, signal) {
  let records;
  try { records = await withAbort(dns.lookup(hostname, { all: true, verbatim: true }), signal); }
  catch (error) { throw error instanceof MusicSourceError ? error : unavailable(); }
  if (!records?.length || records.some(({ address, family }) => isIP(address) !== family || !isPublicAddress(address))) {
    throw new MusicSourceError(403, 'This source does not resolve exclusively to public internet addresses.',
      'Ez a forrás nem kizárólag nyilvános internetcímekre mutat.');
  }
  return records.find(record => record.family === 4) || records[0];
}

function request(url, pinned, headers, signal) {
  return new Promise((resolve, reject) => {
    const outgoing = https.request(url, {
      method: 'GET', agent: false, signal, maxHeaderSize: 16_384, rejectUnauthorized: true,
      family: pinned.family, autoSelectFamily: false, servername: url.hostname,
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [pinned]);
        else callback(null, pinned.address, pinned.family);
      },
      headers: { 'User-Agent': 'NexaBot Music', 'Accept-Encoding': 'identity', ...headers }
    }, resolve);
    outgoing.once('error', () => reject(signal.aborted ? timedOut() : unavailable()));
    outgoing.end();
  });
}

async function openResponse(initialUrl, approved, headers, maxRedirects = MAX_REDIRECTS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  timer.unref();
  let url = initialUrl;
  try {
    for (let redirects = 0; redirects <= maxRedirects; redirects++) {
      if (!approved(url)) throw forbiddenHost();
      const pinned = await pinnedAddress(url.hostname, controller.signal);
      const response = await request(url, pinned, headers, controller.signal);
      if (REDIRECT_STATUS.has(response.statusCode)) {
        response.destroy();
        if (redirects === maxRedirects || typeof response.headers.location !== 'string') throw unavailable();
        let target;
        try { target = new URL(response.headers.location, url); } catch { throw invalidUrl(); }
        url = safeUrl(target.href);
        continue;
      }
      if (response.statusCode !== 200 || !['', 'identity'].includes(String(response.headers['content-encoding'] || '').toLowerCase())) {
        response.destroy();
        throw unavailable();
      }
      return { response, url };
    }
    throw unavailable();
  } finally { clearTimeout(timer); }
}

function cleanLabel(value) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f\u2028\u2029]/gu, ' ').replace(/\p{Bidi_Control}/gu, '').trim().slice(0, 160)
    : '';
}

const messagePunctuation = {
  '*': '∗', '_': '＿', '~': '∼', '[': '［', ']': '］', '<': '‹', '>': '›',
  '\\': '＼', '|': '｜', '@': '＠', '#': '＃', '`': 'ˋ'
};

function providerMessageLabel(value) {
  return [...cleanLabel(value)].map(character => messagePunctuation[character] || character).join('')
    .replace(/(?<=[a-z0-9])\.(?=[a-z0-9])/giu, '․').replace(/https?:/giu, scheme => scheme.slice(0, -1) + '꞉');
}

function artwork(value) {
  try {
    const url = safeUrl(value);
    return ARTWORK_HOSTS.has(url.hostname) ? url.href : null;
  } catch { return null; }
}

async function metadataJson(endpoint, maxBytes = MAX_METADATA_BYTES) {
  const { response } = await openResponse(endpoint, url => url.hostname === endpoint.hostname, { Accept: 'application/json' }, 0);
  response.setTimeout(5_000, () => response.destroy(timedOut()));
  const deadline = setTimeout(() => response.destroy(timedOut()), 8_000);
  deadline.unref();
  try {
    const parts = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > maxBytes) throw unavailable();
      parts.push(chunk);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } finally {
    clearTimeout(deadline);
    response.destroy();
  }
}

async function providerMetadata(reference) {
  const endpoint = new URL(reference.provider === 'youtube' ? 'https://www.youtube.com/oembed' : 'https://open.spotify.com/oembed');
  endpoint.searchParams.set('url', reference.canonical);
  if (reference.provider === 'youtube') endpoint.searchParams.set('format', 'json');
  const data = await metadataJson(endpoint);
  return { title: cleanLabel(data.title), artist: cleanLabel(data.author_name) || null, artworkUrl: artwork(data.thumbnail_url), durationMs: null };
}

async function searchAudius(query) {
  const endpoint = new URL('search', AUDIUS_API);
  endpoint.search = new URLSearchParams({ query, limit: '12', app_name: 'NexaBot' });
  const { data } = await metadataJson(endpoint, 512 * 1024);
  if (!Array.isArray(data)) throw unavailable();
  const tracks = [];
  for (const item of data) {
    if (!item || item.is_streamable !== true || item.is_stream_gated || item.is_unlisted || item.is_delete ||
        item.is_available === false || item.access?.stream === false || item.is_scheduled_release ||
        !/^[a-zA-Z0-9]{3,24}$/.test(item.id || '') || !/^[a-zA-Z0-9]{32,100}$/.test(item.track_cid || '')) continue;
    const title = cleanLabel(item.title);
    if (!title) continue;
    tracks.push({
      source: 'audius', title, artist: cleanLabel(item.user?.name), artworkUrl: audiusArt(item.artwork?.['150x150']),
      durationMs: Number.isFinite(item.duration) && item.duration > 0 ? item.duration * 1000 : null,
      [audiusStream]: { id: item.id, cid: item.track_cid }
    });
  }
  return tracks;
}

function audiusArt(value) {
  if (!value) return null;
  try {
    const url = safeUrl(value);
    if (AUDIUS_MEDIA_HOST.test(url.hostname) && /^\/content\/[\w-]+\/150x150\.jpg$/.test(url.pathname)) {
      return url.origin + url.pathname;
    }
  } catch {}
  return null;
}

// Only the trusted stream endpoint may authorize a media redirect. Each hop
// must carry the selected content ID and pass the public-address checks.
function audiusTarget(url, endpoint, cid) {
  if (url.href === endpoint.href) return true;
  if (url.pathname === '/tracks/cidstream/' + cid) {
    return AUDIUS_MEDIA_HOST.test(url.hostname);
  }
  return url.hostname.endsWith('.r2.cloudflarestorage.com') && url.pathname.endsWith('/' + cid);
}

function fallbackTitle(url) {
  const base = url.pathname.split('/').filter(Boolean).at(-1) || '';
  let title = base;
  try { title = decodeURIComponent(base); } catch { /* Leave a malformed percent sequence unchanged. */ }
  return cleanLabel(title.replace(AUDIO_EXTENSIONS, '').replace(/_/gu, ' ')) || url.hostname;
}

async function resolve(input, settings = {}) {
  const target = safeUrl(input);
  const reference = providerReference(target);
  const hosts = allowedDomains(settings);
  let audio = target;
  let metadata = { title: fallbackTitle(target), artist: null, artworkUrl: null, durationMs: null };
  if (reference) {
    const label = reference.provider === 'youtube' ? 'YouTube' : 'Spotify';
    const mapping = settings.sourceLinks && Object.hasOwn(settings.sourceLinks, reference.canonical) ? settings.sourceLinks[reference.canonical] : undefined;
    const details = await providerMetadata(reference).catch(() => null);
    metadata = { title: details?.title || label + ' · ' + reference.id, artist: details?.artist || null,
      artworkUrl: details?.artworkUrl || null, durationMs: details?.durationMs ?? null };
    if (!mapping) {
      const detailsText = [details?.title, details?.artist].map(providerMessageLabel).filter(Boolean).join(' · ');
      const detailLine = detailsText ? '\n' + detailsText : '';
      const error = new MusicSourceError(422, label + ': this link provides metadata only. Configure a licensed audio source for it on this server.' + detailLine,
        label + ': ez a link metaadatot ad. A lejátszáshoz rendelj hozzá jogtisztán használható hangforrást a szerveren.' + detailLine);
      error.metadata = metadata;
      throw error;
    }
    audio = safeUrl(mapping);
  }
  if (YOUTUBE_HOSTS.has(audio.hostname) || SPOTIFY_HOSTS.has(audio.hostname) || !hosts.has(audio.hostname)) throw forbiddenHost();
  return { ...metadata, url: audio.href, source: reference?.provider || 'direct', [permitHosts]: hosts };
}

function validAudioType(header, url) {
  const type = String(header || '').split(';', 1)[0].trim().toLowerCase();
  if (/(?:mpegurl|m3u|scpls|xspf|sdp)/u.test(type)) return false;
  return type.startsWith('audio/') || ['application/ogg', 'video/ogg', 'video/webm'].includes(type)
    || ((!type || type === 'application/octet-stream') && AUDIO_EXTENSIONS.test(url.pathname));
}

async function open(track, settings) {
  const stream = track?.[audiusStream];
  const target = stream ? new URL(stream.id + '/stream?app_name=NexaBot', AUDIUS_API) : safeUrl(track?.url);
  const hosts = settings === undefined ? track?.[permitHosts] : allowedDomains(settings);
  const approved = stream
    ? url => audiusTarget(url, target, stream.cid)
    : url => hosts?.has(url.hostname) && !YOUTUBE_HOSTS.has(url.hostname) && !SPOTIFY_HOSTS.has(url.hostname);
  const { response, url } = await openResponse(target, approved, { Accept: 'audio/*, application/ogg, application/octet-stream' });
  if (!validAudioType(response.headers['content-type'], url)) {
    response.destroy();
    throw new MusicSourceError(415, 'Use a direct, approved audio file or radio stream. HTML and playlists cannot be played.',
      'Közvetlen, engedélyezett hangfájlt vagy rádióstreamet adj meg. A weboldal és a lejátszási lista nem játszható le.');
  }
  response.setTimeout(STREAM_IDLE_MS, () => response.destroy(timedOut()));
  response.on('pause', () => response.setTimeout(0));
  response.on('resume', () => response.setTimeout(STREAM_IDLE_MS));
  return response;
}

module.exports = { resolve, open, searchAudius, audiusArt, sanitizeSourceSettings, normalizeSettings, isPublicAddress, MusicSourceError };
