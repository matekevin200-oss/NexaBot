'use strict';
(() => {
  const hu = document.documentElement.lang === 'hu';
  const t = (a,b) => hu?a:b;
  const start = document.querySelector('#start'), stop = document.querySelector('#stop');
  const stage = document.querySelector('#stage'), output = document.querySelector('output');
  const media = navigator.mediaDevices, mime='audio/webm;codecs=opus';
  const endpoint = location.pathname.replace(/\/dj$/, '');
  const csrf = document.querySelector('#csrf').value;
  const handle = window.crypto?.randomUUID?.();
  const youtube = 'https://www.youtube.com';
  const initial = /^#video=([\w-]{11})$/.exec(location.hash)?.[1];
  const idle = t('DJ-mód aktív. A Discordon jöhet a /play és a YouTube-link.','DJ mode is active. Use /play with a YouTube link in Discord.');
  const failed = t('A kapcsolat lezárult. Ellenőrizd a hangcsatornát és a zenei jogosultságokat.','Connection closed. Check voice and music access.');
  const blocked = t('A videó itt nem játszható le. Kérj másikat a /play paranccsal.','This video cannot be played here. Request another with /play.');
  const select = t('Válaszd ezt a NEXA DJ lapot, és kapcsold be a lap hangját.','Choose this NEXA DJ tab and enable tab audio.');
  let host=null, video=null, requested=false;
  if (!handle || !media?.getDisplayMedia || !media.setCaptureHandleConfig || !window.MediaRecorder?.isTypeSupported(mime)) {
    start.disabled=true;
    output.textContent=t('Használj asztali Chrome vagy Edge böngészőt.','Use Chrome or Edge on desktop.');
    return;
  }
  media.setCaptureHandleConfig({handle,exposeOrigin:true,permittedOrigins:[location.origin]});
  if (initial) start.textContent=t('DJ-mód és a videó indítása','Start DJ mode and play the video');

  function clearVideo() {
    const old=video;
    video=null;
    if (!old) return;
    clearTimeout(old.timeout);
    clearInterval(old.handshake);
    if (old.recorder && old.recorder.state!=='inactive') old.recorder.stop();
    old.frame.remove();
    stage.querySelector('img').hidden=false;
  }
  function finish(job,text) {
    if (!job || job!==host) return;
    host=null;
    clearTimeout(job.timeout);
    clearVideo();
    job.capture?.getTracks().forEach(track=>track.stop());
    job.ws?.close();
    start.hidden=false;
    stop.hidden=true;
    document.body.removeAttribute('data-active');
    output.textContent=text;
  }
  function endTrack(item,reason) {
    if (!item || video!==item || item.ending) return;
    item.ending=true;
    const complete=()=>{
      if (item!==video) return;
      if (host.ws.readyState===WebSocket.OPEN) host.ws.send(reason+':'+item.seq);
      clearVideo();
      output.textContent=reason==='error'?blocked:idle;
    };
    // Finish the final WebM fragment before advancing the Discord queue.
    if (reason==='ended' && item.recorder?.state==='recording') {
      item.recorder.onstop=complete;
      item.recorder.stop();
    } else complete();
  }
  function send(item,func,args=[]) {
    item.frame.contentWindow?.postMessage(JSON.stringify({event:'command',func,args,id:item.frame.id,channel:'widget'}),youtube);
  }
  function record(item) {
    if (item.recorder || video!==item) return;
    const job=host;
    try {
      const recorder=item.recorder=new MediaRecorder(new MediaStream([job.sound]),{mimeType:mime,audioBitsPerSecond:96000});
      recorder.onerror=()=>endTrack(item,'error');
      recorder.ondataavailable=({data})=>{
        if (!data.size || item!==video || job!==host) return;
        try {
          if (job.ws.readyState!==WebSocket.OPEN || job.ws.bufferedAmount>128*1024 || data.size>65532) {
            return finish(job,failed);
          }
          const seq=new ArrayBuffer(4);
          new DataView(seq).setUint32(0,item.seq);
          job.ws.send(new Blob([seq,data]));
        } catch { finish(job,failed); }
      };
      recorder.start(300);
      output.textContent=t('Hangra várunk. Ha a videó áll, kattints a ▶ gombra.','Waiting for audio. If the video is paused, press ▶.');
    } catch { endTrack(item,'error'); }
  }
  function load(command) {
    clearVideo();
    if (!/^[\w-]{11}$/.test(command.id) || !Number.isSafeInteger(command.seq)) return finish(host,failed);
    const frame=document.createElement('iframe');
    const item=video={seq:command.seq,id:command.id,frame};
    frame.id='nexa-player-'+item.seq;
    frame.title='YouTube';
    frame.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';
    frame.referrerPolicy='strict-origin-when-cross-origin';
    frame.src=youtube+'/embed/'+command.id+'?'+new URLSearchParams({
      enablejsapi:'1',autoplay:'1',playsinline:'1',origin:location.origin,rel:'0'
    });
    frame.addEventListener('load',()=>{
      if (item!==video) return;
      clearInterval(item.handshake);
      const listen=()=>frame.contentWindow?.postMessage(JSON.stringify({event:'listening',id:frame.id,channel:'widget'}),youtube);
      listen();
      item.handshake=setInterval(listen,500);
      // Audio capture must also work if the frame starts playing before
      // the first player-state event arrives.
      if (!item.paused) record(item);
    });
    stage.querySelector('img').hidden=true;
    stage.append(frame);
    output.textContent=t('Ha a videó nem indul el, nyomd meg rajta a ▶ gombot.','If playback does not start, press ▶ on the video.');
    item.timeout=setTimeout(()=>endTrack(item,'error'),18000);
  }
  window.addEventListener('message',event=>{
    const item=video;
    if (!item || event.origin!==youtube || event.source!==item.frame.contentWindow || typeof event.data!=='string') return;
    let message;
    try { message=JSON.parse(event.data); } catch { return; }
    if (!message) return;
    if (message.info?.videoData?.video_id && message.info.videoData.video_id!==item.id && message.info.playerState===1) {
      return endTrack(item,'error');
    }
    if (message.event==='onReady' || message.event==='initialDelivery') {
      clearInterval(item.handshake);
      if (!item.ready) {
        item.ready=true;
        for (const name of ['onStateChange','onError','onAutoplayBlocked']) send(item,'addEventListener',[name]);
        send(item,'playVideo');
      }
    }
    if (message.event==='onError') return endTrack(item,'error');
    if (message.event==='onAutoplayBlocked') output.textContent=t('Kattints a videón a ▶ gombra az indításhoz.','Press ▶ on the video to start.');
    const state=message.event==='onStateChange'?message.info:message.info?.playerState;
    if (state===1 && !item.paused) record(item);
    if (state===0 && item.recorder && !item.paused) endTrack(item,'ended');
  });
  async function post(data) {
    const response=await fetch(endpoint,{method:'POST',redirect:'error',credentials:'same-origin',
      headers:{Accept:'application/json'},body:new URLSearchParams({csrf,...data})});
    const result=await response.json();
    if (!response.ok) throw Error(failed);
    return result;
  }
  function listen(job,event) {
    if (job!==host) return;
    if (event.data==='dj-ready') {
      clearTimeout(job.timeout);
      document.body.dataset.active='';
      output.textContent=idle;
      if (initial && !requested) {
        requested=true;
        start.textContent=t('DJ-mód indítása','Start DJ mode');
        history.replaceState(null,'',location.pathname);
        post({action:'play',input:youtube+'/watch?v='+initial}).catch(()=>{
          if (job===host && !video) output.textContent=blocked;
        });
      }
      return;
    }
    let cmd;
    try { cmd=JSON.parse(event.data); } catch { return finish(job,failed); }
    if (cmd.type==='load') return load(cmd);
    if (!video || cmd.seq!==video.seq) return;
    if (cmd.type==='stop') { clearVideo(); output.textContent=idle; }
    else if (cmd.type==='audible') {
      clearTimeout(video.timeout);
      output.textContent=t('A NEXA hangot kap. Következő szám hozzáadása a /play paranccsal.','NEXA is receiving audio. Use /play to queue another track.');
    } else if (cmd.type==='pause') {
      video.paused=true;
      if (video.recorder?.state==='recording') video.recorder.pause();
      send(video,'pauseVideo');
      output.textContent=t('Szünetel','Paused');
    } else if (cmd.type==='resume') {
      video.paused=false;
      if (video.recorder?.state==='paused') video.recorder.resume();
      send(video,'playVideo');
      output.textContent=t('Lejátszás folytatva','Playback resumed');
    }
  }
  start.addEventListener('click',async()=>{
    if (host) return;
    const job=host={};
    start.hidden=true;
    stop.hidden=false;
    output.textContent=select;
    try {
      const capture=await media.getDisplayMedia({video:{displaySurface:'browser'},audio:{suppressLocalAudioPlayback:true},
        preferCurrentTab:true,selfBrowserSurface:'include',surfaceSwitching:'exclude',systemAudio:'exclude',monitorTypeSurfaces:'exclude'});
      if (host!==job) { capture.getTracks().forEach(track=>track.stop()); return; }
      job.capture=capture;
      const image=capture.getVideoTracks()[0];
      const selected=image?.getCaptureHandle?.();
      const sound=job.sound=capture.getAudioTracks()[0];
      if (image?.getSettings().displaySurface!=='browser' || selected?.handle!==handle ||
          selected?.origin!==location.origin || sound?.readyState!=='live') return finish(job,select);
      // The video track only verifies that this exact tab was selected.
      image.stop();
      sound.addEventListener('ended',()=>finish(job,failed),{once:true});
      output.textContent=t('Csatlakozás a hangcsatornához…','Connecting to your voice channel…');
      job.timeout=setTimeout(()=>finish(job,failed),20000);
      const grant=await post({action:'share-tab',mode:'dj'});
      if (host!==job) return;
      const url=new URL(endpoint+'/live',location.origin);
      url.protocol=location.protocol==='https:'?'wss:':'ws:';
      const ws=job.ws=new WebSocket(url);
      ws.onopen=()=>{if(host===job)ws.send(grant.key);};
      ws.onmessage=event=>listen(job,event);
      ws.onclose=e=>finish(job,e.code===4409?t('Ebben a szobában már van DJ.','This room already has a DJ.'):failed);
      ws.onerror=()=>finish(job,failed);
    } catch (error) { finish(job,error.name==='NotAllowedError'?select:failed); }
  });
  stop.addEventListener('click',()=>finish(host,t('A megosztás leállt.','Sharing stopped.')));
  window.addEventListener('pagehide',()=>finish(host,failed));
})();
