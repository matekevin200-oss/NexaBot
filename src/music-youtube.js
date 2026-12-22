'use strict';

// Also served in the music page script. Keep this parser pure and independent
// of Node. Never forward a playlist, tracking data or an arbitrary host.
function youtubeLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  // Accept a single Markdown share link as well as a raw address.
  const text = value.trim().replace(/^\[[^\[\]\r\n]{1,250}\]\(([^()\s]+)\)$/u, '$1').replace(/^<([^<>]+)>$/, '$1');
  if (/[\s\\<>\u0000-\u001f\u007f]/u.test(text) ||
      !/^(?:https?:\/\/)?(?:(?:(?:www|music|m)\.)?youtube\.com|(?:www\.)?youtube-nocookie\.com|(?:www\.)?youtu\.be)\//i.test(text)) return '';
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text); } catch { return ''; }
  const short = /^(?:www\.)?youtu\.be$/.test(url.hostname);
  const path = url.pathname;
  let id;
  if (short) id = path.match(/^\/([\w-]{11})\/?$/)?.[1];
  else if (/^\/watch\/?$/.test(path) && url.searchParams.getAll('v').length === 1) id = url.searchParams.get('v');
  else id = path.match(/^\/(?:embed|shorts|live)\/([\w-]{11})\/?$/)?.[1];
  return /^[\w-]{11}$/.test(id || '') ? 'https://www.youtube.com/watch?v=' + id : '';
}

// Only formats already returned with a public HTTPS URL. No player code,
// credentials, paid content, signature processing or protected formats.
function directFormats(streaming) {
  function allowed(f) {
    if (typeof f?.url !== 'string' || f.url.length > 8192 || /[\\\s]/.test(f.url) ||
        f.cipher || f.signatureCipher || f.drmFamilies?.length ||
        f.drmTrackType || f.fairPlayKeyUri || f.type === 'FORMAT_STREAM_TYPE_OTF' ||
        (f.audioTrack && !f.audioTrack.audioIsDefault)) return false;
    try { return permitted(new URL(f.url)); } catch { return false; }
  }
  const list = value => Array.isArray(value) ? value : [];
  const audio = list(streaming?.adaptiveFormats).filter(f => allowed(f) &&
    !f.qualityLabel && /^audio\/(?:webm|mp4)(?:;|$)/i.test(f.mimeType));
  // Some videos only have a combined stream. Prefer the lowest bandwidth
  // rendition with a real audio track. FFmpeg maps only the audio to Discord.
  const combined = list(streaming?.formats).filter(f => allowed(f) &&
    (f.audioQuality || f.audioBitrate || /\b(?:mp4a|opus|vorbis)\b/i.test(f.mimeType)) &&
    /^video\/(?:mp4|webm)(?:;|$)/i.test(f.mimeType) && f.height <= 480 &&
    (!f.bitrate || f.bitrate <= 2_000_000));
  audio.sort((a,b)=>b.bitrate-a.bitrate);
  combined.sort((a,b)=>a.bitrate-b.bitrate);
  const primary = audio[0] || combined[0];
  if (!primary) return null;
  const alternate = audio.length ? combined[0] || audio.find(f=>f.url!==primary.url) : null;
  return { url:primary.url, alternate:alternate?.url, durationMs:Number(primary.approxDurationMs) };
}

// Keep diagnostics useful without logging a user's query, video ID, or
// temporary media addresses. Rate-limit recurring errors by fixed category.
const logged = new Map();
function unavailable(reason) {
  if ((logged.get(reason) || 0) <= Date.now()) {
    logged.set(reason,Date.now()+60_000);
    console.warn('NEXA MUSIC public source unavailable · '+reason);
  }
  return null;
}

// Distinguish transport errors from a refusal to play. Never print an upstream
// exception or status message (either can contain temporary media URLs).
class SourceFailure extends Error {
  constructor(code, retry = false) {
    super(code);
    this.retry = retry;
  }
}

function failure(error) {
  if (error instanceof SourceFailure) return error;
  if (error?.status === 403 || error?.status === 400) return new SourceFailure('unsafe-request');
  if (error?.status === 502) return new SourceFailure('connection', true);
  if (error?.cause?.message === 'unexpected redirect') return new SourceFailure('redirect');
  if (error?.status === 504 || error?.name === 'TimeoutError' || error?.name === 'AbortError') return new SourceFailure('timeout', true);
  if (error instanceof SyntaxError) return new SourceFailure('invalid-json', true);
  const code = error?.cause?.code || error?.code;
  if (['ENOTFOUND','ECONNRESET','EAI_AGAIN','ETIMEDOUT','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET'].includes(code)) {
    return new SourceFailure(code.toLowerCase(), true);
  }
  if (code && /^(?:CERT_|ERR_TLS_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_)/.test(code)) return new SourceFailure('tls');
  return new SourceFailure(error?.message === 'fetch failed' ? 'network' : 'client', true);
}

// The initial client and the pinned HTTPS retry share one deadline. A real
// HTTP response (including a redirect, denial or rate limit) is final.
async function readResponse(target, options, mime, limit, timeout, retryRequest) {
  const deadline = AbortSignal.timeout(timeout);
  const init = { ...options, redirect:'error', credentials:'omit' };
  try {
    const first = retryRequest ? AbortSignal.timeout(Math.ceil(timeout/2)) : deadline;
    return await readBody(await fetch(target, { ...init, signal:first }), mime, limit);
  } catch (error) {
    if (!retryRequest || deadline.aborted || error instanceof SourceFailure) throw error;
    const problem = failure(error);
    if (!problem.retry || problem.message === 'client' || (error?.cause?.code && problem.message === 'network')) throw error;
    return readBody(await retryRequest(target, { ...init, signal:deadline }), mime, limit);
  }
}

async function readBody(response, mime, limit) {
  if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== mime) {
    await response.body?.cancel().catch(()=>{});
    if (response.ok) throw new SourceFailure('unexpected-type');
    throw new SourceFailure('http-'+response.status, response.status >= 500 || response.status === 408);
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    if ((bytes += chunk.length) > limit) throw new SourceFailure('oversize');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function player(id, retryRequest) {
  const { Innertube } = await import('youtubei.js');
  const api = await Innertube.create({
    generate_session_locally:true, retrieve_player:false, retrieve_innertube_config:false,
    fetch: async (target, options) => {
      const url = new URL(target.url || target);
      if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/youtubei/v1/player') throw new SourceFailure('bad-target');
      const body = await readResponse(target, options, 'application/json', 2 * 1024 * 1024, 7000, retryRequest);
      return new Response(body, { headers:{ 'content-type':'application/json' } });
    }
  });
  // getBasicInfo constructs a full VideoInfo, which can throw on unrelated
  // presentation metadata before we see the actual playability status.
  const { data } = await api.actions.execute('/player', { videoId:id, client:'ANDROID', parse:false });
  return data?.playerResponse ?? data;
}

// During a player API outage, the ordinary public watch page can contain
// the same record as static JSON. Only read an initial literal. Never run JS.
async function watchPage(id, retryRequest) {
  const body = await readResponse('https://www.youtube.com/watch?v='+id, {
    headers:{ Accept:'text/html' }
  }, 'text/html', 3 * 1024 * 1024, 5000, retryRequest);
  const html = body.toString('utf8');
  const start = /<script\b[^>]{0,512}>\s*(?:var\s+)?ytInitialPlayerResponse\s*=\s*(?=\{)/i.exec(html);
  if (!start) throw new SourceFailure('no-record');
  const offset = start.index+start[0].length;
  const end = html.indexOf('</script>', offset);
  if (end === -1) throw new SourceFailure('truncated');
  let depth = 0, quoted = false;
  for (let i=offset; i<end; i++) {
    const ch = html[i];
    if (quoted && ch === '\\') { i++; continue; }
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) return JSON.parse(html.slice(offset,i+1));
  }
  throw new SourceFailure('truncated');
}

function audioFrom(data, id) {
  const status = data?.playabilityStatus?.status;
  if (!status) throw new SourceFailure('missing-status', !data?.error);
  if (status !== 'OK') {
    const reason = data.playabilityStatus.reason;
    if (status === 'ERROR' && typeof reason === 'string' && /try again later|temporarily unavailable/i.test(reason)) {
      throw new SourceFailure('temporary', true);
    }
    if (status === 'ERROR' && typeof reason === 'string' && /version of (?:this )?(?:app|client)|update (?:your|the) app|client is no longer supported/i.test(reason)) {
      throw new SourceFailure('unsupported-client', true);
    }
    const label = { LOGIN_REQUIRED:'login-required', AGE_CHECK_REQUIRED:'age-check',
      UNPLAYABLE:'unplayable', ERROR:'unavailable', LIVE_STREAM_OFFLINE:'offline' };
    throw new SourceFailure(Object.hasOwn(label,status) ? label[status] : 'restricted');
  }
  const video = data.videoDetails;
  const meta = data.microformat?.playerMicroformatRenderer;
  if (video?.videoId !== id || video.isPrivate || video.isLive || video.isUpcoming ||
      video.isUnlisted || meta?.isUnlisted || video.hasYpcMetadata || meta?.hasYpcMetadata ||
      meta?.liveBroadcastDetails?.isLiveNow || data.streamingData?.licenseInfos?.length) {
    throw new SourceFailure('not-public-vod');
  }
  const format = directFormats(data.streamingData);
  if (!format) throw new SourceFailure('no-direct-format');
  return { ...format, title:video.title, artist:video.author };
}

async function publicAudio(id, retryRequest, onFailure) {
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return null;
  try {
    return audioFrom(await player(id, retryRequest), id);
  } catch (error) {
    const problem = failure(error);
    unavailable('player-'+problem.message);
    if (!problem.retry) {
      onFailure?.(problem.message);
      return null;
    }
  }
  try {
    return audioFrom(await watchPage(id, retryRequest), id);
  } catch (error) {
    const problem = failure(error);
    onFailure?.(problem.message);
    return unavailable('watch-'+problem.message);
  }
}

function permitted(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    url.hostname.endsWith('.googlevideo.com') && url.pathname === '/videoplayback';
}
const WATCH_TOGETHER = 'https://discord.com/application-directory/880218394199220334';
module.exports = { youtubeLink, publicAudio, permitted, unavailable, WATCH_TOGETHER };
