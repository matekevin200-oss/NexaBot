const dns = require('node:dns/promises');
const https = require('node:https');
const { isIP } = require('node:net');

const youtube = require('./music-youtube');
const youtubeVideo = Symbol('youtubeVideo');
const pendingMedia = new WeakMap();
const uploadedMedia = new WeakMap();
const localMedia = new WeakMap();
const libraryEntries = new WeakMap();
const MAX_UPLOAD = 12 * 1024 * 1024;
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

function safeUrl(input, limit = MAX_URL_LENGTH) {
  if (typeof input !== 'string' || input.length > limit || /[\u0000-\u001f\u007f\\]/u.test(input)) throw invalidUrl();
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
    const canonical = youtube.youtubeLink(url.href);
    if (!canonical) throw new MusicSourceError(400, 'Enter a link to a specific YouTube video.',
      'Egy adott YouTube-videó linkjét add meg.');
    return { provider: 'youtube', id: canonical.slice(-11), canonical };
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

function sanitizeSourceSettings(sourceHosts = [], sourceLinks = {}, sourceTitles) {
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
  const titles = {};
  for (const [source, media] of Object.entries(sourceLinks)) {
    const reference = providerReference(safeUrl(youtube.youtubeLink(source) || source));
    const audio = safeUrl(media);
    if (!reference || SPOTIFY_HOSTS.has(audio.hostname) || YOUTUBE_HOSTS.has(audio.hostname)) {
      throw new MusicSourceError(400, 'Map a provider link to a separate licensed audio URL.',
        'A szolgáltatói linkhez külön, jogtisztán használható hangforrást adj meg.');
    }
    if (!hosts.has(audio.hostname)) throw forbiddenHost();
    if (mappings.has(reference.canonical)) throw new MusicSourceError(400, 'A provider link can have only one audio mapping.',
      'Egy szolgáltatói linkhez egy hangforrás rendelhető.');
    const label = sourceTitles?.[source];
    if (label) {
      if (typeof label !== 'string' || label.length>160 || /[|\\@<>\r\n]|:\/\//.test(label) || !cleanLabel(label)) {
        throw new MusicSourceError(400,'Use just an artist and title for the optional name.', 'A megnevezéshez csak az előadót és a címet add meg.');
      }
      titles[reference.canonical] = cleanLabel(label);
    }
    mappings.set(reference.canonical, audio.href);
  }
  return { sourceHosts: normalizedHosts, sourceLinks: Object.fromEntries(mappings), ...(sourceTitles ? { sourceTitles:titles } : {}) };
}

function normalizeSettings(input = {}) {
  return sanitizeSourceSettings(input.sourceHosts, input.sourceLinks, input.sourceTitles);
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

function request(url, pinned, headers, signal, body) {
  return new Promise((resolve, reject) => {
    const outgoing = https.request(url, {
      method: body === undefined ? 'GET' : 'POST', agent: false, signal, maxHeaderSize: 16_384, rejectUnauthorized: true,
      family: pinned.family, autoSelectFamily: false, servername: url.hostname,
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [pinned]);
        else callback(null, pinned.address, pinned.family);
      },
      headers: { 'User-Agent': 'NexaBot Music', 'Accept-Encoding': 'identity', ...headers }
    }, resolve);
    outgoing.once('error', () => reject(signal.aborted ? timedOut() : unavailable()));
    outgoing.end(body);
  });
}

// Use the same DNS-pinned HTTPS transport as oEmbed if the runtime's fetch
// cannot connect. The player POST is generated locally by the library. Never
// replay authorization, cookies, redirect locations or caller-provided hosts.
async function youtubeRequest(target, options) {
  const url = new URL(target.url || target);
  const post = url.pathname === '/youtubei/v1/player';
  const body = options.body;
  if (url.origin !== 'https://www.youtube.com' || url.username || url.password ||
      (post ? target.method !== 'POST' || typeof body !== 'string' || Buffer.byteLength(body) > 65536
            : url.pathname !== '/watch' || !/^\?v=[\w-]{11}$/.test(url.search) || body !== undefined)) {
    throw invalidUrl();
  }
  const headers = {};
  const allowed = ['accept','accept-language','content-type','origin','user-agent','x-goog-api-format-version',
    'x-goog-visitor-id','x-youtube-client-name','x-youtube-client-version'];
  for (const [name,value] of new Headers(options.headers)) {
    if (allowed.includes(name)) headers[name] = value;
  }
  if (post) headers['Content-Length'] = Buffer.byteLength(body);
  const pinned = await pinnedAddress(url.hostname, options.signal);
  const response = await request(url, pinned, headers, options.signal, body);
  const status = response.statusCode;
  if (status !== 200 || !['', 'identity'].includes(String(response.headers['content-encoding'] || '').toLowerCase())) {
    response.destroy();
    return new Response(null, {status});
  }
  return new Response(require('node:stream').Readable.toWeb(response), {
    headers:{'content-type':response.headers['content-type'] || ''}
  });
}

async function openResponse(initialUrl, approved, headers, maxRedirects = MAX_REDIRECTS, timeout = REQUEST_TIMEOUT_MS) {
  if (timeout <= 0) throw timedOut();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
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
        url = safeUrl(target.href, approved === youtube.permitted ? 8192 : MAX_URL_LENGTH);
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

async function metadataJson(endpoint, maxBytes = MAX_METADATA_BYTES, until = Infinity) {
  const { response } = await openResponse(endpoint, url => url.hostname === endpoint.hostname, { Accept: 'application/json' }, 0,
    Math.min(REQUEST_TIMEOUT_MS, until-Date.now()));
  response.setTimeout(5_000, () => response.destroy(timedOut()));
  const deadline = setTimeout(() => response.destroy(timedOut()), Math.min(8_000, until-Date.now()));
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

async function youtubeMetadata(id) {
  if (!/^[\w-]{11}$/.test(id)) throw invalidUrl();
  const canonical = 'https://www.youtube.com/watch?v='+id;
  const details = await providerMetadata({provider:'youtube',canonical}).catch(()=>null);
  return {title:details?.title || 'YouTube · '+id, artist:details?.artist || null,
    artworkUrl:details?.artworkUrl || 'https://i.ytimg.com/vi/'+id+'/hqdefault.jpg',durationMs:null};
}

async function searchAudius(query, until) {
  const endpoint = new URL('search', AUDIUS_API);
  endpoint.search = new URLSearchParams({ query, limit: '12', app_name: 'NexaBot' });
  const { data } = await metadataJson(endpoint, 512 * 1024, until);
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

// Public YouTube title fallback only. Keep item identities out of serialized
// tracks, and never accept a caller-provided Archive URL or arbitrary filename.
const archiveRecordings = new WeakMap();
const archiveLicenses = ['zero','mark'].flatMap(kind => ['https','http'].map(
  scheme => `${scheme}://creativecommons.org/publicdomain/${kind}/1.0/`));
const archiveLicenseFilter = archiveLicenses.map(url => `licenseurl:"${url}"`).join(' OR ');

function normalizeTitle(text) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function restricted(item) {
  return !item || item.private || item.is_dark || item.dark || item.noindex ||
    item['access-restricted-item'] || item.stream_only || item['stream-only'] || item.restricted;
}

function exactItem(item, artist, title) {
  return !restricted(item) && typeof item.identifier === 'string' && /^[a-z0-9][\w.-]{0,99}$/i.test(item.identifier) &&
    archiveLicenses.includes(item.licenseurl) && typeof item.creator === 'string' && typeof item.title === 'string' &&
    normalizeTitle(item.creator) === artist && normalizeTitle(item.title) === title;
}

async function archiveFile(id, artist, title, deadline) {
  const item = await metadataJson(new URL('https://archive.org/metadata/'+id), 256*1024, deadline);
  const info = item?.metadata;
  if (restricted(item) || !exactItem(info,artist,title) || info.identifier !== id ||
      info.mediatype !== 'audio' || !Array.isArray(item.files)) return null;
  const files = item.files.filter(f => typeof f?.name === 'string' && /\.mp3$/i.test(f.name));
  if (files.length !== 1) return null;
  const file = files[0];
  const seconds = Number(file.length), bytes = Number(file.size);
  if (restricted(file) || (file.licenseurl && !archiveLicenses.includes(file.licenseurl)) ||
      file.name.length > 200 || /[\\/%?#\u0000-\u001f\u007f]|\.\./u.test(file.name) ||
      /(?:^|[\s._-])(?:sample|preview|snippet)(?:[\s._-]|$)/i.test(file.name) ||
      !(seconds >= 30 && seconds <= 1800) || !Number.isSafeInteger(bytes) || bytes < 100000 || bytes > 80*1024*1024 ||
      (file.title && normalizeTitle(String(file.title)) !== title) ||
      [file.artist,file.creator].some(a => a && normalizeTitle(String(a)) !== artist)) return null;
  return { name:file.name, bytes, durationMs:Math.round(seconds*1000), artist:cleanLabel(info.creator), title:cleanLabel(info.title) };
}

async function searchArchive(artist, title) {
  if (![artist,title].every(value => typeof value === 'string' && value.length >= 2 &&
      value.length <= 120 && /^[\p{L}\p{N} ]+$/u.test(value))) return null;
  const deadline = Date.now()+4500;
  const query = `mediatype:audio AND (${archiveLicenseFilter}) AND title:"${title}" AND creator:"${artist}"`;
  const endpoint = new URL('https://archive.org/advancedsearch.php');
  endpoint.search = new URLSearchParams({ q:query, output:'json', 'fl[]':'identifier,title,creator,licenseurl', rows:'6' });
  const result = (await metadataJson(endpoint,MAX_METADATA_BYTES,deadline))?.response;
  if (!Array.isArray(result?.docs) || result.numFound !== result.docs.length || result.docs.length > 6) return null;
  const matches = result.docs.filter(item => exactItem(item,artist,title));
  if (matches.length !== 1) return null;
  const id = matches[0].identifier;
  const file = await archiveFile(id,artist,title,deadline);
  if (!file) return null;
  const track = { source:'archive', artist:file.artist, title:file.title, durationMs:file.durationMs };
  archiveRecordings.set(track,{ id, artist, title, file, freshUntil:Date.now()+5000 });
  return track;
}

async function archiveTarget(entry) {
  const { id, artist, title, file } = entry;
  // Do not play a queued or repeated item whose access, licence or file changed.
  if (entry.freshUntil <= Date.now()) {
    const current = await archiveFile(id,artist,title,Date.now()+3000);
    if (!current || current.name !== file.name || current.bytes !== file.bytes ||
        current.durationMs !== file.durationMs) throw unavailable();
  }
  entry.freshUntil = 0;
  const path = id+'/'+encodeURIComponent(file.name);
  const target = new URL('https://archive.org/download/'+path);
  return { target, approved:url => url.href === target.href ||
    (/^(?:ia|dn)\d+(?:\.[a-z0-9-]+)?\.archive\.org$/.test(url.hostname) &&
      !url.search && /^\/\d{1,3}\/items\//.test(url.pathname) && url.pathname.split('/').slice(3).join('/') === path) };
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

function localAudio({ bytes, name }) {
  // Permit self-contained audio formats. FFmpeg is still restricted to pipe I/O.
  const signature = Buffer.isBuffer(bytes) ? bytes.toString('latin1',0,12) : '';
  const audio = /^(ID3|OggS|fLaC|RIFF....WAVE|....ftyp|\x1a\x45\xdf\xa3|\xff[\xe0-\xff])/s.test(signature);
  if (!audio || bytes.length < 32 || bytes.length > MAX_UPLOAD || !AUDIO_EXTENSIONS.test(name)) {
    throw new MusicSourceError(415,'Choose a valid audio file up to 12 MB.','Válassz érvényes hangfájlt, legfeljebb 12 MB méretben.');
  }
  const track = { source:'local', title:cleanLabel(name.replace(AUDIO_EXTENSIONS,'')) || 'Audio',
    artist:null, durationMs:null, artworkUrl:null };
  localMedia.set(track,bytes);
  return track;
}
function localSize(track) { return localMedia.get(track)?.length || 0; }

function upload(file) {
  const size = Number(file?.size);
  const title = cleanLabel(file?.name);
  const target = safeUrl(file?.url);
  const match = target.pathname.match(/^\/(?:ephemeral-)?attachments\/\d{16,22}\/(\d{16,22})\/[^/]+$/);
  if (target.hostname !== 'cdn.discordapp.com' || !match || match[1] !== file.id ||
      !Number.isSafeInteger(size) || size <= 0 || size > 25 * 1024 * 1024 ||
      !AUDIO_EXTENSIONS.test(title) || !AUDIO_EXTENSIONS.test(target.pathname) ||
      (file.contentType && !validAudioType(file.contentType, target))) {
    throw new MusicSourceError(400, 'Choose one Discord audio file up to 25 MB, such as MP3, WAV or OGG.',
      'Egy legfeljebb 25 MB-os hangfájlt válassz, például MP3, WAV vagy OGG formátumban.');
  }
  const track = { source: 'upload', title: title.replace(AUDIO_EXTENSIONS, ''), artist: null, artworkUrl: null, durationMs: null };
  uploadedMedia.set(track, target);
  return track;
}

// Bind a choice to a named server mapping. Do not copy the audio URL into a
// search result. Re-check the current mapping when a queued track is opened.
function libraryTrack(settings, page) {
  const name = cleanLabel(settings.sourceTitles?.[page]);
  if (!name || !settings.sourceLinks?.[page]) return null;
  const parts = name.match(/^(.+?)\s+[-–—]\s+(.+)$/u);
  const track = { source:'library', artist:parts?.[1] || null, title:parts?.[2] || name, durationMs:null,
    artworkUrl:youtube.youtubeLink(page) ? 'https://i.ytimg.com/vi/'+page.slice(-11)+'/hqdefault.jpg' : null };
  libraryEntries.set(track,{page,name,source:settings.sourceLinks[page]});
  return track;
}

function libraryTracks(settings = {}) {
  return Object.keys(settings.sourceTitles || {}).slice(0,50).map(page=>libraryTrack(settings,page)).filter(Boolean);
}

function missingAudio(label, metadata, videoId, reason) {
  const name = [metadata.title, metadata.artist].map(providerMessageLabel).filter(Boolean).join(' · ');
  const suffix = name ? '\n' + name : '';
  const error = new MusicSourceError(422,
    label + ' did not provide playable audio. Try an audio file on the music panel or a server-approved audio link.' + suffix,
    'A ' + label + ' nem adott lejátszható hangot. Próbálj hangfájlt a zenepanelen vagy a szerveren engedélyezett hanglinket.' + suffix);
  if (label === 'YouTube' && reason === 'login-required') {
    error.loginRequired = true;
    error.message = 'YouTube requires sign-in for this video on the bot server. No audio started.' + suffix;
    error.hungarian = 'A YouTube bejelentkezést kér a bot szerverén ehhez a videóhoz. A zene nem indult el.' + suffix;
  }
  error.metadata = metadata;
  if (label === 'YouTube' && /^[\w-]{11}$/.test(videoId || '')) error.videoId = videoId;
  return error;
}

async function resolve(input, settings = {}, { playback = false } = {}) {
  const target = safeUrl(youtube.youtubeLink(input) || input);
  const reference = providerReference(target);
  const hosts = allowedDomains(settings);
  let audio = target;
  let metadata = { title: fallbackTitle(target), artist: null, artworkUrl: null, durationMs: null };
  if (reference) {
    const label = reference.provider === 'youtube' ? 'YouTube' : 'Spotify';
    const mapping = settings.sourceLinks && Object.hasOwn(settings.sourceLinks, reference.canonical) ? settings.sourceLinks[reference.canonical] : undefined;
    if (mapping && playback && settings.sourceTitles?.[reference.canonical]) {
      const named = libraryTrack(settings,reference.canonical);
      if (named) return named;
    }
    let reason;
    if (!mapping && playback && reference.provider === 'youtube') {
      const media = await youtube.publicAudio(reference.id, youtubeRequest, code=>{reason=code;});
      if (media) {
        const track = {
          source: 'youtube', title: cleanLabel(media.title) || 'YouTube · ' + reference.id,
          artist: cleanLabel(media.artist) || null, artworkUrl: `https://i.ytimg.com/vi/${reference.id}/hqdefault.jpg`,
          durationMs: Number.isFinite(media.durationMs) && media.durationMs > 0 ? media.durationMs : null,
          [youtubeVideo]: reference.id
        };
        pendingMedia.set(track, { url: media.url, alternate:media.alternate, until: Date.now() + 60_000 });
        return track;
      }
    }
    const details = await providerMetadata(reference).catch(() => null);
    metadata = { title: details?.title || label + ' · ' + reference.id, artist: details?.artist || null,
      artworkUrl: details?.artworkUrl || null, durationMs: details?.durationMs ?? null };
    if (!mapping) throw missingAudio(label, metadata, reference.id, reason);
    audio = safeUrl(mapping);
  }
  if (YOUTUBE_HOSTS.has(audio.hostname) || SPOTIFY_HOSTS.has(audio.hostname) || !hosts.has(audio.hostname)) throw forbiddenHost();
  return { ...metadata, url: audio.href, source: reference && playback ? 'library' : reference?.provider || 'direct', [permitHosts]: hosts };
}

function validAudioType(header, url) {
  const type = String(header || '').split(';', 1)[0].trim().toLowerCase();
  if (/(?:mpegurl|m3u|scpls|xspf|sdp)/u.test(type)) return false;
  return type.startsWith('audio/') || ['application/ogg', 'video/ogg', 'video/webm'].includes(type)
    || ((!type || type === 'application/octet-stream') && AUDIO_EXTENSIONS.test(url.pathname));
}

async function open(track, settings) {
  if (localMedia.has(track)) return require('node:stream').Readable.from([localMedia.get(track)]);
  const stream = track?.[audiusStream];
  const video = track?.[youtubeVideo];
  const attachment = uploadedMedia.get(track);
  const entry = libraryEntries.get(track);
  const archive = archiveRecordings.get(track);
  let target, approved;
  if (video) {
    const cached = pendingMedia.get(track);
    pendingMedia.delete(track);
    let reason;
    const media = cached?.until > Date.now() ? cached : await youtube.publicAudio(video, youtubeRequest, code=>{reason=code;});
    const started = Date.now();
    for (const address of new Set([media?.url,media?.alternate])) {
      if (!address || Date.now()-started > 6000) break;
      try {
        const { response } = await openResponse(safeUrl(address,8192), youtube.permitted,
          { Accept:'audio/*, video/mp4, video/webm' });
        const type = String(response.headers['content-type']||'').split(';')[0].trim();
        if (/^(?:audio|video)\/(?:mp4|webm)$/i.test(type)) return monitor(response);
        response.destroy();
      } catch {
        // Try only the second format supplied for this same video.
      }
    }
    if (media) youtube.unavailable('media-open');
    throw missingAudio('YouTube', track, video, reason);
  } else if (archive) {
    ({target,approved} = await archiveTarget(archive));
  } else if (attachment) {
    target = attachment;
    approved = url => url.href === attachment.href;
  } else if (stream) {
    target = new URL(stream.id + '/stream?app_name=NexaBot', AUDIUS_API);
    approved = url => audiusTarget(url, target, stream.cid);
  } else {
    if (entry && (settings?.sourceLinks?.[entry.page] !== entry.source || settings?.sourceTitles?.[entry.page] !== entry.name)) {
      throw new MusicSourceError(409, 'This library entry changed. Search again.', 'Ez a zenetári bejegyzés megváltozott. Keress rá újra.');
    }
    target = safeUrl(entry?.source || track?.url);
    const hosts = settings === undefined ? track?.[permitHosts] : allowedDomains(settings);
    approved = url => hosts?.has(url.hostname) && !YOUTUBE_HOSTS.has(url.hostname) && !SPOTIFY_HOSTS.has(url.hostname);
  }
  let response, url;
  try {
    ({response,url} = await openResponse(target, approved, { Accept: 'audio/*, application/ogg, application/octet-stream' },
      MAX_REDIRECTS, archive ? 6000 : REQUEST_TIMEOUT_MS));
  } catch (error) {
    if (attachment) throw new MusicSourceError(422,'The Discord file expired or is unavailable. Send it again.',
      'A Discord-fájl lejárt vagy nem érhető el. Töltsd fel újra.');
    throw error;
  }
  if (archive && (!/^audio\/mpeg(?:;|$)/i.test(response.headers['content-type'] || '') ||
      (response.headers['content-length'] && Number(response.headers['content-length']) !== archive.file.bytes))) {
    response.destroy();
    throw unavailable();
  }
  if (!validAudioType(response.headers['content-type'], url)) {
    response.destroy();
    throw new MusicSourceError(415, 'Use a direct, approved audio file or radio stream. HTML and playlists cannot be played.',
      'Közvetlen, engedélyezett hangfájlt vagy rádióstreamet adj meg. A weboldal és a lejátszási lista nem játszható le.');
  }
  return monitor(response);
}

function monitor(response) {
  response.setTimeout(STREAM_IDLE_MS, () => response.destroy(timedOut()));
  response.on('pause', () => response.setTimeout(0));
  response.on('resume', () => response.setTimeout(STREAM_IDLE_MS));
  return response;
}

module.exports = { resolve, open, youtubeMetadata, libraryTracks, upload, localAudio, localSize, MAX_UPLOAD, searchAudius, searchArchive, normalizeTitle, audiusArt, sanitizeSourceSettings, normalizeSettings, isPublicAddress, MusicSourceError };
