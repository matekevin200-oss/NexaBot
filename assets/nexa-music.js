(function initializeMusicCenter() {
'use strict';

for (const root of document.querySelectorAll('[data-music-root]')) {
  const endpoint = root.dataset.endpoint;
  if (!/^\/dashboard\/guild\/\d{16,22}\/music$/.test(endpoint || '')) continue;
  let labels;
  try { labels = JSON.parse(root.dataset.labels); } catch { continue; }

  const find = name => root.querySelector(`[data-music-${name}]`);
  const playing = find('playing');
  const picture = find('art');
  const artPlaceholder = find('art-empty');
  const queue = find('queue');
  const volume = find('volume');
  const loop = find('loop');
  const feedback = find('feedback');
  const syncStatus = find('sync');
  const search = find('input');
  const room = search?.form.querySelector('select[name=channelId]');
  const results = find('results');
  const stage = find('stage'), expand = find('expand'), upload = find('file'), drop = find('drop');
  // Keep the same player, controls, live subscriptions and focus when switching views.
  if (stage && expand && typeof stage.showModal === 'function') {
    expand.addEventListener('click', () => {
      if (stage.open) return stage.close();
      stage.append(playing);
      setText('stage-label', labels.closeStage);
      stage.showModal();
      expand.focus();
    });
    stage.addEventListener('close', () => {
      stage.after(playing);
      setText('stage-label', labels.stage);
      expand.focus({preventScroll:true});
    });
  } else if (expand) expand.hidden=true;
  if (drop && upload) {
    drop.addEventListener('dragover',event=>{
      event.preventDefault();
      if (!locked) drop.classList.add('over');
    });
    drop.addEventListener('dragleave',()=>drop.classList.remove('over'));
    drop.addEventListener('drop',event=>{
      event.preventDefault();
      drop.classList.remove('over');
      if (locked || event.dataTransfer?.files.length!==1) return;
      upload.files=event.dataTransfer.files;
      upload.dispatchEvent(new Event('change'));
    });
    upload.addEventListener('change',()=>{
      upload.setCustomValidity(upload.files[0]?.size>12*1024*1024 ? labels.large : '');
      upload.reportValidity();
    });
  }
  const share = find('share'), start = find('broadcast'), stop = find('end'), liveStatus=find('live');
  const original = find('original');
  const together = find('together'), video = find('video'), copied = find('copied');
  find('copy')?.addEventListener('click',async()=>{
    if (!video?.value || together.hidden) return;
    try {
      await navigator.clipboard.writeText(video.value);
      copied.textContent=labels.copied;
    } catch {
      video.focus();
      video.select();
      copied.textContent=labels.selectLink;
    }
  });
  function listeningOptions(url) {
    if (!together) return;
    together.hidden=!url;
    copied.textContent='';
    video.value=url || '';
    if (original) {
      original.hidden=!url;
      if (url) original.href=url;
      else original.removeAttribute('href');
    }
    if (url && !stage?.open) together.scrollIntoView({block:'nearest'});
  }
  function suggestTab(url) {
    if (!share || !url) return;
    original.href=url;
    original.hidden=false;
    if (!stage?.open) share.scrollIntoView({block:'nearest'});
  }
  if (share) {
    const linked=location.hash.match(/^#share=([\w-]{11})$/);
    if (linked) suggestTab(youtubeLink('youtu.be/'+linked[1]));
    const mime='audio/webm;codecs=opus';
    if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder?.isTypeSupported(mime)) {
      start.disabled=true;
      liveStatus.textContent=labels.liveUnsupported;
    }
    let current=null;
    const finish=(job,message)=>{
      if (!job || job!==current) return;
      current=null;
      clearTimeout(job.timeout);
      if (job.recorder?.state==='recording') job.recorder.stop();
      job.capture?.getTracks().forEach(track=>track.stop());
      job.socket?.close();
      share.removeAttribute('data-active');
      start.hidden=false;
      stop.hidden=true;
      liveStatus.textContent=message;
      schedule(300);
    };
    stop.addEventListener('click',()=>finish(current,labels.liveOff));
    window.addEventListener('pagehide',()=>finish(current,labels.liveOff));
    start.addEventListener('click',async()=>{
      if (current || locked) return;
      const job=current={};
      const selected=room?.value||'';
      start.hidden=true;
      stop.hidden=false;
      liveStatus.textContent=labels.liveTab;
      try {
        // Only this explicit button can open the browser's native picker.
        // Screen/window sources are refused, the video track is never sent.
        const capture=await navigator.mediaDevices.getDisplayMedia({
          video:{displaySurface:'browser'},audio:{suppressLocalAudioPlayback:true},
          selfBrowserSurface:'exclude',surfaceSwitching:'exclude',systemAudio:'exclude',monitorTypeSurfaces:'exclude'
        });
        if (job!==current) { capture.getTracks().forEach(track=>track.stop()); return; }
        job.capture=capture;
        const tab=capture.getVideoTracks()[0]?.getSettings().displaySurface;
        capture.getVideoTracks().forEach(track=>track.stop());
        const sound=capture.getAudioTracks()[0];
        if (tab!=='browser' || sound?.readyState!=='live') return finish(job,labels.liveTab);
        sound.addEventListener('ended',()=>finish(job,labels.liveOff),{once:true});
        liveStatus.textContent=labels.liveJoining;
        job.timeout=setTimeout(()=>finish(job,labels.liveError),30000);
        const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',redirect:'error',
          headers:{Accept:'application/json'},body:new URLSearchParams({csrf:search.form.elements.csrf.value,action:'share-tab',channelId:selected})});
        const grant=await response.json();
        if (current!==job) return;
        if (!response.ok || !grant.key) return finish(job,grant.error || labels.liveError);
        const url=new URL(endpoint+'/live',location.origin);
        url.protocol=location.protocol==='https:'?'wss:':'ws:';
        const ws=job.socket=new WebSocket(url);
        ws.onopen=()=>{if(current===job)ws.send(grant.key);};
        ws.onclose=event=>finish(job,event.code===4409?labels.liveBusy:event.code===1000?labels.liveOff:labels.liveError);
        ws.onerror=()=>finish(job,labels.liveError);
        ws.onmessage=event=>{
          if (current!==job) return;
          if (event.data==='audible') {
            liveStatus.textContent=labels.liveOn;
            return;
          }
          if (event.data!=='ready' || job.recorder) return;
          clearTimeout(job.timeout);
          try {
            const recorder=job.recorder=new MediaRecorder(new MediaStream([sound]),{mimeType:mime,audioBitsPerSecond:96000});
            recorder.ondataavailable=({data})=>{
              if (job!==current || !data.size) return;
              if (ws.readyState!==WebSocket.OPEN || ws.bufferedAmount>128*1024 || data.size>64*1024) return finish(job,labels.liveError);
              ws.send(data);
            };
            recorder.onerror=()=>finish(job,labels.liveError);
            recorder.onstop=()=>finish(job,labels.liveOff);
            recorder.start(300);
            share.setAttribute('data-active','');
            liveStatus.textContent=labels.liveWaiting;
            schedule(1200);
          } catch { finish(job,labels.liveError); }
        };
      } catch(error) {
        finish(job,error.name==='NotAllowedError'?labels.liveTab:labels.liveError);
      }
    });
  }
  let locked = false;
  let revision = 0;
  let timer = null;
  let request = null;
  let stopped = false;
  let failures = 0;
  let queueFingerprint = '';
  let failedArtwork = null;

  function setText(field, value) {
    const element = find(field);
    if (element && element.textContent !== value) element.textContent = value;
  }

  function displayLength(value) {
    if (!Number.isFinite(value) || value <= 0) return '—';
    const seconds = Math.floor(value / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function drawArtwork(value) {
    // The server exposes thumbnails only from official artwork hosts.
    if (!value || value === failedArtwork) {
      picture.hidden = true;
      if (picture.hasAttribute('src')) picture.removeAttribute('src');
      artPlaceholder.hidden = false;
      return;
    }
    if (picture.getAttribute('src') !== value) picture.setAttribute('src', value);
    picture.hidden = false;
    artPlaceholder.hidden = true;
  }

  picture.addEventListener('error', () => {
    failedArtwork = picture.getAttribute('src');
    drawArtwork(null);
  });
  if (picture.hasAttribute('src') && picture.complete && !picture.naturalWidth) {
    failedArtwork = picture.getAttribute('src');
    drawArtwork(null);
  }

  const timeline=find('timeline'), progress=find('progress');
  let sampleAt=performance.now(), elapsed=progress?.value||0;
  function paintTime() {
    if (document.hidden || !timeline || timeline.hidden) return;
    const running=playing.dataset.status==='playing';
    const current=Math.min(progress.max,elapsed+(running?Math.min(15000,performance.now()-sampleAt):0));
    progress.value=current;
    setText('elapsed', current<1000?'0:00':displayLength(current));
  }
  let clock=setInterval(paintTime,1000);
  function apply(view, { editedVolume = false, editedLoop = false } = {}) {
    playing.dataset.status = view.status;
    if (timeline && progress) {
      timeline.hidden=!(view.current?.durationMs>0);
      progress.max=view.current?.durationMs||1;
      elapsed=view.elapsedMs||0;
      sampleAt=performance.now();
      setText('total',displayLength(progress.max));
      paintTime();
    }
    setText('state', labels.states[view.status] || labels.states.idle);
    setText('title', view.current?.title || labels.empty);
    setText('artist', view.current?.artist || '');
    setText('duration', displayLength(view.current?.durationMs));
    setText('channel', view.channel || '—');
    drawArtwork(view.current?.artworkUrl);
    const paused = view.status === 'paused';
    const toggle = find('toggle');
    if (toggle?.lastChild) toggle.lastChild.textContent = paused ? labels.resume : labels.pause;
    if (volume && (editedVolume || document.activeElement !== volume)) {
      volume.value = String(view.volume);
      setText('volume-label', `${volume.value}%`);
    }
    if (loop && (editedLoop || document.activeElement !== loop)) loop.value = view.loop;

    const tracks = Array.isArray(view.queue) ? view.queue : [];
    const next = find('next');
    if (next) {
      next.hidden = !tracks.length;
      next.textContent = tracks.length ? labels.next+' · '+tracks[0].title : '';
    }
    setText('count', String(view.queueLength ?? tracks.length));
    find('queue-empty').hidden = tracks.length > 0;
    const trackKey = JSON.stringify(tracks.map(track => [track.title, track.artist]));
    if (queueFingerprint !== trackKey) {
      queueFingerprint = trackKey;
      const entries = document.createDocumentFragment();
      for (const track of tracks) {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = track.title || '—';
        item.append(title);
        if (track.artist) {
          const artist = document.createElement('small');
          artist.textContent = track.artist;
          item.append(artist);
        }
        entries.append(item);
      }
      queue.replaceChildren(entries);
    }
  }

  function errorMessage(result) {
    const problem = result?.error;
    if (typeof problem === 'string') return problem;
    if (typeof problem?.message === 'string') return problem.message;
    return typeof result?.message === 'string' ? result.message : labels.failure;
  }

  function showResults(tracks = []) {
    if (!results) return;
    results.replaceChildren();
    results.hidden = !tracks.length;
    if (!tracks.length) return;
    const heading = document.createElement('strong');
    heading.textContent = labels.results;
    results.append(heading);
    for (const track of tracks) {
      const button = document.createElement('button');
      button.type = 'submit';
      button.className = 'music-result';
      button.name = 'choice';
      button.value = track.id;
      if (track.artworkUrl) {
        const cover = document.createElement('img');
        cover.alt = '';
        cover.referrerPolicy = 'no-referrer';
        cover.addEventListener('error', () => cover.remove(), { once: true });
        cover.src = track.artworkUrl;
        button.append(cover);
      }
      const title = document.createElement('strong');
      title.textContent = track.title;
      const byline = document.createElement('small');
      byline.textContent = [track.artist, displayLength(track.durationMs)].filter(Boolean).join(' · ');
      const play = document.createElement('span');
      play.textContent = '▶ ' + labels.play;
      button.append(title, byline, play);
      results.append(button);
    }
  }

  function schedule(milliseconds = 8500) {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(refresh, milliseconds);
  }

  async function refresh() {
    if (locked || request || document.hidden) {
      schedule();
      return;
    }
    const startRevision = revision;
    const currentRequest = new AbortController();
    request = currentRequest;
    const timeout = setTimeout(() => currentRequest.abort(), 6500);
    try {
      const query = room?.value ? '?channelId=' + encodeURIComponent(room.value) : '';
      const response = await fetch(`${endpoint}/state` + query, {
        headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', signal: currentRequest.signal
      });
      if (revision !== startRevision) return;
      if ([401, 403, 404].includes(response.status) || response.redirected) {
        stopped = true;
        syncStatus.textContent = labels.forbidden;
        return;
      }
      if (!response.ok) throw new Error(labels.disconnected);
      const result = await response.json();
      if (revision === startRevision && result?.player) {
        apply(result.player);
        failures = 0;
        syncStatus.textContent = '';
      }
    } catch {
      if (revision === startRevision && ++failures > 1) syncStatus.textContent = labels.disconnected;
    } finally {
      clearTimeout(timeout);
      if (request === currentRequest) request = null;
      schedule(failures > 1 ? 18000 : 8500);
    }
  }

  if (volume) volume.addEventListener('input', () => setText('volume-label', `${volume.value}%`));
  function updateSearch() {
    listeningOptions();
    showResults();
    const isLink=!!youtubeLink(search.value) || /^https:\/\//i.test(search.value.trim());
    const button=search.form.querySelector('button[value=search]');
    if (button) button.hidden=isLink;
    search.form.querySelector('button[value=play]')?.classList.toggle('secondary',!isLink);
  }
  search?.addEventListener('input',updateSearch);
  search?.addEventListener('paste', event => {
    if (locked || search.readOnly || event.defaultPrevented) return;
    const url = youtubeLink(event.clipboardData?.getData('text/plain'));
    if (!url) return;
    // Do not turn a paste into a command while editing part of a title.
    const extra = search.value.slice(0, search.selectionStart) + search.value.slice(search.selectionEnd);
    if (extra.trim()) return;
    event.preventDefault();
    search.value = url;
    updateSearch();
    search.form.requestSubmit(search.form.querySelector('button[value=play]'));
  });
  room?.addEventListener('change', () => {
    revision++;
    request?.abort();
    listeningOptions();
    showResults();
    schedule(0);
  });
  root.addEventListener('submit', async event => {
    const form = event.target;
    if (!form.matches('[data-music-form]')) return;
    event.preventDefault();
    if (locked) return;
    locked = true;
    revision += 1;
    request?.abort();
    feedback.textContent = '';
    root.setAttribute('aria-busy', 'true');
    const data = new FormData(form);
    const pressed = event.submitter;
    if (pressed?.name) data.set(pressed.name, pressed.value);
    let action = data.get('action') || (form.querySelector('[data-music-input]') ? 'play' : '');
    if (action==='search' && (youtubeLink(data.get('input')) || /^https:\/\//i.test(String(data.get('input')).trim()))) action='play';
    if (action) data.set('action', action);
    const file=action==='upload'?upload?.files[0]:null;
    if (action==='play') feedback.textContent=labels.opening;
    if (file) feedback.textContent=labels.uploading;
    if (room && !data.has('channelId')) data.set('channelId', room.value);
    if (action === 'search') {
      showResults();
      feedback.textContent = labels.searching;
    }
    if (upload) upload.disabled=true;
    if (room) room.disabled = true;
    if (search) search.readOnly = true;
    const disabled = [...root.querySelectorAll('button[type=submit]')].filter(button => !button.disabled);
    for (const button of disabled) button.disabled = true;
    try {
      const headers = { Accept:'application/json' };
      if (file) Object.assign(headers,{'Content-Type':'application/octet-stream',
        'X-Nexa-CSRF':data.get('csrf'),'X-Nexa-Name':encodeURIComponent(file.name),'X-Nexa-Room':room?.value||''});
      const response = await fetch(file ? endpoint+'/upload' : endpoint, {
        method: 'POST', credentials: 'same-origin', redirect:'error',
        headers, body: file || new URLSearchParams(data)
      });
      if (response.redirected || response.status === 401) throw new Error(labels.forbidden);
      const result = await response.json();
      if (action==='play' && (response.status===422 || result?.results)) listeningOptions(youtubeLink(data.get('input')));
      if (!response.ok || result?.ok === false || !result?.player) throw new Error(errorMessage(result));
      apply(result.player, { editedVolume: action === 'volume', editedLoop: action === 'loop' });
      if (result.results) showResults(result.results);
      if (action === 'play' && !result.results) {
        search.value = '';
        updateSearch();
      }
      if (file) upload.value='';
      feedback.dataset.kind = 'success';
      feedback.textContent = action === 'play' || file ? (result.results ? labels.alternatives : labels.added)
        : ['settings', '247'].includes(action) ? result.message || labels.saved : '';
      failures = 0;
      syncStatus.textContent = '';
    } catch (error) {
      feedback.dataset.kind = 'error';
      feedback.textContent = error.message || labels.failure;
    } finally {
      for (const button of disabled) button.disabled = false;
      if (upload) upload.disabled=false;
      if (room) room.disabled = false;
      if (search) search.readOnly = false;
      root.removeAttribute('aria-busy');
      locked = false;
      schedule();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) request?.abort();
    else schedule(0);
  });
  window.addEventListener('pagehide', () => {
    clearInterval(clock);
    clearTimeout(timer);
    request?.abort();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) {clock=setInterval(paintTime,1000);schedule(0);} });
  schedule();
}
})();
