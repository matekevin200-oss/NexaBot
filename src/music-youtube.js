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

// Only public, directly playable audio. Never evaluate remote player code,
// supply credentials or save a temporary media link to the queue/database.
async function publicAudio(id) {
  if (!/^[\w-]{11}$/.test(id)) return null;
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
    if (video.id !== id || data.playability_status?.status !== 'OK' || video.is_private || video.is_live ||
        video.is_upcoming || video.is_unlisted || video.has_ypc_metadata) return null;
    const formats = (data.streaming_data?.adaptive_formats || []).filter(f =>
      f.url && !f.cipher && !f.signature_cipher && !f.drm_families?.length && !f.drm_track_type &&
      !f.fair_play_key_uri && f.has_audio && !f.has_video && !f.is_type_otf &&
      (!f.audio_track || f.audio_track.audio_is_default) &&
      /^audio\/(?:webm|mp4)(?:;|$)/i.test(f.mime_type) && permitted(new URL(f.url)));
    const best = formats.sort((a,b) => b.bitrate - a.bitrate)[0];
    if (!best) return null;
    return { url: best.url, title: video.title, artist: video.author, durationMs: best.approx_duration_ms };
  } catch {
    // Includes geographic restrictions, login requirements and timeouts.
    return null;
  }
}

function permitted(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    url.hostname.endsWith('.googlevideo.com') && url.pathname === '/videoplayback';
}
module.exports = { youtubeLink, publicAudio, permitted };
