'use strict';
(()=>{
  const $=(key,root=document)=>root.querySelector(key);
  const all=(key,root=document)=>Array.from(root.querySelectorAll(key));
  const lang=document.documentElement.lang==='hu'?'hu':'en';
  const t=(en,hu)=>lang==='hu'?hu:en;
  const surface=document.body.classList.contains('n6-site');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const motion=$('#motion');
  let mode='auto',dirty=false;
  try {mode=localStorage.getItem('nexa.effect')||mode;}catch{}
  function applyMode(){
    const eco=navigator.connection?.saveData || reduced.matches;
    document.body.dataset.mode=mode==='auto' && eco?'eco':mode;
    if(motion) motion.value=mode;
    if(document.body.dataset.mode!=='auto') $('.art img')?.style.removeProperty('transform');
  }
  applyMode();
  motion?.addEventListener('change',()=>{
    mode=motion.value;applyMode();
    try {localStorage.setItem('nexa.effect',mode);}catch{}
  });
  reduced.addEventListener('change',applyMode);
  // The older tools own their controls and forms. Keep those live nodes intact
  // when placing the shared illustration alongside their existing heading.
  const illustration=$('#n6-illustration'), heading=$('.n6-content h1');
  if(illustration && heading && !heading.closest('.hero')){
    const block=heading.closest('.page-head,.n5-hero,.op-hero,.profile-hero,.discover-intro,.nx-events-hero,.n6-title,.os-studio-hero')||heading;
    const frame=document.createElement('div'),copy=document.createElement('div');
    frame.className='hero n6-lead n6-module-lead';
    copy.className='n6-copy';
    if(!$('.section-kicker,.label,.n5-eyebrow',block)){
      const label=document.createElement('div');
      label.className='label';
      label.textContent=illustration.dataset.context;
      copy.append(label);
    }
    block.before(frame);
    frame.append(copy,illustration.content);
    copy.append(block);
    illustration.remove();
    if(heading.childElementCount===0 && heading.textContent.startsWith('NEXA ')){
      const accent=document.createElement('em');
      accent.textContent=heading.textContent.slice(5);
      heading.replaceChildren('NEXA ',accent);
    }
  }
  const ar=$('.art');
  if (ar && $('.hero')) {
    $('.hero').addEventListener('pointermove',e=>{
      if(document.body.dataset.mode!=='auto') return;
      const rect=ar.getBoundingClientRect();
      const x=Math.max(0,Math.min(1,(e.clientX-rect.x)/rect.width));
      const y=Math.max(0,Math.min(1,(e.clientY-rect.y)/rect.height));
      for(const [name,value] of Object.entries({x:x*100+'%',y:y*100+'%',tx:(x-.5)*12+'deg',ty:(.5-y)*10+'deg'}))
        ar.style.setProperty('--'+name,value);
    });
  }
  const main=document.documentElement;
  const file=id=>id && /^[0-9a-f-]{36}$/.test(id)?'/evolution/assets/'+id:'';
  const picture=id=>file(id)?'url("'+file(id)+'")':'none';
  const fonts=new Map();
  async function font(id) {
    if(!fonts.has(id)){
      const face=new FontFace('Nexa'+id,picture(id));
      fonts.set(id,face.load().then(loaded=>{document.fonts.add(loaded);return loaded.family;}));
    }
    return fonts.get(id);
  }
  function decorate(root,art={}) {
    const profile=root.dataset.view==='profile';
    const logo=file(profile?art.avatar||art.logo:art.logo);
    const target=root===main?document.body:root;
    const background=picture(profile?art.banner||art.background:art.background);
    target.style.backgroundImage=background==='none'?'':background;
    target.dataset.fontId=art.font||'';
    if (file(art.font)) font(art.font).then(name=>{
      if(target.dataset.fontId===art.font)target.style.fontFamily=name+',Arial,sans-serif';
    }).catch(()=>{target.style.fontFamily='';});
    else target.style.fontFamily='';
    for (const brand of all(root===main?'.mast .brand,footer.shell .brand':'.symbol',root)) {
      const current=$('img',brand);
      if(!logo){current?.remove();continue;}
      const image=current||document.createElement('img');
      if(image.getAttribute('src')!==logo)image.src=logo;
      image.alt='';
      if(!current)brand.prepend(image);
    }
    const hero=$('.art img',root);
    if(hero){
      const src=logo||'/assets/nexa-prism.svg';
      if(hero.getAttribute('src')!==src)hero.src=src;
      hero.classList.toggle('custom-art',!!logo);
    }
  }
  let countdownTimer;
  function countdown(){
    clearTimeout(countdownTimer);
    const clocks=all('.year-clock');
    if(!clocks.length || document.hidden)return;
    const now=new Date(),year=now.getFullYear();
    const seconds=Math.ceil((new Date(year+1,0,1)-now)/1000);
    const nn=n=>String(Math.floor(n)%60).padStart(2,'0');
    const hours=String(Math.floor(seconds/3600)%24).padStart(2,'0');
    const value=now.getMonth()===0 && now.getDate()<=7
      ?t('Happy New Year!','Boldog új évet!')+' · '+year
      :(year+1)+' · '+Math.floor(seconds/86400)+t('d ',' nap ')+hours+':'+nn(seconds/60)+':'+nn(seconds);
    for(const clock of clocks)clock.textContent=value;
    countdownTimer=setTimeout(countdown,1000);
  }
  document.addEventListener('visibilitychange',countdown);
  function paint(root,theme) {
    decorate(root,theme.artwork);
    if(root.dataset.season!==theme.key){
      root.dataset.season=theme.key||'original';
      const frame=root===main?$('.art'):root;
      if(frame){
        $('.year-clock',frame)?.remove();
        if(theme.key==='newyear'){
          const clock=document.createElement('span');
          clock.className='year-clock';
          clock.title=t('New Year in your local time','Újév a helyi időd szerint');
          frame.append(clock);
        }
        countdown();
      }
    }
    if(root===main)$('meta[name=theme-color]').content=theme.background;
    root.style.setProperty('--ink',theme.background);
    root.style.setProperty('--mint',theme.accent);
    const fx=$(root===main?'.art .effects':'.effects',root);
    if(!fx) return;
    fx.style.setProperty('--strength',theme.intensity/100);
    if(fx.dataset.fx===theme.effect) return;
    fx.dataset.fx=theme.effect;
    fx.replaceChildren();
    const count={lines:4,none:0,neon:8,mist:3,aurora:4,snow:36,waves:7}[theme.effect]??16;
    for(let i=0;i<count;i++){
      const dot=document.createElement('i');
      dot.style.setProperty('--left',((i*37+9)%100)+'%');
      dot.style.setProperty('--top',((i*53+7)%100)+'%');
      dot.style.setProperty('--delay',-i*.7+'s');
      fx.append(dot);
    }
  }
  const notice=$('#notice');
  function report(message,error=false){
    if(!notice) return;
    notice.dataset.error=String(error);
    notice.textContent=message;
  }
  const errors={
    artwork:t('Use a valid non-interlaced PNG up to 2 megapixels or a WOFF2 font, under 2 MB.','Nem váltottsoros PNG-t válassz legfeljebb 2 megapixellel, vagy WOFF2 betűtípust. A fájl legfeljebb 2 MB lehet.'),
    storage:t('Asset storage is full.','Az arculati tárhely megtelt.'),
    unavailable:t('Unavailable. Check your connection and try again.','Nem elérhető. Ellenőrizd a kapcsolatot és próbáld újra.'),
    forbidden:t('You do not have permission.','Ehhez nincs jogosultságod.'),
    session:t('Please sign in again.','Jelentkezz be újra.'),
    invalid:t('Check the highlighted field.','Ellenőrizd a jelölt mezőt.'),
    stale:t('A newer revision exists. Reload before saving.','Újabb változat érhető el. Mentés előtt töltsd újra az oldalt.'),
    contrast:t('Choose a brighter accent for readable text.','A jobb olvashatóságért válassz világosabb kiemelőszínt.'),
    dark:t('Choose a darker background.','Válassz sötétebb hátteret.'),
    conflict:t('Overlaps an existing calendar entry.','Az időzítés ütközik egy korábbi bejegyzéssel.'),
    sameZone:t('Use the calendar time zone.','Használd a naptár közös időzónáját.'),
    leap:t('Yearly events cannot start or end on February 29.','Éves ismétléshez válassz február 29-től eltérő napot.'),
    period:t('End must be after start and within one year.','A befejezés a kezdés után, egy éven belül legyen.'),
    limit:t('The calendar allows 32 entries.','Legfeljebb 32 időzítés menthető.')
  };
  function showError(err) {
    const field=err.field && (edit?.elements.namedItem(err.field)||manage?.elements.namedItem(err.field));
    if(field) {
      field.setAttribute('aria-invalid','true');
      field.setAttribute('aria-describedby','notice');
      field.focus();
    }
    report(errors[err.error]||errors.unavailable,true);
  }
  async function request(url,params) {
    const response=await fetch(url,{headers:{Accept:'application/json'},cache:'no-store',
      ...(params?{method:'POST',body:new URLSearchParams(params)}:{})});
    if(response.redirected || response.status===401) throw {error:'session'};
    const data=await response.json();
    if(!response.ok) throw data;
    return data;
  }
  const samples=[];
  async function refreshPublic() {
    const {theme,stats}=await request('/evolution/public');
    paint(main,theme||{key:'original',background:'#030b21',accent:'#53caff',effect:'lines',intensity:45});
    if(!$('[data-status].dot') || !$('#trend'))return;
    $('#status').textContent=stats.online?t('Online','Elérhető'):t('Offline','Nem elérhető');
    $('[data-status]').dataset.online=String(stats.online);
    for(const field of ['servers','members','latency']) {
      const n=stats[field];
      $('#'+field).textContent=n==null?t('Unavailable','Nem elérhető'):n.toLocaleString(lang)+(field==='latency'?' ms':'');
    }
    if(stats.latency==null) samples.length=0;
    else samples.push(stats.latency);
    if(samples.length>25) samples.shift();
    const scale=Math.max(...samples,1);
    $('#trend polyline').setAttribute('points',samples.map((v,i)=>[i*158/Math.max(1,samples.length-1)+1,40-v*36/scale].join(',')).join(' '));
  }
  function poll(fn,error){
    let busy=false;
    const run=async()=>{
      if(document.hidden||busy) return;
      busy=true;
      try{await fn();}catch(e){error?.(e);}finally{busy=false;}
    };
    void run();
    setInterval(run,12000);
    document.addEventListener('visibilitychange',run);
  }
  poll(refreshPublic,()=>{
    if(!surface && $('#status')) {
      for(const id of ['status','members','latency','servers']) $('#'+id).textContent=t('Unavailable','Nem elérhető');
      $('[data-status]').dataset.online='false';
      $('#trend polyline').removeAttribute('points');
    }
  });
  if(surface) {
    const normalize=text=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();
    const mobileNav=$('.n6-mobile-nav');
    if(mobileNav){
      const nav=$('.mast nav'),compact=matchMedia('(max-width:980px)');
      const placeMenu=()=>compact.matches?mobileNav.append(nav):$('.mast .header-end').before(nav);
      compact.addEventListener('change',placeMenu);
      placeMenu();
    }
    const lookup=$('[data-command-search]');
    if(lookup){
      const filter=()=>{
        let count=0;
        const term=normalize(lookup.value);
        for(const group of all('.nexa-command-group')){
          const match=normalize($('h2',group).textContent).includes(term);
          for(const row of all('li',group)){
            row.hidden=!match && !normalize(row.textContent).includes(term);
            if(!row.hidden)count++;
          }
          group.hidden=!$('li:not([hidden])',group);
        }
        $('[data-command-count]').textContent=count+t(count===1?' command':' commands',' parancs');
        $('[data-no-commands]').hidden=!!count;
      };
      lookup.addEventListener('input',filter);
      filter();
    }
    const index=$('.nexa-reference-index');
    if(index){
      const reveal=()=>{
        for(const a of all('a',index)){
          if(a.hash===location.hash){
            a.setAttribute('aria-current','location');
            const target=document.getElementById(a.hash.slice(1));
            if(target){
              target.closest('details').open=true;
              target.closest('details').scrollIntoView({block:'start'});
            }
          }else a.removeAttribute('aria-current');
        }
      };
      index.addEventListener('click',e=>{if(e.target.closest('a')?.hash===location.hash)reveal();});
      window.addEventListener('hashchange',reveal);
      if(location.hash)reveal();
    }
    const form=$('.guild-settings form[data-smart-settings]');
    const finder=$('#find-setting');
    const clean=s=>normalize(s).replace(/[^\p{L}\d]+/gu,' ').trim();
    const matches=(text,words)=>words.every(word=>text.includes(word));
    const journey=$('[data-journey]');
    if (journey) {
      const byText=(selector,search) => {
        const input=$(search,journey);
        const rows=all(selector,journey).map(row=>({row,text:clean(row.textContent)}));
        const filter=$('[data-nj-filter]',journey);
        const channels=selector==='[data-nj-channel]';
        function update(){
          const words=clean(input.value).split(' ');
          let count=0;
          for (const {row,text} of rows) {
            row.hidden=!matches(text,words) || (channels && filter.value!=='all' &&
              !row.dataset.njChannel.split(' ').includes(filter.value));
            if (!row.hidden) count++;
          }
          if (channels) $('output',journey).textContent=count+' / '+rows.length;
        }
        input.addEventListener('input',update);
        if (channels) filter.addEventListener('change',update);
        update();
      };
      byText('[data-nj-role]','[data-nj-find]');
      byText('[data-nj-channel]','[data-nj-search]');
      $('[data-nj-tools]',journey).hidden=false;
      const copy=$('[data-nj-copy]',journey);
      copy.hidden=false;
      copy.addEventListener('click',()=>{
        $('details',journey).open=true;
        for (const row of all('[data-nj-role]',journey)) {
          $('[name=after]',row).checked=$('[name=before]',row).checked;
        }
      });
      // Keep at most 25 per side, matching the server-side validation.
      const limits=()=>{
        for (const side of ['before','after']) {
          const inputs=all('input[name='+side+']',journey);
          const full=inputs.filter(input=>input.checked).length>=25;
          for(const input of inputs)input.disabled=full && !input.checked;
        }
      };
      $('form',journey).addEventListener('change',limits);
      copy.addEventListener('click',limits);
      limits();
    }
    const element=(tag,text='')=>{
      const el=document.createElement(tag);
      el.textContent=text;
      return el;
    };
    const servers=$('[data-desk-search]');
    if(servers){
      const rows=all('[data-desk-guild]');
      servers.hidden=false;
      servers.oninput=()=>{
        const words=clean(servers.value).split(' ');
        for(const row of rows)row.hidden=!matches(clean($('strong',row).textContent+' '+row.dataset.deskGuild),words);
        $('[data-desk-empty]').hidden=rows.some(row=>!row.hidden);
      };
      servers.onkeydown=e=>{
        if(e.key==='Enter' && !e.isComposing)rows.find(row=>!row.hidden)?.click();
      };
    }
    for(const desk of all('.n6-desk')){
      for(const date of all('time[datetime]',desk))date.textContent=new Date(date.dateTime).toLocaleString(lang,{dateStyle:'medium',timeStyle:'short'});
      const subject=$('#new-ticket input[name=subject]',desk);
      if(subject)for(const link of all('a[href="#new-ticket"]',desk)){
        link.addEventListener('click',()=>requestAnimationFrame(()=>subject.focus({preventScroll:true})));
      }
      const issue=$('#new-ticket select[name=category]',desk);
      if(issue)issue.onchange=()=>{
        if(issue.value==='bug')$('#new-ticket details',desk).open=true;
      };
      const list=$('[data-live-message-list]',desk);
      if(list)list.scrollTop=list.scrollHeight;
      for(const area of all('textarea[name=content]',desk)){
        const form=area.form,count=element('small');
        count.className='n6-counter';
        const update=()=>{
          count.textContent='Ctrl / ⌘ + Enter  ·  '+area.value.length+' / '+area.maxLength;
          area.setCustomValidity(area.value && area.value.trim().length<Math.max(1,area.minLength)?
            t('Enter a longer message.','Írj hosszabb üzenetet.'):'');
        };
        area.after(count);
        area.addEventListener('input',update);
        update();
        area.addEventListener('keydown',e=>{
          if(e.key==='Enter' && (e.ctrlKey||e.metaKey) && !e.isComposing){
            e.preventDefault();
            if($('button[type=submit]',form))form.requestSubmit();
          }
        });
        form.addEventListener('submit',e=>{
          if(form.hasAttribute('aria-busy'))e.preventDefault();
          else form.setAttribute('aria-busy','true');
        });
        window.addEventListener('pageshow',()=>form.removeAttribute('aria-busy'));
      }
      const error=$('[role=alert]',desk);
      if(error){error.tabIndex=-1;error.focus();error.scrollIntoView({block:'center'});}
    }

    if(form && finder){
      const results=$('#setting-results'),counter=$('[data-setting-count]');
      const sections=all('.guild-console-jump a').map(link=>({
        link,section:document.getElementById(link.hash.slice(1)),title:link.textContent.trim()
      })).filter(row=>row.section);
      const synonyms=[
        [/voice|muted|min members/,'voice vc hang hangcsatorna beszed'],
        [/stream/,'kepernyomegosztas stream screenshare bonusz'],
        [/^community |^module levels|^channel levels|level up/,'xp szint level jutalom'],
        [/reaction/,'reakcio reaction'],[/welcome/,'udvozles koszonto belepes welcome'],
        [/goodbye/,'kilepes tavozas bucsu goodbye'],[/music/,'music zene lejatszas'],
        [/^channel /,'csatorna channel'],[/^role |roles/,'rang szerepkor role'],
        [/log/,'naplo log'],[/staff|agent/,'ugyintezo staff'],[/^protection/,'automod vedelem'],
        [/invite/,'meghivo invite'],[/cooldown/,'varakozas cooldown'],
        [/^ai /,'gemini ai mesterseges intelligencia'],[/^module /,'modul module bekapcsolas']
      ];
      function labelOf(input){
        const label=input.labels?.[0] || (input.previousElementSibling?.matches('label')?input.previousElementSibling:null);
        if(!label)return input.getAttribute('aria-label')||'';
        const copy=label.cloneNode(true);
        all('input,textarea,select,button,output,small,.help',copy).forEach(el=>el.remove());
        return copy.textContent.trim().replace(/\s+/g,' ');
      }
      // Index the rendered controls, including dynamically added rows. Never read a draft or option value.
      function indexSettings(){
        return sections.flatMap(group=>{
          const {section,title}=group;
          const context=clean(title+' '+($('h2',section)?.textContent||''));
          const entries=[{group,label:title,key:clean(title),text:context}];
          for(const input of all('input:not([type=hidden],[type=password]),select,textarea',section)){
            if(input.closest('[hidden],template') || input.type==='submit')continue;
            let label=labelOf(input);
            if(!label)continue;
            const source=input.closest('.xp-source');
            const title=source && $('[type=checkbox]',source);
            if(title && input!==title && input.type!=='checkbox')label=labelOf(title)+' · '+label;
            if(source?.matches('.xp-stream'))label=t('Screen sharing','Képernyőmegosztás')+' · '+label;
            const name=clean((input.name||'').replace(/([a-z])([A-Z])/g,'$1 $2'));
            const extra=synonyms.filter(([re])=>re.test(name)).map(([,s])=>s).join(' ');
            const key=clean(label);
            entries.push({group,input,label,key,text:[key,name,context,extra].join(' ')});
          }
          return entries;
        });
      }
      let entries,rows=[],cursor=0;
      function hide(){
        results.hidden=true;
        finder.setAttribute('aria-expanded','false');
        finder.removeAttribute('aria-activedescendant');
      }
      function highlight(index){
        if(!rows.length)return;
        results.children[cursor]?.setAttribute('aria-selected','false');
        cursor=(index+rows.length)%rows.length;
        const el=results.children[cursor];
        el.setAttribute('aria-selected','true');
        finder.setAttribute('aria-activedescendant',el.id);
        if(el.offsetTop<results.scrollTop || el.offsetTop+el.offsetHeight>results.scrollTop+results.clientHeight)
          results.scrollTop=el.offsetTop;
      }
      function go(row){
        if(!row)return;
        hide();
        const {group:{section,link},input}=row;
        for(let parent=input?.parentElement;parent;parent=parent.parentElement)
          if(parent.matches('details'))parent.open=true;
        link.click();
        const target=input?.isConnected && !input.disabled && input.getClientRects().length?input:section;
        target.focus({preventScroll:true});
        const marker=target.closest('label.switch')||target;
        $('.n6-found')?.classList.remove('n6-found');
        marker.classList.add('n6-found');
        requestAnimationFrame(()=>marker.scrollIntoView({block:target===section?'start':'center',behavior:'instant'}));
        setTimeout(()=>marker.classList.remove('n6-found'),2600);
      }
      function filter(){
        const query=clean(finder.value),words=query.split(' ');
        results.replaceChildren();
        hide();
        if(!query){
          for(const {link} of sections)link.hidden=false;
          counter.textContent=sections.length+t(' sections',' szakasz');
          return;
        }
        entries??=indexSettings();
        const score=row=>row.key===query?100:row.key.startsWith(query)?80:row.key.includes(query)?60:
          words.reduce((n,word)=>n+(row.key.includes(word)?6:0),row.input?0:1);
        rows=entries.filter(row=>matches(row.text,words)).sort((a,b)=>score(b)-score(a));
        const active=new Set(rows.map(row=>row.group));
        for(const group of sections)group.link.hidden=!active.has(group);
        counter.textContent=rows.length?rows.length+t(rows.length===1?' result':' results',' találat'):
          t('No results. Try “ticket” or “XP”.','Nincs találat. Próbáld a „ticket” vagy „XP” szót.');
        if(!rows.length)return;
        rows.forEach((row,i)=>{
          const item=element('div');
          item.id='setting-match-'+i;
          item.setAttribute('role','option');
          item.append(element('strong',row.label),element('small',row.input?row.group.title:t('Section','Szakasz')));
          item.addEventListener('mousedown',e=>e.preventDefault());
          item.addEventListener('click',()=>go(row));
          results.append(item);
        });
        results.hidden=false;
        finder.setAttribute('aria-expanded','true');
        highlight(0);
      }
      finder.addEventListener('input',filter);
      finder.addEventListener('focus',()=>{entries=null;filter();});
      finder.addEventListener('keydown',e=>{
        if(e.isComposing)return;
        if(e.key==='Escape'){e.preventDefault();finder.value='';filter();}
        if(results.hidden)return;
        if(e.key==='Enter'){e.preventDefault();go(rows[cursor]);}
        if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();highlight(cursor+(e.key==='ArrowDown'?1:-1));}
      });
      document.addEventListener('focusin',e=>{if(!e.target.closest('.n6-setting-search'))hide();});
      document.addEventListener('click',e=>{if(!e.target.closest('.n6-setting-search'))hide();});
      $('.guild-console-jump').addEventListener('click',e=>{
        const link=e.target.closest('a');
        const section=link && document.getElementById(link.hash.slice(1));
        if(section){
          for(const row of sections){
            row.link.classList.toggle('active',row.link===link);
            if(row.link===link)row.link.setAttribute('aria-current','location');
            else row.link.removeAttribute('aria-current');
          }
          section.tabIndex=-1;
          section.focus({preventScroll:true});
        }
      });
      $('.n6-setting-search').hidden=false;
      filter();

      // A separate dialog keeps option searches out of the saved settings and draft events.
      const dialog=element('dialog'),title=element('h2'),query=element('input'),options=element('div');
      dialog.className='n6-option-dialog';
      title.id='n6-option-title';
      dialog.setAttribute('aria-labelledby',title.id);
      query.type='search';
      query.placeholder=t('Filter by name or ID','Szűrés név vagy azonosító alapján');
      query.setAttribute('aria-label',query.placeholder);
      const close=element('button',t('Done','Kész'));
      close.type='button';
      close.onclick=()=>dialog.close();
      dialog.append(title,query,options,close);
      document.body.append(dialog);
      function choose(select){
        title.textContent=labelOf(select)||t('Choose an option','Lehetőség kiválasztása');
        query.value='';
        const render=()=>{
          options.replaceChildren();
          const words=clean(query.value).split(' ');
          for(const option of select.options){
            if(option.matches(':disabled') || option.hidden || !matches(clean(option.text+' '+option.value),words))continue;
            const button=element('button',option.text||'—');
            button.type='button';
            button.setAttribute('aria-pressed',String(option.selected));
            button.onclick=()=>{
              const old=option.selected;
              option.selected=select.multiple?!old:true;
              button.setAttribute('aria-pressed',String(option.selected));
              if(!select.multiple)dialog.close();
              if(old!==option.selected){
                for(const type of ['input','change'])select.dispatchEvent(new Event(type,{bubbles:true}));
              }
            };
            options.append(button);
          }
          if(!options.childElementCount)options.append(element('p',t('No results','Nincs találat')));
        };
        query.oninput=render;
        query.onkeydown=e=>{
          if(e.key==='ArrowDown')options.querySelector('button')?.focus();
          if(e.key==='Enter'&&!e.isComposing){e.preventDefault();options.querySelector('button:only-child')?.click();}
        };
        render();
        dialog.showModal();
        query.focus();
      }
      const wired=new WeakSet();
      function addFindButtons(){
        for(const select of all('select',form)){
          if(wired.has(select)||select.disabled||select.options.length<8)continue;
          wired.add(select);
          const button=element('button',t('Search list','Keresés a listában'));
          button.type='button';
          button.className='n6-find-option';
          button.setAttribute('aria-haspopup','dialog');
          button.onclick=()=>choose(select);
          const label=select.closest('label');
          if(label && label.closest('[data-reward-row]')){
            const group=element('div');
            label.before(group);
            group.append(label,button);
          }else (label||select).after(button);
        }
      }
      addFindButtons();
      new MutationObserver(changes=>{
        if(changes.some(c=>Array.from(c.addedNodes).some(el=>el.matches?.('select,option')||el.querySelector?.('select')))){
          entries=null;
          addFindButtons();
        }
      }).observe(form,{childList:true,subtree:true});
    }
    const error=$('#settings-validation-message');
    const invalid=form && form.dataset.focusField && form.elements.namedItem(form.dataset.focusField);
    if(error && invalid?.setAttribute){
      const reason=document.createElement('span');
      reason.id='evolution-field-error';
      reason.setAttribute('role','alert');
      reason.style.cssText='display:block;color:#ffabae;font-size:14px;line-height:1.5';
      reason.textContent=error.textContent;
      invalid.after(reason);
      const old=invalid.getAttribute('aria-describedby');
      invalid.setAttribute('aria-invalid','true');
      invalid.setAttribute('aria-describedby',[old,reason.id].filter(Boolean).join(' '));
      invalid.addEventListener('input',()=>{
        invalid.removeAttribute('aria-invalid');
        if(old) invalid.setAttribute('aria-describedby',old);
        else invalid.removeAttribute('aria-describedby');
        reason.remove();
      },{once:true});
    }

    return;
  }
  if('IntersectionObserver' in window) {
    const watch=new IntersectionObserver(items=>items.forEach(item=>{
      if(item.isIntersecting) {item.target.classList.add('reveal');watch.unobserve(item.target);}
    }));
    all('main>.block').forEach(el=>watch.observe(el));
  }
  const demo=$('#demo-go');
  if(demo){
    const steps=[
      ['support',t('How can we help?','Miben segíthetünk?'),t('Open a ticket','Ticket nyitása')],
      ['ticket-001',t('Private ticket opened. Who will take it?','Megnyílt a privát ticket. Ki vállalja az ügyet?'),t('Claim as moderator','Átvétel moderátorként')],
      ['ticket-001',t('You are now handling this ticket.','Most te vagy az ügy felelőse.'),t('Resolve','Lezárás')],
      ['archive',t('Ticket closed and archived.','A ticket lezárva és archiválva.'),t('Try again','Újra')]];
    let i=0;
    demo.onclick=()=>{
      i=(i+1)%steps.length;
      const [channel,text,label]=steps[i];
      $('#demo-channel').textContent=channel;$('#demo-message').textContent=text;demo.textContent=label;
    };
  }
  const picker=$('#picker'), studio=$('#studio'),edit=$('#edit'),manage=$('#manage');
  if(picker) {
    const search=$('input',picker), rows=all('[data-server]',picker),list=$('ul',picker);
    let sort='all',change=0;
    const normalize=s=>s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/[^\p{L}\d]+/gu,' ').trim();
    function filter(reorder=false) {
      const term=normalize(search.value.trim());
      for(const row of rows) {
        row.hidden=row.dataset.revoked==='1' || !term.split(' ').every(word=>(normalize($('b',row).textContent)+' '+row.dataset.server).includes(word)) ||
          (sort==='favorite' && $('[data-star]',row).getAttribute('aria-pressed')!=='true') ||
          (sort==='recent' && !Number(row.dataset.time));
      }
      if(reorder) list.append(...(sort==='recent'?[...rows].sort((a,b)=>b.dataset.time-a.dataset.time):rows));
      $('#empty').hidden=rows.some(row=>!row.hidden);
    }
    all('[data-sort]').forEach(button=>button.onclick=()=>{
      all('[data-sort]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
      sort=button.dataset.sort;filter(true);
    });
    search.oninput=()=>filter();
    search.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){
        e.preventDefault();
        $('li:not([hidden]) a',list)?.click();
      }
    };
    filter();
    all('[data-star]').forEach(button=>button.onclick=async()=>{
      button.disabled=true;change++;
      try {
        const data=await request('/dashboard/favorites',{csrf:picker.dataset.csrf,guild:button.closest('li').dataset.server,
          favorite:button.getAttribute('aria-pressed')==='true'?'0':'1'});
        button.setAttribute('aria-pressed',String(data.favorite));filter();report('');
      } catch(e) {showError(e);} finally {button.disabled=false;change++;}
    });
    if($('[data-star]')) poll(async()=>{
      const before=change;
      const status=await request('/dashboard/favorites');
      if(change!==before)return;
      const byId=new Map(status.map(row=>[row.id,row]));
      let changed=false;
      for(const row of rows) {
        const item=byId.get(row.dataset.server);
        const star=$('[data-star]',row);
        row.dataset.revoked=item?'0':'1';
        if (!item || star.disabled) continue;
        star.setAttribute('aria-pressed',String(item.favorite));
        $('.dot',row).dataset.online=String(item.online);
        $('.badge span',row).textContent=item.online?t('Online','Elérhető'):t('Unavailable','Nem elérhető');
        if(+row.dataset.time!==item.time){row.dataset.time=item.time;changed=true;}
      }
      filter(changed && sort==='recent');
    },showError);
  }
  if(!studio) return;
  let state,pending=false,selected,artwork={};
  const props=['accent','background','effect','intensity','activity'];
  const field=key=>edit.elements.namedItem(key);
  const actions={
    web:t('Apply to entire website','Alkalmazás a teljes weben'),follow:t('Follow global theme','Globális téma követése'),
    save:t('Save draft','Piszkozat mentése'),reset:t('Reset draft','Piszkozat visszaállítása'),copy:t('Overwrite Custom','Custom felülírása'),
    test:t('Apply trial','Próba indítása'),untest:t('End trial','Próba befejezése'),publish:t('Set global base','Globális alaptéma'),
    manual:t('Override calendar','Kézi felülbírálás'),resume:t('Resume calendar','Naptár folytatása'),schedule:t('Schedule','Időzítés'),
    remove:t('Remove','Törlés'),restore:t('Clear global theme, trials and calendar','Globális téma, próbák és időzítések törlése'),
    rollback:t('Restore previous state','Előző állapot visszaállítása'),retry:t('Retry failed edits','Sikertelen frissítések újrapróbálása')
  };
  const names={lines:t('Light trails','Fénycsíkok'),snow:t('Snow','Hóesés'),sparks:t('Sparks','Csillagszóró'),mist:t('Mist','Köd'),
    bloom:t('Petals','Szirmok'),waves:t('Waves','Hullámok'),aurora:t('Aurora','Északi fény'),neon:t('Neon','Neon'),none:t('None','Nincs')};
  function preview(){
    const el=$('#preview'),view=el.dataset.view;
    const style=Object.fromEntries(props.map(k=>[k,field(k).value]));
    $('output').textContent=style.intensity+'%';
    paint(el,{...style,artwork,key:selected});
    for(const button of all('[data-clear]'))button.hidden=!artwork[button.dataset.clear];
    $('#preview-text').textContent=({profile:style.activity||'Online',ticket:t('How can we help?','Miben segíthetünk?'),
      stream:t('Alex is live','Alex élőben van')})[view]||t('Your server, in sync.','A szervered, összhangban.');
    $('#preview-label').textContent=({profile:'APP',ticket:t('Open a ticket','Ticket nyitása'),
      stream:t('Watch','Megnézem')})[view]||t('Open dashboard','Kezelőfelület');
  }
  function select(key){
    const style=state.styles.find(p=>p.key===key)||state.styles[0];
    artwork={...style.artwork};
    for (const file of all('[data-upload]'))file.value='';
    selected=style.key;field('theme').value=selected;
    for(const k of props)field(k).value=style[k];
    dirty=false;preview();
  }
  function row(text,action,data) {
    const div=document.createElement('div');div.className='release';div.textContent=text;
    if(action){
      const button=document.createElement('button');button.type='button';button.className='small';
      Object.assign(button.dataset,{action},data);
      button.textContent=actions[action];div.append(button);
    }
    return div;
  }
  const panelErrors={
    discord_10003:t('Channel deleted','A csatornát törölték'),
    discord_10008:t('Message deleted','Az üzenetet törölték'),
    discord_50001:t('Channel access denied','A csatorna nem érhető el'),
    discord_50013:t('Check channel permissions','Ellenőrizd a csatornajogosultságokat'),
    author:t('Author mismatch','Eltérő szerző'),
    channel:t('Check the channel','Ellenőrizd a csatornát'),
    not_panel:t('Panel controls changed','Megváltoztak a panel vezérlői'),
    changed:t('Panel layout changed','Megváltozott a panel felépítése'),
    format:t('Unsupported panel type','Nem támogatott panelformátum')
  };
  function show(data,force=false){
    const fresh=!state || state.revision!==data.revision;
    const original=t('Server default','Szerver alapbeállítása');
    $('#active').textContent=data.active?.name||original;
    $('#web-active').textContent=data.web.name;
    if($('#web-mode')){
      $('#web-mode').textContent=data.followsGlobal?t('Following the global theme','A globális témát követi'):t('Independent website design','Önálló webes téma');
      $('[data-action=follow]').disabled=data.followsGlobal;
    }
    if($('#jobs')){
      const count=key=>data.jobs.find(j=>j.state===key)?.count||0;
      $('#jobs').textContent=t('Completed','Kész')+' '+count('done')+' · '+t('Pending','Függőben')+' '+(count('pending')+count('working'))+' · '+t('Failed','Hibás')+' '+count('failed');
      $('[data-action=retry]').disabled=!count('failed');
      $('#failures').replaceChildren(...data.failures.map(f=>row(
        f.guild+' / #'+f.channel+' · '+f.message+' · '+(panelErrors[f.error]||errors.unavailable))));
    }
    if(!fresh && !force)return;
    if (dirty && !force) return report(errors.stale,true);
    state=data;
    field('theme').replaceChildren(...data.styles.map(p=>new Option(p.name,p.key)));
    field('effect').replaceChildren(...data.effects.map(f=>new Option(names[f],f)));
    select(selected||data.web.key);
    $('#rev').textContent='r'+state.revision;
    $('#ready').disabled=false;$('#controls').disabled=false;
    const guild=manage.elements.namedItem('guild');
    if(guild){
      const id=guild.value;
      guild.replaceChildren(...data.guilds.map(g=>new Option(g.name+(g.test?' · '+g.test:''),g.id)));
      if(data.guilds.some(g=>g.id===id))guild.value=id;
      for(const el of all('[data-action=test],[data-action=untest]'))el.disabled=!data.guilds.length;
    }
    if($('#base')){
      $('#base').textContent=t('Base','Alaptéma')+' · '+(data.base?.name||original)+(data.manual?' / '+actions.manual:'');
      $('[data-action=resume]').disabled=!data.manual;
      const zone=manage.elements.namedItem('zone');
      if(data.calendar.length)zone.value=data.calendar[0].zone;
      zone.readOnly=!!data.calendar.length;
      $('#slots').replaceChildren(...data.calendar.map(s=>row(s.theme.name+' · '+s.start.replace('T',' ')+' – '+s.end.replace('T',' ')+
        ' · '+s.zone+(s.annual?' · '+t('yearly','évente'):''),'remove',{slot:s.id})));
      $('#history').replaceChildren(...data.history.map(h=>row('r'+h.revision+' · '+actions[h.operation]+' · '+
        new Date(h.changed_at).toLocaleString(lang),data.primary?'rollback':null,{target:h.revision})));
    }
  }
  all('form',studio).filter(f=>f.method!=='dialog').forEach(f=>f.onsubmit=e=>e.preventDefault());
  all('[data-view]',studio).filter(b=>b.tagName==='BUTTON').forEach(button=>button.onclick=()=>{
    all('button[data-view]',studio).forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    $('#preview').dataset.view=button.dataset.view;preview();
  });
  field('theme').onchange=()=>{
    if(dirty && !confirm(t('Discard draft changes?','Eldobod a mentetlen módosításokat?'))){field('theme').value=selected;return;}
    select(field('theme').value);report('');
  };
  for(const input of all('[data-upload]'))input.onchange=async()=>{
    const file=input.files[0],slot=input.dataset.upload;
    if(!file || pending)return;
    pending=true;$('#ready').disabled=true;$('#controls').disabled=true;
    try{
      if(file.size>2097152)throw {error:'artwork'};
      if(slot==='font'){
        try{await new FontFace('NexaCheck',await file.arrayBuffer()).load();}catch{throw {error:'artwork'};}
      }
      const result=await fetch('/owner/themes/assets/'+slot,{method:'POST',headers:{'X-Nexa-CSRF':studio.dataset.csrf},body:file});
      const data=await result.json();
      if(!result.ok)throw data;
      artwork[slot]=data.id;preview();
      dirty=true;report(t('Uploaded. Save the draft to keep this change.','Feltöltve. A változtatáshoz mentsd a piszkozatot.'));
    }catch(error){input.value='';showError(error);}
    finally{pending=false;$('#ready').disabled=false;$('#controls').disabled=false;}
  };
  for(const button of all('[data-clear]'))button.onclick=()=>{
    delete artwork[button.dataset.clear];
    $('[data-upload="'+button.dataset.clear+'"]').value='';
    dirty=true;preview();report(t('Unsaved changes','Mentetlen módosítások'));
  };
  edit.oninput=e=>{
    if(e.target.name==='theme' || e.target.type==='file')return;
    dirty=true;
    e.target.removeAttribute('aria-invalid');
    preview();report(t('Unsaved changes','Mentetlen módosítások'));
  };
  window.addEventListener('beforeunload',event=>{
    if(dirty){event.preventDefault();event.returnValue=true;}
  });
  const dialog=$('dialog');
  studio.addEventListener('click',async event=>{
    const button=event.target.closest('button[data-action]');
    if(!button || pending || !state)return;
    const action=button.dataset.action;
    if(dirty && !['save','reset'].includes(action))return report(t('Save or reset the draft first.','Előbb mentsd vagy állítsd vissza a piszkozatot.'),true);
    const payload={...Object.fromEntries(new FormData(edit)),...Object.fromEntries(new FormData(manage)),
      ...button.dataset,theme:selected,revision:state.revision,csrf:studio.dataset.csrf};
    for(const slot of ['logo','background','avatar','banner','font'])payload['art_'+slot]=artwork[slot]||'';
    pending=true;
    try {
      if(!['save','retry'].includes(action)){
        const subject=['test','untest'].includes(action)?manage.elements.namedItem('guild').selectedOptions[0]?.text:
          action==='follow'?state.active?.name||'NEXA Blue':action==='rollback'?'r'+payload.target:action==='remove'?state.calendar.find(s=>s.id===payload.slot)?.theme.name:field('theme').selectedOptions[0]?.text;
        $('#prompt').textContent=actions[action]+' · '+(subject||'NEXA')+'?';
        dialog.returnValue='cancel';dialog.showModal();
        await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
        if(dialog.returnValue!=='ok')return;
      }
      all('[aria-invalid]',studio).forEach(el=>el.removeAttribute('aria-invalid'));
      $('#ready').disabled=true;$('#controls').disabled=true;
      const data=await request('/owner/themes',payload);
      if(action==='copy')selected='custom';
      show(data,true);report(t('Saved','Mentve')+' · r'+data.revision);
      if(action==='schedule'){
        manage.elements.start.value='';manage.elements.end.value='';manage.elements.annual.checked=false;
      }
      await refreshPublic().catch(()=>{});
    } catch(e) {$('#ready').disabled=false;$('#controls').disabled=false;showError(e);}
    finally{pending=false;}
  });
  poll(async()=>{
    const data=await request('/owner/themes/state');
    if (!pending && (!state||data.revision>=state.revision))show(data);
  },showError);
})();
