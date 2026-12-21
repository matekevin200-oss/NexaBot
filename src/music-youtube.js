'use strict';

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
module.exports = { publicAudio, permitted };
