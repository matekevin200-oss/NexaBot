'use strict';
document.getElementById('year').textContent = String(new Date().getFullYear());
const url = window.NEXA_CONFIG && window.NEXA_CONFIG.dashboardUrl;
if (typeof url !== 'string' || !url.startsWith('https://')) {
  document.getElementById('setup-note').hidden = false;
}
const ai=document.querySelector('[data-ai-link]');
if (url && url.startsWith('https://') && ai) {
  ai.href=new URL('/ai',url).href;
  ai.hidden=false;
}
const capsule=document.querySelector('[data-capsule-link]');
const entry=document.querySelector('[data-midnight-entry]');
if (url && capsule) {
  capsule.href=new URL('/idokapszula',url).href;
  capsule.hidden=false;
}
if (entry && window.NEXA_CONFIG?.banner && Date.now()<window.NEXA_CONFIG.until) {
  // Markup generated at build time from the same NEXA template as the dashboard.
  entry.innerHTML=window.NEXA_CONFIG.banner;
  for (const link of entry.querySelectorAll('a')) {
    if(url)link.href=new URL(link.getAttribute('href'),url).href;
    else link.remove();
  }
  entry.hidden=false;
  document.querySelector('.hero-preview').hidden=true;
}
