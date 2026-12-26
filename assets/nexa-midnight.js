(()=>{
  'use strict';
  const root=document.querySelector('[data-midnight]');
  if(!root)return;
  const $=s=>document.querySelector(s),stage=$('[data-stage]'),sky=$('[data-sky]'),card=$('[data-card]');
  const target=Number(root.dataset.target),start=performance.now(),wall=Date.now();
  const server=Number(root.dataset.now)||wall;
  const t=(hu,en)=>root.dataset.locale==='hu'?hu:en;
  const palettes={
    ice:['#04112d','#103a78','#72dfff','#b7caff','#ffd98c'],
    aurora:['#0d0a31','#382f7a','#71ffeb','#da9dff','#ffdbbc'],
    gold:['#150f25','#56324b','#ffd77b','#ffe9b7','#ff997d']
  };
  // Seed the scene so the skyline and reflections stay still when text changes.
  function scene(canvas,colors=palettes.ice,poster=false){
    const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
    const final=!poster&&stage.classList.contains('mn-final');
    const mobile=!poster && root.clientWidth<=780 && stage.clientWidth<850;
    let seed=2027;
    const rand=()=>((seed=(seed*1664525+1013904223)>>>0)/4294967296);
    const [navy,haze,ice,pearl,gold]=colors;
    function glow(x,y,r,color,strength){
      const g=c.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,color);g.addColorStop(1,color+'00');
      c.globalAlpha=strength;c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);c.globalAlpha=1;
    }
    function line(x,y,endX,endY,width,color){
      c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(endX,endY);c.stroke();
    }
    function burst(x,y,r,color){
      glow(x,y,r,color,.14);
      for(let i=0;i<80;i++){
        const a=i/80*Math.PI*2+rand()*.05,reach=r*(.48+rand()*.55);
        const point=k=>[x+Math.cos(a)*k*reach,y+Math.sin(a)*k*reach+.18*k*k*r];
        const from=point(.13+rand()*.28),end=point(1);
        const g=c.createLinearGradient(...from,...end);
        g.addColorStop(0,color+'00');g.addColorStop(.83,color+'ad');g.addColorStop(1,color+'05');
        c.beginPath();c.moveTo(...from);c.quadraticCurveTo(...point(.56),...end);c.strokeStyle=g;c.lineWidth=rand()+.8;c.stroke();
        for(let l=0;l<4;l++){const [px,py]=point(.52+rand()*.54);c.fillStyle=color;c.globalAlpha=rand();c.fillRect(px,py,2,2);}
      }
      c.globalAlpha=1;glow(x,y,r*.16,color,.75);
    }
    c.fillStyle=navy;c.fillRect(0,0,w,h);
    const cx=poster||final||mobile?w*.50:w*.775, cy=final?h*.46:poster?h*.40:mobile?Math.min(h*.195,w*.265):h*.46;
    const size=final?Math.min(w*.29,h*.31):poster?320:mobile?Math.min(w*.295,h*.23):Math.min(w*.147,h*.38);
    const river=final?h*.91:poster?h*.843:mobile?cy+size*.87:h*.81;
    glow(cx,river,w*.7,haze,.95);
    glow(cx,cy,size*1.52,ice,.25);
    for(let i=0;i<340;i++){
      const x=rand()*w,y=rand()*river,r=rand()*2.9;
      c.globalAlpha=rand()*.8;c.fillStyle=i%4?pearl:'#ffffff';c.fillRect(x,y,r,r);
      if(i%34===0){line(x-8,y,x+8,y,1,ice);line(x,y-9,x,y+9,1,ice);}
    }
    c.globalAlpha=1;
    if(final){
      const reach=Math.min(w*.24,h*.28);
      burst(w*.16,h*.26,reach,gold);
      burst(w*.85,h*.33,reach*1.12,ice);
      burst(w*.06,h*.61,reach*.6,pearl);
      burst(w*.96,h*.66,reach*.7,gold);
      burst(w*.68,h*.1,reach*.48,pearl);
    }else{
      burst(cx-size*1.08,cy-size*.50,size*.68,gold);
      burst(cx+size*.82,cy-size*.36,size*.86,ice);
      burst(cx+size*1.42,cy+size*.26,size*.38,pearl);
      if(poster)burst(75,452,180,pearl);
    }
    const base=final?Math.min(h*.044,w*.056,74):Math.min(h*.08,54);
    for(let i=0;i<2;i++){
      for(let x=-15;x<w;){
        const bw=10+rand()*55, bh=(.4+rand()*1.5)*base;
        c.fillStyle=i?navy:'#112449';c.fillRect(x,river-bh,bw+1,bh+1);
        for(let a=5;a<bw-4;a+=8)for(let y=8;y<bh;y+=10){
          if(rand()<.54)continue;
          c.globalAlpha=.25+.65*rand();c.fillStyle=rand()<.4?gold:pearl;c.fillRect(x+a,river-bh+y,3,3);
        }
        c.globalAlpha=1;x+=bw;
      }
    }
    // A lit suspension bridge over the water.
    const span=Math.min(size*2.7,w*.6),deck=river-base*.48,peak=deck-base*1.48;
    for(const dir of [-1,1]){
      const x=cx+dir*span*.32;
      c.fillStyle=navy;c.fillRect(x-13,peak-7,26,river-peak+7);
      line(x-11,river,x-11,peak,3,gold);line(x+11,river,x+11,peak,3,gold);
      line(x-16,peak,x+16,peak,5,pearl);glow(x,peak,28,gold,.4);
      line(x,peak,cx+dir*span*.62,deck,2,gold);
    }
    c.strokeStyle=gold;c.lineWidth=2;c.beginPath();c.moveTo(cx-span*.32,peak);
    c.quadraticCurveTo(cx,deck+base*.84,cx+span*.32,peak);c.stroke();
    for(let j=-15;j<=15;j++){
      const x=cx+span*.32*j/16;
      line(x,deck,x,peak+base*1.16*(1-j*j/256),1,pearl+'aa');
    }
    line(cx-span*.68,deck,cx+span*.68,deck,5,navy);
    line(cx-span*.68,deck-3,cx+span*.68,deck-3,2,gold);
    c.fillStyle=navy;c.fillRect(0,river,w,h-river);
    for(let i=0;i<1200;i++){
      const x=rand()*w,y=rand()*(h-river);
      c.fillStyle=Math.abs(Math.abs(x-cx)-span*.32)<32?gold:ice;
      c.globalAlpha=rand()*.48*(1-y/(h-river));c.fillRect(x,river+y,rand()*34,1+rand()*2);
    }
    c.globalAlpha=1;
    if(final)return;
    const metal=c.createLinearGradient(0,cy-size*.41,0,cy+size*.4);
    [[0,'#ffffff'],[.27,'#e5f4ff'],[.48,ice],[.50,'#ffffff'],[.78,pearl],[1,ice]].forEach(([k,v])=>metal.addColorStop(k,v));
    c.textAlign='center';c.textBaseline='middle';c.font='900 '+size+'px Arial,sans-serif';
    c.shadowColor=navy;c.shadowBlur=23;c.shadowOffsetY=9;
    c.fillStyle=metal;c.fillText('2027',cx,cy);c.shadowBlur=0;c.shadowOffsetY=0;
    if(poster){
      c.fillStyle=ice;c.font='bold 30px Arial,sans-serif';
      c.fillText('N E X A     /     B U D A P E S T',cx,82);
    }
  }
  function drawText(c,gold){
    const cx=card.width/2;
    c.textAlign='center';c.textBaseline='middle';
    c.fillStyle='#fff';c.font='bold 62px Arial,sans-serif';
    const text=$('[data-wish]').value.trim()||$('[data-wish]').placeholder;
    for(let n=62;n>=26;n-=2){c.font='bold '+n+'px Arial,sans-serif';if(c.measureText(text).width<1420)break;}
    c.fillText(text,cx,545,1430);
    c.font='500 33px Arial,sans-serif';c.fillStyle=gold;
    c.fillText($('[data-sign]').value.trim()||'NEXA Community',cx,619,1400);
  }
  function fit(){
    const w=stage.clientWidth,h=stage.clientHeight;
    if(!w||!h)return;
    const scale=Math.min(2,2200/Math.max(w,h));
    sky.width=Math.round(w*scale);sky.height=Math.round(h*scale);
    scene(sky,stage.classList.contains('mn-final')?palettes[palette()]:palettes.ice);
  }
  function fireworks(){
    if(!motion())return;
    const trails=[],c=sky.getContext('2d'),background=document.createElement('canvas');
    background.width=sky.width;background.height=sky.height;background.getContext('2d').drawImage(sky,0,0);
    let time=performance.now(),next=time,last=time;
    function frame(n){
      if(n-time>7000||document.hidden||!motion()){burstId=0;fit();return;}
      if(n-last<33)return burstId=requestAnimationFrame(frame);
      last=n;
      if(n>=next&&n-time<5200){
        next=n+460;
        const x=sky.width*(.08+Math.random()*.84),y=sky.height*(.1+Math.random()*.48),color=palettes[face.dataset.tone][2+Math.floor(Math.random()*3)];
        for(let k=0;k<64;k++){
          const a=k*Math.PI/32,v=(.45+Math.random())*Math.min(sky.width,sky.height)*.24;
          trails.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,color,born:n});
        }
      }
      c.drawImage(background,0,0);
      for(const p of trails){
        const d=(n-p.born)/1000;if(d>1.6)continue;
        c.globalAlpha=1-d/1.6;c.strokeStyle=p.color;c.lineWidth=2.3;c.beginPath();
        for(const z of [Math.max(0,d-.065),d])c.lineTo(p.x+p.vx*z,p.y+p.vy*z+z*z*65);
        c.stroke();
      }
      c.globalAlpha=1;burstId=requestAnimationFrame(frame);
    }
    burstId=requestAnimationFrame(frame);
  }
  const face=$('[data-face]'),dial=$('[data-dial]'),number=$('[data-second]'),toast=$('[data-toast]');
  const dialog=$('[data-screen]'),exit=$('[data-exit]'),expand=$('[data-expand]'),preview=$('[data-preview]');
  const digits=Array.from(root.querySelectorAll('[data-digit]'));
  const motion=()=>!matchMedia('(prefers-reduced-motion: reduce)').matches&&!['eco','off'].includes(document.body.dataset.mode);
  // Use the time at first byte, so slow loading scripts don't delay midnight.
  const responseStart=performance.getEntriesByType('navigation')[0]?.responseStart;
  const transit=Number(root.dataset.now)&&responseStart>0?Math.max(0,start-responseStart):0;
  const elapsed=()=>Math.max(performance.now()-start,Date.now()-wall);
  const liveLeft=()=>target-server-transit-elapsed();
  const palette=()=>$('input[name=palette]:checked')?.value||'ice';
  let timer,showUntil=0,ended=false,expanded='',trigger,skipped=false,animation,burstId=0;
  const inWindow=()=>expanded!=='';
  function stopBurst(){
    if(!burstId)return;
    cancelAnimationFrame(burstId);burstId=0;fit();
  }
  function windowView(mode,button){
    if(inWindow())return;
    expanded=mode;
    trigger=button;
    stage.classList.add('mn-focus');
    exit.hidden=false;
    dialog.append(stage);
    dialog.showModal();
    exit.focus({preventScroll:true});
  }
  function closeView(){
    if(!inWindow())return;
    expanded='';
    if(document.fullscreenElement===stage)document.exitFullscreen().catch(()=>{});
    if(dialog.open){
      dialog.close();
      root.insertBefore(stage,dialog);
    }
    stage.classList.remove('mn-focus');
    exit.hidden=true;
    const back=trigger;
    trigger=null;
    if(back?.offsetWidth)back.focus({preventScroll:true});
  }
  function leave(){
    if(!showUntil)skipped=true;
    showUntil=0;
    stopBurst();
    closeView();
    tick();
  }
  async function fullscreen(e){
    const button=e.currentTarget;
    if(inWindow())return;
    trigger=button;expanded='manual';exit.hidden=false;
    try{
      await stage.requestFullscreen();
      exit.focus({preventScroll:true});
    }catch{
      expanded='';
      windowView('manual',button);
    }
    tick();
  }
  $('[data-full]')?.addEventListener('click',fullscreen);
  expand.addEventListener('click',fullscreen);
  exit.addEventListener('click',leave);
  dialog.addEventListener('cancel',e=>{e.preventDefault();leave();});
  document.addEventListener('fullscreenchange',()=>{
    if(expanded==='manual'&&!dialog.open&&!document.fullscreenElement)leave();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&inWindow()){e.preventDefault();leave();}
  });
  preview?.addEventListener('click',()=>{
    if(liveLeft()<=60000&&liveLeft()>-15000){tick();return;}
    windowView('sample',preview);
    showUntil=elapsed()+10000;
    tick();
  });
  function focusOnFinale(){
    if(inWindow()||skipped||!card||document.hidden)return;
    const frame=stage.getBoundingClientRect();
    if(frame.bottom<innerHeight*.28||frame.top>innerHeight*.8 ||
        document.activeElement?.closest('input,textarea,select,[contenteditable=true],#card'))return;
    windowView('auto');
  }
  function updateDial(seconds,previewing){
    if(number.textContent===String(seconds))return;
    number.textContent=String(seconds);
    if(root.dataset.locale==='en')$('.mn-unit').textContent=seconds===1?'second':'seconds';
    const offset=60-seconds*(previewing?6:1);
    $('[data-sweep]').setAttribute('stroke-dasharray','60 60');
    $('[data-sweep]').setAttribute('stroke-dashoffset',offset);
    $('[data-hand]').setAttribute('transform','rotate('+(-6*offset)+' 200 200)');
    animation?.cancel();
    if(motion())animation=number.animate([{transform:'scale(.83)',opacity:.78},{transform:'scale(1)',opacity:1}],
      {duration:seconds<=10?300:180,easing:'cubic-bezier(.2,.8,.25,1.15)'});
  }
  function tick(){
    clearTimeout(timer);
    const real=liveLeft();
    // A rehearsal only affects this tab. The real last minute always takes priority.
    const liveFinal=real<=60000&&real>-15000;
    if(showUntil&&(liveFinal||showUntil-elapsed()<=-8000)){
      showUntil=0;stopBurst();closeView();
    }
    const sample=!!showUntil;
    const left=sample?showUntil-elapsed():real;
    const seconds=Math.max(0,Math.ceil(left/1000));
    const done=seconds===0;
    const final=sample||liveFinal||(expanded==='manual'&&done);
    const switched=face.hidden===final||face.dataset.tone!==palette();
    if(preview)preview.hidden=liveFinal;
    face.hidden=!final;
    face.dataset.tone=palette();
    $('[data-sample]').hidden=!sample;
    stage.classList.toggle('mn-final',final);
    stage.classList.toggle('mn-last',seconds>0&&seconds<=10);
    stage.classList.toggle('mn-done',done);
    root.querySelector('.mn-clock').hidden=done;
    root.querySelector('[data-title-text]').textContent=done?root.dataset.done:root.dataset.title;
    if(!liveFinal&&expanded==='auto')closeView();
    if(final){
      if(!sample&&!done)focusOnFinale();
      dial.hidden=done;toast.hidden=!done;
      if(!done)updateDial(seconds,sample);
      if(done)$('[data-signature]').textContent=$('[data-sign]')?.value.trim()||'';
    }else if(!done){
      const values=[Math.floor(seconds/86400),Math.floor(seconds/3600)%24,Math.floor(seconds/60)%60,seconds%60];
      digits.forEach((b,i)=>b.textContent=String(values[i]).padStart(2,'0'));
    }
    if(switched){stopBurst();fit();}
    if(final&&done&&!ended&&!document.hidden){
      fit();
      fireworks();
    }
    ended=done;
    if(document.hidden)return;
    if(!done)timer=setTimeout(tick,left%1000+8);
    else if(sample||liveFinal)timer=setTimeout(tick,left+(sample?8000:15000)+10);
  }
  document.addEventListener('visibilitychange',tick);
  window.addEventListener('pageshow',tick);
  new ResizeObserver(()=>{if(!burstId)fit();}).observe(stage);
  tick();
  $('[data-share]')?.addEventListener('click',async()=>{
    const url=location.origin+'/ujev?lang='+root.dataset.locale;
    try{await navigator.clipboard.writeText(url);$('[data-share-status]').textContent=t('Link kimásolva','Link copied');}
    catch{$('[data-share-status]').textContent=url;}
  });
  if(card){
    const background=document.createElement('canvas'),c=card.getContext('2d');
    background.width=card.width;background.height=card.height;
    let active;
    const redraw=()=>{
      const colors=palettes[$('input[name=palette]:checked').value];
      if(active!==colors){
        scene(background,colors,true);
        active=colors;
      }
      c.drawImage(background,0,0);
      drawText(c,colors[4]);
    };
    $('.mn-studio').addEventListener('input',redraw);
    redraw();
    $('[data-download]').addEventListener('click',()=>{
      redraw();
      const a=document.createElement('a');
      a.download='NEXA-2027.png';a.href=card.toDataURL('image/png');a.click();
    });
  }
})();
