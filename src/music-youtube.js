'use strict';

// Also served in the music page script. Keep this parser pure and independent
// of Node. Never forward a playlist, tracking data or an arbitrary host.
function youtubeLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return '';
  const text = value.trim().replace(/^<([^<>]+)>$/, '$1');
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
    if (!f?.url || f.cipher || f.signature_cipher || f.drm_families?.length ||
        f.drm_track_type || f.fair_play_key_uri || f.is_type_otf ||
        (f.audio_track && !f.audio_track.audio_is_default)) return false;
    try { return permitted(new URL(f.url)); } catch { return false; }
  }
  const audio = (streaming?.adaptive_formats || []).filter(f => allowed(f) &&
    !f.has_video && /^audio\/(?:webm|mp4)(?:;|$)/i.test(f.mime_type));
  // Some videos only have a combined stream. Prefer the lowest bandwidth
  // rendition with a real audio track. FFmpeg maps only the audio to Discord.
  const combined = (streaming?.formats || []).filter(f => allowed(f) &&
    (f.has_audio || /\b(?:mp4a|opus|vorbis)\b/i.test(f.mime_type)) &&
    /^video\/(?:mp4|webm)(?:;|$)/i.test(f.mime_type) && f.height <= 480 &&
    (!f.bitrate || f.bitrate <= 2_000_000));
  audio.sort((a,b)=>b.bitrate-a.bitrate);
  combined.sort((a,b)=>a.bitrate-b.bitrate);
  const primary = audio[0] || combined[0];
  if (!primary) return null;
  const alternate = audio.length ? combined[0] || audio.find(f=>f.url!==primary.url) : null;
  return { url:primary.url, alternate:alternate?.url, durationMs:primary.approx_duration_ms };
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

async function publicAudio(id) {
  if (!/^[\w-]{11}$/.test(id)) return null;
  let stage = 'player-request';
  try {
    const { Innertube } = await import('youtubei.js');
    const signal = AbortSignal.timeout(6000);
    const api = await Innertube.create({
      generate_session_locally: true, retrieve_player: false, retrieve_innertube_config: false,
      fetch: async (target, options) => {
        const url = new URL(target.url || target);
        if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/youtubei/v1/player') throw Error('Unsupported request');
        const response = await fetch(target, { ...options, redirect: 'error', signal });
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
          stage = 'player-http-'+Number(response.status);
          await response.body?.cancel();
          throw Error('Player unavailable');
        }
        let bytes = 0;
        const chunks = [];
        for await (const chunk of response.body) {
          if ((bytes += chunk.length) > 2 * 1024 * 1024) throw Error('Player response too large');
          chunks.push(chunk);
        }
        return new Response(Buffer.concat(chunks), { headers: { 'content-type': 'application/json' } });
      }
    });
    const data = await api.getBasicInfo(id, { client: 'ANDROID' });
    const video = data.basic_info;
    if (data.playability_status?.status !== 'OK') return unavailable('player-restricted');
    if (!video || video.id !== id || video.is_private || video.is_live ||
        video.is_upcoming || video.is_unlisted || video.has_ypc_metadata) return unavailable('not-public-vod');
    const format = directFormats(data.streaming_data);
    if (!format) return unavailable('no-direct-format');
    return { ...format, title:video.title, artist:video.author };
  } catch {
    return unavailable(stage);
  }
}

function permitted(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    url.hostname.endsWith('.googlevideo.com') && url.pathname === '/videoplayback';
}
module.exports = { youtubeLink, publicAudio, permitted, unavailable };
