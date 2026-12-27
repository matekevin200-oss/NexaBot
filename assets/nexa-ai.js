'use strict';
(()=>{
  const panel=document.querySelector('[data-ai]');
  if (!panel) return;
  const $=s=>panel.querySelector(s);
  const t=(hu,en)=>document.documentElement.lang==='hu'?hu:en;
  const log=$('#ai-log'),intro=$('#ai-intro'),scroll=$('.ai-scroll'),form=$('form');
  const input=$('#ai-input'),button=$('button[type=submit]'),select=$('#ai-server');
  const reset=$('#ai-reset'),counter=$('#ai-count'),status=$('.ai-status');
  let thread='',timer,expires=0,busy=false,epoch=0;
  const errors={
    login:t('A munkamenet lejárt.','Your session expired.'),
    access:t('Ezen a szerveren már nincs hozzáférésed a NEXA AI-hoz.','You no longer have AI access on this server.'),
    csrf:t('Frissítsd az oldalt a folytatáshoz.','Refresh this page to continue.'),
    sensitive:t('Hagyd ki a jelszót, tokent vagy API-kulcsot.','Remove passwords, tokens and API keys.'),
    invalid:t('Írj 1–1500 karaktert.','Enter 1–1500 characters.'),
    busy:t('Várd meg a folyamatban lévő választ.','Wait for the current response.'),
    expired:t('A beszélgetés lezárult. Új beszélgetést kezdhetsz.','This chat has ended. You can start a new one.'),
    unavailable:t('Most nem érkezett válasz. Próbáld újra később.','No reply yet. Please try again later.')
  };
  function element(tag,text) {
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    return node;
  }
  function notify(message,error=false) {
    status.textContent=message;
    status.toggleAttribute('data-error',error);
  }
  function fit() {
    input.style.height='auto';
    input.style.height=input.scrollHeight+'px';
    counter.hidden=input.value.length<1200;
    counter.textContent=input.value.length+'/1500';
    button.disabled=busy||!input.value.trim();
  }
  function lock(value) {
    busy=value;
    input.readOnly=value;
    reset.disabled=select.disabled=value;
    log.setAttribute('aria-busy',String(value));
    fit();
  }
  function post(path,values,options={}) {
    return fetch('/ai/'+path,{method:'POST',credentials:'same-origin',...options,
      body:new URLSearchParams({csrf:panel.dataset.csrf,...values})});
  }
  function clear(message='') {
    ++epoch;
    clearTimeout(timer);
    if (thread) post('clear',{thread},{keepalive:true}).catch(()=>{});
    thread='';
    input.value='';
    log.replaceChildren();
    intro.hidden=false;
    scroll.scrollTop=0;
    notify(message);
    lock(false);
  }

  // Never interpret model HTML. Only known Discord message URLs in this server are clickable.
  function format(container,text) {
    text=text.replace(/\[(?:Szerver szabályzata|Server rules)\]\(<(https:\/\/discord\.com\/channels\/\d+\/\d+\/\d+)>\)/g,'$1');
    const tokens=/```([^]*?)```|\*\*([^*\n]+)\*\*|`([^`\n]+)`|https:\/\/discord\.com\/channels\/(\d{16,22})\/\d{16,22}(?:\/\d{16,22})?/g;
    let offset=0;
    for (const match of text.matchAll(tokens)) {
      container.append(text.slice(offset,match.index));
      if (match[1]!==undefined) container.append(element('pre',match[1].replace(/^[\w+-]*\n/,'')));
      else if (match[2]) container.append(element('strong',match[2]));
      else if (match[3]) container.append(element('code',match[3]));
      else if (match[4]===select.value) {
        const a=element('a',t('Megnyitás Discordon','Open in Discord'));
        a.href=match[0]; a.target='_blank'; a.rel='noopener noreferrer';
        container.append(a);
      } else container.append(match[0]);
      offset=match.index+match[0].length;
    }
    container.append(text.slice(offset));
  }
  function row(text,source) {
    const article=element('article');
    article.className='ai-row'+(source?'':' mine');
    const header=element('header');
    if (source) {
      const logo=element('img');
      logo.src='/assets/nexa-prism.svg';logo.alt='';
      header.append(logo,'NEXA AI',element('small',source==='gemini'?'Gemini':t('Helyi súgó','Local help')));
    } else header.textContent=t('Te','You');
    const body=element('div');
    body.className='ai-body';
    body.dir='auto';
    if (source) format(body,text);
    else body.textContent=text;
    article.append(header,body);
    if (source) {
      const copy=element('button',t('Másolás','Copy'));
      copy.type='button';
      copy.onclick=async()=>{
        try {
          await navigator.clipboard.writeText(text);
          copy.textContent=t('Másolva','Copied');
        } catch {copy.textContent=t('Jelöld ki a szöveget','Select the text');}
        setTimeout(()=>{copy.textContent=t('Másolás','Copy');},2000);
      };
      article.append(copy);
    }
    log.append(article);
    scroll.scrollTop=scroll.scrollHeight;
    return article;
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const question=input.value.trim();
    if (busy||!question||question.length>1500) return;
    const turn=epoch;
    lock(true);
    input.value='';fit();
    intro.hidden=true;
    const sent=row(question);
    notify(t('A NEXA készíti a választ…','NEXA is working on your reply…'));
    clearTimeout(timer);
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),35000);
    try {
      const response=await post('ask',{thread,guild:select.value,question},{signal:controller.signal});
      const data=await response.json().catch(()=>({}));
      if (turn!==epoch) return;
      if (!response.ok || !data.answer || !data.thread) {
        if (['access','expired','login','csrf'].includes(data.error)) {
          clear(errors[data.error]);
          if (data.error==='expired') { input.value=question;fit(); }
          else {
            const link=element('a',t('Újracsatlakozás','Reconnect'));
            link.href='/ai';status.append(' ',link);
          }
          return;
        }
        let reason=errors[data.error]||errors.unavailable;
        if (response.status===429 && !data.error) reason=t('Túl sok kérés. Várj egy percet.','Too many requests. Wait one minute.');
        if (data.error==='cooldown') reason=t('Próbáld újra '+data.retryAfter+' másodperc múlva.','Try again in '+data.retryAfter+'s.');
        notify(reason,true);
        sent.remove();
        input.value=question;
        return;
      }
      thread=data.thread;
      expires=Date.now()+data.ttl;
      notify('');
      const reply=row(data.answer,data.source);
      if (reply.offsetHeight>scroll.clientHeight) scroll.scrollTop+=reply.getBoundingClientRect().top-scroll.getBoundingClientRect().top-10;
    } catch {
      if (turn!==epoch) return;
      sent.remove();input.value=question;
      notify(errors.unavailable,true);
    } finally {
      clearTimeout(timeout);
      if (turn===epoch) {
        intro.hidden=!!log.childElementCount;
        lock(false);
        if (thread) timer=setTimeout(()=>clear(errors.expired),Math.max(0,expires-Date.now()));
        if (matchMedia('(pointer:fine)').matches) input.focus({preventScroll:true});
      }
    }
  });
  input.addEventListener('input',fit);
  input.addEventListener('keydown',e=>{
    if (e.key==='Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer:coarse)').matches) {
      e.preventDefault();
      if (!button.disabled) form.requestSubmit();
    }
  });
  for (const example of panel.querySelectorAll('[data-prompt]')) example.onclick=()=>{
    input.value=example.dataset.prompt;fit();input.focus();
  };
  select.addEventListener('change',()=>clear());
  reset.onclick=()=>{clear();input.focus();};
  window.addEventListener('pagehide',()=>clear());
  window.addEventListener('pageshow',e=>{if(e.persisted) location.reload();});
  fit();
})();
