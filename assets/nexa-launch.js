'use strict';
(()=>{
  const norm=s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').trim();
  document.querySelectorAll('.lc').forEach(root=>{
    const find=root.querySelector('[data-find]');
    if(find){
      const buttons=[...root.querySelectorAll('[data-scope]')];
      const cards=[...root.querySelectorAll('[data-release]')];
      const apply=()=>{
        const scope=buttons.find(btn=>btn.getAttribute('aria-pressed')==='true').dataset.scope;
        cards.forEach(el=>{el.hidden=(scope!=='all' && el.dataset.mode!==scope)||!norm(el.textContent).includes(norm(find.value));});
        root.querySelector('[data-empty]').hidden=cards.some(el=>!el.hidden);
      };
      buttons.forEach(btn=>btn.addEventListener('click',()=>{
        buttons.forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
        apply();
      }));
      find.addEventListener('input',apply);
    }
    const server=root.querySelector('[data-server-find]');
    if(server){
      const flagged=root.querySelector('[data-flagged]'),rows=[...root.querySelectorAll('[data-server]')];
      const filter=()=>{
        rows.forEach(el=>{el.hidden=(flagged.getAttribute('aria-pressed')==='true'&&el.dataset.issue==='no')||!norm(el.textContent+el.dataset.server).includes(norm(server.value));});
        root.querySelector('[data-none]').hidden=rows.some(el=>!el.hidden);
      };
      flagged.addEventListener('click',()=>{
        flagged.setAttribute('aria-pressed',String(flagged.getAttribute('aria-pressed')!=='true'));
        filter();
      });
      server.addEventListener('input',filter);
    }
    const paint=root.querySelector('.lc-pixels');
    if(paint){
      const palette=root.querySelectorAll('[name=color]');
      const key='nexa-brush:'+location.pathname;
      try{
        const chosen=sessionStorage.getItem(key);
        for(const c of palette){
          if(c.value===chosen)c.checked=true;
          c.addEventListener('change',()=>sessionStorage.setItem(key,c.value));
        }
      }catch{}
    }
  });
})();
