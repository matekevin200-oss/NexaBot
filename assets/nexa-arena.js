(()=>{
  'use strict';
  const root=document.querySelector('[data-arena]');
  if(!root)return;
  const board=root.querySelector('[data-ar-board]'), status=root.querySelector('[data-ar-status]');
  const t=(hu,en)=>root.dataset.hu==='1'?hu:en;
  let timer,loading=false,stopped=false;
  root.addEventListener('click',event=>{
    const jump=event.target.closest('button[data-ar-go]');
    if(!jump)return;
    const target=document.getElementById(jump.dataset.arGo),track=board.querySelector('.ar-track');
    if(!target||!track)return;
    const chosen=target.classList.contains('ar-match')?target:target.querySelector('.ar-match');
    const box=track.getBoundingClientRect(),to=chosen.getBoundingClientRect();
    track.scrollLeft+=to.left-box.left-4;
    track.scrollTop+=to.top-box.top-(box.height-to.height)/2;
    track.focus({preventScroll:true});
  });
  const online=()=>{ status.textContent=t('Élő állás','Live standings')+'  ·  '+new Date().toLocaleTimeString(t('hu-HU','en-GB')); };
  async function refresh(){
    if(document.hidden||loading||stopped)return;
    clearTimeout(timer);
    loading=true;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);
    try {
      const response=await fetch(location.pathname+'?revision='+root.dataset.revision,{
        credentials:'same-origin',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json'}
      });
      if(response.redirected || [401,403,404].includes(response.status)){
        stopped=true;
        root.querySelector('.ar-tools a')?.remove();
        board.replaceChildren();
        status.textContent=t('A hozzáférés megszűnt. Nyisd meg újra a panelt.','Access ended. Open the panel again.');
        return;
      }
      if(!response.ok)throw Error();
      const data=await response.json();
      if(data.html && data.revision>Number(root.dataset.revision)){
        const old=board.querySelector('.ar-track');
        const x=old?.scrollLeft||0,y=old?.scrollTop||0;
        const focus=document.activeElement, key=focus?.dataset?.arGo;
        // Only same-origin server-rendered, escaped bracket markup.
        board.innerHTML=data.html;
        root.dataset.revision=data.revision;
        const track=board.querySelector('.ar-track');
        if(track){track.scrollTop=y;track.scrollLeft=x;}
        if(old && focus===old)track?.focus({preventScroll:true});
        if(key)board.querySelector('[data-ar-go="'+CSS.escape(key)+'"]')?.focus({preventScroll:true});
        const link=root.querySelector('.ar-tools a');
        if(/^\d{16,22}$/.test(data.message))link.href=link.href.replace(/\d+$/,data.message);
      }
      online();
    } catch { status.textContent=t('A frissítés késik. Újrapróbálkozás…','Update delayed. Retrying…'); }
    finally {
      clearTimeout(timeout);
      loading=false;
      if(!stopped&&!document.hidden)timer=setTimeout(refresh,20000);
    }
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();else clearTimeout(timer);});
  online();
  timer=setTimeout(refresh,20000);
})();
