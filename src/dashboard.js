const { buildTicketCommand }=require('./ticket-operations');
const { diagnosticsPage }=require('./owner-diagnostics');
const crypto = require('node:crypto');
const { ChannelType, EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { NAMES, SUPPORT_GUILD_ID } = require('./constants');
const { dashboardTheme } = require('./dashboard-theme');
const { ticketOptionsFromForm,ticketAdvancedFields,BASE_TICKET_TYPES } = require('./workflow-ui');
const { ticketOptions } = require('./workflow-options');
const { rewardRoleIssue, canManageRewards, canAssignReward, rewardSettingsIssue } = require('./level-rewards');
const { limits: activityLimits } = require('./xp-rules');
const {
  getGuildConfig,
  setGuildConfig,
  getOwnerSettings,
  setOwnerSettings,
  isPersistentStore,
  isBotOwner,
  isOwnerUser,
  isBviGuild,
  moduleEnabled,
  getGuildPlan,
  getGuildEntitlement,
  planAllows,
  planAllowsModule,
  grantGuildPlan,
  revokeGuildPlan,
  getGuildSubscription,
  MODULE_MINIMUM_PLAN,
  dbQuery,
  databaseHealth,
  MODULE_KEYS,
  dashboardUrl,
  inviteUrl
} = require('./config');
const {
  PLAN_CATALOG,
  paymentReadiness,
  validateStripeConfiguration,
  createCheckoutSession,
  createCustomerPortalSession,
  reconcileCheckoutSession,
  verifyWebhookSignature,
  processStripeEvent
} = require('./payments');
const { ticketPanel, staffPanel } = require('./panels');
const { listWebTickets, listAllWebTickets, getWebTicket, createWebTicket, addWebReply, manageWebTicket, addInternalNote, rateWebTicket, requestWebHuman, listNotifications, markNotificationsRead } = require('./web-support');
const webSupportAi = require('./web-support-ai');
const { controlCenterPanel } = require('./control-center');
const {
  runtimeStats,
  usageSummary,
  operationalSummary,
  recentEvents,
  recentGuildEvents,
  queryServerActivity,
  recordAudit,
  recordError
} = require('./telemetry');
const { securityReadiness } = require('./security');
const { guildCommands, saveCustomCommand, deleteCustomCommand } = require('./custom-commands');
const {
  DOCUMENT_TYPES,
  allDocumentTypes,
  documentRule,
  documentPanel,
  findDocumentChannel,
  installDocumentPanels
} = require('./documents');
const { upsertVerificationPanel } = require('./engagement');
const {
  getErlcIntegration,
  saveErlcIntegration,
  setErlcEnabled,
  deleteErlcIntegration,
  fetchErlcServer,
  runErlcCommand
} = require('./erlc');
const {
  formatDuration,
  listShiftRecords,
  shiftOverview,
  updateShiftRecord,
  deleteShiftRecord,
  resetShiftData
} = require('./shifts');
const {
  applicationStats,
  findApplicationTemplate,
  installApplicationPanel,
  templateVersion
} = require('./applications');
const {
  buildIncidentCapsule,
  chronoguardOverview,
  createSnapshot,
  restoreSnapshot,
  setBaseline,
  shadowScan,
  verifyChainSignature
} = require('./chronoguard');
const { aegisOverview, runAegisScan } = require('./aegis');
const {
  applyServerBlueprint,
  architectDeploymentHistory,
  blueprintStats,
  blueprintSimulation,
  generateServerBlueprint,
  latestArchitectDeployment,
  planHash,
  signBlueprintToken,
  verifyBlueprintToken
} = require('./server-architect');
const { repairSupportServer } = require('./support-server');
const { setSupportModerationPaused, supportModerationControl } = require('./support-moderation');
const { buildMdtCommand, syncMdtGuildCommand, requireBelvGuild, handleMdtApi, revokeMdtOwnerSessions, PREFIX: MDT_API_PREFIX } = require('./belv-mdt');
const { mdtOwnerPage, saveMdtOwnerForm, buildMdtClientScript, mdtClientCodePage, mdtStandaloneLayout } = require('./mdt-owner');
const { LOADER_PREFIX: MDT_LOADER_PREFIX, serveMdtLoader, getMdtLoaderCommand, rotateMdtLoaderLink } = require('./mdt-loader');

const sessions = new Map();
const networkAuth=require('./mdt-network-auth');
const {handleNetworkApi}=require('./mdt-network');
const {assets:mdtWebAssets}=require('./mdt-web-assets');
const oauthStates = new Map();
const SESSION_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 100_000;
const HAMBURG_PAGE = /^\/dashboard\/guild\/\d{16,22}\/emergency-hamburg$/;
const requestWindows = new Map();
const sessionSigningKey = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function hamburgReturnTo(destination) {
  const [pathname, search] = destination.split('?', 2);
  if (!HAMBURG_PAGE.test(pathname)) return null;
  const input = new URLSearchParams(search);
  if (input.get('view') !== 'observe') return pathname;
  const query = new URLSearchParams({ view: 'observe' });
  const faction = input.get('faction');
  if (/^[1-9]\d{0,17}$/.test(faction || '')) query.set('faction', faction);
  if (input.get('quick') === '1') query.set('quick', '1');
  return `${pathname}?${query}`;
}

function rateAllowed(request) {
  const address = String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const current = requestWindows.get(address);
  const window = !current || now - current.startedAt > 60_000 ? { startedAt: now, count: 0 } : current;
  window.count += 1;
  requestWindows.set(address, window);
  const limit = request.method === 'POST' ? 40 : 180;
  return window.count <= limit;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function rootUrl() {
  return dashboardUrl().replace(/\/dashboard$/, '');
}

function environmentReadiness(environment = process.env) {
  const present = (name) => Boolean(String(environment[name] || '').trim());
  const publicUrl = String(environment.PUBLIC_URL || environment.RENDER_EXTERNAL_URL || '').trim();
  const checks = [
    { key: 'DISCORD_TOKEN', label: 'Discord bot token', ready: present('DISCORD_TOKEN'), required: true },
    { key: 'CLIENT_ID', label: 'Discord Application ID', ready: /^\d{16,22}$/.test(String(environment.CLIENT_ID || '')), required: true },
    { key: 'BOT_OWNER_ID', label: 'Fő bot-owner azonosító', ready: /^\d{16,22}$/.test(String(environment.BOT_OWNER_ID || '')), required: true },
    { key: 'DISCORD_CLIENT_SECRET', label: 'Discord OAuth2 titok', ready: present('DISCORD_CLIENT_SECRET'), required: true },
    { key: 'DATABASE_URL', label: 'PostgreSQL adatbázis', ready: present('DATABASE_URL'), required: true },
    { key: 'SESSION_SECRET', label: 'Tartós munkamenet-titok', ready: String(environment.SESSION_SECRET || '').length >= 32, required: true },
    { key: 'CHRONOGUARD_SIGNING_KEY', label: 'ChronoGuard külön aláírókulcs', ready: String(environment.CHRONOGUARD_SIGNING_KEY || '').length >= 32, required: false },
    { key: 'PUBLIC_URL', label: 'HTTPS publikus cím', ready: /^https:\/\//i.test(publicUrl), required: true },
    { key: 'OPENAI_API_KEY', label: 'Nexa AI API-kulcs', ready: present('OPENAI_API_KEY'), required: false },
    { key: 'GEMINI_API_KEY', label: 'Gemini ticket AI API-kulcs', ready: present('GEMINI_API_KEY'), required: false },
    { key: 'STRIPE_SECRET_KEY', label: 'Stripe szerveroldali kulcs', ready: /^(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+$/.test(String(environment.STRIPE_SECRET_KEY || '').trim()), required: false },
    { key: 'STRIPE_WEBHOOK_SECRET', label: 'Stripe webhook aláírás', ready: String(environment.STRIPE_WEBHOOK_SECRET || '').startsWith('whsec_'), required: false },
    { key: 'STRIPE_PRICES', label: 'Stripe előfizetések (4 Price ID)', ready: Object.values(paymentReadiness(environment).prices).every(Boolean), required: false },
    { key: 'ERLC_ENCRYPTION_KEY', label: 'ER:LC kulcstitkosítás', ready: String(environment.ERLC_ENCRYPTION_KEY || '').length >= 32, required: false },
    { key: 'ERLC_API_KEY', label: 'Globális ER:LC kulcs + szerver-hozzárendelés', ready: present('ERLC_API_KEY') && /^\d{16,22}$/.test(String(environment.ERLC_GUILD_ID || '')), required: false }
  ];
  return {
    checks,
    ready: checks.filter((item) => item.required).every((item) => item.ready),
    missingRequired: checks.filter((item) => item.required && !item.ready).map((item) => item.key)
  };
}

function oauthRedirectUri() {
  return `${rootUrl()}/oauth/callback`;
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function cookies(request) {
  return Object.fromEntries(
    String(request.headers.cookie || '')
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf('=');
        return index === -1 ? [part, ''] : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      })
  );
}

function sessionFor(request) {
  const sid = verifiedSessionId(cookies(request).nexabot_session);
  const session = sid ? sessions.get(sid) : null;
  if (!session || session.expiresAt < Date.now()) {
    if (sid) sessions.delete(sid);
    return null;
  }
  return session;
}

function verifiedSessionId(value) {
  if (!value) return null;
  const [sid, signature] = String(value).split('.');
  if (!sid || !signature) return null;
  const expected = crypto.createHmac('sha256', sessionSigningKey).update(sid).digest('base64url');
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  return sid;
}

function baseHeaders(extra = {}) {
  return {
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'unsafe-inline'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'; base-uri 'self'",
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Cache-Control': 'no-store',
    ...extra
  };
}

function sendHtml(response, status, html, extraHeaders = {}) {
  response.writeHead(status, baseHeaders({ 'Content-Type': 'text/html; charset=utf-8', ...extraHeaders }));
  response.end(html);
}

function sendJson(response, status, value) {
  response.writeHead(status, baseHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
  response.end(JSON.stringify(value));
}

function sendJavaScript(response, status, source) {
  response.writeHead(status, baseHeaders({
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=300'
  }));
  response.end(source);
}

function dashboardClientScript() {
  return String.raw`(function(){
'use strict';
const qs=(selector,root=document)=>root.querySelector(selector);
const qsa=(selector,root=document)=>Array.from(root.querySelectorAll(selector));
function toast(message,type='success',timeout=3600){
  let stack=qs('.toast-stack');if(!stack){stack=document.createElement('div');stack.className='toast-stack';document.body.append(stack);}
  const node=document.createElement('div');node.className='nexa-toast '+type;node.textContent=message;stack.append(node);setTimeout(()=>node.remove(),timeout);
}
function markNavigation(){
  const path=location.pathname.replace(/\/$/,'')||'/';
  const hash=location.hash;
  const ownerPage=qs('[data-owner-view]')?.dataset.ownerView;
  qsa('.side-link').forEach((link)=>{
    const target=new URL(link.href,location.origin);const targetPath=target.pathname.replace(/\/$/,'')||'/';
    const targetView=target.searchParams.get('view');
    const exact=targetPath===path&&!target.hash&&(!targetView||targetView===ownerPage);const ownerHash=targetPath===path&&Boolean(target.hash)&&(hash?target.hash===hash:target.hash==='#overview');
    const active=Boolean(exact||ownerHash);
    link.classList.toggle('active',active);
    if(active)link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  });
  qsa('.settings-jump a').forEach((link)=>link.classList.toggle('active',Boolean(link.hash&&link.hash===hash)));
  const locationNode=qs('[data-current-location]');if(locationNode)locationNode.textContent=(document.title.split('•')[0]||'NEXA').trim();
}
function focusRequestedField(){
  const focus=new URLSearchParams(location.search).get('focus')||qs('form[data-focus-field]')?.dataset.focusField||'';if(!focus)return;
  const field=document.getElementById(focus)||qs('[name="'+CSS.escape(focus)+'"]');if(!field)return;
  field.classList.add('field-invalid');const card=field.closest('.card');if(card)card.classList.add('section-attention');
  setTimeout(()=>{field.scrollIntoView({behavior:'smooth',block:'center'});field.focus({preventScroll:true});toast(document.documentElement.lang==='hu'?'Itt van a javítandó beállítás. A többi módosításod megmaradt.':'This setting needs attention. Your other changes were preserved.','warn',5200);},140);
}
function wireBtkSearch(){
  const form=qs('[data-btk-search-form]'),body=qs('[data-btk-results]');if(!form||!body)return;
  const input=qs('[data-btk-live]',form),category=qs('[data-btk-category]',form),count=qs('[data-btk-count]'),suggestions=qs('#btk-suggestions');let timer,controller;
  const cell=(text)=>{const node=document.createElement('td');node.textContent=String(text??'');return node;};
  const run=async()=>{controller?.abort();controller=new AbortController();const params=new URLSearchParams(new FormData(form));try{const response=await fetch(body.dataset.btkBase+'/search.json?'+params,{credentials:'same-origin',headers:{Accept:'application/json'},signal:controller.signal});const data=await response.json();if(!response.ok)throw new Error(data.error||'A keresés nem sikerült.');body.replaceChildren();if(count)count.textContent=data.total+' találat · BTK-2026';if(suggestions){suggestions.replaceChildren(...data.results.slice(0,25).map(item=>{const option=document.createElement('option');option.value='§'+item.number+' '+item.title;return option;}));}for(const item of data.results){const row=document.createElement('tr');row.append(cell('§'+item.number));const title=cell('');const strong=document.createElement('strong');strong.textContent=item.title;const small=document.createElement('small');small.textContent=item.category;title.append(strong,document.createElement('br'),small);row.append(title,cell(item.prisonMinutes+' p'),cell(Number(item.fineEuros).toLocaleString('hu-HU')+' €'),cell(item.active?'Aktív':'Archivált'));const action=cell('');if(body.dataset.btkManage==='1'){const link=document.createElement('a');link.className='btn secondary small';link.href=body.dataset.btkBase+'?edit='+item.number;link.textContent='Megnyitás';action.append(link);}row.append(action);body.append(row);}if(!data.results.length){const row=document.createElement('tr'),empty=cell('Nincs találat.');empty.colSpan=6;row.append(empty);body.append(row);}}catch(error){if(error.name!=='AbortError'&&count)count.textContent=error.message;}};
  const debounced=()=>{clearTimeout(timer);timer=setTimeout(run,180);};
  input?.addEventListener('input',debounced);category?.addEventListener('change',run);qsa('input[type="number"]',form).forEach(field=>field.addEventListener('input',debounced));
}
function wireLevelRewards(form){
  const root=qs('[data-level-rewards]',form);
  if(!root)return;
  const hu=document.documentElement.lang==='hu';
  const sources=qs('[data-xp-sources]',form);
  if(sources){
    const preview=()=>{
      const field=key=>form.elements.namedItem('community_'+key);
      const number=key=>field(key).valueAsNumber;
      const amount=number('voiceAmount'),bonus=number('streamBonus'),minutes=number('voiceMinutes');
      const rate=extra=>Math.floor(60/minutes)*(amount+extra);
      const valid=field('voiceAmount').validity.valid&&field('voiceMinutes').validity.valid&&field('streamBonus').validity.valid;
      const example=qs('[data-xp-hour]',sources);
      example.textContent=!field('voice').checked?(hu?'A hangcsatorna és a megosztási bónusz ki van kapcsolva.':'Voice XP and the streaming bonus are off.'):
        !valid?'—':(hu?'60 perc alatt ':'In 60 minutes ')+rate(0)+' XP'+(bonus?(hu?' · végig képernyőmegosztással ':' · with screen sharing throughout ')+rate(bonus)+' XP':'');
    };
    sources.addEventListener('input',preview);
    preview();
  }
  const min=form.elements.community_xpMin, max=form.elements.community_xpMax;
  const list=qs('[data-rewards-list]',root), add=qs('[data-reward-add]',root);
  const saved=form.elements.community_rewardRoles, template=qs('template',root);
  const rows=()=>qsa('[data-reward-row]',list);
  const refresh=()=>{
    const items=rows(),used=new Set();
    max.setCustomValidity(min.valueAsNumber>max.valueAsNumber?(hu?'A maximum legalább a minimum XP legyen.':'Maximum XP must be at least the minimum.'):'');
    saved.value=items.map((row)=>{
      const input=qs('input',row),select=qs('select',row),level=input.valueAsNumber;
      const duplicate=select.value&&used.has(select.value);
      select.setCustomValidity(duplicate?(hu?'Ezt a rangot már kiválasztottad.':'This role is already selected.'):'');
      used.add(select.value);
      qs('output',row).textContent=input.validity.valid&&level>0?(level*level*100).toLocaleString(hu?'hu-HU':'en-GB')+' XP':'—';
      return input.value+':'+select.value;
    }).join('\n');
    qs('[data-rewards-count]',root).textContent=items.length+' / 25';
    qs('[data-rewards-empty]',root).hidden=items.length>0;
    add.disabled=items.length>=25||add.dataset.locked==='1';
  };
  function append(level,roleId){
    const row=template.content.firstElementChild.cloneNode(true);
    const input=qs('input',row),select=qs('select',row);
    input.value=level;
    if(roleId&&!Array.from(select.options).some(o=>o.value===roleId)){
      const missing=new Option(hu?'⚠ Törölt vagy nem kiosztható rang':'⚠ Deleted or unavailable role',roleId);
      missing.disabled=true;select.add(missing);
    }
    select.value=roleId;
    qs('button',row).addEventListener('click',()=>{
      row.remove();refresh();saved.dispatchEvent(new Event('input',{bubbles:true}));add.focus();
    });
    list.append(row);
    return input;
  }
  for(const line of saved.value.split(/\r?\n/).filter(Boolean)){
    const [level,roleId]=line.split(':');append(level,roleId);
  }
  add.addEventListener('click',()=>{
    const input=append('','');refresh();saved.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
  });
  for(const field of [min,max,list])field.addEventListener('input',refresh);
  list.addEventListener('change',refresh);
  refresh();
}
function wireTicketPanelTypes(){
  const list=qs('[data-ticket-panel-list]'),add=qs('[data-ticket-panel-add]'),template=qs('#ticket-panel-row-template');
  if(!list||!add||!template)return;
  const hu=document.documentElement.lang==='hu';
  const emptyMessage=()=>{if(!list.querySelector('[data-ticket-panel-entry]')){const empty=document.createElement('p');empty.dataset.ticketPanelEmpty='1';empty.className='help';empty.textContent=hu?'Nincs panel hozzáadva. Nyomd meg a „Panel hozzáadása” gombot.':'No panels yet. Select “Add panel” to begin.';list.append(empty);}};
  const refresh=()=>{
    const rows=qsa('[data-ticket-panel-entry]',list);
    const selected=new Set(rows.map(row=>row.querySelector('[data-ticket-panel-channel]')?.value).filter(Boolean));
    for(const row of rows){
      const channel=row.querySelector('[data-ticket-panel-channel]');
      if(!channel)continue;
      for(const type of qsa('[data-ticket-panel-type]',row)){type.name=channel.value?'ticket_panel_type_'+channel.value:'';type.disabled=!channel.value;}
      const description=row.querySelector('[data-ticket-panel-description]');
      if(description){description.name=channel.value?'ticket_panel_description_'+channel.value:'';description.disabled=!channel.value;}
      for(const option of channel.options)option.disabled=Boolean(option.value&&selected.has(option.value)&&option.value!==channel.value);
    }
    emptyMessage();
  };
  list.addEventListener('change',(event)=>{if(event.target.matches('[data-ticket-panel-channel]'))refresh();});
  list.addEventListener('click',(event)=>{
    const button=event.target.closest('[data-ticket-panel-remove]');if(!button)return;
    button.closest('[data-ticket-panel-entry]')?.remove();refresh();
  });
  add.addEventListener('click',()=>{
    const row=template.content.firstElementChild.cloneNode(true);
    list.querySelector('[data-ticket-panel-empty]')?.remove();list.append(row);refresh();
    row.querySelector('[data-ticket-panel-channel]')?.focus();
  });
  refresh();
  const customButton=qs('[data-ticket-custom-type-add]'),customInput=qs('[data-ticket-custom-type-label]'),customMessage=qs('[data-ticket-custom-type-message]'),customField=qs('[name="ticket_custom_types"]');
  customButton?.addEventListener('click',()=>{
    const label=String(customInput?.value||'').trim().slice(0,60);
    if(!customField)return;if(!label){if(customMessage)customMessage.textContent='Írd be az új ügytípus nevét.';customInput?.focus();return;}
    const lines=customField.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    if(lines.length>=10){if(customMessage)customMessage.textContent='Legfeljebb 10 saját ügytípus adható hozzá.';return;}
    let key=label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,32);
    if(!key)key='egyedi-ugy';
    if(!/^[a-z]/.test(key))key='ugy-'+key.slice(0,28);
    const used=new Set([...lines.map(line=>line.slice(0,line.indexOf('|'))),...qsa('[data-ticket-panel-type]').map(input=>input.value)]);
    const base=key;let suffix=2;while(used.has(key)){const end='-'+suffix++;key=base.slice(0,32-end.length)+end;}
    customField.value=[...lines,key+'|'+label].join('\n');
    customField.dispatchEvent(new Event('input',{bubbles:true}));
    const addCheck=(container)=>{
      if(!container||qsa('[data-ticket-panel-type]',container).some(input=>input.value===key))return;
      const item=document.createElement('label');item.className='ticket-panel-type-check';item.style.cssText='display:inline-flex;align-items:center;gap:7px;padding:7px 10px;border:1px solid var(--border,#444444);border-radius:8px;cursor:pointer';
      const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=key;checkbox.dataset.ticketPanelType='1';const row=container.closest('[data-ticket-panel-entry]'),channel=row?.querySelector('[data-ticket-panel-channel]');checkbox.name=channel?.value?'ticket_panel_type_'+channel.value:'';checkbox.disabled=!channel?.value;
      const text=document.createElement('span');text.textContent=label;item.append(checkbox,text);container.append(item);
    };
    qsa('[data-ticket-panel-type-list]',list).forEach(addCheck);
    const templateList=template.content.querySelector('[data-ticket-panel-type-list]');addCheck(templateList);
    refresh();if(customMessage)customMessage.textContent='Hozzáadva. Jelöld be a kívánt panelnél.';if(customInput){customInput.value='';customInput.focus();}
  });
}
function wireTicketDefaults(){
  const button=qs('[data-ticket-defaults]');if(!button)return;
  const form=button.closest('form');if(!form)return;
  const hu=document.documentElement.lang==='hu';
  const fill=(name,value)=>{const field=form.elements.namedItem(name);if(field)field.value=value;};
  const check=(name,value)=>{const field=form.elements.namedItem(name);if(field)field.checked=value;};
  button.addEventListener('click',()=>{
    for(const type of ['support','application','report','other'])check('ticket_type_'+type,true);
    for(const type of ['purchase','partnership'])check('ticket_type_'+type,false);
    const labels=hu?{support:'Segítségkérés',application:'TGF / jelentkezés',report:'Panasz vagy bejelentés',purchase:'Vásárlás vagy számlázás',partnership:'Partnerség',other:'Egyéb kérdés'}:{support:'Support request',application:'Application question',report:'Report',purchase:'Purchase / billing',partnership:'Partnership',other:'Other request'};
    for(const [type,label] of Object.entries(labels))fill('ticket_label_'+type,label);
    fill('message_ticket',hu?'Válaszd ki az ügyed típusát, és az ügyintézőink hamarosan segítenek.':'Choose the category of your request. Our staff will help you as soon as possible.');
    fill('ticket_max_open','1');
    check('ticket_creator_close',true);check('ticket_creator_reopen',false);check('ticket_require_reason',true);check('ticket_transcript',true);check('ticket_rating',true);
    fill('ticket_sla_urgent','1');fill('ticket_sla_high','4');fill('ticket_sla_normal','24');fill('ticket_sla_low','48');
    fill('ticket_quick_replies',hu?'Adatok kérése|Kérlek, írd meg a pontos problémát és csatolj képernyőképet, ha tudsz.\nVizsgálat folyamatban|Megkaptuk a bejelentésedet, az ügyintézőnk hamarosan válaszol.\nMegoldva|Kérlek, ellenőrizd, hogy a probléma megoldódott-e.':'Request details|Please describe the issue and attach a screenshot if possible.\nWe are checking|We received your request. A staff member will reply soon.\nResolved|Please check whether the issue is resolved.');
    toast(hu?'Az alapbeállítások betöltve. Válaszd ki a csatornát, kategóriát és ügyintézői rangot, majd ments.':'Defaults loaded. Choose the panel channel, ticket category and staff role, then save.','success');
  });
}
function validationBanner(form,message){let node=qs('.client-validation',form);if(!node){node=document.createElement('div');node.className='notice error client-validation';form.prepend(node);}node.textContent=message;return node;}
function validateSettings(form){
  const hu=document.documentElement.lang==='hu';
  const rules=[['module_moderation',['channel_moderationPanel','channel_logs','role_staff'],'Moderation'],['module_tickets',['channel_ticketCategory','role_staff'],'Tickets'],['module_welcome',['channel_welcome'],'Welcome'],['module_suggestions',['channel_suggestions'],'Community'],['module_shift',['channel_shiftLogs','role_shift'],'Shift'],['module_verification',['channel_verification','role_verified'],'Verification'],['module_starboard',['channel_starboard'],'Starboard'],['module_tempVoice',['channel_tempVoiceLobby'],'Temporary voice'],['module_protection',['channel_securityLogs'],'Protection']];
  const huLabels={Moderation:'Moderáció',Tickets:'Ticketek',Welcome:'Üdvözlés',Community:'Közösség',Shift:'Szolgálat',Verification:'Ellenőrzés',Starboard:'Starboard', 'Temporary voice':'Ideiglenes hangszobák',Protection:'Védelem'};
  qsa('.field-invalid',form).forEach((node)=>node.classList.remove('field-invalid'));
  for(const [toggle,required,label] of rules){const enabled=qs('[name="'+toggle+'"]',form);if(!enabled||!enabled.checked)continue;for(const name of required){const field=qs('[name="'+name+'"]',form);if(toggle==='module_tickets'&&name==='role_staff'&&qsa('[name="ticket_agent_roles"] option:checked',form).length)continue;if(field&&!String(field.value||'').trim()){field.classList.add('field-invalid');validationBanner(form,hu?(huLabels[label]||label)+' modul be van kapcsolva, de egy kötelező mező hiányzik. A többi beállításod megmaradt.':label+' is enabled, but a required field is missing. Your other settings are still here.');field.closest('.card')?.classList.add('section-attention');field.scrollIntoView({behavior:'smooth',block:'center'});field.focus({preventScroll:true});toast(hu?(huLabels[label]||label)+': kötelező beállítás hiányzik':label+': required setting missing','warn',5200);return false;}}}
  const tickets=qs('[name="module_tickets"]',form);if(tickets&&tickets.checked){const panelFields=qsa('[name="channel_ticketPanels"]',form),hasPanel=panelFields.some(field=>String(field.value||'').trim())||String(qs('[name="channel_ticketPanel"]',form)?.value||'').trim();if(!hasPanel){const field=panelFields[0]||qs('[name="channel_ticketPanel"]',form);if(field){field.classList.add('field-invalid');field.closest('.card')?.classList.add('section-attention');field.scrollIntoView({behavior:'smooth',block:'center'});field.focus({preventScroll:true});}validationBanner(form,hu?'A ticketek be vannak kapcsolva, de nincs panelcsatorna kiválasztva. Válassz csatornát minden panelhez.':'Tickets are enabled, but no ticket panel channel is selected. Choose a channel for each panel.');toast(hu?'Ticketek: válassz panelcsatornát':'Ticket Center: choose a panel channel','warn',5200);return false;}
    const emptyRow=qsa('[data-ticket-panel-entry]',form).find(row=>!qsa('[data-ticket-panel-type]:checked',row).length);
    if(emptyRow){const first=qs('[data-ticket-panel-type]',emptyRow);if(first){first.classList.add('field-invalid');first.scrollIntoView({behavior:'smooth',block:'center'});first.focus({preventScroll:true});}validationBanner(form,hu?'Minden ticketpanelnél jelölj be legalább egy ügytípust.':'Select at least one ticket type for every panel.');toast(hu?'Ticketközpont: panelenként pipálj be legalább egy ügytípust.':'Ticket Center: select at least one ticket type for every panel.','warn',5200);return false;}
  }return true;
}
function draftKey(form){return 'nexa:draft:'+new URL(form.action,location.origin).pathname+':'+(form.elements.levelVersion?.value||'');}
function serializeDraft(form){const values={};for(const el of form.elements){if(!el.name||el.name==='csrf'||el.disabled)continue;if((el.type==='checkbox'||el.type==='radio')){values[el.name]=el.checked;}else if(el.multiple){values[el.name]=Array.from(el.selectedOptions).map(o=>o.value);}else{values[el.name]=el.value;}}return {at:Date.now(),values};}
function restoreDraft(form){if(new URLSearchParams(location.search).get('saved')==='1'){sessionStorage.removeItem(draftKey(form));return;}let draft=null;try{draft=JSON.parse(sessionStorage.getItem(draftKey(form))||'null');}catch(_e){}if(!draft||Date.now()-Number(draft.at||0)>7200000)return;for(const el of form.elements){if(!el.name||!(el.name in draft.values)||el.name==='csrf'||el.disabled)continue;const value=draft.values[el.name];if(el.type==='checkbox'||el.type==='radio')el.checked=Boolean(value);else if(el.multiple){const wanted=new Set(Array.isArray(value)?value:[]);Array.from(el.options).forEach(o=>o.selected=wanted.has(o.value));}else el.value=String(value??'');}const state=qs('[data-draft-state]',form);if(state){state.textContent=document.documentElement.lang==='hu'?'Nem mentett piszkozat visszaállítva':'Unsaved draft restored';state.classList.add('unsaved');}toast(document.documentElement.lang==='hu'?'A nem mentett beállításaidat visszaállítottam.':'Your unsaved settings draft was restored.','warn',4200);}
function wireDraft(form){restoreDraft(form);let timer=null;const save=()=>{clearTimeout(timer);timer=setTimeout(()=>{try{sessionStorage.setItem(draftKey(form),JSON.stringify(serializeDraft(form)));const state=qs('[data-draft-state]',form);if(state){state.textContent=document.documentElement.lang==='hu'?'Nem mentett módosítások':'Unsaved changes';state.classList.add('unsaved');}}catch(_e){}},180);};form.addEventListener('input',save);form.addEventListener('change',save);}
function renderSupportMessages(root,messages){const list=qs('[data-support-messages]',root);if(!list)return;const current=Number(list.dataset.count||0);const signature=messages.map(m=>[m.id,m.content,m.discord_state].join(':')).join('|');if(root.dataset.messageSignature===signature)return;root.dataset.messageSignature=signature;list.replaceChildren();for(const message of messages){const article=document.createElement('article');article.className='card support-message';const kicker=document.createElement('div');kicker.className='section-kicker';kicker.textContent=message.internal?'INTERNAL NOTE':(message.source==='discord'?'NEXA SUPPORT':message.source==='system'?'SYSTEM':'YOU • WEB');const author=document.createElement('strong');author.textContent=message.author_name||'NEXA';const body=document.createElement('p');body.textContent=message.content||'';const time=document.createElement('div');time.className='muted';time.textContent=new Date(message.created_at).toLocaleString()+(message.discord_state==='failed'?' • Discord-küldésre vár':'');article.append(kicker,author,body,time);list.append(article);}list.dataset.count=String(messages.length);const last=list.lastElementChild;if(last)last.scrollIntoView({behavior:'smooth',block:'nearest'});}
function applyTicketState(root,ticket){const hu=document.documentElement.lang==='hu';const statusLabels=hu?{open:'nyitott',pending:'várakozik',closed:'lezárt'}:{open:'open',pending:'pending',closed:'closed'};const previous=root.dataset.ticketStatus||'';root.dataset.ticketStatus=ticket.status||previous;const status=qs('[data-support-status]',root);if(status)status.textContent=statusLabels[ticket.status]||ticket.status||'—';const assignee=qs('[data-support-assignee]',root);if(assignee)assignee.textContent=ticket.assigned_name||(hu?'Nincs kijelölve':'Unassigned');const revision=qs('[name="revision"]',root);if(revision&&ticket.revision)revision.value=ticket.revision;const priority=qs('[name="value"]',root);if(priority&&priority.tagName==='SELECT'&&document.activeElement!==priority)priority.value=ticket.priority;const stateSelect=qs('[name="status_value"]',root);if(stateSelect&&document.activeElement!==stateSelect)stateSelect.value=ticket.status;const human=qs('[data-support-human]',root);if(human)human.hidden=!ticket.ai_active||ticket.status==='closed';const composer=qs('[data-support-composer]',root);const closed=qs('[data-support-closed]',root);if(composer)composer.hidden=ticket.status==='closed';if(closed)closed.hidden=ticket.status!=='closed';if(previous&&ticket.status&&previous!==ticket.status){toast((hu?'Ticket állapot: ':'Ticket status: ')+(statusLabels[ticket.status]||ticket.status),'success',3400);}}
async function refreshSupport(root){
  const id=root.dataset.ticketId;if(!id||root.dataset.historyPage==='1'||document.hidden||root.dataset.syncBusy==='1'||Date.now()<Number(root.dataset.syncRetry||0))return;
  root.dataset.syncBusy='1';const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch('/api/support/'+encodeURIComponent(id),{headers:{Accept:'application/json'},cache:'no-store',signal:controller.signal});
    if(!response.ok)throw new Error(response.status===401?'session':'sync');const data=await response.json();
    if(Number(data.ticket?.revision||0)<Number(root.dataset.currentRevision||0))return;
    root.dataset.currentRevision=String(data.ticket?.revision||0);root.dataset.syncFailures='0';root.dataset.syncRetry='0';applyTicketState(root,data.ticket||{});
    const sync=qs('[data-live-sync]',root);if(sync){sync.textContent=(document.documentElement.lang==='hu'?'ÉLŐ':'LIVE')+' · '+new Date().toLocaleTimeString();sync.classList.add('is-live');}
    renderSupportMessages(root,data.messages||[]);
  }catch(error){
    const failures=Math.min(5,Number(root.dataset.syncFailures||0)+1);root.dataset.syncFailures=String(failures);root.dataset.syncRetry=String(Date.now()+Math.min(30000,1800*2**failures));
    const sync=qs('[data-live-sync]',root);if(sync){sync.textContent=error.message==='session'?'JELENTKEZZ BE ÚJRA':document.documentElement.lang==='hu'?'ÚJRACSATLAKOZÁS':'RECONNECTING';sync.classList.remove('is-live');}
  }finally{clearTimeout(timeout);root.dataset.syncBusy='0';}
}

function wireSidebar(){
  const toggle=qs('[data-sidebar-toggle]'), sidebar=qs('.sidebar');
  if(toggle&&sidebar){
    let backdrop=null;
    const close=(restoreFocus=false)=>{
      if(!sidebar.classList.contains('open'))return;
      sidebar.classList.remove('open');
      toggle.setAttribute('aria-expanded','false');
      backdrop?.remove();
      backdrop=null;
      if(restoreFocus)toggle.focus();
    };
    toggle.addEventListener('click',()=>{
      if(sidebar.classList.contains('open'))return close(true);
      sidebar.classList.add('open');
      toggle.setAttribute('aria-expanded','true');
      backdrop=document.createElement('div');
      backdrop.className='sidebar-backdrop';
      backdrop.addEventListener('click',()=>close(true));
      document.body.append(backdrop);
      qs('select, a',sidebar)?.focus();
    });
    document.addEventListener('keydown',event=>{if(event.key==='Escape')close(true);});
    matchMedia('(max-width:760px)').addEventListener('change',event=>{if(!event.matches)close();});
    qsa('.side-link',sidebar).forEach(link=>link.addEventListener('click',()=>close()));
  }
  qsa('[data-server-switch]').forEach(select=>select.addEventListener('change',()=>{if(select.value)location.href=select.value;}));
  const search=qs('[data-nav-search]');
  if(!search)return;
  search.addEventListener('input',()=>{
    const query=search.value.trim().toLowerCase();
    qsa('.side-link').forEach(link=>{
      const text=(link.dataset.navLabel||link.textContent||'').toLowerCase();
      link.style.display=!query||text.includes(query)?'flex':'none';
    });
  });
  document.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'&&search.getClientRects().length){
      event.preventDefault();
      search.focus();
      search.select();
    }
  });
}
function wireModuleStates(){const hu=document.documentElement.lang==='hu';const update=(input)=>{const label=input.closest('[data-module]'),state=label?.querySelector('[data-module-state]');if(!state)return;const active=input.checked;state.textContent=active?(hu?'Aktív':'Active'):(hu?'Inaktív':'Inactive');state.classList.toggle('is-active',active);state.classList.toggle('is-inactive',!active);};qsa('[data-module] input[type="checkbox"]').forEach(input=>{update(input);input.addEventListener('change',()=>update(input));});}
function billingError(form,message){let node=qs('.billing-client-error',form);if(!node){node=document.createElement('div');node.className='notice error billing-client-error';const button=qs('button[type="submit"]',form);if(button)button.before(node);else form.append(node);}node.textContent=message;node.scrollIntoView({behavior:'smooth',block:'nearest'});}
async function submitBillingForm(form,event){
  event.preventDefault();if(form.dataset.submitting==='1')return;
  const hu=document.documentElement.lang==='hu';const button=qs('button[type="submit"]',form);if(!button)return;
  const original=button.dataset.originalText||button.textContent;button.dataset.originalText=original;form.dataset.submitting='1';button.disabled=true;button.classList.add('is-loading');button.textContent=hu?'Kapcsolódás a Stripe-hoz…':'Connecting to Stripe…';qs('.billing-client-error',form)?.remove();
  toast(hu?'A biztonságos fizetési oldal előkészítése…':'Preparing secure checkout…','success',5000);
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),30000);
  try{
    const response=await fetch(form.action,{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},body:new URLSearchParams(new FormData(form)),signal:controller.signal});
    const data=await response.json().catch(()=>({}));if(!response.ok||!data.url)throw new Error(data.error||(hu?'A fizetési oldal nem indult el.':'Checkout could not be started.'));
    button.textContent=hu?'Stripe megnyitása…':'Opening Stripe…';window.location.assign(data.url);
  }catch(error){
    const message=error?.name==='AbortError'?(hu?'A Stripe válasza túl sokáig tartott. Próbáld újra, vagy nézd meg a fizetési diagnosztikát.':'Stripe took too long to respond. Try again or open payment diagnostics.'):String(error?.message||error);
    form.dataset.submitting='0';button.disabled=false;button.classList.remove('is-loading');button.textContent=original;billingError(form,message);toast(message,'warn',8000);
  }finally{clearTimeout(timeout);}
}
function wireServerCarousel(){
  const root=qs('[data-server-carousel]');
  if(!root)return;
  const slides=qsa('[data-server-slide]',root);
  if(slides.length<2)return;
  const controls=qs('[data-server-controls]',root);
  const viewport=qs('[data-server-slides]',root);
  const toggle=qs('[data-server-toggle]',root);
  const counter=qs('[data-server-count]',root);
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  let index=0,playing=!motion.matches,timer;
  const show=(next)=>{
    index=(next+slides.length)%slides.length;
    slides.forEach((slide,position)=>{slide.hidden=position!==index;});
    counter.textContent=(index+1)+' / '+slides.length;
  };
  const rotation=()=>{
    clearInterval(timer);
    viewport.setAttribute('aria-live',playing?'off':'polite');
    toggle.textContent=playing?toggle.dataset.pause:toggle.dataset.play;
    if(playing&&!document.hidden)timer=setInterval(()=>show(index+1),6500);
  };
  const pause=()=>{playing=false;rotation();};
  qs('[data-server-prev]',root).addEventListener('click',()=>{pause();show(index-1);});
  qs('[data-server-next]',root).addEventListener('click',()=>{pause();show(index+1);});
  toggle.addEventListener('click',()=>{playing=!playing;rotation();});
  root.addEventListener('focusin',(event)=>{if(event.target!==toggle)pause();});
  root.addEventListener('mouseenter',pause);
  document.addEventListener('visibilitychange',rotation);
  motion.addEventListener?.('change',()=>{if(motion.matches)pause();});
  controls.hidden=false;
  show(0);
  rotation();
}
function wireHomeDemo(){
  const demo=qs('[data-home-demo]');
  if(!demo)return;
  const buttons=qsa('[data-demo-index]',demo);
  const panels=qsa('[data-demo-panel]',demo);
  for(const [index,button] of buttons.entries()){
    button.addEventListener('click',()=>{
      buttons.forEach((item,position)=>item.setAttribute('aria-pressed',String(position===index)));
      panels.forEach((panel,position)=>{panel.hidden=position!==index;});
    });
  }
}
document.addEventListener('DOMContentLoaded',()=>{markNavigation();focusRequestedField();wireSidebar();wireHomeDemo();wireServerCarousel();wireModuleStates();wireBtkSearch();qsa('form[data-smart-settings]').forEach((form)=>{wireDraft(form);wireLevelRewards(form);form.addEventListener('submit',(event)=>{if(!validateSettings(form)){event.preventDefault();return;}const state=qs('[data-draft-state]',form);if(state){state.textContent=document.documentElement.lang==='hu'?'Mentés…':'Saving…';state.classList.remove('unsaved');}});});wireTicketPanelTypes();wireTicketDefaults();qsa('form[data-billing-form]').forEach((form)=>form.addEventListener('submit',(event)=>submitBillingForm(form,event)));if(new URLSearchParams(location.search).get('saved')==='1')toast(document.documentElement.lang==='hu'?'A beállítások sikeresen mentve.':'Settings saved successfully.','success');qsa('[data-live-support]').forEach((root)=>{refreshSupport(root);setInterval(()=>refreshSupport(root),1800);});});
window.addEventListener('hashchange',markNavigation);
})();`;
}

function redirect(response, location, cookie = null, status = 302) {
  const headers = { Location: location };
  if (cookie) headers['Set-Cookie'] = cookie;
  response.writeHead(status, baseHeaders(headers));
  response.end();
}

function sessionCookie(value, maxAge = Math.floor(SESSION_AGE_MS / 1000)) {
  const secure = rootUrl().startsWith('https://') ? '; Secure' : '';
  const signed = value ? `${value}.${crypto.createHmac('sha256', sessionSigningKey).update(value).digest('base64url')}` : '';
  return `nexabot_session=${encodeURIComponent(signed)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

const nonSettingsRedesign = `
/* NEXA 25.4 — workspace redesign. Keep the server configuration editor visually intact. */
body.nexa-v153:not(.nexa-settings-page){
  --nexa-violet:#8a63ff;--nexa-violet-soft:#b4a2ff;--nexa-mint:#9258d6;
  background:radial-gradient(820px 520px at 88% -12%,rgba(121,82,236,.14),transparent 70%),radial-gradient(780px 520px at -20% 80%,rgba(49,115,132,.09),transparent 70%),var(--bg)!important;
  background-attachment:fixed!important;color:var(--text)!important
}
body.nexa-v153:not(.nexa-settings-page) .topbar{height:72px;background:rgba(12,15,22,.91)!important;border-bottom:1px solid rgba(180,190,214,.09);box-shadow:0 8px 28px rgba(0,0,0,.18)}
body.nexa-v153:not(.nexa-settings-page) .topbar-inner{max-width:1920px;padding:0 clamp(16px,2.2vw,36px);gap:16px}
body.nexa-v153:not(.nexa-settings-page) .brand{font-size:18px;letter-spacing:-.55px}
body.nexa-v153:not(.nexa-settings-page) .brand-mark{background:linear-gradient(145deg,#a48aff,#704ce0)!important;color:#ffffff!important;border-radius:13px;box-shadow:0 6px 20px rgba(120,82,231,.24)}
body.nexa-v153:not(.nexa-settings-page) .brand-mark:after{border-color:rgba(255,255,255,.22)}
body.nexa-v153:not(.nexa-settings-page) .brand-text span{color:#b6a4ff}
body.nexa-v153:not(.nexa-settings-page) .live-pill{background:rgba(146,88,214,.07);border-color:rgba(146,88,214,.18);color:#bf9ce9;text-decoration:none}
body.nexa-v153:not(.nexa-settings-page) .navlinks{border:1px solid var(--line);border-radius:13px;background:rgba(20,24,34,.86);padding:4px}
body.nexa-v153:not(.nexa-settings-page) .navlinks a{border-radius:9px;padding:8px 11px;color:var(--muted)}
body.nexa-v153:not(.nexa-settings-page) .navlinks a:hover,body.nexa-v153:not(.nexa-settings-page) .navlinks a.active{background:rgba(138,99,255,.14);color:var(--text)}
body.nexa-v153:not(.nexa-settings-page) .navlinks a.active:after{height:2px;background:var(--nexa-violet);box-shadow:0 0 10px rgba(138,99,255,.4)}
body.nexa-v153:not(.nexa-settings-page) .app{grid-template-columns:252px minmax(0,1fr);min-height:calc(100vh - 72px)}
body.nexa-v153:not(.nexa-settings-page) .sidebar{top:72px;height:calc(100vh - 72px);padding:22px 15px;background:linear-gradient(180deg,rgba(15,18,27,.98),rgba(11,14,21,.98))!important;border-right:1px solid var(--line)}
body.nexa-v153:not(.nexa-settings-page) .side-label{margin:21px 0 7px;padding:5px 11px;color:#7e879b;font-size:9px;letter-spacing:1.35px}
body.nexa-v153:not(.nexa-settings-page) .side-link{min-height:42px;margin:3px 0;padding:9px 11px;border:1px solid transparent;border-radius:10px;color:#9ea8bb;transition:background .16s,border-color .16s,color .16s,transform .16s}
body.nexa-v153:not(.nexa-settings-page) .side-link:hover{background:rgba(255,255,255,.035);border-color:rgba(255,255,255,.07);color:#f2f3fb;transform:translateX(2px)}
body.nexa-v153:not(.nexa-settings-page) .side-link.active{background:linear-gradient(100deg,rgba(138,99,255,.2),rgba(138,99,255,.075));border-color:rgba(160,135,255,.2);box-shadow:inset 2px 0 #9c7bff;color:#ffffff}
body.nexa-v153:not(.nexa-settings-page) .side-link.active:before{display:none}
body.nexa-v153:not(.nexa-settings-page) .side-icon{width:25px;height:25px;border:1px solid rgba(255,255,255,.065);border-radius:8px;background:rgba(255,255,255,.035);color:#a897ec}
body.nexa-v153:not(.nexa-settings-page) .side-link.active .side-icon{background:rgba(138,99,255,.2);border-color:rgba(165,142,255,.2);color:#d4c7ff;box-shadow:none}
body.nexa-v153:not(.nexa-settings-page) .side-search,body.nexa-v153:not(.nexa-settings-page) .server-context{border:1px solid var(--line);border-radius:12px;background:rgba(255,255,255,.025);box-shadow:none}
body.nexa-v153:not(.nexa-settings-page) .server-context{background:linear-gradient(135deg,rgba(138,99,255,.10),rgba(255,255,255,.02))}
body.nexa-v153:not(.nexa-settings-page) .server-select{background:var(--panel)!important;border-color:var(--line)!important}
body.nexa-v153:not(.nexa-settings-page) .contextbar{top:72px;padding:10px 2px 14px;background:linear-gradient(180deg,var(--bg),color-mix(in srgb,var(--bg) 88%,transparent),transparent);color:#818ba0}
body.nexa-v153:not(.nexa-settings-page) main{max-width:1720px;padding:30px clamp(22px,3vw,48px) 100px}
body.nexa-v153:not(.nexa-settings-page) .public-main{max-width:1460px;padding-top:24px}
body.nexa-v153:not(.nexa-settings-page) .page-head{align-items:flex-end;gap:18px;padding:12px 0 24px;margin-bottom:22px;border-bottom:1px solid var(--line)}
body.nexa-v153:not(.nexa-settings-page) .page-head h1,body.nexa-v153:not(.nexa-settings-page) .hero h1{font-weight:780;letter-spacing:-1.25px;line-height:1.04}
body.nexa-v153:not(.nexa-settings-page) .page-head h1{font-size:clamp(30px,3vw,44px)}
body.nexa-v153:not(.nexa-settings-page) .section-kicker{color:#ad98ff;letter-spacing:1.25px}
body.nexa-v153:not(.nexa-settings-page) .hero{padding:74px 0 48px}
body.nexa-v153:not(.nexa-settings-page) .hero h1{max-width:1000px;font-size:clamp(44px,7vw,88px)}
body.nexa-v153:not(.nexa-settings-page) .eyebrow{background:rgba(138,99,255,.08);border-color:rgba(162,138,255,.22);color:#c6b8ff}
body.nexa-v153:not(.nexa-settings-page) .card{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:16px;background:linear-gradient(145deg,color-mix(in srgb,var(--card) 97%,#24243b),var(--card));box-shadow:0 9px 30px rgba(0,0,0,.12);transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}
body.nexa-v153:not(.nexa-settings-page) .card:before{background:linear-gradient(120deg,rgba(148,122,255,.035),transparent 55%);pointer-events:none}
body.nexa-v153:not(.nexa-settings-page) .card:hover{border-color:color-mix(in srgb,var(--primary) 42%,var(--line));box-shadow:0 14px 36px rgba(0,0,0,.18)}
body.nexa-v153:not(.nexa-settings-page) .section.card,body.nexa-v153:not(.nexa-settings-page) .card.section{padding:22px}
body.nexa-v153:not(.nexa-settings-page) .grid{gap:15px}
body.nexa-v153:not(.nexa-settings-page) .stats{gap:11px;margin:18px 0;background:transparent;border:0}
body.nexa-v153:not(.nexa-settings-page) .stat{position:relative;overflow:hidden;min-height:96px;padding:17px 18px;border:1px solid var(--line);border-radius:14px;background:linear-gradient(145deg,var(--card),color-mix(in srgb,var(--card) 80%,var(--panel)));box-shadow:0 8px 24px rgba(0,0,0,.10)}
body.nexa-v153:not(.nexa-settings-page) .stat:after{content:'';position:absolute;right:-23px;top:-34px;width:88px;height:88px;border:1px solid rgba(160,135,255,.12);border-radius:50%;box-shadow:0 0 0 12px rgba(160,135,255,.025),0 0 0 25px rgba(160,135,255,.018)}
body.nexa-v153:not(.nexa-settings-page) .stat-value{font-size:clamp(23px,2.2vw,32px);font-weight:770;letter-spacing:-.8px}
body.nexa-v153:not(.nexa-settings-page) .stat-label{color:#929bb0;font-size:9px;font-weight:800;letter-spacing:.8px}
body.nexa-v153:not(.nexa-settings-page) .btn{min-height:39px;border-radius:9px;background:linear-gradient(135deg,#9878ff,#704ce0)!important;border:1px solid #a38aff!important;color:#ffffff!important;box-shadow:0 6px 18px rgba(112,76,224,.17)!important;transition:filter .16s,transform .16s,box-shadow .16s}
body.nexa-v153:not(.nexa-settings-page) .btn:hover{filter:brightness(1.08);transform:translateY(-1px);box-shadow:0 9px 22px rgba(112,76,224,.22)!important}
body.nexa-v153:not(.nexa-settings-page) .btn.secondary,body.nexa-v153:not(.nexa-settings-page) .btn.green{background:var(--card2)!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important}
body.nexa-v153:not(.nexa-settings-page) .btn.danger{background:linear-gradient(135deg,#c64e66,#92334a)!important;border-color:#dc7386!important;color:#ffffff!important}
body.nexa-v153:not(.nexa-settings-page) input:not([type=checkbox]):not([type=radio]),body.nexa-v153:not(.nexa-settings-page) select,body.nexa-v153:not(.nexa-settings-page) textarea{border:1px solid var(--line)!important;border-radius:9px;background:color-mix(in srgb,var(--panel) 86%,black)!important;color:var(--text)!important;transition:border-color .15s,box-shadow .15s}
body.nexa-v153:not(.nexa-settings-page) input:focus,body.nexa-v153:not(.nexa-settings-page) select:focus,body.nexa-v153:not(.nexa-settings-page) textarea:focus{border-color:#9d80ff!important;box-shadow:0 0 0 3px rgba(138,99,255,.13)!important;outline:0}
body.nexa-v153:not(.nexa-settings-page) .badge{border:1px solid rgba(146,88,214,.22);border-radius:999px;background:rgba(146,88,214,.08);color:#b287e4}
body.nexa-v153:not(.nexa-settings-page) .badge.pro{border-color:rgba(138,99,255,.28);background:rgba(138,99,255,.11);color:#c2b0ff}
body.nexa-v153:not(.nexa-settings-page) .badge.ultimate{border-color:rgba(241,183,94,.28);background:rgba(241,183,94,.09);color:#efc47d}
body.nexa-v153:not(.nexa-settings-page) .notice{border-radius:12px;background:rgba(146,88,214,.075);border-color:rgba(146,88,214,.23);color:#c4a6ea}
body.nexa-v153:not(.nexa-settings-page) .notice.warn{background:rgba(231,176,76,.08);border-color:rgba(231,176,76,.24);color:#f2d49a}
body.nexa-v153:not(.nexa-settings-page) .notice.error{background:rgba(218,79,102,.09);border-color:rgba(218,79,102,.26);color:#f2b5c0}
body.nexa-v153:not(.nexa-settings-page) table{border-collapse:separate;border-spacing:0;width:100%}
body.nexa-v153:not(.nexa-settings-page) thead{background:rgba(255,255,255,.025)}
body.nexa-v153:not(.nexa-settings-page) th{color:#9da6ba;font-size:9px;letter-spacing:.7px;text-transform:uppercase}
body.nexa-v153:not(.nexa-settings-page) th,body.nexa-v153:not(.nexa-settings-page) td{border-color:var(--line);padding:11px 12px}
body.nexa-v153:not(.nexa-settings-page) tbody tr:hover{background:rgba(138,99,255,.045)}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server{display:grid;grid-template-columns:52px minmax(0,1fr);grid-template-rows:minmax(78px,auto) auto;align-items:start;gap:14px 13px;min-width:0;padding:17px}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server>img,body.nexa-v153:not(.nexa-settings-page) .dashboard-server>.server-icon{width:52px;height:52px;border-radius:14px;border:1px solid var(--line);object-fit:cover;background:var(--card2)}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server .server-body{min-width:0;padding-top:2px}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server h3{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 5px;font-size:14px}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server .server-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server .muted{font-size:10px;line-height:1.5}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server .actions{grid-column:1/-1;display:grid;grid-template-columns:1fr 1.2fr;gap:8px;margin-top:3px}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server .actions .btn{width:100%;min-height:38px;padding-inline:8px;font-size:10px}
body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
body.nexa-v153:not(.nexa-settings-page) .desktop-owner-nav{display:flex;position:sticky;top:82px;z-index:5;gap:5px;overflow:auto;margin:4px 0 20px;padding:5px;border:1px solid var(--line);border-radius:12px;background:color-mix(in srgb,var(--panel) 93%,transparent);backdrop-filter:blur(14px)}
body.nexa-v153:not(.nexa-settings-page) .desktop-owner-nav a{padding:8px 11px;border-radius:8px;color:var(--muted);font-size:11px;font-weight:750;text-decoration:none;white-space:nowrap}
body.nexa-v153:not(.nexa-settings-page) .desktop-owner-nav a:hover{background:rgba(138,99,255,.12);color:var(--text)}
body.nexa-v153:not(.nexa-settings-page) .owner-server-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}
body.nexa-v153:not(.nexa-settings-page) .owner-server{padding:19px}
body.nexa-v153:not(.nexa-settings-page) .owner-server-metrics{gap:6px;background:transparent;border:0}
body.nexa-v153:not(.nexa-settings-page) .owner-server-metric{border:1px solid var(--line);border-radius:10px;background:rgba(255,255,255,.025)}
body.nexa-v153:not(.nexa-settings-page) .owner-server-metric strong{font-size:15px}
body.nexa-v153:not(.nexa-settings-page) .owner-server-metric span{font-size:8px}
body.nexa-v153:not(.nexa-settings-page) .profile-menu summary{border-color:var(--line);background:rgba(255,255,255,.025)}
body.nexa-v153:not(.nexa-settings-page) .profile-popover{border-color:var(--line);background:var(--panel);box-shadow:0 24px 64px rgba(0,0,0,.44)}
body.nexa-v153:not(.nexa-settings-page) .billing-steps>div{border-color:var(--line);border-radius:12px;background:var(--panel)}
body.nexa-v153:not(.nexa-settings-page) .billing-steps>div.active{border-color:rgba(138,99,255,.36);background:rgba(138,99,255,.08)}
body.nexa-v153:not(.nexa-settings-page) .n5-tabs{gap:6px;padding:5px;border:1px solid var(--line);border-radius:12px;background:rgba(255,255,255,.02)}
body.nexa-v153:not(.nexa-settings-page) .n5-tabs a{padding:8px 11px;border-color:transparent;border-radius:8px;font-size:10px}
body.nexa-v153:not(.nexa-settings-page) .n5-tabs a[aria-current=page]{background:rgba(138,99,255,.16);border-color:rgba(168,144,255,.24);color:var(--text)}
body.nexa-v153:not(.nexa-settings-page) .n5-hero{margin:12px 0 20px}
body.nexa-v153:not(.nexa-settings-page) .n5-widget,body.nexa-v153:not(.nexa-settings-page) .n5-card{border-color:var(--line);border-radius:14px;background:linear-gradient(145deg,var(--card),color-mix(in srgb,var(--card) 86%,#24243b));box-shadow:0 9px 28px rgba(0,0,0,.13)}
body.nexa-v153:not(.nexa-settings-page) .n5-widget-heading{border-color:var(--line)}
body.nexa-v153:not(.nexa-settings-page) .n5-widget-grip{border:1px solid var(--line);border-radius:7px;background:rgba(255,255,255,.035);color:#aa98f2}
body.nexa-v153:not(.nexa-settings-page) .n5-widget-kpi{border-color:var(--line);border-radius:13px;background:linear-gradient(145deg,var(--card),var(--panel))}
body.nexa-v153:not(.nexa-settings-page) .n5-widget-kpi:hover{border-color:rgba(163,138,255,.45);transform:translateY(-2px)}
body.nexa-v153:not(.nexa-settings-page) .n5-dashboard-toolbar{border-color:var(--line);border-radius:15px;background:linear-gradient(125deg,rgba(138,99,255,.10),rgba(255,255,255,.015) 58%,rgba(146,88,214,.035))}
body.nexa-v153:not(.nexa-settings-page) .n5-workspace-links a{border-color:var(--line);border-radius:8px;background:rgba(255,255,255,.03)}
body.nexa-v153:not(.nexa-settings-page) .n5-status-chip{border-radius:999px}
body.nexa-v153:not(.nexa-settings-page) .n5-layout-panel{border-color:var(--line);border-radius:12px;background:var(--panel)}
body.nexa-v153:not(.nexa-settings-page) .n5-case-person{border-bottom-color:var(--line)}
body.nexa-v153:not(.nexa-settings-page) #n5-palette{border:1px solid var(--line);background:var(--panel);box-shadow:0 32px 100px rgba(0,0,0,.5)}
body.nexa-v153:not(.nexa-settings-page) .footer-note{color:#8b95a9}
@keyframes nexaWorkspaceIn{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:none}}
body.nexa-v153:not(.nexa-settings-page) .app main>*:not(.contextbar){animation:nexaWorkspaceIn .28s ease-out both}
body.nexa-v153:not(.nexa-settings-page) .app main>*:not(.contextbar):nth-child(n+5){animation-delay:.035s}
@media(max-width:1380px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:1080px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(2,minmax(0,1fr))}body.nexa-v153:not(.nexa-settings-page) main{padding-inline:24px}}
@media(max-width:760px){body.nexa-v153:not(.nexa-settings-page) .app{grid-template-columns:minmax(0,1fr)}body.nexa-v153:not(.nexa-settings-page) main{padding:22px 17px 80px}body.nexa-v153:not(.nexa-settings-page) .public-main{padding-inline:18px}body.nexa-v153:not(.nexa-settings-page) .page-head{align-items:flex-start;flex-direction:column}body.nexa-v153:not(.nexa-settings-page) .page-head>.actions,body.nexa-v153:not(.nexa-settings-page) .page-head>.btn{width:100%}body.nexa-v153:not(.nexa-settings-page) .stats{grid-template-columns:repeat(2,minmax(0,1fr))}body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:1fr}body.nexa-v153:not(.nexa-settings-page) .owner-server-grid{grid-template-columns:1fr}body.nexa-v153:not(.nexa-settings-page) .desktop-owner-nav{top:74px}body.nexa-v153:not(.nexa-settings-page) .hero{padding:54px 0 34px}body.nexa-v153:not(.nexa-settings-page) .hero h1{font-size:clamp(42px,12vw,66px)}body.nexa-v153:not(.nexa-settings-page) .n5-hero{align-items:flex-start;flex-direction:column}body.nexa-v153:not(.nexa-settings-page) .billing-grid{grid-template-columns:minmax(0,1fr)}body.nexa-v153:not(.nexa-settings-page) .billing-grid>section:first-child{position:static}}
@media(max-width:420px){body.nexa-v153:not(.nexa-settings-page) .stats{gap:8px}body.nexa-v153:not(.nexa-settings-page) .stat{min-height:82px;padding:12px}body.nexa-v153:not(.nexa-settings-page) .stat-value{font-size:22px}body.nexa-v153:not(.nexa-settings-page) .card.section,body.nexa-v153:not(.nexa-settings-page) .section.card{padding:17px}}
@media(prefers-reduced-motion:reduce){body.nexa-v153:not(.nexa-settings-page) *,body.nexa-v153:not(.nexa-settings-page) *:before,body.nexa-v153:not(.nexa-settings-page) *:after{animation-duration:.01ms!important;animation-iteration-count:1!important;scroll-behavior:auto!important;transition-duration:.01ms!important}}

/* Supplied NEXA four-view reference: green operations palette. Server settings are intentionally excluded. */
body.nexa-v153:not(.nexa-settings-page){--bg:#0b0811;--panel:#100d19;--card:#151222;--card2:#19172b;--line:#2e2943;--text:#edeef5;--muted:#9d9caf;--primary:#7468c9;--accent:#8370d7;--cyan:#978bd9;background:radial-gradient(900px 560px at 84% -18%,rgba(56,51,114,.20),transparent 72%),linear-gradient(150deg,#0b0811,#0d0b17 55%,#0b0811)!important;color:var(--text)!important}
body.nexa-v153:not(.nexa-settings-page) .topbar{background:rgba(9,7,16,.94)!important;border-bottom-color:#29263e!important;box-shadow:0 7px 24px rgba(0,0,0,.2)!important}
body.nexa-v153:not(.nexa-settings-page) .brand-mark{background:linear-gradient(145deg,#908bd6,#5b55ae)!important;color:#070713!important;box-shadow:0 5px 18px rgba(76,71,168,.2)!important} body.nexa-v153:not(.nexa-settings-page) .brand-text span{color:#8883d9!important}
body.nexa-v153:not(.nexa-settings-page) .live-pill{background:#141023!important;border-color:#363159!important;color:#a6a6d6!important}
body.nexa-v153:not(.nexa-settings-page) .navlinks{background:#0f0c19!important;border-color:#2e2942!important} body.nexa-v153:not(.nexa-settings-page) .navlinks a:hover,body.nexa-v153:not(.nexa-settings-page) .navlinks a.active{background:#1b1733!important;color:#eaeaf7!important} body.nexa-v153:not(.nexa-settings-page) .navlinks a.active:after{background:#726dcd!important;box-shadow:none!important}
body.nexa-v153:not(.nexa-settings-page) .sidebar{background:linear-gradient(180deg,#0e0c18,#0a0811)!important;border-color:#26253c!important} body.nexa-v153:not(.nexa-settings-page) .side-link{color:#9d9caf!important}
body.nexa-v153:not(.nexa-settings-page) .side-link:hover{background:#151426!important;border-color:#2e2d49!important;color:#edeef6!important} body.nexa-v153:not(.nexa-settings-page) .side-link.active{background:linear-gradient(90deg,#1d193b,#151327)!important;border-color:#363756!important;box-shadow:inset 3px 0 #7a72d3!important;color:#f4f4fb!important}
body.nexa-v153:not(.nexa-settings-page) .side-icon{background:#151426!important;border-color:#2e2942!important;color:#918fcb!important} body.nexa-v153:not(.nexa-settings-page) .side-link.active .side-icon{background:#222041!important;border-color:#3a3b65!important;color:#b9baec!important}
body.nexa-v153:not(.nexa-settings-page) .contextbar{color:#8585a0!important} body.nexa-v153:not(.nexa-settings-page) .contextbar strong{color:#dcddeb!important} body.nexa-v153:not(.nexa-settings-page) .section-kicker,body.nexa-v153:not(.nexa-settings-page) .eyebrow,body.nexa-v153:not(.nexa-settings-page) .n5-eyebrow{color:#8f8ed5!important}
body.nexa-v153:not(.nexa-settings-page) .card,body.nexa-v153:not(.nexa-settings-page) .section,body.nexa-v153:not(.nexa-settings-page) .panel,body.nexa-v153:not(.nexa-settings-page) .owner-server,body.nexa-v153:not(.nexa-settings-page) .n5-widget,body.nexa-v153:not(.nexa-settings-page) .n5-card{background:linear-gradient(145deg,#151324,#100e1b)!important;border-color:#2e2943!important;color:var(--text)!important;box-shadow:0 12px 32px rgba(0,0,0,.18)!important}
body.nexa-v153:not(.nexa-settings-page) .card:hover,body.nexa-v153:not(.nexa-settings-page) .owner-server:hover{border-color:#464876!important;box-shadow:0 16px 38px rgba(0,0,0,.24)!important}
body.nexa-v153:not(.nexa-settings-page) .stat,body.nexa-v153:not(.nexa-settings-page) .owner-server-metric,body.nexa-v153:not(.nexa-settings-page) .n5-widget-kpi{background:linear-gradient(145deg,#171528,#131020)!important;border-color:#2f2d49!important}
body.nexa-v153:not(.nexa-settings-page) .stat:after{border-color:#7874c928!important;box-shadow:0 0 0 12px #7874c90a,0 0 0 25px #7874c908!important}
body.nexa-v153:not(.nexa-settings-page) .btn:not(.secondary):not(.danger):not(.red),body.nexa-v153:not(.nexa-settings-page) .button.primary{background:linear-gradient(135deg,#7b78d4,#5c55b5)!important;border-color:#8985df!important;color:#090814!important;box-shadow:0 6px 18px rgba(71,68,160,.16)!important}
body.nexa-v153:not(.nexa-settings-page) .btn.secondary,body.nexa-v153:not(.nexa-settings-page) .button.secondary{background:#151425!important;border-color:#363651!important;color:#dcddeb!important;box-shadow:none!important} body.nexa-v153:not(.nexa-settings-page) .btn.green{background:linear-gradient(135deg,#6f6bc5,#4b459b)!important;border-color:#8583d5!important;color:#070713!important}
body.nexa-v153:not(.nexa-settings-page) .badge{background:#13102a!important;border-color:#353268!important;color:#9696df!important} body.nexa-v153:not(.nexa-settings-page) .badge.pro{background:#181829!important;border-color:#464a63!important;color:#c5cadf!important} body.nexa-v153:not(.nexa-settings-page) .badge.ultimate{background:#2a2115!important;border-color:#6c5330!important;color:#edc788!important}
body.nexa-v153:not(.nexa-settings-page) .notice{background:#131025!important;border-color:#33315f!important;color:#b9bce2!important} body.nexa-v153:not(.nexa-settings-page) .notice.warn{background:#271f12!important;border-color:#69522e!important;color:#edd39a!important}
body.nexa-v153:not(.nexa-settings-page) input:not([type=checkbox]):not([type=radio]),body.nexa-v153:not(.nexa-settings-page) select,body.nexa-v153:not(.nexa-settings-page) textarea{background:#0a0914!important;border-color:#323048!important;color:#edeef5!important} body.nexa-v153:not(.nexa-settings-page) input:focus,body.nexa-v153:not(.nexa-settings-page) select:focus,body.nexa-v153:not(.nexa-settings-page) textarea:focus{border-color:#7673c7!important;box-shadow:0 0 0 3px #6865c722!important}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server{grid-template-columns:48px minmax(0,1fr);min-height:158px;padding:16px!important;border-radius:12px!important} body.nexa-v153:not(.nexa-settings-page) .dashboard-server>img,body.nexa-v153:not(.nexa-settings-page) .dashboard-server>.server-icon{width:48px;height:48px;border-radius:11px!important;border-color:#393557!important}
body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(4,minmax(0,1fr));gap:12px!important} body.nexa-v153:not(.nexa-settings-page) .dashboard-server .actions{display:grid;grid-template-columns:1fr 1.15fr;gap:7px;margin-top:4px} body.nexa-v153:not(.nexa-settings-page) .dashboard-server .actions .btn{font-size:10px!important}
body.nexa-v153:not(.nexa-settings-page) .n5-widget-grip{background:#1b1930!important;border-color:#373557!important;color:#a2a7d7!important} body.nexa-v153:not(.nexa-settings-page) .n5-status-chip{background:#151426!important;border-color:#363554!important;color:#c3c4d8!important} body.nexa-v153:not(.nexa-settings-page) .n5-status-chip.is-active{background:#181533!important;border-color:#3c3c79!important;color:#a4a8e0!important}
body.nexa-v153:not(.nexa-settings-page) .n5-ticket-id,body.nexa-v153:not(.nexa-settings-page) .n5-widget-footer-link{color:#9295d8!important}
body.nexa-v153:not(.nexa-settings-page) .server-network-filter{display:grid;grid-template-columns:minmax(260px,1fr) minmax(180px,240px) auto;gap:9px;margin:0 0 8px;padding:11px;border:1px solid #2e2943;border-radius:11px;background:#100d19}
body.nexa-v153:not(.nexa-settings-page) .server-network-search{display:flex;align-items:center;gap:9px;margin:0;padding:0 11px;border:1px solid #323048;border-radius:8px;background:#0a0914;color:#9595b9}
body.nexa-v153:not(.nexa-settings-page) .server-network-search input{width:100%;min-width:0;border:0!important;background:transparent!important;box-shadow:none!important}
body.nexa-v153:not(.nexa-settings-page) .server-network-result{margin:0 0 12px;color:#8f90a6;font-size:10px}
@media(max-width:760px){body.nexa-v153:not(.nexa-settings-page) .server-network-filter{grid-template-columns:1fr}body.nexa-v153:not(.nexa-settings-page) .server-network-filter .btn{width:100%}}
@media(max-width:1380px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:1050px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:1fr}}
body.nexa-v153:not(.nexa-settings-page) .locale-switch a.active{background:#1c1b38!important;border-color:#3c3e69!important;color:#c9ccef!important}
body.nexa-v153:not(.nexa-settings-page) .live-dot{background:#7a72d3!important;box-shadow:0 0 10px #7a72d355!important}
body.nexa-v153:not(.nexa-settings-page) .live-pill::before{background:#7a72d3!important;box-shadow:0 0 10px #7a72d355!important}
body.nexa-v153:not(.nexa-settings-page) .n5-kpi-icon{background:#1b1930!important;border-color:#373557!important;color:#a8addd!important}
body.nexa-v153:not(.nexa-settings-page) .n5-case-avatar{background:#1b1930!important;border-color:#414363!important;color:#c5c9e6!important}
body.nexa-v153:not(.nexa-settings-page) .n5-widget.is-drop-target{border-color:#7a79c9!important;box-shadow:0 0 0 2px #696dc92a!important}
body.nexa-v153:not(.nexa-settings-page) .n5-widget[draggable=true]{cursor:grab}
@media(prefers-reduced-motion:no-preference){body.nexa-v153:not(.nexa-settings-page) .card,body.nexa-v153:not(.nexa-settings-page) .stat,body.nexa-v153:not(.nexa-settings-page) .dashboard-server{transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}body.nexa-v153:not(.nexa-settings-page) .dashboard-server:hover{transform:translateY(-2px)}}

/* 25.7 workspace rebuild: dedicated authenticated shell, navigation rail and page canvas. */
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page){--bg:#0b0812!important;--panel:#100e1a!important;--card:#151323!important;--card2:#1c1b30!important;--line:#2d2b44!important;--text:#edeef5!important;--muted:#9d9caf!important;--primary:#7468c9!important;--accent:#8370d7!important;--cyan:#978bd9!important;background:radial-gradient(920px 500px at 72% -18%,rgba(66,62,138,.20),transparent 70%),#0b0812!important;color:var(--text)!important}
html[data-n5-theme=dark] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page){--bg:#0b0812!important;--panel:#100e1a!important;--card:#151323!important;--card2:#1c1b30!important;--line:#2d2b44!important;--text:#edeef5!important;--muted:#9d9caf!important;--primary:#7468c9!important;--accent:#8370d7!important;--cyan:#978bd9!important}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page){--bg:#f1f2f6!important;--panel:#f9f9fc!important;--card:#ffffff!important;--card2:#edeef5!important;--line:#d3d4e1!important;--text:#171725!important;--muted:#616174!important;--primary:#32287b!important;--accent:#3b318c!important;--cyan:#4e438a!important;background:linear-gradient(145deg,#eeeff5,#f8f9fa)!important;color:var(--text)!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar{position:sticky;top:0;height:70px;background:#0b0915!important;border-bottom:1px solid #28263e!important;box-shadow:0 10px 28px #0002!important;backdrop-filter:blur(18px)}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar{background:#fbfcfd!important;border-color:#d7d9e2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar-inner{gap:15px;padding:0 24px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context{display:grid;gap:2px;min-width:170px;padding-left:5px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context span{color:#8889a6;font-size:9px;font-weight:850;letter-spacing:1.3px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context strong{max-width:260px;overflow:hidden;color:#e5e6f1;font-size:12px;text-overflow:ellipsis;white-space:nowrap}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context strong{color:#232137}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .brand-mark{background:linear-gradient(145deg,#8684d3,#534eab)!important;color:#090815!important;box-shadow:0 6px 18px #504aaa29!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .brand-text span{color:#8582d8!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .live-pill{margin-left:auto;border-color:#353553!important;background:#131223!important;color:#bbbed9!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .live-pill::before{background:#8370d7!important;box-shadow:0 0 10px #8370d755!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .navlinks{display:none!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .locale-switch a.active{background:#1f1c3b!important;border-color:#4a4e73!important;color:#d7daf0!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-app{display:grid;grid-template-columns:258px minmax(0,1fr);align-items:stretch;min-height:calc(100vh - 70px);max-width:100%;overflow:clip}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{position:sticky;top:70px;display:flex;flex-direction:column;min-width:0;width:258px;height:calc(100vh - 70px);padding:17px 13px 13px;background:#0d0b17!important;border-right:1px solid #27263d!important;overflow:auto}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{background:#f8f9fb!important;border-color:#d7d9e2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head{display:flex;align-items:center;gap:11px;margin:0 2px 16px;padding:10px;border:1px solid #2c2943;border-radius:12px;background:linear-gradient(145deg,#151426,#0f0e1a)}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-mark{display:grid;place-items:center;width:36px;height:36px;flex:0 0 36px;border:1px solid #4f5080;border-radius:10px;background:#252446;color:#c4caeb;font-size:17px;font-weight:900}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head>div{display:grid;min-width:0;gap:3px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head strong{overflow:hidden;color:#e1e2ee;font-size:11px;text-overflow:ellipsis;white-space:nowrap}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head small{overflow:hidden;color:#8485a2;font-size:8px;font-weight:800;letter-spacing:1px;text-overflow:ellipsis;white-space:nowrap}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-nav{min-height:0;overflow:auto;scrollbar-width:thin}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-foot{display:flex;align-items:center;gap:8px;margin-top:auto;padding:13px 8px 2px;border-top:1px solid #27263d;color:#8888a3;font-size:9px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-online-indicator{width:7px;height:7px;border-radius:50%;background:#6f69ce;box-shadow:0 0 9px #6f69ce70}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-label{margin-top:14px;padding:6px 9px;color:#727390!important;font-size:9px;letter-spacing:1.25px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-link{display:flex;gap:10px;margin:2px 0;padding:9px 10px;border:1px solid transparent;border-radius:8px;color:#9d9fb1!important;font-size:11px;font-weight:650}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-link:hover,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-link.active{border-color:#2e2e4c!important;background:#1b1933!important;box-shadow:inset 3px 0 #7a72d3!important;color:#eff0f8!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .side-icon{width:24px;height:24px;border-radius:7px;background:#17172a!important;color:#9da0d6!important;font-size:12px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar .footer-note{display:none}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-main{width:100%;min-width:0;max-width:none;margin:0;padding:30px clamp(18px,3vw,46px) 72px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;max-width:1480px;margin:0 auto 23px;padding:0 0 21px;border-bottom:1px solid #2e2942}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-overline{color:#8286bd;font-size:9px;font-weight:850;letter-spacing:1.8px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading h1{margin:7px 0 4px;color:#eeeff6;font-size:clamp(27px,3vw,38px);font-weight:780;letter-spacing:-1.2px;line-height:1.1}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading p{margin:0;color:#9798aa;font-size:12px}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading h1{color:#1c1c30}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status{display:flex;align-items:center;gap:8px;padding:8px 11px;border:1px solid #343155;border-radius:8px;background:#131023;color:#bcbfe0;font-size:10px;font-weight:750;text-decoration:none;white-space:nowrap}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status i{width:7px;height:7px;border-radius:50%;background:#716dce;box-shadow:0 0 8px #716dce70}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status span{margin-left:3px;color:#9092b5}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content{display:grid;gap:18px;width:100%;max-width:1480px;min-width:0;margin:0 auto}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content>.page-head:first-child{display:none!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content>*{min-width:0}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin:0}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat{min-height:96px;padding:15px;border:1px solid #2f2d49!important;border-radius:12px!important;background:linear-gradient(155deg,#18172a,#131020)!important;box-shadow:0 8px 24px #0002!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat-value{font-size:25px;letter-spacing:-.6px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat-label{margin-top:8px;color:#9192a9!important;font-size:9px;font-weight:780;letter-spacing:.65px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .card,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .section{border:1px solid #2d2b44!important;border-radius:13px!important;background:linear-gradient(155deg,#151425,#0f0e1a)!important;box-shadow:0 10px 28px #0002!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .card.section,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .section.card{padding:20px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content h2{color:#e8e8f2;font-size:18px;letter-spacing:-.3px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content h3{color:#dcddeb;font-size:14px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .muted{color:#999aab!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav{position:sticky;top:82px;z-index:10;display:flex;gap:4px;max-width:100%;margin:0;padding:6px;border:1px solid #2c2943;border-radius:11px;background:#0f0d1a;overflow-x:auto;scrollbar-width:thin}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav a{flex:0 0 auto;padding:8px 12px;border-radius:7px;color:#9b9eb2;font-size:10px;font-weight:750;text-decoration:none}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav a:hover{background:#1a1833;color:#e8e9f4}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-server-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:14px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-server{display:grid;min-width:0;padding:18px!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-server-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search{grid-template-columns:minmax(180px,1fr) auto auto auto;gap:9px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search input,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content input:not([type=checkbox]):not([type=radio]),body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content select,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content textarea{min-width:0;border:1px solid #353551!important;border-radius:8px!important;background:#0c0b17!important;color:#edeef5!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .record-list,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .table-wrap,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content [style*="overflow:auto"]{max-width:100%;overflow:auto}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content table{width:100%;min-width:650px;border-collapse:separate;border-spacing:0;border:1px solid #2d2c46;border-radius:10px;overflow:hidden}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content th{background:#171728!important;color:#a9acc0!important;font-size:9px;letter-spacing:.5px;text-transform:uppercase}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content td{border-bottom:1px solid #27263d;color:#d9dbe7}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .btn:not(.secondary):not(.danger):not(.red){background:linear-gradient(135deg,#7977cf,#534eaa)!important;border-color:#8383d9!important;color:#080714!important;box-shadow:0 6px 18px #534eaa21!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .btn.secondary{border-color:#353650!important;background:#181729!important;color:#d6d8e8!important;box-shadow:none!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice{border-radius:10px;background:#131126!important;border-color:#35375c!important;color:#c3c6df!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice.warn{background:#2c2516!important;border-color:#77603a!important;color:#f0d9a2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice.error{background:#2b1b1c!important;border-color:#754144!important;color:#f2c4c3!important}
@media(max-width:980px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-app{grid-template-columns:220px minmax(0,1fr)}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{width:220px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-main{padding-inline:22px}}
@media(max-width:760px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar-inner{gap:9px;padding:0 13px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context{display:none}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-app{grid-template-columns:minmax(0,1fr);overflow:visible}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{position:fixed;z-index:40;top:70px;left:0;bottom:0;width:min(310px,86vw);height:auto;transform:translateX(-105%);transition:transform .2s ease;box-shadow:20px 0 45px #0005}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar.open{transform:translateX(0)}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-main{padding:23px 15px 56px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading{align-items:flex-start;flex-direction:column;margin-bottom:16px;padding-bottom:16px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status{align-self:flex-start}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search{grid-template-columns:1fr 1fr}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search input{grid-column:1/-1}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stats{grid-template-columns:repeat(2,minmax(0,1fr))}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .locale-switch{display:none}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .profile-summary{display:none}}
@media(max-width:420px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat{min-height:82px;padding:11px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat-value{font-size:21px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav a{padding:7px 9px}}

body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-page{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;max-width:1320px;margin:0 auto}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;min-height:185px;padding:30px 34px;border:1px solid #313154;border-radius:18px;background:radial-gradient(700px 240px at 86% -20%,#393b7280,transparent 70%),linear-gradient(120deg,#141428,#0d0c19 74%);box-shadow:0 18px 50px #0002}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero .section-kicker{font-size:9px;letter-spacing:2px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero h1{margin:12px 0 5px;font-size:clamp(28px,4vw,44px);letter-spacing:-1.5px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero p{max-width:560px;margin:0;color:#a3a5b7;font-size:13px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:7px;padding:8px;border:1px solid #2c2943;border-radius:13px;background:#0d0b17}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a{display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 10px;border:1px solid transparent;border-radius:8px;color:#9d9caf;font-size:10px;font-weight:750;text-decoration:none;white-space:nowrap}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a span{color:#6e708d;font-size:8px;font-weight:900}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a:hover,body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a.active{border-color:#35375b;background:#1a1833;color:#edeef7}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a.active span{color:#8d8fd5}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-panel{display:grid;gap:16px;min-width:0;animation:nexaWorkspaceIn .24s ease-out both}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-panel>.section,body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-panel>.card{margin:0!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(280px,.9fr);gap:16px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-lead{display:grid;align-content:center;justify-items:start;min-height:250px;padding:28px;border:1px solid #343156;border-radius:15px;background:linear-gradient(135deg,#181835,#111020 76%);box-shadow:0 14px 36px #0002}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-lead strong{margin:16px 0 0;font-size:clamp(22px,3vw,34px);letter-spacing:-.8px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-lead p{margin:8px 0 22px;color:#a6a9b9;font-size:12px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list{display:grid;gap:9px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list a{display:grid;align-content:center;gap:7px;padding:15px 18px;border:1px solid #2d2c49;border-radius:12px;background:linear-gradient(145deg,#151425,#0f0e19);text-decoration:none}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list a:hover{border-color:#52567b;transform:translateY(-1px)}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list span{color:#8689a3;font-size:8px;font-weight:850;letter-spacing:1px;text-transform:uppercase}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list b{color:#e3e5ee;font-size:12px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-welcome{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;max-width:1400px;margin:0 auto 18px;padding:30px 34px;border:1px solid #313154;border-radius:17px;background:radial-gradient(700px 250px at 82% -30%,#37376f78,transparent 70%),linear-gradient(120deg,#161429,#0d0b17 76%)}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-welcome h2{margin:11px 0 4px;font-size:clamp(27px,4vw,42px);letter-spacing:-1.2px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-welcome p{margin:0;color:#9fa0b5;font-size:12px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;max-width:1400px;margin:0 auto 18px;overflow:hidden;border:1px solid #2c2943;border-radius:12px;background:#2c2943}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics>div{display:grid;gap:9px;min-height:92px;align-content:center;padding:15px 19px;background:#0f0e1b}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics>div>span{color:#888ba2;font-size:8px;font-weight:850;letter-spacing:1px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics strong{color:#eaebf4;font-size:23px;letter-spacing:-.7px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics strong small{color:#82849b;font-size:12px;font-weight:600}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics .network-live{display:flex;align-items:center;gap:8px;font-size:12px;letter-spacing:.4px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-live i{width:7px;height:7px;border-radius:50%;background:#8370d7;box-shadow:0 0 10px #8370d755}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory{display:grid;grid-template-columns:minmax(210px,260px) minmax(0,1fr);gap:17px;max-width:1400px;margin:0 auto}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail{align-self:start;display:grid;gap:10px;padding:20px;border:1px solid #2c2943;border-radius:13px;background:#0f0e1a}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail h3,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-results-head h3{margin:0;color:#e8e8f2;font-size:16px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail>p{margin:0;color:#9191a7;font-size:10px;line-height:1.55}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail .server-network-filter{display:grid;grid-template-columns:1fr;gap:8px;margin:5px 0 3px;padding:0;border:0;background:transparent}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail .server-network-search{min-width:0}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail .server-network-search input{border:0!important;background:transparent!important;box-shadow:none!important;padding-inline:0!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-rail-note{display:grid;gap:4px;margin-top:5px;padding:11px;border:1px solid #2d2c49;border-radius:8px;background:#141224}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-rail-note b{color:#cccfe3;font-size:9px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-rail-note span{color:#8f8fa5;font-size:9px;line-height:1.45}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results{min-width:0;padding:17px;border:1px solid #2c2943;border-radius:13px;background:#0d0b17}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-results-head{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;margin-bottom:15px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-results-head>div{display:grid;gap:6px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-results-head .server-network-result{padding:6px 9px;border:1px solid #2b2a47;border-radius:999px;background:#141224;color:#9b9eb2;font-size:9px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,290px),1fr));gap:11px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:11px;padding:15px!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server>.server-icon,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server>img{grid-row:1;grid-column:1}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .server-body{grid-row:1;grid-column:2;min-width:0}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-id-meta{grid-row:2;grid-column:2;margin:-5px 0 7px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-id-chip{display:block;width:max-content;max-width:100%;overflow:hidden;color:#8f93aa;font-size:9px;font-weight:550;line-height:1.35;text-overflow:ellipsis;white-space:nowrap;letter-spacing:.1px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .server-health{grid-row:3;grid-column:2}
@media(max-width:620px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .server-id-meta{grid-row:2}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .server-health{grid-row:3}}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server>.actions{grid-column:1/-1;display:flex;justify-content:space-between;margin-top:5px;padding-top:11px;border-top:1px solid #27263d}
@media(max-width:850px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory{grid-template-columns:minmax(0,1fr)}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail{grid-template-columns:1fr 1fr;align-items:center}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail>.section-kicker,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail h3,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail>p{grid-column:1/-1}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail .server-network-filter{grid-column:1/-1;grid-template-columns:minmax(0,1fr) auto auto}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-rail-note{grid-column:1/-1}}
@media(max-width:620px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-welcome{align-items:flex-start;flex-direction:column;padding:23px 20px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics>div{min-height:77px;padding:12px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail{grid-template-columns:minmax(0,1fr)}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail .server-network-filter{grid-template-columns:minmax(0,1fr) auto}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail .server-network-filter .server-network-search{grid-column:1/-1}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-results-head{align-items:flex-start;flex-direction:column}}
@media(max-width:980px){body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:760px){body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero{align-items:flex-start;flex-direction:column;min-height:0;padding:23px 20px}body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a{white-space:normal}body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-grid{grid-template-columns:minmax(0,1fr)}body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-lead{min-height:210px;padding:22px}}

`;

const PARTNER_DISCORD_URL = 'https://discord.gg/vpuU3br9wM';

function layout(title, content, session = null, branding = null, language = null, activePage = '', currentRoute = null) {
  const user = session?.user;
  const networkOwnerPage = currentRoute === '/owner/partner-studio' ? 'partner'
    : /^\/owner\/network\/servers(?:\/\d{16,22})?$/.test(currentRoute || '') ? 'membership' : null;
  const primary = branding?.primary || '#7657ff';
  const accent = branding?.accent || '#9552e0';
  const productName = branding?.title || 'NexaBot Control Center';
  const customBranding = Boolean(branding);
  const safeBrandColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;
  const brandPrimary = safeBrandColor(primary, '#7657ff');
  const brandAccent = safeBrandColor(accent, '#9552e0');
  const brandLogo = /^https:\/\//i.test(String(branding?.logoUrl || '')) ? branding.logoUrl : '';
  const ownerView = Boolean(user && isOwnerUser(user.id) && (
    networkOwnerPage || title === 'Owner Center' || title === 'Owner access'
    || title.includes('Owner állapot')
    || title.startsWith('Iratvezérlés')
    || title.startsWith('Workflow Studio')
    || title.startsWith('Szolgálatkezelés')
    || title.startsWith('ER:LC')
    || title.startsWith('ChronoGuard')
    || title.startsWith('AEGIS')
    || title.startsWith('NEXA OS Studio')
    || title.startsWith('Owner Support')
    || title.startsWith('Support ügykezelési')
    || title.startsWith('NEXA • Rendszerellenőrzés')
  ));
  const pageLanguage = (language || session?.language || 'en') === 'hu' ? 'hu' : 'en';
  const isGuildSettingsPage = content.includes('class="guild-settings');
  const publicPaths = { home: '/', platform: '/platform', commands: '/commands', subscriptions: '/subscriptions', guide: '/tudaskozpont', privacy: '/privacy', terms: '/terms', discover: '/discover', 'network-events': '/network/events' };
  const publicPath = publicPaths[activePage];
  const redesignShell = Boolean(user && !publicPath);
  const homeUrl = pageLanguage === 'en' ? '/?lang=en' : '/';
  const platformUrl = pageLanguage === 'en' ? '/platform?lang=en' : '/platform';
  const commandsUrl = pageLanguage === 'en' ? '/commands?lang=en' : '/commands';
  const pricingUrl = pageLanguage === 'en' ? '/subscriptions?lang=en' : '/subscriptions';
  const guideUrl = pageLanguage === 'en' ? '/tudaskozpont?lang=en' : '/tudaskozpont';
  const privacyUrl = pageLanguage === 'en' ? '/privacy?lang=en' : '/privacy';
  const localizedPath = currentRoute || publicPath || session?.currentPath || '/';
  const huUrl = `/language?lang=hu&return=${encodeURIComponent(localizedPath)}`;
  const enUrl = `/language?lang=en&return=${encodeURIComponent(localizedPath)}`;
  const navClass = (key) => activePage === key ? ' class="active" aria-current="page"' : '';
  const platformLabel = pageLanguage === 'en' ? 'Platform' : 'Platform';
  const commandsLabel = pageLanguage === 'en' ? 'Commands' : 'Parancsok';
  const pricingLabel = pageLanguage === 'en' ? 'Subscriptions' : 'Előfizetés';
  const guideLabel = pageLanguage === 'en' ? 'Knowledge Base' : 'Tudásközpont';
  const privacyLabel = pageLanguage === 'en' ? 'Privacy' : 'Adatvédelem';
  const loginLabel = pageLanguage === 'en' ? 'Sign in' : 'Belépés';
  const currentPath = String(currentRoute || session?.currentPath || '');
  const currentGuildMatch = currentPath.match(/^\/dashboard\/guild\/(\d{16,22})(?:\/([a-z0-9-]+))?/i);
  const activeGuildId = currentGuildMatch?.[1] || null;
  const activeSection = currentGuildMatch?.[2] || (activeGuildId ? 'control' : '');
  const guildBase = activeGuildId ? `/dashboard/guild/${activeGuildId}` : '';
  const sideActiveKey = ownerView
    ? (title.startsWith('Owner Support') ? 'owner-support' : `owner-${networkOwnerPage || session?.ownerPage || 'overview'}`)
    : (title === 'Profile' || title === 'Profil' ? 'profile' : title.startsWith('Support #') || title === 'Web Support' ? 'support' : title === 'Értesítések' || title === 'Notifications' ? 'notifications' : title === 'Számlázás' || title === 'Subscription' ? 'billing' : title === 'Custom Commands' ? 'custom-commands' : activeGuildId ? activeSection : 'dashboard');
  const sideClass = (key) => sideActiveKey === key ? ' side-link active' : ' side-link';
  const nav = (key, href, icon, enLabel, huLabel = enLabel) => `<a class="${sideClass(key).trim()}" data-nav-label="${escapeHtml((pageLanguage === 'en' ? enLabel : huLabel).toLowerCase())}" href="${href}"><span class="side-icon">${icon}</span><span>${pageLanguage === 'en' ? enLabel : huLabel}</span></a>`;
  let sidebarGuilds = [];
  if (user) {
    sidebarGuilds = (session?.guilds || []).filter((item) => {
      if (guildHiddenFromUser(getOwnerSettings(), item.id, user.id, item.owner ? user.id : null)) return false;
      if (isOwnerUser(user.id) && !ownerCanSeeGuild(user.id, item.id, getOwnerSettings(), item.owner ? user.id : null)) return false;
      if (item.id === activeGuildId) return true;
      try {
        const permissions = BigInt(item.permissions || '0');
        return Boolean(item.owner || (permissions & PermissionFlagsBits.Administrator) !== 0n || (permissions & PermissionFlagsBits.ManageGuild) !== 0n);
      } catch (_error) { return false; }
    }).slice(0, 40);
  }
  const currentGuild = activeGuildId ? sidebarGuilds.find((item) => item.id === activeGuildId) : null;
  const serverSwitcher = activeGuildId ? `<div class="server-context"><div class="server-context-label">${pageLanguage === 'en' ? 'Active server' : 'Aktív szerver'}</div><select class="server-select" data-server-switch aria-label="${pageLanguage === 'en' ? 'Switch server' : 'Szerverváltás'}"><option value="${guildBase}/control">${escapeHtml(currentGuild?.name || title.split('•').pop()?.trim() || activeGuildId)}</option>${sidebarGuilds.filter((item)=>item.id!==activeGuildId).map((item)=>`<option value="/dashboard/guild/${escapeHtml(item.id)}/control">${escapeHtml(item.name)}</option>`).join('')}<option value="/dashboard">— ${pageLanguage === 'en' ? 'All servers' : 'Összes szerver'} —</option></select><div class="server-context-id">${escapeHtml(activeGuildId)}</div></div>` : '';
  const serverNav = activeGuildId ? `${serverSwitcher}<div class="side-label">${pageLanguage === 'en' ? 'Server settings' : 'Szerverbeállítások'}</div>${nav('control',`${guildBase}/control`,'◈','All settings','Összes beállítás')}${nav('music',`${guildBase}/music`,'♫','Music','Zene')}${nav('announcements',`${guildBase}/control#announcements`,'📣','Announcements','Kiírások és bejelentések')}<a class="side-link" data-nav-label="${pageLanguage === 'en' ? 'subscription' : 'előfizetés'}" href="/billing?guild=${escapeHtml(activeGuildId)}"><span class="side-icon">◉</span><span>${pageLanguage === 'en' ? 'Subscription' : 'Előfizetés'}</span></a>` : '';
  const sidebarNavigation = ownerView
    ? `<div class="side-search"><span aria-hidden="true">⌕</span><input data-nav-search type="search" autocomplete="off" aria-label="${pageLanguage === 'en' ? 'Find owner tools' : 'Owner eszköz keresése'}" placeholder="${pageLanguage === 'en' ? 'Search menu…' : 'Menü keresése…'}"></div>
      <div class="side-label">Owner Center</div>
      ${nav('owner-overview','/owner?view=overview','◈','Overview','Vezérlőpult')}
      ${nav('owner-servers','/owner?view=servers','▤','Servers','Szerverek')}
      ${nav('owner-activity','/owner?view=activity','▥','NEXA activity','NEXA-aktivitás')}
      ${isBotOwner(user.id) ? nav('owner-membership','/owner/network/servers','◫','Server membership','Szervertagság') + nav('owner-partner','/owner/partner-studio','◇','Partner Studio') : ''}
      ${isBotOwner(user.id) ? nav('owner-access','/owner?view=access','◇','Access','Jogosultságok') + nav('owner-audit','/owner?view=audit','▧','Audit log','Eseménynapló') : ''}
      <div class="side-label">${pageLanguage === 'en' ? 'Owner tools' : 'Owner eszközök'}</div>
      ${nav('owner-diagnostics','/owner/diagnostics','⬡','System diagnostics','Rendszerellenőrzés')}
      ${nav('owner-releases','/owner/releases','›','Update Engine')}
      ${nav('owner-templates','/owner/templates','▧','Workflow review')}
      ${nav('owner-support','/owner/support','◉','Support Operations','Support műveletek')}
      ${isBotOwner(user.id) ? nav('owner-btk','/owner/btk','⚖','BTK database','BTK-adatbázis') : ''}
      <div class="side-label">${pageLanguage === 'en' ? 'Workspace' : 'Munkaterület'}</div>
      ${nav('dashboard','/dashboard','‹','Back to dashboard','Normál vezérlőpult')}`
    : `${serverNav || nav('dashboard','/dashboard','◈','Servers','Szerverek')} ${activeGuildId ? '' : nav('billing','/billing','◉','Subscription','Előfizetés')} ${user && isOwnerUser(user.id) ? nav('owner','/owner','◇','Owner Center') : ''}`;
  const pageDescription = pageLanguage === 'en'
    ? 'NEXA Bot brings Discord moderation, support tickets, automation, AI and server insights into one secure workspace.'
    : 'A NEXA Bot moderációt, supportjegyeket, automatizálást, AI-t és szerveráttekintést egy biztonságos felületen egyesít.';
  const avatarUrl = user?.avatar ? `https://cdn.discordapp.com/avatars/${escapeHtml(user.id)}/${escapeHtml(user.avatar)}.png?size=128` : '';
  const userMenu = user ? `<details class="profile-menu"><summary aria-label="${pageLanguage === 'en' ? 'Open account menu' : 'Fiókmenü megnyitása'}">${avatarUrl ? `<img class="avatar" alt="" src="${avatarUrl}">` : `<span class="avatar avatar-fallback">${escapeHtml(String(user.global_name || user.username || 'N').slice(0, 1).toUpperCase())}</span>`}<span class="profile-summary"><strong>${escapeHtml(user.global_name || user.username)}</strong><small>@${escapeHtml(user.username)}</small></span><span class="profile-chevron">⌄</span></summary><div class="profile-popover"><div class="profile-popover-head"><strong>${escapeHtml(user.global_name || user.username)}</strong><span>${escapeHtml(user.id)}</span></div><a href="/profile">${pageLanguage === 'en' ? 'Profile & language' : 'Profil és nyelv'}</a><a href="/dashboard">${pageLanguage === 'en' ? 'Server network' : 'Szerverhálózat'}</a>${isOwnerUser(user.id) ? `<a href="/owner">Owner Center</a>` : ''}<a class="profile-logout" href="/logout">${pageLanguage === 'en' ? 'Sign out' : 'Kilépés'}</a></div></details>` : `<a class="btn small" href="/login">${loginLabel}</a>`;
  const localeSwitcher = `<div class="locale-switch" aria-label="Language"><a class="${pageLanguage === 'hu' ? 'active' : ''}" href="${huUrl}">HU</a><a class="${pageLanguage === 'en' ? 'active' : ''}" href="${enUrl}">EN</a></div>`;
  return `<!doctype html>
<html lang="${pageLanguage}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b0710"><meta name="description" content="${escapeHtml(pageDescription)}"><title>${escapeHtml(title)} • NexaBot</title><style>
.owner-server-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.owner-server{display:grid;gap:18px;overflow:hidden;min-width:0}.owner-server-head{display:flex;align-items:center;gap:14px;min-width:0}.owner-server-head img,.owner-server-head .server-icon{width:58px;height:58px;flex:0 0 58px;border-radius:17px;background:var(--card2);display:grid;place-items:center;object-fit:cover;font-size:18px;font-weight:900;border:1px solid var(--line)}.owner-server-title{min-width:0}.owner-server-title h3{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin:0}.owner-server-title .server-name{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.owner-server-id{font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#718099;margin-top:5px;overflow-wrap:anywhere}.owner-server-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.owner-server-metric{padding:11px 9px;border:1px solid rgba(255,255,255,.07);border-radius:12px;background:rgba(255,255,255,.022)}.owner-server-metric strong{display:block;font-size:17px}.owner-server-metric span{display:block;color:var(--muted);font-size:9px;text-transform:uppercase;letter-spacing:.6px}.owner-server-details{display:grid;grid-template-columns:1fr 1fr;gap:7px 15px;padding-top:14px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}.owner-server-details strong{color:#dce3f2}.owner-server-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.owner-server-actions>.btn,.owner-server-actions>form>.btn{width:100%;min-height:44px}.owner-package{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:9px}.owner-package select{min-width:0}.owner-server-actions form:not(.owner-package){margin:0}.owner-server-actions .owner-access-toggle{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}.owner-server-actions .owner-access-toggle select{min-width:0;width:100%;padding:10px;border:1px solid var(--line);border-radius:9px;background:var(--card2);color:var(--text);font:inherit;font-size:12px}.owner-server.blacklisted{border-color:rgba(255,97,116,.38)}.owner-search{display:grid;grid-template-columns:minmax(240px,1fr) auto auto;gap:9px;margin:0 0 18px}.owner-search input[type=search]{width:100%;border:1px solid var(--line);border-radius:11px;background:#080c15;color:#ffffff;padding:11px;font:inherit;outline:none}.owner-search input[type=search]:focus{border-color:var(--primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 14%,transparent)}.pagination{display:flex;align-items:center;justify-content:center;gap:14px;margin:18px 0;color:var(--muted);font-size:13px;font-weight:800}.status-list{display:grid;gap:9px}.status-row{display:grid;grid-template-columns:minmax(170px,.7fr) 1fr;gap:14px;padding:12px 0;border-bottom:1px solid var(--line)}.status-row:last-child{border-bottom:0}.status-ok{color:var(--accent)}.status-bad{color:var(--red)}@media(max-width:1180px){.owner-server-grid{grid-template-columns:1fr}}@media(max-width:600px){.owner-search{grid-template-columns:1fr}.owner-server-metrics{grid-template-columns:repeat(2,1fr)}.owner-server-details{grid-template-columns:1fr}.owner-server-actions{grid-template-columns:1fr}.owner-package{grid-column:auto;grid-template-columns:1fr}.owner-server-actions>.btn,.owner-server-actions>form{width:100%}.owner-server-actions .owner-access-toggle{grid-template-columns:1fr}.status-row{grid-template-columns:1fr;gap:3px}}
:root{color-scheme:dark;--bg:#05070d;--panel:#0b0f19;--card:#101725;--card2:#171f31;--line:#29344c;--text:#f8f9ff;--muted:#9ca8bf;--primary:${primary};--accent:${accent};--cyan:#54d7ff;--red:#ff6174;--gold:#ffca64;--shadow:0 28px 90px rgba(0,0,0,.42)}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:radial-gradient(1100px 650px at 78% -10%,color-mix(in srgb,var(--primary) 29%,transparent),transparent 70%),radial-gradient(760px 520px at -8% 28%,rgba(84,215,255,.10),transparent 72%),linear-gradient(180deg,#060812 0,var(--bg) 42%);color:var(--text);font:16px/1.58 Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;min-height:100vh}a{color:inherit}.topbar{position:sticky;top:0;z-index:20;height:72px;background:rgba(5,7,13,.76);backdrop-filter:blur(24px);border-bottom:1px solid rgba(255,255,255,.075)}.topbar-inner{height:100%;padding:0 24px;display:flex;align-items:center;gap:14px}.brand{display:flex;align-items:center;gap:11px;font-size:19px;font-weight:900;text-decoration:none;letter-spacing:-.4px}.brand-mark{width:40px;height:40px;display:grid;place-items:center;border-radius:14px;background:linear-gradient(145deg,var(--primary),#2b1f70);box-shadow:0 0 0 1px rgba(255,255,255,.14),0 12px 34px color-mix(in srgb,var(--primary) 38%,transparent);position:relative}.brand-mark::after{content:"";position:absolute;inset:5px;border:1px solid rgba(255,255,255,.22);border-radius:10px}.brand span{color:var(--accent)}.live-pill{display:flex;align-items:center;gap:7px;border:1px solid rgba(117,82,224,.25);background:rgba(117,82,224,.07);color:#cab8f8;border-radius:999px;padding:6px 10px;font-size:12px;font-weight:800}.live-dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 12px var(--accent)}.spacer{flex:1}.user{display:flex;align-items:center;gap:9px;color:var(--muted);font-size:13px}.avatar{width:38px;height:38px;border-radius:13px;background:var(--card2);border:1px solid var(--line)}.app{display:grid;grid-template-columns:260px minmax(0,1fr);min-height:calc(100vh - 72px)}.sidebar{position:sticky;top:72px;height:calc(100vh - 72px);padding:24px 16px;border-right:1px solid rgba(255,255,255,.07);background:linear-gradient(180deg,rgba(11,15,25,.92),rgba(7,10,17,.62))}.side-label{padding:8px 12px;color:#65708a;font-size:11px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase}.side-link{display:flex;align-items:center;gap:10px;margin:3px 0;padding:11px 12px;border-radius:11px;color:var(--muted);font-weight:700;text-decoration:none}.side-link:hover,.side-link.active{color:#ffffff;background:linear-gradient(90deg,color-mix(in srgb,var(--primary) 26%,transparent),rgba(84,215,255,.035));box-shadow:inset 3px 0 var(--primary)}main{width:100%;max-width:1320px;margin:0 auto;padding:36px 32px 96px}.public-main{max-width:1240px}.hero{padding:80px 0 52px}.eyebrow{display:inline-flex;align-items:center;gap:8px;padding:7px 11px;border:1px solid color-mix(in srgb,var(--primary) 35%,transparent);border-radius:999px;background:color-mix(in srgb,var(--primary) 9%,transparent);color:#d6ceff;font-size:12px;font-weight:900;letter-spacing:.7px;text-transform:uppercase}.hero h1{max-width:960px;font-size:clamp(44px,8vw,88px);line-height:.96;margin:22px 0;letter-spacing:-4px}.gradient{background:linear-gradient(105deg,#ffffff 18%,color-mix(in srgb,var(--primary) 65%,#ffffff) 57%,var(--cyan));-webkit-background-clip:text;color:transparent}.lead{color:var(--muted);max-width:780px;font-size:clamp(17px,2vw,21px)}.actions{display:flex;flex-wrap:wrap;gap:11px;margin-top:28px}.btn{border:0;border-radius:12px;background:linear-gradient(135deg,var(--primary),color-mix(in srgb,var(--primary) 65%,#221c54));color:#ffffff;padding:12px 17px;font:inherit;font-weight:850;text-decoration:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;box-shadow:0 10px 28px color-mix(in srgb,var(--primary) 25%,transparent);transition:.18s transform,.18s border-color,.18s filter}.btn:hover{transform:translateY(-2px);filter:brightness(1.08)}.btn.secondary{background:rgba(255,255,255,.035);border:1px solid var(--line);box-shadow:none}.btn.green{background:linear-gradient(135deg,#3d168b,#301163);box-shadow:0 10px 25px rgba(61,22,139,.18)}.btn.small{padding:8px 11px;font-size:12px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:15px}.bento{grid-template-columns:repeat(12,1fr)}.bento .card{grid-column:span 4}.card{position:relative;overflow:hidden;background:linear-gradient(145deg,rgba(19,27,43,.96),rgba(10,14,24,.96));border:1px solid rgba(255,255,255,.09);border-radius:20px;padding:22px;box-shadow:var(--shadow)}.card::before{content:"";position:absolute;width:190px;height:190px;border-radius:50%;background:color-mix(in srgb,var(--primary) 9%,transparent);filter:blur(52px);right:-90px;top:-100px;pointer-events:none}.card h2,.card h3{position:relative;margin:0 0 8px;letter-spacing:-.3px}.feature-icon{width:46px;height:46px;display:grid;place-items:center;border:1px solid color-mix(in srgb,var(--primary) 28%,transparent);border-radius:14px;background:color-mix(in srgb,var(--primary) 12%,transparent);font-size:22px;margin-bottom:16px}.muted{color:var(--muted)}.notice{padding:13px 15px;border-radius:12px;margin:0 0 18px;background:rgba(117,82,224,.08);border:1px solid rgba(117,82,224,.25);color:#ccbdf7}.warn{background:rgba(244,185,66,.08);border-color:rgba(244,185,66,.26);color:#ffe2a5}.error{background:rgba(239,91,108,.09);border-color:rgba(239,91,108,.28);color:#ffc0ca}.server{display:flex;align-items:center;gap:14px}.server img,.server-icon{width:56px;height:56px;border-radius:17px;background:var(--card2);display:grid;place-items:center;font-size:20px;font-weight:900;border:1px solid var(--line)}.server-body{min-width:0;flex:1}.server-body h1,.server-body h3{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:0}.grid>.dashboard-server{display:grid;grid-template-columns:56px minmax(0,1fr);align-items:center;gap:14px;min-width:0}.dashboard-server>.server-body{grid-column:2;min-width:0}.dashboard-server .server-body h3{display:flex;align-items:center;gap:8px;min-width:0;white-space:normal;overflow:visible}.dashboard-server .server-name{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dashboard-server .badge{flex:0 0 auto}.dashboard-server>.actions{grid-column:1/-1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;width:100%;margin:6px 0 0}.dashboard-server>.actions>.btn{width:100%;min-width:0;min-height:48px;padding:10px 12px;white-space:normal;text-align:center;line-height:1.3}.server-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));align-items:stretch;gap:16px}.helpdesk-server{display:flex;align-items:center;gap:15px;min-width:0;min-height:104px;padding:22px;text-decoration:none;transition:transform .18s,border-color .18s,background .18s}.helpdesk-server:hover{transform:translateY(-2px);border-color:var(--primary);background:linear-gradient(145deg,rgba(34,43,67,.98),rgba(12,17,29,.98))}.helpdesk-server>*{position:relative;z-index:1}.helpdesk-server-icon{display:grid;place-items:center;flex:0 0 48px;width:48px;height:48px;border:1px solid var(--line);border-radius:15px;background:var(--card2);color:var(--accent);font-size:21px}.helpdesk-server-copy{display:grid;gap:4px;min-width:0;flex:1}.helpdesk-server-copy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px}.helpdesk-server-copy small{color:var(--muted);font-size:12px;line-height:1.4}.helpdesk-server-arrow{flex:0 0 auto;color:var(--accent);font-size:22px}.page-head{display:flex;align-items:center;gap:15px;margin-bottom:24px}.page-head h1{font-size:clamp(30px,5vw,46px);letter-spacing:-1.5px}.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:20px 0}.stat{padding:17px;border:1px solid var(--line);border-radius:16px;background:linear-gradient(145deg,rgba(255,255,255,.035),rgba(255,255,255,.012))}.stat-value{font-size:25px;font-weight:900}.stat-label{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.7px}.section{scroll-margin-top:94px}.section-title{display:flex;align-items:center;gap:9px;margin:0 0 14px;font-size:22px}.section-kicker{font-size:11px;text-transform:uppercase;letter-spacing:1.15px;color:#a99cff;font-weight:900}.settings{display:grid;grid-template-columns:1fr;gap:17px}.field-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:14px}.module-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}label{display:block;font-weight:750;margin-bottom:6px}.switch{display:flex;align-items:flex-start;gap:11px;background:rgba(255,255,255,.026);border:1px solid var(--line);border-radius:14px;padding:13px;margin:0;min-height:60px}.switch:hover{border-color:color-mix(in srgb,var(--primary) 45%,var(--line))}.switch input{width:20px;height:20px;accent-color:var(--primary);flex:0 0 auto;margin-top:2px}.switch.locked{opacity:.64;border-style:dashed;background:rgba(255,255,255,.014)}.plan-tag{display:inline-flex;margin-left:6px;padding:2px 7px;border-radius:999px;background:linear-gradient(135deg,#6950ff,#294d86);font-size:10px;letter-spacing:.8px;color:#ffffff}select,textarea,input[type=text],input[type=number],input[type=url],input[type=color]{width:100%;border:1px solid var(--line);border-radius:11px;background:#080c15;color:#ffffff;padding:11px;font:inherit;outline:none}select:focus,textarea:focus,input:focus{border-color:var(--primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 14%,transparent)}input[type=color]{height:46px;padding:5px}textarea{min-height:105px;resize:vertical}.help{font-size:12px;color:var(--muted);margin-top:5px}.savebar{position:sticky;bottom:12px;z-index:8;background:rgba(15,21,34,.94);backdrop-filter:blur(20px);border:1px solid var(--line);border-radius:16px;padding:11px 13px;display:flex;align-items:center;gap:12px;box-shadow:0 18px 58px #000000}.savebar .btn{margin-left:auto}.footer-note{text-align:center;color:#59647a;font-size:12px;margin-top:42px}@media(max-width:900px){.app{grid-template-columns:1fr}.sidebar{display:none}.bento .card{grid-column:span 6}.stats{grid-template-columns:repeat(2,1fr)}main{padding:26px 18px 82px}}@media(max-width:600px){.topbar{height:64px}.topbar-inner{padding:0 14px}.brand-text,.user span,.live-pill{display:none}.app{min-height:calc(100vh - 64px)}main{padding:22px 13px 78px}.hero{padding-top:42px}.hero h1{letter-spacing:-2.4px}.bento{display:grid;grid-template-columns:1fr}.bento .card{grid-column:auto}.card{padding:16px;border-radius:15px}.stats{grid-template-columns:1fr 1fr}.stat{padding:13px}.stat-value{font-size:20px}.savebar{bottom:7px}.savebar .muted{font-size:11px}.page-head{align-items:flex-start}}
.badge{display:inline-block;padding:3px 8px;border-radius:999px;background:rgba(117,82,224,.12);color:var(--accent);font-size:10px;font-weight:900;letter-spacing:.7px;vertical-align:middle}.badge.pro{background:rgba(124,92,255,.16);color:#c9c0ff}.badge.ultimate{background:linear-gradient(135deg,rgba(124,92,255,.25),rgba(84,215,255,.14));color:#dcd8ff}.command-deck{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(320px,.88fr);gap:18px;align-items:stretch}.deck-panel{min-height:390px;background:linear-gradient(145deg,rgba(16,23,38,.97),rgba(7,11,20,.98));border:1px solid rgba(255,255,255,.1);border-radius:24px;padding:20px;box-shadow:0 36px 110px rgba(0,0,0,.48);position:relative;overflow:hidden}.deck-panel::after{content:"";position:absolute;inset:auto -80px -110px auto;width:280px;height:280px;border-radius:50%;background:color-mix(in srgb,var(--cyan) 13%,transparent);filter:blur(50px)}.deck-top{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:16px}.deck-row{display:grid;grid-template-columns:1fr auto;gap:14px;align-items:center;padding:13px;border:1px solid rgba(255,255,255,.07);border-radius:14px;background:rgba(255,255,255,.022);margin:9px 0}.deck-row strong{display:block}.pulse{width:9px;height:9px;background:var(--accent);border-radius:50%;box-shadow:0 0 0 6px rgba(117,82,224,.08),0 0 18px var(--accent)}.metric-orbit{display:grid;place-items:center;min-height:390px}.orbit{width:min(320px,78vw);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at center,#111a2c 0 37%,transparent 38%),conic-gradient(from 20deg,var(--primary),var(--cyan),var(--accent),var(--primary));padding:2px;box-shadow:0 0 90px color-mix(in srgb,var(--primary) 20%,transparent)}.orbit-core{width:76%;height:76%;border-radius:50%;background:#090e19;display:grid;place-items:center;text-align:center;border:1px solid rgba(255,255,255,.1)}.orbit-core strong{font-size:52px;line-height:1}.eyeline{height:1px;background:linear-gradient(90deg,transparent,var(--primary),var(--cyan),transparent);margin:58px 0 32px}.feature-wide{grid-column:span 8!important}.feature-narrow{grid-column:span 4!important}.navlinks{display:flex;gap:6px;padding:4px;border:1px solid rgba(255,255,255,.07);border-radius:13px;background:rgba(255,255,255,.018)}.navlinks a{position:relative;color:var(--muted);text-decoration:none;font-size:13px;font-weight:800;padding:8px 11px;border-radius:9px}.navlinks a:hover{color:#ffffff;background:rgba(255,255,255,.05)}.navlinks a.active{color:#ffffff;background:linear-gradient(135deg,color-mix(in srgb,var(--primary) 34%,transparent),rgba(84,215,255,.09));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--primary) 40%,transparent)}.navlinks a.active::after{content:"";position:absolute;left:28%;right:28%;bottom:-5px;height:2px;border-radius:2px;background:var(--accent);box-shadow:0 0 10px var(--accent)}.btn.danger{background:linear-gradient(135deg,#a92c45,#651d30);box-shadow:0 10px 25px rgba(169,44,69,.18)}.owner-tools{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}.record-list{display:grid;gap:10px}.record{display:grid;grid-template-columns:minmax(170px,.75fr) repeat(3,minmax(150px,1fr)) auto;gap:10px;align-items:end;padding:14px;border:1px solid var(--line);border-radius:15px;background:rgba(255,255,255,.022)}.record .actions{margin:0}.template-card{border-color:color-mix(in srgb,var(--primary) 28%,var(--line))}.secret-state{display:flex;align-items:center;gap:8px;color:var(--accent);font-weight:850}.secret-state::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor;box-shadow:0 0 14px currentColor}table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;padding:9px 6px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-size:10px;text-transform:uppercase;letter-spacing:.7px}@media(max-width:1100px){.record{grid-template-columns:1fr 1fr}.record>div:first-child{grid-column:1/-1}}@media(max-width:900px){.command-deck{grid-template-columns:1fr}.feature-wide,.feature-narrow{grid-column:span 6!important}.navlinks{display:none}}@media(max-width:600px){.feature-wide,.feature-narrow{grid-column:auto!important}.deck-panel,.metric-orbit{min-height:330px}.record{grid-template-columns:1fr}}
.desktop-owner-nav{position:sticky;top:84px;z-index:9;display:flex;align-items:center;gap:8px;padding:9px;margin:0 0 24px;border:1px solid rgba(255,255,255,.09);border-radius:16px;background:rgba(8,12,21,.9);backdrop-filter:blur(20px);box-shadow:0 14px 45px rgba(0,0,0,.28);overflow-x:auto}.desktop-owner-nav a{white-space:nowrap;text-decoration:none;color:var(--muted);font-size:12px;font-weight:850;padding:9px 13px;border-radius:10px}.desktop-owner-nav a:hover{color:#ffffff;background:rgba(124,92,255,.16)}.owner-mode .sidebar{overflow-y:auto}.owner-mode .section{scroll-margin-top:148px}.owner-mode .card{box-shadow:0 18px 60px rgba(0,0,0,.28)}.owner-mode .page-head{justify-content:space-between}.owner-mode .page-head>div{max-width:980px}.owner-mode .field-grid{grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}.owner-mode table{font-size:13px}.owner-mode th,.owner-mode td{padding:12px 9px}.owner-mode input[type=password],.owner-mode input[type=datetime-local],.owner-mode input[type=search]{width:100%;border:1px solid var(--line);border-radius:11px;background:#080c15;color:#ffffff;padding:11px;font:inherit;outline:none}.owner-mode input:focus{border-color:var(--primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 14%,transparent)}@media(min-width:901px){.owner-mode .app{grid-template-columns:288px minmax(0,1fr)}.owner-mode main{max-width:1680px;padding:38px 44px 110px}.owner-mode .sidebar{padding:28px 19px}.owner-mode .side-link{padding:12px 14px}.owner-mode .stats{gap:15px}.owner-mode .stat{padding:20px}.owner-mode .card{padding:26px}.owner-mode .owner-server-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.owner-mode .owner-server-actions{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(min-width:1740px){.owner-mode .owner-server-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:900px){.desktop-owner-nav{top:76px}.owner-mode .page-head{align-items:flex-start;flex-direction:column}.owner-mode .page-head>.btn{width:100%}}

/* NEXA 15 Command Deck ---------------------------------------------------- */
.sidebar-toggle{display:none;width:40px;height:40px;border:1px solid var(--line);border-radius:12px;background:rgba(255,255,255,.035);color:#ffffff;font-size:19px;cursor:pointer}.sidebar{background:linear-gradient(180deg,rgba(9,13,23,.98),rgba(5,8,14,.99));border-right:1px solid rgba(255,255,255,.075)}.side-label{margin-top:18px}.side-link{display:flex!important;align-items:center;gap:10px;min-height:42px;position:relative}.side-icon{width:23px;height:23px;display:grid;place-items:center;border-radius:7px;background:rgba(255,255,255,.035);font-size:12px;flex:0 0 23px}.side-link.active .side-icon{background:color-mix(in srgb,var(--primary) 25%,transparent);box-shadow:0 0 18px color-mix(in srgb,var(--primary) 18%,transparent)}.side-link.active::before{content:"";position:absolute;left:-10px;width:3px;height:24px;border-radius:4px;background:linear-gradient(var(--cyan),var(--primary));box-shadow:0 0 14px color-mix(in srgb,var(--cyan) 45%,transparent)}.side-search{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:8px;margin-bottom:12px;padding:8px 10px;border:1px solid rgba(255,255,255,.08);border-radius:12px;background:rgba(255,255,255,.025)}.side-search input{width:100%;border:0!important;outline:0!important;background:transparent!important;color:#ffffff!important;padding:0!important;font-size:12px!important;box-shadow:none!important}.side-search span{color:var(--muted)}.server-context{margin:0 0 14px;padding:12px;border:1px solid rgba(255,255,255,.095);border-radius:15px;background:linear-gradient(145deg,rgba(118,87,255,.11),rgba(84,215,255,.035));box-shadow:inset 0 1px rgba(255,255,255,.035)}.server-context-label{font-size:9px;letter-spacing:1px;text-transform:uppercase;color:var(--muted);font-weight:900;margin-bottom:7px}.server-select{width:100%;font-weight:850;background:#090e19!important;border-color:rgba(255,255,255,.1)!important}.server-context-id{margin-top:7px;color:#617089;font:10px ui-monospace,SFMono-Regular,Menlo,monospace;overflow:hidden;text-overflow:ellipsis}.contextbar{position:sticky;top:72px;z-index:8;padding:10px 0 11px;background:linear-gradient(180deg,rgba(5,7,13,.97),rgba(5,7,13,.76),transparent);backdrop-filter:blur(12px)}.control-ribbon{display:grid;grid-template-columns:1.3fr repeat(5,minmax(90px,1fr));gap:1px;margin:0 0 20px;border:1px solid rgba(255,255,255,.08);border-radius:16px;overflow:hidden;background:rgba(255,255,255,.06);box-shadow:0 18px 55px rgba(0,0,0,.22)}.control-ribbon>div{min-height:64px;padding:12px 14px;background:linear-gradient(180deg,rgba(14,20,34,.98),rgba(9,13,23,.98));display:flex;flex-direction:column;justify-content:center}.control-ribbon>div:first-child{flex-direction:row;align-items:center;justify-content:flex-start;gap:8px}.control-ribbon span,.control-ribbon small{font-size:9px;text-transform:uppercase;letter-spacing:.7px;color:var(--muted);font-weight:850}.control-ribbon strong{font-size:14px}.control-pulse{width:8px;height:8px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 6px color-mix(in srgb,var(--accent) 9%,transparent),0 0 16px var(--accent)}.draft-state{font-size:11px;color:var(--muted);font-weight:800}.draft-state.unsaved{color:var(--gold)}.toast-stack{position:fixed;right:18px;bottom:18px;z-index:100;display:grid;gap:9px;max-width:min(420px,calc(100vw - 36px))}.nexa-toast{padding:13px 15px;border:1px solid rgba(255,255,255,.1);border-radius:13px;background:rgba(10,15,26,.96);box-shadow:0 22px 70px rgba(0,0,0,.42);backdrop-filter:blur(18px);font-size:13px;animation:nexaToastIn .22s ease-out}.nexa-toast.success{border-color:rgba(117,82,224,.28)}.nexa-toast.warn{border-color:rgba(255,202,100,.3)}@keyframes nexaToastIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}.live-sync{display:inline-flex;align-items:center;gap:6px;font-size:10px;font-weight:900;letter-spacing:.6px;color:var(--gold)}.live-sync.is-live{color:var(--accent)}.live-sync.is-live::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;box-shadow:0 0 12px currentColor}.guild-settings .settings>section{transition:opacity .18s ease,transform .18s ease}.guild-settings.view-overview form[data-smart-settings]{display:none}.guild-settings.view-stats form[data-smart-settings]{display:none}.guild-settings:not(.view-overview):not(.view-stats) .grid[style*="margin:0 0 20px"]{display:none}.guild-settings.view-moderation .settings>section:not(#modules):not(#channels):not(#roles),.guild-settings.view-welcome .settings>section:not(#modules):not(#channels):not(#roles):not(#messages),.guild-settings.view-reaction-roles .settings>section:not(#modules):not(#roles),.guild-settings.view-auto-role .settings>section:not(#roles),.guild-settings.view-level .settings>section:not(#modules):not(#channels):not(#community),.guild-settings.view-giveaway .settings>section:not(#modules):not(#channels),.guild-settings.view-tickets .settings>section:not(#tickets):not(#ticket-opening),.guild-settings.view-logs .settings>section:not(#modules):not(#logs):not(#channels),.guild-settings.view-ai .settings>section:not(#modules):not(#ai),.guild-settings.view-automod .settings>section:not(#modules):not(#protection):not(#channels),.guild-settings.view-security .settings>section:not(#modules):not(#anti-raid):not(#protection):not(#bot-guard):not(#channels):not(#roles),.guild-settings.view-settings .settings>section:not(#modules):not(#messages):not(#branding):not(#channels):not(#roles){display:none}.guild-settings.view-moderation #modules [data-module]:not([data-module="moderation"]),.guild-settings.view-welcome #modules [data-module]:not([data-module="welcome"]),.guild-settings.view-reaction-roles #modules [data-module]:not([data-module="reactionRoles"]),.guild-settings.view-level #modules [data-module]:not([data-module="levels"]),.guild-settings.view-giveaway #modules [data-module]:not([data-module="giveaways"]),.guild-settings.view-logs #modules [data-module]:not([data-module="logging"]),.guild-settings.view-ai #modules [data-module]:not([data-module="ai"]),.guild-settings.view-automod #modules [data-module]:not([data-module="protection"]),.guild-settings.view-security #modules [data-module]:not([data-module="protection"]){display:none}.guild-settings.view-moderation #channels [data-field]:not([data-field="channel_moderationPanel"]):not([data-field="channel_logs"]),.guild-settings.view-moderation #roles [data-field]:not([data-field="role_staff"]),.guild-settings.view-welcome #channels [data-field]:not([data-field="channel_welcome"]):not([data-field="channel_goodbye"]),.guild-settings.view-welcome #roles [data-field]:not([data-field="role_auto"]):not([data-field="role_human"]):not([data-field="role_bot"]),.guild-settings.view-auto-role #roles [data-field]:not([data-field="role_auto"]):not([data-field="role_human"]):not([data-field="role_bot"]):not([data-field="role_verified"]),.guild-settings.view-level #channels [data-field]:not([data-field="channel_levels"]),.guild-settings.view-giveaway #channels [data-field]:not([data-field="channel_announcements"]),.guild-settings.view-logs #channels [data-field]:not([data-field="channel_logs"]):not([data-field="channel_securityLogs"]),.guild-settings.view-automod #channels [data-field]:not([data-field="channel_securityLogs"]),.guild-settings.view-security #channels [data-field]:not([data-field="channel_securityLogs"]),.guild-settings.view-settings #channels [data-field]:not([data-field="channel_controlCenter"]),.guild-settings.view-settings #roles [data-field]:not([data-field="role_dashboard"]){display:none}.guild-settings:not(.view-settings) .settings-jump{display:none}.guild-settings.view-settings .settings-jump{position:sticky;top:115px;z-index:7}.section-attention{animation:nexaAttention 1.2s ease}@keyframes nexaAttention{0%,100%{box-shadow:var(--shadow)}50%{box-shadow:0 0 0 2px var(--red),0 20px 70px rgba(255,97,116,.18)}}.support-composer[hidden],.support-closed[hidden]{display:none!important}.footer-release{font-size:10px;color:#66758e}
@media(max-width:1180px){.control-ribbon{grid-template-columns:repeat(3,1fr)}.control-ribbon>div:first-child{grid-column:span 3}}
@media(max-width:900px){.sidebar-toggle{display:grid;place-items:center}.app .sidebar{display:block;position:fixed;left:0;top:64px;bottom:0;width:min(310px,88vw);z-index:50;transform:translateX(-105%);transition:transform .22s ease;box-shadow:30px 0 80px rgba(0,0,0,.55);overflow:auto}.app .sidebar.open{transform:translateX(0)}.sidebar-backdrop{position:fixed;inset:64px 0 0;background:rgba(0,0,0,.52);backdrop-filter:blur(3px);z-index:49}.contextbar{top:64px}.control-ribbon{grid-template-columns:repeat(2,1fr)}.control-ribbon>div:first-child{grid-column:span 2}}
@media(max-width:600px){.control-ribbon{grid-template-columns:1fr 1fr}.control-ribbon>div{min-height:58px;padding:10px}.control-ribbon>div:first-child{grid-column:1/-1}.toast-stack{right:10px;bottom:10px;max-width:calc(100vw - 20px)}}

${dashboardTheme()}
${require('./next-ui').style().replace(/<\/?style>/g,'')}
.guild-settings.view-control .settings-jump{display:flex!important;position:sticky;top:115px;z-index:7}
/* NEXA 15.3 Calm Horizon profile shell */
.nexa-v153{--primary:#d6a16a;--accent:#8a79c4;--cyan:#80b7bf;--bg:#0b0710;--panel:#0e0a15;--card:#15101d;--card2:#1c1728;--line:#312940;--text:#f3f3f7;--muted:#9b96aa;--red:#e87986;--gold:#e1b46f}.profile-menu{position:relative}.profile-menu summary{display:flex;align-items:center;gap:9px;min-width:190px;padding:5px 8px;border:1px solid transparent;border-radius:14px;cursor:pointer;list-style:none}.profile-menu summary::-webkit-details-marker{display:none}.profile-menu[open] summary,.profile-menu summary:hover{background:#191423;border-color:#39314b}.profile-summary{display:grid;min-width:0}.profile-summary strong,.profile-summary small{max-width:132px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.profile-summary strong{font-size:12px}.profile-summary small{color:var(--muted);font-size:10px}.profile-chevron{color:var(--muted)}.profile-popover{position:absolute;right:0;top:calc(100% + 10px);width:250px;padding:8px;border:1px solid #39314b;border-radius:16px;background:rgba(14,10,21,.99);box-shadow:0 24px 80px rgba(0,0,0,.55);z-index:70}.profile-popover-head{display:grid;padding:11px 12px;border-bottom:1px solid var(--line);margin-bottom:5px}.profile-popover-head span{color:var(--muted);font:10px ui-monospace,monospace}.profile-popover a{display:block;padding:10px 12px;border-radius:9px;text-decoration:none;font-size:12px;font-weight:800}.profile-popover a:hover{background:#1d172a}.profile-popover .profile-logout{color:#f0a0aa}.avatar-fallback{display:grid;place-items:center;font-weight:900;color:#17100a;background:linear-gradient(145deg,var(--primary),#a66c3f)}.profile-hero{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:20px;padding:28px}.profile-avatar-large{width:92px;height:92px;border-radius:28px;border:1px solid #4e4267;object-fit:cover;display:grid;place-items:center;background:linear-gradient(145deg,var(--primary),#8d5c38);font-size:32px;font-weight:950}.profile-identity h1{margin:0}.profile-identity code{color:var(--muted);font-size:12px}.language-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.language-card{display:flex;align-items:center;gap:13px;padding:17px;border:1px solid var(--line);border-radius:15px;background:#120d1a;text-decoration:none}.language-card.active{border-color:var(--accent);box-shadow:0 0 0 2px rgba(138,121,196,.1)}.language-card b,.language-card span{display:block}.language-card span{color:var(--muted);font-size:12px}.readiness-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:14px}.readiness-item{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:10px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:#120d1a;font:11px ui-monospace,monospace}.readiness-item.ready{border-color:#3c315d}.readiness-item.missing{border-color:#6c5130}.readiness-item.ready b{color:var(--accent)}.readiness-item.missing b{color:var(--gold)}.readiness-item small{grid-column:1/-1;color:var(--muted);line-height:1.5;white-space:normal;overflow-wrap:anywhere}

/* Calm Horizon: visible navigation, clearer cards and desktop-first spacing */
.nexa-v153{background:radial-gradient(900px 600px at 84% -12%,rgba(85,71,126,.24),transparent 72%),radial-gradient(760px 520px at -8% 66%,rgba(184,126,73,.11),transparent 72%),linear-gradient(155deg,#0b0710 0,#0c0913 48%,#0a080d 100%);background-attachment:fixed}.nexa-v153::before{background:linear-gradient(180deg,rgba(8,5,12,.05),rgba(7,5,11,.55))}.nexa-v153 .topbar{height:78px;background:rgba(11,7,16,.88);border-bottom:1px solid #2d263b;box-shadow:0 10px 35px rgba(0,0,0,.24)}.nexa-v153 .topbar-inner{max-width:1920px;padding:0 30px}.nexa-v153 .brand-mark{background:linear-gradient(145deg,#e2b27e,#a96c3e);color:#1b120b;box-shadow:0 0 0 1px rgba(255,235,211,.28),0 12px 34px rgba(0,0,0,.34)}.nexa-v153 .brand-text{color:#f4f5f7}.nexa-v153 .brand-text span{color:#9786d2}.nexa-v153 .live-pill{background:#130d21;border-color:#332859;color:#b3a8dc}.nexa-v153 .live-dot{background:#8b7bc5;box-shadow:0 0 0 4px rgba(139,123,197,.09),0 0 16px rgba(139,123,197,.5)}.nexa-v153 .navlinks{background:#0f0b17;border:1px solid #282237}.nexa-v153 .navlinks a.active{background:#1c1828;box-shadow:inset 0 0 0 1px #3d3653}.nexa-v153 .navlinks a.active::after{background:var(--primary);box-shadow:none}.nexa-v153 .locale-switch{background:#0f0b17;border-color:#312940}.nexa-v153 .locale-switch a.active{background:#282337;color:#ffffff}.nexa-v153 .app{grid-template-columns:300px minmax(0,1fr);min-height:calc(100vh - 78px)}.nexa-v153 .sidebar{top:78px;height:calc(100vh - 78px);padding:25px 17px;background:linear-gradient(180deg,rgba(14,10,22,.98),rgba(10,7,15,.98));border-right:1px solid #282237}.nexa-v153 .side-label{margin-top:20px;padding:8px 12px;color:#766f88}.nexa-v153 .side-search,.nexa-v153 .server-context{border-color:#312940;background:#120d1b}.nexa-v153 .server-context{background:linear-gradient(145deg,rgba(214,161,106,.10),rgba(138,121,196,.05))}.nexa-v153 .server-select{background:#0e0a15!important;border-color:#37304a!important}.nexa-v153 .side-link{min-height:44px;border-radius:11px;color:#9691a6}.nexa-v153 .side-link:hover{background:#191424;border-color:#322b45}.nexa-v153 .side-link.active{background:linear-gradient(90deg,rgba(214,161,106,.17),rgba(138,121,196,.08));border-color:#3c3653;box-shadow:inset 3px 0 #d6a16a;color:#f7f7fa}.nexa-v153 .side-link.active::before{display:none}.nexa-v153 .side-icon{background:#1a1525;border:1px solid #2d263f}.nexa-v153 .side-link.active .side-icon{background:#2e2a3f;color:#f2c795;box-shadow:none}.nexa-v153 main{max-width:1640px;padding:36px 44px 120px}.nexa-v153 .contextbar{top:78px;padding:11px 2px 15px;background:linear-gradient(180deg,rgba(11,7,16,.98),rgba(11,7,16,.74),transparent);color:#7f7890}.nexa-v153 .contextbar strong{color:#dbd9e3}.nexa-v153 .page-head{padding-bottom:22px;border-bottom:1px solid #262034}.nexa-v153 .page-head h1{font-weight:860}.nexa-v153 .section-kicker{color:#dcb07d}.nexa-v153 .card{overflow:hidden;border:1px solid #312941;border-radius:18px;background:linear-gradient(145deg,rgba(24,19,34,.98),rgba(15,11,23,.98));box-shadow:0 18px 55px rgba(0,0,0,.24)}.nexa-v153 .card::before{background:rgba(138,121,196,.045)}.nexa-v153 .card:hover{border-color:#403655}.nexa-v153 .stats{gap:10px;background:transparent;border:0}.nexa-v153 .stat{border:1px solid #312941;border-radius:14px;background:linear-gradient(145deg,#181323,#120d1a)}.nexa-v153 .control-ribbon{gap:9px;padding:9px;border-color:#312941;border-radius:18px;background:#0f0a16}.nexa-v153 .control-ribbon>div{border:1px solid #29233a;border-radius:11px;background:linear-gradient(180deg,#191423,#130e1a)}.nexa-v153 .settings{gap:22px}.nexa-v153 .settings>.card{padding:26px}.nexa-v153 .module-grid{grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:11px}.nexa-v153 .switch{min-height:68px;background:#130e1b;border-color:#312941}.nexa-v153 .switch:hover{background:#191425;border-color:#4a4161}.nexa-v153 select,.nexa-v153 textarea,.nexa-v153 input[type=text],.nexa-v153 input[type=number],.nexa-v153 input[type=url],.nexa-v153 input[type=color],.nexa-v153 input[type=password],.nexa-v153 input[type=datetime-local],.nexa-v153 input[type=search]{background:#0d0914!important;border-color:#342d46!important;color:#f3f3f7!important}.nexa-v153 select:focus,.nexa-v153 textarea:focus,.nexa-v153 input:focus{border-color:#8777b9!important;box-shadow:0 0 0 3px rgba(138,121,196,.11)!important}.nexa-v153 .btn{border:1px solid #e0b17c;background:linear-gradient(135deg,#e0ad76,#b87946);color:#1c120a;box-shadow:0 10px 24px rgba(89,51,25,.2)}.nexa-v153 .btn:hover{filter:brightness(1.07)}.nexa-v153 .btn.secondary{background:#191423;border-color:#3f3752;color:#dddbe7}.nexa-v153 .btn.green{background:linear-gradient(135deg,#8170bc,#543f88);border-color:#9282ca;color:#0b0714}.nexa-v153 .btn.danger{background:linear-gradient(135deg,#b95a65,#7d3440);border-color:#d47680;color:#ffffff}.nexa-v153 .badge{background:#151024;border-color:#3e3262;color:#a192d7}.nexa-v153 .badge.pro{background:#1b1728;border-color:#4c4665;color:#c0bad7}.nexa-v153 .badge.ultimate{background:#2a2018;border-color:#705034;color:#efc18f}.nexa-v153 .notice{background:#161023;border-color:#3c315d;color:#bfb9e0}.nexa-v153 .notice.warn{background:#261e12;border-color:#6b512e;color:#efd09a}.nexa-v153 .notice.error,.nexa-v153 .error{background:#291519;border-color:#6d333d;color:#efb8c0}.nexa-v153 .settings-jump{top:82px;border-color:#312941;background:rgba(13,9,20,.95)}.nexa-v153 .settings-jump a.active{background:#292437;box-shadow:inset 0 0 0 1px #4e4965}.nexa-v153 .owner-server,.nexa-v153 .server.card{background:linear-gradient(145deg,#171221,#110c19)}.nexa-v153 .owner-server-metrics{background:#312941;border-color:#312941}.nexa-v153 .owner-server-metric{background:#140f1d}.nexa-v153 table{border-color:#312941}.nexa-v153 thead{background:#100b17}.nexa-v153 th,.nexa-v153 td{border-color:#282337}

/* Rebuilt subscription workspace */
.billing-page{max-width:1460px;margin:auto}.billing-page-head{align-items:center}.billing-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0 0 18px}.billing-steps>div{display:flex;align-items:center;gap:12px;min-height:68px;padding:13px 16px;border:1px solid #2d263b;border-radius:14px;background:#100b17;color:#777287}.billing-steps>div.active{border-color:#453d5c;background:linear-gradient(145deg,#191425,#130e1b);color:#dedce8}.billing-steps span{display:grid;place-items:center;width:32px;height:32px;border-radius:10px;background:#1a1525;color:#837e95;font:800 10px ui-monospace,monospace}.billing-steps .active span{background:#3a2b1d;color:#efc18f}.billing-steps strong{font-size:12px}.billing-selector{display:grid;grid-template-columns:minmax(260px,.9fr) minmax(360px,1.3fr) auto;align-items:center;gap:18px;margin:0 0 18px;padding:18px 20px}.billing-selector form{display:grid;grid-template-columns:minmax(220px,1fr) auto;gap:9px;margin:0}.billing-selected-server{display:flex;align-items:center;gap:12px;min-width:0}.billing-selected-server img,.billing-selected-server>.server-icon{width:48px;height:48px;flex:0 0 48px;border:1px solid #423a58;border-radius:13px;object-fit:cover;display:grid;place-items:center;background:#1c1728}.billing-selected-server div{display:grid;min-width:0}.billing-selected-server span,.billing-selected-server small{color:var(--muted);font-size:10px}.billing-selected-server strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.billing-health{display:flex;align-items:center;gap:8px;white-space:nowrap;color:#e0b46f;font-size:11px;font-weight:850}.billing-health i{width:8px;height:8px;border-radius:50%;background:currentColor;box-shadow:0 0 12px currentColor}.billing-health.ready{color:#8a79c4}.billing-grid{grid-template-columns:minmax(290px,.58fr) minmax(640px,1.42fr);align-items:start;gap:18px}.billing-grid>section:first-child{position:sticky;top:132px}.billing-plans-shell{padding:27px}.billing-plans-shell>h2{margin-bottom:20px}.billing-plans{grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}.billing-plan{display:flex;flex-direction:column;min-height:560px;padding:22px;border:1px solid #342d46;border-radius:16px;background:linear-gradient(160deg,#1a1424,#120d19);box-shadow:inset 0 1px rgba(255,255,255,.025)}.billing-plan.featured{border-color:#745235;box-shadow:inset 0 3px #d6a16a}.billing-plan-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.billing-plan h3{margin:16px 0 2px;font-size:31px;letter-spacing:-1px}.billing-plan h3 small{color:var(--muted);font-size:12px;font-weight:700}.billing-recommended{padding:6px 8px;border:1px solid #6e4d32;border-radius:8px;background:#2c2017;color:#edc08e;font:850 9px ui-monospace,monospace;letter-spacing:.7px}.billing-feature-list{list-style:none;margin:22px 0;padding:0;border-top:1px solid #2d263c}.billing-feature-list li{padding:10px 0;border-bottom:1px solid #282337;color:#b0abc0;font-size:12px}.billing-feature-list li::before{content:'✓';margin-right:9px;color:#8a79c4;font-weight:900}.billing-plan form{display:flex;flex-direction:column;gap:10px;margin-top:auto}.billing-cycle{gap:8px;margin:0}.billing-cycle label{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:3px 8px;margin:0;padding:11px;border-color:#37304a;background:#100b17;cursor:pointer}.billing-cycle label:has(input:checked){border-color:#c18a56;background:#2a2018;box-shadow:inset 0 0 0 1px rgba(214,161,106,.2)}.billing-cycle label small{grid-column:2;color:#d09a62;font-size:9px}.billing-plan .btn{width:100%;min-height:48px}.checkout-trust{text-align:center;color:#766f88;font-size:10px;letter-spacing:.35px}.billing-client-error{margin:0!important}.btn.is-loading{cursor:wait;opacity:.86}.btn.is-loading::before{content:'';width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:nexaSpin .7s linear infinite}@keyframes nexaSpin{to{transform:rotate(360deg)}}.billing-diagnostics{margin-top:18px;padding:0}.billing-diagnostics summary{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:20px 23px;cursor:pointer;list-style:none}.billing-diagnostics summary::-webkit-details-marker{display:none}.billing-diagnostics summary>span{display:grid;gap:5px}.billing-diagnostics summary strong{font-size:17px}.billing-diagnostics summary>b{color:#d8aa75;font:850 10px ui-monospace,monospace}.billing-diagnostics[open] summary{border-bottom:1px solid #312941}.billing-diagnostics-body{padding:22px}.billing-diagnostics:not([open]) .billing-diagnostics-body{display:none}

@media(min-width:1500px){.nexa-v153 .owner-server-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:1180px){.billing-selector{grid-template-columns:1fr}.billing-selector form{grid-template-columns:1fr auto}.billing-grid{grid-template-columns:1fr}.billing-grid>section:first-child{position:static}.billing-plan{min-height:520px}}@media(max-width:900px){.nexa-v153 .topbar{height:64px}.nexa-v153 .app{grid-template-columns:1fr}.nexa-v153 .app .sidebar{top:64px;height:calc(100vh - 64px)}.nexa-v153 main{padding:24px 18px 96px}.nexa-v153 .contextbar{top:64px}.billing-steps{grid-template-columns:1fr}.billing-plans{grid-template-columns:1fr}.billing-plan{min-height:0}.billing-selector form{grid-template-columns:1fr}.billing-selector .btn{width:100%}}@media(max-width:760px){.profile-summary{display:none}.profile-menu summary{min-width:auto}.profile-hero{grid-template-columns:1fr;text-align:center}.profile-avatar-large{margin:auto}.language-grid,.readiness-grid{grid-template-columns:1fr}.billing-page-head{align-items:flex-start}.billing-page-head>.btn{width:100%}.billing-selector{padding:15px}.billing-plans-shell{padding:18px}.billing-diagnostics summary{align-items:flex-start;flex-direction:column}}

/* NEXA Azure Command — calm, desktop-first operations theme */
.footer-release{font-size:0!important}.footer-release::after{content:'NEXA 5.0 Next Generation • build 25.8.4';font-size:10px}
.nexa-v153{--primary:#4b9dff;--accent:#9b5ed8;--cyan:#78c8ff;--bg:#07101d;--panel:#0a1423;--card:#0e1b2d;--card2:#13243a;--line:#263b55;--text:#f4f8ff;--muted:#91a4bd;--red:#ff7185;--gold:#efc46b;background:radial-gradient(1050px 640px at 82% -12%,rgba(63,137,225,.22),transparent 70%),radial-gradient(820px 580px at -12% 78%,rgba(129,61,188,.10),transparent 72%),linear-gradient(150deg,#07101d 0,#091625 48%,#07111f 100%);background-attachment:fixed}.nexa-v153::before{background:linear-gradient(180deg,rgba(4,10,19,.03),rgba(4,10,19,.52))}.nexa-v153 .topbar{background:rgba(6,15,27,.9);border-bottom-color:#20344d;box-shadow:0 12px 40px rgba(0,0,0,.26)}.nexa-v153 .brand-mark{background:linear-gradient(145deg,#6fc4ff,#3578dc);color:#04101f;box-shadow:0 0 0 1px rgba(192,229,255,.3),0 13px 38px rgba(37,116,213,.25)}.nexa-v153 .brand-text span{color:#a76fe1}.nexa-v153 .live-pill{background:#180b21;border-color:#3e2459;color:#c9a9ee}.nexa-v153 .live-dot{background:#9d62d9;box-shadow:0 0 0 4px rgba(157,98,217,.09),0 0 18px rgba(157,98,217,.55)}.nexa-v153 .navlinks,.nexa-v153 .locale-switch{background:#0b1727;border-color:#253a53}.nexa-v153 .navlinks a.active,.nexa-v153 .locale-switch a.active{background:#172b44;box-shadow:inset 0 0 0 1px #315074}.nexa-v153 .app{grid-template-columns:286px minmax(0,1fr)}.nexa-v153 .sidebar{background:linear-gradient(180deg,rgba(9,20,35,.985),rgba(5,13,24,.99));border-right-color:#1f344c}.nexa-v153 .side-label{color:#6f88a7}.nexa-v153 .side-search,.nexa-v153 .server-context{border-color:#29415d;background:#0b192a}.nexa-v153 .server-context{background:linear-gradient(145deg,rgba(75,157,255,.13),rgba(155,94,216,.045))}.nexa-v153 .server-select{background:#081524!important;border-color:#2d4868!important}.nexa-v153 .side-link{color:#91a7c2}.nexa-v153 .side-link:hover{background:#10223a;border-color:#29496b}.nexa-v153 .side-link.active{background:linear-gradient(90deg,rgba(75,157,255,.20),rgba(155,94,216,.065));border-color:#32618b;box-shadow:inset 3px 0 #5fb5ff,0 10px 26px rgba(0,0,0,.12);color:#f7fbff}.nexa-v153 .side-icon{background:#12263e;border-color:#29435f}.nexa-v153 .side-link.active .side-icon{background:#1d4266;color:#8ad8ff}.nexa-v153 main{max-width:1700px;padding:38px 46px 120px}.nexa-v153 .contextbar{background:linear-gradient(180deg,rgba(7,16,29,.985),rgba(7,16,29,.74),transparent);color:#7991ae}.nexa-v153 .contextbar strong{color:#dceaff}.nexa-v153 .page-head{border-bottom-color:#203750}.nexa-v153 .section-kicker{color:#70c8ff}.nexa-v153 .card{border-color:#263e5a;background:linear-gradient(145deg,rgba(15,30,49,.98),rgba(9,20,35,.98));box-shadow:0 22px 68px rgba(0,0,0,.25)}.nexa-v153 .card::before{display:block;background:rgba(75,157,255,.055)}.nexa-v153 .card:hover{border-color:#355b7f}.nexa-v153 .stat{border-color:#28435f;background:linear-gradient(145deg,#11263e,#0b1b2d)}.nexa-v153 .control-ribbon{border-color:#28415d;background:#081624}.nexa-v153 .control-ribbon>div{border-color:#213a55;background:linear-gradient(180deg,#11263d,#0b1a2c)}.nexa-v153 .settings-jump{border-color:#2a4664;background:rgba(8,21,36,.96);box-shadow:0 14px 45px rgba(0,0,0,.25)}.nexa-v153 .settings-jump a{color:#91a9c4}.nexa-v153 .settings-jump a:hover,.nexa-v153 .settings-jump a.active{background:#183450;color:#ffffff;box-shadow:inset 0 0 0 1px #396589}.nexa-v153 .switch{background:#0c1c2e;border-color:#263f5b}.nexa-v153 .switch:hover{background:#112740;border-color:#3a6389}.nexa-v153 select,.nexa-v153 textarea,.nexa-v153 input[type=text],.nexa-v153 input[type=number],.nexa-v153 input[type=url],.nexa-v153 input[type=color],.nexa-v153 input[type=password],.nexa-v153 input[type=datetime-local],.nexa-v153 input[type=search]{background:#071523!important;border-color:#2a4563!important;color:#f4f8ff!important}.nexa-v153 select:focus,.nexa-v153 textarea:focus,.nexa-v153 input:focus{border-color:#58aaff!important;box-shadow:0 0 0 3px rgba(75,157,255,.13)!important}.nexa-v153 .btn{border-color:#6db8ff;background:linear-gradient(135deg,#58abff,#3474d0);color:#ffffff;box-shadow:0 11px 28px rgba(38,105,191,.24)}.nexa-v153 .btn.secondary{background:#11243a;border-color:#31506f;color:#dceaff}.nexa-v153 .btn.green{background:linear-gradient(135deg,#9d62d9,#672e9f);border-color:#b078ea;color:#0d0417}.nexa-v153 .badge{background:#0c2928;border-color:#4c2b67;color:#ba8ee6}.nexa-v153 .badge.pro{background:#112c48;border-color:#35658f;color:#9ed3ff}.nexa-v153 .badge.ultimate{background:#182844;border-color:#4c6896;color:#bfd7ff}.nexa-v153 .notice{background:#0d2928;border-color:#452961;color:#ceb7e9}.nexa-v153 .notice.warn{background:#2b2414;border-color:#6d582d;color:#f0d79c}.nexa-v153 .notice.error,.nexa-v153 .error{background:#2a151d;border-color:#753344;color:#ffc1cc}.nexa-v153 .owner-server,.nexa-v153 .server.card{background:linear-gradient(145deg,#10243a,#091929)}.nexa-v153 .owner-server-metrics{background:#29425e;border-color:#29425e}.nexa-v153 .owner-server-metric{background:#0d1d30}.nexa-v153 .profile-menu[open] summary,.nexa-v153 .profile-menu summary:hover{background:#10243a;border-color:#315273}.nexa-v153 .profile-popover{background:rgba(8,20,34,.99);border-color:#315273}.nexa-v153 .profile-popover a:hover{background:#142c47}.nexa-v153 .language-card,.nexa-v153 .readiness-item{background:#0c1d30;border-color:#29435f}.nexa-v153 table{border-color:#29435f}.nexa-v153 thead{background:#091726}.nexa-v153 th,.nexa-v153 td{border-color:#213950}.nexa-v153 .savebar{border-color:#315371;background:rgba(7,18,31,.96);box-shadow:0 20px 62px rgba(0,0,0,.42)}.nexa-v153 .billing-steps>div{border-color:#263f5b;background:#0c1b2d}.nexa-v153 .billing-steps>div.active{border-color:#37638a;background:linear-gradient(145deg,#132b45,#0d1e32)}.nexa-v153 .billing-plan{border-color:#2b4765;background:linear-gradient(160deg,#10243a,#09192a)}.nexa-v153 .billing-plan.featured{border-color:#4b82b3;box-shadow:inset 0 3px #5eafff}.nexa-v153 .billing-cycle label{border-color:#2d4a69;background:#0a192a}.nexa-v153 .billing-cycle label:has(input:checked){border-color:#4e91ca;background:#122b47}.nexa-v153 .billing-feature-list{border-color:#263f5b}.nexa-v153 .billing-feature-list li{border-color:#213950}.nexa-v153 .billing-feature-list li::before{color:#9d62d9}
@media(min-width:1500px){.nexa-v153 .guild-settings.view-control .settings{grid-template-columns:repeat(12,minmax(0,1fr));align-items:start}.nexa-v153 .guild-settings.view-control .settings>.card{grid-column:span 6}.nexa-v153 .guild-settings.view-control .settings>#modules,.nexa-v153 .guild-settings.view-control .settings>#tickets,.nexa-v153 .guild-settings.view-control .settings>#anti-raid,.nexa-v153 .guild-settings.view-control .settings>#protection,.nexa-v153 .guild-settings.view-control .settings>#channels,.nexa-v153 .guild-settings.view-control .settings>#roles,.nexa-v153 .guild-settings.view-control .settings>#messages,.nexa-v153 .guild-settings.view-control .settings>#branding,.nexa-v153 .guild-settings.view-control .settings>.savebar{grid-column:1/-1}}

/* NEXA Platform 20 */
.page-platform main,.page-platform .public-main{max-width:1600px}.platform-v20{display:grid;gap:88px;width:100%;min-width:0;padding:30px 0 70px;overflow:hidden}.platform-hero-v20{position:relative;display:grid;grid-template-columns:minmax(0,1.08fr) minmax(430px,.92fr);gap:42px;align-items:center;min-height:620px;padding:64px;border:1px solid #294c6c;border-radius:34px;background:radial-gradient(740px 440px at 92% 4%,rgba(61,161,235,.22),transparent 70%),radial-gradient(500px 380px at 1% 100%,rgba(143,75,221,.1),transparent 72%),linear-gradient(145deg,#0b1c30,#071321 70%);box-shadow:0 40px 130px rgba(0,0,0,.38)}.platform-hero-v20::before{content:'';position:absolute;inset:0;pointer-events:none;opacity:.22;background-image:linear-gradient(rgba(132,195,240,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(132,195,240,.07) 1px,transparent 1px);background-size:42px 42px;mask-image:linear-gradient(90deg,#000000,transparent 72%)}.platform-hero-copy{position:relative;z-index:2}.platform-eyebrow{display:inline-flex;align-items:center;gap:9px;padding:8px 11px;border:1px solid #356184;border-radius:999px;background:rgba(44,111,158,.12);color:#9ddcff;font:900 10px ui-monospace,monospace;letter-spacing:1.15px}.platform-eyebrow i{width:7px;height:7px;border-radius:50%;background:#9f66e0;box-shadow:0 0 16px #9f66e0}.platform-hero-copy h1{max-width:820px;margin:22px 0 18px;font-size:clamp(50px,6vw,88px);line-height:.94;letter-spacing:-4.5px}.platform-hero-copy h1 span{background:linear-gradient(100deg,#7dc9ff,#a872e5 72%);-webkit-background-clip:text;color:transparent}.platform-hero-copy>p{max-width:720px;margin:0;color:#9db1c7;font-size:18px;line-height:1.7}.platform-proof{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:30px;color:#8ea4b9;font-size:11px;font-weight:800}.platform-proof span{display:flex;align-items:center;gap:7px}.platform-proof b{display:grid;place-items:center;width:19px;height:19px;border:1px solid #523473;border-radius:6px;background:#1e0c2b;color:#af7ee4}.platform-map{position:relative;z-index:2;overflow:hidden;border:1px solid #315574;border-radius:26px;background:linear-gradient(160deg,rgba(14,35,57,.96),rgba(6,18,31,.98));box-shadow:0 35px 85px rgba(0,0,0,.36)}.platform-map-bar{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:14px 17px;border-bottom:1px solid #27455f;background:#0c1d30;color:#7896b0;font:900 9px ui-monospace,monospace;letter-spacing:.8px}.platform-map-bar b{display:flex;align-items:center;gap:7px;color:#ab80da}.platform-map-bar b i{width:7px;height:7px;border-radius:50%;background:#9f66df;box-shadow:0 0 13px #9f66df}.platform-orbit{position:relative;display:grid;place-items:center;height:360px;background:radial-gradient(circle at center,rgba(74,160,224,.14),transparent 62%)}.orbit-ring{position:absolute;border:1px solid rgba(105,190,245,.2);border-radius:50%}.ring-one{width:260px;height:260px}.ring-two{width:185px;height:185px;border-color:rgba(154,95,222,.18)}.ring-one::after,.ring-two::after{content:'';position:absolute;width:9px;height:9px;border-radius:50%;background:#6fd5ff;box-shadow:0 0 17px #6fd5ff}.ring-one::after{left:21px;top:47px}.ring-two::after{right:9px;bottom:48px;background:#a671e2;box-shadow:0 0 17px #a671e2}.platform-core{position:relative;z-index:3;display:grid;place-items:center;align-content:center;width:128px;height:128px;border:1px solid #4d86ad;border-radius:38px;background:linear-gradient(145deg,#173b5b,#0a2035);box-shadow:inset 0 0 35px rgba(84,190,255,.12),0 0 55px rgba(57,158,224,.2)}.platform-core small{color:#89aeca;font:900 8px ui-monospace,monospace;letter-spacing:1px}.platform-core strong{font-size:54px;line-height:1;color:#e9f7ff}.platform-core span{color:#a46ee0;font:900 10px ui-monospace,monospace}.orbit-node{position:absolute;z-index:4;padding:6px 9px;border:1px solid #305675;border-radius:8px;background:#0a1d31;color:#8fb9d6;font:900 8px ui-monospace,monospace;letter-spacing:.7px;box-shadow:0 10px 24px rgba(0,0,0,.3)}.node-shield{left:13%;top:21%}.node-ai{right:14%;top:27%;border-color:#563b71;color:#ac83db}.node-data{left:21%;bottom:15%}.platform-map-metrics{display:grid;grid-template-columns:repeat(3,1fr);border-top:1px solid #27455f}.platform-map-metrics>div{display:grid;gap:2px;padding:16px;border-right:1px solid #27455f}.platform-map-metrics>div:last-child{border-right:0}.platform-map-metrics strong{font-size:23px}.platform-map-metrics span{color:#7590a8;font-size:9px;text-transform:uppercase;letter-spacing:.7px}.platform-section{display:grid;gap:25px;min-width:0}.platform-section-head{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,.65fr);gap:42px;align-items:end}.platform-section-head>div>span,.platform-final>div>span{color:#73c9ff;font:900 10px ui-monospace,monospace;letter-spacing:1.2px}.platform-section-head h2,.platform-final h2{max-width:870px;margin:7px 0 0;font-size:clamp(34px,4.2vw,57px);line-height:1.02;letter-spacing:-2.5px}.platform-section-head>p{margin:0;color:#8fa4ba;font-size:15px;line-height:1.7}.platform-system-grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:14px}.platform-system{--system:#63b8ff;position:relative;display:flex;flex-direction:column;min-width:0;min-height:285px;grid-column:span 4;padding:24px;border:1px solid #29435e;border-radius:21px;background:radial-gradient(300px 190px at 100% 0,color-mix(in srgb,var(--system) 11%,transparent),transparent 70%),linear-gradient(145deg,#0e2136,#091828);box-shadow:0 20px 55px rgba(0,0,0,.22);transition:.2s transform,.2s border-color}.platform-system:hover{transform:translateY(-4px);border-color:color-mix(in srgb,var(--system) 55%,#29435e)}.platform-system.system-featured{grid-column:span 8;min-height:315px}.system-top{display:flex;align-items:center;justify-content:space-between;gap:12px}.system-code{display:grid;place-items:center;width:43px;height:43px;border:1px solid color-mix(in srgb,var(--system) 55%,#29435e);border-radius:13px;background:color-mix(in srgb,var(--system) 12%,#0b1928);color:color-mix(in srgb,var(--system) 75%,white);font:950 11px ui-monospace,monospace}.system-state{display:flex;align-items:center;gap:6px;color:#6f8ba2;font:900 8px ui-monospace,monospace;letter-spacing:.7px}.system-state i{width:6px;height:6px;border-radius:50%;background:#a06bdc;box-shadow:0 0 10px #a06bdc}.platform-system h3{margin:22px 0 9px;font-size:25px;letter-spacing:-.8px}.platform-system p{max-width:680px;margin:0;color:#91a7bc;font-size:13px;line-height:1.7}.system-tags{display:flex;flex-wrap:wrap;gap:7px;margin-top:auto;padding-top:22px}.system-tags span{padding:6px 8px;border:1px solid color-mix(in srgb,var(--system) 25%,#29435e);border-radius:8px;background:color-mix(in srgb,var(--system) 6%,#0a1827);color:#91a8bb;font:800 9px ui-monospace,monospace}.system-primary{--system:#69caff}.system-shield{--system:#a36fe2}.system-cyan{--system:#56d6ec}.system-violet{--system:#a78bfa}.system-blue{--system:#6a9cff}.system-gold{--system:#e7bc6c}.system-mint{--system:#8265d5}.system-rose{--system:#ea86a8}.system-slate{--system:#9aaec3}.platform-flow{padding:35px;border:1px solid #29465f;border-radius:28px;background:linear-gradient(145deg,#0c1d30,#081521)}.platform-flow-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.platform-flow-step{display:grid;grid-template-columns:auto 1fr;gap:13px;min-width:0;padding:18px;border:1px solid #273f57;border-radius:16px;background:#091827}.platform-flow-step>span{display:grid;place-items:center;width:36px;height:36px;border:1px solid #366083;border-radius:11px;background:#102b45;color:#7ed0ff;font:900 10px ui-monospace,monospace}.platform-flow-step h3{margin:1px 0 5px;font-size:15px}.platform-flow-step p{margin:0;color:#7f96aa;font-size:11px;line-height:1.55}.platform-final{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:35px;align-items:center;padding:48px;border:1px solid #513571;border-radius:28px;background:radial-gradient(500px 240px at 90% 20%,rgba(156,98,218,.15),transparent 72%),linear-gradient(135deg,#0d292a,#091d29)}.platform-final p{max-width:800px;margin:13px 0 0;color:#93aaa9}.platform-final .actions{justify-content:flex-end;margin:0}.page-platform .contextbar{margin-bottom:8px}@media(max-width:1250px){.platform-hero-v20{grid-template-columns:1fr;padding:48px}.platform-map{max-width:720px}.platform-system{grid-column:span 6}.platform-system.system-featured{grid-column:span 12}.platform-flow-grid{grid-template-columns:repeat(2,1fr)}}@media(max-width:850px){.platform-v20{gap:58px;padding-top:16px}.platform-hero-v20{padding:34px 25px;border-radius:24px;min-height:0}.platform-hero-copy h1{letter-spacing:-3px}.platform-section-head,.platform-final{grid-template-columns:1fr}.platform-section-head{gap:15px}.platform-system,.platform-system.system-featured{grid-column:span 12;min-height:250px}.platform-final .actions{justify-content:flex-start}.platform-map-bar{align-items:flex-start;flex-direction:column}.platform-orbit{height:320px}}@media(max-width:560px){.platform-hero-v20{padding:28px 18px}.platform-hero-copy h1{font-size:43px;letter-spacing:-2.4px}.platform-hero-copy>p{font-size:15px}.platform-map-metrics{grid-template-columns:1fr}.platform-map-metrics>div{border-right:0;border-bottom:1px solid #27455f}.platform-map-metrics>div:last-child{border-bottom:0}.platform-flow{padding:20px 15px}.platform-flow-grid{grid-template-columns:1fr}.platform-final{padding:30px 22px}.platform-system{padding:20px}.platform-proof{display:grid}.ring-one{width:230px;height:230px}.ring-two{width:165px;height:165px}.platform-core{width:110px;height:110px;border-radius:31px}}

/* NEXA OS Studio 20 */
.os-studio{display:grid;gap:20px}.os-studio-hero{position:relative;overflow:hidden;min-height:320px;padding:48px;border:1px solid #315576;border-radius:30px;background:radial-gradient(600px 340px at 85% 18%,rgba(89,190,255,.22),transparent 68%),radial-gradient(480px 300px at 12% 100%,rgba(149,86,224,.12),transparent 70%),linear-gradient(135deg,#0b1c31,#081421 72%);box-shadow:0 34px 100px rgba(0,0,0,.35);display:flex;align-items:center}.os-studio-hero>div:first-child{position:relative;z-index:2;max-width:850px}.os-version{display:inline-flex;padding:7px 11px;border:1px solid #397499;border-radius:999px;background:rgba(66,161,220,.1);color:#8bd8ff;font:900 10px ui-monospace,monospace;letter-spacing:1.3px}.os-studio-hero h1{margin:19px 0 12px;font-size:clamp(44px,6vw,76px);line-height:.95;letter-spacing:-4px}.os-studio-hero h1 em{font-style:normal;background:linear-gradient(100deg,#6cc6ff,#a26fe4);-webkit-background-clip:text;color:transparent}.os-studio-hero p{max-width:760px;margin:0;color:#a5b9cf;font-size:17px}.os-studio-pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:26px}.os-studio-pills span{padding:7px 10px;border:1px solid #294964;border-radius:9px;background:#0a1828;color:#8faac2;font:800 9px ui-monospace,monospace;letter-spacing:.8px}.os-orbit{position:absolute;right:75px;top:50%;width:170px;height:170px;transform:translateY(-50%);display:grid;place-items:center;border:1px solid rgba(111,214,255,.22);border-radius:50%;box-shadow:0 0 80px rgba(69,164,224,.15)}.os-orbit::before,.os-orbit::after{content:'';position:absolute;border:1px solid rgba(161,105,224,.17);border-radius:50%}.os-orbit::before{inset:-28px}.os-orbit::after{inset:32px}.os-orbit i{position:absolute;width:12px;height:12px;border-radius:50%;background:#a370e1;box-shadow:0 0 22px #a370e1;animation:osOrbit 6s linear infinite;transform-origin:0 85px}.os-orbit b{font-size:68px;letter-spacing:-5px;color:#dff5ff}.os-orbit span{position:absolute;right:17px;bottom:18px;color:#a370e1;font:900 13px ui-monospace,monospace}@keyframes osOrbit{to{transform:rotate(360deg)}}.studio-owner-lock{padding:13px 16px;border:1px solid #2c4a64;border-radius:13px;background:#0b1928;color:#97abc1;font-size:12px}.studio-steps{position:sticky;top:128px;z-index:8;display:grid;grid-template-columns:repeat(4,1fr);gap:8px;padding:8px;border:1px solid #284760;border-radius:17px;background:rgba(7,19,31,.92);backdrop-filter:blur(18px)}.studio-steps a{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:11px;text-decoration:none;color:#8fa7bd}.studio-steps a:hover{background:#112a43;color:#ffffff}.studio-steps b{display:grid;place-items:center;width:30px;height:30px;border:1px solid #315979;border-radius:9px;color:#75caff;font:900 10px ui-monospace,monospace}.studio-steps span{font-size:12px;font-weight:850}.studio-builder,.studio-preview{padding:30px;border:1px solid #294a65;border-radius:24px;background:linear-gradient(145deg,rgba(12,29,47,.98),rgba(7,19,31,.98));box-shadow:0 24px 70px rgba(0,0,0,.26)}.studio-builder-copy{max-width:800px;margin-bottom:24px}.studio-builder-copy h2{margin:5px 0;font-size:32px}.studio-builder-copy p{margin:0;color:var(--muted)}.studio-prompt{display:grid;gap:8px}.studio-prompt>span,.studio-control-row label{font-size:12px;font-weight:850;color:#c8d9e8}.studio-prompt textarea{min-height:170px;font-size:15px;line-height:1.65}.studio-prompt small{color:#718ba2}.studio-block{margin-top:28px;padding-top:24px;border-top:1px solid #223d54}.studio-block-head{display:flex;gap:13px;align-items:flex-start;margin-bottom:15px}.studio-block-head>span{display:grid;place-items:center;width:38px;height:38px;border:1px solid #32638a;border-radius:11px;background:#102b45;color:#76cbff;font:900 11px ui-monospace,monospace}.studio-block-head h3{margin:0}.studio-block-head p{margin:2px 0 0;color:var(--muted);font-size:12px}.studio-template-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.studio-template input,.studio-feature input{position:absolute;opacity:0;pointer-events:none}.studio-template>span{display:grid;min-height:132px;padding:16px;border:1px solid #29445d;border-radius:15px;background:#091827;cursor:pointer;transition:.18s}.studio-template>span:hover{transform:translateY(-2px);border-color:#42739a}.studio-template input:checked+span{border-color:#64bfff;background:linear-gradient(145deg,#123252,#0c2239);box-shadow:inset 0 0 0 1px rgba(104,198,255,.2),0 12px 30px rgba(31,110,168,.18)}.studio-template i{font-style:normal;font-size:24px;color:#a474d9}.studio-template strong{margin-top:8px}.studio-template small{color:#8299ae;font-size:10px;line-height:1.35}.studio-feature-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.studio-feature>span{position:relative;display:flex;align-items:center;gap:9px;min-height:54px;padding:12px 42px 12px 13px;border:1px solid #29445d;border-radius:13px;background:#091827;cursor:pointer;font-size:12px}.studio-feature strong{font-size:11px}.studio-feature i{position:absolute;right:13px;width:28px;height:16px;border-radius:999px;background:#233a4d}.studio-feature i::after{content:'';position:absolute;left:3px;top:3px;width:10px;height:10px;border-radius:50%;background:#7890a3;transition:.18s}.studio-feature input:checked+span{border-color:#5c347a;background:#0c282a}.studio-feature input:checked+span i{background:#572b80}.studio-feature input:checked+span i::after{left:15px;background:#bc8ff1}.studio-control-row{display:grid;grid-template-columns:minmax(170px,.6fr) minmax(170px,.6fr) minmax(240px,1fr);align-items:end;gap:12px;margin-top:24px}.studio-control-row label{display:grid;gap:7px}.studio-generate{min-height:50px;font-size:13px}.studio-generate span{font-size:18px}.studio-preview-head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;padding-bottom:22px;border-bottom:1px solid #26455e}.studio-preview-head h2{margin:5px 0 3px;font-size:34px}.studio-preview-head p{margin:0;color:var(--muted)}.studio-hash{display:grid;gap:4px;text-align:right}.studio-hash span{color:#6f899f;font:800 9px ui-monospace,monospace}.studio-hash code{padding:8px 10px;border:1px solid #315979;border-radius:10px;background:#091725;color:#8bd6ff}.studio-simulation{display:grid;grid-template-columns:170px 1fr;gap:25px;margin:22px 0;padding:22px;border:1px solid #2d5c5a;border-radius:20px;background:linear-gradient(145deg,#0b2929,#0a2025)}.studio-simulation.warning{border-color:#6b5b31;background:linear-gradient(145deg,#292313,#181b1c)}.studio-simulation.blocked{border-color:#723746;background:linear-gradient(145deg,#2b1720,#171923)}.studio-score{position:relative;display:grid;place-items:center;align-content:center;width:140px;height:140px;border-radius:50%;background:radial-gradient(circle at center,#0c1d2b 55%,transparent 57%),conic-gradient(#9e65db calc(var(--score)*1%),#24384a 0);box-shadow:0 0 35px rgba(125,66,184,.13)}.studio-score strong{font-size:39px;line-height:1}.studio-score span{margin-top:4px;color:#8f83a1;font:800 8px ui-monospace,monospace}.studio-sim-body h3{margin:3px 0}.studio-sim-body>p{margin:0 0 14px;color:#91a9b9}.studio-diff{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.studio-diff>div{display:grid;padding:12px;border:1px solid #2b4b5d;border-radius:12px;background:rgba(6,17,27,.45)}.studio-diff b{font-size:20px;color:#a87ddf}.studio-diff span{font-size:11px;font-weight:800}.studio-diff small{color:#718b9c;font-size:9px}.studio-diff .safe b{color:#b182e6}.studio-metrics{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:18px 0}.studio-metrics>div{display:grid;padding:15px;border:1px solid #29465f;border-radius:14px;background:#0a1929}.studio-metrics strong{font-size:24px}.studio-metrics span{color:#8098ad;font-size:10px;text-transform:uppercase}.studio-modules{display:flex;align-items:center;justify-content:space-between;gap:18px}.studio-modules>div:last-child{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:7px}.studio-modules>div:last-child span{padding:6px 9px;border:1px solid #502f6b;border-radius:8px;background:#0d2b2a;color:#b68ae6;font:800 9px ui-monospace,monospace}.studio-blueprint-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:18px 0}.studio-category{overflow:hidden;border:1px solid #29465f;border-radius:17px;background:#091827}.studio-category-head{display:flex;align-items:center;gap:12px;padding:15px;border-bottom:1px solid #263f57;background:linear-gradient(90deg,#112a44,#0b1d30)}.studio-category-head>span{color:#69c6ff;font:900 19px ui-monospace,monospace}.studio-category-head small{color:#6e879c;font:800 8px ui-monospace,monospace}.studio-category-head h3{margin:1px 0 0;font-size:14px}.studio-channel-list{display:grid}.studio-channel-list>div{display:grid;grid-template-columns:24px 1fr auto;align-items:center;gap:8px;padding:10px 13px;border-bottom:1px solid #1d3347}.studio-channel-list>div:last-child{border-bottom:0}.studio-channel-list i{color:#68c7ff;font-style:normal}.studio-channel-list span{display:grid}.studio-channel-list strong{font-size:11px}.studio-channel-list small{color:#6e879d;font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.studio-channel-list b{color:#6b859a;font:800 8px ui-monospace,monospace}.studio-color{display:inline-block;width:9px;height:9px;margin-right:8px;border-radius:50%}.studio-deploy{display:grid;grid-template-columns:1fr minmax(340px,.75fr);gap:24px;margin-top:18px;padding:25px;border:1px solid #523472;border-radius:20px;background:linear-gradient(135deg,#0d2d2b,#0a2027)}.studio-deploy h3{margin:4px 0}.studio-deploy p{margin:0;color:#9f91aa}.studio-deploy form{display:grid;grid-template-columns:1fr auto;align-items:end;gap:10px}.studio-deploy label{display:grid;gap:6px;font-size:11px;font-weight:800}.studio-deploy .btn[disabled]{opacity:.45;cursor:not-allowed;filter:grayscale(.5)}.studio-two-col{display:grid;grid-template-columns:1fr 1fr;gap:15px}.studio-last form{display:grid;grid-template-columns:1fr auto;align-items:end;gap:10px;margin-top:16px}.studio-last form label{display:grid;gap:6px;font-size:11px;font-weight:800}.studio-history{display:grid}.studio-history-row{display:grid;grid-template-columns:34px 1fr auto auto;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid #223a51}.studio-history-row:last-child{border-bottom:0}.studio-history-row>span{color:#6ebff1;font:900 10px ui-monospace,monospace}.studio-history-row>div{display:grid}.studio-history-row strong{font-size:11px}.studio-history-row small{color:#70889e;font-size:9px}.studio-history-row code{color:#ab82d7;font-size:9px}.studio-history-row>b{color:#849cb1;font:800 9px ui-monospace,monospace}.studio-empty{border-style:dashed!important;background:#0a1928!important;color:#8aa2b8!important}
@media(max-width:1250px){.os-orbit{opacity:.35;right:30px}.studio-template-grid,.studio-feature-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.studio-two-col{grid-template-columns:1fr}.studio-simulation{grid-template-columns:140px 1fr}.studio-score{width:120px;height:120px}}@media(max-width:760px){.os-studio-hero{min-height:0;padding:28px 22px}.os-orbit{display:none}.os-studio-hero h1{font-size:45px}.studio-steps{position:static;grid-template-columns:repeat(2,1fr)}.studio-builder,.studio-preview{padding:19px}.studio-template-grid,.studio-feature-grid,.studio-blueprint-grid{grid-template-columns:1fr}.studio-control-row,.studio-deploy,.studio-deploy form,.studio-last form{grid-template-columns:1fr}.studio-simulation{grid-template-columns:1fr}.studio-score{margin:auto}.studio-diff,.studio-metrics{grid-template-columns:repeat(2,1fr)}.studio-preview-head,.studio-modules{align-items:flex-start;flex-direction:column}.studio-hash{text-align:left}.studio-history-row{grid-template-columns:30px 1fr auto}.studio-history-row>b{display:none}}
@media(max-width:900px){.nexa-v153 .app{grid-template-columns:minmax(0,1fr)}.nexa-v153 .app>main{width:100%;min-width:0;max-width:none;margin:0;padding:24px 16px 80px}.nexa-v153 .app main .grid,.nexa-v153 .app main .field-grid,.nexa-v153 .app main .settings{grid-template-columns:minmax(0,1fr)}.nexa-v153 .app main .span2{grid-column:auto}}
/* NEXA 25.8.4 — restrained operations interface. Visual-only overrides. */
body.nexa-v153{--primary:#7199bd;--accent:#7d6eaf;--cyan:#88a9bf;--bg:#0e141a;--panel:#141c23;--card:#19232c;--card2:#202b35;--line:#303d47;--text:#e8edf0;--muted:#9aa8b1;--red:#d9787e;--gold:#d6b36f;background:#0e141a!important;background-image:none!important;background-attachment:scroll}
body.nexa-v153::before{display:none}
.nexa-v153 .topbar{background:#111920!important;border-bottom-color:#29343d;backdrop-filter:none;-webkit-backdrop-filter:none}
.nexa-v153 .sidebar{background:#111920!important;border-right-color:#29343d}
.nexa-v153 .app,.nexa-v153 .app>main{background:transparent}
.nexa-v153 .card,.nexa-v153 .stat,.nexa-v153 .panel,.nexa-v153 .section-card,.nexa-v153 .owner-server{background:#151e26!important;border-color:#2b3842;border-radius:14px;box-shadow:0 5px 16px rgba(0,0,0,.12)}
.nexa-v153 .card:hover,.nexa-v153 .owner-server:hover{transform:none;box-shadow:0 7px 18px rgba(0,0,0,.18)}
.nexa-v153 .btn,.nexa-v153 button,.nexa-v153 input,.nexa-v153 select,.nexa-v153 textarea{box-shadow:none}
.nexa-v153 .btn,.nexa-v153 button{transition:background-color .14s ease,border-color .14s ease,color .14s ease}
.nexa-v153 .btn.primary,.nexa-v153 button.primary{background:#315b78;border-color:#426d8b;color:#f4f8fb}
.nexa-v153 .btn.primary:hover,.nexa-v153 button.primary:hover{background:#3a698a;transform:none;box-shadow:none}
.nexa-v153 input,.nexa-v153 select,.nexa-v153 textarea{background:#10171d;border-color:#34424d;color:#e8edf0}
.nexa-v153 input:focus,.nexa-v153 select:focus,.nexa-v153 textarea:focus{border-color:#7199bd;box-shadow:0 0 0 2px rgba(113,153,189,.17)}
.nexa-v153 :focus-visible{outline:2px solid #82a9c7;outline-offset:2px}
.nexa-v153 .desktop-owner-nav,.nexa-v153 .settings-jump{background:#141c23;border-color:#303d47;backdrop-filter:none;-webkit-backdrop-filter:none;box-shadow:0 4px 12px rgba(0,0,0,.13)}
.nexa-v153 h1,.nexa-v153 h2,.nexa-v153 h3,.nexa-v153 .brand-text{letter-spacing:normal;text-shadow:none}
.nexa-v153 h1,.nexa-v153 h2{background:none;-webkit-text-fill-color:currentColor}
.nexa-v153 .badge,.nexa-v153 .badge.pro,.nexa-v153 .badge.ultimate{background:#26343d;color:#b8c8d2}
.nexa-v153 .live-pill{box-shadow:none}
.nexa-v153 .profile-popover,.nexa-v153 .modal,.nexa-v153 .dropdown-menu{backdrop-filter:none;-webkit-backdrop-filter:none;background:#172129;border-color:#34424d;box-shadow:0 12px 30px rgba(0,0,0,.3)}
.nexa-v153 .table-wrap{border-color:#303d47;border-radius:12px}
.nexa-v153 table th{background:#18232b;color:#aab8c0}
.nexa-v153 table tr:hover td{background:rgba(255,255,255,.025)}
@media(prefers-reduced-motion:reduce){.nexa-v153 *,.nexa-v153 *::before,.nexa-v153 *::after{scroll-behavior:auto!important;animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
.nexa-v153 .control-ribbon{background:#151e26!important;border-color:#2b3842;box-shadow:none;border-radius:12px}
.nexa-v153 .control-ribbon>div{background:transparent!important;border-color:#2b3842}
.nexa-v153 .stats{background:#2b3842;border-color:#2b3842;border-radius:12px}
.nexa-v153 .stat{background:#151e26!important;box-shadow:none!important}
.nexa-v153 .brand-mark{background:#315b78!important;color:#eef4f7!important;box-shadow:none!important}
.nexa-v153 .side-link.active{background:#1b2831;border-color:#34444e;box-shadow:none}
.nexa-v153 .side-link.active .side-icon{background:#263843;box-shadow:none}
.nexa-v153 .btn,.nexa-v153 .btn::before,.nexa-v153 button{background-image:none!important}
.nexa-v153 .section-kicker,.nexa-v153 .stat-label,.nexa-v153 .control-ribbon small{letter-spacing:.08em}

/* NEXA 25.8.4 — complete sober palette refresh; layout and behavior unchanged. */
:root{--bg:#f2f4f5;--panel:#ffffff;--card:#ffffff;--card2:#edeef1;--line:#d8d9e0;--text:#21202b;--muted:#696876;--primary:#3a315e;--accent:#443678;--cyan:#5e5278;--red:#b34e54;--gold:#8e6b31;--shadow:0 5px 16px rgba(29,26,44,.07);color-scheme:light}
html[data-n5-theme=light]{--bg:#f2f4f5;--panel:#ffffff;--card:#ffffff;--card2:#edeef1;--line:#d8d9e0;--text:#21202b;--muted:#696876;--primary:#3a315e;--accent:#443678;--cyan:#5e5278;--red:#b34e54;--gold:#8e6b31;--shadow:0 5px 16px rgba(29,26,44,.07);color-scheme:light}
html[data-n5-theme=dark]{--bg:#131119;--panel:#1b1922;--card:#21202b;--card2:#292836;--line:#3b3a4a;--text:#edeef3;--muted:#a5a5b2;--primary:#8384a8;--accent:#827bc4;--cyan:#a7a1c3;--red:#e28a8d;--gold:#d8bd82;--shadow:0 6px 20px rgba(0,0,0,.2);color-scheme:dark}
body.nexa-v153{--bg:#f2f4f5;--panel:#ffffff;--card:#ffffff;--card2:#edeef1;--line:#d8d9e0;--text:#21202b;--muted:#696876;--primary:#3a315e;--accent:#443678;--cyan:#5e5278;--red:#b34e54;--gold:#8e6b31;--shadow:0 5px 16px rgba(29,26,44,.07);background:var(--bg)!important;background-image:none!important;color:var(--text)!important;color-scheme:light}
html[data-n5-theme=dark] body.nexa-v153{--bg:#131119;--panel:#1b1922;--card:#21202b;--card2:#292836;--line:#3b3a4a;--text:#edeef3;--muted:#a5a5b2;--primary:#8384a8;--accent:#827bc4;--cyan:#a7a1c3;--red:#e28a8d;--gold:#d8bd82;--shadow:0 6px 20px rgba(0,0,0,.2);color-scheme:dark}
.nexa-v153::before{display:none!important}
.nexa-v153 .topbar,.nexa-v153 .sidebar,.nexa-v153 .contextbar{background:var(--panel)!important;border-color:var(--line)!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
.nexa-v153 .app,.nexa-v153 .app>main,.nexa-v153 .main-shell,.nexa-v153 .public-main{background:var(--bg)!important;color:var(--text)!important}
.nexa-v153 .card,.nexa-v153 .section,.nexa-v153 .stat,.nexa-v153 .panel,.nexa-v153 .owner-server,.nexa-v153 .control-ribbon,.nexa-v153 .settings-jump,.nexa-v153 .desktop-owner-nav,.nexa-v153 .owner-search,.nexa-v153 .server-context,.nexa-v153 .side-search{background:var(--panel)!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:var(--shadow)!important}
.nexa-v153 .control-ribbon>div,.nexa-v153 .owner-server-metric,.nexa-v153 .n5-tabs,.nexa-v153 .n5-tabs a,.nexa-v153 .settings-jump a{background:var(--card2)!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important;backdrop-filter:none!important}
.nexa-v153 .stats{background:var(--line)!important;border-color:var(--line)!important}
.nexa-v153 .topbar a,.nexa-v153 .side-link,.nexa-v153 .breadcrumb,.nexa-v153 .page-head,.nexa-v153 p,.nexa-v153 label,.nexa-v153 td,.nexa-v153 th{color:var(--text)}
.nexa-v153 .muted,.nexa-v153 .help,.nexa-v153 .stat-label,.nexa-v153 .server-context-label,.nexa-v153 .owner-server-metric span{color:var(--muted)!important}
.nexa-v153 h1,.nexa-v153 h2,.nexa-v153 h3,.nexa-v153 h4,.nexa-v153 .brand-text{color:var(--text)!important;background:none!important;-webkit-text-fill-color:currentColor!important;text-shadow:none!important;letter-spacing:normal}
.nexa-v153 .section-kicker,.nexa-v153 .eyebrow,.nexa-v153 .n5-eyebrow{color:var(--accent)!important;letter-spacing:.08em}
.nexa-v153 .brand-mark{background:var(--primary)!important;color:#ffffff!important;box-shadow:none!important}
html[data-n5-theme=dark] .nexa-v153 .brand-mark{color:#171722!important}
.nexa-v153 .side-link.active,.nexa-v153 .side-link:hover,.nexa-v153 .n5-tabs a[aria-current=page]{background:var(--card2)!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important}
.nexa-v153 .side-link.active .side-icon{background:var(--line)!important;box-shadow:none!important}
.nexa-v153 input,.nexa-v153 select,.nexa-v153 textarea,.nexa-v153 .owner-search input[type=search]{background:var(--panel)!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none}
.nexa-v153 input::placeholder,.nexa-v153 textarea::placeholder{color:var(--muted)!important;opacity:1}
.nexa-v153 input:focus,.nexa-v153 select:focus,.nexa-v153 textarea:focus{border-color:var(--primary)!important;box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 16%,transparent)!important}
.nexa-v153 .btn,.nexa-v153 .button,.nexa-v153 button{background-color:var(--card2);background-image:none!important;border-color:var(--line);color:var(--text);box-shadow:none!important}
.nexa-v153 .btn.primary,.nexa-v153 .button.primary,.nexa-v153 button.primary{background:var(--primary)!important;border-color:var(--primary)!important;color:#ffffff!important}
html[data-n5-theme=dark] .nexa-v153 .btn.primary,html[data-n5-theme=dark] .nexa-v153 .button.primary,html[data-n5-theme=dark] .nexa-v153 button.primary{color:#171722!important}
.nexa-v153 .btn:hover,.nexa-v153 button:hover{filter:brightness(.97);transform:none;box-shadow:none!important}
.nexa-v153 a{color:var(--primary)}
.nexa-v153 .badge,.nexa-v153 .badge.pro,.nexa-v153 .badge.ultimate{background:var(--card2)!important;color:var(--text)!important}
.nexa-v153 .profile-popover,.nexa-v153 .modal,.nexa-v153 .dropdown-menu,.nexa-v153 dialog{background:var(--panel)!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:var(--shadow)!important;backdrop-filter:none!important}
.nexa-v153 .table-wrap{border-color:var(--line)!important}
.nexa-v153 table th,.nexa-v153 table thead{background:var(--card2)!important;color:var(--muted)!important}
.nexa-v153 table td{border-color:var(--line)!important}
.nexa-v153 table tr:hover td{background:color-mix(in srgb,var(--card2) 72%,transparent)!important}
.nexa-v153 .notice{background:var(--card2);border-color:var(--line);color:var(--text)}
.nexa-v153 .notice.error{background:#fae9e8;border-color:#e9c0bd;color:#74383b}
.nexa-v153 .notice.warn{background:#f6f0df;border-color:#e5d7aa;color:#624e20}
html[data-n5-theme=dark] .nexa-v153 .notice.error{background:#392325;border-color:#6b3e40;color:#f0c4c1}
html[data-n5-theme=dark] .nexa-v153 .notice.warn{background:#332e20;border-color:#64532e;color:#ead9ab}
.nexa-v153 .platform-hero-v20,.nexa-v153 .os-studio-hero,.nexa-v153 .knowledge-hero,.nexa-v153 .marketing .hero,.nexa-v153 .feature-card,.nexa-v153 .network-stat,.nexa-v153 .product-stage{background:var(--panel)!important;background-image:none!important;border-color:var(--line)!important;box-shadow:var(--shadow)!important;color:var(--text)!important}
.nexa-v153 .desktop-owner-nav,.nexa-v153 .n5-tabs{position:sticky;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
@media(prefers-reduced-motion:reduce){.nexa-v153 *,.nexa-v153 *::before,.nexa-v153 *::after{scroll-behavior:auto!important;animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}

.nexa-v153 .btn.secondary,.nexa-v153 .btn.green,.nexa-v153 .locale-switch,.nexa-v153 .locale-switch a,.nexa-v153 .live-pill,.nexa-v153 .icon-button,.nexa-v153 .sidebar-toggle,.nexa-v153 [data-n5-theme-toggle]{background:var(--card2)!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important}
.nexa-v153 .locale-switch a.active{background:var(--primary)!important;color:#ffffff!important}
html[data-n5-theme=dark] .nexa-v153 .locale-switch a.active{color:#171722!important}
.nexa-v153 .live-pill .live-dot,.nexa-v153 .control-pulse{background:var(--accent)!important;box-shadow:none!important}
.nexa-v153 .avatar-fallback,.nexa-v153 .user-avatar,.nexa-v153 .profile-menu summary,.nexa-v153 .profile-popover-head{background:var(--card2)!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important}
.nexa-v153 .breadcrumb strong,.nexa-v153 .breadcrumb span,.nexa-v153 .contextbar strong{color:var(--text)!important}
.nexa-v153 .topbar .brand-text span{color:var(--accent)!important}
.nexa-v153 .owner-server-metric strong,.nexa-v153 .status-row strong{color:var(--text)!important}
.nexa-v153 .footer-note,.nexa-v153 .footer-note span,.nexa-v153 footer{color:var(--muted)!important}
.nexa-v153 .page-head.server .server-icon,.nexa-v153 .server-icon{background:var(--card2)!important;border-color:var(--line)!important;color:var(--text)!important}

.nexa-v153 .stat-value,.nexa-v153 .owner-server-metric strong,.nexa-v153 .control-ribbon strong,.nexa-v153 .section-title{color:var(--text)!important}
.nexa-v153 span.avatar,.nexa-v153 .avatar-fallback,.nexa-v153 .user-avatar{background:var(--card2)!important;color:var(--text)!important;border-color:var(--line)!important;box-shadow:none!important}
/* NEXA 25.8.4 — restrained interaction motion. Honors reduced-motion settings. */
@keyframes nexa-enter{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
@keyframes nexa-pulse{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 0%,transparent)}50%{box-shadow:0 0 0 5px color-mix(in srgb,var(--accent) 16%,transparent)}}
@keyframes nexa-modal-in{from{opacity:0;transform:translateY(7px) scale(.99)}to{opacity:1;transform:translateY(0) scale(1)}}
.nexa-v153 .app>main>.contextbar{animation:nexa-enter .28s ease-out both}
.nexa-v153 .app>main>:not(.contextbar){animation:nexa-enter .36s ease-out both}
.nexa-v153 .card,.nexa-v153 .stat,.nexa-v153 .owner-server,.nexa-v153 .settings-jump,.nexa-v153 .desktop-owner-nav{transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}
.nexa-v153 .card:hover,.nexa-v153 .owner-server:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--primary) 34%,var(--line))!important;box-shadow:0 8px 20px rgba(29,26,44,.09)!important}
html[data-n5-theme=dark] .nexa-v153 .card:hover,html[data-n5-theme=dark] .nexa-v153 .owner-server:hover{box-shadow:0 8px 20px rgba(0,0,0,.24)!important}
.nexa-v153 .btn,.nexa-v153 .button,.nexa-v153 button{transition:transform .15s ease,background-color .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease}
.nexa-v153 .btn:hover,.nexa-v153 .button:hover,.nexa-v153 button:hover{transform:translateY(-1px);filter:none}
.nexa-v153 .btn:active,.nexa-v153 .button:active,.nexa-v153 button:active{transform:translateY(0)}
.nexa-v153 .side-link{transition:background-color .15s ease,color .15s ease,border-color .15s ease,transform .15s ease}
.nexa-v153 .side-link:hover{transform:translateX(2px)}
.nexa-v153 .control-pulse{animation:nexa-pulse 2.6s ease-out infinite}
.nexa-v153 .live-pill{display:inline-flex;align-items:center;gap:8px}
.nexa-v153 .live-pill::before{content:"";width:7px;height:7px;flex:0 0 7px;border-radius:50%;background:var(--accent);animation:nexa-pulse 2.6s ease-out infinite}
.nexa-v153 .profile-popover,.nexa-v153 dialog[open],.nexa-v153 .modal{animation:nexa-modal-in .18s ease-out both}
.nexa-v153 .toast-stack>*{animation:nexa-enter .2s ease-out both}
@media(hover:none){.nexa-v153 .card:hover,.nexa-v153 .owner-server:hover,.nexa-v153 .side-link:hover{transform:none}}
@media(max-width:760px){.nexa-v153 .live-pill{display:none!important}}
@media(prefers-reduced-motion:reduce){.nexa-v153 *,.nexa-v153 *::before,.nexa-v153 *::after{animation:none!important;scroll-behavior:auto!important;transition:none!important}}
/* NEXA 25.8.4 — polish for the public platform page and server picker. */
@keyframes nexa-orbit-slow{to{transform:rotate(360deg)}}
.page-head h1{font-size:clamp(32px,2.8vw,48px)!important;line-height:1.08!important;letter-spacing:-.035em!important;font-weight:760!important}
.page-head h2,.section-title{font-size:clamp(21px,2vw,29px)!important;line-height:1.2!important;letter-spacing:-.02em!important;font-weight:700!important}
.section-kicker,.platform-eyebrow,.platform-section-head>div>span,.platform-final>div>span{font-family:Inter,ui-sans-serif,system-ui,sans-serif!important;font-size:10px!important;font-weight:700!important;letter-spacing:.08em!important}
.dashboard-server{grid-template-columns:52px minmax(0,1fr)!important;align-items:start;gap:13px!important;padding:20px!important;border-radius:14px!important}
.dashboard-server .server-icon,.dashboard-server>img{width:48px!important;height:48px!important;border-radius:12px!important;grid-row:1;object-fit:cover}
.dashboard-server .server-body{min-width:0;grid-column:2}
.dashboard-server .server-body h3{display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap;margin:1px 0 7px;font-size:15px!important;line-height:1.3;font-weight:680!important}
.dashboard-server .server-name{display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;max-width:100%!important;white-space:normal!important;overflow:hidden;text-overflow:clip!important;line-height:1.3}
.dashboard-server .server-body .muted{font-size:12px!important;line-height:1.5}
.dashboard-server .actions{grid-column:1/-1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:5px}
.dashboard-server .actions .btn{width:100%;min-height:42px;justify-content:center;white-space:nowrap;font-size:12px;font-weight:650}
@media(min-width:1500px){.nexa-v153 .app main .grid:has(>.dashboard-server){grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}}
@media(min-width:900px) and (max-width:1499px){.nexa-v153 .app main .grid:has(>.dashboard-server){grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}}
@media(max-width:640px){.nexa-v153 .app main .grid:has(>.dashboard-server){grid-template-columns:minmax(0,1fr)}}
.page-platform main,.page-platform .public-main{max-width:1480px!important}
.page-platform .platform-v20{gap:58px!important;padding:20px 0 60px!important}
.page-platform .platform-hero-v20{grid-template-columns:minmax(0,1.05fr) minmax(340px,.95fr)!important;gap:clamp(28px,4vw,54px)!important;min-height:0!important;padding:clamp(30px,4.5vw,58px)!important;border-radius:20px!important;box-shadow:var(--shadow)!important}
.page-platform .platform-hero-v20::before{display:none!important}
.page-platform .platform-hero-copy h1{max-width:780px;margin:18px 0 16px!important;font-size:clamp(40px,4.8vw,68px)!important;line-height:1.01!important;letter-spacing:-.055em!important;font-weight:760!important}
.page-platform .platform-hero-copy h1 span{background:none!important;color:var(--primary)!important;-webkit-text-fill-color:var(--primary)!important}
.page-platform .platform-hero-copy>p{max-width:58ch!important;color:var(--muted)!important;font-size:16px!important;line-height:1.65!important}
.page-platform .platform-eyebrow{background:var(--card2)!important;border-color:var(--line)!important;color:var(--accent)!important}
.page-platform .platform-proof{gap:9px 15px;margin-top:23px;color:var(--muted)!important;font-size:12px!important;font-weight:600!important}
.page-platform .platform-proof b{background:var(--card2)!important;border-color:var(--line)!important;color:var(--accent)!important}
.page-platform .platform-map,.page-platform .platform-map-bar,.page-platform .platform-orbit,.page-platform .platform-system,.page-platform .platform-flow,.page-platform .platform-final{background:var(--panel)!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:var(--shadow)!important}
.page-platform .platform-map{border-radius:16px!important}
.page-platform .platform-map-bar,.page-platform .platform-map-metrics{border-color:var(--line)!important}
.page-platform .platform-map-bar{font-family:Inter,ui-sans-serif,system-ui,sans-serif!important;font-weight:650!important;letter-spacing:.07em!important}
.page-platform .platform-map-bar b,.page-platform .platform-map-bar b i{color:var(--accent)!important;background-color:var(--accent)!important;box-shadow:none!important}
.page-platform .platform-orbit{height:300px!important;background-color:var(--card2)!important}
.page-platform .orbit-ring,.page-platform .platform-map-metrics>div{border-color:var(--line)!important}
.page-platform .ring-one,.page-platform .ring-two{animation:nexa-orbit-slow 42s linear infinite}
.page-platform .ring-two{animation-duration:30s}
.page-platform .ring-one::after,.page-platform .ring-two::after{background:var(--accent)!important;box-shadow:none!important}
.page-platform .platform-core{background:var(--primary)!important;border-color:var(--primary)!important;box-shadow:none!important}
.page-platform .platform-core small,.page-platform .platform-core span{color:#ffffff!important}
.page-platform .platform-core strong{color:#ffffff!important}
.page-platform .orbit-node{background:var(--panel)!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important}
.page-platform .platform-map-metrics span,.page-platform .platform-section-head>p{color:var(--muted)!important}
.page-platform .platform-section-head h2,.page-platform .platform-final h2{font-size:clamp(30px,3.4vw,46px)!important;line-height:1.1!important;letter-spacing:-.04em!important;font-weight:720!important}
.page-platform .platform-system{border-radius:14px!important;min-height:250px!important}
.page-platform .platform-system:hover{transform:translateY(-2px)!important;border-color:var(--primary)!important}
@media(max-width:1250px){.page-platform .platform-hero-v20{grid-template-columns:minmax(0,1fr)!important}.page-platform .platform-map{width:100%;max-width:780px;margin:0 auto}}
@media(max-width:850px){.page-platform .platform-hero-v20{padding:30px 24px!important}.page-platform .platform-v20{gap:46px!important}.page-platform .platform-hero-copy h1{font-size:clamp(38px,7vw,56px)!important}.page-platform .platform-map{max-width:100%}}
@media(max-width:560px){.page-platform .platform-hero-v20{padding:25px 18px!important;border-radius:15px!important}.page-platform .platform-hero-copy h1{font-size:36px!important;letter-spacing:-.045em!important;line-height:1.05!important}.page-platform .platform-hero-copy>p{font-size:15px!important}.page-platform .platform-orbit{height:250px!important}.page-platform .platform-section-head h2,.page-platform .platform-final h2{font-size:30px!important}}

.nexa-v153 .navlinks{background:var(--panel)!important;border:1px solid var(--line)!important}
.nexa-v153 .navlinks a{color:var(--muted)!important;font-size:12px!important;font-weight:650!important;letter-spacing:0!important}
.nexa-v153 .navlinks a:hover,.nexa-v153 .navlinks a.active{background:var(--card2)!important;color:var(--text)!important;border-color:var(--line)!important;box-shadow:none!important}
.nexa-v153 .side-icon{background:var(--card2)!important;border-color:var(--line)!important;color:var(--primary)!important;box-shadow:none!important}
.page-platform .platform-hero-v20{grid-template-columns:minmax(0,1.16fr) minmax(320px,.84fr)!important}
.page-platform .platform-hero-copy h1{font-size:clamp(38px,3.2vw,46px)!important;line-height:1.05!important;letter-spacing:-.04em!important}
@media(max-width:1250px){.page-platform .platform-hero-v20{grid-template-columns:minmax(0,1fr)!important}.page-platform .platform-hero-copy h1{font-size:clamp(38px,4.2vw,48px)!important}}
@media(max-width:560px){.page-platform .platform-hero-copy h1{font-size:35px!important;letter-spacing:-.04em!important}}

.nexa-v153 .live-pill{text-decoration:none!important}
.page-platform .platform-map-bar b{color:var(--accent)!important;background:transparent!important}
.page-platform .platform-map-bar b i{background:var(--accent)!important;box-shadow:none!important}


/* NEXA 25.2 — dark operations-console skin; the current settings UI is untouched. */
:root{--bg:#0e1116;--panel:#11161f;--card:#171b23;--card2:#1e232c;--line:#272e38;--text:#e8edf7;--muted:#9aa6b8;--primary:#8050f4;--accent:#9b70ff;--cyan:#ab9aff;--red:#f16c78;--gold:#eab65d;--n5-shadow:0 12px 36px rgba(0,0,0,.22);color-scheme:dark}
html[data-n5-theme=dark]{--bg:#0e1116;--panel:#11161f;--card:#171b23;--card2:#1e232c;--line:#272e38;--text:#e8edf7;--muted:#9aa6b8;--primary:#8050f4;--accent:#9b70ff;--cyan:#ab9aff;--red:#f16c78;--gold:#eab65d;--n5-shadow:0 12px 36px rgba(0,0,0,.22);color-scheme:dark}
html[data-n5-theme=light]{--bg:#f3f4f8;--panel:#ffffff;--card:#ffffff;--card2:#f0eff8;--line:#dedfeb;--text:#242536;--muted:#6e7184;--primary:#6847d8;--accent:#7554e8;--cyan:#6455be;--red:#b34e5d;--gold:#936520;--n5-shadow:0 8px 22px rgba(34,31,59,.07);color-scheme:light}
body.nexa-v153{--bg:#0e1116;--panel:#11161f;--card:#171b23;--card2:#1e232c;--line:#272e38;--text:#e8edf7;--muted:#9aa6b8;--primary:#8050f4;--accent:#9b70ff;--cyan:#ab9aff;--red:#f16c78;--gold:#eab65d;--n5-shadow:0 12px 36px rgba(0,0,0,.22);background:radial-gradient(900px 500px at 72% -18%,rgba(124,92,255,.075),transparent 70%),var(--bg)!important;color:var(--text)!important;color-scheme:dark}
html[data-n5-theme=dark] body.nexa-v153{--bg:#0e1116;--panel:#11161f;--card:#171b23;--card2:#1e232c;--line:#272e38;--text:#e8edf7;--muted:#9aa6b8;--primary:#8050f4;--accent:#9b70ff;--cyan:#ab9aff;--red:#f16c78;--gold:#eab65d;--n5-shadow:0 12px 36px rgba(0,0,0,.22)}
html[data-n5-theme=light] body.nexa-v153{--bg:#f3f4f8;--panel:#ffffff;--card:#ffffff;--card2:#f0eff8;--line:#dedfeb;--text:#242536;--muted:#6e7184;--primary:#6847d8;--accent:#7554e8;--cyan:#6455be;--red:#b34e5d;--gold:#936520;--n5-shadow:0 8px 22px rgba(34,31,59,.07);background:var(--bg)!important;color:var(--text)!important;color-scheme:light}
.nexa-v153 .topbar,.nexa-v153 .sidebar,.nexa-v153 .contextbar{background:color-mix(in srgb,var(--panel) 96%,transparent)!important;border-color:var(--line)!important;box-shadow:none!important;backdrop-filter:blur(12px)!important;-webkit-backdrop-filter:blur(12px)!important}
.nexa-v153 .sidebar{background:linear-gradient(180deg,var(--panel),color-mix(in srgb,var(--panel) 92%,#08090d))!important}
.nexa-v153 .app,.nexa-v153 .app>main,.nexa-v153 .main-shell,.nexa-v153 .public-main{background:transparent!important;color:var(--text)!important}
.nexa-v153 .card,.nexa-v153 .section,.nexa-v153 .panel,.nexa-v153 .owner-server,.nexa-v153 .control-ribbon,.nexa-v153 .settings-jump,.nexa-v153 .desktop-owner-nav,.nexa-v153 .owner-search,.nexa-v153 .server-context,.nexa-v153 .side-search,.nexa-v153 .n5-card,.nexa-v153 .ticket-center{background:linear-gradient(145deg,color-mix(in srgb,var(--card) 97%,#ffffff 3%),var(--card))!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:var(--n5-shadow)!important}
.nexa-v153 .stat,.nexa-v153 .control-ribbon>div,.nexa-v153 .owner-server-metric,.nexa-v153 .n5-tabs,.nexa-v153 .n5-tabs a,.nexa-v153 .settings-jump a,.nexa-v153 .server.card{background:var(--card)!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important}
.nexa-v153 .navlinks{background:transparent!important;border-color:transparent!important}
.nexa-v153 .navlinks a{color:var(--muted)!important}
.nexa-v153 .navlinks a:hover,.nexa-v153 .navlinks a.active{background:#30275e!important;border-color:#493b78!important;color:#e9ddff!important;box-shadow:none!important}
.nexa-v153 .side-link{color:#a1a9b9!important;border-color:transparent!important}
.nexa-v153 .side-link:hover{background:#171c27!important;border-color:#282f3c!important;color:var(--text)!important}
.nexa-v153 .side-link.active{background:linear-gradient(100deg,#392f82,#33296f)!important;border-color:#4b3d91!important;box-shadow:inset 3px 0 var(--primary)!important;color:#f3edff!important}
.nexa-v153 .side-icon{background:#1a2030!important;border-color:#2a3141!important;color:#b39aff!important}
.nexa-v153 .side-link.active .side-icon{background:#2d2458!important;border-color:#493b78!important;color:#c5b4ff!important}
.nexa-v153 .section-kicker,.nexa-v153 .eyebrow,.nexa-v153 .n5-eyebrow{color:#ad99ff!important}
.nexa-v153 .brand-mark{background:linear-gradient(145deg,#8d68f7,#643bd4)!important;color:white!important;box-shadow:0 5px 18px rgba(124,92,255,.2)!important}
.nexa-v153 .topbar .brand-text span{color:#a78bfa!important}
.nexa-v153 input,.nexa-v153 select,.nexa-v153 textarea,.nexa-v153 .owner-search input[type=search]{background:#0d1119!important;border-color:#2c3443!important;color:var(--text)!important}
html[data-n5-theme=light] .nexa-v153 input,html[data-n5-theme=light] .nexa-v153 select,html[data-n5-theme=light] .nexa-v153 textarea,html[data-n5-theme=light] .nexa-v153 .owner-search input[type=search]{background:#ffffff!important;border-color:var(--line)!important;color:var(--text)!important}
.nexa-v153 input:focus,.nexa-v153 select:focus,.nexa-v153 textarea:focus{border-color:#8d6aff!important;box-shadow:0 0 0 3px rgba(124,92,255,.16)!important}
.nexa-v153 .btn,.nexa-v153 .button,.nexa-v153 button{background-color:#1a2030!important;background-image:none!important;border-color:#30384a!important;color:var(--text)!important;box-shadow:none!important}
.nexa-v153 .btn.primary,.nexa-v153 .button.primary,.nexa-v153 button.primary,.nexa-v153 .btn:not(.secondary):not(.green):not(.danger){background:linear-gradient(135deg,#8254f1,#663bd9)!important;border-color:#8f6aff!important;color:#ffffff!important;box-shadow:0 5px 16px rgba(105,69,223,.18)!important}
.nexa-v153 .btn.secondary,.nexa-v153 .btn.green,.nexa-v153 .locale-switch,.nexa-v153 .locale-switch a,.nexa-v153 .live-pill,.nexa-v153 .icon-button,.nexa-v153 .sidebar-toggle,.nexa-v153 [data-n5-theme-toggle]{background:#171d29!important;background-image:none!important;border-color:#2b3342!important;color:#dce1eb!important;box-shadow:none!important}
.nexa-v153 .btn.green{background:#181025!important;border-color:#31244b!important;color:#a89be0!important}
.nexa-v153 .btn.danger{background:#321a24!important;border-color:#64303e!important;color:#ffb5c0!important}
.nexa-v153 .btn:hover,.nexa-v153 button:hover{filter:brightness(1.12)!important;transform:translateY(-1px)!important}
.nexa-v153 .badge,.nexa-v153 .badge.pro,.nexa-v153 .badge.ultimate,.nexa-v153 .live-sync{background:#30275e!important;border-color:#40345f!important;color:#c9baff!important}
.nexa-v153 .notice{background:#171d29!important;border-color:#30384a!important;color:var(--text)!important}
.nexa-v153 .notice.error{background:#2b171e!important;border-color:#62303d!important;color:#ffc0c8!important}
.nexa-v153 .notice.warn{background:#2b2416!important;border-color:#68552e!important;color:#f0d99f!important}
.nexa-v153 .table-wrap,.nexa-v153 table{border-color:var(--line)!important}
.nexa-v153 table th,.nexa-v153 table thead{background:#111722!important;color:#9ca7bb!important}
.nexa-v153 table td{border-color:#242c39!important}
.nexa-v153 table tr:hover td{background:rgba(155,135,255,.055)!important}
.nexa-v153 .owner-server:hover,.nexa-v153 .card:hover{border-color:#51427b!important;box-shadow:0 16px 42px rgba(0,0,0,.28)!important}
.nexa-v153 .owner-server-metrics{background:var(--line)!important;border-color:var(--line)!important}
.nexa-v153 .owner-server-metric{background:var(--card)!important}
.nexa-v153 .savebar{background:rgba(15,19,28,.96)!important;border-color:#343d50!important;backdrop-filter:blur(14px)!important}
html[data-n5-theme=light] .nexa-v153 .savebar{background:rgba(255,255,255,.96)!important}
.page-platform .platform-hero-v20,.page-platform .platform-map,.page-platform .platform-map-bar,.page-platform .platform-orbit,.page-platform .platform-system,.page-platform .platform-flow,.page-platform .platform-final{background:var(--card)!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:var(--n5-shadow)!important}
.page-platform .platform-core{background:linear-gradient(145deg,#8254f1,#663bd9)!important;border-color:#8f6aff!important}
.page-platform .platform-map-bar b,.page-platform .platform-map-bar b i{color:#b09aff!important;background-color:#966fff!important}
@media(prefers-reduced-motion:reduce){.nexa-v153 *,.nexa-v153 *::before,.nexa-v153 *::after{animation:none!important;scroll-behavior:auto!important;transition:none!important}}

/* Real-data dashboard widgets with drag/reorder support */
.nexa-v153 .n5-dashboard-toolbar{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;margin:8px 0 15px;padding:16px 18px;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
.nexa-v153 .n5-dashboard-toolbar h2{margin:3px 0;font-size:20px!important}.nexa-v153 .n5-dashboard-toolbar p,.nexa-v153 .n5-widget-heading p{margin:3px 0 0;color:var(--muted)!important;font-size:11px!important}
.nexa-v153 .n5-workspace-links{display:flex;flex-wrap:wrap;gap:7px}.nexa-v153 .n5-workspace-links a{padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text)!important;font-size:11px;font-weight:700;text-decoration:none}
.nexa-v153 .n5-dashboard-layout{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:13px;align-items:start}
.nexa-v153 .n5-widget{position:relative;min-width:0;grid-column:span 6;overflow:hidden;border:1px solid var(--line)!important;border-radius:11px!important;background:var(--card)!important;color:var(--text)!important;box-shadow:var(--n5-shadow)!important;transition:border-color .16s ease,transform .16s ease}.nexa-v153 .n5-widget[data-widget-id=members],.nexa-v153 .n5-widget[data-widget-id=tickets],.nexa-v153 .n5-widget[data-widget-id=flows],.nexa-v153 .n5-widget[data-widget-id=moderation]{grid-column:span 3}.nexa-v153 .n5-widget-span-7{grid-column:span 7}.nexa-v153 .n5-widget-span-5{grid-column:span 5}.nexa-v153 .n5-widget-span-6{grid-column:span 6}
.nexa-v153 .n5-widget[draggable=true]{cursor:grab}.nexa-v153 .n5-widget.is-dragging{opacity:.48}.nexa-v153 .n5-widget.is-drop-target{border-color:#9b70ff!important;box-shadow:0 0 0 2px rgba(128,80,244,.22)!important}.nexa-v153 .n5-widget-grip{display:grid;place-items:center;width:26px;height:26px;flex:none;border:1px solid var(--line);border-radius:7px;background:var(--card2);color:#b7a5ff;font-size:17px;line-height:1;cursor:grab;user-select:none}
.nexa-v153 .n5-widget-kpi{display:flex;align-items:center;gap:12px;min-height:86px;padding:14px;text-decoration:none}.nexa-v153 .n5-kpi-icon{display:grid;place-items:center;width:40px;height:40px;flex:0 0 40px;border:1px solid #3b315f;border-radius:10px;background:#211b34;color:#b7a5ff;font-size:18px}.nexa-v153 .n5-widget-copy{display:grid;gap:5px;min-width:0}.nexa-v153 .n5-widget-copy strong{font-size:20px;line-height:1.1}.nexa-v153 .n5-widget-kpi .n5-eyebrow{font-size:9px!important}
.nexa-v153 .n5-widget-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:14px 15px 11px;border-bottom:1px solid var(--line)}.nexa-v153 .n5-widget-heading h2{margin:4px 0 0;font-size:16px!important}.nexa-v153 .n5-widget-heading .n5-widget-grip{position:static}.nexa-v153 .n5-table-wrap{width:100%;overflow:auto}.nexa-v153 table.n5-operations-table{width:100%;min-width:620px;margin:0;border:0;border-radius:0;font-size:10px}.nexa-v153 .n5-operations-table th{padding:10px;background:#111722!important;color:#9ca7bb!important;font-size:9px;text-transform:uppercase}.nexa-v153 .n5-operations-table td{max-width:175px;padding:9px;border-bottom:1px solid var(--line)}.nexa-v153 .n5-case-select{display:grid;gap:3px;color:var(--text)!important;font-weight:700;text-decoration:none}.nexa-v153 .n5-case-select small{color:var(--muted);font-size:9px}.nexa-v153 .n5-reason-cell{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.nexa-v153 .n5-widget-footer-link{display:block;padding:10px 15px;border-top:1px solid var(--line);color:#b7a5ff!important;font-size:10px;font-weight:700;text-decoration:none}
.nexa-v153 .n5-case-person{display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:center;gap:9px;padding:14px 15px 8px}.nexa-v153 .n5-case-avatar{display:grid;place-items:center;width:36px;height:36px;border:1px solid #493b78;border-radius:50%;background:#211b34;color:#d4c8ff;font-weight:800}.nexa-v153 .n5-case-person>div{display:grid;gap:3px;min-width:0}.nexa-v153 .n5-case-person>div strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}.nexa-v153 .n5-case-person>div small{color:var(--muted);font-size:9px}
.nexa-v153 .n5-status-chip{display:inline-flex;width:max-content;max-width:100%;padding:5px 8px;border:1px solid #343d50;border-radius:999px;background:#1a2130;color:#cbd3e2;font-size:9px;font-weight:800;white-space:nowrap}.nexa-v153 .n5-status-chip.is-danger,.nexa-v153 .n5-status-chip.is-active{border-color:#6a3340;background:#321a24;color:#ffb5c0}.nexa-v153 .n5-status-chip.is-waiting{border-color:#6c5429;background:#302713;color:#f1cb78}.nexa-v153 .n5-status-chip.is-low{border-color:#294e76;background:#162a40;color:#9bc8ff}.nexa-v153 .n5-case-meta{display:grid;grid-template-columns:1fr 1fr;margin:6px 15px 11px;border-top:1px solid var(--line)}.nexa-v153 .n5-case-meta>div{padding:8px 7px 7px 0;border-bottom:1px solid var(--line)}.nexa-v153 .n5-case-meta dt,.nexa-v153 .n5-reason-box>span{color:var(--muted);font-size:9px;font-weight:700;text-transform:uppercase}.nexa-v153 .n5-case-meta dd{overflow-wrap:anywhere;margin:4px 0 0;font-size:10px}.nexa-v153 .n5-reason-box{margin:0 15px 12px;padding:9px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}.nexa-v153 .n5-reason-box p{margin:5px 0 0;font-size:10px!important;overflow-wrap:anywhere}.nexa-v153 .n5-reason-box~.btn{margin:0 15px 14px}
.nexa-v153 .n5-ticket-counts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;margin:11px 13px 7px;border:1px solid var(--line);border-radius:8px;background:var(--line);overflow:hidden}.nexa-v153 .n5-ticket-counts>div{display:grid;gap:3px;padding:8px;background:var(--panel)}.nexa-v153 .n5-ticket-counts strong{font-size:15px}.nexa-v153 .n5-ticket-counts span,.nexa-v153 .n5-ticket-copy small{color:var(--muted);font-size:9px}.nexa-v153 .n5-ticket-list{padding:0 13px}.nexa-v153 .n5-ticket-row{display:grid;grid-template-columns:42px minmax(0,1fr) auto 10px;align-items:center;gap:7px;min-height:50px;border-bottom:1px solid var(--line);color:var(--text)!important;text-decoration:none}.nexa-v153 .n5-ticket-id{color:#b7a5ff;font:700 9px ui-monospace,monospace}.nexa-v153 .n5-ticket-copy{display:grid;gap:3px;min-width:0}.nexa-v153 .n5-ticket-copy strong,.nexa-v153 .n5-ticket-copy small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.nexa-v153 .n5-ticket-copy strong{font-size:10px}.nexa-v153 .n5-empty-state{padding:16px;color:var(--muted);font-size:10px}
.nexa-v153 .n5-layout-panel{margin:12px 0 0;border:1px solid var(--line);border-radius:9px;background:var(--panel)}.nexa-v153 .n5-layout-panel summary{display:flex;justify-content:space-between;gap:12px;padding:11px 14px;font-size:11px;font-weight:750;cursor:pointer;list-style:none}.nexa-v153 .n5-layout-panel summary span{color:var(--muted);font-size:9px;font-weight:500}.nexa-v153 .n5-layout-panel form{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 14px;border-top:1px solid var(--line)}.nexa-v153 .n5-layout-option{display:flex;align-items:center;gap:5px;padding:6px 8px;border:1px solid var(--line);border-radius:7px;background:var(--card);font-size:9px}.nexa-v153 .n5-layout-option input{accent-color:#8050f4}.nexa-v153 .n5-layout-actions{display:flex;gap:7px;margin-left:auto}
@media(max-width:1050px){.nexa-v153 .n5-widget[data-widget-id=members],.nexa-v153 .n5-widget[data-widget-id=tickets],.nexa-v153 .n5-widget[data-widget-id=flows],.nexa-v153 .n5-widget[data-widget-id=moderation]{grid-column:span 6}.nexa-v153 .n5-widget-span-7,.nexa-v153 .n5-widget-span-5,.nexa-v153 .n5-widget-span-6{grid-column:span 12}}
@media(max-width:760px){.nexa-v153 .n5-dashboard-toolbar{align-items:stretch;flex-direction:column}.nexa-v153 .n5-dashboard-layout{grid-template-columns:minmax(0,1fr)}.nexa-v153 .n5-widget,.nexa-v153 .n5-widget[data-widget-id=members],.nexa-v153 .n5-widget[data-widget-id=tickets],.nexa-v153 .n5-widget[data-widget-id=flows],.nexa-v153 .n5-widget[data-widget-id=moderation],.nexa-v153 .n5-widget-span-7,.nexa-v153 .n5-widget-span-5,.nexa-v153 .n5-widget-span-6{grid-column:1}.nexa-v153 .n5-layout-panel summary{flex-direction:column}.nexa-v153 .n5-layout-actions{width:100%;margin:4px 0 0}.nexa-v153 .n5-layout-actions .btn{flex:1}}
@media(prefers-reduced-motion:reduce){.nexa-v153 .n5-widget{transition:none!important}}
${nonSettingsRedesign}
${require('./dashboard-theme').controlOsOverride()}

body.nexa-v153.nexa-settings-page .guild-settings #tickets{border-inline-start:3px solid #9a81e9}
body.nexa-v153.nexa-settings-page .guild-settings :is(#logs,#anti-raid,#protection){border-inline-start:3px solid #58afd5}
body.nexa-v153.nexa-settings-page .guild-settings :is(#community,#roles){border-inline-start:3px solid #818ef0}
body.nexa-v153.nexa-settings-page .guild-settings :is(#messages,#branding){border-inline-start:3px solid #be89b3}
@media(max-width:760px){.nexa-v153 .workspace-content:has(.billing-selector) .card::before{display:none}}
.nexa-v153.page-server-picker .v2-sidebar-nav :is(.side-search,.side-label){display:none!important}
html:not([data-n5-theme=light]) body.nexa-v153.page-server-picker{
  background:radial-gradient(ellipse at 76% 10%,#21204a 0%,transparent 46%),
    radial-gradient(ellipse at 98% 90%,#162c44,transparent 40%),#0a0e1e!important
}
html:not([data-n5-theme=light]) body.nexa-v153.page-server-picker .v2-sidebar{
  background:linear-gradient(167deg,#141b33,#101629 75%)!important;border-color:#2a3756!important
}
html:not([data-n5-theme=light]) body.nexa-v153.page-server-picker .v2-topbar{
  background:#10182bea!important;border-color:#2a3756!important
}
html:not([data-n5-theme=light]) body.nexa-v153.page-server-picker .v2-sidebar-nav .side-link.active{
  background:linear-gradient(105deg,#33315f,#202a4b)!important;border-color:#5a538c!important
}
html body.nexa-v153 .home-feature:nth-child(3n+1){border-top:2px solid #6382e6}
html body.nexa-v153 .home-feature:nth-child(3n+2){border-top:2px solid #9c79e4}
html body.nexa-v153 .home-feature:nth-child(3n){border-top:2px solid #54aecf}
@media(min-width:1050px){html body.nexa-v153 .home-features .home-feature:first-child{grid-column:span 2}}
</style></head><body ${customBranding ? `style="--primary:${brandPrimary}!important;--accent:${brandAccent}!important;--nexa-brand-primary:${brandPrimary};--nexa-brand-accent:${brandAccent}" data-custom-branding="true"` : ''} data-session-user="${escapeHtml(user?.id||'')}" class="nexa-v153 ${publicPath ? 'public-site' : ''} ${ownerView ? 'owner-mode' : ''}${isGuildSettingsPage ? ' nexa-settings-page' : ''}${redesignShell ? ' app-redesign-v26' : ''}${activePage ? ` page-${escapeHtml(activePage)}` : ''}"><header class="topbar${redesignShell ? ' v2-topbar' : ''}"><div class="topbar-inner">${redesignShell ? `<button class="sidebar-toggle" type="button" data-sidebar-toggle aria-controls="workspace-navigation" aria-expanded="false" aria-label="${pageLanguage === 'en' ? 'Menu' : 'Menü'}">☰</button>` : ``}<a class="brand" href="${homeUrl}" aria-label="NexaBot"><span class="brand-mark" aria-hidden="true">${brandLogo ? `<img class="custom-brand-logo" src="${escapeHtml(brandLogo)}" alt="" referrerpolicy="no-referrer">` : 'N'}</span><span class="brand-text">${customBranding ? escapeHtml(productName) : 'Nexa<span>Bot</span>'}</span></a>${redesignShell ? `<div class="v2-top-context"><span>${ownerView ? 'Owner Center' : activeGuildId ? (pageLanguage === 'en' ? 'Server settings' : 'Szerverbeállítások') : (pageLanguage === 'en' ? 'Workspace' : 'Munkaterület')}</span><strong>${escapeHtml(currentGuild?.name || (ownerView ? 'Owner Center' : title))}</strong></div>` : ''}<a class="live-pill" href="/health">NEXA · SYSTEM STATUS</a><nav class="navlinks" aria-label="${pageLanguage === 'en' ? 'Main navigation' : 'Fő navigáció'}"><a${navClass('platform')} href="${platformUrl}">${platformLabel}</a><a${navClass('discover')} href="/discover?lang=${pageLanguage}">NEXA Discover</a><a${navClass('network-events')} href="/network/events?lang=${pageLanguage}">${pageLanguage === 'en' ? 'Events' : 'Események'}</a><a${navClass('commands')} href="${commandsUrl}">${commandsLabel}</a><a${navClass('subscriptions')} href="${pricingUrl}">${pricingLabel}</a><a${navClass('guide')} href="${guideUrl}">${guideLabel}</a><a${navClass('privacy')} href="${privacyUrl}">${privacyLabel}</a></nav><div class="spacer"></div>${redesignShell ? `<div class="top-workspace-tools"><a href="/notifications" aria-label="${pageLanguage === 'en' ? 'Notifications' : 'Értesítések'}" title="${pageLanguage === 'en' ? 'Notifications' : 'Értesítések'}">◉</a><a href="${guideUrl}" aria-label="${guideLabel}" title="${guideLabel}">?</a></div>` : ''}${localeSwitcher}${userMenu}</div></header>${redesignShell ? `<div class="v2-app"><aside class="sidebar v2-sidebar" id="workspace-navigation"><div class="v2-sidebar-head"><span class="v2-sidebar-mark">N</span><div><strong>${ownerView ? 'Owner Operations' : currentGuild?.name || (pageLanguage === 'en' ? 'Workspace' : 'Munkaterület')}</strong><small>${ownerView ? 'SYSTEM CONTROL' : activeGuildId || 'NEXA COMMAND DECK'}</small></div></div><div class="v2-sidebar-nav">${sidebarNavigation}</div><div class="v2-sidebar-foot"><span class="v2-online-indicator"></span><span>${pageLanguage === 'en' ? 'NEXA services operational' : 'NEXA szolgáltatások működnek'}</span></div></aside><main class="workspace-main">${activePage === 'server-picker' || activePage === 'owner-workspace' || isGuildSettingsPage ? '' : `<header class="workspace-heading"><div><div class="workspace-overline">${ownerView ? 'OWNER CENTER' : activeGuildId ? 'SERVER WORKSPACE' : 'NEXA DASHBOARD'}</div><h1>${escapeHtml(title)}</h1><p>${ownerView ? (pageLanguage === 'en' ? 'System overview, service health and administration.' : 'Rendszeráttekintés, szolgáltatásállapot és adminisztráció.') : activeGuildId ? (pageLanguage === 'en' ? 'Manage this Discord server from one workspace.' : 'A Discord-szerver kezelése egyetlen munkafelületről.') : (pageLanguage === 'en' ? 'Your servers, account and NEXA tools.' : 'Szervereid, fiókod és NEXA eszközeid.')}</p></div><a class="workspace-status" href="/health"><i></i>${pageLanguage === 'en' ? 'Systems online' : 'Rendszerek online'} <span>></span></a></header>`}<div class="workspace-content">${content}</div></main></div>` : `<main class="public-main">${content}</main>${publicPath ? `<footer class="public-site-foot">
<span>NEXA Bot</span>
<nav aria-label="${pageLanguage === 'en' ? 'Footer navigation' : 'Lábléc navigáció'}">
<a href="/discover?lang=${pageLanguage}">NEXA Discover</a>
<a href="/network/events?lang=${pageLanguage}">${pageLanguage === 'en' ? 'Events' : 'Események'}</a>
<a href="${privacyUrl}">${privacyLabel}</a>
<a href="/terms?lang=${pageLanguage}">${pageLanguage === 'en' ? 'Terms' : 'Feltételek'}</a>
<a href="https://discord.gg/6fjQFAVqNz" target="_blank" rel="noopener noreferrer">NEXA Support</a>
<a href="${PARTNER_DISCORD_URL}" target="_blank" rel="noopener noreferrer">${pageLanguage === 'en' ? 'Partner server: Gaming Community' : 'Társszerver: Gaming Community'}</a>
</nav></footer>` : ''}`}<dialog id="n5-palette"><div class="n5-tools"><h2>${pageLanguage==='en'?'Find anything':'Keresés'}</h2><button type="button" class="btn secondary" data-n5-search-close>×</button></div><input type="search" aria-label="Search"><div class="n5-search-results" data-search-results></div></dialog><script src="/assets/nexa-dashboard.js?v=activity-xp" defer></script><script src="/assets/nexa-next.js" defer></script><style id="nexa-final-design">
/* NEXA NIGHTSHIFT — full product redesign */
:root{--bg:#080b18;--panel:#0d1325;--card:#111a30;--card2:#17223b;--line:#293754;--text:#f4f6ff;--muted:#a3afca;--primary:#927cff;--accent:#70d5e8;--shadow:0 24px 70px #02040db3;color-scheme:dark}
html{scroll-behavior:smooth;scrollbar-color:#58648a #090d1b}
body.nexa-v153{background:radial-gradient(ellipse at 10% 12%,#3b2c8128,transparent 34%),radial-gradient(ellipse at 93% 48%,#15577720,transparent 32%),linear-gradient(145deg,#080b18,#0b1020 48%,#0a0e1b)!important;color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
body.nexa-v153::before{content:"";position:fixed;inset:0;pointer-events:none;z-index:-1;background:radial-gradient(ellipse at 50% 0,#647cff08,transparent 55%);animation:nexaGlow 16s ease-in-out infinite alternate}
@keyframes nexaGlow{to{opacity:.52;transform:scale(1.08)}}
body.nexa-v153 .topbar{height:72px;background:#090e1be8!important;border-bottom:1px solid #293552!important;box-shadow:0 14px 40px #02040d66!important;backdrop-filter:blur(20px)}
body.nexa-v153 .topbar-inner{max-width:1760px;padding-inline:clamp(16px,3vw,42px);gap:clamp(9px,1.35vw,22px)}
body.nexa-v153 .brand{gap:11px;font-size:17px;font-weight:900;letter-spacing:-.4px}
body.nexa-v153 .brand-mark{background:linear-gradient(145deg,#78dff0,#8c77ff 64%,#df8ee2)!important;color:#0b1020!important;border:1px solid #c1b6ff78!important;border-radius:13px!important;box-shadow:0 8px 26px #7f74ff30!important}
body.nexa-v153 .brand-text{color:#f4f5ff!important}
body.nexa-v153 .brand-text span{color:#a696ff!important}
body.nexa-v153 .live-pill{background:#121a30!important;border:1px solid #3c4a70!important;color:#c3d3ff!important;border-radius:999px!important}
body.nexa-v153 .navlinks{gap:4px;padding:4px!important;border:1px solid #293754!important;border-radius:14px!important;background:#10172a!important}
body.nexa-v153 .navlinks a{position:relative;padding:10px 12px;border-radius:9px!important;color:#9daac7!important;font-size:12px;font-weight:760;transition:color .2s,background .2s,transform .2s}
body.nexa-v153 .navlinks a:nth-child(1){--menu:#70d5e8}
body.nexa-v153 .navlinks a:nth-child(2){--menu:#9b88ff}
body.nexa-v153 .navlinks a:nth-child(3){--menu:#ed91c7}
body.nexa-v153 .navlinks a:nth-child(4){--menu:#9379d3}
body.nexa-v153 .navlinks a:nth-child(5){--menu:#f0c477}
body.nexa-v153 .navlinks a:hover,body.nexa-v153 .navlinks a.active{background:color-mix(in srgb,var(--menu) 13%,#11182b)!important;color:var(--menu)!important;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--menu) 38%,transparent)!important;transform:translateY(-1px)}
body.nexa-v153 .locale-switch{background:#10172a!important;border-color:#303d5c!important;border-radius:11px}
body.nexa-v153 .locale-switch a.active{background:#27345a!important;color:#e3e5ff!important}
body.nexa-v153 .btn,body.nexa-v153 .home-primary,body.nexa-v153 .home-support-button{border:1px solid #a99bff!important;background:linear-gradient(120deg,#a596ff,#7488f7 58%,#67cce6)!important;color:#0c1020!important;border-radius:11px!important;box-shadow:0 10px 30px #776ce63a!important;font-weight:850;transition:transform .2s,box-shadow .2s,filter .2s}
body.nexa-v153 .btn:hover,body.nexa-v153 .home-primary:hover,body.nexa-v153 .home-support-button:hover{transform:translateY(-2px);box-shadow:0 15px 34px #776ce655!important;filter:saturate(1.08)}
body.nexa-v153 .btn.green{background:linear-gradient(120deg,#8b7bff,#667ced)!important;border-color:#a194ff!important;color:#090e1c!important}
body.nexa-v153 .btn.secondary,body.nexa-v153 .home-secondary{background:#141c31!important;border-color:#38476a!important;color:#e1e7ff!important;box-shadow:none!important}
body.nexa-v153 .btn.danger{background:linear-gradient(120deg,#e36f87,#b94267)!important;border-color:#f18da0!important;color:#ffffff!important}
body.nexa-v153 .v2-app{grid-template-columns:274px minmax(0,1fr);background:transparent}
body.nexa-v153 .v2-sidebar{background:linear-gradient(180deg,#0d1426f7,#0a1020f7)!important;border-right:1px solid #293754!important;box-shadow:12px 0 40px #02050b35}
body.nexa-v153 .v2-sidebar-head{margin:8px 6px 20px;padding:15px 14px!important;border:1px solid #303d5d!important;border-radius:17px!important;background:linear-gradient(135deg,#18223c,#12182c 70%,#1d1735)!important}
body.nexa-v153 .v2-sidebar-mark{background:linear-gradient(145deg,#70d5e8,#927cff)!important;color:#0b1020!important;border-radius:12px!important}
body.nexa-v153 .side-search,body.nexa-v153 .server-context{background:#111a2e!important;border-color:#2d3b59!important;border-radius:14px!important}
body.nexa-v153 .side-label{color:#7586a8!important;font-size:10px;letter-spacing:1.55px}
body.nexa-v153 .side-link{min-height:44px;margin:4px 2px!important;padding:10px 11px!important;border:1px solid transparent!important;border-radius:12px!important;color:#9eabc5!important;font-size:13px;transition:background .18s,border .18s,transform .18s}
body.nexa-v153 .side-link .side-icon{display:grid;place-items:center;width:32px;height:32px;border:1px solid color-mix(in srgb,var(--item) 34%,#293550);border-radius:10px;background:color-mix(in srgb,var(--item) 12%,#10182b);color:var(--item);font-size:15px}
body.nexa-v153 .side-link:nth-of-type(7n+1){--item:#9c88ff} body.nexa-v153 .side-link:nth-of-type(7n+2){--item:#70d5e8} body.nexa-v153 .side-link:nth-of-type(7n+3){--item:#e691c5} body.nexa-v153 .side-link:nth-of-type(7n+4){--item:#f0c477} body.nexa-v153 .side-link:nth-of-type(7n+5){--item:#9379d3} body.nexa-v153 .side-link:nth-of-type(7n+6){--item:#83a9ff} body.nexa-v153 .side-link:nth-of-type(7n){--item:#e99c7e}
body.nexa-v153 .side-link:hover{transform:translateX(2px);background:#17223a!important;border-color:#324467!important;color:#ffffff!important}
body.nexa-v153 .side-link.active{background:color-mix(in srgb,var(--item) 13%,#121a2d)!important;border-color:color-mix(in srgb,var(--item) 36%,#2d3854)!important;box-shadow:inset 3px 0 var(--item)!important;color:#f5f6ff!important}
body.nexa-v153 .side-link.active::before{display:none}
body.nexa-v153 .workspace-main{max-width:none;padding:34px clamp(20px,4vw,62px) 90px!important}
body.nexa-v153 .workspace-heading{position:relative;overflow:hidden;min-height:174px;display:flex;align-items:center;justify-content:space-between;gap:24px;padding:30px 34px!important;border:1px solid #3a4770!important;border-radius:22px!important;background:radial-gradient(500px 220px at 90% 0,#856bff45,transparent 70%),radial-gradient(420px 220px at 65% 100%,#45bad21e,transparent 70%),linear-gradient(115deg,#171e3c,#11182d 64%,#1c1738)!important;box-shadow:0 20px 60px #02040a70!important}
body.nexa-v153 .workspace-heading::after{border-color:#a89eff25!important;box-shadow:0 0 0 28px #93a6ff0b,0 0 0 60px #93a6ff08!important}
body.nexa-v153 .workspace-overline{color:#b4a7ff!important;letter-spacing:1.8px}
body.nexa-v153 .workspace-heading h1{font-size:clamp(34px,4vw,54px);letter-spacing:-2px}
body.nexa-v153 .workspace-heading p{color:#b3bed8!important;font-size:15px}
body.nexa-v153 .workspace-status{background:#141c33!important;border-color:#46547b!important;color:#d4deff!important;border-radius:999px!important}
body.nexa-v153 .workspace-content{max-width:1560px;margin:28px auto 0}
body.nexa-v153 .workspace-content .page-head{padding-bottom:18px;border-bottom:1px solid #293754}
body.nexa-v153 .workspace-content .card,body.nexa-v153 .workspace-content .section,body.nexa-v153 .workspace-content .stat,body.nexa-v153 .workspace-content .record{position:relative;overflow:hidden;border:1px solid #2e3b59!important;border-radius:17px!important;background:linear-gradient(145deg,#151e33,#10172a 82%)!important;box-shadow:0 14px 40px #02040b55!important;transition:transform .22s,border-color .22s,box-shadow .22s}
body.nexa-v153 .workspace-content .card:hover,body.nexa-v153 .workspace-content .record:hover{transform:translateY(-2px);border-color:#56618a!important;box-shadow:0 20px 48px #02040b75!important}
body.nexa-v153 .workspace-content .stats{gap:10px;background:transparent;border:0}
body.nexa-v153 .workspace-content .stat:nth-child(4n+1){border-top:2px solid #9c88ff!important}
body.nexa-v153 .workspace-content .stat:nth-child(4n+2){border-top:2px solid #70d5e8!important}
body.nexa-v153 .workspace-content .stat:nth-child(4n+3){border-top:2px solid #e691c5!important}
body.nexa-v153 .workspace-content .stat:nth-child(4n){border-top:2px solid #f0c477!important}
body.nexa-v153 .workspace-content label{color:#d9e0f4!important;font-size:13px}
body.nexa-v153 .workspace-content input:not([type=checkbox]):not([type=radio]),body.nexa-v153 .workspace-content textarea,body.nexa-v153 .workspace-content select{border:1px solid #344260!important;border-radius:10px!important;background:#0b1222!important;color:#f2f4ff!important}
body.nexa-v153 .workspace-content input:focus,body.nexa-v153 .workspace-content textarea:focus,body.nexa-v153 .workspace-content select:focus{border-color:#9587ff!important;box-shadow:0 0 0 3px #8e7cff20!important}
body.nexa-v153 .workspace-content table{border-color:#2a3855}
body.nexa-v153 .workspace-content th{color:#b7c3e1;background:#121b30}
body.nexa-v153 .workspace-content td,body.nexa-v153 .workspace-content th{border-color:#273450}
body.nexa-v153.owner-mode .owner-workspace-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:12px!important;border:1px solid #2d3958!important;border-radius:18px!important;background:#10172a!important}
body.nexa-v153.owner-mode .owner-workspace-nav a{min-height:48px;display:flex;align-items:center;gap:9px;padding:10px 12px!important;border:1px solid transparent;border-radius:11px!important;color:#aab5ce!important}
body.nexa-v153.owner-mode .owner-workspace-nav a span{color:var(--nav-accent);font-size:10px;font-weight:900}
body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n+1){--nav-accent:#9c88ff} body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n+2){--nav-accent:#70d5e8} body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n+3){--nav-accent:#f0c477} body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n+4){--nav-accent:#e691c5} body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n+5){--nav-accent:#9379d3} body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n+6){--nav-accent:#83a9ff} body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n+7){--nav-accent:#e99c7e} body.nexa-v153.owner-mode .owner-workspace-nav a:nth-child(8n){--nav-accent:#af9bff}
body.nexa-v153.owner-mode .owner-workspace-nav a:hover,body.nexa-v153.owner-mode .owner-workspace-nav a.active{border-color:color-mix(in srgb,var(--nav-accent) 40%,#293650)!important;background:color-mix(in srgb,var(--nav-accent) 13%,#141b30)!important;color:#f5f6ff!important}
body.nexa-v153 .workspace-content .control-ribbon{background:#0d1425!important;border-color:#2d3a57!important;border-radius:17px!important}
body.nexa-v153 .workspace-content .control-ribbon>div{border:1px solid #303d5b!important;border-radius:12px!important;background:#151e33!important}
body.nexa-v153 .workspace-content .control-ribbon>div:nth-child(6n+1){border-top:2px solid #9c88ff!important}
body.nexa-v153 .workspace-content .control-ribbon>div:nth-child(6n+2){border-top:2px solid #70d5e8!important}
body.nexa-v153 .workspace-content .control-ribbon>div:nth-child(6n+3){border-top:2px solid #e691c5!important}
body.nexa-v153 .workspace-content .control-ribbon>div:nth-child(6n+4){border-top:2px solid #f0c477!important}
body.nexa-v153 .workspace-content .control-ribbon>div:nth-child(6n+5){border-top:2px solid #9379d3!important}
body.nexa-v153 .workspace-content .control-ribbon>div:nth-child(6n){border-top:2px solid #83a9ff!important}
body.nexa-v153 .workspace-content .guild-settings .settings>section{border-top:2px solid #6574a8!important}
body.nexa-v153 .workspace-content .guild-settings .settings>section:nth-of-type(6n+1){border-top-color:#9c88ff!important}
body.nexa-v153 .workspace-content .guild-settings .settings>section:nth-of-type(6n+2){border-top-color:#70d5e8!important}
body.nexa-v153 .workspace-content .guild-settings .settings>section:nth-of-type(6n+3){border-top-color:#e691c5!important}
body.nexa-v153 .workspace-content .guild-settings .settings>section:nth-of-type(6n+4){border-top-color:#f0c477!important}
body.nexa-v153 .workspace-content .guild-settings .settings>section:nth-of-type(6n+5){border-top-color:#8da7ff!important}
body.nexa-v153 .workspace-content .guild-settings .settings>section:nth-of-type(6n){border-top-color:#83a9ff!important}
body.nexa-v153 .app:not(.v2-app){background:transparent}
body.nexa-v153:not(:has(.v2-app)) .sidebar{background:#0c1323f5!important;border-right-color:#293754!important}
body.nexa-v153:not(:has(.v2-app)) main{max-width:1580px}
body.nexa-v153 .public-main{max-width:1450px;padding:clamp(25px,5vw,70px) clamp(18px,5vw,70px) 76px!important}
body.nexa-v153:not(:has(.nexa-home)) .public-main{animation:nexaEnter .48s ease both}
@keyframes nexaEnter{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
body.nexa-v153 .public-main .page-head{max-width:1080px;margin:0 auto 28px;padding:30px 0 22px;border-bottom:1px solid #2c3957}
body.nexa-v153 .public-main .page-head h1{font-size:clamp(38px,6vw,68px);letter-spacing:-.065em}
body.nexa-v153 .public-main .card,body.nexa-v153 .public-main .knowledge-card,body.nexa-v153 .public-main .price-card,body.nexa-v153 .public-main .capability{border:1px solid #2c3957!important;border-radius:18px!important;background:linear-gradient(145deg,#151e33,#10172a)!important;box-shadow:0 20px 60px #02040b55!important}
body.nexa-v153 .public-main .card:nth-child(5n+1),body.nexa-v153 .public-main .price-card:nth-child(4n+1){border-top-color:#9c88ff!important}
body.nexa-v153 .public-main .card:nth-child(5n+2),body.nexa-v153 .public-main .price-card:nth-child(4n+2){border-top-color:#70d5e8!important}
body.nexa-v153 .public-main .card:nth-child(5n+3),body.nexa-v153 .public-main .price-card:nth-child(4n+3){border-top-color:#e691c5!important}
body.nexa-v153 .public-main .card:nth-child(5n+4),body.nexa-v153 .public-main .price-card:nth-child(4n){border-top-color:#f0c477!important}
body.nexa-v153 .public-main .marketing,body.nexa-v153 .public-main .hero,body.nexa-v153 .public-main .knowledge-hero,body.nexa-v153 .public-main .pricing-hero{color:#f4f6ff}
body.nexa-v153 .public-main .hero,body.nexa-v153 .public-main .marketing{border-color:#36456a}
body.nexa-v153 .public-main .marketing .gradient,body.nexa-v153 .public-main .hero .gradient{background:linear-gradient(110deg,#b2a1ff,#6ed8e8 60%,#ed9ccf)!important;background-clip:text!important;-webkit-background-clip:text!important;color:transparent!important}
body.nexa-v153 .public-main a:not(.btn){color:#a9c5ff}
body.nexa-v153 .profile-menu summary,body.nexa-v153 .profile-popover{background:#11192d!important;border-color:#334261!important}
body.nexa-v153 .profile-menu summary:hover,body.nexa-v153 .profile-popover a:hover{background:#1b2640!important}
body.nexa-v153 .notice,body.nexa-v153 .notice.warn,body.nexa-v153 .notice.error{border-radius:12px!important}
body.nexa-v153 .home-primary b,body.nexa-v153 .home-support-button b{display:none}
body.nexa-v153:has(.nexa-home) .public-main{max-width:1660px;padding:clamp(20px,3vw,42px) clamp(18px,4vw,60px) 24px!important}
body.nexa-v153:has(.nexa-home){background:radial-gradient(ellipse at 14% 12%,#5140a333,transparent 36%),radial-gradient(ellipse at 86% 34%,#176b8c20,transparent 31%),linear-gradient(145deg,#080b18,#0b1020 56%,#0b1020)!important}
body.nexa-v153:has(.nexa-home) .nexa-home{padding-top:0!important;color:#f4f6ff!important}
body.nexa-v153:has(.nexa-home) .home-hero{position:relative;grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr)!important;gap:clamp(24px,5vw,84px)!important;min-height:540px;padding:45px 0 52px!important}
body.nexa-v153:has(.nexa-home) .home-copy{padding-left:clamp(0px,2.4vw,34px)!important}
body.nexa-v153:has(.nexa-home) .home-copy h1{font-size:clamp(54px,7vw,98px)!important;line-height:.91!important;letter-spacing:-.075em!important;color:#f4f5ff!important}
body.nexa-v153:has(.nexa-home) .home-copy h1 span{display:inline-block;color:transparent!important;background:linear-gradient(110deg,#b39eff 5%,#8c8aff 48%,#66d8e6 100%);background-clip:text;-webkit-background-clip:text}
body.nexa-v153:has(.nexa-home) .home-eyebrow{color:#b7aaff!important;font-size:11px;letter-spacing:1.7px}
body.nexa-v153:has(.nexa-home) .home-eyebrow i{background:#9c88ff!important;box-shadow:0 0 0 5px #9c88ff20!important}
body.nexa-v153:has(.nexa-home) .home-copy>p{max-width:520px;color:#aeb9d1!important;font-size:17px;line-height:1.75}
body.nexa-v153:has(.nexa-home) .home-actions{gap:12px;margin-top:30px}
body.nexa-v153:has(.nexa-home) .home-primary,body.nexa-v153:has(.nexa-home) .home-secondary{min-height:52px;padding-inline:21px;border-radius:12px!important;font-size:14px}
body.nexa-v153:has(.nexa-home) .home-preview{position:relative;border:1px solid #45527c!important;border-radius:22px!important;background:radial-gradient(600px 320px at 85% 4%,#7765ff25,transparent 70%),linear-gradient(145deg,#151f37,#0d1426)!important;box-shadow:0 34px 90px #02040db3,0 0 0 1px #8d86ff17!important;transform:perspective(1200px) rotateY(-2deg);transition:transform .5s,box-shadow .5s}
body.nexa-v153:has(.nexa-home) .home-preview:hover{transform:perspective(1200px) rotateY(0) translateY(-4px);box-shadow:0 40px 100px #02040dcc,0 0 50px #7c70ff20!important}
body.nexa-v153:has(.nexa-home) .home-preview>header{min-height:58px;padding-inline:20px!important;background:#121b30!important;border-color:#344160!important}
body.nexa-v153:has(.nexa-home) .home-preview-body{min-height:330px!important;grid-template-columns:145px minmax(0,1fr)!important}
body.nexa-v153:has(.nexa-home) .home-preview-body>nav{gap:7px;padding:20px 12px!important;background:#0d1425!important;border-color:#303b59!important;font-size:11px!important}
body.nexa-v153:has(.nexa-home) .home-preview-body>nav span,body.nexa-v153:has(.nexa-home) .home-preview-body>nav b{border-radius:9px;padding:11px 9px!important}
body.nexa-v153:has(.nexa-home) .home-preview-body>nav b{background:#28234c!important;color:#c9bdff!important}
body.nexa-v153:has(.nexa-home) .home-preview-main{padding:21px!important}
body.nexa-v153:has(.nexa-home) .home-preview-title h2{font-size:19px!important}
body.nexa-v153:has(.nexa-home) .home-live-dot{background:#112d36!important;border-color:#286578!important;color:#9ce3ef!important}
body.nexa-v153:has(.nexa-home) .home-metrics{gap:9px;margin:21px 0 17px!important}
body.nexa-v153:has(.nexa-home) .home-metrics>div{min-height:86px;padding:14px 12px!important;border:1px solid #344160!important;border-radius:12px!important;background:#121c31!important}
body.nexa-v153:has(.nexa-home) .home-metrics>div:nth-child(4n+1){border-top:2px solid #9c88ff!important}
body.nexa-v153:has(.nexa-home) .home-metrics>div:nth-child(4n+2){border-top:2px solid #70d5e8!important}
body.nexa-v153:has(.nexa-home) .home-metrics>div:nth-child(4n+3){border-top:2px solid #e691c5!important}
body.nexa-v153:has(.nexa-home) .home-metrics>div:nth-child(4n){border-top:2px solid #f0c477!important}
body.nexa-v153:has(.nexa-home) .home-metrics small{font-size:11px!important;color:#aab7d2!important}
body.nexa-v153:has(.nexa-home) .home-metrics strong{font-size:23px!important}
body.nexa-v153:has(.nexa-home) .home-service{min-height:42px;font-size:12px!important;border-color:#293652!important}
body.nexa-v153:has(.nexa-home) .home-features{gap:14px;padding-bottom:24px!important}
body.nexa-v153:has(.nexa-home) .home-feature{position:relative;overflow:hidden;min-height:152px;padding:21px!important;border:1px solid #313d5d!important;border-radius:16px!important;background:linear-gradient(145deg,#151e33,#10172a)!important;box-shadow:0 15px 40px #02040b55!important;transition:transform .25s,border-color .25s,box-shadow .25s}
body.nexa-v153:has(.nexa-home) .home-feature::after{content:"";position:absolute;inset:auto -25px -60px auto;width:140px;height:140px;border-radius:50%;background:color-mix(in srgb,var(--feature) 14%,transparent);filter:blur(8px);transition:transform .4s}
body.nexa-v153:has(.nexa-home) .home-feature:nth-child(4n+1){--feature:#9c88ff;border-top:2px solid #9c88ff!important}
body.nexa-v153:has(.nexa-home) .home-feature:nth-child(4n+2){--feature:#70d5e8;border-top:2px solid #70d5e8!important}
body.nexa-v153:has(.nexa-home) .home-feature:nth-child(4n+3){--feature:#e691c5;border-top:2px solid #e691c5!important}
body.nexa-v153:has(.nexa-home) .home-feature:nth-child(4n){--feature:#f0c477;border-top:2px solid #f0c477!important}
body.nexa-v153:has(.nexa-home) .home-feature:hover{transform:translateY(-5px);border-color:var(--feature)!important;box-shadow:0 22px 48px #02040b80!important}
body.nexa-v153:has(.nexa-home) .home-feature:hover::after{transform:scale(1.35)}
body.nexa-v153:has(.nexa-home) .home-feature-icon{position:relative;z-index:1;width:36px;height:36px;background:color-mix(in srgb,var(--feature) 16%,#10172a)!important;border-color:color-mix(in srgb,var(--feature) 50%,#263451)!important;color:var(--feature)!important}
body.nexa-v153:has(.nexa-home) .home-feature h3{position:relative;z-index:1;font-size:15px!important}
body.nexa-v153:has(.nexa-home) .home-feature p{position:relative;z-index:1;font-size:13px!important;color:#aab6d0!important}
body.nexa-v153:has(.nexa-home) .home-support{border:1px solid #3c4b72!important;border-radius:20px!important;background:radial-gradient(500px 180px at 90% 0,#8170ff2b,transparent 72%),linear-gradient(110deg,#151d37,#111a31 70%,#121c31)!important;box-shadow:0 22px 60px #02040b80!important}
body.nexa-v153:has(.nexa-home) .home-support-mark{border-color:#635ba0!important;background:linear-gradient(145deg,#34748b,#705cb2)!important;color:#f0edff!important}
body.nexa-v153:has(.nexa-home) .home-support-kicker{color:#b5a9ff!important}
body.nexa-v153:has(.nexa-home) .home-support p{font-size:13px!important;color:#aab6d0!important}
body.nexa-v153:has(.nexa-home) .home-footer{border-color:#293754!important;color:#8998b6!important;font-size:12px!important}
body.nexa-v153:has(.nexa-home) .home-footer a{color:#b6c8ff!important}
@media(max-width:1100px){body.nexa-v153 .navlinks{max-width:48vw;overflow:auto}body.nexa-v153 .workspace-heading{align-items:flex-start;flex-direction:column}body.nexa-v153.owner-mode .owner-workspace-nav{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:780px){body.nexa-v153 .topbar{height:auto;min-height:64px}body.nexa-v153 .topbar-inner{flex-wrap:wrap;padding:9px 14px}body.nexa-v153 .navlinks{order:6;max-width:none;width:100%;justify-content:flex-start;overflow:auto}body.nexa-v153 .navlinks a{white-space:nowrap}body.nexa-v153 .v2-app{grid-template-columns:minmax(0,1fr)}body.nexa-v153 .v2-sidebar{position:relative;top:auto;width:auto;height:auto;max-height:300px;border:0;border-bottom:1px solid #293754}body.nexa-v153 .workspace-main{padding:20px 14px 58px!important}body.nexa-v153 .workspace-heading{padding:22px!important;border-radius:17px!important}body.nexa-v153 .workspace-heading h1{font-size:34px}body.nexa-v153.owner-mode .owner-workspace-nav{grid-template-columns:repeat(2,minmax(0,1fr));padding:8px!important}body.nexa-v153:has(.nexa-home) .home-hero{grid-template-columns:minmax(0,1fr)!important;min-height:0;padding:24px 0 34px!important;gap:28px!important}body.nexa-v153:has(.nexa-home) .home-copy{padding:0!important}body.nexa-v153:has(.nexa-home) .home-copy h1{font-size:clamp(48px,12vw,76px)!important}body.nexa-v153:has(.nexa-home) .home-copy>p{font-size:15px}body.nexa-v153:has(.nexa-home) .home-preview{transform:none}body.nexa-v153:has(.nexa-home) .home-preview-body{grid-template-columns:94px minmax(0,1fr)!important;min-height:260px!important}body.nexa-v153:has(.nexa-home) .home-preview-body>nav{font-size:9px!important;padding:11px 6px!important}body.nexa-v153:has(.nexa-home) .home-preview-main{padding:12px!important}body.nexa-v153:has(.nexa-home) .home-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}body.nexa-v153:has(.nexa-home) .home-metrics>div{min-height:69px;padding:10px!important}body.nexa-v153:has(.nexa-home) .home-metrics strong{font-size:18px!important}body.nexa-v153:has(.nexa-home) .home-live-dot{display:none}body.nexa-v153:has(.nexa-home) .home-features{grid-template-columns:repeat(2,minmax(0,1fr))}body.nexa-v153:has(.nexa-home) .home-feature{padding:14px!important;min-height:142px}body.nexa-v153:has(.nexa-home) .home-support{grid-template-columns:auto minmax(0,1fr);padding:16px;gap:12px}body.nexa-v153:has(.nexa-home) .home-support-button{grid-column:1/-1;width:100%}}
@media(max-width:460px){body.nexa-v153:has(.nexa-home) .home-features{grid-template-columns:1fr}body.nexa-v153 .locale-switch a{padding:6px}body.nexa-v153 .profile-summary{display:none}body.nexa-v153.owner-mode .owner-workspace-nav{grid-template-columns:1fr 1fr}}
@media(prefers-reduced-motion:reduce){body.nexa-v153 *,body.nexa-v153::before{animation:none!important;scroll-behavior:auto!important;transition:none!important}}

/* Public-route palette lock: feature pages carry legacy page-level rules. */
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)){background:radial-gradient(ellipse at 9% 12%,#41327c2b,transparent 35%),radial-gradient(ellipse at 90% 50%,#15577720,transparent 34%),linear-gradient(145deg,#080b18,#0b1020 52%,#0a0e1c)!important;color:#f4f6ff!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .topbar{background:#090e1bf0!important;border-color:#293754!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks{background:#10172a!important;border:1px solid #293754!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a:nth-child(1){--menu:#70d5e8}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a:nth-child(2){--menu:#9b88ff}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a:nth-child(3){--menu:#ed91c7}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a:nth-child(4){--menu:#9379d3}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a:nth-child(5){--menu:#f0c477}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a{color:#aab5ce!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a:hover,html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a.active{background:color-mix(in srgb,var(--menu) 14%,#10172a)!important;border-color:color-mix(in srgb,var(--menu) 42%,#293754)!important;color:var(--menu)!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .topbar .btn,html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .btn:not(.secondary):not(.danger){background:linear-gradient(120deg,#a596ff,#7488f7 58%,#67cce6)!important;background-image:linear-gradient(120deg,#a596ff,#7488f7 58%,#67cce6)!important;border-color:#a99bff!important;color:#0c1020!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .btn.secondary,html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) [data-n5-theme-toggle]{background:#141c31!important;background-image:none!important;border-color:#38476a!important;color:#e1e7ff!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .locale-switch a.active{background:#27345a!important;color:#e3e5ff!important;box-shadow:inset 0 0 0 1px #59689b!important}
html body.nexa-v153.page-platform .platform-v20{color:#f4f6ff!important}
html body.nexa-v153.page-platform .platform-hero-v20{background:radial-gradient(600px 320px at 90% 0,#7162ff25,transparent 72%),linear-gradient(130deg,#171f3a,#10182b 70%,#1a1734)!important;background-image:radial-gradient(600px 320px at 90% 0,#7162ff25,transparent 72%),linear-gradient(130deg,#171f3a,#10182b 70%,#1a1734)!important;border:1px solid #3c4b72!important;border-radius:22px!important;box-shadow:0 24px 70px #02040b80!important}
html body.nexa-v153.page-platform .platform-hero-copy h1 span{background:linear-gradient(110deg,#b39eff,#8c8aff 52%,#66d8e6)!important;background-clip:text!important;-webkit-background-clip:text!important;color:transparent!important;-webkit-text-fill-color:transparent!important}
html body.nexa-v153.page-platform .platform-hero-copy>p,html body.nexa-v153.page-platform .platform-section-head>p{color:#aeb9d1!important}
html body.nexa-v153.page-platform .platform-eyebrow,html body.nexa-v153.page-platform .platform-map-bar,html body.nexa-v153.page-platform .platform-system,html body.nexa-v153.page-platform .platform-flow-step,html body.nexa-v153.page-platform .platform-final{background:linear-gradient(145deg,#151e33,#10172a)!important;border-color:#303e60!important;color:#f4f6ff!important;box-shadow:0 18px 48px #02040b65!important}
html body.nexa-v153.page-platform .platform-map{background:#10172a!important;border-color:#303e60!important}
html body.nexa-v153.page-platform .platform-orbit{background:radial-gradient(circle at center,#18213a,#0d1426)!important}
html body.nexa-v153.page-platform .platform-map-metrics>div{background:#121c31!important;border-color:#344160!important}
html body.nexa-v153.page-platform .platform-system:nth-child(4n+1){--system:#9c88ff!important}
html body.nexa-v153.page-platform .platform-system:nth-child(4n+2){--system:#70d5e8!important}
html body.nexa-v153.page-platform .platform-system:nth-child(4n+3){--system:#e691c5!important}
html body.nexa-v153.page-platform .platform-system:nth-child(4n){--system:#f0c477!important}
html body.nexa-v153.page-platform .platform-final{background:radial-gradient(500px 180px at 90% 0,#8170ff2b,transparent 72%),linear-gradient(110deg,#151d37,#111a31)!important}

html body.nexa-v153 .topbar .btn:not(.secondary):not(.green):not(.danger){background:linear-gradient(120deg,#a596ff,#7488f7 58%,#67cce6)!important;background-image:linear-gradient(120deg,#a596ff,#7488f7 58%,#67cce6)!important;border-color:#a99bff!important;color:#0c1020!important}
html body.nexa-v153 .topbar .btn.secondary,html body.nexa-v153 .topbar [data-n5-theme-toggle]{background:#141c31!important;background-image:none!important;border-color:#38476a!important;color:#e1e7ff!important}
html body.nexa-v153 .topbar .locale-switch a.active{background:#27345a!important;color:#e3e5ff!important;box-shadow:inset 0 0 0 1px #59689b!important}

html body.nexa-v153:not(:has(.nexa-home)) .brand-mark{background:linear-gradient(145deg,#78dff0,#8c77ff 64%,#df8ee2)!important;color:#0b1020!important;border-color:#c1b6ff78!important;box-shadow:0 8px 26px #7f74ff30!important}
html body.nexa-v153.page-platform .platform-core small,html body.nexa-v153.page-platform .platform-core strong,html body.nexa-v153.page-platform .platform-core span{color:#ffffff!important;-webkit-text-fill-color:#ffffff!important;text-shadow:0 1px 5px #34228d}

/* Eliminate legacy green palette and keep authenticated page columns aligned. */
html[data-n5-theme] body.nexa-v153.app-redesign-v26{
 --bg:#090c19!important;--panel:#11182c!important;--card:#151e35!important;--card2:#1d2947!important;--line:#354267!important;--text:#f3f5ff!important;--muted:#a6b4d0!important;--primary:#9b8bff!important;--accent:#70c8ff!important;--cyan:#76d5e5!important;--gold:#edc77d!important;
 color-scheme:dark!important;background:radial-gradient(900px 520px at 86% -10%,rgba(106,91,226,.17),transparent 66%),radial-gradient(730px 460px at 5% 90%,rgba(53,139,220,.10),transparent 68%),linear-gradient(145deg,#090c19,#0b1020 58%,#10152a)!important;color:#f3f5ff!important
}
html[data-n5-theme] body.nexa-v153.app-redesign-v26::before{background:radial-gradient(ellipse at 18% 0,#8272ff12,transparent 55%),linear-gradient(180deg,#090c1900,#090c191a)!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .topbar{background:#090e1bf0!important;border-color:#293754!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-app{display:grid!important;grid-template-columns:258px minmax(0,1fr)!important;align-items:stretch!important;min-height:calc(100vh - 72px)!important;width:100%!important;max-width:100%!important;overflow:clip!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar{position:sticky!important;top:72px!important;grid-column:1!important;grid-row:1!important;align-self:start!important;display:flex!important;flex-direction:column!important;width:258px!important;min-width:0!important;height:calc(100vh - 72px)!important;max-height:calc(100vh - 72px)!important;padding:17px 13px!important;background:linear-gradient(180deg,#0d1426,#0a1020)!important;border-color:#293754!important;overflow:auto!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar-head{background:linear-gradient(135deg,#18223c,#12182c 70%,#1d1735)!important;border-color:#303d5d!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar-mark{background:linear-gradient(145deg,#70d5e8,#927cff)!important;border-color:#8ba5ff!important;color:#0b1020!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar-head strong{color:#f3f5ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar-head small,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-label{color:#8f9fc1!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-main{grid-column:2!important;grid-row:1!important;position:relative!important;width:auto!important;min-width:0!important;max-width:none!important;margin:0!important;padding:30px clamp(18px,3vw,46px) 80px!important;overflow:visible!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-heading{position:relative!important;z-index:1!important;width:auto!important;max-width:1480px!important;margin:0 auto 24px!important;padding:28px 32px!important;border:1px solid #3b4e79!important;border-radius:20px!important;background:radial-gradient(460px 190px at 92% 0,#776bff2c,transparent 72%),linear-gradient(120deg,#17233e,#10182d 68%,#1a1734)!important;box-shadow:0 20px 55px #02040b70!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-heading h1{color:#f3f5ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-heading p{color:#aab8d2!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-overline{color:#a99bff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-status{background:#16213a!important;border-color:#46547b!important;color:#bdcfff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-status i,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-online-indicator,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .live-dot,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .live-pill::before{background:#70d5e8!important;box-shadow:0 0 10px #70d5e855!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .live-pill{background:#121c35!important;border-color:#394a76!important;color:#b9c9ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .brand-mark{background:linear-gradient(145deg,#78dff0,#8c77ff 64%,#df8ee2)!important;color:#0b1020!important;border-color:#c1b6ff78!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .brand-text span{color:#a696ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .locale-switch a.active{background:#27345a!important;border-color:#59689b!important;color:#e3e5ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link{color:#aab5ce!important;border-color:transparent!important;background:transparent!important;box-shadow:none!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-icon{background:#18213a!important;border-color:#354267!important;color:#a89aff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:hover{background:#17223a!important;border-color:#394b70!important;color:#ffffff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link.active{background:linear-gradient(100deg,#392f82,#243463)!important;border-color:#5868a5!important;box-shadow:inset 3px 0 #9c88ff!important;color:#f5f6ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link.active .side-icon{background:#2d2858!important;border-color:#59529a!important;color:#c5b4ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content{position:relative!important;z-index:0!important;width:100%!important;max-width:1480px!important;min-width:0!important;margin:0 auto!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .card,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .section,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-server-metric,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .record{background:linear-gradient(145deg,#151e35,#10172a 82%)!important;background-image:linear-gradient(145deg,#151e35,#10172a 82%)!important;border-color:#354267!important;color:#f3f5ff!important;box-shadow:0 14px 40px #02040b55!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+1){border-top:2px solid #9c88ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+2){border-top:2px solid #70d5e8!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+3){border-top:2px solid #e691c5!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n){border-top:2px solid #f0c477!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat-value:nth-of-type(4n+1),html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat strong:nth-of-type(4n+1){color:#a999ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat-value:nth-of-type(4n+2),html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat strong:nth-of-type(4n+2){color:#76d5e5!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat-value:nth-of-type(4n+3),html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat strong:nth-of-type(4n+3){color:#e99bd0!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat-value:nth-of-type(4n),html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .stat strong:nth-of-type(4n){color:#efc77d!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .btn.green,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .btn:not(.secondary):not(.danger):not(.red){background:linear-gradient(120deg,#a596ff,#7488f7 58%,#67cce6)!important;border-color:#a99bff!important;color:#0c1020!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .notice,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .badge,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .is-active,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .status-ok{background:#17223c!important;border-color:#485783!important;color:#b9c9ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .status-ok i,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .is-active i{background:#70d5e8!important;box-shadow:0 0 10px #70d5e855!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .page-head.server{background:radial-gradient(420px 190px at 90% 0,#7a6eff32,transparent 70%),linear-gradient(120deg,#1a2544,#17203b 60%,#171a36)!important;border-color:#48578a!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .control-ribbon{background:#0f172a!important;border-color:#36496d!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .control-ribbon>div{background:linear-gradient(145deg,#182541,#121c31)!important;border-color:#34466a!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section{background:linear-gradient(145deg,#151e34,#10182b 82%)!important;border-color:#34466a!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n+1){border-top-color:#9c88ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n+2){border-top-color:#70d5e8!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n+3){border-top-color:#e691c5!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n+4){border-top-color:#f0c477!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n+5){border-top-color:#9379d3!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n){border-top-color:#83a9ff!important}
@media(max-width:980px){html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-app{grid-template-columns:230px minmax(0,1fr)!important}html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar{width:230px!important}}
@media(max-width:700px){html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-app{display:block!important;overflow:visible!important}html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar{position:relative!important;top:auto!important;width:100%!important;height:auto!important;max-height:42vh!important}html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-main{display:block!important;width:100%!important;padding:18px 14px 60px!important}html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-heading{align-items:flex-start!important;flex-direction:column!important;padding:20px!important}}

html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-app{grid-template-columns:258px minmax(0,1fr)!important;align-items:start!important;overflow:visible!important;min-width:0!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar-foot{border-top-color:#293754!important;color:#9aa8c6!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:nth-of-type(7n+1){--item:#9c88ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:nth-of-type(7n+2){--item:#70d5e8!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:nth-of-type(7n+3){--item:#e691c5!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:nth-of-type(7n+4){--item:#f0c477!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:nth-of-type(7n+5){--item:#83a9ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:nth-of-type(7n+6){--item:#af9bff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-link:nth-of-type(7n){--item:#70c8ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .server-context,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .side-search{background:linear-gradient(145deg,#141e35,#0f172a)!important;border-color:#354267!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .server-select{background:#0d1426!important;border-color:#354267!important;color:#eff2ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-workspace-nav,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-overview-grid,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .network-metrics{background:#11182c!important;border-color:#354267!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-workspace-nav a{color:#aab5ce!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-workspace-nav a.active{background:linear-gradient(110deg,#303c70,#1d2c4c)!important;border-color:#59679e!important;color:#ffffff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-workspace-nav a.active span{color:#a9b5ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-overview-lead{background:linear-gradient(135deg,#202e55,#121d35 76%)!important;border-color:#435584!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-overview-lead p,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-shortcut-list span{color:#aab8d2!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .owner-shortcut-list a{background:linear-gradient(145deg,#182540,#101a2d)!important;border-color:#35496b!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .network-metrics>div{background:linear-gradient(145deg,#151e35,#10172a)!important;border-color:#354267!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .network-live i,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .server-health i,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .home-online i{background:#70d5e8!important;box-shadow:0 0 10px #70d5e855!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .server-health strong{color:#85dced!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .workspace-status,html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .network-live{color:#b9c9ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .btn.green{background:linear-gradient(120deg,#a596ff,#7488f7 58%,#67cce6)!important;border-color:#a99bff!important;color:#0c1020!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n+5){border-top-color:#8da7ff!important}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-content .guild-settings .settings>section:nth-of-type(6n){border-top-color:#83a9ff!important}
@media(max-width:700px){html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-app{display:block!important;overflow:visible!important}html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar{position:relative!important;top:auto!important;width:100%!important;height:auto!important;max-height:42vh!important}html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-main{grid-column:auto!important;display:block!important;width:100%!important;padding:18px 14px 60px!important}}

/* EDITORIAL REDESIGN — varied sections, product-led surfaces, no repeated card wall */
html body.nexa-v153{background-color:#090c19!important}
html body.nexa-v153 .public-main{position:relative}
html body.nexa-v153 .public-main>.hero,html body.nexa-v153 .public-main>.pricing-hero,html body.nexa-v153 .public-main>.knowledge-hero{max-width:none!important;margin:20px auto 34px!important;padding:clamp(34px,6vw,78px)!important;border:1px solid #39466a!important;border-radius:26px!important;background:radial-gradient(620px 320px at 88% 0,#7162ff2d,transparent 70%),radial-gradient(420px 260px at 4% 100%,#3e94d21c,transparent 75%),linear-gradient(125deg,#151e38,#10172a 66%,#15182d)!important;box-shadow:0 28px 80px #02040b70!important}
html body.nexa-v153 .public-main>.hero h1,html body.nexa-v153 .public-main>.pricing-hero h1,html body.nexa-v153 .public-main>.knowledge-hero h1{max-width:980px;font-size:clamp(42px,6vw,76px)!important;line-height:.98!important;letter-spacing:-.065em!important}
html body.nexa-v153 .public-main>.hero .lead,html body.nexa-v153 .public-main>.pricing-hero .lead,html body.nexa-v153 .public-main>.knowledge-hero .lead{max-width:66ch;font-size:17px!important;line-height:1.75!important;color:#b1bdd7!important}
html body.nexa-v153 .public-main>.grid{grid-template-columns:repeat(12,minmax(0,1fr))!important;gap:14px!important}
html body.nexa-v153 .public-main>.grid>.card{grid-column:span 4;min-height:210px;padding:24px!important;border-radius:18px!important;transition:transform .24s,border-color .24s,box-shadow .24s}
html body.nexa-v153 .public-main>.grid>.card:nth-child(1){grid-column:span 8;min-height:240px;background:radial-gradient(400px 200px at 100% 0,#8c7cff22,transparent 75%),linear-gradient(135deg,#18213c,#11182c)!important}
html body.nexa-v153 .public-main>.grid>.card:nth-child(2){grid-column:span 4;min-height:240px;background:radial-gradient(320px 190px at 100% 0,#64c9e822,transparent 75%),linear-gradient(145deg,#121f34,#11172a)!important}
html body.nexa-v153 .public-main>.grid>.card:nth-child(3n){border-top:2px solid #e691c5!important}
html body.nexa-v153 .public-main>.grid>.card:nth-child(3n+1){border-top:2px solid #9c88ff!important}
html body.nexa-v153 .public-main>.grid>.card:nth-child(3n+2){border-top:2px solid #70d5e8!important}
html body.nexa-v153 .public-main>.grid>.card:hover{transform:translateY(-4px);border-color:#7381bb!important;box-shadow:0 22px 56px #02040b80!important}
html body.nexa-v153 .public-main>.grid>.card .feature-icon{display:grid;place-items:center;width:42px;height:42px;margin-bottom:18px;border:1px solid #59679e;border-radius:13px;background:#28244f;color:#c2b9ff;font-size:18px}
html body.nexa-v153.page-commands .public-main>.grid>.card p{font:500 13px/1.85 ui-monospace,SFMono-Regular,Consolas,monospace;color:#c5d1ef!important;overflow-wrap:anywhere}
html body.nexa-v153.page-commands .public-main>.grid>.card:nth-child(3n+2) .feature-icon{border-color:#36738a;background:#163045;color:#8ce0f0}
html body.nexa-v153.page-commands .public-main>.grid>.card:nth-child(3n) .feature-icon{border-color:#714c83;background:#32213b;color:#edaae0}
html body.nexa-v153.page-privacy .public-main,html body.nexa-v153.page-terms .public-main{max-width:1150px}
html body.nexa-v153.page-privacy .public-main>.hero,html body.nexa-v153.page-terms .public-main>.hero{max-width:900px;margin-inline:0!important;padding:clamp(28px,5vw,58px)!important}
html body.nexa-v153.page-privacy .public-main>.hero p,html body.nexa-v153.page-terms .public-main>.hero p{font-size:16px!important;line-height:1.9!important}
html body.nexa-v153.page-subscriptions .public-main>.pricing-hero{max-width:none}
html body.nexa-v153.page-subscriptions .pricing-grid{grid-template-columns:repeat(12,minmax(0,1fr))!important;align-items:stretch!important;gap:14px!important}
html body.nexa-v153.page-subscriptions .price-card{grid-column:span 4;min-height:490px;padding:27px!important;border-radius:21px!important;background:linear-gradient(155deg,#151e35,#10172a 76%)!important}
html body.nexa-v153.page-subscriptions .price-card:first-child{grid-column:span 3;align-self:center;min-height:420px;transform:translateY(22px)}
html body.nexa-v153.page-subscriptions .price-card.featured{grid-column:span 5;min-height:530px;transform:translateY(-10px);border:1px solid #7366c8!important;background:radial-gradient(420px 230px at 90% 0,#8d7aff30,transparent 72%),linear-gradient(155deg,#1d2545,#121a31)!important;box-shadow:0 26px 64px #02040b88!important}
html body.nexa-v153.page-subscriptions .price-card:nth-child(2){border-top:2px solid #70d5e8!important}
html body.nexa-v153.page-subscriptions .secure-checkout{max-width:780px;margin:0 auto 24px;padding:14px 18px;border:1px solid #354267;border-radius:14px;background:#121b30;color:#b9c9e7}
html body.nexa-v153.page-guide .public-main:has(.knowledge-grid){display:grid;grid-template-columns:minmax(240px,300px) minmax(0,1fr);align-content:start;gap:18px}
html body.nexa-v153.page-guide .knowledge-hero{grid-column:1/-1;width:100%}
html body.nexa-v153.page-guide .knowledge-index{position:sticky;top:88px;grid-column:1;grid-row:2;display:flex;flex-direction:column;align-self:start;max-height:calc(100vh - 110px);overflow:auto;padding:10px;border:1px solid #303d5c;border-radius:17px;background:#10172a}
html body.nexa-v153.page-guide .knowledge-index span{display:flex;align-items:flex-start;gap:9px;padding:9px;border-bottom:1px solid #273450;color:#aab6d0;font-size:11px;line-height:1.4}
html body.nexa-v153.page-guide .knowledge-index b{color:#9e90ff;font:800 10px ui-monospace,monospace}
html body.nexa-v153.page-guide .knowledge-grid{grid-column:2;grid-row:2;grid-template-columns:minmax(0,1fr)!important;gap:8px!important}
html body.nexa-v153.page-guide .knowledge-card{border:1px solid #303d5c!important;border-radius:13px!important;background:linear-gradient(120deg,#151e33,#10172a)!important;box-shadow:none!important}
html body.nexa-v153.page-guide .knowledge-card:nth-child(4n+1){border-left:3px solid #9c88ff!important}
html body.nexa-v153.page-guide .knowledge-card:nth-child(4n+2){border-left:3px solid #70d5e8!important}
html body.nexa-v153.page-guide .knowledge-card:nth-child(4n+3){border-left:3px solid #e691c5!important}
html body.nexa-v153.page-guide .knowledge-card:nth-child(4n){border-left:3px solid #f0c477!important}
html body.nexa-v153.page-guide .knowledge-card summary{min-height:58px;padding:12px 15px!important}
html body.nexa-v153.page-guide .knowledge-card summary>span{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:#25234a;color:#b9afff;font:800 10px ui-monospace,monospace}
html body.nexa-v153.page-guide .knowledge-card summary i{font-style:normal;color:#a99bff;font-size:18px}
html body.nexa-v153.page-guide .knowledge-body{padding:4px 18px 18px!important}
html body.nexa-v153.page-guide .knowledge-body dl{gap:10px!important}
html body.nexa-v153.page-guide .knowledge-body dl>div{padding:12px;border-radius:10px;background:#0e1628}
html body.nexa-v153:has(.nexa-home) .public-main{max-width:1660px;padding:clamp(22px,4vw,60px) clamp(18px,4vw,60px) 28px!important}
html body.nexa-v153:has(.nexa-home) .home-hero{grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr)!important;gap:clamp(28px,5vw,84px)!important;min-height:610px;padding:58px 0 56px!important}
html body.nexa-v153:has(.nexa-home) .home-copy{max-width:680px}
html body.nexa-v153:has(.nexa-home) .home-copy h1{font-size:clamp(58px,7vw,100px)!important;line-height:.91!important;letter-spacing:-.075em!important}
html body.nexa-v153:has(.nexa-home) .home-copy>p{font-size:18px!important}
html body.nexa-v153:has(.nexa-home) .home-preview{min-height:394px!important;border-radius:24px!important;transform:perspective(1400px) rotateY(-2deg) rotateX(1deg)!important}
html body.nexa-v153:has(.nexa-home) .home-preview:hover{transform:perspective(1400px) rotateY(0) rotateX(0) translateY(-5px)!important}
html body.nexa-v153:has(.nexa-home) .home-preview::after{content:"NEXA / COMMAND DECK";display:grid;place-items:center;color:#aab8d2;font:800 9px ui-monospace,monospace;letter-spacing:1.2px;position:absolute;right:-28px;bottom:42px;width:210px;height:92px;border:1px solid #70d5e83d;border-radius:16px;background:linear-gradient(110deg,#141c35ed,#161633ed);box-shadow:0 20px 46px #02040b7a;transform:translateX(15px);animation:homeFloat 5s ease-in-out infinite alternate}
@keyframes homeFloat{to{transform:translate(0,-9px)}}
html body.nexa-v153:has(.nexa-home) .home-features{display:grid;grid-template-columns:repeat(12,minmax(0,1fr))!important;gap:14px!important;padding:0 0 32px!important}
html body.nexa-v153:has(.nexa-home) .home-feature{position:relative;grid-column:span 6;display:grid;grid-template-columns:40px minmax(0,1fr);align-content:start;column-gap:13px;row-gap:2px;min-height:174px!important;padding:22px!important;border-radius:18px!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(1){grid-column:span 7;grid-row:span 2;min-height:365px!important;align-content:end;padding:28px!important;background:radial-gradient(420px 280px at 90% 0,#8f7cff2b,transparent 73%),linear-gradient(145deg,#1a2340,#11182d)!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(2){grid-column:span 5;min-height:174px!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(3){grid-column:span 5;min-height:174px!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(4){grid-column:span 6;min-height:174px!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(1) .home-feature-icon{width:48px;height:48px;grid-row:1/3}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(1) h3{font-size:24px!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(1) p{max-width:420px;font-size:15px!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(n+2) .home-feature-icon{grid-row:1/3;margin:0}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(n+2) h3{align-self:end}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(n+2) p{grid-column:2;font-size:13px!important}
html body.nexa-v153:has(.nexa-home) .home-workflow{display:grid;grid-template-columns:minmax(280px,.8fr) minmax(0,1.2fr);gap:clamp(28px,5vw,72px);align-items:stretch;margin:8px 0 28px;padding:clamp(24px,4vw,48px);border:1px solid #37466b;border-radius:23px;background:radial-gradient(530px 300px at 0 100%,#735dff20,transparent 72%),linear-gradient(120deg,#10172a,#141b33 58%,#11192e);box-shadow:0 24px 70px #02040b66}
html body.nexa-v153:has(.nexa-home) .home-workflow-intro{position:relative;isolation:isolate;overflow:hidden;min-height:360px;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;padding:10px}
html body.nexa-v153:has(.nexa-home) .home-workflow-kicker{color:#70d5e8;font-size:10px;font-weight:900;letter-spacing:1.7px}
html body.nexa-v153:has(.nexa-home) .home-workflow-intro h2{max-width:520px;margin:14px 0;font-size:clamp(34px,4vw,52px);line-height:1.02;letter-spacing:-.06em}
html body.nexa-v153:has(.nexa-home) .home-workflow-intro>p{max-width:52ch;color:#aab7d2;font-size:15px;line-height:1.8}
html body.nexa-v153:has(.nexa-home) .home-workflow-link{display:inline-flex;align-items:center;gap:10px;margin-top:12px;padding:11px 14px;border:1px solid #59679e;border-radius:11px;background:#1a2340;color:#dfe4ff!important;font-size:13px;font-weight:850;text-decoration:none}
html body.nexa-v153:has(.nexa-home) .home-workflow-orbit{position:absolute;z-index:-1;right:-54px;bottom:-84px;width:220px;height:220px;border:1px solid #9b8bff3a;border-radius:50%;box-shadow:0 0 0 26px #9b8bff0b,0 0 0 58px #70d5e80a}
html body.nexa-v153:has(.nexa-home) .home-workflow-orbit i{position:absolute;top:50%;left:50%;width:7px;height:7px;border-radius:50%;background:#a99bff;transform:rotate(var(--orbit)) translateX(94px);animation:orbitPulse 3s ease-in-out infinite alternate}
html body.nexa-v153:has(.nexa-home) .home-workflow-orbit i:nth-child(1){--orbit:0deg}
html body.nexa-v153:has(.nexa-home) .home-workflow-orbit i:nth-child(2){--orbit:120deg;background:#70d5e8;animation-delay:.7s}
html body.nexa-v153:has(.nexa-home) .home-workflow-orbit i:nth-child(3){--orbit:240deg;background:#e691c5;animation-delay:1.4s}
@keyframes orbitPulse{to{opacity:.42;filter:blur(1px)}}
html body.nexa-v153:has(.nexa-home) .home-workflow-orbit b{position:absolute;inset:calc(50% - 25px);display:grid;place-items:center;border:1px solid #7473cb;border-radius:14px;background:linear-gradient(145deg,#364375,#6d58bb);color:#ffffff;font-size:20px}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps{display:grid;align-content:center}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps article{display:grid;grid-template-columns:42px minmax(0,1fr) 24px;gap:15px;align-items:start;padding:22px 8px;border-top:1px solid #2e3b5d}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps article:first-child{border-top:0}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps article>span{display:grid;place-items:center;width:36px;height:36px;border:1px solid #575995;border-radius:11px;background:#222348;color:#bdb5ff;font:900 11px ui-monospace,monospace}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps article:nth-child(2)>span{border-color:#39768b;background:#163345;color:#8de0ef}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps article:nth-child(3)>span{border-color:#764c82;background:#30203a;color:#e8a4d8}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps h3{margin:0 0 6px;font-size:16px}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps p{margin:0;color:#aab7d2;font-size:13px;line-height:1.65}
html body.nexa-v153:has(.nexa-home) .home-workflow-steps article>i{padding-top:7px;color:#7f8db6;font-style:normal}
html body.nexa-v153:has(.nexa-home) .home-support{margin-top:24px!important;border-radius:20px!important}
html body.nexa-v153.owner-mode .owner-workspace-nav{grid-template-columns:repeat(8,minmax(0,1fr))!important}
html body.nexa-v153.owner-mode .owner-workspace-nav a{min-width:0;justify-content:center;flex-direction:column;min-height:76px;text-align:center}
html body.nexa-v153.owner-mode .owner-center-panel{display:grid;gap:18px}
html body.nexa-v153.owner-mode .owner-center-panel>.grid{align-items:stretch}
html body.nexa-v153.owner-mode .owner-center-panel .owner-overview-grid{grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr)!important}
html body.nexa-v153.owner-mode .owner-center-panel .owner-overview-lead{min-height:260px;display:flex;flex-direction:column;justify-content:flex-end;padding:28px!important;border-radius:20px!important}
html body.nexa-v153.owner-mode .owner-center-panel .owner-shortcut-list{display:grid;grid-template-columns:1fr 1fr;gap:10px}
html body.nexa-v153.owner-mode .owner-center-panel .owner-shortcut-list a{min-height:120px;display:flex;flex-direction:column;justify-content:space-between;padding:18px!important;border-radius:16px!important}
html body.nexa-v153.owner-mode .owner-center-panel .owner-server-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:14px}
@media(max-width:1100px){
html body.nexa-v153.owner-mode .owner-workspace-nav{grid-template-columns:repeat(4,minmax(0,1fr))!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(1){grid-column:span 6}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(n+2){grid-column:span 6}
}
@media(max-width:760px){
html body.nexa-v153:has(.nexa-home) .home-hero{grid-template-columns:minmax(0,1fr)!important;min-height:0;padding:28px 0 32px!important}
html body.nexa-v153:has(.nexa-home) .home-copy h1{font-size:clamp(48px,12vw,76px)!important}
html body.nexa-v153:has(.nexa-home) .home-preview{transform:none!important}
html body.nexa-v153:has(.nexa-home) .home-preview::after{display:none}
html body.nexa-v153:has(.nexa-home) .home-features{grid-template-columns:1fr 1fr!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(1){grid-column:span 2;grid-row:auto;min-height:220px!important}
html body.nexa-v153:has(.nexa-home) .home-feature:nth-child(n+2){grid-column:span 1;min-height:150px!important}
html body.nexa-v153:has(.nexa-home) .home-workflow{grid-template-columns:minmax(0,1fr);gap:18px;padding:22px}
html body.nexa-v153:has(.nexa-home) .home-workflow-intro{min-height:280px}
html body.nexa-v153.owner-mode .owner-workspace-nav{grid-template-columns:repeat(2,minmax(0,1fr))!important}
html body.nexa-v153.owner-mode .owner-center-panel .owner-overview-grid{grid-template-columns:minmax(0,1fr)!important}
html body.nexa-v153.owner-mode .owner-center-panel .owner-shortcut-list{grid-template-columns:1fr 1fr}
html body.nexa-v153.owner-mode .owner-center-panel .owner-server-grid{grid-template-columns:1fr!important}
html body.nexa-v153.page-guide .public-main:has(.knowledge-grid){display:block}
html body.nexa-v153.page-guide .knowledge-index{position:relative;top:auto;max-height:260px;margin-bottom:12px}
html body.nexa-v153.page-guide .knowledge-grid{grid-column:auto;grid-row:auto}
html body.nexa-v153.page-subscriptions .price-card,html body.nexa-v153.page-subscriptions .price-card:first-child,html body.nexa-v153.page-subscriptions .price-card.featured{grid-column:span 12;min-height:0;transform:none}
html body.nexa-v153 .public-main>.grid>.card,html body.nexa-v153 .public-main>.grid>.card:nth-child(1),html body.nexa-v153 .public-main>.grid>.card:nth-child(2){grid-column:span 12;min-height:0}
}
@media(prefers-reduced-motion:reduce){html body.nexa-v153 .home-preview,html body.nexa-v153 .home-feature,html body.nexa-v153 .home-workflow *,html body.nexa-v153 .owner-center-panel *{animation:none!important;transition:none!important}}

/* Shared header accents: remove the last green status tint across public pages and dashboards. */
html body.nexa-v153:not(.app-redesign-v26) .topbar a.live-pill{background:#121c35!important;border-color:#394a76!important;color:#c3d3ff!important}
html body.nexa-v153:not(.app-redesign-v26) .topbar a.live-pill::before{background:#70d5e8!important;box-shadow:0 0 10px #70d5e888!important}
html body.nexa-v153:not(:has(.nexa-home)):not(:has(.v2-app)):not(:has(.app)) .navlinks a:nth-child(4){--menu:#78a5ff!important;--public-menu:#78a5ff!important}

html body.nexa-v153 .public-main .pricing-hero>.eyebrow{color:#b7aaff!important;background:#1a2240!important;border-color:#48517f!important}
html body.nexa-v153 .public-main .price-card li::first-letter{color:#83d9ef!important}

/* Keep the final command categories balanced within the bento grid. */
html body.nexa-v153.page-commands .public-main>.grid>.card:nth-child(3){grid-column:span 6!important;min-height:200px}
html body.nexa-v153.page-commands .public-main>.grid>.card:nth-child(4){grid-column:span 6!important;min-height:200px}

@media(max-width:760px){html body.nexa-v153.page-commands .public-main>.grid>.card:nth-child(3),html body.nexa-v153.page-commands .public-main>.grid>.card:nth-child(4){grid-column:span 12!important;min-height:0}}

html body.nexa-v153:not(.app-redesign-v26) .section-kicker,html body.nexa-v153:not(.app-redesign-v26) .eyebrow,html body.nexa-v153:not(.app-redesign-v26) .n5-eyebrow{color:#b4a8ff!important}

html body.nexa-v153:not(.app-redesign-v26) .topbar .navlinks a.active:after{background:#78a5ff!important;box-shadow:0 0 10px #78a5ff77!important}

html body.nexa-v153:has(.nexa-home):not(.app-redesign-v26) .home-preview::after{display:none!important}

html body.nexa-v153:not(.nexa-settings-page):not(.app-redesign-v26) .topbar .navlinks a.active,html body.nexa-v153:not(.nexa-settings-page):not(.app-redesign-v26) .topbar .navlinks a:hover{background:rgba(120,165,255,.13)!important;border-color:#465d91!important;color:#91b4ff!important;box-shadow:inset 0 0 0 1px #78a5ff55!important}
html body.nexa-v153:not(.nexa-settings-page):not(.app-redesign-v26) .topbar .navlinks a.active:after{background:#78a5ff!important;box-shadow:0 0 10px #78a5ff77!important}

html body.nexa-v153.page-subscriptions .public-main>.notice{background:linear-gradient(110deg,#151e35,#1b2240)!important;border:1px solid #4a4b83!important;border-left:3px solid #70d5e8!important;color:#d4def5!important;box-shadow:0 12px 32px #02040b55!important}

html body.nexa-v153.page-subscriptions .price-card h2{color:#f4f6ff!important}

@media(max-width:900px){html body.nexa-v153 .topbar{height:auto!important;min-height:64px}html body.nexa-v153 .topbar-inner{flex-wrap:wrap!important;padding:9px 14px!important}html body.nexa-v153 .topbar-inner .navlinks{display:flex!important;order:6!important;max-width:none!important;width:100%!important;justify-content:flex-start!important;overflow-x:auto!important}html body.nexa-v153 .topbar-inner .navlinks a{white-space:nowrap!important}}

body.nexa-v153.app-redesign-v26 :is(.v2-sidebar-head>div,.v2-top-context){display:grid;min-width:0;gap:3px}
body.nexa-v153.app-redesign-v26 :is(.v2-sidebar-head,.v2-top-context) :is(strong,small){display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
body.nexa-v153.app-redesign-v26 .v2-top-context>span{display:block;line-height:1.15;font-size:10px;white-space:nowrap}
body.nexa-v153.app-redesign-v26 .v2-sidebar-head{display:grid;grid-template-columns:36px minmax(0,1fr);align-items:center;gap:10px}
body.nexa-v153.app-redesign-v26 .v2-sidebar-mark{display:grid;place-items:center;width:36px;height:36px}
body.nexa-v153.app-redesign-v26 .v2-sidebar-foot{font-size:11px;line-height:1.35}
@media(min-width:761px){body.nexa-v153.app-redesign-v26 [data-sidebar-toggle]{display:none!important}}
@media(max-width:760px){
  html body.nexa-v153.app-redesign-v26 .v2-app{display:block!important;overflow:visible!important}
  html body.nexa-v153.app-redesign-v26 .v2-topbar{min-height:72px!important}
  html body.nexa-v153.app-redesign-v26 .v2-topbar :is(.v2-top-context,.navlinks){display:none!important}
  html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar,
  html body.nexa-v153.app-redesign-v26 .v2-sidebar{
    position:fixed!important;inset:72px auto 0 0!important;z-index:60!important;
    width:min(310px,86vw)!important;height:auto!important;max-height:none!important;
    overflow:auto!important;overscroll-behavior:contain;visibility:hidden;transform:translateX(-105%);
  }
  html body.nexa-v153.app-redesign-v26 .v2-sidebar.open{visibility:visible;transform:none}
  html body.nexa-v153.app-redesign-v26 .workspace-main{display:block!important;width:100%!important;padding:18px 14px 60px!important}
  html body.nexa-v153.app-redesign-v26 .sidebar-backdrop{inset:72px 0 0;z-index:59;background:#040815a8}
}
html body.nexa-v153.page-owner-workspace .owner-command-hero{min-height:0;padding:clamp(16px,2.4vw,27px)}
html body.nexa-v153.page-owner-workspace .owner-command-hero h1{font-size:clamp(27px,3vw,39px);line-height:1.13;margin:6px 0}
html body.nexa-v153.page-owner-workspace .owner-workspace-nav a{min-height:44px;padding:7px 8px!important;white-space:normal;overflow-wrap:anywhere}
html body.nexa-v153.page-owner-workspace .owner-center-page[data-owner-view=overview] .owner-command-hero{
  min-height:0;padding:14px 4px;gap:12px 20px;align-items:center;
  border:0;border-radius:0;background:transparent;box-shadow:none
}
html body.nexa-v153.page-owner-workspace .owner-center-page[data-owner-view=overview] .owner-command-hero h1{
  font-size:clamp(26px,3vw,39px);line-height:1.12;margin:3px 0 5px
}
@media(max-width:760px){
  html body.nexa-v153.page-owner-workspace .owner-center-page[data-owner-view=overview] .owner-command-hero{
    padding:6px 0;align-items:flex-start
  }
  html body.nexa-v153.page-owner-workspace .owner-center-page[data-owner-view=overview] .owner-command-hero .actions{margin:0}
}
html[data-n5-theme] body.nexa-v153.app-redesign-v26 .topbar .brand-mark,
html body.nexa-v153 .topbar .brand-mark{
  position:relative;display:grid;place-items:center;flex:0 0 42px;width:42px;height:40px;
  background:none!important;border:0!important;border-radius:0!important;box-shadow:none!important;
  font-size:0!important
}
html body.nexa-v153 .topbar .brand-mark::before{
  content:"";width:34px;height:32px;position:static;inset:auto;opacity:1;border:0;
  background:linear-gradient(125deg,#aa67ff 4%,#7548ec 30%,#387dff 58%,#62dcff 98%);
  clip-path:polygon(2% 91%,24% 14%,44% 14%,63% 59%,78% 14%,99% 14%,76% 91%,55% 91%,37% 46%,24% 91%)
}
html body.nexa-v153 .topbar .brand-mark::after{display:none}
html:not([data-n5-theme=light]) body.nexa-v153.app-redesign-v26{
  background:radial-gradient(ellipse at 86% 0%,#182044,transparent 36%),linear-gradient(150deg,#070e1c,#091223 64%,#0d1329)!important;
  --bg:#0a1121!important;--panel:#0e172a!important;--card:#111b30!important;--card2:#172238!important;
  --line:#283853!important;--text:#edf3ff!important;--muted:#a9b7d0!important;--primary:#a595ff!important
}
html:not([data-n5-theme=light]) body.nexa-v153.app-redesign-v26 .v2-topbar{
  background:#080f1ef7!important;border-color:#26344e!important
}
html:not([data-n5-theme=light]) body.nexa-v153.app-redesign-v26 .v2-sidebar{
  background:radial-gradient(ellipse at 17% 96%,#241751,transparent 39%),linear-gradient(171deg,#0b1425,#090f20 76%)!important;
  border-color:#273953!important
}
html:not([data-n5-theme=light]) body.nexa-v153.app-redesign-v26 .v2-sidebar-head{
  background:linear-gradient(130deg,#14223a,#151d39)!important;border-color:#293e60!important
}
html:not([data-n5-theme=light]) body.nexa-v153.app-redesign-v26 .v2-sidebar-nav .side-link.active{
  background:linear-gradient(105deg,#16366a 0%,#292762 65%,#40297b)!important;border-color:#6151b7!important;
  color:#f5f2ff!important;box-shadow:inset 2px 0 #5cc9ff,0 6px 16px #0a10393b!important
}
html:not([data-n5-theme=light]) body.nexa-v153.app-redesign-v26 .v2-sidebar-nav .side-link.active .side-icon{
  color:#c2d6ff!important;background:#344477!important
}
html:not([data-n5-theme=light]) body.nexa-v153.app-redesign-v26 .v2-sidebar-nav .side-link:hover{border-color:#3e5180!important}
html body.nexa-v153.app-redesign-v26 .v2-topbar .navlinks{display:none!important}
.app-redesign-v26 .top-workspace-tools{display:flex;align-items:center;gap:7px}
html body.nexa-v153.app-redesign-v26 .top-workspace-tools a{
  display:grid;place-items:center;width:36px;height:36px;border:1px solid #334569;border-radius:8px;
  background:#111c35;color:#d4def9!important;text-decoration:none;font-size:16px
}
html body.nexa-v153.app-redesign-v26 .top-workspace-tools a:is(:hover,:focus-visible){color:#fff!important;border-color:#9c85e7;background:#23305c}
@media(min-width:1040px){
  html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-app,
  html body.nexa-v153.app-redesign-v26 .v2-app{grid-template-columns:230px minmax(0,1fr)!important}
  html[data-n5-theme] body.nexa-v153.app-redesign-v26 .v2-sidebar,
  html body.nexa-v153.app-redesign-v26 .v2-sidebar{width:230px!important}
  html[data-n5-theme] body.nexa-v153.app-redesign-v26 .workspace-main,
  html body.nexa-v153.app-redesign-v26 .workspace-main{padding:24px clamp(20px,2.1vw,38px) 68px!important}
}
@media(max-width:570px){.app-redesign-v26 .top-workspace-tools{display:none}}

html body.nexa-v153.public-site{
  --site-ink:#f2f5ff;--site-muted:#b1bbd2;--site-edge:#283756;--site-violet:#b59cff;--site-cyan:#80e1ff;
  color:var(--site-ink)!important;
  background:radial-gradient(ellipse at 77% 3%,#20214a,transparent 36%),radial-gradient(ellipse at 0% 57%,#151233,transparent 42%),#070d1d!important
}
html body.nexa-v153.public-site .topbar{
  background:#070d1bed!important;border-bottom:1px solid #263452!important
}
html body.nexa-v153.public-site .topbar-inner{max-width:1450px;margin:0 auto}
html body.nexa-v153.public-site .topbar .navlinks{
  background:transparent!important;border-color:#293550!important
}
html body.nexa-v153.public-site .topbar .navlinks a:is(:hover,.active){
  background:#222d52!important;color:#d9d3ff!important
}
.public-site :is(.public-main,.public-site-foot){min-width:0}
.public-site-foot{
  display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px 24px;
  max-width:1340px;margin:0 auto;padding:20px clamp(16px,4vw,48px) 25px;border-top:1px solid var(--site-edge);
  color:var(--site-muted);font-size:14px
}
.public-site-foot nav{display:flex;flex-wrap:wrap;gap:8px 18px}
.public-site-foot a{display:inline-flex;align-items:center;min-height:36px;color:#c3d1f6}
.public-site-foot a:hover,.public-site-foot a:focus-visible{color:#fff}
html body.nexa-v153.public-site.page-home .public-main{
  max-width:1450px;padding:clamp(16px,3vw,42px) clamp(13px,4vw,56px) 40px!important;
  animation:none
}
.nexa-start{display:grid;min-width:0;gap:clamp(32px,5vw,68px);color:var(--site-ink)}
.nexa-start :is(h1,h2,h3,p,dl,dd){margin:0}
.nexa-start h1,.nexa-start h2,.nexa-start h3{line-height:1.13;letter-spacing:-.03em;color:var(--site-ink);overflow-wrap:anywhere}
.nexa-start h2{font-size:clamp(29px,3.8vw,42px)}
.nexa-start h3{font-size:clamp(19px,2.4vw,25px)}
.nexa-start p{color:var(--site-muted);line-height:1.7}
.start-hero{
  position:relative;display:grid;grid-template-columns:minmax(0,1.02fr) minmax(0,.98fr);isolation:isolate;
  min-height:clamp(450px,38vw,550px);overflow:hidden;
}
.start-intro{
  z-index:1;align-self:center;display:grid;justify-items:start;gap:17px;min-width:0;
  padding:clamp(22px,4vw,48px) 0 clamp(28px,4vw,56px) clamp(2px,2vw,24px)
}
.start-intro .start-kicker{
  display:inline-flex;align-items:center;gap:8px;color:#c5bdff;font-size:12px;font-weight:720;letter-spacing:.1em;
  border:1px solid #4d4182;border-radius:20px;padding:4px 11px;background:#1a1b37
}
.start-kicker::before{content:"";width:6px;height:6px;border-radius:50%;background:#79e0ff;box-shadow:0 0 9px #57cdff99}
.nexa-start h1{
  max-width:16ch;font-size:clamp(36px,4.7vw,72px);line-height:1.04;letter-spacing:-.061em;hyphens:auto
}
.start-headline-accent{
  display:block;color:#9bbaff;
  background:linear-gradient(95deg,#66ddff 3%,#739dff 45%,#c595ff 90%);background-clip:text;-webkit-text-fill-color:transparent
}
.start-intro .start-lead{max-width:51ch;font-size:clamp(15px,1.55vw,18px)}
.start-actions{display:flex;flex-wrap:wrap;gap:9px}
html body.nexa-v153.public-site .start-button{
  display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:9px 16px;
  border:1px solid #47587c;border-radius:9px;color:#e8edff!important;background:#121d34;
  font-size:14px;font-weight:750;text-decoration:none;text-align:center
}
html body.nexa-v153.public-site .start-button.start-primary{
  color:#fff!important;border-color:#a292ff;background:linear-gradient(107deg,#1554c8,#513be2 58%,#7130ce);
  box-shadow:0 0 0 1px #7f7cf235,0 7px 24px #5067ee42;
}
html body.nexa-v153.public-site .start-button.start-secondary:is(:hover,:focus-visible){background:#233357;border-color:#778dd0}
html body.nexa-v153.public-site .start-button.start-primary:is(:hover,:focus-visible){background:linear-gradient(107deg,#205fd8,#5a46e6,#7938d4)}
.start-community-links{display:flex;flex-wrap:wrap;gap:5px 19px}
html body.nexa-v153.public-site .start-support-link{color:#a7dafa!important;font-size:14px;font-weight:650}
.start-visual{
  position:relative;min-width:0;min-height:100%;margin-inline-start:-19%;z-index:-1;
  mask-image:radial-gradient(ellipse at 63% 50%,#000 29%,#000c 51%,transparent 77%)
}
.start-visual img{display:block;width:100%;height:100%;position:absolute;object-fit:cover;object-position:58% center}
.start-visual::after{
  position:absolute;content:"";inset:0;pointer-events:none;
  background:linear-gradient(90deg,#0b102395,transparent 30%),linear-gradient(0deg,#10102c98,transparent 24%)
}
.start-metrics{
  margin-top:calc(clamp(32px,5vw,68px) * -.66);display:grid;grid-template-columns:minmax(0,1fr) auto;
  align-items:center;gap:10px 24px;padding:13px 18px;border:1px solid var(--site-edge);border-radius:13px;background:linear-gradient(110deg,#0e1930,#11182d 78%,#171a35)
}
.start-metrics dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.start-metrics dl>div{display:grid;gap:3px;min-width:0;padding:2px 8px 2px 12px;border-inline-start:2px solid #5965b7}
.start-metrics dl>div:nth-child(2){border-inline-start-color:#337eaa}
.start-metrics dl>div:nth-child(3){border-inline-start-color:#7f5eb5}
.start-metrics dt,.start-demo dt{color:var(--site-muted);font-size:13px}
.start-metrics dd{grid-row:1;font-size:clamp(18px,2.1vw,25px);font-weight:780;color:#f2f0ff;overflow-wrap:anywhere}
html body.nexa-v153.public-site .start-state{display:inline-flex;align-items:center;justify-self:start;gap:7px;color:var(--site-cyan)!important;font-size:13px;text-decoration:none}
.start-state i{width:7px;height:7px;border-radius:50%;background:#79ceed;box-shadow:0 0 10px #79ceed75}
html body.nexa-v153.public-site .start-state.is-starting{color:#f3ca96!important}
.start-state.is-starting i{background:#eeb77b;box-shadow:none}
.start-section{min-width:0;scroll-margin-top:135px}
.start-section-head{display:flex;align-items:end;justify-content:space-between;flex-wrap:wrap;gap:9px 20px;margin-bottom:17px}
.start-section-head a{font-size:14px}
.start-feature-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.start-feature{
  --feature-accent:#a99aff;grid-column:span 2;display:grid;align-content:start;gap:8px;
  min-width:0;min-height:147px;padding:20px;border:1px solid var(--site-edge);border-top:2px solid var(--feature-accent);
  border-radius:14px;background:radial-gradient(ellipse at 0 0,color-mix(in srgb,var(--feature-accent) 11%,#10182d),transparent 82%),#0d162a
}
.start-feature-icon{
  display:grid;place-items:center;align-self:start;width:40px;height:40px;border-radius:9px;
  color:var(--feature-accent);background:color-mix(in srgb,var(--feature-accent) 15%,#0f182d);
  border:1px solid color-mix(in srgb,var(--feature-accent) 45%,#293657);font-size:21px;font-weight:650;
  box-shadow:0 4px 14px #00000028
}
.start-feature p{font-size:15px}
.start-feature-security,.start-feature-tickets{grid-column:span 3;min-height:172px;padding:clamp(18px,2.7vw,33px)}
.start-feature-security{--feature-accent:#8caffc}
.start-feature-tickets{--feature-accent:#9c85f5}
.start-feature-community{--feature-accent:#78d0e7}
.start-feature-documents{--feature-accent:#e9a6d2}
.start-feature-ai{--feature-accent:#d9ad84}
.start-feature ul{display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:6px 0 0}
.start-feature li{font-size:12px;color:#cad7f6;border:1px solid #43537c;border-radius:6px;background:#1d2947;padding:3px 7px}
.start-demo{
  display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:clamp(14px,3vw,34px);
  align-items:center;border:1px solid var(--site-edge);border-radius:17px;background:#111b31;padding:clamp(16px,3vw,34px)
}
.start-demo-nav{display:grid;gap:11px;min-width:0}
.start-demo-switches{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:3px}
.nexa-start .start-demo-button{display:block;min-height:44px;padding:7px 9px;border:1px solid #43547c;border-radius:7px;background:#182542;color:#d6dff7;font-size:13px;font-weight:700;overflow-wrap:anywhere}
.nexa-start .start-demo-button[aria-pressed=true]{background:#302e5d;color:#ebe6ff;border-color:#9784e5}
.start-demo-window{min-width:0;overflow:hidden;background:#0d162a;border:1px solid #46567e;border-radius:13px;min-height:246px}
.start-demo-panel[hidden]{display:none}
.start-demo-panel header{display:flex;align-items:center;justify-content:space-between;gap:7px;flex-wrap:wrap;padding:11px 16px;background:#1b2948;border-bottom:1px solid #3a4b74;font-size:13px;font-weight:700}
.start-demo-panel header small{color:#a7b9dd;font-size:11px;font-weight:650}
.start-demo-body{display:grid;gap:9px;padding:clamp(13px,2.5vw,23px)}
.start-demo-body p{font-size:14px}
.start-demo-body dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-top:4px}
.start-demo-body dl>div{padding:9px;border:1px solid #324266;border-radius:7px;background:#16233e;overflow-wrap:anywhere}
.start-demo-body dd{font-size:13px;font-weight:700;margin-top:2px;color:#e6eeff}
.start-bottom{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,.8fr);gap:clamp(18px,4vw,45px);align-items:start}
.start-steps{display:grid;gap:9px;margin:15px 0 0;padding-inline-start:23px}
.start-steps li{padding:6px 0 6px 5px}
.start-steps li::marker{font-weight:750;color:#ad9bf5}
.start-steps p{margin-top:4px}
.start-support{display:grid;gap:11px;justify-items:start;padding:clamp(17px,3.2vw,33px);border:1px solid #485b8b;border-radius:14px;background:linear-gradient(138deg,#233961,#191c39)}
@media(min-width:861px){.nexa-start .network-callout{display:flex;justify-content:space-between;align-items:center}}
.nexa-start :is(a,button):focus-visible,.public-site-foot a:focus-visible{outline:2px solid #a9ddff;outline-offset:3px}
@media(min-width:861px) and (prefers-reduced-motion:no-preference){
  .nexa-start :is(.start-button,.start-demo-button){transition:background .16s ease,border-color .16s ease}
}
@media(max-width:860px){
  html body.nexa-v153.public-site .topbar .navlinks{order:6;width:100%;max-width:none;overflow-x:auto;justify-content:flex-start;flex-wrap:nowrap!important;scrollbar-width:thin;scrollbar-color:#50628b transparent}
  html body.nexa-v153.public-site .topbar .navlinks a{flex:none;min-height:40px}
  html body.nexa-v153.public-site .topbar-inner{flex-wrap:wrap;gap:8px}
  html body.nexa-v153.public-site .topbar .live-pill{display:none!important}
  .start-hero{min-height:0;grid-template-columns:minmax(0,1fr)}
  .start-intro{padding:clamp(11px,3vw,25px) 3px 4px;gap:13px}
  .nexa-start h1{max-width:16ch}
  .start-visual{margin:0;min-height:clamp(168px,51vw,350px);mask-image:radial-gradient(ellipse at 54% 50%,#000 28%,#000b 57%,transparent 79%)}
  .start-visual img{object-position:center 46%}
  .start-visual::after{background:linear-gradient(180deg,#0c102449,transparent 34%,#14193559 100%)}
  .start-demo,.start-bottom{grid-template-columns:minmax(0,1fr)}
  .start-section{scroll-margin-top:130px}
}
@media(max-width:540px){
  .start-hero{border-radius:14px}
  .nexa-start h1{font-size:clamp(30px,8.5vw,44px)}
  .start-metrics{grid-template-columns:minmax(0,1fr);gap:10px;padding:11px}
  .start-metrics dl{gap:4px}
  .start-metrics dl>div{padding:2px 4px 2px 7px}
  .start-metrics dt{font-size:11px}
  .start-feature-grid{grid-template-columns:minmax(0,1fr);gap:9px}
  .start-feature{grid-column:auto;min-height:0;padding:16px}
  .start-demo-body dl{grid-template-columns:minmax(0,1fr)}
  .start-demo-body dl>div{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:8px}
  .start-demo-body dd{margin:0}
}
html body.nexa-v153.public-site:is(.page-privacy,.page-terms) .public-main{max-width:980px}
html body.nexa-v153.public-site:is(.page-privacy,.page-terms) .public-main .hero{
  display:block;min-height:0;padding:clamp(18px,4vw,48px);border:1px solid #37466d;border-radius:16px;
  background:linear-gradient(145deg,#1b2849,#111a31)!important
}
html body.nexa-v153.public-site:is(.page-privacy,.page-terms) .public-main .hero h1{margin-top:0;font-size:clamp(30px,5vw,54px);overflow-wrap:anywhere}
html body.nexa-v153.public-site:is(.page-privacy,.page-terms) .public-main .hero .lead{max-width:69ch;font-size:16px;line-height:1.8}

html body[data-custom-branding] .topbar .brand-mark::before{background:linear-gradient(125deg,var(--nexa-brand-primary),var(--nexa-brand-accent))!important}
html body[data-custom-branding] .topbar .brand-mark:has(.custom-brand-logo)::before{display:none!important}
html body[data-custom-branding] .custom-brand-logo{width:40px;height:40px;object-fit:contain;border-radius:8px;display:block}
html body[data-custom-branding] .btn:not(.secondary):not(.danger){background:linear-gradient(135deg,var(--nexa-brand-primary),var(--nexa-brand-accent))!important}
</style></body></html>`;
}

function publicLanguage(url, request = null) {
  const requested = url.searchParams.get('lang');
  if (requested === 'en' || requested === 'hu') return requested;
  const stored = request ? cookies(request).nexabot_language : '';
  return stored === 'hu' ? 'hu' : 'en';
}

function languageCookie(language) {
  const secure = rootUrl().startsWith('https://') ? '; Secure' : '';
  return `nexabot_language=${language === 'en' ? 'en' : 'hu'}; Path=/; SameSite=Lax; Max-Age=31536000${secure}`;
}

function publicLanguageHeaders(url) {
  const requested = url.searchParams.get('lang');
  return requested === 'en' || requested === 'hu' ? { 'Set-Cookie': languageCookie(requested) } : {};
}

function compactNumber(value, language) {
  return new Intl.NumberFormat(language === 'en' ? 'en-US' : 'hu-HU', {
    notation: Number(value) >= 10_000 ? 'compact' : 'standard',
    maximumFractionDigits: 1
  }).format(Number(value) || 0);
}

function landing(client, session, language = 'hu', promoted = []) {
  const en = language === 'en';
  const t = (english, hungarian) => en ? english : hungarian;
  const settings = getOwnerSettings();
  const guilds = [...client.guilds.cache.values()].filter(guild =>
    !guildHiddenFromUser(settings, guild.id, session?.user?.id, guild.ownerId));
  const members = guilds.reduce((sum, guild) => sum + Number(guild.memberCount || 0), 0);
  const online = client.isReady?.() !== false;
  const dashboardHref = session ? '/dashboard' : '/login';
  const supportUrl = 'https://discord.gg/6fjQFAVqNz';
  const invite = escapeHtml(inviteUrl());
  const features = [
    ['security', t('Protection and moderation', 'Védelem és moderáció'), t('Automod, anti-raid and permission-based moderation. Review actions and security alerts in the logs.', 'Automod, anti-raid és jogosultsághoz kötött moderáció. A naplókban követheted az intézkedéseket és a biztonsági riasztásokat.'), ['Automod', 'Anti-Raid', t('Audit logs', 'Eseménynapló')]],
    ['tickets', t('Support tickets', 'Ticketek és ügyintézés'), t('Set up separate ticket panels and choose which case types each channel offers.', 'Több csatornához állíthatsz be külön ticketpanelt, és panelenként választhatod ki az elérhető ügytípusokat.'), [t('Private cases', 'Privát ügyek'), t('Staff assignment', 'Ügy átvétele')]],
    ['community', t('Community', 'Közösség'), t('Welcome messages, automatic roles, levels, polls and giveaways.', 'Üdvözlőüzenetek, automatikus rangok, szintek, szavazások és nyereményjátékok.'), []],
    ['documents', t('Documents', 'Dokumentumok'), t('Create forms and manage document workflows with role-based access.', 'Saját adatlapokat és dokumentumfolyamatokat állíthatsz össze ranghoz kötött hozzáféréssel.'), []],
    ['ai', 'NEXA AI', t('A configurable assistant for authorized channels. NEXA supports Hungarian and English.', 'Beállítható asszisztens a kijelölt csatornákhoz. A NEXA magyarul és angolul is használható.'), []],
  ];
  const featureIcons = { security: '◆', tickets: '▤', community: '◎', documents: '▧', ai: '✦' };
  const demos = [
    [t('Ticket workflow', 'Ticketkezelés'), t('Partnership request', 'Partneri megkeresés'), t('A member chooses a category. Staff can claim the new case in a private channel.', 'A tag ügytípust választ. Az ügyintéző egy privát csatornában veheti át az új ticketet.'), [[t('Panel', 'Panel'), '#support'], [t('Category', 'Ügytípus'), t('Partnership', 'Partnerség')], [t('Status', 'Állapot'), t('Open', 'Nyitva')]]],
    [t('Moderation', 'Moderáció'), t('Repeated links flagged', 'Ismétlődő linkek észlelve'), t('The protection module flags the rule match and writes an event for the team to review.', 'A védelem jelzi a szabálytalálatot, és naplózza az eseményt, hogy a csapat visszanézhesse.'), [[t('Source', 'Forrás'), 'Automod'], [t('Channel', 'Csatorna'), '#general'], [t('Event', 'Esemény'), t('Repeated links', 'Ismétlődő linkek')]]],
    [t('Automation', 'Automatizálás'), t('A new member joins', 'Új tag érkezik'), t('The bot sends a welcome message and grants the configured role when the member joins.', 'Belépéskor a bot üdvözlőüzenetet küld, és kiosztja az előre beállított rangot.'), [[t('Trigger', 'Indítás'), t('Member joins', 'Tag belép')], [t('Destination', 'Célcsatorna'), '#welcome'], [t('Role', 'Rang'), t('Member', 'Tag')]]],
    [t('Server overview', 'Szerveráttekintés'), t('Settings for one server', 'Egy szerver beállításai'), t('Review the active modules, languages and roles for the selected Discord server.', 'A kiválasztott Discord-szerveren ellenőrizheted az aktív modulokat, a nyelvet és a rangokat.'), [[t('Modules', 'Modulok'), t('Protection, tickets', 'Védelem, ticketek')], [t('Language', 'Nyelv'), t('English', 'Magyar')], [t('Plan', 'Csomag'), 'PRO']]],
  ];
  const steps = [
    [t('Invite NEXA', 'Hívd meg a NEXA-t'), t('Choose a Discord server you manage.', 'Válassz egy Discord-szervert, amelyet kezelsz.')],
    [t('Configure the server', 'Állítsd be a szervert'), t('Choose the modules, channels, roles and language in the dashboard.', 'Válaszd ki a modulokat, csatornákat, rangokat és a szerver nyelvét a vezérlőpulton.')],
    [t('Set up your team', 'Add meg a csapat jogosultságait'), t('Assign access to the settings, tickets and moderation tools your team uses.', 'Adj hozzáférést azokhoz a beállításokhoz, ticketekhez és moderációs eszközökhöz, amelyeket a csapat használ.')],
  ];
  const metrics = [
    [compactNumber(guilds.length, language), t('Connected servers', 'Csatlakoztatott szerver')],
    [compactNumber(members, language), t('Community members', 'Közösségi tag')],
    ['HU / EN', t('Supported languages', 'Támogatott nyelvek')],
  ];
  const content = `<div class="nexa-start">
  <section class="start-hero" aria-labelledby="start-hero-title">
    <div class="start-intro">
      <p class="start-kicker">NEXA BOT · DISCORD</p>
      <h1 id="start-hero-title">${t('Your Discord servers', 'Szerverkezelés')} <span class="start-headline-accent">${t('in one dashboard', 'a NEXA-val')}</span></h1>
      <p class="start-lead">${t('Set up protection, moderation and member support from the web dashboard. Manage each server’s modules, roles and channels separately.', 'Állítsd be a védelmet, a moderációt és a ticketeket a webes vezérlőpulton. Szerverenként kezelheted a modulokat, rangokat és csatornákat.')}</p>
      <div class="start-actions">
        <a class="start-button start-primary" href="${dashboardHref}">${session ? t('Open dashboard', 'Vezérlőpult megnyitása') : t('Sign in with Discord', 'Belépés Discorddal')}</a>
        <a class="start-button start-secondary" href="${invite}">${t('Invite NEXA', 'NEXA meghívása')}</a>
      </div>
      <div class="start-community-links">
        <a class="start-support-link" href="#demo">${t('Try the walkthrough', 'Rövid bemutató')} <span aria-hidden="true">↓</span></a>
        <a class="start-support-link" href="${supportUrl}" target="_blank" rel="noopener noreferrer">NEXA Support <span aria-hidden="true">→</span></a>
        <a class="start-support-link" href="${PARTNER_DISCORD_URL}" target="_blank" rel="noopener noreferrer">${t('Partner server: Gaming Community', 'Társszerver: Gaming Community')} <span aria-hidden="true">→</span></a>
      </div>
    </div>
    <div class="start-visual" aria-hidden="true">
      <img src="/assets/nexa-start-mark.webp" width="1140" height="760" alt="" fetchpriority="high" decoding="async">
    </div>
  </section>
  <div class="start-metrics">
    <dl>${metrics.map(([value, name]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>
    <a class="start-state${online ? '' : ' is-starting'}" href="/health"><i aria-hidden="true"></i>${online ? t('NEXA online', 'A NEXA működik') : t('NEXA starting', 'A NEXA indul')}</a>
  </div>
  <section class="start-support network-callout" aria-labelledby="network-start-title">
    <div><h2 id="network-start-title">NEXA NETWORK</h2><p>${t('Find Discord communities and public events listed by their owners.', 'Fedezd fel a tulajdonosok által közzétett Discord-közösségeket és eseményeket.')}</p></div>
    <div class="start-actions"><a class="start-button start-primary" href="/discover?lang=${language}">NEXA Discover</a>
      <a class="start-button start-secondary" href="/network/events?lang=${language}">${t('Events calendar', 'Eseménynaptár')}</a></div>
  </section>
  ${require('./home-servers').carousel(promoted, language, escapeHtml)}
  <section class="start-section" id="features" aria-labelledby="start-features-title">
    <header class="start-section-head">
      <h2 id="start-features-title">${t('What you can manage', 'Mit kezelhetsz a NEXA-val?')}</h2>
      <a href="/platform?lang=${language}">${t('Explore all features', 'Minden funkció')} →</a>
    </header>
    <div class="start-feature-grid">${features.map(([key, title, description, tags]) => `
      <article class="start-feature start-feature-${key}">
        <span class="start-feature-icon" aria-hidden="true">${featureIcons[key]}</span><h3>${title}</h3><p>${description}</p>
        ${tags.length ? `<ul aria-label="${t('Included tools', 'Elérhető eszközök')}">${tags.map(tag => `<li>${tag}</li>`).join('')}</ul>` : ''}
      </article>`).join('')}
    </div>
  </section>
  <section class="start-section start-demo" id="demo" aria-labelledby="start-demo-title" data-home-demo>
    <div class="start-demo-nav">
      <h2 id="start-demo-title">${t('Try the walkthrough', 'Próbáld ki a bemutatót')}</h2>
      <p>${t('Explore typical workflows using sample data.', 'Nézd meg a leggyakoribb műveleteket mintaadatokkal.')}</p>
      <div class="start-demo-switches" role="group" aria-label="${t('Choose a workflow', 'Válassz műveletet')}">
        ${demos.map(([label], index) => `<button type="button" class="start-demo-button" data-demo-index="${index}" aria-controls="start-demo-${index}" aria-pressed="${index === 0}">${label}</button>`).join('')}
      </div>
    </div>
    <div class="start-demo-window">
      ${demos.map(([label, title, description, values], index) => `<article id="start-demo-${index}" class="start-demo-panel" data-demo-panel${index === 0 ? '' : ' hidden'}>
        <header><span>${label}</span><small>${t('Sample data', 'Mintaadatok')}</small></header>
        <div class="start-demo-body"><h3 data-demo-title>${title}</h3><p>${description}</p>
          <dl>${values.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>
        </div>
      </article>`).join('')}
    </div>
  </section>
  <div class="start-bottom">
    <section aria-labelledby="start-setup-title">
      <h2 id="start-setup-title">${t('Set up your server', 'Így állíthatod be a szervert')}</h2>
      <ol class="start-steps">${steps.map(([title, description]) => `<li><strong>${title}</strong><p>${description}</p></li>`).join('')}</ol>
    </section>
    <aside class="start-support" aria-labelledby="start-support-title">
      <h2 id="start-support-title">NEXA Support</h2>
      <p>${t('Ask setup questions, report a problem or follow product updates in the official Discord community.', 'Kérdezz a beállításokról, jelezz hibát, vagy kövesd a frissítéseket a hivatalos Discord-közösségben.')}</p>
      <a class="start-button start-secondary" href="${supportUrl}" target="_blank" rel="noopener noreferrer">${t('Join the Support server', 'Belépés a Support szerverre')} →</a>
    </aside>
  </div>
</div>`;
  return layout(en ? 'Home' : 'Kezdőlap', content, session, null, language, 'home');
}

function formatEur(value, language = 'hu') {
  return new Intl.NumberFormat(language === 'en' ? 'en-US' : 'hu-HU', {
    style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2
  }).format(Number(value) || 0);
}

function formatMinorCurrency(value, currency = 'eur', language = 'hu') {
  const code = String(currency || 'eur').toUpperCase();
  const zeroDecimal = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'HUF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
  const amount = (Number(value) || 0) / (zeroDecimal.has(code) ? 1 : 100);
  return new Intl.NumberFormat(language === 'en' ? 'en-US' : 'hu-HU', {
    style: 'currency', currency: code
  }).format(amount);
}

function pricingPage(session, language = 'hu') {
  const en = language === 'en';
  const labels = en ? {
    title: 'NEXA subscriptions',
    lead: 'Start free, then upgrade securely through Stripe. Annual plans include two months at no additional cost.',
    month: 'month', yearly: 'or {price} / year', free: 'Forever free', choose: 'Choose plan', open: 'Open dashboard',
    secure: 'Payments use Stripe Checkout. Manage or cancel a subscription in the customer portal.',
    manual: 'The NEXA owner can still grant complimentary access independently of paid subscriptions.'
  } : {
    title: 'NEXA-előfizetések',
    lead: 'Indulj ingyen, majd válts magasabb csomagra biztonságos Stripe-fizetéssel. Az éves díj két hónap kedvezményt tartalmaz.',
    month: 'hó', yearly: 'vagy {price} / év', free: 'Örökre ingyenes', choose: 'Csomag kiválasztása', open: 'Vezérlőpult megnyitása',
    secure: 'A fizetést a Stripe Checkout kezeli. Az előfizetést az ügyfélportálon módosíthatod vagy mondhatod le.',
    manual: 'A NEXA Owner a fizetős előfizetésektől függetlenül továbbra is adhat ingyenes csomaghozzáférést.'
  };
  const cards = Object.entries(PLAN_CATALOG).map(([key, plan]) => {
    const free = key === 'free';
    const href = free ? (session ? '/dashboard' : '/login') : (session ? `/billing?plan=${key}` : '/login');
    const button = free ? labels.open : labels.choose;
    const features = en ? plan.featuresEn : plan.features;
    return `<article class="nexa-tier nexa-tier-${escapeHtml(key)}">
      <h2>${escapeHtml(plan.name)}</h2>
      <div class="nexa-tier-price">${formatEur(plan.monthly, language)} <small>/ ${labels.month}</small></div>
      <p class="nexa-tier-cycle">${free ? labels.free : labels.yearly.replace('{price}', formatEur(plan.yearly, language))}</p>
      <ul>${features.map(feature => `<li>${escapeHtml(feature)}</li>`).join('')}</ul>
      <a class="nexa-tier-action" href="${href}">${button} <span aria-hidden="true">→</span></a>
    </article>`;
  }).join('');
  const content = `<div class="nexa-pricing">
<style>
.nexa-pricing{display:grid;gap:17px;width:100%;max-width:1180px;margin:0 auto}
.nexa-pricing-head{border:1px solid #3c4b74;border-radius:16px;padding:clamp(20px,4.2vw,48px);background:radial-gradient(ellipse at 87% 1%,#42538c8c,transparent 58%),linear-gradient(112deg,#141c34,#202649 85%);color:#f3f5ff}
.nexa-pricing-head h1{margin:0 0 11px;font-size:clamp(30px,5vw,56px);line-height:1.04;letter-spacing:-.04em}
.nexa-pricing-head p,.nexa-pricing-checkout{margin:0;color:#bdcae8;font-size:clamp(14px,1.4vw,16px);line-height:1.55}
.nexa-pricing-head p{max-width:68ch}
.nexa-tier-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px}
.nexa-tier{--tier-accent:#8cdbed;min-width:0;display:flex;flex-direction:column;align-items:flex-start;padding:clamp(16px,2.4vw,28px);border:1px solid #324369;border-top:3px solid var(--tier-accent);border-radius:13px;background:linear-gradient(155deg,color-mix(in srgb,var(--tier-accent) 9%,#17213e),#11192f 58%);color:#eef2ff}
.nexa-tier-pro{--tier-accent:#aba0ff}
.nexa-tier-ultimate{--tier-accent:#edb3df;border-color:#785d94;border-top-color:var(--tier-accent);box-shadow:0 16px 38px #1b153c80}
.nexa-tier h2{margin:0 0 14px;color:var(--tier-accent);font-size:19px}
.nexa-tier-price{margin:0;font-size:clamp(25px,3vw,39px);line-height:1.1;font-weight:780;letter-spacing:-.025em}
.nexa-tier-price small{color:#b4c3e2;font-size:14px;font-weight:550;letter-spacing:0}
.nexa-tier-cycle{margin:8px 0 15px;color:#b4c3e2;font-size:14px}
.nexa-tier ul{width:100%;padding:14px 0 0;margin:0 0 19px;border-top:1px solid #384566;list-style:none}
.nexa-tier li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;margin:0 0 8px;font-size:14px;line-height:1.45;color:#dfe6f8}
.nexa-tier li::before{content:'✓';color:var(--tier-accent);font-weight:750}
.nexa-tier-action{display:inline-flex;align-items:center;gap:10px;min-height:43px;max-width:100%;margin-top:auto;padding:8px 12px;border:1px solid var(--tier-accent);border-radius:8px;background:color-mix(in srgb,var(--tier-accent) 13%,#17223a);color:#eff1ff!important;font-size:14px;font-weight:690;text-decoration:none}
.nexa-tier-ultimate .nexa-tier-action{background:var(--tier-accent);color:#21152c!important}
.nexa-tier-action:hover{filter:brightness(1.13)}
.nexa-tier-action:focus-visible{outline:2px solid #a9eaff;outline-offset:3px}
.nexa-pricing-checkout{display:grid;gap:5px;border:1px solid #334466;border-radius:11px;padding:14px 16px;background:#131d33}
.nexa-pricing-checkout small{font-size:13px;color:#aab8d5}
@media(max-width:850px){.nexa-tier-list{grid-template-columns:minmax(0,1fr)}.nexa-tier{padding:18px}}
@media(prefers-reduced-motion:no-preference){.nexa-tier-action{transition:filter .15s ease}}
</style>
<header class="nexa-pricing-head"><h1>${labels.title}</h1><p>${labels.lead}</p></header>
<section class="nexa-tier-list" aria-label="${en ? 'NEXA plans' : 'NEXA-csomagok'}">${cards}</section>
<div class="nexa-pricing-checkout"><span>${labels.secure}</span><small>${labels.manual}</small></div>
</div>`;
  return layout(en ? 'Subscriptions' : 'Előfizetés', content, session, null, language, 'subscriptions');
}

function subscriptionStatusLabel(status, language = 'hu') {
  const labels = language === 'en'
    ? { active: 'Active', trialing: 'Trial', past_due: 'Payment due', canceled: 'Cancelled', unpaid: 'Unpaid', incomplete: 'Incomplete' }
    : { active: 'Aktív', trialing: 'Próbaidő', past_due: 'Fizetésre vár', canceled: 'Lemondva', unpaid: 'Sikertelen fizetés', incomplete: 'Folyamatban' };
  return labels[status] || status || (language === 'en' ? 'None' : 'Nincs');
}

async function billingPage(client, session, url) {
  const en = (session?.language || 'en') !== 'hu';
  const language = en ? 'en' : 'hu';
  const t = en ? {
    noGuildTitle: 'No manageable server', noGuildText: 'Invite NEXA Bot to a server you manage first.',
    success: '✓ Payment verified with Stripe and the subscription is active.',
    pending: 'The payment return was received, but activation could not be verified yet.',
    canceled: 'Checkout was cancelled. No charge was made.', failed: 'Payment action failed.',
    currentStripe: 'CURRENT STRIPE SUBSCRIPTION', currentPlan: 'CURRENT PLAN', none: 'No Stripe subscription',
    noneHelp: 'This does not change the server’s Free plan or an Owner-granted plan.', monthly: 'Monthly', yearly: 'Yearly',
    next: 'next renewal', ends: 'ends at the end of the billing period', portal: 'Manage billing and cancellation',
    title: 'Subscription & billing', lead: 'Card details are handled only by Stripe’s secure checkout. NEXA never sees or stores card details.',
    overview: 'Subscription overview', incomplete: 'Online billing is not fully configured yet. The Owner Center shows which Stripe secret or Price ID is missing.',
    target: 'Subscription server', chooseServer: 'Select server', change: 'CHANGE PLAN', choosePlan: 'Choose a paid subscription',
    month: 'month', year: 'year', monthlyChoice: 'Monthly', yearlyChoice: 'Yearly', unavailable: 'unavailable', checkout: 'Continue to secure checkout',
    setupError: 'Stripe setup error', seeError: 'Show the exact error', recommended: 'RECOMMENDED',
    stepServer: '1 · Server', stepPlan: '2 · Plan', stepPayment: '3 · Secure payment', protected: 'Encrypted Stripe checkout'
  } : {
    noGuildTitle: 'Nincs kezelhető szerver', noGuildText: 'Előbb hívd meg a NEXA Botot egy olyan szerverre, amelyet kezelsz.',
    success: '✓ A fizetést a Stripe-nál ellenőriztük, az előfizetés aktív.',
    pending: 'A fizetési visszatérés megérkezett, de az aktiválás még nem volt ellenőrizhető.',
    canceled: 'A fizetés megszakadt, nem történt terhelés.', failed: 'A fizetési művelet nem sikerült.',
    currentStripe: 'JELENLEGI STRIPE ELŐFIZETÉS', currentPlan: 'JELENLEGI CSOMAG', none: 'Nincs Stripe-előfizetés',
    noneHelp: 'A szerver Free vagy Owner által adott csomagját ez nem módosítja.', monthly: 'Havi', yearly: 'Éves',
    next: 'következő forduló', ends: 'a ciklus végén megszűnik', portal: 'Számlázás és lemondás kezelése',
    title: 'Előfizetés és számlázás', lead: 'A kártyaadatokat kizárólag a Stripe biztonságos oldala kezeli; a NEXA nem látja és nem tárolja őket.',
    overview: 'Előfizetések áttekintése', incomplete: 'A fizetés még nincs teljesen bekapcsolva. Az Owner Centerben látható, mely Stripe-kulcs vagy Price ID hiányzik.',
    target: 'Előfizetés cél-szervere', chooseServer: 'Szerver kiválasztása', change: 'CSOMAGVÁLTÁS', choosePlan: 'Válassz fizetős csomagot',
    month: 'hó', year: 'év', monthlyChoice: 'Havi', yearlyChoice: 'Éves', unavailable: 'nem elérhető', checkout: 'Tovább a biztonságos fizetéshez',
    setupError: 'Stripe-beállítási hiba', seeError: 'Pontos hiba megtekintése', recommended: 'AJÁNLOTT',
    stepServer: '1 · Szerver', stepPlan: '2 · Csomag', stepPayment: '3 · Biztonságos fizetés', protected: 'Titkosított Stripe fizetés'
  };
  const guilds = await manageableGuilds(client, session);
  if (!guilds.length) return errorPage(t.noGuildTitle, t.noGuildText, session);
  const requested = String(url.searchParams.get('guild') || '');
  const selected = guilds.find(({ botGuild }) => botGuild.id === requested) || guilds[0];
  let activationError = '';
  let activated = false;
  const checkoutSessionId = String(url.searchParams.get('session_id') || '').trim();
  if (url.searchParams.get('success') === '1') {
    try {
      if (!checkoutSessionId) throw new Error(en ? 'Missing Checkout Session ID.' : 'Hiányzik a Checkout Session azonosító.');
      await reconcileCheckoutSession({
        sessionId: checkoutSessionId,
        guildId: selected.botGuild.id,
        discordUserId: session.user.id
      });
      activated = true;
      await recordAudit('billing_checkout_reconciled', {
        actorId: session.user.id,
        guildId: selected.botGuild.id,
        metadata: { checkoutSessionId: checkoutSessionId.slice(0, 80) }
      });
    } catch (error) {
      activationError = String(error.message || error).slice(0, 500);
      await recordError(error, { command: 'billing_checkout_reconcile', guildId: selected.botGuild.id, userId: session.user.id });
    }
  }
  const subscription = getGuildSubscription(selected.botGuild.id);
  const readiness = await validateStripeConfiguration();
  const options = guilds.map(({ botGuild }) => option(botGuild.id, botGuild.name, selected.botGuild.id)).join('');
  const billingError = String(url.searchParams.get('error') || '').slice(0, 500);
  const notice = activated
    ? `<div class="notice">${t.success}</div>`
    : url.searchParams.get('success') === '1'
      ? `<div class="notice error"><strong>${escapeHtml(t.pending)}</strong><br>${escapeHtml(activationError)}</div>`
    : url.searchParams.get('canceled') === '1'
      ? `<div class="notice warn">${t.canceled}</div>`
      : billingError ? `<div class="notice error"><strong>${t.failed}</strong><br>${escapeHtml(billingError)}</div>` : '';
  const current = subscription
    ? `<section class="card"><div class="section-kicker">${t.currentStripe}</div><h2><span class="badge ${escapeHtml(subscription.plan)}">${planName(subscription.plan)}</span> ${escapeHtml(subscriptionStatusLabel(subscription.status, language))}</h2><p class="muted">${subscription.billingCycle === 'yearly' ? t.yearly : t.monthly}${subscription.expiresAt ? ` · ${t.next}: ${escapeHtml(subscription.expiresAt.toLocaleDateString(en ? 'en-GB' : 'hu-HU'))}` : ''}${subscription.cancelAtPeriodEnd ? ` · ${t.ends}` : ''}</p><form method="post" action="/billing/portal" data-billing-form><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="guild_id" value="${escapeHtml(selected.botGuild.id)}"><button class="btn" type="submit">${t.portal}</button></form></section>`
    : `<section class="card"><div class="section-kicker">${t.currentPlan}</div><h2>${t.none}</h2><p class="muted">${t.noneHelp}</p></section>`;
  const cards = ['pro', 'ultimate'].map((key) => {
    const plan = PLAN_CATALOG[key];
    const monthlyReady = Boolean(readiness.secret && readiness.prices[`${key}:monthly`]);
    const yearlyReady = Boolean(readiness.secret && readiness.prices[`${key}:yearly`]);
    const disabled = !monthlyReady && !yearlyReady;
    const action = disabled
      ? `<div class="notice error billing-inline-error"><strong>${t.setupError}</strong><br>${escapeHtml(readiness.details.prices[`${key}:monthly`]?.message || readiness.details.secret.message)}</div><a class="btn secondary" href="#stripe-readiness">${t.seeError}</a>`
      : `<button class="btn${key === 'ultimate' ? '' : ' secondary'}" type="submit">${t.checkout}</button>`;
    const features = en ? plan.featuresEn : plan.features;
    return `<article class="billing-plan billing-plan-${key}${key === 'ultimate' ? ' featured' : ''}"><div class="billing-plan-head"><div><span class="badge ${key}">NEXA ${plan.name.toUpperCase()}</span><h3>${formatEur(plan.monthly, language)} <small>/ ${t.month}</small></h3><div class="muted">${formatEur(plan.yearly, language)} / ${t.year}</div></div>${key === 'ultimate' ? `<span class="billing-recommended">${t.recommended}</span>` : ''}</div><ul class="billing-feature-list">${features.map((feature) => `<li>${escapeHtml(feature)}</li>`).join('')}</ul><form method="post" action="/billing/checkout" data-billing-form><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="plan" value="${key}"><input type="hidden" name="guild_id" value="${escapeHtml(selected.botGuild.id)}"><div class="billing-cycle"><label class="${monthlyReady ? '' : 'cycle-disabled'}"><input type="radio" name="cycle" value="monthly"${monthlyReady ? ' checked' : ' disabled'}> <span>${t.monthlyChoice}</span>${monthlyReady ? '' : `<small>${t.unavailable}</small>`}</label><label class="${yearlyReady ? '' : 'cycle-disabled'}"><input type="radio" name="cycle" value="yearly"${!monthlyReady && yearlyReady ? ' checked' : ''}${yearlyReady ? '' : ' disabled'}> <span>${t.yearlyChoice}</span>${yearlyReady ? '' : `<small>${t.unavailable}</small>`}</label></div>${action}<div class="checkout-trust">⌁ ${t.protected}</div></form></article>`;
  }).join('');
  const readinessChecks = [
    ['STRIPE_SECRET_KEY', readiness.details.secret],
    ['STRIPE_WEBHOOK_SECRET', readiness.details.webhook],
    ['STRIPE_PRICE_PRO_MONTHLY', readiness.details.prices['pro:monthly']],
    ['STRIPE_PRICE_PRO_YEARLY', readiness.details.prices['pro:yearly']],
    ['STRIPE_PRICE_ULTIMATE_MONTHLY', readiness.details.prices['ultimate:monthly']],
    ['STRIPE_PRICE_ULTIMATE_YEARLY', readiness.details.prices['ultimate:yearly']]
  ];
  const readinessPanel = `<details class="card section billing-diagnostics" id="stripe-readiness"${!readiness.fullyReady ? ' open' : ''}><summary><span><span class="section-kicker">STRIPE READINESS · ${escapeHtml((readiness.mode || 'OFFLINE').toUpperCase())}</span><strong>${en ? 'Live payment diagnostics' : 'Élő fizetési diagnosztika'}</strong></span><b>${readiness.fullyReady ? `✓ ${en ? 'READY' : 'KÉSZ'}` : `! ${en ? 'ACTION NEEDED' : 'BEÁLLÍTÁS KELL'}`}</b></summary><div class="billing-diagnostics-body"><p class="muted">${en ? 'NEXA verifies every configured Price directly with Stripe. Secret values are never exposed.' : 'A NEXA minden beállított Price azonosítót közvetlenül ellenőriz a Stripe-nál. Titkos értéket soha nem jelenít meg.'}</p><div class="readiness-grid">${readinessChecks.map(([name, result]) => `<div class="readiness-item ${result?.ready ? 'ready' : 'missing'}"><span>${name}</span><b>${result?.ready ? `✓ ${en ? 'VERIFIED' : 'ELLENŐRIZVE'}` : `! ${en ? 'ERROR' : 'HIBA'}`}</b><small>${escapeHtml(result?.message || (en ? 'No diagnostic result.' : 'Nincs diagnosztikai eredmény.'))}</small></div>`).join('')}</div>${!readiness.checkoutReady ? `<div class="notice warn" style="margin-top:14px">${en ? 'Checkout is unavailable until the Stripe secret and at least one recurring EUR Price are verified.' : 'A fizetés addig nem indítható, amíg a Stripe-kulcs és legalább egy ismétlődő EUR Price nincs ellenőrizve.'}</div>` : ''}</div></details>`;
  const persistence = databaseHealth();
  const databaseWarning = persistence.persistent ? '' : `<div class="notice error"><strong>${en ? 'Persistent database unavailable.' : 'A tartós adatbázis nem érhető el.'}</strong><br>${en ? 'Do not accept live payments until DATABASE_URL is connected, otherwise an activation can be lost after a restart.' : 'Ne fogadj éles fizetést addig, amíg a DATABASE_URL nincs csatlakoztatva, mert újraindításkor elveszhet az aktiválás.'}</div>`;
  const paymentState = readiness.checkoutReady ? (en ? 'Stripe ready' : 'Stripe kész') : (en ? 'Setup required' : 'Beállítás szükséges');
  const content = `<div class="billing-page"><div class="page-head billing-page-head"><div><div class="section-kicker">NEXA SUBSCRIPTION CENTER</div><h1>${t.title}</h1><p class="muted">${t.lead}</p></div><a class="btn secondary" href="/subscriptions?lang=${language}">${t.overview}</a></div><div class="billing-steps"><div class="active"><span>01</span><strong>${t.stepServer}</strong></div><div class="active"><span>02</span><strong>${t.stepPlan}</strong></div><div class="${readiness.checkoutReady ? 'active' : ''}"><span>03</span><strong>${t.stepPayment}</strong></div></div>${notice}${databaseWarning}${!readiness.fullyReady ? `<div class="notice warn">${t.incomplete}</div>` : ''}<section class="billing-selector card"><div class="billing-selected-server">${guildIcon(selected.botGuild)}<div><span>${t.target}</span><strong>${escapeHtml(selected.botGuild.name)}</strong><small>${escapeHtml(selected.botGuild.id)}</small></div></div><form method="get" action="/billing"><select name="guild">${options}</select><button class="btn secondary" type="submit">${t.chooseServer}</button></form><div class="billing-health ${readiness.checkoutReady ? 'ready' : 'missing'}"><i></i><span>${paymentState}</span></div></section><div class="billing-grid" id="subscription-action">${current}<section class="card billing-plans-shell"><div class="section-kicker">${t.change}</div><h2>${t.choosePlan}</h2><div class="billing-plans">${cards}</div></section></div>${readinessPanel}</div>`;
  return layout(en ? 'Subscription' : 'Előfizetés', content, session, getGuildConfig(selected.botGuild.id).branding);
}
function platformShowcasePage(session, language = 'hu') {
  const en = language === 'en';
  const dashboardHref = session ? '/dashboard' : '/login';
  const copy = en ? {
    title: 'Discord operations with NEXA',
    lead: 'Configure moderation, tickets, roles and automation for each server. Your team can work from Discord panels and review changes in the dashboard.',
    primary: session ? 'Open dashboard' : 'Sign in with Discord', invite: 'Invite NEXA Bot',
    modules: 'NEXA modules', workflow: 'From setup to recovery',
    knowledgeTitle: 'Find the right setup for your server',
    knowledgeLead: 'Look up each module’s permissions, controls and configuration requirements.',
    knowledge: 'Open knowledge base'
  } : {
    title: 'Discord-szerverkezelés a NEXA-val',
    lead: 'Állítsd be szerverenként a moderációt, a ticketeket, a rangokat és az automatizálást. A csapatod Discord-panelekről dolgozhat, a műveleteket a webes felületen követheted.',
    primary: session ? 'Vezérlőpult megnyitása' : 'Belépés Discorddal', invite: 'NEXA Bot meghívása',
    modules: 'NEXA-modulok', workflow: 'A beállítástól a helyreállításig',
    knowledgeTitle: 'Útmutató a szervered beállításához',
    knowledgeLead: 'Nézd meg a modulokhoz tartozó jogosultságokat, eszközöket és beállítási feltételeket.',
    knowledge: 'Tudásközpont megnyitása'
  };
  const systems = en ? [
    ['OS', 'NEXA OS Studio', 'Build signed, repeatable server blueprints with a local engine and a zero-delete Digital Twin preview.', ['Local engine', 'Digital Twin', 'Signed plan'], 'primary'],
    ['SH', 'NEXA Shield', 'Layered Automod, raid detection, Bot Guard and emergency lockdown with traceable decisions.', ['Anti-Nuke', 'Raid defense', 'Bot Guard'], 'shield'],
    ['CG', 'ChronoGuard', 'Detect structural drift through signed snapshots and prepare previewed, owner-approved recovery.', ['Snapshots', 'Drift map', 'Recovery'], 'cyan'],
    ['AG', 'AEGIS Permission DNA', 'Map dangerous privileges, role hierarchy, blast radius and identities the bot cannot contain.', ['Risk score', 'Role DNA', 'Containment'], 'violet'],
    ['CD', 'Command Deck', 'Configure modules, channels, roles, command language and branding separately for every server.', ['Live state', 'Draft recovery', 'Validation'], 'blue'],
    ['WF', 'Workflow Studio', 'Design forms, approvals, target channels, role access, pings and case-number rules without code.', ['Custom forms', 'Approvals', 'Role access'], 'gold'],
    ['SP', 'Support Bridge', 'Connect web requests to private Discord tickets with live status, staff replies and transcripts.', ['Web ↔ Discord', 'Live sync', 'Transcript'], 'mint'],
    ['AI', 'NEXA AI', 'Permission-bound channel and DM assistance with cooldowns, usage limits and consent-based memory.', ['AI channels', 'Private DM', 'Opt-in memory'], 'rose'],
    ['ER', 'ER:LC Bridge', 'Keep private-server credentials encrypted while exposing controlled telemetry and owner operations.', ['Encrypted key', 'Telemetry', 'Owner console'], 'slate']
  ] : [
    ['OS', 'NEXA OS Studio', 'Aláírt, ismételhető szerverterv helyi motorral és törlésmentes Digital Twin előnézettel.', ['Helyi motor', 'Digital Twin', 'Aláírt terv'], 'primary'],
    ['SH', 'NEXA Shield', 'Többrétegű Automod, raidfelismerés, Bot Guard és vészlezárás visszakövethető döntésekkel.', ['Anti-Nuke', 'Raidvédelem', 'Bot Guard'], 'shield'],
    ['CG', 'ChronoGuard', 'Aláírt pillanatképekkel észleli a szerkezeti eltérést, majd előnézetes helyreállítást készít.', ['Pillanatkép', 'Drift térkép', 'Helyreállítás'], 'cyan'],
    ['AG', 'AEGIS Permission DNA', 'Feltérképezi a veszélyes jogokat, ranghierarchiát, robbanási sugarat és elszigetelési hiányt.', ['Kockázati pont', 'Jogosultság-DNS', 'Elszigetelés'], 'violet'],
    ['CD', 'Command Deck', 'Szerverenként kezeli a modulokat, csatornákat, rangokat, parancsnyelvet és arculatot.', ['Élő állapot', 'Piszkozatmentés', 'Validáció'], 'blue'],
    ['WF', 'Workflow Studio', 'Kód nélkül készíthető egyedi adatlap, jóváhagyás, célcsatorna, rangping és ügyszámszabály.', ['Egyedi űrlap', 'Jóváhagyás', 'Rangjog'], 'gold'],
    ['SP', 'Support Bridge', 'A webes segítségkérést privát Discord-tickethez kapcsolja élő állapottal és átirattal.', ['Web ↔ Discord', 'Élő szinkron', 'Transcript'], 'mint'],
    ['AI', 'NEXA AI', 'Jogosultsághoz kötött csatornás és privát segítség korláttal és beleegyezéses memóriával.', ['AI-csatorna', 'Privát DM', 'Opt-in memória'], 'rose'],
    ['ER', 'ER:LC Bridge', 'Titkosítva tárolja a privátszerver-kulcsot, és ellenőrzött telemetriát ad az ownernek.', ['Titkosított kulcs', 'Telemetria', 'Owner konzol'], 'slate']
  ];
  const steps = en ? [
    ['01', 'Configure', 'Select the server, modules, channels, roles and operating language.'],
    ['02', 'Validate', 'NEXA checks permissions, required targets and unsafe configuration before saving.'],
    ['03', 'Operate', 'Staff work from Discord panels while the web reports live state and history.'],
    ['04', 'Recover', 'Signed snapshots and owner gates keep critical recovery deliberate and auditable.']
  ] : [
    ['01', 'Beállítás', 'Válaszd ki a szervert, modulokat, csatornákat, rangokat és működési nyelvet.'],
    ['02', 'Ellenőrzés', 'A NEXA mentés előtt ellenőrzi a jogokat, célokat és veszélyes beállításokat.'],
    ['03', 'Működtetés', 'A Staff Discord-panelekről dolgozik, a web pedig élő állapotot és előzményt mutat.'],
    ['04', 'Helyreállítás', 'Aláírt pillanatkép és owner jóváhagyás védi a kritikus helyreállítást.']
  ];
  const cards = systems.map(([code, title, body, tags, tone]) => `<article class="nexa-module nexa-module-${escapeHtml(tone)}" id="platform-${code.toLowerCase()}">
      <span class="nexa-module-code" aria-hidden="true">${code}</span>
      <h3>${escapeHtml(title)}</h3><p>${escapeHtml(body)}</p>
      <ul>${tags.map(tag => `<li>${escapeHtml(tag)}</li>`).join('')}</ul>
    </article>`).join('');
  const highlights = systems.filter(([code]) => ['SH', 'CD', 'SP'].includes(code));
  const flow = steps.map(([, title, body]) => `<li><h3>${escapeHtml(title)}</h3><p>${escapeHtml(body)}</p></li>`).join('');
  const content = `<div class="nexa-platform">
<style>
.nexa-platform{display:grid;gap:clamp(23px,4vw,42px);width:100%;max-width:1240px;margin:0 auto;color:#f1f4ff}
.nexa-platform-hero{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(240px,1fr);align-items:center;gap:clamp(14px,3vw,33px);padding:clamp(18px,4vw,43px);border:1px solid #3b4e79;border-radius:16px;background:radial-gradient(ellipse at 91% 9%,#505ab773,transparent 58%),linear-gradient(120deg,#13203a,#181e3b 77%)}
.nexa-platform h1{max-width:19ch;margin:0 0 12px;font-size:clamp(31px,5vw,54px);letter-spacing:-.046em;line-height:1.03;overflow-wrap:anywhere}
.nexa-platform h2{margin:0 0 13px;font-size:clamp(23px,3.2vw,34px);line-height:1.15;letter-spacing:-.027em}
.nexa-platform p{margin:0;color:#b7c5e0;line-height:1.55}
.nexa-platform-hero p{max-width:52ch;font-size:16px}
.nexa-platform-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
.nexa-platform-action{display:inline-flex;align-items:center;gap:8px;min-height:43px;padding:8px 12px;border:1px solid #697cbc;border-radius:8px;background:#202d52;color:#eef3ff!important;font-size:14px;font-weight:700;text-decoration:none}
.nexa-platform-action.primary{border-color:#a59bff;background:#a299f5;color:#11152a!important}
.nexa-platform-action:hover{filter:brightness(1.13)}
.nexa-platform :is(.nexa-platform-action,.nexa-platform-index a):focus-visible{outline:2px solid #a4e7fc;outline-offset:3px}
.nexa-platform-index{display:grid;gap:7px;padding:12px;border:1px solid #5a6796;border-radius:13px;background:#101a31d9}
.nexa-platform-index strong{margin:1px 5px 4px;color:#cedaff;font-size:14px}
.nexa-platform-index a{--module-accent:#91d7ef;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:11px;min-height:44px;padding:7px 9px;border:1px solid #344565;border-radius:8px;background:#182642;color:#edf2ff;text-decoration:none;font-size:14px;font-weight:650}
.nexa-platform-index a:nth-of-type(2){--module-accent:#aba3ff}
.nexa-platform-index a:nth-of-type(3){--module-accent:#e8add5}
.nexa-platform-index a:hover{background:#243256;border-color:var(--module-accent)}
.nexa-platform-index a>span:last-child{color:var(--module-accent)}
.nexa-modules{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:11px}
.nexa-module{--module-accent:#a69af9;min-width:0;scroll-margin-top:94px;padding:17px;border:1px solid #334569;border-top:2px solid var(--module-accent);border-radius:11px;background:linear-gradient(145deg,color-mix(in srgb,var(--module-accent) 9%,#16223d),#111a31 75%)}
.nexa-module:is(.nexa-module-cyan,.nexa-module-shield,.nexa-module-mint){--module-accent:#81d5ed}
.nexa-module:is(.nexa-module-blue,.nexa-module-slate){--module-accent:#92aff7}
.nexa-module-rose{--module-accent:#edabd4}
.nexa-module-gold{--module-accent:#f6cb95}
.nexa-module-code{display:inline-grid;place-items:center;min-width:30px;min-height:28px;padding:3px 6px;border:1px solid color-mix(in srgb,var(--module-accent) 45%,#202c4c);border-radius:6px;background:color-mix(in srgb,var(--module-accent) 13%,#18213b);color:var(--module-accent);font-size:12px;font-weight:800}
.nexa-module h3{margin:10px 0 6px;font-size:18px;line-height:1.23}
.nexa-module p,.nexa-platform-flow p{font-size:14px}
.nexa-module ul{display:flex;flex-wrap:wrap;gap:5px 12px;margin:12px 0 0;padding:0;list-style:none;color:var(--module-accent);font-size:12px;line-height:1.35}
.nexa-platform-flow ol{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:11px;margin:0;padding:0;list-style:none;counter-reset:nexa-platform-step}
.nexa-platform-flow li{position:relative;min-width:0;padding:13px 13px 13px 44px;border:1px solid #34496f;border-radius:9px;background:#131f37;counter-increment:nexa-platform-step}
.nexa-platform-flow li::before{content:counter(nexa-platform-step);position:absolute;top:13px;left:11px;display:grid;place-items:center;width:22px;height:23px;border:1px solid #7479af;border-radius:6px;color:#c1b6ff;font-size:12px;font-weight:750}
.nexa-platform-flow h3{margin:0 0 5px;font-size:15px}
.nexa-platform-knowledge{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:11px;padding:17px;border:1px solid #435888;border-radius:11px;background:linear-gradient(110deg,#1d2c4d,#17213b)}
.nexa-platform-knowledge h2{margin:0 0 5px;font-size:21px}
@media(max-width:1030px){.nexa-platform-flow ol,.nexa-modules{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){.nexa-platform-hero{grid-template-columns:minmax(0,1fr)}.nexa-platform h1{max-width:none}}
@media(max-width:500px){.nexa-modules,.nexa-platform-flow ol{grid-template-columns:minmax(0,1fr)}}
@media(prefers-reduced-motion:no-preference){.nexa-platform :is(.nexa-platform-action,.nexa-platform-index a){transition:background-color .15s ease,filter .15s ease}}
</style>
<section class="nexa-platform-hero">
  <div><h1>${copy.title}</h1><p>${copy.lead}</p><div class="nexa-platform-actions"><a class="nexa-platform-action primary" href="${dashboardHref}">${copy.primary}</a><a class="nexa-platform-action" href="${escapeHtml(inviteUrl())}">${copy.invite}</a></div></div>
  <nav class="nexa-platform-index" aria-label="${copy.modules}"><strong>${copy.modules}</strong>${highlights.map(([code, title]) => `<a href="#platform-${code.toLowerCase()}"><span class="nexa-module-code" aria-hidden="true">${code}</span>${escapeHtml(title)}<span aria-hidden="true">→</span></a>`).join('')}</nav>
</section>
<section aria-labelledby="nexa-modules-title"><h2 id="nexa-modules-title">${copy.modules}</h2><div class="nexa-modules">${cards}</div></section>
<section class="nexa-platform-flow" aria-labelledby="nexa-workflow-title"><h2 id="nexa-workflow-title">${copy.workflow}</h2><ol>${flow}</ol></section>
<section class="nexa-platform-knowledge"><div><h2>${copy.knowledgeTitle}</h2><p>${copy.knowledgeLead}</p></div><a class="nexa-platform-action" href="/tudaskozpont${en ? '?lang=en' : ''}">${copy.knowledge}</a></section>
</div>`;
  return layout(en ? 'Platform' : 'NEXA Platform', content, session, null, language, 'platform');
}

function publicReferenceStyle() {
  return `<style>
.nexa-reference{max-width:1180px;margin:0 auto;min-width:0;color:#f1f3ff}
.nexa-reference-hero{position:relative;isolation:isolate;overflow:hidden;padding:clamp(22px,4vw,48px);border:1px solid #474d7c;border-radius:20px;background:
  radial-gradient(ellipse at 88% 0%,#6a55ad66,transparent 58%),
  radial-gradient(ellipse at 100% 100%,#26577c99,transparent 56%),
  linear-gradient(125deg,#171b3c,#10152d 62%)}
.nexa-reference-hero::before{content:"";position:absolute;inset:0;z-index:-1;background:repeating-linear-gradient(128deg,#dae3ff0b 0 1px,transparent 1px 18px);mask-image:linear-gradient(90deg,transparent 28%,#000);pointer-events:none}
.nexa-reference-hero h1{max-width:26ch;margin:0;font-size:clamp(30px,5.2vw,58px);letter-spacing:-.045em;line-height:1.04;overflow-wrap:anywhere}
.nexa-reference-hero p{max-width:60ch;margin:13px 0 0;color:#c5cde8;font-size:clamp(14px,1.5vw,17px);line-height:1.6}
.nexa-reference-hero .actions{margin-top:17px}
.nexa-reference :is(a,summary):focus-visible{outline:2px solid #aeb8ff;outline-offset:3px}
.nexa-command-groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;margin-top:14px}
.nexa-command-group{--reference-accent:#a99aff;min-width:0;padding:17px;border:1px solid #353d62;border-radius:14px;background:linear-gradient(125deg,#1d2341,#141a31);border-top:2px solid var(--reference-accent)}
.nexa-command-group:nth-child(2){--reference-accent:#72ccf1}
.nexa-command-group:nth-child(3){--reference-accent:#d999c9}
.nexa-command-group:nth-child(4){--reference-accent:#8aafff}
.nexa-command-group h2{margin:0 0 12px;color:#f0f3ff;font-size:20px;letter-spacing:-.02em}
.nexa-command-group ul{display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:0}
.nexa-command-group li{min-width:0}
.nexa-command-group code{display:block;padding:6px 9px;border:1px solid color-mix(in srgb,var(--reference-accent) 32%,#232b4e);border-radius:8px;background:color-mix(in srgb,var(--reference-accent) 12%,#111730);color:var(--reference-accent);font-size:13px;overflow-wrap:anywhere}
.nexa-reference-library{display:grid;grid-template-columns:minmax(210px,250px) minmax(0,1fr);align-items:start;gap:14px;margin-top:14px}
.nexa-reference-index{position:sticky;top:82px;display:grid;gap:4px;max-height:calc(100vh - 100px);padding:10px;overflow:auto;background:#151b34;border:1px solid #374264;border-radius:13px}
.nexa-reference-index a{min-width:0;padding:8px 9px;border-radius:7px;color:#c8d3f0;font-size:13px;line-height:1.35;overflow-wrap:anywhere;text-decoration:none}
.nexa-reference-index a:hover,.nexa-reference-index a:focus-visible{background:#292c55;color:#f3f5ff}
.nexa-reference-topics{display:grid;gap:8px;min-width:0}
.nexa-reference-topic{--topic-accent:#a591f9;border:1px solid #394467;border-inline-start:3px solid var(--topic-accent);border-radius:12px;background:#151d36;scroll-margin-top:94px}
.nexa-reference-topic:nth-child(3n+2){--topic-accent:#71c5ea}
.nexa-reference-topic:nth-child(3n){--topic-accent:#c994d4}
.nexa-reference-topic:has(:target){border-color:var(--topic-accent)}
.nexa-reference-topic summary{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:44px;padding:10px 14px;cursor:pointer;list-style:none;color:#edf1ff;font-size:15px;font-weight:650}
.nexa-reference-topic summary::-webkit-details-marker{display:none}
.nexa-reference-topic summary::after{content:"+";flex:none;color:var(--topic-accent);font-size:19px;line-height:1}
.nexa-reference-topic[open] summary::after{content:"−"}
.nexa-reference-topic dl{scroll-margin-top:135px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px;margin:0;padding:12px 14px 15px;border-top:1px solid #323d61}
.nexa-reference-topic dt{color:var(--topic-accent);font-size:13px;font-weight:700}
.nexa-reference-topic dd{margin:3px 0 0;color:#c7cfe7;font-size:14px;line-height:1.55;overflow-wrap:anywhere}
@media(max-width:850px){
  .nexa-reference-library{grid-template-columns:minmax(0,1fr)}
  .nexa-reference-index{position:static;grid-template-columns:repeat(2,minmax(0,1fr));max-height:155px}
}
@media(max-width:560px){
  .nexa-command-groups,.nexa-reference-topic dl{grid-template-columns:minmax(0,1fr)}
  .nexa-command-group{padding:14px}
  .nexa-reference-index a{min-height:40px}
}
</style>`;
}

function publicInfoPage(kind, session, language = 'hu') {
  if (kind === 'platform') return platformShowcasePage(session, language);
  const en = language === 'en';
  const pages = en ? {
    platform: ['Platform', 'A production-grade Discord operations platform built around secure automation, live oversight and owner-controlled integrations.', [
      ['Command Deck', 'Per-server modules, channels, roles, language and branding with clear saved-state feedback.'],
      ['Owner Operations', 'Network inventory, health, packages, audit, custom document workflows and full shift administration.'],
      ['NEXA OS Studio', 'Primary-owner-only written blueprints, signed previews, repeatable deployment and non-destructive recovery.'],
      ['NEXA Shield', 'Automod, raid detection, Anti-Nuke, whitelists and emergency lockdown with traceable decisions.'],
      ['ChronoGuard', 'Signed server snapshots, explainable drift detection, Incident Capsules and owner-approved safe recovery.'],
      ['AEGIS Permission DNA', 'Owner-only privilege intelligence for dangerous access, blast radius, containment gaps and permission drift.'],
      ['ER:LC Bridge', 'Encrypted private-server key storage, live server telemetry, player/staff overview and owner-only remote commands.'],
      ['Workflow Studio', 'Create custom forms with your own questions, target channel, access role, approval and case-number rules.'],
      ['NEXA AI', 'Private, permission-bound AI channels and direct assistance with consent-based memory and usage controls.']
    ]],
    commands: ['Commands', 'NEXA Bot combines clear Discord panels with slash commands for precise actions.', [
      ['Moderation', '/ban, /unban, /kick, /timeout, /untimeout, /warn, /warnings, /clearwarns, /clear, /slowmode, /lock, /unlock, /nick'],
      ['Information', '/userinfo, /serverinfo, /avatar, /help'],
      ['Community', '/szint, /szint-ranglista, /otlet, /szavazas, /rangpanel, /nyeremenyjatek'],
      ['System', '/beallitas, /vedelem, /nexa, /szolgalat, /chronoguard, /aegis']
    ]],
    privacy: ['Privacy notice', 'The bot stores only the Discord identifiers, server settings, moderation cases and usage statistics required for its features. For subscriptions it also stores Stripe customer and subscription identifiers, plan, status and renewal date, but never card details. Secret keys remain server-side or use authenticated encryption. Private AI conversations are not exposed in the Owner Center; personal memory requires explicit consent.', []],
    terms: ['Terms of service', 'Paid plans renew monthly or annually until cancelled in the Stripe Customer Portal. Cancellation normally takes effect at the end of the paid period. The current price and billing cycle are shown before checkout; mandatory consumer rights remain unaffected. Server owners remain responsible for lawful permissions, moderation and local rules. Access may be suspended for abuse, unsafe API load, non-payment or a security risk.', []]
  } : {
    platform: ['NEXA Platform', 'Production szintű Discord üzemeltetési rendszer biztonságos automatizálással, élő felügyelettel és owner által vezérelt integrációkkal.', [
      ['Command Deck', 'Szerverenkénti modulok, csatornák, rangok, nyelv és arculat egyértelmű mentési állapottal.'],
      ['Owner Operations', 'Hálózati áttekintés, állapot, csomagok, audit, egyedi dokumentumfolyamatok és teljes szolgálatkezelés.'],
      ['NEXA OS Studio', 'Csak az elsődleges owner által elérhető leírásos terv, aláírt előnézet, ismételhető telepítés és rombolásmentes javítás.'],
      ['NEXA Shield', 'Automod, raidfelismerés, Anti-Nuke, whitelist és vészlezárás visszakövethető döntésekkel.'],
      ['ChronoGuard', 'Aláírt szerverpillanatképek, magyarázható eltérésészlelés, Incident Capsule és Owner által jóváhagyott biztonságos helyreállítás.'],
      ['AEGIS Permission DNA', 'Owner-only jogosultsági intelligencia veszélyes hozzáféréshez, robbanási sugárhoz, elszigetelési hiányhoz és jogeltéréshez.'],
      ['ER:LC Bridge', 'Titkosított privátszerver-kulcs, élő szerveradatok, játékos- és staffnézet, owneres távoli parancsok.'],
      ['Workflow Studio', 'Saját kérdésekkel, célcsatornával, ranggal, jóváhagyással és ügyszámszabállyal készíthető adatlapok.'],
      ['NEXA AI', 'Jogosultsághoz kötött AI-csatornák és privát segítség beleegyezéses memóriával és használati korlátokkal.']
    ]],
    commands: ['Parancsok', 'A NEXA Bot fő funkciói átlátható Discord-panelekről és slash parancsokkal is elérhetők.', [
      ['Moderáció', '/ban, /unban, /kick, /timeout, /untimeout, /warn, /warnings, /clearwarns, /clear, /slowmode, /lock, /unlock, /nick'],
      ['Információ', '/userinfo, /serverinfo, /avatar, /help'],
      ['Közösség', '/szint, /szint-ranglista, /otlet, /szavazas, /rangpanel, /nyeremenyjatek'],
      ['Rendszer', '/beallitas, /vedelem, /nexa, /szolgalat, /chronoguard, /aegis']
    ]],
    privacy: ['Adatvédelmi tájékoztató', 'A bot csak a működéshez szükséges Discord-azonosítókat, szerverbeállításokat, moderációs eseteket és használati statisztikát tárolja. Előfizetésnél a Stripe ügyfél- és előfizetés-azonosítója, a csomag, az állapot és a fordulónap is mentésre kerül, bankkártyaadat azonban soha. A titkos kulcsok szerveroldali környezeti változók vagy hitelesített titkosítással tárolt értékek. Az Owner Center nem jelenít meg privát AI-beszélgetéseket; a személyes memória külön beleegyezést igényel.', []],
    terms: ['Felhasználási feltételek', 'A fizetős csomag havonta vagy évente automatikusan megújul a Stripe ügyfélportálon történő lemondásig. A lemondás főszabály szerint a kifizetett időszak végén lép életbe. A pontos ár és számlázási ciklus fizetés előtt látható; a kötelező fogyasztói jogokat ez nem korlátozza. A szervertulajdonos felel a jogosultságok, moderáció és helyi szabályzat jogszerű beállításáért. Visszaélés, veszélyes API-terhelés, nemfizetés vagy biztonsági kockázat esetén a hozzáférés felfüggeszthető.', []]
  };
  const [title, description, sections] = pages[kind] || pages.commands;
  const query = en ? '?lang=en' : '';
  if (kind === 'commands') {
    const groups = sections.map(([name, commands]) => `<article class="nexa-command-group"><h2>${escapeHtml(name)}</h2><ul>${commands.split(', ').map(command => `<li><code>${escapeHtml(command)}</code></li>`).join('')}</ul></article>`).join('');
    const content = `${publicReferenceStyle()}<div class="nexa-reference">
      <section class="nexa-reference-hero"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p>
        <div class="actions"><a class="btn secondary" href="/tudaskozpont?lang=${language}">${en ? 'Knowledge Base' : 'Tudásközpont'}</a><a class="btn" href="${escapeHtml(inviteUrl())}">${en ? 'Invite bot' : 'Bot meghívása'}</a></div>
      </section>
      <section class="nexa-command-groups" aria-label="${en ? 'Command groups' : 'Parancscsoportok'}">${groups}</section>
    </div>`;
    return layout(title, content, session, null, language, kind);
  }
  const relatedPath = kind === 'privacy' ? 'terms' : 'privacy';
  const relatedTitle = pages[relatedPath][0];
  return layout(title, `<article class="hero"><h1>${escapeHtml(title)}</h1><p class="lead">${escapeHtml(description)}</p>
    <div class="actions"><a class="btn secondary" href="/${query}">${en ? 'Home' : 'Kezdőlap'}</a><a href="/${relatedPath}?lang=${language}">${escapeHtml(relatedTitle)}</a></div>
  </article>`, session, null, language, kind);
}

function knowledgeBasePage(session, language = 'hu') {
  const en = language === 'en';
  const entries = en ? [
    ['01', 'Getting started and dashboard', 'Connect NEXA to a server, sign in with Discord OAuth2 and configure every guild separately.', 'Server owner, administrators and the selected dashboard role.', 'Dashboard → select server → Settings.', 'Bot invitation, correct Discord permissions and OAuth redirect URL.'],
    ['02', 'Moderation and Case IDs', 'Ban, kick, timeout, warnings, channel locks and cleanup. Every action receives an auditable Case ID.', 'Members with the required Discord moderation permission or configured staff role.', 'Discord commands and the Moderation module in the dashboard.', 'The NEXA role must sit above the target member and target role.'],
    ['03', 'Automod', 'Filters spam, flood, repeated text, mass mentions, invites, links, scams, caps, emoji abuse and blocked words.', 'Administrators configure it; enforcement runs automatically.', 'Dashboard → Automod / Protection.', 'Enable the desired filters, choose punishment and optional user, role or channel exceptions.'],
    ['04', 'Raid, Anti-Nuke and Bot Guard', 'Watches mass joins, channel or role destruction, bans, kicks, webhooks, permission changes and unapproved bots; it can lock the server immediately.', 'Administrators and leadership decide alerts; only trusted bots are exempt.', 'Dashboard → Protection, plus the log channel.', 'Audit Log permission, a correctly positioned NEXA role and a carefully maintained whitelist.'],
    ['05', 'AEGIS Permission DNA', 'Maps dangerous permissions, blast radius and accounts NEXA cannot contain. A cryptographic DNA baseline reveals later privilege drift.', 'Only the bot owner and owner-authorized operators.', 'Owner Center → server → AEGIS Permission DNA, or /aegis.', 'PostgreSQL for persistent baselines and Member intent for a complete scan.'],
    ['06', 'ChronoGuard Digital Twin', 'Stores signed server snapshots, explains structural drift and prepares non-destructive, previewed recovery.', 'Only the bot owner and owner-authorized operators.', 'Owner Center → server → ChronoGuard.', 'PostgreSQL; CHRONOGUARD_SIGNING_KEY is recommended for HMAC verification.'],
    ['07', 'Tickets and transcripts', 'Creates categorized private support rooms with claim, member management, close, delete and saved HTML transcript.', 'Members open tickets; configured staff handle them.', 'Dashboard → Ticket; publish the panel in a selected channel.', 'Ticket category, staff role and transcript/log channel.'],
    ['08', 'Welcome, autorole and verification', 'Greets new members, sends goodbye messages, assigns separate human/bot roles and can require button verification.', 'Administrators configure it; new members use verification.', 'Dashboard → Welcome / Auto Role.', 'Writable welcome channel and assignable roles below NEXA.'],
    ['09', 'Community systems', 'XP, rank rewards, leaderboards, role buttons, giveaways, polls, suggestions, announcements, starboard and temporary voice rooms.', 'Server members use them; staff configure and moderate them.', 'Dashboard modules and the related Discord panels.', 'Enable only the modules you need and select their channels and roles.'],
    ['10', 'NEXA AI', 'Responds in an appointed AI channel or DM, with cooldown, token limits, abuse protection and opt-in memory.', 'Users can ask; administrators decide where AI is enabled.', 'Dashboard → AI and the Discord AI panel.', 'OPENAI_API_KEY with available API credit; the key stays server-side.'],
    ['11', 'Shift management', 'Tracks duty start, pause, resume and end; owners can edit or fully reset records and inspect statistics.', 'The configured duty role uses it; owners manage records.', 'Discord duty panel and Owner Center → Shift management.', 'Duty role and optional duty log channel.'],
    ['12', 'Owner Center and access plans', 'Shows the complete server network, uptime, resources, errors, audits, paid subscriptions and complimentary plans.', 'The Owner Center is restricted to the bot owner and explicitly authorized operators; server managers can only access billing for their own servers.', 'Owner Center or Billing Center after Discord login.', 'BOT_OWNER_ID, PostgreSQL and Stripe secrets plus Price IDs for online billing.'],
    ['13', 'Custom commands and workflows', 'Creates text, embed and button replies plus custom forms with questions, target channel, allowed role, approval and optional case numbering.', 'Server admins create commands; RP/workflow tools require explicit owner enablement.', 'Dashboard → Custom Commands; Owner Center → Workflow Studio.', 'Chosen output channel, access/reviewer roles and an enabled module.'],
    ['14', 'RP, TGF and ER:LC bridge', 'Provides optional recruitment, records, publishing, service and encrypted ER:LC tools without making NEXA RP-specific.', 'Only on servers explicitly enabled by the bot owner.', 'Owner Center → enable RP system → TGF Forge / Document Studio / ER:LC.', 'Owner permission; ER:LC needs an API key stored with server-side encryption.'],
    ['15', 'NEXA OS Studio and Recovery Center', 'Turns a written owner request into a reviewed role, category, channel, permission, panel and module plan, then applies or repairs it without deleting server resources.', 'Only the primary BOT_OWNER_ID; delegated owner operators cannot open or run it.', 'Owner Center → Servers → NEXA OS Studio.', 'Manage Roles and Manage Channels for NEXA, PostgreSQL for restart-safe deployment history, and SESSION_SECRET for stable signed previews.']
  ] : [
    ['01', 'Kezdés és vezérlőpult', 'A NEXA csatlakoztatása, Discord OAuth2-belépés és minden szerver külön beállítása.', 'Szervertulajdonos, adminisztrátor és a kijelölt webes kezelőrang.', 'Vezérlőpult → szerver kiválasztása → Beállítások.', 'Botmeghívás, megfelelő Discord-jogok és helyes OAuth átirányítási cím.'],
    ['02', 'Moderáció és Case ID', 'Kitiltás, kirúgás, timeout, figyelmeztetés, csatornazárás és törlés. Minden intézkedés visszakereshető Case ID-t kap.', 'A szükséges Discord-joggal vagy kijelölt staff ranggal rendelkező tagok.', 'Discord-parancsok és a webes Moderáció modul.', 'A NEXA rangja legyen a kezelt tag és rang fölött.'],
    ['03', 'Automod', 'Szűri a spamet, floodot, ismétlést, tömeges említést, meghívókat, linkeket, scamet, caps- és emojispamet, valamint tiltott szavakat.', 'Az adminok állítják be, utána automatikusan működik.', 'Vezérlőpult → Automod / Védelem.', 'Kapcsold be a kívánt szűrőket, válassz büntetést és szükség esetén kivételeket.'],
    ['04', 'Raid, Anti-Nuke és Bot Guard', 'Figyeli a tömeges belépést, csatorna- és rangrombolást, banokat, kickeket, webhookokat, jogváltozásokat és az engedély nélküli botokat; veszélyben azonnal lezárhat.', 'A riasztásokról Admin és Vezetőség dönt; csak a megbízható botok kivételek.', 'Vezérlőpult → Védelem, az események pedig a beállított logcsatornába kerülnek.', 'Audit Log jog, jól elhelyezett NEXA-rang és gondosan kezelt whitelist.'],
    ['05', 'AEGIS Permission DNA', 'Feltérképezi a veszélyes jogokat, a lehetséges kár nagyságát és azt, kit nem tudna a bot elszigetelni. A kriptográfiai jogosultság-DNS jelzi a későbbi jogeltérést.', 'Kizárólag az elsődleges BOT_OWNER_ID fiók.', 'Owner Center → szerver → AEGIS Permission DNA, vagy /aegis.', 'Tartós bázishoz PostgreSQL, teljes vizsgálathoz Server Members Intent.'],
    ['06', 'ChronoGuard Digital Twin', 'Aláírt szerverpillanatképet készít, elmagyarázza a szerkezeti eltérést és rombolásmentes, előnézetes helyreállítást készít.', 'Kizárólag az elsődleges BOT_OWNER_ID fiók.', 'Owner Center → szerver → ChronoGuard.', 'PostgreSQL; hiteles HMAC-lánchoz ajánlott a CHRONOGUARD_SIGNING_KEY.'],
    ['07', 'Ticket és átirat', 'Kategóriás privát segítségcsatornát nyit claimmel, tagkezeléssel, lezárással, törléssel és mentett HTML-átirattal.', 'A tagok nyitják, a kijelölt staff kezeli.', 'Vezérlőpult → Ticket; a panelt a kiválasztott csatornába kell telepíteni.', 'Ticket kategória, staff rang és átirat- vagy logcsatorna.'],
    ['08', 'Üdvözlés, autorang és hitelesítés', 'Köszönti és búcsúztatja a tagokat, külön ember- és botrangot adhat, valamint gombos ellenőrzést kérhet.', 'Admin állítja be, az új tag használja a hitelesítést.', 'Vezérlőpult → Welcome / Auto Role.', 'Írható üdvözlőcsatorna és a NEXA rangja alatt lévő kiosztható rangok.'],
    ['09', 'Közösségi rendszerek', 'XP, jutalomrang, ranglista, gombos rang, nyereményjáték, szavazás, ötlet, közlemény, starboard és ideiglenes hangszoba.', 'A tagok használják, a staff állítja be és felügyeli.', 'Webes modulok és a hozzájuk tartozó Discord-panelek.', 'Csak a szükséges modulokat kapcsold be, majd rendeld hozzá a csatornákat és rangokat.'],
    ['10', 'NEXA AI', 'A kijelölt AI-csatornában vagy privát üzenetben válaszol cooldownnal, tokenlimittel, visszaélés-védelemmel és engedélyhez kötött memóriával.', 'A tagok kérdeznek, az admin dönti el, hol legyen engedélyezve.', 'Vezérlőpult → AI és a Discord AI-panel.', 'OPENAI_API_KEY használható API-egyenleggel; a kulcs csak szerveroldalon marad.'],
    ['11', 'Szolgálatkezelés', 'Méri a szolgálat indítását, szünetét, folytatását és végét; az Owner szerkesztheti vagy teljesen nullázhatja az adatokat.', 'A kijelölt szolgálati rang használja, az Owner kezeli az adatokat.', 'Discord szolgálati panel és Owner Center → Szolgálatkezelés.', 'Szolgálati rang és opcionális szolgálati naplócsatorna.'],
    ['12', 'Owner Center és csomagok', 'Megmutatja a teljes szerverhálózatot, uptime-ot, erőforrásokat, hibákat, auditot és funkcióállapotot; innen kezelhető blacklist, maintenance, fizetett előfizetés és ingyen kiosztott csomag.', 'Az Owner Center csak a bot Owner és az általa külön engedélyezett kezelők számára elérhető; a saját számlázást a szerver kezelője nyithatja meg.', 'Discord-belépés után az Owner Centerben vagy a Számlázási központban.', 'BOT_OWNER_ID, PostgreSQL és az online fizetéshez Stripe-kulcsok és Price ID-k.'],
    ['13', 'Egyedi parancsok és workflow-k', 'Szöveges, embed- és gombos válaszokat, valamint saját kérdéses adatlapot készít célcsatornával, használati ranggal, jóváhagyással és opcionális ügyszámmal.', 'A szerveradmin saját parancsot készít; az RP/workflow részt az Owner külön engedélyezi.', 'Vezérlőpult → Custom Commands; Owner Center → Workflow Studio.', 'Célcsatorna, használó/bíráló rang és bekapcsolt modul.'],
    ['14', 'RP, TGF és ER:LC Bridge', 'Opcionális felvételi, irat-, közzétételi, szolgálati és titkosított ER:LC-eszközöket ad anélkül, hogy a NEXA alapból RP-bot lenne.', 'Csak azon a szerveren, amelyen a bot Owner ezt külön bekapcsolta.', 'Owner Center → RP-rendszer bekapcsolása → TGF Forge / Iratstúdió / ER:LC.', 'Owner jogosultság; ER:LC-hez titkosítva tárolt API-kulcs.'],
    ['15', 'NEXA OS Studio és Recovery Center', 'A leírt owner-igényből ellenőrizhető rang-, kategória-, csatorna-, jogosultság-, panel- és modultervet készít, majd törlés nélkül telepíti vagy javítja.', 'Kizárólag az elsődleges BOT_OWNER_ID; a külön felvett Owner-kezelők sem nyithatják meg és nem futtathatják.', 'Owner Center → Szerverek → NEXA OS Studio.', 'NEXA Rangok kezelése és Csatornák kezelése jog, PostgreSQL az újraindításbiztos előzményekhez, valamint SESSION_SECRET a tartós tervaláíráshoz.']
  ];
  const labels = en
    ? { title: 'NEXA Knowledge Base', lead: 'A practical map of every major NEXA system: what it does, who can use it, where to configure it and what it needs.', what: 'What does it do?', who: 'Who can use it?', where: 'Where do I configure it?', need: 'What does it need?', back: 'Back to home', open: 'Open dashboard' }
    : { title: 'NEXA Tudásközpont', lead: 'Gyakorlati térkép minden fontos NEXA-rendszerhez: mit tud, ki használhatja, hol állítható és mi kell a működéséhez.', what: 'Mit csinál?', who: 'Ki használhatja?', where: 'Hol állítod?', need: 'Mi kell hozzá?', back: 'Vissza a kezdőlapra', open: 'Vezérlőpult megnyitása' };
  const links = entries.map(([number, title]) => `<a href="#topic-${escapeHtml(number)}">${escapeHtml(title)}</a>`).join('');
  const cards = entries.map(([number, title, what, who, where, need], index) => `<details class="nexa-reference-topic"${index === 0 ? ' open' : ''}>
    <summary>${escapeHtml(title)}</summary>
    <dl id="topic-${escapeHtml(number)}"><div><dt>${labels.what}</dt><dd>${escapeHtml(what)}</dd></div><div><dt>${labels.who}</dt><dd>${escapeHtml(who)}</dd></div><div><dt>${labels.where}</dt><dd>${escapeHtml(where)}</dd></div><div><dt>${labels.need}</dt><dd>${escapeHtml(need)}</dd></div></dl>
  </details>`).join('');
  const content = `${publicReferenceStyle()}<div class="nexa-reference">
    <section class="nexa-reference-hero"><h1>${labels.title}</h1><p>${labels.lead}</p>
      <div class="actions"><a class="btn secondary" href="/commands?lang=${language}">${en ? 'Commands' : 'Parancsok'}</a><a class="btn" href="${session ? '/dashboard' : '/login'}">${labels.open}</a></div>
    </section>
    <div class="nexa-reference-library">
      <nav class="nexa-reference-index" aria-label="${en ? 'Knowledge categories' : 'Tudástár kategóriák'}">${links}</nav>
      <section class="nexa-reference-topics" aria-label="${labels.title}">${cards}</section>
    </div>
  </div>`;
  return layout(labels.title, content, session, null, language, 'guide');
}

function errorPage(title, message, session = null) {
  const ownerReturn=Boolean(session?.currentPath?.startsWith('/owner'));
  const returnHref=session?(ownerReturn?'/owner?view=servers':'/dashboard'):'/';
  const en = session?.language === 'en';
  const returnLabel = ownerReturn ? (en ? 'Back to Owner Center' : 'Vissza az Owner Centerbe')
    : session ? (en ? 'Back to servers' : 'Vissza a szerverekhez') : 'Vissza a kezdőlapra';
  return layout(title, `<div class="card"><h1>${escapeHtml(title)}</h1><p class="error">${escapeHtml(message)}</p><a class="btn secondary" href="${returnHref}">${returnLabel}</a></div>`, session);
}

function guildIcon(guild) {
  return guild.icon
    ? `<img alt="" src="https://cdn.discordapp.com/icons/${escapeHtml(guild.id)}/${escapeHtml(guild.icon)}.png">`
    : `<div class="server-icon">${escapeHtml(guild.name.slice(0, 2).toUpperCase())}</div>`;
}

function guildHiddenFromUser(settings, guildId, userId, guildOwnerId = null) {
  const hidden=(settings?.hiddenGuilds||[]).includes(String(guildId||''));
  if(!hidden)return false;
  return !isBotOwner(userId)&&(!userId||String(userId)!==String(guildOwnerId||''));
}

async function userCanManageGuild(session, oauthGuild, botGuild) {
  if(!botGuild||!session?.user?.id)return false;
  if(guildHiddenFromUser(getOwnerSettings(),botGuild.id,session.user.id,botGuild.ownerId))return false;
  if(isOwnerUser(session.user.id))return ownerCanSeeGuild(session.user.id,botGuild.id,getOwnerSettings(),botGuild.ownerId);
  const member=await botGuild.members.fetch({user:session.user.id,force:true}).catch(()=>null);
  if(!member)return false;
  const roleId=getGuildConfig(botGuild.id).roles.dashboard;
  return member.id===botGuild.ownerId||Boolean(member.permissions?.has(PermissionFlagsBits.ManageGuild))||Boolean(roleId&&member.roles.cache.has(roleId));
}

function ownerCanSeeGuild(userId, guildId, settings = getOwnerSettings(), guildOwnerId = null) {
  const id=String(userId||''), serverId=String(guildId||'');
  if(isBotOwner(id))return true;
  if(guildHiddenFromUser(settings,serverId,id,guildOwnerId))return false;
  if(!settings.ownerUsers?.includes(id))return false;
  const allowed=settings.ownerGuildAccess?.[id];
  if(Array.isArray(allowed)&&!allowed.includes(serverId))return false;
  if(settings.ownerSelfVisibility?.[id]===true&&Array.isArray(settings.ownerSelfGuildAccess?.[id]))return settings.ownerSelfGuildAccess[id].includes(serverId);
  return true;
}

async function manageableGuilds(client, session) {
  const ownerSettings = getOwnerSettings();
  if (isOwnerUser(session.user.id)) {
    return [...client.guilds.cache.values()].filter((guild)=>ownerCanSeeGuild(session.user.id,guild.id,ownerSettings,guild.ownerId)).map((botGuild) => ({
      botGuild,
      oauthGuild: {
        id: botGuild.id,
        name: botGuild.name,
        icon: botGuild.icon,
        owner: botGuild.ownerId === session.user.id,
        permissions: '0'
      }
    }));
  }
  const result = [];
  const seenGuildIds = new Set();
  for (const oauthGuild of session.guilds) {
    if (seenGuildIds.has(String(oauthGuild.id))) continue;
    seenGuildIds.add(String(oauthGuild.id));
    const botGuild = client.guilds.cache.get(oauthGuild.id);
    if (!botGuild) continue;
    if (await userCanManageGuild(session, oauthGuild, botGuild)) result.push({ oauthGuild, botGuild });
  }
  return result;
}

function nexaIntroduction() {
  return [
    'A NEXA magyar és angol nyelvű Discord-szerverkezelő bot.',
    '• Szervervédelem és anti-raid, moderáció és eseménynaplózás',
    '• Ticketpanelek, üdvözlőüzenetek és automatikus rangok',
    '• Közösségi rendszerek, dokumentumok és adatlapok',
    '• NEXA AI és webes kezelőfelület',
    'NEXA meghívása: ' + inviteUrl(),
    'Webes kezelőfelület: ' + rootUrl(),
    'NEXA Support: https://discord.gg/6fjQFAVqNz'
  ].join('\n');
}

async function ownerDashboard(client, session, saved = false, options = {}) {
  const settings = getOwnerSettings();
  const primaryOwner = isBotOwner(session.user.id);
  const ownerViewKeys = primaryOwner
    ? ['overview', 'servers', 'system', 'plans', 'access', 'audit', 'operations', 'activity']
    : ['overview', 'servers', 'activity'];
  const ownerView = ownerViewKeys.includes(String(options.view || '')) ? String(options.view) : 'overview';
  const pinnedGuilds = new Set((isBotOwner(session.user.id) ? settings.pinnedGuilds : settings.ownerPinnedGuilds?.[session.user.id]) || []);
  const guilds = [...client.guilds.cache.values()]
    .filter((guild)=>ownerCanSeeGuild(session.user.id,guild.id,settings,guild.ownerId))
    .sort((a, b) => Number(pinnedGuilds.has(b.id)) - Number(pinnedGuilds.has(a.id)) || Number(b.memberCount || 0) - Number(a.memberCount || 0));
  const search = String(options.search || '').trim().slice(0, 100);
  const normalizedSearch = search.toLocaleLowerCase('hu-HU');
  const selectedPlan = ['free', 'pro', 'ultimate'].includes(String(options.plan || '').toLowerCase()) ? String(options.plan).toLowerCase() : '';
  const pinnedOnly = String(options.pinned || '') === '1';
  const filteredGuilds = guilds.filter((guild) => {
    const matchesSearch = !normalizedSearch || guild.id.includes(normalizedSearch) || guild.name.toLocaleLowerCase('hu-HU').includes(normalizedSearch);
    const matchesPlan = !selectedPlan || getGuildPlan(guild.id) === selectedPlan;
    return matchesSearch && matchesPlan && (!pinnedOnly || pinnedGuilds.has(guild.id));
  });
  const activityGuildId = String(options.activityGuild || '').trim().slice(0, 22);
  const activityGuilds = ownerView === 'activity' ? filteredGuilds.filter(guild => !activityGuildId || activityGuildId === guild.id) : [];
  const activityGuildIds = activityGuilds.map(guild => guild.id);
  const pageSize = 24;
  const totalPages = Math.max(1, Math.ceil(filteredGuilds.length / pageSize));
  const requestedPage = Number.parseInt(options.page, 10);
  const page = Math.min(totalPages, Math.max(1, Number.isInteger(requestedPage) ? requestedPage : 1));
  const visibleGuilds = filteredGuilds.slice((page - 1) * pageSize, page * pageSize);
  const overviewGuilds = new Map((ownerView === 'overview' ? guilds : []).map(guild => [guild.id, guild]));
  const overviewGuildIds = [...overviewGuilds.keys()];
  const overviewDays = ownerView === 'overview' ? (() => {
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    const midday = Date.parse(today + 'T12:00:00Z');
    return Array.from({ length: 7 }, (_, index) =>
      new Date(midday - (6 - index) * 86_400_000).toISOString().slice(0, 10));
  })() : [];
  const resolveUsers = async (ids) => Promise.all(ids.map(async (id) => {
    const user = client.users.cache.get(id) || await client.users.fetch(id).catch(() => null);
    return { id, label: user ? (user.globalName || user.username || user.tag) : 'Ismeretlen felhasználó' };
  }));
  const [allowedUsers, ownerUsers, summary, operations, errors, audit, premiumResult, subscriptionResult, paymentSummaryResult, paymentsResult, activityResult, overviewUsage, overviewAudit] = await Promise.all([
    resolveUsers(settings.aiAllowedUsers),
    resolveUsers(settings.ownerUsers),
    usageSummary(),
    operationalSummary(),
    recentEvents('errors', 8),
    recentEvents('audit', 8),
    dbQuery('SELECT guild_id, premium_type, starts_at, expires_at, granted_by, source, note FROM nexabot_premium ORDER BY starts_at DESC LIMIT 250').catch(() => null),
    dbQuery('SELECT guild_id, discord_user_id, plan, billing_cycle, status, current_period_end, cancel_at_period_end, updated_at FROM nexabot_subscriptions ORDER BY updated_at DESC LIMIT 250').catch(() => null),
    dbQuery("SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'paid' AND currency = 'eur'), 0) AS total_paid, COALESCE(SUM(amount) FILTER (WHERE status = 'paid' AND currency = 'eur' AND created_at >= NOW() - INTERVAL '30 days'), 0) AS paid_30d, COUNT(*) FILTER (WHERE status = 'paid') AS successful, COUNT(*) FILTER (WHERE status <> 'paid') AS failed FROM nexabot_payments").catch(() => null),
    dbQuery('SELECT stripe_invoice_id, guild_id, amount, currency, status, paid_at, created_at FROM nexabot_payments ORDER BY created_at DESC LIMIT 50').catch(() => null),
    activityGuildIds.length ? dbQuery(`SELECT guild_id,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS events_24h,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS events_7d,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS events_30d,
      COUNT(DISTINCT user_id) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days' AND user_id IS NOT NULL)::int AS active_users_30d,
      MAX(created_at) AS last_activity
      FROM nexabot_usage_events WHERE guild_id = ANY($1::text[]) AND created_at >= NOW() - INTERVAL '30 days'
      GROUP BY guild_id`, [activityGuildIds]).catch(() => null) : { rows: [] },
    overviewGuildIds.length ? dbQuery(`
      SELECT TO_CHAR(created_at AT TIME ZONE 'Europe/Budapest', 'YYYY-MM-DD') AS day, COUNT(*)::int AS total
      FROM nexabot_usage_events
      WHERE guild_id = ANY($1::text[])
        AND created_at >= ($2::date::timestamp AT TIME ZONE 'Europe/Budapest')
        AND created_at < (($3::date + 1)::timestamp AT TIME ZONE 'Europe/Budapest')
      GROUP BY 1
    `, [overviewGuildIds, overviewDays[0], overviewDays.at(-1)]).catch(() => null) : { rows: [] },
    overviewGuildIds.length ? dbQuery(`
      SELECT action, guild_id, created_at
      FROM nexabot_audit_logs
      WHERE guild_id = ANY($1::text[])
      ORDER BY created_at DESC, id DESC
      LIMIT 6
    `, [overviewGuildIds]).catch(() => null) : { rows: [] }
  ]);
  await Promise.all(visibleGuilds.map((guild) => client.users.cache.get(guild.ownerId) || client.users.fetch(guild.ownerId).catch(() => null)));
  const runtime = runtimeStats(client);
  const activityByGuild=new Map((activityResult?.rows||[]).map(row=>[String(row.guild_id),row]));
  if(ownerView==='activity'&&!activityResult){for(const event of await recentEvents('usage',100)){const id=String(event.guild_id||event.guildId||'');if(!activityGuildIds.includes(id))continue;const row=activityByGuild.get(id)||{events_24h:0,events_7d:0,events_30d:0,active_users_30d:0,last_activity:null,_users:new Set()};const at=new Date(event.created_at||event.createdAt||0).getTime(),age=Date.now()-at;if(age<86_400_000)row.events_24h++;if(age<604_800_000)row.events_7d++;if(age<2_592_000_000){row.events_30d++;if(event.user_id||event.userId)row._users.add(String(event.user_id||event.userId));}if(!row.last_activity||at>new Date(row.last_activity).getTime())row.last_activity=new Date(at);row.active_users_30d=row._users.size;activityByGuild.set(id,row);}}
  const activityRows=activityGuilds.map(guild=>({guild,stats:activityByGuild.get(guild.id)||{}})).sort((a,b)=>Number(b.stats.events_24h||0)-Number(a.stats.events_24h||0)||Number(b.stats.events_30d||0)-Number(a.stats.events_30d||0));
  const activity24h=activityRows.reduce((sum,row)=>sum+Number(row.stats.events_24h||0),0),activity30d=activityRows.reduce((sum,row)=>sum+Number(row.stats.events_30d||0),0),activeGuildCount=activityRows.filter(row=>Number(row.stats.events_30d||0)>0).length;
  const activityTableRows=activityRows.length?activityRows.map(({guild,stats})=>{const events24=Number(stats.events_24h||0),events7=Number(stats.events_7d||0),events30=Number(stats.events_30d||0),last=stats.last_activity?new Date(stats.last_activity).toLocaleString('hu-HU',{timeZone:'Europe/Budapest'}):'Nincs rögzített adat';const state=events24?'Aktív az elmúlt 24 órában':events7?'Aktív az elmúlt 7 napban':events30?'Aktív az elmúlt 30 napban':'Nincs aktivitási adat';return `<tr><td><a href="/dashboard/guild/${escapeHtml(guild.id)}/control">${escapeHtml(guild.name)}</a><br><span class="muted">${escapeHtml(guild.id)}</span></td><td>${events24.toLocaleString('hu-HU')}</td><td>${events7.toLocaleString('hu-HU')}</td><td>${events30.toLocaleString('hu-HU')}</td><td>${Number(stats.active_users_30d||0).toLocaleString('hu-HU')}</td><td>${escapeHtml(last)}</td><td class="${events30?'status-ok':'muted'}">${state}</td></tr>`;}).join(''):'<tr><td colspan="7" class="muted">Nincs a szűrésnek megfelelő szerver.</td></tr>';
  let activityPanel = '';
  if (ownerView === 'activity') {
    const actorQuery = String(options.actor || '').trim().slice(0, 22);
    const validActorQuery = !actorQuery || /^\d{16,22}$/.test(actorQuery);
    const actionQuery = String(options.action || '').trim().replace(/^[!/]/, '').slice(0, 100);
    const activityPageSize = 25;
    const requestedActivityPage = Number(options.activityPage || 1);
    const activityPage = Number.isSafeInteger(requestedActivityPage) && requestedActivityPage > 0
      && requestedActivityPage <= Math.floor(Number.MAX_SAFE_INTEGER / activityPageSize) ? requestedActivityPage : 1;
    const offset = (activityPage - 1) * activityPageSize;
    const { rows, limited } = validActorQuery
      ? await queryServerActivity(activityGuildIds, {
        actorId: actorQuery, action: actionQuery.toLowerCase(), limit: activityPageSize + 1, offset
      })
      : { rows: [], limited: false };
    const filteredActivityGuilds = new Map(activityGuilds.map(guild => [guild.id, guild]));
    const count = new Intl.NumberFormat('hu-HU');
    const timeLabel = new Intl.DateTimeFormat('hu-HU', {
      timeZone: 'Europe/Budapest', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const actionLabels = new Map([
      ['interaction', 'Discord-interakció'], ['custom_command', 'Egyedi parancs'],
      ['ai', 'NEXA AI'], ['reminder_create', 'Emlékeztető létrehozása'],
      ['dashboard_settings_save', 'Szerverbeállítások mentése'],
      ['moderation_case', 'Moderációs művelet'],
      ['custom_command_save', 'Egyedi parancs mentése'], ['custom_command_delete', 'Egyedi parancs törlése'],
      ['ticket_open', 'Ticket nyitása'], ['ticket_close', 'Ticket lezárása'],
      ['ticket_operation', 'Ticket kezelése'], ['ticket_delete', 'Ticket törlése'],
      ['ticket_web_reply', 'Válasz ticketre a webes felületen'], ['ticket_category_policy', 'Ticketkategória beállítása'],
      ['web_member_role', 'Tag szerepkörének módosítása'],
      ['automation_created', 'Automatizálás létrehozása'], ['automation_toggled', 'Automatizálás átállítása'],
      ['bot_guild_joined', 'A NEXA csatlakozott'], ['bot_guild_left', 'A NEXA távozott']
    ]);
    const outcomeLabels = new Map([
      ['success', 'Sikeres'], ['completed', 'Végrehajtva'], ['failed', 'Sikertelen'], ['pending', 'Függőben'],
      ['recorded', 'Rögzítve'], ['uncertain', 'Bizonytalan'], ['cancelled', 'Megszakítva'],
      ['open', 'Nyitva'], ['closed', 'Lezárva'], ['archived', 'Archiválva'], ['deleted', 'Törölve'], ['reopened', 'Újranyitva']
    ]);
    const activityLink = (changes = {}) => {
      const params = new URLSearchParams({ view: 'activity' });
      const filters = { q: search, plan: selectedPlan, guild: activityGuildId, actor: actorQuery, action: actionQuery, ...changes };
      for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
      return escapeHtml('/owner?' + params);
    };
    const eventRows = rows.slice(0, activityPageSize).map(item => {
      const guild = filteredActivityGuilds.get(item.guild_id);
      if (!guild) return '';
      const timestamp = new Date(item.created_at);
      const time = Number.isFinite(timestamp.getTime())
        ? `<time datetime="${timestamp.toISOString()}">${escapeHtml(timeLabel.format(timestamp))}</time>` : '—';
      const actorId = /^\d{16,22}$/.test(item.actor_id || '') ? item.actor_id : '';
      const cachedUser = actorId ? client.users.cache.get(actorId) : null;
      const actorName = cachedUser?.globalName || cachedUser?.username;
      const actor = actorId
        ? `<a href="${activityLink({ actor: actorId })}">${actorName ? `<strong>${escapeHtml(actorName)}</strong>` : ''}<code>${escapeHtml(actorId)}</code></a>`
        : 'Nem rögzített';
      const eventLabel = actionLabels.get(item.event);
      const command = item.command ? (item.event === 'custom_command' ? '!' : '') + item.command : '';
      const detail = command && item.event !== 'ai' ? `<code>${escapeHtml(command)}</code>` : '';
      const event = eventLabel ? `<strong>${escapeHtml(eventLabel)}</strong>${detail}` : `<code>${escapeHtml(item.event)}</code>`;
      const outcome = outcomeLabels.get(item.outcome) || (item.event === 'interaction' ? 'Kezdeményezve' : '—');
      const source = item.source === 'audit' ? 'Audit' : 'Használat';
      return `<tr><td data-label="Időpont">${time}</td><td data-label="Felhasználó">${actor}</td><td data-label="Művelet">${event}</td><td data-label="Szerver"><a href="/dashboard/guild/${escapeHtml(guild.id)}/control">${escapeHtml(guild.name)}</a></td><td data-label="Forrás">${source}</td><td data-label="Eredmény">${escapeHtml(outcome)}</td></tr>`;
    }).join('');
    const guildOptions = guilds.map(guild => `<option value="${escapeHtml(guild.id)}"${guild.id === activityGuildId ? ' selected' : ''}>${escapeHtml(guild.name)}</option>`).join('');
    const planOptions = ['free', 'pro', 'ultimate'].map(plan => `<option value="${plan}"${plan === selectedPlan ? ' selected' : ''}>${planName(plan)}</option>`).join('');
    const pages = `<nav class="owner-activity-pages" aria-label="Aktivitás lapozása">${activityPage > 1 ? `<a class="btn secondary" href="${activityLink({ activity_page: activityPage - 1 })}">Újabb</a>` : ''}${activityPage > 1 || rows.length > activityPageSize ? `<span>${count.format(activityPage)}. oldal</span>` : ''}${rows.length > activityPageSize ? `<a class="btn secondary" href="${activityLink({ activity_page: activityPage + 1 })}">Régebbi</a>` : ''}</nav>`;
    const emptyText = !validActorQuery ? 'A felhasználó szűréséhez adj meg egy Discord-azonosítót.' : 'Nincs a szűrőknek megfelelő esemény.';
    activityPanel = `<style>
.owner-activity-panel{display:grid;gap:14px;min-width:0}
.owner-activity-pane{min-width:0;border:1px solid #29334d;border-radius:13px;background:#10172b;padding:16px}
.owner-activity-pane h2{margin:0 0 6px;color:#edf3ff;font-size:19px}
.owner-activity-pane p{margin:0 0 12px;color:#afbddd;font-size:13px}
.owner-activity-form{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:end;gap:10px;margin-bottom:16px}
.owner-activity-form label{display:grid;gap:5px;margin:0;color:#d0daf2;font-size:13px}
.owner-activity-form :is(input,select){min-width:0;width:100%;min-height:44px}
.owner-activity-actions{display:flex;flex-wrap:wrap;gap:7px;align-items:center}
.owner-activity-actions .btn,.owner-activity-pages .btn{width:auto;min-height:42px}
.owner-activity-results{min-width:0;overflow:auto}
html body.nexa-v153.page-owner-workspace .workspace-content .owner-activity-panel .owner-activity-table{width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;border:0;font-size:13px}
.owner-activity-table th,.owner-activity-table td{padding:9px 7px;vertical-align:top;overflow-wrap:anywhere}
.owner-activity-table th:nth-child(3){width:21%}
.owner-activity-table th:nth-child(4){width:17%}
.owner-activity-table th:nth-child(5){width:10%}
.owner-activity-table td strong,.owner-activity-table td strong+code{display:block}
.owner-activity-table a{color:#a1bbfd}
.owner-activity-table code{color:#b4c3e8;font-size:11px}
.owner-activity-pages{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:12px;color:#b8c5e1;font-size:13px}
.owner-activity-summary>summary{cursor:pointer;color:#deebff;font-size:16px;font-weight:650}
.owner-activity-summary .stats{margin-top:12px}
.owner-activity-summary .owner-activity-results{margin-top:10px}
@media(max-width:850px){.owner-activity-form{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:580px){
  .owner-activity-pane{padding:12px}
  .owner-activity-form{grid-template-columns:minmax(0,1fr)}
  .owner-activity-table{display:block}
  .owner-activity-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .owner-activity-table tbody{display:grid;gap:8px}
  .owner-activity-table tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border:1px solid #293652;border-radius:9px;background:#131d34}
  .owner-activity-table td::before{content:attr(data-label);display:block;margin-bottom:3px;color:#aab8d5;font-size:11px}
}
</style>
      <div class="owner-activity-panel">
        <section class="owner-activity-pane" aria-labelledby="owner-activity-title">
          <h2 id="owner-activity-title">Ki, mit és mikor?</h2>
          <p>Az elmúlt 30 nap NEXA-interakciói és auditált műveletei a látható szervereken.</p>
          <form class="owner-activity-form" action="/owner">
            <input type="hidden" name="view" value="activity">
            <label>Szerver<select name="guild"><option value="">Minden látható szerver</option>${guildOptions}</select></label>
            <label>Felhasználó Discord-azonosítója<input type="search" name="actor" inputmode="numeric" maxlength="22" value="${escapeHtml(actorQuery)}" placeholder="Discord ID"></label>
            <label>Művelet vagy parancs<input type="search" name="action" maxlength="100" value="${escapeHtml(actionQuery)}" placeholder="Például ban vagy ticket_open"></label>
            <label>Szervernév vagy azonosító<input type="search" name="q" maxlength="100" value="${escapeHtml(search)}"></label>
            <label>Előfizetés<select name="plan"><option value="">Minden csomag</option>${planOptions}</select></label>
            <div class="owner-activity-actions"><button class="btn primary" type="submit">Szűrés</button>${search || selectedPlan || activityGuildId || actorQuery || actionQuery ? '<a class="btn secondary" href="/owner?view=activity">Szűrők törlése</a>' : ''}</div>
          </form>
          ${limited ? '<p>Az adatbázis nem elérhető. A bot memóriájában lévő legutóbbi események látszanak.</p>' : ''}
          ${eventRows ? `<div class="owner-activity-results"><table class="owner-activity-table" aria-label="NEXA-események"><thead><tr><th scope="col">Időpont</th><th scope="col">Felhasználó</th><th scope="col">Művelet</th><th scope="col">Szerver</th><th scope="col">Forrás</th><th scope="col">Eredmény</th></tr></thead><tbody>${eventRows}</tbody></table></div>` : `<p>${emptyText}</p>`}
          ${pages}
        </section>
        <details class="owner-activity-pane owner-activity-summary"><summary>Szerverenkénti összesítés</summary>
          <div class="stats"><div class="stat"><div class="stat-value">${activityRows.length}</div><div class="stat-label">Szerver</div></div><div class="stat"><div class="stat-value">${activeGuildCount}</div><div class="stat-label">Aktív • 30 nap</div></div><div class="stat"><div class="stat-value">${count.format(activity24h)}</div><div class="stat-label">Esemény • 24 óra</div></div><div class="stat"><div class="stat-value">${count.format(activity30d)}</div><div class="stat-label">Esemény • 30 nap</div></div></div>
          <div class="owner-activity-results"><table><thead><tr><th>Szerver</th><th>24 óra</th><th>7 nap</th><th>30 nap</th><th>Aktív felhasználó • 30 nap</th><th>Utolsó aktivitás</th><th>Állapot</th></tr></thead><tbody>${activityTableRows}</tbody></table></div>
          <p>A szerverösszesítés a szerver- és csomagszűrőt használja.</p>
        </details>
      </div>`;
  }
  const environment = environmentReadiness();
  const stripeReadiness = await validateStripeConfiguration();
  const stripeChecks = {
    STRIPE_SECRET_KEY: { ready: stripeReadiness.secret, message: stripeReadiness.details.secret.message },
    STRIPE_WEBHOOK_SECRET: { ready: stripeReadiness.webhook, message: stripeReadiness.details.webhook.message },
    STRIPE_PRICES: {
      ready: Object.values(stripeReadiness.prices).every(Boolean),
      message: `${Object.values(stripeReadiness.prices).filter(Boolean).length}/4 Stripe Price ellenőrizve · ${(stripeReadiness.mode || 'offline').toUpperCase()}`
    }
  };
  const environmentRows = environment.checks.map((item) => {
    const live = stripeChecks[item.key];
    const ready = live ? live.ready : item.ready;
    const state = ready ? '● Ellenőrizve' : item.required ? '● Hiányzik vagy hibás' : '○ Nincs kész';
    return `<div class="status-row"><strong>${escapeHtml(item.label)}</strong><span class="${ready ? 'status-ok' : item.required ? 'status-bad' : 'muted'}">${state}${live ? `<br><small>${escapeHtml(live.message)}</small>` : ''}</span></div>`;
  }).join('');
  const packageRows = (premiumResult?.rows || []).length
    ? premiumResult.rows.map((row) => `<tr><td>${escapeHtml(row.guild_id)}</td><td><span class="badge ${escapeHtml(row.premium_type)}">${planName(row.premium_type)}</span></td><td>${row.expires_at ? escapeHtml(new Date(row.expires_at).toLocaleDateString('hu-HU')) : 'Korlátlan'}</td><td>${escapeHtml(row.note || 'Owner által kiosztva')}</td></tr>`).join('')
    : '<tr><td colspan="4" class="muted">Még nincs külön kiosztott csomag.</td></tr>';
  const subscriptionRows = (subscriptionResult?.rows || []).length
    ? subscriptionResult.rows.map((row) => `<tr><td>${escapeHtml(row.guild_id)}</td><td><span class="badge ${escapeHtml(row.plan)}">${planName(row.plan)}</span></td><td>${escapeHtml(subscriptionStatusLabel(row.status))}</td><td>${row.billing_cycle === 'yearly' ? 'Éves' : 'Havi'}</td><td>${row.current_period_end ? escapeHtml(new Date(row.current_period_end).toLocaleDateString('hu-HU')) : '—'}${row.cancel_at_period_end ? ' · lemondva a ciklus végére' : ''}</td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">Még nincs Stripe-előfizetés.</td></tr>';
  const paymentSummary = paymentSummaryResult?.rows?.[0] || { total_paid: 0, paid_30d: 0, successful: 0, failed: 0 };
  const paymentRows = (paymentsResult?.rows || []).length
    ? paymentsResult.rows.map((row) => `<tr><td>${escapeHtml(row.stripe_invoice_id)}</td><td>${escapeHtml(row.guild_id)}</td><td>${formatMinorCurrency(Number(row.amount || 0), row.currency || 'eur')}</td><td>${escapeHtml(String(row.currency || 'eur').toUpperCase())}</td><td>${escapeHtml(row.status)}</td><td>${escapeHtml(new Date(row.paid_at || row.created_at).toLocaleString('hu-HU'))}</td></tr>`).join('')
    : '<tr><td colspan="6" class="muted">Még nincs rögzített Stripe-számla.</td></tr>';

  const ownerVisibilityOptions=(guildId)=>ownerUsers.map(({id,label})=>{
    const allowed=settings.ownerGuildAccess?.[id];
    const visible=!Array.isArray(allowed)||allowed.includes(guildId);
    return `<option value="${escapeHtml(id)}">${escapeHtml(label)} · ${visible?'látja':'rejtve'}</option>`;
  }).join('')||'<option value="" selected>Nincs még delegált Owner</option>';
  const selfVisibilityPanel = !isBotOwner(session.user.id) && settings.ownerSelfVisibility?.[session.user.id] === true ? (() => {
    const allowedIds=settings.ownerGuildAccess?.[session.user.id];
    const candidates=[...client.guilds.cache.values()].filter((guild)=>(!Array.isArray(allowedIds)||allowedIds.includes(guild.id))&&!guildHiddenFromUser(settings,guild.id,session.user.id,guild.ownerId));
    const selectedIds=settings.ownerSelfGuildAccess?.[session.user.id];
    const selected=new Set(Array.isArray(selectedIds)?selectedIds:candidates.map((guild)=>guild.id));
    const choices=candidates.map((guild)=>`<label class="owner-access-server"><input type="checkbox" name="guild_ids" value="${escapeHtml(guild.id)}"${selected.has(guild.id)?' checked':''}><span>${escapeHtml(guild.name)}<small>${escapeHtml(guild.id)}</small></span></label>`).join('');
    return `<details class="card section owner-self-visibility"><summary><strong>Saját szerverlista beállítása</strong><span class="muted">Válaszd ki, mely engedélyezett szervereket szeretnéd látni.</span></summary><form method="post" action="/owner/self-visibility"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="owner-access-server-list" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;max-height:300px;overflow:auto;padding:8px;border:1px solid var(--line);border-radius:12px;margin:12px 0">${choices||'<p class="muted">A fő Owner még nem engedélyezett szervert.</p>'}</div><button class="btn" type="submit">Saját szerverlista mentése</button></form></details>`;
  })() : '';
  const serverCards = visibleGuilds.length ? visibleGuilds.map((guild) => {
    const activeModules = Object.entries(getGuildConfig(guild.id).modules)
      .filter(([key, enabled]) => key !== 'bvi' && enabled)
      .map(([key]) => key);
    const rpActive = settings.rpGuilds.includes(guild.id);
    if (rpActive) activeModules.push('owner-rp');
    const owner = client.users.cache.get(guild.ownerId);
    const ownerDisplay = owner ? `${owner.globalName || owner.username || owner.tag} (@${owner.username})` : 'Unknown Discord user';
    const disabled = settings.blacklistedGuilds.includes(guild.id);
    const pinned = pinnedGuilds.has(guild.id);
    const globallyHidden = (settings.hiddenGuilds||[]).includes(guild.id);
    const hiddenOwners = ownerUsers.filter(({id}) => {
      const allowed=settings.ownerGuildAccess?.[id];
      return Array.isArray(allowed)&&!allowed.includes(guild.id);
    });
    const entitlement = getGuildEntitlement(guild.id);
    const plan = entitlement.plan;
    const joined = guild.members.me?.joinedAt ? guild.members.me.joinedAt.toLocaleDateString('hu-HU') : 'ismeretlen';
    const permissions = guild.members.me?.permissions?.toArray?.().length || 0;
    const palette = Number(guild.id.slice(-2)) % 6;
    return `<article class="owner-directory-card${disabled ? ' blacklisted' : ''}" data-palette="${palette}">
      <div class="owner-directory-cover" aria-hidden="true"></div>
      <div class="owner-directory-body">
      <header class="owner-directory-head">
        ${guildIcon(guild)}
        <div class="owner-directory-title">
          <h3><span class="server-name">${escapeHtml(guild.name)}</span><span class="badge ${plan}">${planName(plan)}</span>${rpActive ? '<span class="badge ultimate">RP AKTÍV</span>' : ''}${disabled ? '<span class="badge" style="color:#ff9cab;background:rgba(255,97,116,.12)">LETILTVA</span>' : ''}${isBotOwner(session.user.id) && hiddenOwners.length ? `<span class="badge" style="color:#b4a1ff;background:rgba(138,99,255,.12)">${hiddenOwners.length} OWNER ELŐL REJTETT</span>` : ''}${globallyHidden ? '<span class="badge" style="color:#ff9cab;background:rgba(255,97,116,.12)">PRIVÁT SZERVER</span>' : ''}${pinned ? '<span class="badge" style="color:#ffdf8c;background:rgba(255,202,100,.12)">📌 KITŰZVE</span>' : ''}</h3>
          <span class="owner-server-id">${escapeHtml(guild.id)}</span>
        </div>
      </header>
      <div class="owner-directory-stats">
        <div><strong>${Number(guild.memberCount || 0).toLocaleString('hu-HU')}</strong><span>Tag</span></div>
        <div><strong>${guild.channels.cache.size.toLocaleString('hu-HU')}</strong><span>Csatorna</span></div>
        <div><strong>${guild.roles.cache.size.toLocaleString('hu-HU')}</strong><span>Rang</span></div>
        <div><strong>${activeModules.length}</strong><span>Aktív modul</span></div>
      </div>
      <details class="owner-directory-metadata"><summary>Szerveradatok</summary><div class="owner-directory-bottom">
        <span><strong>Szervertulajdonos</strong><small>${escapeHtml(ownerDisplay)}</small></span>
        <span><strong>Bot csatlakozott</strong><small>${escapeHtml(joined)}</small></span>
        <span><strong>Bot jogosultság</strong><small>${permissions} engedély · ${planName(plan)}</small></span>
      </div></details>
      <div class="owner-directory-actions">
        <a class="btn primary" href="/dashboard/guild/${escapeHtml(guild.id)}/control">Szerver megnyitása <span aria-hidden="true">→</span></a>
        <form method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="pinned_guild" value="${escapeHtml(guild.id)}"><button class="btn secondary" name="operation" value="pin_guild_toggle" type="submit">${pinned?'📌 Kitűzés visszavonása':'📌 Szerver kitűzése'}</button></form>
      ${isBotOwner(session.user.id) ? `<form method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="premium_guild" value="${escapeHtml(guild.id)}"><button class="btn nexa-promo-send" name="operation" value="nexa_introduction" type="submit">NEXA-bemutatkozás küldése</button></form>` : ''}
      </div>
      <details class="owner-directory-tools"><summary>További szerverkezelési eszközök</summary><div class="owner-server-actions">${isBotOwner(session.user.id) ? `<form method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="hidden_guild" value="${escapeHtml(guild.id)}"><button class="btn secondary" name="operation" value="global_visibility_toggle" type="submit">${globallyHidden?'🌐 Szerver megjelenítése a jogosultaknak':'🔒 Elrejtés mindenki elől'}</button></form><form class="owner-access-toggle" method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="access_guild" value="${escapeHtml(guild.id)}"><select name="access_owner_id" aria-label="Delegált Owner">${ownerVisibilityOptions(guild.id)}</select><button class="btn secondary" name="operation" value="owner_guild_visibility_toggle" type="submit" ${ownerUsers.length?'':'disabled'}>${ownerUsers.length?'Kijelölt Owner hozzáférésének váltása':'Előbb adj hozzá Owner-kezelőt'}</button></form>` : ''}<a class="btn secondary" href="/owner/guild/${escapeHtml(guild.id)}">Részletes állapot</a>${isBotOwner(session.user.id) ? `<a class="btn green" href="/owner/architect/${escapeHtml(guild.id)}">NEXA OS Studio</a>` : ''}<a class="btn" href="/billing?guild=${escapeHtml(guild.id)}">Számlázás</a><a class="btn green" href="/owner/chronoguard/${escapeHtml(guild.id)}">ChronoGuard</a><a class="btn" href="/owner/aegis/${escapeHtml(guild.id)}">AEGIS Permission DNA</a>${rpActive ? `<a class="btn green" href="/owner/documents/${escapeHtml(guild.id)}">Iratvezérlés</a><a class="btn green" href="/owner/document-studio/${escapeHtml(guild.id)}">Saját iratok</a><a class="btn green" href="/owner/tgf-forge/${escapeHtml(guild.id)}">TGF Forge</a><a class="btn secondary" href="/owner/shifts/${escapeHtml(guild.id)}">Szolgálatkezelés</a><a class="btn secondary" href="/owner/erlc/${escapeHtml(guild.id)}">ER:LC Bridge</a>` : ''}<form class="owner-package" method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="premium_guild" value="${escapeHtml(guild.id)}"><select name="premium_plan" aria-label="Csomag"><option value="free"${plan === 'free' ? ' selected' : ''}>Owner-ajándék törlése (fizetett megmarad)</option><option value="pro"${plan === 'pro' ? ' selected' : ''}>PRO csomag</option><option value="ultimate"${plan === 'ultimate' ? ' selected' : ''}>ULTIMATE csomag</option></select><button class="btn secondary" name="operation" value="package_set" type="submit">Owner-ajándék mentése</button></form><form method="post" action="/owner/rp-toggle"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="guild_id" value="${escapeHtml(guild.id)}"><button class="btn ${rpActive ? 'secondary' : 'green'}" type="submit">${rpActive ? 'RP-rendszer kikapcsolása' : 'RP-rendszer bekapcsolása'}</button></form></div></details>
      </div>
    </article>`;
  }).join('') : '<p class="owner-directory-empty">Nincs a szűrőknek megfelelő szerver.</p>';

  const accessCards = allowedUsers.length ? allowedUsers.map((user) => `<article class="card"><h3>${escapeHtml(user.label)}</h3><p class="muted">Discord ID: ${escapeHtml(user.id)}</p><form method="post" action="/owner/ai-access/remove"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="user_id" value="${escapeHtml(user.id)}"><button class="btn secondary" type="submit">Hozzáférés eltávolítása</button></form></article>`).join('') : '<div class="notice warn">Jelenleg csak te használhatod a Nexa AI-t.</div>';
  const ownerCards = ownerUsers.length ? ownerUsers.map((user) => {
    const savedGuildIds=settings.ownerGuildAccess?.[user.id];
    const visibleGuildIds=new Set(Array.isArray(savedGuildIds)?savedGuildIds:guilds.map((guild)=>guild.id));
    const guildChecks=guilds.map((guild)=>`<label class="owner-access-server"><input type="checkbox" name="guild_ids" value="${escapeHtml(guild.id)}"${visibleGuildIds.has(guild.id)?' checked':''}><span>${escapeHtml(guild.name)}<small>${escapeHtml(guild.id)}</small></span></label>`).join('');
    return `<article class="card"><h3>${escapeHtml(user.label)}</h3><p class="muted">Owner-kezelő • ${escapeHtml(user.id)}</p><form method="post" action="/owner/access/servers"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="owner_id" value="${escapeHtml(user.id)}"><label class="owner-self-visibility-option" style="display:flex;align-items:flex-start;gap:10px;margin:12px 0;padding:12px;border:1px solid var(--line);border-radius:10px"><input type="checkbox" name="self_visibility_enabled" value="1"${settings.ownerSelfVisibility?.[user.id]===true?' checked':''}><span><strong>Engedélyezem, hogy ez az Owner maga állítsa a saját szerverlistáját</strong><small style="display:block;color:var(--muted);margin-top:4px">Csak a lent kijelölt szerverek közül választhat.</small></span></label><div class="owner-access-server-list" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;max-height:300px;overflow:auto;padding:8px;border:1px solid var(--line);border-radius:12px">${guildChecks||'<p class="muted">A bot jelenleg nincs szerveren.</p>'}</div><button class="btn green" type="submit">Látható szerverek mentése</button></form><form method="post" action="/owner/access/remove" style="margin-top:10px"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="owner_id" value="${escapeHtml(user.id)}"><button class="btn secondary" type="submit">Owner-hozzáférés elvétele</button></form></article>`;
  }).join('') : '<p class="muted">Nincs további owner-kezelő.</p>';
  const ownerManagement=isBotOwner(session.user.id)?`<section class="card section"><div class="section-kicker">Owner-hozzáférések</div><h2 class="section-title">Szerverenkénti láthatóság</h2><p class="muted">Válaszd ki, mely NEXA-szervereket láthatja az adott Owner-kezelő az Owner Centerben. Az új kezelő csak a kijelölt szervereket kapja meg.</p><form method="post" action="/owner/access"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label for="owner_id">Owner Discord felhasználói azonosító</label><input id="owner_id" name="owner_id" type="text" inputmode="numeric" maxlength="22" placeholder="Például: 123456789012345678" required></div></div><div class="owner-access-server-list" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;max-height:300px;overflow:auto;padding:8px;border:1px solid var(--line);border-radius:12px">${guilds.map((guild)=>`<label class="owner-access-server"><input type="checkbox" name="guild_ids" value="${escapeHtml(guild.id)}"><span>${escapeHtml(guild.name)}<small>${escapeHtml(guild.id)}</small></span></label>`).join('')||'<p class="muted">A bot jelenleg nincs szerveren.</p>'}</div><button class="btn green" type="submit">Owner hozzáadása a kijelölt szerverekhez</button></form><div class="grid" style="margin-top:18px">${ownerCards}</div></section>`:'';

  const eventRows = (items, error = false) => items.length ? items.map((item) => `<tr><td>${escapeHtml(item.created_at || item.createdAt || '')}</td><td>${escapeHtml(error ? (item.error_type || item.errorType) : item.action)}</td><td>${escapeHtml(error ? item.message : (item.guild_id || item.guildId || 'globális'))}</td></tr>`).join('') : '<tr><td colspan="3" class="muted">Nincs bejegyzés.</td></tr>';
  const members = guilds.reduce((sum, guild) => sum + Number(guild.memberCount || 0), 0);
  const proCount = guilds.filter((guild) => getGuildPlan(guild.id) === 'pro').length;
  const ultimateCount = guilds.filter((guild) => getGuildPlan(guild.id) === 'ultimate').length;
  const queryFor = (targetPage) => `/owner?view=servers&page=${targetPage}${search ? `&q=${encodeURIComponent(search)}` : ''}${selectedPlan ? `&plan=${encodeURIComponent(selectedPlan)}` : ''}${pinnedOnly ? '&pinned=1' : ''}`;
  const pagination = totalPages > 1
    ? `<nav class="pagination" aria-label="Szerverlista oldalak">${page > 1 ? `<a class="btn secondary small" href="${queryFor(page - 1)}">← Előző</a>` : ''}<span>${page}. oldal / ${totalPages}</span>${page < totalPages ? `<a class="btn secondary small" href="${queryFor(page + 1)}">Következő →</a>` : ''}</nav>`
    : '';
  const financialSection = `<section class="card section"><div class="section-kicker">Stripe pénzügyi áttekintés</div><h2 class="section-title">◉ Bevétel és számlaesemények</h2><div class="stats"><div class="stat"><div class="stat-value">${formatMinorCurrency(Number(paymentSummary.total_paid || 0), 'eur')}</div><div class="stat-label">Összes sikeres fizetés</div></div><div class="stat"><div class="stat-value">${formatMinorCurrency(Number(paymentSummary.paid_30d || 0), 'eur')}</div><div class="stat-label">Utolsó 30 nap</div></div><div class="stat"><div class="stat-value">${Number(paymentSummary.successful || 0)}</div><div class="stat-label">Sikeres számla</div></div><div class="stat"><div class="stat-value">${Number(paymentSummary.failed || 0)}</div><div class="stat-label">Sikertelen / nyitott</div></div></div><p class="muted">A kimutatás a Stripe webhook által rögzített bruttó EUR-számlaösszegeket mutatja. Kártyaadatot nem tárol.</p><div style="overflow:auto"><table><thead><tr><th>Stripe számla</th><th>Szerver ID</th><th>Összeg</th><th>Pénznem</th><th>Állapot</th><th>Időpont</th></tr></thead><tbody>${paymentRows}</tbody></table></div></section>`;
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA Bot 25.8.4 • Owner Command Center</div><h1>Hálózati irányítóközpont</h1><p class="muted">A teljes botinfrastruktúra, jogosultsági csomagok, védelem és AI-hozzáférés egy helyen.</p></div><a class="btn secondary" href="${escapeHtml(inviteUrl())}">Bot meghívása</a></div>
${saved ? '<div class="notice">✓ A tulajdonosi beállítás mentve.</div>' : ''}
<nav class="desktop-owner-nav" aria-label="Owner Center szakaszok"><a href="#overview">Áttekintés</a><a href="#system">Rendszer</a>${isBotOwner(session.user.id) ? '<a href="#architect">NEXA OS Studio</a>' : ''}<a href="#packages">Csomagok</a><a href="#access">Hozzáférések</a><a href="#audit">Audit</a><a href="#servers">Szerverek</a></nav>
${financialSection}
<section id="system" class="card section"><div class="section-kicker">Élő infrastruktúra</div><h2 class="section-title">Rendszerállapot</h2><div class="stats"><div class="stat"><div class="stat-value">${runtime.ping} ms</div><div class="stat-label">Discord ping</div></div><div class="stat"><div class="stat-value">${Math.floor(runtime.uptimeSeconds / 3600)} óra</div><div class="stat-label">Uptime</div></div><div class="stat"><div class="stat-value">${runtime.memoryMb} MB</div><div class="stat-label">Memória</div></div><div class="stat"><div class="stat-value">${isPersistentStore() ? 'ONLINE' : 'MEMÓRIA'}</div><div class="stat-label">Adatbázis</div></div></div><div class="stats"><div class="stat"><div class="stat-value">${operations.usage24h}</div><div class="stat-label">Művelet • 24 óra</div></div><div class="stat"><div class="stat-value">${operations.security24h}</div><div class="stat-label">Védelmi esemény</div></div><div class="stat"><div class="stat-value">${operations.audit24h}</div><div class="stat-label">Auditbejegyzés</div></div><div class="stat"><div class="stat-value">${operations.errors24h}</div><div class="stat-label">Hiba • 24 óra</div></div></div><p class="muted">Node ${escapeHtml(runtime.node)} • AI hívás (30 nap): ${Number(summary.ai || summary.ai_request || 0)} • Összes interakció (30 nap): ${Number(summary.interaction || 0)}</p></section>
<section class="card section"><div class="section-kicker">Production readiness</div><h2 class="section-title">Környezeti biztonsági ellenőrzés</h2><div class="notice ${environment.ready ? '' : 'error'}">${environment.ready ? '✓ Minden kötelező production beállítás rendelkezésre áll.' : `⚠️ Hiányzó kötelező kulcsok: ${escapeHtml(environment.missingRequired.join(', '))}`}</div><div class="status-list">${environmentRows}</div><p class="muted">Az Owner Center csak azt jelzi, hogy egy kulcs megfelelően be van-e állítva; titkos értéket soha nem jelenít meg.</p></section>
<section class="card section"><div class="section-kicker">Kizárólag Owner</div><h2 class="section-title">🎭 RP-rendszer hozzáférése</h2><p class="muted">Az RP-rendszer csak azokon a szervereken működik, amelyeknél lent megnyomod az <strong>RP bekapcsolása</strong> gombot. Normál szerveradmin nem kapcsolhatja be. Aktiválás után a <code>/telepites</code> és <code>/dokumentum-panelek</code> parancs használható, a Discord Control Center pedig RP-gombot kap.</p><div class="notice ${settings.rpGuilds.length ? '' : 'warn'}">Aktív RP-szerverek: <strong>${settings.rpGuilds.length}</strong></div></section>
${isBotOwner(session.user.id) ? `<section id="architect" class="card section"><div class="section-kicker">NEXA OS STUDIO • PRIMARY OWNER ONLY</div><h2 class="section-title">✦ Leírásból teljes Discord-szerver</h2><p class="muted">Írd le természetes nyelven, milyen szervert szeretnél. A NEXA rang-, kategória-, csatorna-, jogosultság-, panel- és modul-tervet készít, előnézetet mutat, majd csak az aláírt jóváhagyásod után hajtja végre. A korábbi tervet később javíthatod és újrafuttathatod.</p><div class="notice">A NEXA OS Studio műveletei a szerverenkénti kártyákon érhetők el. A hozzáadott Owner-kezelők ezt a részt nem látják és nem futtathatják.</div><a class="btn green" href="#servers">Szerver kiválasztása</a></section>` : ''}
<section id="packages" class="card section"><div class="section-kicker">Owner jogosultságkezelés</div><h2 class="section-title">✦ Ingyenes csomag kiosztása</h2><p class="muted">A Stripe-előfizetéstől független Owner-ajándék. Így partnernek, tesztelőnek vagy támogatott szervernek fizetés nélkül adhatsz Pro vagy Ultimate csomagot meghatározott időre vagy korlátlanul.</p><form method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>Cél szerver ID</label><input type="text" name="premium_guild" inputmode="numeric" placeholder="Discord szerver ID" required></div><div><label>Kiosztott csomag</label><select name="premium_plan"><option value="pro">PRO</option><option value="ultimate">ULTIMATE</option></select></div><div><label>Időtartam</label><select name="premium_days"><option value="">Korlátlan idő</option><option value="30">30 nap</option><option value="90">90 nap</option><option value="365">1 év</option></select></div><div><label>Owner megjegyzés</label><input type="text" name="premium_note" maxlength="300" placeholder="Például: partner szerver"></div></div><div class="actions"><button class="btn green" name="operation" value="package_grant" type="submit">Csomag kiosztása</button><button class="btn secondary" name="operation" value="package_remove" type="submit">Ajándékcsomag eltávolítása</button></div></form><h3 style="margin-top:24px">Owner által kiosztott csomagok</h3><div style="overflow:auto"><table><thead><tr><th>Szerver ID</th><th>Csomag</th><th>Lejárat</th><th>Megjegyzés</th></tr></thead><tbody>${packageRows}</tbody></table></div><h3 style="margin-top:24px">Stripe-előfizetések</h3><div style="overflow:auto"><table><thead><tr><th>Szerver ID</th><th>Csomag</th><th>Állapot</th><th>Számlázás</th><th>Forduló</th></tr></thead><tbody>${subscriptionRows}</tbody></table></div></section>
<section class="card section"><div class="section-kicker">Globális vezérlés</div><h2 class="section-title">Maintenance, blacklist és közlemény</h2>${isBotOwner(session.user.id)?'<p><a class="btn" href="/owner/nexa-power">NEXA főkapcsoló</a></p>':''}<form method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>Maintenance mód</label><select name="maintenance"><option value="off"${settings.maintenance ? '' : ' selected'}>Kikapcsolva</option><option value="on"${settings.maintenance ? ' selected' : ''}>Bekapcsolva</option></select></div><div><label>Karbantartási üzenet</label><input type="text" name="maintenance_message" maxlength="500" value="${escapeHtml(settings.maintenanceMessage)}"></div><div><label>Szerver blacklist ID</label><input type="text" name="blacklist_guild" inputmode="numeric" placeholder="Discord szerver ID"></div><div><label>Felhasználó blacklist ID</label><input type="text" name="blacklist_user" inputmode="numeric" placeholder="Discord felhasználó ID"></div><div><label>Közlemény cél szerver ID</label><input type="text" name="premium_guild" inputmode="numeric" placeholder="Discord szerver ID"></div><div><label>Közlemény címe</label><input type="text" name="announcement_title" maxlength="200" placeholder="NEXA Bot közlemény"></div><div><label>Közlemény szövege</label><textarea name="announcement_text" maxlength="3000" placeholder="A kijelölt szerver bejelentési csatornájába küldi."></textarea></div><div><label>Globálisan letiltott modulok</label><select name="disabled_modules" multiple size="7">${MODULE_KEYS.filter((key) => key !== 'bvi').map((key) => `<option value="${key}"${settings.remoteDisabledModules.includes(key) ? ' selected' : ''}>${key}</option>`).join('')}</select><div class="help">Vészkapcsoló: minden szerveren leállítja a kijelölt modulokat.</div></div></div><div class="actions"><button class="btn" name="operation" value="save" type="submit">Globális mentés</button><button class="btn secondary" name="operation" value="blacklist_guild_toggle" type="submit">Szerver blacklist váltás</button><button class="btn secondary" name="operation" value="blacklist_user_toggle" type="submit">User blacklist váltás</button><button class="btn" name="operation" value="announcement" type="submit">Közlemény küldése</button></div></form></section>
${ownerManagement}
<section id="access" class="card section"><div class="section-kicker">Privát hozzáférés</div><h2 class="section-title">✨ Nexa AI engedélylista</h2><p class="muted">Rajtat kívül csak az itt hozzáadott Discord-fiókok használhatják az AI-t szerveren vagy privátban.</p><form method="post" action="/owner/ai-access"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label for="user_id">Discord felhasználói azonosító</label><input id="user_id" name="user_id" type="text" inputmode="numeric" maxlength="22" placeholder="Például: 123456789012345678" required></div><div style="align-self:end"><button class="btn green" type="submit">+ AI-hozzáférés hozzáadása</button></div></div></form><div class="grid" style="margin-top:18px">${accessCards}</div></section>
<div id="audit" class="grid section"><section class="card"><div class="section-kicker">Hibaközpont</div><h2>Legutóbbi hibák</h2><div style="overflow:auto"><table><thead><tr><th>Idő</th><th>Típus</th><th>Üzenet</th></tr></thead><tbody>${eventRows(errors, true)}</tbody></table></div></section><section class="card"><div class="section-kicker">Owner audit</div><h2>Legutóbbi műveletek</h2><div style="overflow:auto"><table><thead><tr><th>Idő</th><th>Művelet</th><th>Szerver</th></tr></thead><tbody>${eventRows(audit)}</tbody></table></div></section></div>
<div id="servers" class="owner-directory-layout section" style="margin-top:20px">
  <div class="owner-directory-filter">
    <form method="get" action="/owner"><input type="hidden" name="view" value="servers">
      <label>Szerver neve vagy azonosítója<input type="search" name="q" maxlength="100" value="${escapeHtml(search)}" placeholder="Például: Gaming Community"></label>
      <label>Előfizetés<select name="plan"><option value="">Összes előfizetés</option><option value="free"${selectedPlan==='free'?' selected':''}>Free</option><option value="pro"${selectedPlan==='pro'?' selected':''}>Pro</option><option value="ultimate"${selectedPlan==='ultimate'?' selected':''}>Ultimate</option></select></label>
      <label>Kitűzés<select name="pinned"><option value="">Minden szerver</option><option value="1"${pinnedOnly?' selected':''}>Csak a kitűzöttek</option></select></label>
      <div class="owner-directory-filter-actions"><button class="btn" type="submit">Szűrés</button>${search||selectedPlan||pinnedOnly?'<a class="btn secondary" href="/owner?view=servers">Szűrők törlése</a>':''}</div>
    </form>
  </div>
  <section class="owner-directory-results" aria-label="Elérhető szerverek"><header class="owner-directory-results-head"><span>${filteredGuilds.length} / ${guilds.length} szerver</span>${totalPages>1 ? `<span>${page}. oldal / ${totalPages}</span>` : ''}</header>
    <div class="owner-directory-cards">${serverCards}</div>${pagination}
  </section>
</div>`;
  const section = (startText, endText) => {
    const start = content.indexOf(startText);
    const end = content.indexOf(endText, start + startText.length);
    return start >= 0 && end > start ? content.slice(start, end) : '';
  };
  const pageTitles = {
    overview: ['Áttekintés', 'Szerverek, kapcsolat és naplózott aktivitás.'],
    activity: ['NEXA-aktivitás', 'A bot naplózott műveletei és a szerverek aktivitása.'],
    servers: ['Szerverhálózat', 'Keresés, állapot és szerverenkénti eszközök.'],
    system: ['Rendszerfelügyelet', 'Élő állapot és környezeti készenlét.'],
    plans: ['Csomagok és számlázás', 'Előfizetések, ajándékcsomagok és fizetési események.'],
    access: ['Hozzáférések', 'Tulajdonosi szerepkör és AI-engedélylista.'],
    audit: ['Eseményközpont', 'Legutóbbi hibák és tulajdonosi műveletek.'],
    operations: ['Globális műveletek', 'Karbantartás, biztonsági kapcsolók és közlemények.']
  };
  const view = pageTitles[ownerView] ? ownerView : 'overview';
  const navItems = isBotOwner(session.user.id) ? [
    ['overview', 'Áttekintés'], ['servers', 'Szerverek'], ['system', 'Rendszer'],
    ['plans', 'Csomagok'], ['access', 'Hozzáférések'], ['audit', 'Események'],
    ['operations', 'Műveletek'], ['activity', 'NEXA-aktivitás']
  ] : [
    ['overview', 'Áttekintés'], ['servers', 'Szervereim'], ['activity', 'NEXA-aktivitás']
  ];
  const nav = `<nav class="owner-workspace-nav" aria-label="Owner Center">${navItems.map(([key, label]) => `<a${view === key ? ' class="active" aria-current="page"' : ''} href="/owner?view=${key}">${label}</a>`).join('')}${primaryOwner ? '<a href="/owner/home-servers">Szerverhirdetések</a>' : ''}</nav>`;
  const notice = saved ? '<div class="notice">A tulajdonosi beállítás mentve.</div>' : '';
  const heading = view === 'overview' && (session.user.global_name || session.user.username)
    ? 'Üdvözlünk, ' + escapeHtml(session.user.global_name || session.user.username)
    : pageTitles[view][0];
  const header = `<section class="owner-command-hero"><div><span class="section-kicker">Owner Center</span><h1>${heading}</h1><p>${pageTitles[view][1]}</p></div><div class="actions"><a class="btn secondary" href="/dashboard">Normál vezérlőpult</a><a class="btn secondary" href="${escapeHtml(inviteUrl())}">Bot meghívása</a></div></section>`;
  const systemPanel = section('<section id="system"', '<section class="card section"><div class="section-kicker">Kizárólag Owner');
  const operationsPanel = section('<section class="card section"><div class="section-kicker">Kizárólag Owner', '<section id="packages"');
  const globalControls = section('<section class="card section"><div class="section-kicker">Globális vezérlés', '<section class="card section"><div class="section-kicker">SAJÁT OWNER CENTER');
  const packagePanel = section('<section id="packages"', '<section class="card section"><div class="section-kicker">SAJÁT OWNER CENTER');
  const accessPanel = section('<section class="card section"><div class="section-kicker">SAJÁT OWNER CENTER', '<div id="audit"');
  const auditPanel = section('<div id="audit"', '<div id="servers"');
  const ownerDirectoryStyle = `<style>
.owner-directory-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;max-width:1220px;margin-inline:auto}
.owner-directory-filter{padding:14px;border:1px solid #34365a;border-radius:13px;background:#151930}
.owner-directory-filter form{display:grid;grid-template-columns:minmax(220px,2fr) minmax(124px,1fr) minmax(124px,1fr) auto;align-items:end;gap:12px}
.owner-directory-filter label{display:grid;gap:5px;margin:0;font-size:13px;font-weight:650;color:#c9cbe7}
.owner-directory-filter input,.owner-directory-filter select{width:100%;min-width:0;min-height:44px;background:#0f1326;border-color:#3a4064}
.owner-directory-filter-actions{display:flex;flex-wrap:wrap;gap:8px}
.owner-directory-filter-actions .btn{min-height:44px;white-space:nowrap}
.owner-directory-results{min-width:0}
.owner-directory-results-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:13px;color:#b8bdd9}
.owner-directory-empty{grid-column:1/-1;color:#cdd0e4;padding:16px;border:1px dashed #3a4064;border-radius:12px}
.owner-directory-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:13px}
.owner-directory-card{--cover-ambient:#303063;--cover-light:#8672e7;min-width:0;overflow:hidden;border:1px solid #353959;border-radius:14px;background:#14182d}
.owner-directory-card[data-palette="1"]{--cover-ambient:#1d3964;--cover-light:#64a4f6}
.owner-directory-card[data-palette="2"]{--cover-ambient:#3e2855;--cover-light:#bc80e0}
.owner-directory-card[data-palette="3"]{--cover-ambient:#253565;--cover-light:#54b7dc}
.owner-directory-card[data-palette="4"]{--cover-ambient:#482a49;--cover-light:#d887a4}
.owner-directory-card[data-palette="5"]{--cover-ambient:#403052;--cover-light:#d9a276}
.owner-directory-card.blacklisted{border-color:#7e4266}
.owner-directory-cover{height:56px;border-bottom:1px solid #cbd4ff26;background:
  repeating-linear-gradient(133deg,#f3eaff0b 0 1px,transparent 1px 13px),
  radial-gradient(ellipse at 18% 0%,var(--cover-light),transparent 58%),
  linear-gradient(110deg,var(--cover-ambient),#1a203b)}
.owner-directory-body{position:relative;padding:0 13px 12px}
.owner-directory-head{display:grid;grid-template-columns:46px minmax(0,1fr);gap:9px;align-items:start;margin-top:8px}
.owner-directory-head>img,.owner-directory-head>.server-icon{width:46px;height:46px;min-width:0;margin:-24px 0 0;border:2px solid #14182d;border-radius:14px;object-fit:cover;background:#2c3059;color:#eeebff}
.owner-directory-title{min-width:0}
.owner-directory-title h3{display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin:0;font-size:17px}
.owner-directory-title .server-name{overflow-wrap:anywhere;letter-spacing:-.02em}
.owner-directory-title .badge{font-size:10px}
.owner-directory-title .owner-server-id{font-size:12px;color:#afb5d4;overflow-wrap:anywhere}
.owner-directory-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;margin:10px 0}
.owner-directory-stats>div{min-width:0;padding:6px;border:1px solid #2e3556;border-radius:7px;background:#19203b}
.owner-directory-stats strong,.owner-directory-stats span{display:block;overflow-wrap:anywhere}
.owner-directory-stats strong{font-size:15px;font-variant-numeric:tabular-nums}
.owner-directory-stats span{margin-top:2px;color:#bfc6e5;font-size:10px}
.owner-directory-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}
.owner-directory-actions form{margin:0}
.owner-directory-layout .owner-directory-actions .btn{width:auto;min-width:0;min-height:36px;padding:6px 9px;font-size:12px}
.owner-directory-layout .owner-directory-actions .nexa-promo-send{background:#242950!important;border-color:#474d84!important;color:#e0e0ff!important;box-shadow:none!important}
.owner-directory-tools,.owner-directory-metadata{margin-top:9px;border-top:1px solid #343a5c;padding-top:8px}
.owner-directory-tools>summary,.owner-directory-metadata>summary{cursor:pointer;color:#c0c6e5;font-size:12px;font-weight:650}
.owner-directory-bottom{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:8px}
.owner-directory-bottom strong,.owner-directory-bottom small{display:block;font-size:11px;overflow-wrap:anywhere}
.owner-directory-bottom small{color:#adb8d8;margin-top:2px}
.owner-directory-tools .owner-server-actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr));gap:6px;margin-top:8px}
.owner-directory-tools .owner-server-actions form{min-width:0;margin:0}
.owner-directory-tools .owner-server-actions select,.owner-directory-tools .owner-server-actions .btn{width:100%;max-width:100%;min-width:0;white-space:normal;overflow-wrap:anywhere}
.owner-directory-layout :is(a,button,summary):focus-visible{outline:2px solid #bcb4ff;outline-offset:2px}
@media(min-width:761px){.owner-directory-card:hover{border-color:color-mix(in srgb,var(--cover-light) 70%,#353959)}}
@media(min-width:761px) and (prefers-reduced-motion:no-preference){.owner-directory-card{transition:border-color .18s ease}}
@media(max-width:1100px){.owner-directory-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){.owner-directory-cards{grid-template-columns:minmax(0,1fr)}}
@media(max-width:1050px){.owner-directory-filter form{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){
  .owner-directory-filter form{gap:9px}
  .owner-directory-filter label:first-of-type,.owner-directory-filter-actions{grid-column:1/-1}
  .owner-directory-layout .owner-directory-actions .btn{min-height:44px}
}
</style>`;
  let serversPanel = ownerDirectoryStyle + selfVisibilityPanel + content.slice(content.indexOf('<div id="servers"'));
  serversPanel = serversPanel.replace('<form class="owner-search" method="get" action="/owner">', '<form class="owner-search" method="get" action="/owner"><input type="hidden" name="view" value="servers">');
  serversPanel = serversPanel.replace(/href="\/owner"/g, 'href="/owner?view=servers"');
  let overviewPanel = '';
  if (view === 'overview') {
    const formatCount = new Intl.NumberFormat('hu-HU');
    const chartCounts = new Map((overviewUsage?.rows || []).map(row => [row.day, Number(row.total)]));
    const days = overviewDays.map(day => ({ day, count: chartCounts.get(day) || 0 }));
    const total = days.reduce((sum, item) => sum + item.count, 0);
    const maximum = Math.max(4, Math.ceil(Math.max(...days.map(item => item.count)) / 4) * 4);
    const dateTime = new Intl.DateTimeFormat('hu-HU', {
      timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    const dateLabel = new Intl.DateTimeFormat('hu-HU', {
      timeZone: 'Europe/Budapest', month: 'short', day: 'numeric'
    });
    const weekDay = new Intl.DateTimeFormat('hu-HU', {
      timeZone: 'Europe/Budapest', weekday: 'short'
    });
    const pinnedCount = guilds.filter(guild => pinnedGuilds.has(guild.id)).length;
    const metricCards = [
      ['▤', 'Látható szerver', formatCount.format(guilds.length), `${formatCount.format(pinnedCount)} kitűzve`],
      ['♙', 'Tagság', formatCount.format(members), 'Szerverenként összesítve'],
      ['◇', 'Prémium szerver', formatCount.format(proCount + ultimateCount), `${formatCount.format(proCount)} Pro · ${formatCount.format(ultimateCount)} Ultimate`],
      ['◫', 'Naplózott esemény', overviewUsage ? formatCount.format(total) : '—', '7 naptári nap']
    ].map(([icon, label, value, detail]) => `<article class="owner-hub-metric"><span class="owner-hub-icon" aria-hidden="true">${icon}</span><h2>${label}</h2><strong>${value}</strong><p>${detail}</p></article>`).join('');
    const bars = days.map(({ day, count }) => {
      const date = new Date(`${day}T12:00:00Z`);
      return `<li aria-label="${escapeHtml(dateLabel.format(date))}, ${formatCount.format(count)} esemény"><span class="owner-hub-bar-plot" aria-hidden="true"><i style="--bar:${(count / maximum * 100).toFixed(2)}%"></i></span><span class="owner-hub-bar-caption" aria-hidden="true">${escapeHtml(weekDay.format(date))}<b>${formatCount.format(count)}</b></span></li>`;
    }).join('');
    const axes = [maximum, maximum * .75, maximum * .5, maximum * .25, 0].map(count => `<span>${formatCount.format(count)}</span>`).join('');
    const chart = overviewUsage && total > 0
      ? `<div class="owner-hub-chart"><div class="owner-hub-chart-scale" aria-hidden="true">${axes}</div><ol aria-label="Napi eseményszám">${bars}</ol></div>`
      : `<p class="owner-hub-empty">${overviewUsage ? 'Ebben az időszakban nincs rögzített esemény.' : 'Az aktivitási adatok jelenleg nem elérhetők.'}</p>`;
    const connected = client.isReady();
    const availableCount = guilds.filter(guild => guild.available !== false).length;
    const status = [
      ['Discord kapcsolat', connected ? 'Kapcsolódva' : 'Nem elérhető'],
      ['Válaszidő', connected && runtime.ping >= 0 ? `${formatCount.format(runtime.ping)} ms` : '—'],
      ['Szerverek elérhetősége', `${formatCount.format(availableCount)} / ${formatCount.format(guilds.length)}`]
    ];
    if (primaryOwner) status.push(['Adattárolás', isPersistentStore() ? 'Tartós' : 'Memóriában']);
    const statusRows = status.map(([label, value], index) => `<div><dt>${label}</dt><dd>${index === 0 ? `<i class="${connected ? 'connected' : 'unavailable'}" aria-hidden="true"></i>` : ''}${value}</dd></div>`).join('');
    const serverRows = guilds.slice(0, 4).map(guild => {
      const plan = getGuildPlan(guild.id);
      return `<li><a href="/dashboard/guild/${escapeHtml(guild.id)}/control">${guildIcon(guild)}<span><b>${escapeHtml(guild.name)}</b><small>${formatCount.format(guild.memberCount || 0)} tag${pinnedGuilds.has(guild.id) ? ' · kitűzve' : ''}</small></span><em class="owner-hub-plan">${escapeHtml(planName(plan))}</em></a></li>`;
    }).join('');
    const quickLinks = [
      ['◫', 'Szerverenkénti aktivitás', '/owner?view=activity'],
      ['▤', 'Szerverhálózat', '/owner?view=servers'],
      ...(primaryOwner ? [
        ['◈', 'Rendszerfelügyelet', '/owner?view=system'],
        ['◇', 'Kezdőlapi szerverhirdetések', '/owner/home-servers'],
        ['◇', 'Csomagok és számlázás', '/owner?view=plans']
      ] : [['⊞', 'Normál vezérlőpult', '/dashboard']])
    ].map(([icon, label, href]) => `<li><a href="${href}"><span class="owner-hub-icon" aria-hidden="true">${icon}</span><b>${label}</b><span aria-hidden="true">→</span></a></li>`).join('');
    const auditLabels = new Map([
      ['dashboard_settings_save', 'Szerverbeállítások mentése'],
      ['owner_architect_apply', 'Szerverterv alkalmazása'],
      ['owner_chronoguard_settings', 'ChronoGuard-beállítások mentése'],
      ['owner_document_rules_save', 'Dokumentumszabályok mentése'],
      ['owner_document_template_install', 'Dokumentumsablon telepítése'],
      ['owner_quick_publish', 'Közlemény közzététele'],
      ['ticket_open', 'Ticket nyitása'],
      ['ticket_close', 'Ticket lezárása']
    ]);
    const auditItems = overviewAudit?.rows || (guilds.length ? await recentEvents('audit', 100) : []);
    const auditRows = auditItems
      .filter(item => overviewGuilds.has(String(item.guild_id || item.guildId || '')))
      .slice(0, 6)
      .map(item => {
        const guild = overviewGuilds.get(String(item.guild_id || item.guildId));
        const date = new Date(item.created_at || item.createdAt);
        const time = Number.isFinite(date.getTime()) ? `<time datetime="${date.toISOString()}">${escapeHtml(dateTime.format(date))}</time>` : '—';
        const label = auditLabels.get(item.action) || String(item.action || '—').replaceAll('_', ' ');
        return `<tr><td>${escapeHtml(label)}</td><td><a href="/dashboard/guild/${escapeHtml(guild.id)}/control">${escapeHtml(guild.name)}</a></td><td>${time}</td></tr>`;
      }).join('');
    overviewPanel = `<style>
.owner-hub{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(0,1fr);gap:14px;color:#eef3ff}
.owner-hub-metrics{grid-column:1/-1;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.owner-hub-pane,.owner-hub-metric{min-width:0;border:1px solid #29334d;border-radius:13px;background:#10172b}
.owner-hub-pane{padding:16px}
.owner-hub-metric{--hub-accent:#88adff;position:relative;min-height:112px;padding:13px 15px;background:radial-gradient(ellipse at 98% 0%,color-mix(in srgb,var(--hub-accent) 15%,transparent),transparent 72%),#10172b}
.owner-hub-metric:nth-child(2){--hub-accent:#b28aff}
.owner-hub-metric:nth-child(3){--hub-accent:#e0a9db}
.owner-hub-metric:nth-child(4){--hub-accent:#4bd8ff}
.owner-hub-icon{width:30px;height:30px;display:grid;place-items:center;flex:none;border:1px solid #3b4e79;border-radius:8px;background:#202d52;color:var(--hub-accent,#9bb4ff);font-size:16px}
.owner-hub-metric>.owner-hub-icon{position:absolute;inset:12px 12px auto auto;background:color-mix(in srgb,var(--hub-accent) 15%,#131c34);border-color:color-mix(in srgb,var(--hub-accent) 45%,#20294a)}
.owner-hub-metric h2{margin:0 36px 5px 0;color:#c5d0ed;font-size:13px;letter-spacing:0;line-height:1.28}
.owner-hub-metric strong{display:block;color:#f4f7ff;font-size:clamp(23px,3vw,34px);line-height:1.1;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.owner-hub-metric p,.owner-hub-pane header p{margin:6px 0 0;color:#a8b7d5;font-size:12px}
.owner-hub-pane header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin:0 0 12px}
.owner-hub-pane header h2{margin:0;color:#edf2ff;font-size:17px}
.owner-hub-pane header>a,.owner-hub-table a{color:#97b9ff;font-size:13px;text-decoration:none}
.owner-hub a:focus-visible{outline:2px solid #b8b0ff;outline-offset:3px}
.owner-hub a:is(:hover,:focus-visible){color:#e1dcff}
.owner-hub-chart{--plot-size:132px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px;min-width:0}
.owner-hub-chart-scale{height:var(--plot-size);display:flex;flex-direction:column;justify-content:space-between;color:#a9badc;font-size:10px;font-variant-numeric:tabular-nums;text-align:right}
.owner-hub-chart ol{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;padding:0;margin:0;list-style:none;background:repeating-linear-gradient(to top,#333f5d 0 1px,transparent 1px 25%) top/100% var(--plot-size) no-repeat}
.owner-hub-chart li{min-width:0}
.owner-hub-bar-plot{height:var(--plot-size);display:flex;justify-content:center;align-items:flex-end}
.owner-hub-bar-plot i{width:min(55%,27px);height:var(--bar);border-radius:5px 5px 0 0;background:linear-gradient(180deg,#7ce7f3,#517cf2 75%,#5f55b4);box-shadow:0 0 12px #5ca9eb37}
.owner-hub-bar-caption{display:grid;justify-items:center;gap:2px;padding-top:5px;color:#aebcdb;font-size:11px;text-align:center;overflow-wrap:anywhere}
.owner-hub-bar-caption b{color:#dbe5ff;font-size:10px;font-variant-numeric:tabular-nums}
.owner-hub-status{margin:0}
.owner-hub-status>div{display:flex;justify-content:space-between;align-items:center;gap:10px;border-bottom:1px solid #27324a;padding:10px 0}
.owner-hub-status>div:last-child{border:0}
.owner-hub-status dt{color:#aab8d5;font-size:13px}
.owner-hub-status dd{display:flex;align-items:center;gap:6px;margin:0;color:#e4eaff;font-size:13px;font-weight:650;text-align:right}
.owner-hub-status i{width:7px;height:7px;flex:none;border-radius:50%}
.owner-hub-status i.connected{background:#75d8ef;box-shadow:0 0 8px #75d8ef60}
.owner-hub-status i.unavailable{background:#e8a77e}
.owner-hub-list{padding:0;margin:0;list-style:none}
.owner-hub-list li+li{border-top:1px solid #26314a}
.owner-hub-list a{min-width:0;min-height:43px;display:flex;align-items:center;gap:9px;padding:6px 0;color:#e4eaff;font-size:13px;text-decoration:none}
.owner-hub-list a>span:not(.owner-hub-icon){flex:1;min-width:0;overflow-wrap:anywhere}
.owner-hub-list .server-icon,.owner-hub-list img{width:30px;height:30px;flex:0 0 30px;border-radius:8px;object-fit:cover}
.owner-hub-list small{display:block;color:#b1bfdb;font-size:11px}
.owner-hub-plan{flex:none;padding:3px 6px;border:1px solid #3b4a75;border-radius:6px;color:#c4cfff;font-size:10px;font-style:normal}
.owner-hub-list .owner-hub-icon+b{flex:1}
.owner-hub-list .owner-hub-icon+b+span{flex:0 0 auto;color:#96afe9}
.owner-hub-audit{grid-column:1/-1}
html body.nexa-v153.page-owner-workspace .workspace-content .owner-hub .owner-hub-table{width:100%;min-width:0;table-layout:fixed;border-collapse:collapse;border:0;font-size:13px}
.owner-hub-table th,.owner-hub-table td{padding:8px 7px;border-bottom:1px solid #27324a;text-align:left;overflow-wrap:anywhere}
.owner-hub-table th{color:#abbadb;font-size:11px}
.owner-hub-table th:nth-child(1){width:43%}
.owner-hub-table th:nth-child(3){width:22%}
.owner-hub-table time{color:#acbbd8;font-variant-numeric:tabular-nums}
.owner-hub-empty{margin:0;padding:14px 0;color:#acbbd8;font-size:13px}
@media(min-width:761px) and (prefers-reduced-motion:no-preference){.owner-hub-list a{transition:color .16s ease}}
@media(max-width:1050px){.owner-hub-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){.owner-hub{grid-template-columns:minmax(0,1fr);gap:10px}.owner-hub-pane{padding:13px}.owner-hub-metric{padding:12px;min-height:99px}.owner-hub-metric h2{margin-right:22px;font-size:12px}.owner-hub-metric>.owner-hub-icon{width:24px;height:24px;font-size:13px;inset:8px 8px auto auto}}
</style>
    <div class="owner-hub">
      <section class="owner-hub-metrics" aria-label="Szerverhálózat számokban">${metricCards}</section>
      <section class="owner-hub-pane"><header><div><h2>NEXA-aktivitás</h2><p>Az elmúlt 7 naptári nap a látható szervereken</p></div><a href="/owner?view=activity">Részletek</a></header>${chart}</section>
      <section class="owner-hub-pane"><header><h2>Rendszerállapot</h2></header><dl class="owner-hub-status">${statusRows}</dl></section>
      <section class="owner-hub-pane"><header><h2>Szerverek</h2><a href="/owner?view=servers">Összes</a></header>${serverRows ? `<ul class="owner-hub-list">${serverRows}</ul>` : '<p class="owner-hub-empty">Ehhez a fiókhoz nincs látható szerver.</p>'}</section>
      <section class="owner-hub-pane"><header><h2>Gyors elérés</h2></header><ul class="owner-hub-list">${quickLinks}</ul></section>
      <section class="owner-hub-pane owner-hub-audit"><header><h2>Legutóbbi auditbejegyzések</h2>${primaryOwner ? '<a href="/owner?view=audit">Teljes audit</a>' : ''}</header>${auditRows ? `<table class="owner-hub-table"><thead><tr><th scope="col">Művelet</th><th scope="col">Szerver</th><th scope="col">Időpont</th></tr></thead><tbody>${auditRows}</tbody></table>` : '<p class="owner-hub-empty">A látható szerverekhez nincs megjeleníthető bejegyzés.</p>'}</section>
    </div>`;
  }
  const panels = {
    overview: overviewPanel,
    activity: activityPanel,
    servers: serversPanel,
    system: systemPanel,
    plans: `${financialSection}${packagePanel}`,
    access: accessPanel,
    audit: auditPanel,
    operations: `${operationsPanel}${globalControls}`
  };
  const ownerNavigationStyle = `<style>
@media(max-width:760px){
  html body.nexa-v153.page-owner-workspace.owner-mode .workspace-content .owner-center-page .owner-workspace-nav{display:flex;flex-wrap:nowrap;overflow-x:auto;max-width:100%;padding:5px!important;scrollbar-width:thin}
  html body.nexa-v153.page-owner-workspace.owner-mode .workspace-content .owner-center-page .owner-workspace-nav a{flex:0 0 auto;min-height:44px!important;padding:7px 10px!important;font-size:12px}
  html body.nexa-v153.page-owner-workspace.owner-mode .workspace-content .owner-center-page .owner-workspace-nav a span{display:none}
}
</style>`;
  const contentHead = `${ownerNavigationStyle}<div class="owner-center-page" data-owner-view="${view}">${header}${notice}${nav}<div class="owner-center-panel">${panels[view]}</div></div>`;
  return layout('Owner Center', contentHead, { ...session, ownerPage: view }, null, null, 'owner-workspace');
}

async function ownerGuildPage(guild, session) {
  const config = getGuildConfig(guild.id);
  const settings = getOwnerSettings();
  const entitlement = getGuildEntitlement(guild.id);
  const readiness = securityReadiness(guild);
  const [audit, errors, owner] = await Promise.all([
    recentGuildEvents('audit', guild.id, 25),
    recentGuildEvents('errors', guild.id, 15),
    guild.fetchOwner().catch(() => null)
  ]);
  const botMember = guild.members.me;
  const rpActive = isBviGuild(guild.id);
  const blacklisted = settings.blacklistedGuilds.includes(guild.id);
  const moduleRows = Object.keys(config.modules)
    .filter((key) => key !== 'bvi')
    .map((key) => `<tr><td>${escapeHtml(key)}</td><td class="${moduleEnabled(guild.id, key) ? 'status-ok' : 'muted'}">${moduleEnabled(guild.id, key) ? '● Aktív' : '○ Kikapcsolva'}</td><td>${planAllowsModule(guild.id, key) ? planName(MODULE_MINIMUM_PLAN[key] || 'free') : `🔒 ${planName(MODULE_MINIMUM_PLAN[key] || 'free')}`}</td></tr>`)
    .join('');
  const channelRows = Object.entries(config.channels)
    .map(([key, id]) => {
      const channel = id ? guild.channels.cache.get(id) : null;
      return `<tr><td>${escapeHtml(key)}</td><td>${channel ? `${escapeHtml(channel.name)}<br><span class="muted">${escapeHtml(channel.id)}</span>` : '<span class="status-bad">Nincs beállítva</span>'}</td></tr>`;
    }).join('');
  const roleRows = Object.entries(config.roles)
    .map(([key, id]) => {
      const role = id ? guild.roles.cache.get(id) : null;
      return `<tr><td>${escapeHtml(key)}</td><td>${role ? `${escapeHtml(role.name)}<br><span class="muted">${escapeHtml(role.id)}</span>` : '<span class="status-bad">Nincs beállítva</span>'}</td></tr>`;
    }).join('');
  const permissionNames = botMember?.permissions?.toArray?.() || [];
  const auditRows = audit.length ? audit.map((item) => `<tr><td>${escapeHtml(item.created_at || item.createdAt || '')}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.actor_id || item.actorId || 'rendszer')}</td><td>${escapeHtml(item.target_id || item.targetId || '—')}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">Nincs auditbejegyzés.</td></tr>';
  const errorRows = errors.length ? errors.map((item) => `<tr><td>${escapeHtml(item.created_at || item.createdAt || '')}</td><td>${escapeHtml(item.error_type || item.errorType)}</td><td>${escapeHtml(item.message)}</td></tr>`).join('') : '<tr><td colspan="3" class="status-ok">Nincs rögzített hiba ennél a szervernél.</td></tr>';
  const securityReady = !readiness.missingPermissions.length && !readiness.higherBots.length;
  const joinedAt = botMember?.joinedAt ? botMember.joinedAt.toLocaleString('hu-HU') : 'Ismeretlen';
  const content = `<div class="page-head"><div>${guildIcon(guild)}<div class="section-kicker">NEXA Bot 25.8.4 • Owner Server Inspector</div><h1>${escapeHtml(guild.name)}</h1><p class="muted">${escapeHtml(guild.id)} • részletes, csak tulajdonosi rendszerállapot</p></div><div class="actions"><a class="btn secondary" href="/owner">← Owner Center</a><a class="btn" href="/dashboard/guild/${escapeHtml(guild.id)}">Beállítások</a>${isBotOwner(session.user.id) ? `<a class="btn green" href="/owner/architect/${escapeHtml(guild.id)}">NEXA OS Studio</a>` : ''}<a class="btn green" href="/owner/chronoguard/${escapeHtml(guild.id)}">ChronoGuard</a><a class="btn" href="/owner/aegis/${escapeHtml(guild.id)}">AEGIS Permission DNA</a><a class="btn" href="/owner/shifts/${escapeHtml(guild.id)}">Szolgálatkezelés</a>${rpActive ? `<a class="btn green" href="/owner/documents/${escapeHtml(guild.id)}">Iratvezérlés</a><a class="btn green" href="/owner/document-studio/${escapeHtml(guild.id)}">Workflow Studio</a><a class="btn green" href="/owner/tgf-forge/${escapeHtml(guild.id)}">TGF Forge</a><a class="btn" href="/owner/erlc/${escapeHtml(guild.id)}">ER:LC Bridge</a>` : ''}</div></div>
  ${blacklisted ? '<div class="notice error">🚫 Ez a szerver jelenleg blacklisten van, ezért a normál botfunkciók le vannak tiltva.</div>' : ''}
  <div class="stats"><div class="stat"><div class="stat-value">${Number(guild.memberCount || 0)}</div><div class="stat-label">Tag</div></div><div class="stat"><div class="stat-value">${guild.channels.cache.size}</div><div class="stat-label">Csatorna</div></div><div class="stat"><div class="stat-value">${guild.roles.cache.size}</div><div class="stat-label">Rang</div></div><div class="stat"><div class="stat-value">${planName(entitlement.plan)}</div><div class="stat-label">Csomag</div></div></div>
  <div class="grid"><section class="card"><div class="section-kicker">Azonosítás</div><h2>Szerveradatok</h2><div class="status-list"><div class="status-row"><strong>Tulajdonos</strong><span>${escapeHtml(owner?.user?.tag || owner?.displayName || guild.ownerId)}<br><span class="muted">${escapeHtml(guild.ownerId)}</span></span></div><div class="status-row"><strong>Bot csatlakozott</strong><span>${escapeHtml(joinedAt)}</span></div><div class="status-row"><strong>RP-rendszer</strong><span class="${rpActive ? 'status-ok' : 'muted'}">${rpActive ? '● Owner által engedélyezve' : '○ Kikapcsolva'}</span></div><div class="status-row"><strong>Csomag forrása</strong><span>${escapeHtml(entitlement.source || 'default')}</span></div></div></section>
  <section class="card"><div class="section-kicker">NEXA Shield</div><h2>Védelmi készenlét</h2><div class="status-list"><div class="status-row"><strong>Összesített állapot</strong><span class="${securityReady ? 'status-ok' : 'status-bad'}">${securityReady ? '● Bevetésre kész' : '● Beavatkozás szükséges'}</span></div><div class="status-row"><strong>Hiányzó jogok</strong><span>${readiness.missingPermissions.length ? escapeHtml(readiness.missingPermissions.join(', ')) : 'Nincs'}</span></div><div class="status-row"><strong>NEXA fölötti idegen botok</strong><span>${readiness.higherBots.length ? escapeHtml(readiness.higherBots.join(', ')) : 'Nincs'}</span></div><div class="status-row"><strong>Bot jogosultságok</strong><span>${permissionNames.length} engedély</span></div></div></section></div>
  <div class="grid" style="margin-top:16px"><section class="card"><div class="section-kicker">Konfiguráció</div><h2>Modulok</h2><div style="overflow:auto"><table><thead><tr><th>Modul</th><th>Állapot</th><th>Hozzáférés</th></tr></thead><tbody>${moduleRows}</tbody></table></div></section><section class="card"><div class="section-kicker">Jogosultsági felület</div><h2>Kijelölt rangok</h2><div style="overflow:auto"><table><thead><tr><th>Kulcs</th><th>Rang</th></tr></thead><tbody>${roleRows}</tbody></table></div></section></div>
  <section class="card section" style="margin-top:16px"><div class="section-kicker">Útvonalak</div><h2>Csatornakiosztás</h2><div style="overflow:auto"><table><thead><tr><th>Funkció</th><th>Csatorna</th></tr></thead><tbody>${channelRows}</tbody></table></div></section>
  <div class="grid" style="margin-top:16px"><section class="card"><div class="section-kicker">Audit</div><h2>Legutóbbi műveletek</h2><div style="overflow:auto"><table><thead><tr><th>Idő</th><th>Művelet</th><th>Végrehajtó</th><th>Cél</th></tr></thead><tbody>${auditRows}</tbody></table></div></section><section class="card"><div class="section-kicker">Hibaközpont</div><h2>Szerverhibák</h2><div style="overflow:auto"><table><thead><tr><th>Idő</th><th>Típus</th><th>Üzenet</th></tr></thead><tbody>${errorRows}</tbody></table></div></section></div>`;
  return layout(`${guild.name} • Owner állapot`, content, session, config.branding);
}

async function ownerArchitectPageLegacy(guild, session, options = {}) {
  const config = getGuildConfig(guild.id);
  const latest = await latestArchitectDeployment(guild.id);
  let latestPlan = latest?.plan || null;
  if (typeof latestPlan === 'string') {
    try { latestPlan = JSON.parse(latestPlan); } catch (_error) { latestPlan = null; }
  }
  const selectedPlan = options.plan || null;
  const selectedStats = selectedPlan ? blueprintStats(selectedPlan) : null;
  const selectedToken = options.planToken || '';
  const latestStats = latestPlan ? blueprintStats(latestPlan) : null;
  const latestToken = latestPlan ? signBlueprintToken(latestPlan, guild.id, session.user.id) : '';
  const prompt = options.prompt ?? latest?.prompt ?? '';
  const roleRows = selectedPlan?.roles?.map((role) => `<tr><td><strong>${escapeHtml(role.name)}</strong><br><span class="muted">${escapeHtml(role.key)}</span></td><td>${role.permissions.length ? role.permissions.map(escapeHtml).join(', ') : 'Alap jogosultság'}</td><td>${role.hoist ? 'Külön látszik' : 'Normál'}${role.mentionable ? ' • pingelhető' : ''}</td></tr>`).join('') || '';
  const categoryCards = selectedPlan?.categories?.map((category) => `<article class="card"><div class="section-kicker">${escapeHtml(category.visibility.toUpperCase())}</div><h3>${escapeHtml(category.name)}</h3><p class="muted">Hozzáférés: ${category.accessRoleKeys.length ? category.accessRoleKeys.map((key) => escapeHtml(key)).join(', ') : 'mindenki'}</p><div class="status-list">${category.channels.map((channel) => `<div class="status-row"><strong>${channel.type === 'voice' ? '🔊' : '#'} ${escapeHtml(channel.name)}</strong><span>${channel.readonly ? 'csak olvasható' : 'írható'}${channel.topic ? `<br><small>${escapeHtml(channel.topic)}</small>` : ''}</span></div>`).join('')}</div></article>`).join('') || '';
  const planPreview = selectedPlan ? `<section class="section" id="architect-preview"><div class="page-head"><div><div class="section-kicker">ALÁÍRT ELŐNÉZET • ${escapeHtml(String(options.source || 'nexa').toUpperCase())}</div><h2>${escapeHtml(selectedPlan.name)}</h2><p class="muted">${escapeHtml(selectedPlan.summary)}</p></div><span class="badge ultimate">${escapeHtml(planHash(selectedPlan).slice(0, 12))}</span></div>
    ${options.warning ? `<div class="notice warn">⚠️ ${escapeHtml(options.warning)}</div>` : ''}
    <div class="stats"><div class="stat"><div class="stat-value">${selectedStats.roles}</div><div class="stat-label">Rang</div></div><div class="stat"><div class="stat-value">${selectedStats.categories}</div><div class="stat-label">Kategória</div></div><div class="stat"><div class="stat-value">${selectedStats.channels}</div><div class="stat-label">Csatorna</div></div><div class="stat"><div class="stat-value">${selectedStats.panels}</div><div class="stat-label">Panel</div></div></div>
    <section class="card"><h3>Bekapcsolandó NEXA-modulok</h3><div class="actions">${selectedPlan.modules.map((moduleKey) => `<span class="badge pro">${escapeHtml(moduleKey)}</span>`).join('')}</div></section>
    <div class="grid" style="margin-top:16px">${categoryCards}</div>
    <section class="card section" style="margin-top:16px"><h3>Rangterv és legkisebb szükséges jogosultság</h3><div style="overflow:auto"><table><thead><tr><th>Rang</th><th>Jogosultságok</th><th>Megjelenés</th></tr></thead><tbody>${roleRows}</tbody></table></div></section>
    <section class="card section" style="margin-top:16px"><div class="section-kicker">VÉGLEGESÍTÉS</div><h3>Terv alkalmazása</h3><p class="muted">A NEXA létrehozza a hiányzó elemeket, a korábban általa kezelt elemeket frissíti, de csatornát, rangot vagy üzenetet nem töröl. Indítás előtt ChronoGuard-pillanatkép készül.</p><form method="post" action="/owner/architect/${guild.id}/apply"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="plan_token" value="${escapeHtml(selectedToken)}"><input type="hidden" name="prompt" value="${escapeHtml(prompt)}"><div class="field-grid"><div><label>Megerősítés</label><input name="confirmation" autocomplete="off" placeholder="Írd be: NEXA OWNER" required></div><div style="align-self:end"><button class="btn green" type="submit">Biztonságos telepítés indítása</button></div></div></form></section></section>` : '';
  const lastSummary = latest?.result_summary && typeof latest.result_summary === 'object' ? latest.result_summary : {};
  const latestCard = latestPlan ? `<section class="card section"><div class="section-kicker">UTOLSÓ KEZELT TELEPÍTÉS</div><h2 class="section-title">Újrafuttatható szerverterv</h2><div class="status-list"><div class="status-row"><strong>Tervazonosító</strong><span><code>${escapeHtml(String(latest.plan_hash || planHash(latestPlan)).slice(0, 16))}</code></span></div><div class="status-row"><strong>Alkalmazva</strong><span>${escapeHtml(new Date(latest.created_at || Date.now()).toLocaleString('hu-HU'))}</span></div><div class="status-row"><strong>Eredmény</strong><span>${Number(lastSummary.rolesCreated || 0)} új rang • ${Number(lastSummary.channelsCreated || 0)} új csatorna • ${Number(lastSummary.panelsPublished || 0)} panel</span></div><div class="status-row"><strong>Terjedelem</strong><span>${latestStats.roles} rang • ${latestStats.categories} kategória • ${latestStats.channels} csatorna</span></div></div><form method="post" action="/owner/architect/${guild.id}/apply"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="plan_token" value="${escapeHtml(latestToken)}"><input type="hidden" name="prompt" value="${escapeHtml(latest.prompt || '')}"><div class="field-grid"><div><label>Újrafuttatás megerősítése</label><input name="confirmation" autocomplete="off" placeholder="Írd be: NEXA OWNER" required></div><div style="align-self:end"><button class="btn secondary" type="submit">Terv javítása / újrafuttatása</button></div></div></form></section>` : '<div class="notice warn">Ehhez a szerverhez még nincs NEXA OS Studio telepítés.</div>';
  const supportRepair = guild.id === SUPPORT_GUILD_ID ? `<button class="btn secondary" name="operation" value="support-repair" type="submit">Support-rendszer javítása</button>` : '';
  const notice = options.applied
    ? '<div class="notice">✓ A NEXA OS Studio biztonságosan alkalmazta a tervet. Az eredmény és az erőforrás-azonosítók mentve lettek.</div>'
    : options.repaired
      ? `<div class="notice">✓ A javítás elkészült: ${escapeHtml(options.repaired)}.</div>`
      : '';
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 20.0 • OWNER-ONLY NEXA OS STUDIO</div><h1>Szerverépítő és helyreállító központ</h1><p class="muted">${escapeHtml(guild.name)} • Írd le, milyen szervert szeretnél; a NEXA ellenőrzött tervet készít, előnézetet mutat, majd csak a külön jóváhagyásod után épít.</p></div><div class="actions"><a class="btn secondary" href="/owner">← Owner Center</a><a class="btn" href="/owner/guild/${guild.id}">Szerverállapot</a></div></div>
  ${notice}<div class="notice warn">🔒 Ezt az oldalt kizárólag az elsődleges <code>BOT_OWNER_ID</code> használhatja. A hozzáadott Owner-kezelők sem telepíthetnek vagy javíthatnak innen.</div>
  <section class="card section"><div class="section-kicker">PROMPT → TERV → ELŐNÉZET → TELEPÍTÉS</div><h2 class="section-title">Mit építsen a NEXA?</h2><p class="muted">Leírhatod a szerver témáját, kívánt részlegeit, rangjait, nyelvét és működését. Titkos kulcsot vagy tokent ne írj ide. A meglévő szervert a tervező csak tájékozódásként olvassa.</p><form method="post" action="/owner/architect/${guild.id}/plan"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div><label>Részletes szerverleírás *</label><textarea name="prompt" rows="9" minlength="15" maxlength="4000" required placeholder="Példa: Készíts egy magyar, valósághű ügynökségi közösségi szervert nyilvános előtérrel, ellenőrzéssel, részlegekkel, biztonságos staff-zónával, ticketekkel és külön naplókkal.">${escapeHtml(prompt)}</textarea></div><div class="field-grid" style="margin-top:16px"><div><label>Discord feliratok nyelve</label><select name="language"><option value="hu"${selectedPlan?.language !== 'en' ? ' selected' : ''}>Magyar</option><option value="en"${selectedPlan?.language === 'en' ? ' selected' : ''}>English</option></select></div><div><label>Részletesség</label><select name="scale"><option value="professional">Professzionális</option><option value="compact">Kompakt</option><option value="enterprise">Nagy / enterprise</option></select></div></div><div class="actions" style="margin-top:18px"><button class="btn" type="submit">Ellenőrzött terv és előnézet készítése</button></div></form></section>
  ${planPreview}
  ${latestCard}
  <section class="card section"><div class="section-kicker">OWNER RECOVERY CENTER</div><h2 class="section-title">Kézi javítás és szinkronizálás</h2><p class="muted">Render-újraindítás nem telepít újra semmit. Az alábbi műveletek csak kézzel, innen indíthatók, nem törölnek szerverelemeket, és minden futás bekerül az Owner auditba.</p><form method="post" action="/owner/architect/${guild.id}/repair"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>Owner megerősítés</label><input name="confirmation" autocomplete="off" placeholder="Írd be: OWNER JAVÍTÁS" required></div></div><div class="actions" style="margin-top:18px"><button class="btn" name="operation" value="sync-panels" type="submit">NEXA panelek szinkronizálása</button>${supportRepair}</div></form></section>`;
  return layout(`NEXA OS Studio • ${guild.name}`, content, session, config.branding);
}

async function ownerArchitectPage(guild, session, options = {}) {
  const config = getGuildConfig(guild.id);
  const [latest, history] = await Promise.all([
    latestArchitectDeployment(guild.id),
    architectDeploymentHistory(guild.id, 8)
  ]);
  const parsePlan = (value) => {
    if (!value) return null;
    if (typeof value === 'object') return value;
    try { return JSON.parse(value); } catch (_error) { return null; }
  };
  const latestPlan = parsePlan(latest?.plan);
  const selectedPlan = options.plan || null;
  const selectedStats = selectedPlan ? blueprintStats(selectedPlan) : null;
  const selectedToken = options.planToken || '';
  const latestStats = latestPlan ? blueprintStats(latestPlan) : null;
  const latestToken = latestPlan ? signBlueprintToken(latestPlan, guild.id, session.user.id) : '';
  const prompt = options.prompt ?? latest?.prompt ?? '';
  const selectedTemplate = selectedPlan?.studio?.template || options.template || latestPlan?.studio?.template || 'smart';
  const selectedScale = selectedPlan?.studio?.scale || options.scale || latestPlan?.studio?.scale || 'professional';
  const selectedFeatures = selectedPlan?.studio?.features?.length
    ? selectedPlan.studio.features
    : Array.isArray(options.features) && options.features.length
      ? options.features
      : latestPlan?.studio?.features?.length
        ? latestPlan.studio.features
        : ['tickets', 'verification', 'moderation', 'security', 'levels', 'events', 'applications', 'shift', 'voice', 'suggestions', 'reactionRoles', 'giveaways'];
  const featureSet = new Set(selectedFeatures);
  const simulation = selectedPlan ? blueprintSimulation(guild, selectedPlan, latest) : null;
  const roleRows = selectedPlan?.roles?.map((role) => `<tr><td><span class="studio-color" style="background:${escapeHtml(role.color)}"></span><strong>${escapeHtml(role.name)}</strong><br><span class="muted">${escapeHtml(role.key)}</span></td><td>${role.permissions.length ? role.permissions.map(escapeHtml).join(', ') : 'Alap jogosultság'}</td><td>${role.hoist ? 'Kiemelt' : 'Normál'}${role.mentionable ? ' • pingelhető' : ''}</td></tr>`).join('') || '';
  const categoryCards = selectedPlan?.categories?.map((category, index) => `<article class="studio-category"><div class="studio-category-head"><span>${String(index + 1).padStart(2, '0')}</span><div><small>${escapeHtml(category.visibility.toUpperCase())}</small><h3>${escapeHtml(category.name)}</h3></div></div><div class="studio-channel-list">${category.channels.map((channel) => `<div><i>${channel.type === 'voice' ? '◉' : '#'}</i><span><strong>${escapeHtml(channel.name)}</strong>${channel.topic ? `<small>${escapeHtml(channel.topic)}</small>` : ''}</span><b>${channel.readonly ? 'READ' : 'WRITE'}</b></div>`).join('')}</div></article>`).join('') || '';
  const templateOptions = [
    ['smart', '✦', 'Smart Detect', 'A leírásból választ rendszert.'],
    ['community', '◈', 'Community', 'Közösség, welcome és staff.'],
    ['gaming', '⌁', 'Gaming', 'Csapatkereső, klipek és események.'],
    ['creator', '▶', 'Creator', 'Tartalom, közlemény és ötletközpont.'],
    ['support', '◎', 'Support', 'Ticket- és ügyfélszolgálati rendszer.'],
    ['clan', '◆', 'Clan', 'Csapatszervezés és ranglétra.'],
    ['business', '▦', 'Business', 'Professzionális belső munkatér.'],
    ['agency', '⬡', 'Agency / RP', 'Részlegek, felvétel és műveletek.']
  ].map(([value, icon, title, description]) => `<label class="studio-template"><input type="radio" name="template" value="${value}"${selectedTemplate === value ? ' checked' : ''}><span><i>${icon}</i><strong>${title}</strong><small>${description}</small></span></label>`).join('');
  const featureOptions = [
    ['security', '🛡️', 'Security Core'], ['moderation', '🔨', 'Moderáció'], ['tickets', '🎫', 'Ticket Center'],
    ['verification', '✓', 'Ellenőrzés'], ['levels', '⭐', 'XP és szintek'], ['events', '📅', 'Eseményközpont'],
    ['applications', '📝', 'Jelentkezések'], ['shift', '⏱️', 'Szolgálat / shift'], ['voice', '🔊', 'Hangközpont'],
    ['suggestions', '💡', 'Ötletek'], ['reactionRoles', '🎭', 'Választható rangok'], ['giveaways', '🎉', 'Nyereményjáték'],
    ['ai', '✦', 'NEXA AI modul']
  ].map(([value, icon, title]) => `<label class="studio-feature"><input type="checkbox" name="features" value="${value}"${featureSet.has(value) ? ' checked' : ''}><span>${icon}<strong>${title}</strong><i></i></span></label>`).join('');
  const simulationPanel = simulation ? `<section class="studio-simulation ${simulation.status}"><div class="studio-score" style="--score:${simulation.score}"><strong>${simulation.score}</strong><span>READY SCORE</span></div><div class="studio-sim-body"><div class="section-kicker">NEXA DIGITAL TWIN • VÉGREHAJTÁS ELŐTT</div><h3>${simulation.status === 'blocked' ? 'Telepítés blokkolva' : simulation.status === 'warning' ? 'Telepíthető figyelmeztetéssel' : 'Biztonságosan telepíthető'}</h3><p>A NEXA előre kiszámolta, pontosan mi változik. Törlés nem történik.</p><div class="studio-diff"><div><b>+${simulation.roles.create}</b><span>új rang</span><small>${simulation.roles.update} frissül</small></div><div><b>+${simulation.categories.create}</b><span>új kategória</span><small>${simulation.categories.update} frissül</small></div><div><b>+${simulation.channels.create}</b><span>új csatorna</span><small>${simulation.channels.update} frissül</small></div><div class="safe"><b>0</b><span>törlés</span><small>garantált</small></div></div>${simulation.missingPermissions.length ? `<div class="notice error"><strong>Hiányzó botjogok:</strong> ${escapeHtml(simulation.missingPermissions.join(', '))}</div>` : ''}${simulation.warnings.map((warning) => `<div class="notice warn">⚠️ ${escapeHtml(warning)}</div>`).join('')}</div></section>` : '';
  const planPreview = selectedPlan ? `<section class="studio-preview" id="architect-preview"><div class="studio-preview-head"><div><div class="section-kicker">ALÁÍRT BLUEPRINT • LOCAL ENGINE 20</div><h2>${escapeHtml(selectedPlan.name)}</h2><p>${escapeHtml(selectedPlan.summary)}</p></div><div class="studio-hash"><span>BLUEPRINT ID</span><code>${escapeHtml(planHash(selectedPlan).slice(0, 12))}</code></div></div>${simulationPanel}<div class="studio-metrics"><div><strong>${selectedStats.roles}</strong><span>Rang</span></div><div><strong>${selectedStats.categories}</strong><span>Kategória</span></div><div><strong>${selectedStats.channels}</strong><span>Csatorna</span></div><div><strong>${selectedStats.panels}</strong><span>Panel</span></div><div><strong>${simulation?.operations || 0}</strong><span>Művelet</span></div></div><section class="card studio-modules"><div><span class="section-kicker">AKTIVÁLÁSI TERV</span><h3>NEXA-modulok</h3></div><div>${selectedPlan.modules.map((moduleKey) => `<span>${escapeHtml(moduleKey)}</span>`).join('')}</div></section><div class="studio-blueprint-grid">${categoryCards}</div><section class="card section"><div class="section-kicker">LEAST PRIVILEGE MATRIX</div><h3>Rangok és engedélyek</h3><div style="overflow:auto"><table><thead><tr><th>Rang</th><th>Jogosultságok</th><th>Típus</th></tr></thead><tbody>${roleRows}</tbody></table></div></section><section class="studio-deploy"><div><div class="section-kicker">OWNER EXECUTION GATE</div><h3>Biztonságos alkalmazás</h3><p>Indítás előtt ChronoGuard-pillanatkép készül. A Studio létrehoz és frissít, de nem töröl szerverelemet.</p></div><form method="post" action="/owner/architect/${guild.id}/apply"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="plan_token" value="${escapeHtml(selectedToken)}"><input type="hidden" name="prompt" value="${escapeHtml(prompt)}"><label>Megerősítés<input name="confirmation" autocomplete="off" placeholder="NEXA OWNER" required></label><button class="btn green" type="submit"${simulation?.status === 'blocked' ? ' disabled' : ''}>${simulation?.status === 'blocked' ? 'Hiányzó botjogok' : 'Blueprint alkalmazása'}</button></form></section></section>` : '';
  const lastSummary = latest?.result_summary && typeof latest.result_summary === 'object' ? latest.result_summary : {};
  const latestCard = latestPlan ? `<section class="card section studio-last"><div><div class="section-kicker">AKTÍV BLUEPRINT</div><h2>Biztonságosan újrafuttatható</h2><p class="muted">${escapeHtml(new Date(latest.created_at || Date.now()).toLocaleString('hu-HU'))} • ${latestStats.roles} rang • ${latestStats.categories} kategória • ${latestStats.channels} csatorna</p></div><div class="status-list"><div class="status-row"><strong>Blueprint</strong><code>${escapeHtml(String(latest.plan_hash || planHash(latestPlan)).slice(0, 16))}</code></div><div class="status-row"><strong>Legutóbbi eredmény</strong><span>${Number(lastSummary.rolesCreated || 0)} rang • ${Number(lastSummary.channelsCreated || 0)} csatorna • ${Number(lastSummary.panelsPublished || 0)} panel</span></div></div><form method="post" action="/owner/architect/${guild.id}/apply"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="plan_token" value="${escapeHtml(latestToken)}"><input type="hidden" name="prompt" value="${escapeHtml(latest.prompt || '')}"><label>Újrafuttatás megerősítése<input name="confirmation" autocomplete="off" placeholder="NEXA OWNER" required></label><button class="btn secondary" type="submit">Javítás / újrafuttatás</button></form></section>` : '<div class="notice studio-empty">Még nincs alkalmazott NEXA OS blueprint ezen a szerveren.</div>';
  const historyRows = history.length ? history.map((entry, index) => {
    const entryPlan = parsePlan(entry.plan);
    const stats = entryPlan ? blueprintStats(entryPlan) : { roles: 0, categories: 0, channels: 0 };
    return `<div class="studio-history-row"><span>${String(index + 1).padStart(2, '0')}</span><div><strong>${escapeHtml(entryPlan?.name || 'NEXA blueprint')}</strong><small>${escapeHtml(new Date(entry.created_at || Date.now()).toLocaleString('hu-HU'))}</small></div><code>${escapeHtml(String(entry.plan_hash || '').slice(0, 10))}</code><b>${stats.roles}R / ${stats.categories}K / ${stats.channels}CS</b></div>`;
  }).join('') : '<p class="muted">Az első telepítés után itt jelennek meg a blueprint-verziók.</p>';
  const supportRepair = guild.id === SUPPORT_GUILD_ID ? `<button class="btn secondary" name="operation" value="support-repair" type="submit">Support-rendszer javítása</button>` : '';
  const notice = options.applied
    ? '<div class="notice">✓ A NEXA OS Studio alkalmazta a blueprintet és mentette az erőforrás-azonosítókat.</div>'
    : options.repaired
      ? `<div class="notice">✓ A javítás elkészült: ${escapeHtml(options.repaired)}.</div>`
      : '';
  const content = `<div class="os-studio"><section class="os-studio-hero"><div><span class="os-version">NEXA 20.0 • OWNER OS</span><h1>NEXA OS <em>Studio</em></h1><p>${escapeHtml(guild.name)} teljes szerverarchitektúrája egy helyen — API-kredit nélkül, helyi tervezőmotorral és végrehajtás előtti Digital Twin szimulációval.</p><div class="os-studio-pills"><span>LOCAL ENGINE</span><span>ZERO DELETE</span><span>SIGNED PLAN</span><span>RESTART SAFE</span></div></div><div class="os-orbit"><i></i><b>N</b><span>20</span></div></section>${notice}<div class="studio-owner-lock">🔒 Kizárólag az elsődleges <code>BOT_OWNER_ID</code> használhatja. Delegált kezelő nem futtathat telepítést.</div><nav class="studio-steps"><a href="#studio-design"><b>01</b><span>Tervezés</span></a><a href="#architect-preview"><b>02</b><span>Digital Twin</span></a><a href="#studio-deployments"><b>03</b><span>Telepítés</span></a><a href="#studio-recovery"><b>04</b><span>Helyreállítás</span></a></nav><section class="studio-builder" id="studio-design"><div class="studio-builder-copy"><div class="section-kicker">BLUEPRINT COMPOSER</div><h2>Írd le. Állítsd össze. Ellenőrizd.</h2><p>A 20.0 motor teljesen helyben dolgozik, ezért nincs OpenAI-hívás, kreditigény vagy váratlan AI-hiba.</p></div><form method="post" action="/owner/architect/${guild.id}/plan"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><label class="studio-prompt"><span>Szerverleírás</span><textarea name="prompt" rows="7" minlength="15" maxlength="4000" required placeholder="Példa: Készíts modern magyar FBI RP szervert valósághű rangokkal, nyilvános előtérrel, felvétellel, biztonságos részlegekkel és műveleti központtal.">${escapeHtml(prompt)}</textarea><small>A Studio nem fogad el tokent vagy API-kulcsot.</small></label><div class="studio-block"><div class="studio-block-head"><span>01</span><div><h3>Blueprint sablon</h3><p>Válassz alapot, vagy hagyd a felismerést a Smart Detect motorra.</p></div></div><div class="studio-template-grid">${templateOptions}</div></div><div class="studio-block"><div class="studio-block-head"><span>02</span><div><h3>Rendszermodulok</h3><p>Csak azt jelöld be, amire ezen a szerveren szükség van.</p></div></div><div class="studio-feature-grid">${featureOptions}</div></div><div class="studio-control-row"><label>Discord nyelve<select name="language"><option value="hu"${selectedPlan?.language !== 'en' ? ' selected' : ''}>Magyar</option><option value="en"${selectedPlan?.language === 'en' ? ' selected' : ''}>English</option></select></label><label>Részletesség<select name="scale"><option value="compact"${selectedScale === 'compact' ? ' selected' : ''}>Kompakt</option><option value="professional"${selectedScale === 'professional' ? ' selected' : ''}>Professzionális</option><option value="enterprise"${selectedScale === 'enterprise' ? ' selected' : ''}>Enterprise</option></select></label><button class="btn studio-generate" type="submit">Digital Twin elkészítése <span>→</span></button></div></form></section>${planPreview}<section id="studio-deployments" class="studio-two-col">${latestCard}<section class="card section"><div class="section-kicker">BLUEPRINT TIMELINE</div><h2>Telepítési előzmények</h2><div class="studio-history">${historyRows}</div></section></section><section class="card section" id="studio-recovery"><div class="section-kicker">OWNER RECOVERY CENTER</div><h2>Kontrollált helyreállítás</h2><p class="muted">Render-újraindítás nem futtat telepítést. A műveletek csak a kézi owner-megerősítés után indulnak, és bekerülnek az auditnaplóba.</p><form method="post" action="/owner/architect/${guild.id}/repair"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="studio-control-row"><label>Megerősítés<input name="confirmation" autocomplete="off" placeholder="OWNER JAVÍTÁS" required></label><button class="btn" name="operation" value="sync-panels" type="submit">NEXA panelek szinkronizálása</button>${supportRepair}</div></form></section></div>`;
  const godmodeLink=`<div class="actions"><a class="btn" href="/owner/architect/${guild.id}/godmode">NEXA Godmode · AI szervertervezés</a></div>`;
  return layout(`NEXA OS Studio • ${guild.name}`, godmodeLink + content, session, config.branding);
}

function ownerDocumentsPage(guild, session, saved = false) {
  const categoryNames = {
    root: 'Alaprendszer',
    informaciok: 'Információk és nyilvántartások',
    ellenorzes: 'Ellenőrzés és ügyiratok',
    'hivatalos-irattar': 'Hivatalos irattár',
    bomo: 'BOMO'
  };
  const groups = new Map();
  for (const type of DOCUMENT_TYPES) {
    const groupKey = String(type.parent || 'root').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(type);
  }
  const sections = [...groups.entries()].map(([groupKey, types]) => {
    const cards = types.map((type) => {
      const rule = documentRule(guild, type);
      return `<article class="card"><div class="section-kicker"># ${escapeHtml(type.channel || type.channelPrefix)}</div><h3>${escapeHtml(type.emoji)} ${escapeHtml(type.title)}</h3><div class="field-grid"><div><strong>Használat</strong><div class="help">Minden szervertag kitöltheti ezt az iratot.</div></div><div><label for="doc_notify_${escapeHtml(type.key)}">Értesítendő rang</label><select id="doc_notify_${escapeHtml(type.key)}" name="doc_notify_${escapeHtml(type.key)}">${roleOptions(guild, rule.notificationRoleId, 'Ne pingeljen rangot')}</select><div class="help">A bot a kész irat közzétételekor ezt a rangot pingeli.</div></div><div><label class="switch"><input type="checkbox" name="doc_case_${escapeHtml(type.key)}"${rule.caseNumber ? ' checked' : ''}><span><strong>Ügyszám hozzáadása</strong><br><span class="muted">Kikapcsolva a felhívásoknál és egyszerű közleményeknél.</span></span></label></div><div><label class="switch"><input type="checkbox" name="doc_ping_${escapeHtml(type.key)}"${rule.pingTarget ? ' checked' : ''}><span><strong>Személy kiválasztása és pingelése</strong><br><span class="muted">A beküldő Discord-listából választ; ID beírása nem kell.</span></span></label></div></div></article>`;
    }).join('');
    return `<section class="section" style="margin-top:28px"><div class="page-head"><div><div class="section-kicker">Dokumentumcsoport</div><h2>${escapeHtml(categoryNames[groupKey] || groupKey)}</h2></div></div><div class="grid">${cards}</div></section>`;
  }).join('');
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA Bot 25.8.4 • Owner Document Control</div><h1>Iratbeállítások</h1><p class="muted">${escapeHtml(guild.name)} • A dokumentumpaneleket minden szervertag használhatja. A jóváhagyás a BELV vezetőségi ranghoz kötött.</p></div><a class="btn secondary" href="/owner">← Owner Center</a></div>
${saved ? '<div class="notice">✓ A dokumentumszabályok mentve, a meglévő Discord-panelek frissítve.</div>' : ''}
<div class="notice warn">Az egyszerű felhívások és tájékoztatások alapból nem kapnak ügyszámot. A hivatalos, jóváhagyásos iratok alapból igen.</div>
<form method="post" action="/owner/documents/${escapeHtml(guild.id)}"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><section class="card section"><div class="section-kicker">Hozzáférés</div><h2 class="section-title">Minden szervertag használhatja az iratokat</h2><p class="muted">A „ki mit használhat” rangkorlátozásokat eltávolítottuk. A BELV állomány és annak kezelése külön jogosultsági rendszerben marad.</p></section>${sections}<div class="savebar"><span class="muted">A mentés után a bot frissíti a már kihelyezett dokumentumpaneleket is.</span><button class="btn green" type="submit">Iratbeállítások mentése</button></div></form>`;
  return layout(`Iratvezérlés • ${guild.name}`, content, session);
}

function ownerDocumentStudioPage(guild, session, options = {}) {
  const config = getGuildConfig(guild.id);
  const templates = config.documents?.customTypes || [];
  const selected = templates.find((item) => item.key === options.editKey) || null;
  const fields = selected?.fields || [];
  const textChannels = [...guild.channels.cache.values()]
    .filter((channel) => channel.isTextBased?.() && !channel.isThread?.())
    .sort((a, b) => a.position - b.position)
    .map((channel) => `<option value="${escapeHtml(channel.id)}"${selected?.channelId === channel.id ? ' selected' : ''}># ${escapeHtml(channel.name)}</option>`)
    .join('');
  const questionRows = Array.from({ length: 5 }, (_, index) => {
    const field = fields[index] || {};
    return `<div class="record"><div><label>${index + 1}. kérdés${index === 0 ? ' *' : ''}</label><input type="text" name="field_${index + 1}_label" maxlength="45" value="${escapeHtml(field.label || '')}" placeholder="Például: Mi történt?"${index === 0 ? ' required' : ''}></div><div><label>Mező típusa</label><select name="field_${index + 1}_style"><option value="short"${field.style === 'paragraph' ? '' : ' selected'}>Rövid válasz</option><option value="paragraph"${field.style === 'paragraph' ? ' selected' : ''}>Hosszú válasz</option></select></div><div><label>Segítő szöveg</label><input type="text" name="field_${index + 1}_placeholder" maxlength="100" value="${escapeHtml(field.placeholder || '')}" placeholder="Mit írjon ide a kitöltő?"></div><div><label class="switch"><input type="checkbox" name="field_${index + 1}_required"${field.required !== false ? ' checked' : ''}><span><strong>Kötelező</strong><br><span class="muted">Nem hagyható üresen.</span></span></label></div></div>`;
  }).join('');
  const cards = templates.length ? templates.map((template) => {
    const channel = guild.channels.cache.get(template.channelId);
    const notificationRole = guild.roles.cache.get(template.notificationRoleId);
    return `<article class="card template-card"><div class="section-kicker">${escapeHtml(template.key)}</div><h3>${escapeHtml(template.emoji)} ${escapeHtml(template.title)}</h3><p class="muted">${template.fields.length} kérdés • ${channel ? `#${escapeHtml(channel.name)}` : 'hiányzó csatorna'} • használat: minden szervertag • értesítés: ${notificationRole ? `@${escapeHtml(notificationRole.name)}` : 'nincs rangping'}</p><div class="actions"><a class="btn secondary small" href="/owner/document-studio/${guild.id}?edit=${encodeURIComponent(template.key)}">Szerkesztés</a><form method="post" action="/owner/document-studio/${guild.id}/install"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="template_key" value="${escapeHtml(template.key)}"><button class="btn green small" type="submit">Panel kihelyezése</button></form><form method="post" action="/owner/document-studio/${guild.id}/delete"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="template_key" value="${escapeHtml(template.key)}"><button class="btn danger small" type="submit">Törlés</button></form></div></article>`;
  }).join('') : '<div class="notice warn">Még nincs egyedi dokumentumsablon. Készítsd el az elsőt az alábbi szerkesztőben.</div>';
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • Workflow Studio</div><h1>Egyedi dokumentumstúdió</h1><p class="muted">${escapeHtml(guild.name)} • Saját kérdések, célcsatorna, ping, ügyszám és vezetői jóváhagyás. Minden szervertag használhatja.</p></div><div class="actions"><a class="btn secondary" href="/owner/guild/${guild.id}">← Szerver</a><a class="btn" href="/owner/documents/${guild.id}">Alap iratok</a></div></div>
  ${options.saved ? '<div class="notice">✓ A sablon mentve. A panel most már kihelyezhető a kiválasztott Discord-csatornába.</div>' : ''}
  ${options.installed ? '<div class="notice">✓ A dokumentumpanel kihelyezve vagy frissítve.</div>' : ''}
  <section class="section"><div class="page-head"><div><div class="section-kicker">Aktív sablonok</div><h2>Dokumentumfolyamatok</h2></div></div><div class="grid">${cards}</div></section>
  <section class="card section" style="margin-top:24px"><div class="section-kicker">${selected ? 'Sablon szerkesztése' : 'Új sablon'}</div><h2 class="section-title">${selected ? escapeHtml(selected.title) : 'Egyedi adatlap létrehozása'}</h2><form method="post" action="/owner/document-studio/${guild.id}/save"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="template_key" value="${escapeHtml(selected?.key || '')}"><div class="field-grid"><div><label>Dokumentum neve *</label><input type="text" name="title" maxlength="45" value="${escapeHtml(selected?.title || '')}" placeholder="Például: Egyedi ügyirat" required></div><div><label>Emoji</label><input type="text" name="emoji" maxlength="16" value="${escapeHtml(selected?.emoji || '📄')}"></div><div><label>Célcsatorna *</label><select name="channel_id" required><option value="">Válassz csatornát</option>${textChannels}</select></div><div><strong>Használat</strong><div class="help">Minden szervertag használhatja ezt a saját iratot.</div></div><div><label>Értesítendő rang</label><select name="notification_role_id">${roleOptions(guild, selected?.notificationRoleId || null, 'Ne pingeljen rangot')}</select><div class="help">A kész irat közzétételekor a bot ezt a rangot pingeli.</div></div></div><div class="module-grid" style="margin:18px 0"><label class="switch"><input type="checkbox" name="approval"${selected?.approval ? ' checked' : ''}><span><strong>Vezetői jóváhagyás</strong><br><span class="muted">Az ügyiratok csatornába kerül döntésre.</span></span></label><label class="switch"><input type="checkbox" name="case_number"${selected?.caseNumber ? ' checked' : ''}><span><strong>Automatikus ügyszám</strong><br><span class="muted">RP-ÉÉÉÉHHNN-ÓÓPP formátum.</span></span></label><label class="switch"><input type="checkbox" name="ping_target"${selected?.pingTarget ? ' checked' : ''}><span><strong>Személy kiválasztása</strong><br><span class="muted">Discord-listából választ és pingel.</span></span></label></div><h3>Kérdések</h3><p class="muted">A Discord egy adatlapon legfeljebb 5 kérdést enged, ezért egy sablonban legfeljebb öt mező használható.</p><div class="record-list">${questionRows}</div><div class="actions"><button class="btn green" type="submit">${selected ? 'Sablon frissítése' : 'Sablon létrehozása'}</button>${selected ? `<a class="btn secondary" href="/owner/document-studio/${guild.id}">Mégse</a>` : ''}</div></form></section>`;
  return layout(`Workflow Studio • ${guild.name}`, content, session, config.branding);
}

async function ownerTgfForgePage(guild, session, options = {}) {
  const config = getGuildConfig(guild.id);
  const templates = config.applications?.templates || [];
  const selected = templates.find((item) => item.key === options.editKey) || null;
  const stats = await applicationStats(guild.id);
  const questionText = (selected?.questions || [])
    .map((question) => `${question.required === false ? '? ' : ''}${question.label}`)
    .join('\n');
  const cards = templates.length ? templates.map((template) => {
    const openChannel = guild.channels.cache.get(template.openChannelId);
    const reviewChannel = guild.channels.cache.get(template.reviewChannelId);
    const reviewerRole = guild.roles.cache.get(template.reviewerRoleId);
    const version = templateVersion(template);
    return `<article class="card template-card"><div class="section-kicker">TGF-időkapszula • ${escapeHtml(version)}</div><h3>${escapeHtml(template.emoji)} ${escapeHtml(template.title)}</h3><p class="muted">${template.questions.length} kérdés • ${Math.ceil(template.questions.length / 5)} lépés • ${template.blindReview ? 'vak bírálat' : 'normál bírálat'}</p><div class="status-list"><div class="status-row"><strong>Nyitócsatorna</strong><span>${openChannel ? `#${escapeHtml(openChannel.name)}` : 'Hiányzik'}</span></div><div class="status-row"><strong>Bírálati csatorna</strong><span>${reviewChannel ? `#${escapeHtml(reviewChannel.name)}` : 'Hiányzik'}</span></div><div class="status-row"><strong>Bírálók</strong><span>${reviewerRole ? `@${escapeHtml(reviewerRole.name)}` : 'Csak admin'}</span></div></div><div class="actions"><a class="btn secondary small" href="/owner/tgf-forge/${guild.id}?edit=${encodeURIComponent(template.key)}">Szerkesztés</a><form method="post" action="/owner/tgf-forge/${guild.id}/install"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="template_key" value="${escapeHtml(template.key)}"><button class="btn green small" type="submit">Panel kihelyezése</button></form><form method="post" action="/owner/tgf-forge/${guild.id}/delete"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="template_key" value="${escapeHtml(template.key)}"><button class="btn danger small" type="submit">Törlés</button></form></div></article>`;
  }).join('') : '<div class="notice warn">Még nincs egyedi TGF. Az első folyamatot az alábbi Forge-ban készítheted el.</div>';
  const notice = options.saved
    ? '<div class="notice">✓ A TGF-folyamat mentve. A korábbi jelentkezéseket az időkapszula változatlanul megőrzi.</div>'
    : options.installed
      ? '<div class="notice">✓ A TGF-panel kihelyezve vagy frissítve a Discordon.</div>'
      : options.published
        ? '<div class="notice">✓ A bot közzétette az üzenetet a kiválasztott csatornában.</div>'
        : '';
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA TGF Forge • Decision Intelligence</div><h1>Egyedi TGF és kiadói központ</h1><p class="muted">${escapeHtml(guild.name)} • Többoldalas kérdéssor, vak bírálat, pontozás, verzióbiztos megőrzés és azonnali bot-közlemény.</p></div><div class="actions"><a class="btn secondary" href="/owner/guild/${guild.id}">← Szerver</a><a class="btn" href="/owner/document-studio/${guild.id}">Iratstúdió</a></div></div>
  ${notice}
  <div class="stats"><div class="stat"><div class="stat-value">${Number(stats.total || 0)}</div><div class="stat-label">Összes TGF</div></div><div class="stat"><div class="stat-value">${Number(stats.pending || 0)}</div><div class="stat-label">Bírálatra vár</div></div><div class="stat"><div class="stat-value">${Number(stats.accepted || 0)}</div><div class="stat-label">Elfogadva</div></div><div class="stat"><div class="stat-value">${Number(stats.average_integrity || 0)}</div><div class="stat-label">Átlag Integrity Pulse</div></div></div>
  <section class="section"><div class="page-head"><div><div class="section-kicker">Élő folyamatok</div><h2>TGF-sablonok</h2></div></div><div class="grid">${cards}</div></section>
  <section class="card section" style="margin-top:24px"><div class="section-kicker">${selected ? 'Folyamat szerkesztése' : 'Új felvételi folyamat'}</div><h2 class="section-title">TGF Forge</h2><p class="muted">Legfeljebb 25 kérdést adhatsz meg; a bot automatikusan több Discord-oldalra bontja őket. A kérdés elején lévő <strong>?</strong> opcionális választ jelent.</p><form method="post" action="/owner/tgf-forge/${guild.id}/save"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="template_key" value="${escapeHtml(selected?.key || '')}"><div class="field-grid"><div><label>TGF neve *</label><input name="title" maxlength="45" value="${escapeHtml(selected?.title || '')}" placeholder="Például: Staff tagfelvétel" required></div><div><label>Emoji</label><input name="emoji" maxlength="16" value="${escapeHtml(selected?.emoji || '📋')}"></div><div><label>Nyitócsatorna *</label><select name="open_channel_id" required>${channelOptions(guild, selected?.openChannelId)}</select></div><div><label>Bírálati csatorna *</label><select name="review_channel_id" required>${channelOptions(guild, selected?.reviewChannelId)}</select></div><div><label>Eredménycsatorna</label><select name="result_channel_id">${channelOptions(guild, selected?.resultChannelId)}</select></div><div><label>Jelentkezéshez szükséges rang</label><select name="access_role_id">${roleOptions(guild, selected?.accessRoleId, 'Bárki jelentkezhet')}</select></div><div><label>Bírálói rang</label><select name="reviewer_role_id">${roleOptions(guild, selected?.reviewerRoleId, 'Csak adminisztrátor')}</select></div><div><label>Elfogadáskor adott rang</label><select name="accepted_role_id">${roleOptions(guild, selected?.acceptedRoleId, 'Ne adjon rangot')}</select></div><div><label>Új TGF értesítési rang</label><select name="notification_role_id">${roleOptions(guild, selected?.notificationRoleId, 'Ne pingeljen rangot')}</select></div><div><label>Újraküldési várakozás (óra)</label><input type="number" name="cooldown_hours" min="0" max="720" value="${Number(selected?.cooldownHours ?? 24)}"></div></div><div style="margin-top:16px"><label>Panel leírása</label><textarea name="description" maxlength="1000" placeholder="Mit kell tudnia a jelentkezőnek?">${escapeHtml(selected?.description || '')}</textarea></div><div style="margin-top:16px"><label>Kérdések, soronként egy *</label><textarea name="questions" rows="12" maxlength="12000" required placeholder="Miért szeretnél csatlakozni?&#10;Mit tudsz hozzáadni a közösséghez?&#10;? Van korábbi tapasztalatod?">${escapeHtml(questionText)}</textarea></div><div class="module-grid" style="margin:18px 0"><label class="switch"><input type="checkbox" name="blind_review"${selected?.blindReview !== false ? ' checked' : ''}><span><strong>Vak bírálat</strong><br><span class="muted">A bíráló a döntésig nem látja a jelentkező személyét.</span></span></label><label class="switch"><input type="checkbox" name="active"${selected?.active !== false ? ' checked' : ''}><span><strong>Aktív folyamat</strong><br><span class="muted">A panelről azonnal indítható.</span></span></label></div><div class="actions"><button class="btn green" type="submit">${selected ? 'TGF frissítése' : 'TGF létrehozása'}</button>${selected ? `<a class="btn secondary" href="/owner/tgf-forge/${guild.id}">Mégse</a>` : ''}</div></form></section>
  <section class="card section" style="margin-top:24px"><div class="section-kicker">Zero-Form Broadcast</div><h2 class="section-title">Gyors közzététel</h2><p class="muted">Nincs kérdés, nincs ügyszám és nincs jóváhagyás. A NexaBot egyszerűen kiírja az üzenetedet a kiválasztott meglévő csatornába.</p><form method="post" action="/owner/tgf-forge/${guild.id}/publish"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>Célcsatorna *</label><select name="publish_channel_id" required>${channelOptions(guild, null)}</select></div><div><label>Pingelendő rang</label><select name="publish_role_id">${roleOptions(guild, null, 'Ne pingeljen rangot')}</select></div><div><label>Cím</label><input name="publish_title" maxlength="256" placeholder="Például: Fontos felhívás"></div><div><label>Megjelenés</label><select name="publish_style"><option value="embed">Prémium beágyazott kártya</option><option value="plain">Egyszerű szöveges üzenet</option></select></div></div><div style="margin-top:16px"><label>Üzenet *</label><textarea name="publish_message" rows="8" maxlength="4000" required placeholder="Írd ide pontosan, amit a bot közzétegyen."></textarea></div><div class="actions"><button class="btn" type="submit">Közzététel a bottal</button></div></form></section>`;
  return layout(`TGF Forge • ${guild.name}`, content, session, config.branding);
}

function chronoRiskLabel(level) {
  return ({ clean: 'TISZTA', low: 'ALACSONY', medium: 'KÖZEPES', high: 'MAGAS', critical: 'KRITIKUS' })[level] || 'ISMERETLEN';
}

async function ownerChronoGuardPage(guild, session, options = {}) {
  const config = getGuildConfig(guild.id);
  const settings = config.chronoGuard;
  const overview = await chronoguardOverview(guild);
  const baseline = overview.baseline;
  const incident = overview.latestIncident;
  const diff = incident?.diff || { riskScore: 0, riskLevel: 'clean', counts: { critical: 0, high: 0, medium: 0, low: 0 }, changes: [] };
  const snapshots = overview.snapshots || [];
  const snapshotOptions = snapshots.map((snapshot) => `<option value="${escapeHtml(snapshot.id)}"${snapshot.is_baseline ? ' selected' : ''}>#${escapeHtml(snapshot.id)} • ${escapeHtml(String(snapshot.snapshot_hash).slice(0, 12))} • ${escapeHtml(new Date(snapshot.created_at).toLocaleString('hu-HU'))}${snapshot.is_baseline ? ' • BÁZIS' : ''}</option>`).join('');
  const snapshotRows = snapshots.length ? snapshots.map((snapshot) => {
    const integrity = snapshot.signature ? verifyChainSignature(snapshot) : false;
    return `<tr><td>#${escapeHtml(snapshot.id)}</td><td><code>${escapeHtml(String(snapshot.snapshot_hash).slice(0, 16))}</code>${snapshot.is_baseline ? '<br><span class="badge ultimate">BÁZIS</span>' : ''}</td><td>${escapeHtml(snapshot.source)}</td><td>${escapeHtml(new Date(snapshot.created_at).toLocaleString('hu-HU'))}</td><td><span class="${integrity ? 'status-ok' : 'status-bad'}">${integrity ? '● Hiteles lánc' : snapshot.signature ? '● Hibás aláírás' : '○ Nincs aláírva'}</span></td><td><div class="actions"><form method="post" action="/owner/chronoguard/${guild.id}/baseline"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="snapshot_id" value="${escapeHtml(snapshot.id)}"><button class="btn secondary small" type="submit">Legyen bázis</button></form><a class="btn secondary small" href="/owner/chronoguard/${guild.id}/export/${escapeHtml(snapshot.id)}">Kapszula</a></div></td></tr>`;
  }).join('') : '<tr><td colspan="6" class="muted">Még nincs pillanatkép.</td></tr>';
  const changeRows = (diff.changes || []).length ? diff.changes.slice(0, 40).map((change) => `<tr><td><span class="badge ${change.severity === 'critical' || change.severity === 'high' ? 'ultimate' : 'free'}">${escapeHtml(String(change.severity).toUpperCase())}</span></td><td>${escapeHtml(change.kind)}</td><td>${escapeHtml(change.label)}</td><td>${escapeHtml(change.detail)}</td><td>${change.recoverable ? '<span class="status-ok">Igen</span>' : '<span class="muted">Csak kézi döntéssel</span>'}</td></tr>`).join('') : '<tr><td colspan="5" class="status-ok">Nem látható szerkezeti eltérés a legutóbbi vizsgálatban.</td></tr>';
  const notice = options.saved ? '<div class="notice">✓ A ChronoGuard beállításai mentve.</div>'
    : options.snapshot ? '<div class="notice">✓ Az új, kriptográfiai láncba kapcsolt szerverpillanatkép elkészült.</div>'
      : options.scanned ? '<div class="notice">✓ A Shadow Scan lefutott. A kockázati eredmény lent látható.</div>'
        : options.restored ? `<div class="notice">✓ A biztonságos helyreállítás lefutott. ${escapeHtml(options.restored)}</div>`
          : '';
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • ChronoGuard Digital Twin</div><h1>Szerver-időgép és incidensközpont</h1><p class="muted">${escapeHtml(guild.name)} • A szerver szerkezetének aláírt digitális ikre, eltérésmagyarázat, bizonyítékkapszula és előnézetes helyreállítás.</p></div><div class="actions"><a class="btn secondary" href="/owner/guild/${guild.id}">← Szerver</a><form method="post" action="/owner/chronoguard/${guild.id}/scan"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><button class="btn" type="submit">Shadow Scan futtatása</button></form></div></div>
  ${notice}
  ${!overview.available ? '<div class="notice error">A ChronoGuard használatához élő PostgreSQL DATABASE_URL szükséges.</div>' : ''}
  <div class="stats"><div class="stat"><div class="stat-value">${Number(diff.riskScore || 0)}/100</div><div class="stat-label">Drift kockázat</div></div><div class="stat"><div class="stat-value">${chronoRiskLabel(diff.riskLevel)}</div><div class="stat-label">Veszélyszint</div></div><div class="stat"><div class="stat-value">${snapshots.length}</div><div class="stat-label">Megőrzött állapot</div></div><div class="stat"><div class="stat-value">${baseline ? 'AKTÍV' : 'NINCS'}</div><div class="stat-label">Digitális bázis</div></div></div>
  <div class="grid"><section class="card"><div class="section-kicker">Tamper-evident chain</div><h2>Digitális iker integritása</h2><div class="status-list"><div class="status-row"><strong>Bázisazonosító</strong><span>${baseline ? `#${escapeHtml(baseline.id)}` : 'Nincs'}</span></div><div class="status-row"><strong>SHA-256 lenyomat</strong><span><code>${baseline ? escapeHtml(String(baseline.snapshot_hash).slice(0, 20)) : '—'}</code></span></div><div class="status-row"><strong>HMAC láncaláírás</strong><span class="${baseline?.signature && verifyChainSignature(baseline) ? 'status-ok' : 'status-bad'}">${baseline?.signature && verifyChainSignature(baseline) ? '● Érvényes' : '○ Nem ellenőrizhető'}</span></div></div><div class="actions"><form method="post" action="/owner/chronoguard/${guild.id}/snapshot"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><button class="btn secondary" type="submit">Új pillanatkép</button></form><form method="post" action="/owner/chronoguard/${guild.id}/snapshot-baseline"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><button class="btn green" type="submit">Új bázis rögzítése</button></form></div></section>
  <section class="card"><div class="section-kicker">Causal Drift Engine</div><h2>Legutóbbi eltérés</h2><div class="status-list"><div class="status-row"><strong>Kritikus</strong><span>${Number(diff.counts?.critical || 0)}</span></div><div class="status-row"><strong>Magas</strong><span>${Number(diff.counts?.high || 0)}</span></div><div class="status-row"><strong>Közepes</strong><span>${Number(diff.counts?.medium || 0)}</span></div><div class="status-row"><strong>Alacsony</strong><span>${Number(diff.counts?.low || 0)}</span></div></div><p class="muted">A NEXA nemcsak azt jelzi, hogy változás történt, hanem megmutatja, mi hiányzik, mi módosult, mi új, és mi állítható vissza biztonságosan.</p></section></div>
  <section class="card section" style="margin-top:20px"><div class="section-kicker">ChronoGuard szabályok</div><h2 class="section-title">Automatikus megfigyelés</h2><form method="post" action="/owner/chronoguard/${guild.id}/save"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="module-grid"><label class="switch"><input type="checkbox" name="enabled"${settings.enabled ? ' checked' : ''}><span><strong>ChronoGuard aktív</strong><br><span class="muted">Háttérben figyeli a digitális iker eltéréseit.</span></span></label></div><div class="field-grid"><div><label>Automatikus pillanatkép óránként</label><input type="number" name="auto_snapshot_hours" min="1" max="168" value="${Number(settings.autoSnapshotHours)}"></div><div><label>Megőrzött pillanatképek</label><input type="number" name="retention" min="5" max="100" value="${Number(settings.retention)}"></div><div><label>Riasztási küszöb (1–100)</label><input type="number" name="alert_threshold" min="1" max="100" value="${Number(settings.alertThreshold)}"></div><div><label>Védett rangok</label><select name="protected_role_ids" multiple size="8">${roleOptionsMulti(guild, settings.protectedRoleIds)}</select><div class="help">Eltérésük automatikusan kritikus kockázat.</div></div><div><label>Védett csatornák</label><select name="protected_channel_ids" multiple size="8">${channelOptionsMulti(guild, settings.protectedChannelIds)}</select><div class="help">Törlésük vagy átírásuk kritikus jelzést ad.</div></div></div><div class="actions"><button class="btn green" type="submit">ChronoGuard mentése</button></div></form></section>
  <section class="card section" style="margin-top:20px"><div class="section-kicker">Shadow Recovery</div><h2 class="section-title">Biztonságos helyreállítás</h2><div class="notice warn">A NEXA először eltérést számol. A helyreállítás nem törli az új rangokat vagy csatornákat. Alapból csak a meglévő elemek módosított beállításait állítja vissza; a hiányzók újralétrehozása külön kapcsolható.</div><form method="post" action="/owner/chronoguard/${guild.id}/restore"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>Helyreállítási pillanatkép</label><select name="snapshot_id" required>${snapshotOptions}</select></div><div><label>Megerősítés</label><input name="confirmation" placeholder="CHRONOGUARD" required><div class="help">Pontosan ezt írd be: CHRONOGUARD</div></div><div><label class="switch"><input type="checkbox" name="create_missing"><span><strong>Hiányzó elemek újralétrehozása</strong><br><span class="muted">Új Discord ID-val készülnek el; a bot soha nem töröl új elemet.</span></span></label></div></div><div class="actions"><button class="btn danger" type="submit">Előnézet alapján helyreállítás</button></div></form></section>
  <section class="card section" style="margin-top:20px"><div class="section-kicker">Drift térkép</div><h2 class="section-title">Észlelt változások</h2><div style="overflow:auto"><table><thead><tr><th>Súly</th><th>Típus</th><th>Elem</th><th>Magyarázat</th><th>Helyreállítható</th></tr></thead><tbody>${changeRows}</tbody></table></div></section>
  <section class="card section" style="margin-top:20px"><div class="section-kicker">Incident Capsules</div><h2 class="section-title">Aláírt szerverpillanatképek</h2><div style="overflow:auto"><table><thead><tr><th>ID</th><th>Lenyomat</th><th>Forrás</th><th>Idő</th><th>Integritás</th><th>Művelet</th></tr></thead><tbody>${snapshotRows}</tbody></table></div></section>`;
  return layout(`ChronoGuard • ${guild.name}`, content, session, config.branding);
}

function aegisRiskLabel(level) {
  return ({ low: 'ALACSONY', medium: 'KÖZEPES', high: 'MAGAS', critical: 'KRITIKUS' })[level] || 'ISMERETLEN';
}

async function ownerAegisPage(guild, session, options = {}) {
  const config = getGuildConfig(guild.id);
  const overview = await aegisOverview(guild);
  const current = overview.current;
  const baseline = overview.baseline;
  const diff = overview.diff;
  const identities = current.identities.filter((identity) => !identity.owner).slice(0, 60);
  const identityRows = identities.length ? identities.map((identity) => `<tr><td><strong>${escapeHtml(identity.label)}</strong><br><code>${escapeHtml(identity.id)}</code>${identity.bot ? '<br><span class="badge">BOT</span>' : ''}</td><td><strong class="risk-${escapeHtml(identity.level)}">${Number(identity.score)}/100 • ${aegisRiskLabel(identity.level)}</strong></td><td>${escapeHtml(identity.permissionLabels.join(', ') || 'Nincs kiemelt jog')}</td><td>${identity.containable ? '<span class="status-ok">● Igen</span>' : '<span class="status-bad">● Nem</span>'}</td><td>${escapeHtml(identity.reasons.join(' • '))}</td></tr>`).join('') : '<tr><td colspan="5" class="status-ok">Nem található kiemelt jogosultsági kockázat.</td></tr>';
  const roleRows = current.roles.length ? current.roles.slice(0, 60).map((role) => `<tr><td><strong>${escapeHtml(role.name)}</strong><br><code>${escapeHtml(role.id)}</code></td><td>${Number(role.position)}</td><td>${escapeHtml(role.permissionLabels.join(', '))}</td><td>${role.aboveBot ? '<span class="status-bad">A NEXA fölött</span>' : '<span class="status-ok">A NEXA alatt</span>'}</td></tr>`).join('') : '<tr><td colspan="4" class="status-ok">Nincs veszélyes jogosultságú rang.</td></tr>';
  const scanRows = overview.scans.length ? overview.scans.map((scan) => `<tr><td>#${escapeHtml(scan.id)}</td><td>${Number(scan.posture_score)}/100</td><td><code>${escapeHtml(String(scan.dna_hash).slice(0, 18))}…</code>${scan.is_baseline ? '<br><span class="badge ultimate">BÁZIS</span>' : ''}</td><td>${escapeHtml(scan.source)}</td><td>${escapeHtml(new Date(scan.created_at).toLocaleString('hu-HU'))}</td></tr>`).join('') : '<tr><td colspan="5" class="muted">Még nincs elmentett AEGIS-vizsgálat.</td></tr>';
  const changedNames = [...diff.addedIdentities, ...diff.changedIdentities].slice(0, 12).map((identity) => identity.label).join(', ');
  const notices = [
    options.scanned ? '<div class="notice">✓ A teljes Permission DNA-vizsgálat elkészült.</div>' : '',
    options.baseline ? '<div class="notice">✓ Az új, jóváhagyott jogosultsági bázis rögzítve.</div>' : '',
    options.error ? `<div class="notice error">${escapeHtml(options.error)}</div>` : ''
  ].join('');
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • AEGIS PERMISSION DNA</div><h1>Jogosultsági intelligencia</h1><p class="muted">${escapeHtml(guild.name)} • Veszélyes jogok, robbanási sugár, elszigetelhetőség és kriptográfiai jogosultság-eltérés egy helyen.</p></div><div class="actions"><a class="btn secondary" href="/owner/guild/${guild.id}">← Szerver</a><a class="btn secondary" href="/tudaskozpont">Mit tud az AEGIS?</a></div></div>
  ${notices}
  <div class="grid" style="grid-template-columns:minmax(260px,.55fr) minmax(0,1.45fr)"><section class="card" style="display:grid;place-items:center"><div class="aegis-score" style="--score:${Number(current.postureScore)}%"><div><strong>${Number(current.postureScore)}</strong><span>biztonsági pont / 100</span></div></div><p class="muted" style="text-align:center">Minél magasabb, annál kisebb a jogosultsági robbanási sugár.</p></section><section class="card"><div class="section-kicker">Élő Permission DNA</div><h2>Jelenlegi jogosultsági lenyomat</h2><code class="dna-code">${escapeHtml(current.permissionDna)}</code><div class="status-list" style="margin-top:14px"><div class="status-row"><strong>Jóváhagyott bázis</strong><span>${baseline ? `#${escapeHtml(baseline.id)} • ${escapeHtml(String(baseline.dna_hash).slice(0, 18))}…` : 'Még nincs'}</span></div><div class="status-row"><strong>Eltérés a bázistól</strong><span class="${diff.changed ? 'status-bad' : 'status-ok'}">${baseline ? (diff.changed ? '● IGEN' : '● NINCS') : '○ Először rögzíts bázist'}</span></div><div class="status-row"><strong>Kockázatváltozás</strong><span>${Number(diff.riskDelta || 0) > 0 ? '+' : ''}${Number(diff.riskDelta || 0)} pont</span></div><div class="status-row"><strong>Érintett identitások</strong><span>${escapeHtml(changedNames || 'Nincs')}</span></div></div><div class="actions"><form method="post" action="/owner/aegis/${guild.id}/scan"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><button class="btn" type="submit">Teljes vizsgálat</button></form><form method="post" action="/owner/aegis/${guild.id}/baseline"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><button class="btn secondary" type="submit">Jóváhagyott bázis rögzítése</button></form></div></section></div>
  <div class="stats"><div class="stat"><div class="stat-value risk-critical">${Number(current.counts.critical)}</div><div class="stat-label">Kritikus identitás</div></div><div class="stat"><div class="stat-value risk-high">${Number(current.counts.high)}</div><div class="stat-label">Magas kockázat</div></div><div class="stat"><div class="stat-value">${Number(current.counts.uncontainable)}</div><div class="stat-label">Nem elszigetelhető</div></div><div class="stat"><div class="stat-value">${Number(current.counts.untrustedBots)}</div><div class="stat-label">Ismeretlen bot</div></div></div>
  <div class="notice warn">Az AEGIS elemző és döntéstámogató rendszer: nem vesz el automatikusan rangot, és nem tilt ki felhasználót. A tényleges védelmi reakciót a NEXA Shield / Anti-Nuke végzi a beállított szabályok szerint.</div>
  <section class="card section" style="margin-top:20px"><div class="section-kicker">Identity Blast Radius</div><h2 class="section-title">Kockázatos identitások</h2><div style="overflow:auto"><table><thead><tr><th>Tag / bot</th><th>Kockázat</th><th>Veszélyes jogok</th><th>Elszigetelhető</th><th>Magyarázat</th></tr></thead><tbody>${identityRows}</tbody></table></div></section>
  <section class="card section" style="margin-top:20px"><div class="section-kicker">Privilege topology</div><h2 class="section-title">Veszélyes rangok</h2><div style="overflow:auto"><table><thead><tr><th>Rang</th><th>Pozíció</th><th>Jogok</th><th>NEXA-hierarchia</th></tr></thead><tbody>${roleRows}</tbody></table></div></section>
  <div class="grid" style="margin-top:20px"><section class="card"><div class="section-kicker">Drift summary</div><h2>Változás a bázishoz képest</h2><div class="status-list"><div class="status-row"><strong>Új jogosult identitás</strong><span>${diff.addedIdentities.length}</span></div><div class="status-row"><strong>Módosult identitás</strong><span>${diff.changedIdentities.length}</span></div><div class="status-row"><strong>Eltűnt identitás</strong><span>${diff.removedIdentities.length}</span></div><div class="status-row"><strong>Módosult veszélyes rang</strong><span>${diff.changedRoles.length}</span></div></div></section><section class="card"><div class="section-kicker">Containment readiness</div><h2>Mit jelent az elszigetelhetőség?</h2><p class="muted">A NEXA csak olyan tag rangjait tudja módosítani, akinek legmagasabb rangja a NEXA saját rangja alatt van. A pirossal jelzett identitások ellen a bot technikailag nem tudna biztonsági intézkedést végrehajtani, ezért a Discord rangsorrendet kézzel kell javítani.</p></section></div>
  <section class="card section" style="margin-top:20px"><div class="section-kicker">AEGIS history</div><h2 class="section-title">Korábbi vizsgálatok</h2><div style="overflow:auto"><table><thead><tr><th>ID</th><th>Pont</th><th>DNA</th><th>Forrás</th><th>Idő</th></tr></thead><tbody>${scanRows}</tbody></table></div></section>`;
  return layout(`AEGIS • ${guild.name}`, content, session, config.branding);
}

async function installCustomDocumentPanel(guild, type, botUser) {
  const channel = findDocumentChannel(guild, type);
  if (!channel) throw new Error('A kiválasztott Discord-csatorna nem található vagy nem írható.');
  const footer = `NexaBot • Dokumentumpanel • ${type.key}`;
  const messages = await channel.messages.fetch({ limit: 50 });
  const existing = messages?.find((message) => message.author.id === botUser.id && message.embeds[0]?.footer?.text === footer);
  if (existing) await existing.edit(documentPanel(type, guild));
  else await channel.send(documentPanel(type, guild));
  return channel;
}

function budapestInput(value) {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(value)).reduce((output, part) => ({ ...output, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function parseBudapestInput(value) {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const wantedUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  let guess = wantedUtc;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
    const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    guess += wantedUtc - represented;
  }
  const date = new Date(guess);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function ownerShiftsPage(guild, session, options = {}) {
  const [overview, rows] = await Promise.all([
    shiftOverview(guild.id),
    listShiftRecords(guild.id, { limit: 150, userId: options.userId })
  ]);
  const records = rows.length ? rows.map((row) => {
    const member = guild.members.cache.get(row.user_id);
    const name = member?.displayName || member?.user?.username || row.user_id;
    return `<form class="record" method="post" action="/owner/shifts/${guild.id}/record/${row.id}"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div><strong>${escapeHtml(name)}</strong><div class="muted">${escapeHtml(row.user_id)} • #${escapeHtml(row.id)}</div><div class="badge ${row.ended_at ? '' : 'pro'}">${row.ended_at ? formatDuration(row.active_seconds) : 'AKTÍV'}</div></div><div><label>Kezdés • Budapest</label><input type="datetime-local" name="started_at" value="${escapeHtml(budapestInput(row.started_at))}" required></div><div><label>Befejezés • Budapest</label><input type="datetime-local" name="ended_at" value="${escapeHtml(budapestInput(row.ended_at))}"><div class="help">Üresen hagyva aktív szolgálat.</div></div><div><label>Szünet (perc)</label><input type="number" name="break_minutes" min="0" max="525600" step="1" value="${Math.floor(Number(row.break_seconds || 0)/60)}"></div><div><label>Időkorrekció (perc, +/−)</label><input type="number" name="adjustment_minutes" min="-525600" max="525600" step="1" value="0"><div class="help">+60 = hozzáad 1 órát; −60 = levon 1 órát.</div></div><div class="actions"><button class="btn green small" name="operation" value="update" type="submit">Mentés</button><button class="btn danger small" name="operation" value="delete" type="submit">Törlés</button></div></form>`;
  }).join('') : '<div class="notice warn">A szűréshez nem található szolgálati rekord.</div>';
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • Shift Operations</div><h1>Szolgálati irányítóközpont</h1><p class="muted">${escapeHtml(guild.name)} • Aktív és lezárt szolgálatok szerkesztése, törlése és nullázása.</p></div><a class="btn secondary" href="/owner/guild/${guild.id}">← Szerver</a></div>
  ${options.saved ? '<div class="notice">✓ A szolgálati adat módosítása rögzítve és auditálva.</div>' : ''}
  <div class="stats"><div class="stat"><div class="stat-value">${overview.active}</div><div class="stat-label">Aktív szolgálat</div></div><div class="stat"><div class="stat-value">${overview.completed}</div><div class="stat-label">Lezárt műszak</div></div><div class="stat"><div class="stat-value">${overview.members}</div><div class="stat-label">Érintett tag</div></div><div class="stat"><div class="stat-value">${formatDuration(overview.seconds)}</div><div class="stat-label">Összes aktív idő</div></div></div>
  <section class="card section"><div class="section-kicker">Keresés és veszélyes műveletek</div><h2 class="section-title">Tulajdonosi kezelés</h2><div class="owner-tools"><form method="get" action="/owner/shifts/${guild.id}"><label>Tag Discord ID szerinti szűrése</label><input type="text" name="user" inputmode="numeric" maxlength="22" value="${escapeHtml(options.userId || '')}" placeholder="123456789012345678"><div class="actions"><button class="btn" type="submit">Szűrés</button><a class="btn secondary" href="/owner/shifts/${guild.id}">Összes</a></div></form><form method="post" action="/owner/shifts/${guild.id}/reset-user"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><label>Egy tag teljes nullázása</label><input type="text" name="user_id" inputmode="numeric" maxlength="22" placeholder="Discord felhasználói ID" required><label>Megerősítés</label><input type="text" name="confirmation" placeholder="Írd be: RESET" required><button class="btn danger" type="submit">Tag szolgálatának nullázása</button></form><form method="post" action="/owner/shifts/${guild.id}/reset-all"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><label>Teljes szerver nullázása</label><p class="muted">Minden aktív és korábbi szolgálati rekord végleg törlődik.</p><input type="text" name="confirmation" placeholder="Írd be: TELJES RESET" required><button class="btn danger" type="submit">Minden szolgálat nullázása</button></form></div></section>
  <section class="section" style="margin-top:24px"><div class="page-head"><div><div class="section-kicker">Legfeljebb 150 rekord</div><h2>Szolgálati rekordok</h2></div></div><div class="record-list">${records}</div></section>`;
  return layout(`Szolgálatkezelés • ${guild.name}`, content, session, getGuildConfig(guild.id).branding);
}

async function ownerErlcPage(guild, session, options = {}) {
  const integration = await getErlcIntegration(guild.id);
  let live = null;
  let apiError = null;
  if (integration.configured && integration.enabled) {
    try {
      live = (await fetchErlcServer(guild.id, { Players: true, Staff: true, Queue: true })).data;
    } catch (error) { apiError = error.message; }
  }
  const players = Array.isArray(live?.Players) ? live.Players : [];
  const playerRows = players.slice(0, 75).map((player) => {
    const [name, id] = String(player.Player || '').split(':');
    return `<tr><td>${escapeHtml(name || 'Ismeretlen')}</td><td>${escapeHtml(id || '—')}</td><td>${escapeHtml(player.Team || '—')}</td><td>${escapeHtml(player.Callsign || '—')}</td><td>${escapeHtml(player.Permission || 'Normal')}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="muted">Nincs online játékos vagy az API nem elérhető.</td></tr>';
  const staff = live?.Staff || {};
  const staffCount = Object.values(staff).reduce((sum, group) => sum + Object.keys(group || {}).length, 0);
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • ER:LC Bridge</div><h1>ER:LC integráció</h1><p class="muted">${escapeHtml(guild.name)} • Privát szerver állapot, játékosok, staff és owneres parancsvezérlés.</p></div><a class="btn secondary" href="/owner/guild/${guild.id}">← Szerver</a></div>
  ${options.saved ? '<div class="notice">✓ Az ER:LC kulcs ellenőrizve, titkosítva és elmentve.</div>' : ''}${options.commandSent ? '<div class="notice">✓ Az ER:LC parancsot az API elfogadta.</div>' : ''}${apiError ? `<div class="notice error">⚠️ ER:LC API: ${escapeHtml(apiError)}</div>` : ''}
  <div class="stats"><div class="stat"><div class="stat-value">${live ? Number(live.CurrentPlayers || 0) : '—'}</div><div class="stat-label">Online játékos</div></div><div class="stat"><div class="stat-value">${live ? Number(live.MaxPlayers || 0) : '—'}</div><div class="stat-label">Férőhely</div></div><div class="stat"><div class="stat-value">${live ? (Array.isArray(live.Queue) ? live.Queue.length : 0) : '—'}</div><div class="stat-label">Várólista</div></div><div class="stat"><div class="stat-value">${live ? staffCount : '—'}</div><div class="stat-label">ER:LC staff</div></div></div>
  <div class="grid"><section class="card"><div class="section-kicker">Titkos kapcsolat</div><h2>API-kulcs</h2><div class="status-list"><div class="status-row"><strong>Állapot</strong><span class="${integration.enabled ? 'status-ok' : 'muted'}">${integration.configured ? (integration.enabled ? '● Bekapcsolva' : '○ Kikapcsolva') : '○ Nincs beállítva'}</span></div><div class="status-row"><strong>Forrás</strong><span>${escapeHtml(integration.source || '—')}</span></div><div class="status-row"><strong>Kulcs</strong><span>${escapeHtml(integration.keyMask)}</span></div><div class="status-row"><strong>ER:LC szerver</strong><span>${escapeHtml(live?.Name || integration.serverName || '—')}</span></div><div class="status-row"><strong>Join Key</strong><span>${escapeHtml(live?.JoinKey || integration.joinKey || '—')}</span></div></div></section><section class="card"><div class="section-kicker">Kulcs cseréje</div><h2>Biztonságos beállítás</h2><form method="post" action="/owner/erlc/${guild.id}/save"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><label>ER:LC Server Key</label><input type="password" name="server_key" minlength="10" maxlength="500" autocomplete="new-password" placeholder="A kulcs értéke nem lesz többé megjelenítve" required><p class="help">Mentés előtt a NEXA élő API-hívással ellenőrzi, majd AES-256-GCM titkosítással tárolja. A GitHubba nem kerül.</p><button class="btn green" type="submit">Kapcsolat tesztelése és mentése</button></form>${integration.source === 'database' ? `<div class="actions"><form method="post" action="/owner/erlc/${guild.id}/toggle"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="enabled" value="${integration.enabled ? '0' : '1'}"><button class="btn secondary" type="submit">${integration.enabled ? 'Ideiglenes kikapcsolás' : 'Bekapcsolás'}</button></form><form method="post" action="/owner/erlc/${guild.id}/delete"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="text" name="confirmation" placeholder="Írd be: ERLC TÖRLÉS" required><button class="btn danger" type="submit">Kulcs törlése</button></form></div>` : ''}</section></div>
  <section class="card section" style="margin-top:18px"><div class="section-kicker">Virtuális szerverkezelés</div><h2 class="section-title">Owner parancskonzol</h2><form method="post" action="/owner/erlc/${guild.id}/command"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>ER:LC parancs</label><input type="text" name="command" maxlength="200" placeholder=":h Szolgálati közlemény" required><div class="help">Csak egy soros, „:” jellel kezdődő parancs küldhető.</div></div><div><label>Megerősítés</label><input type="text" name="confirmation" placeholder="Írd be: KÜLDÉS" required></div></div><button class="btn" type="submit">Parancs elküldése az ER:LC szerverre</button></form></section>
  <section class="card section" style="margin-top:18px"><div class="section-kicker">Élő szerverlista</div><h2 class="section-title">Játékosok</h2><div style="overflow:auto"><table><thead><tr><th>Név</th><th>Roblox ID</th><th>Csapat</th><th>Hívójel</th><th>Jogosultság</th></tr></thead><tbody>${playerRows}</tbody></table></div></section>`;
  return layout(`ER:LC • ${guild.name}`, content, session, getGuildConfig(guild.id).branding);
}

async function dashboardList(client, session, filters = new URLSearchParams()) {
  const hu = session.language === 'hu';
  const label = (english, hungarian) => hu ? hungarian : english;
  const query = String(filters.get('q') || '').trim().slice(0, 100);
  const search = query.toLocaleLowerCase();
  const guilds = (await manageableGuilds(client, session)).filter(({ oauthGuild }) =>
    oauthGuild.name.toLocaleLowerCase().includes(search) || oauthGuild.id.includes(search));
  const openLabel = label('Open server', 'Szerver megnyitása');
  const coverColors = ['violet', 'blue', 'cyan', 'rose', 'amber'];
  const cards = guilds.map(({ oauthGuild, botGuild }) => {
    const plan = getGuildPlan(oauthGuild.id);
    const coverColor = coverColors[Number(oauthGuild.id.slice(-5)) % coverColors.length];
    const banner = botGuild.bannerURL?.({ size: 512 });
    const name = escapeHtml(oauthGuild.name);
    return `<article class="nexa-picker-card cover-${coverColor}">
      <div class="nexa-picker-cover" aria-hidden="true">${banner ? `<img class="nexa-picker-banner" alt="" src="${escapeHtml(banner)}" loading="lazy" decoding="async">` : ''}</div>
      <div class="nexa-picker-emblem" aria-hidden="true">${guildIcon(oauthGuild)}</div>
      <div class="nexa-picker-details">
        <h2 title="${name}">${name}</h2>
        <span class="nexa-picker-plan">${planName(plan)}</span>
      </div>
      <a class="nexa-picker-link" href="/dashboard/guild/${escapeHtml(oauthGuild.id)}/control" aria-label="${openLabel}: ${name}">${label('Open', 'Megnyitás')}</a>
    </article>`;
  }).join('');
  const title = label('Your servers', 'Szervereim');
  const searchLabel = label('Server name or ID', 'Szervernév vagy azonosító');
  return layout(title, `<style>
.nexa-picker{max-width:1080px;margin:0 auto}
.nexa-picker-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:0 0 22px}
.nexa-picker h1{font-size:clamp(27px,3vw,39px);line-height:1.12;letter-spacing:-.043em;margin:0}
.nexa-picker-search{display:flex;align-items:center;gap:7px;flex:0 1 340px;min-width:0;margin:0}
.nexa-picker-search input{flex:1 1 0;min-width:0}
.nexa-picker-search button{flex:none}
.nexa-picker-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px}
.nexa-picker-card{
  --cover-light:#9b8cff;--cover-mid:#4540a2;--cover-deep:#26264f;
  --picker-panel:#10182c;--picker-line:#2a3856;--picker-text:#f2f4ff;--picker-muted:#afbbd6;--picker-action:#edeaff;
  display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:66px auto;align-items:center;
  position:relative;min-width:0;max-width:356px;overflow:hidden;border:1px solid var(--picker-line);
  border-radius:14px;background:var(--picker-panel);box-shadow:0 5px 16px #03081733;color:var(--picker-text)
}
.nexa-picker-card.cover-blue{--cover-light:#84aaff;--cover-mid:#285ba6;--cover-deep:#253760}
.nexa-picker-card.cover-cyan{--cover-light:#89daef;--cover-mid:#227089;--cover-deep:#203f61}
.nexa-picker-card.cover-rose{--cover-light:#e4a6ce;--cover-mid:#a04e79;--cover-deep:#3e294d}
.nexa-picker-card.cover-amber{--cover-light:#ecc384;--cover-mid:#986447;--cover-deep:#45354c}
.nexa-picker-cover{
  position:relative;isolation:isolate;grid-column:1/-1;align-self:stretch;overflow:hidden;
  border-bottom:1px solid color-mix(in srgb,var(--cover-light) 35%,transparent);
  background:radial-gradient(ellipse at 18% 0%,var(--cover-light),transparent 52%),
    radial-gradient(ellipse at 84% 112%,var(--cover-mid),transparent 62%),linear-gradient(115deg,var(--cover-mid),var(--cover-deep) 82%)
}
.nexa-picker-cover::after{
  content:"";position:absolute;inset:0;pointer-events:none;opacity:.62;
  background:linear-gradient(123deg,transparent 58%,#ffffff24 58.2%,transparent 58.8%,transparent 66%,#ffffff28 66.15%,transparent 66.6%),
    repeating-radial-gradient(ellipse at 93% -60%,transparent 0 18px,#d1e2ff29 19px 20px,transparent 21px 31px)
}
.nexa-picker-banner{display:block;width:100%;height:100%;object-fit:cover;opacity:.48;filter:grayscale(1)}
.nexa-picker-emblem{
  position:absolute;z-index:1;top:17px;left:13px;display:grid;place-items:center;
  width:47px;height:47px;border:2px solid #e6edffcc;border-radius:15px;
  background:linear-gradient(140deg,#e1e9ff,#a7b5ee);box-shadow:0 5px 16px #080b24a1;overflow:hidden
}
.nexa-picker-emblem img,.nexa-picker-emblem .server-icon{width:100%;height:100%;border:0;border-radius:0;object-fit:cover}
.nexa-picker-emblem .server-icon{
  display:grid;place-items:center;background:linear-gradient(145deg,#ffffffb8,transparent),var(--cover-light)!important;
  color:#182847!important;font-size:15px;font-weight:850;letter-spacing:.025em
}
.nexa-picker-details{min-width:0;padding:11px 6px 11px 13px}
.nexa-picker .nexa-picker-details h2{
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;
  color:var(--picker-text);margin:0 0 4px;font-size:15px!important;font-weight:750;line-height:1.18
}
.nexa-picker-plan{display:block;color:var(--picker-muted);font-size:11px;font-weight:650;line-height:1.25}
.nexa-picker-link{
  justify-self:end;display:inline-flex;align-items:center;gap:5px;margin:0 11px 0 4px;padding:0 8px;min-height:36px;
  border:1px solid #4f5286;border-radius:8px;background:#262b50;font-size:12px;font-weight:700;
  text-decoration:none;white-space:nowrap
}
html body.nexa-v153.page-server-picker .nexa-picker-link{color:var(--picker-action)!important}
.nexa-picker-link::after{content:"";width:6px;height:6px;margin:0 2px;border-top:1.5px solid;border-right:1.5px solid;transform:rotate(45deg)}
.nexa-picker-link:is(:hover,:focus-visible){background:#3d4072;border-color:#aaa4f7}
.nexa-picker-link:focus-visible{outline:2px solid #c1bdff;outline-offset:2px}
html[data-n5-theme=light] .nexa-picker-card{--picker-panel:#f9faff;--picker-line:#d4daf0;--picker-text:#1e2544;--picker-muted:#4f5c80;--picker-action:#333d80}
html[data-n5-theme=light] .nexa-picker-link{background:#e8e7ff;border-color:#b4b8e4}
@media(min-width:761px) and (max-width:1100px){.nexa-picker-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){
  .nexa-picker{max-width:480px}
  .nexa-picker-head{flex-wrap:wrap;gap:11px;margin-bottom:15px}
  .nexa-picker-search{flex:1 1 100%;max-width:100%}
  .nexa-picker-grid{grid-template-columns:minmax(0,1fr);gap:10px}
  .nexa-picker-card{max-width:100%;grid-template-rows:60px auto}
  .nexa-picker-emblem{top:12px;width:44px;height:44px}
  .nexa-picker-link{min-height:44px}
}
@media(prefers-reduced-motion:no-preference){
  .nexa-picker-card,.nexa-picker-link{transition:border-color .16s ease,background-color .16s ease,box-shadow .16s ease}
  .nexa-picker-card:is(:hover,:focus-within){border-color:color-mix(in srgb,var(--cover-light) 52%,var(--picker-line));box-shadow:0 8px 20px #03081755}
}
</style>
<section class="nexa-picker" aria-labelledby="nexa-picker-title">
  <header class="nexa-picker-head">
    <h1 id="nexa-picker-title">${title}</h1>
    <form class="nexa-picker-search" action="/dashboard">
      <input type="search" name="q" maxlength="100" value="${escapeHtml(query)}" aria-label="${searchLabel}" placeholder="${searchLabel}">
      <button class="btn secondary" type="submit">${label('Search', 'Keresés')}</button>
    </form>
  </header>
  ${cards ? `<div class="nexa-picker-grid">${cards}</div>` : `<p class="muted">${query ? label('No matching servers.', 'Nincs találat.') : label('You have no manageable servers yet.', 'Még nincs kezelhető szervered.')}</p>${query ? '<a href="/dashboard">'+label('Clear search', 'Keresés törlése')+'</a>' : `<a class="btn primary" href="${escapeHtml(inviteUrl())}">${label('Invite NEXA', 'NEXA meghívása')}</a>`}`}
</section>`, session, null, null, 'server-picker');
}

async function profilePage(client, session) {
  const en = (session?.language || 'en') !== 'hu';
  const user = session.user;
  const guilds = await manageableGuilds(client, session);
  const avatar = user.avatar
    ? `<img class="profile-avatar-large" alt="" src="https://cdn.discordapp.com/avatars/${escapeHtml(user.id)}/${escapeHtml(user.avatar)}.png?size=256">`
    : `<div class="profile-avatar-large">${escapeHtml(String(user.global_name || user.username || 'N').slice(0, 1).toUpperCase())}</div>`;
  const access = isBotOwner(user.id)
    ? (en ? 'Primary bot owner' : 'Elsődleges bottulajdonos')
    : isOwnerUser(user.id)
      ? (en ? 'Authorized Owner operator' : 'Engedélyezett Owner-kezelő')
      : (en ? 'Server manager' : 'Szerverkezelő');
  const serverRows = guilds.length
    ? guilds.slice(0, 12).map(({ oauthGuild, botGuild }) => `<a class="language-card" href="/dashboard/guild/${escapeHtml(botGuild.id)}/control">${guildIcon(oauthGuild)}<div><b>${escapeHtml(oauthGuild.name)}</b><span>${Number(botGuild.memberCount || 0).toLocaleString(en ? 'en-GB' : 'hu-HU')} ${en ? 'members' : 'tag'} · ${planName(getGuildPlan(botGuild.id))}</span></div></a>`).join('')
    : `<div class="notice warn">${en ? 'No manageable NEXA server is connected to this account yet.' : 'Ehhez a fiókhoz még nem tartozik kezelhető NEXA-szerver.'}</div>`;
  const content = `<section class="card profile-hero">${avatar}<div class="profile-identity"><div class="section-kicker">NEXA IDENTITY CENTER</div><h1>${escapeHtml(user.global_name || user.username)}</h1><div class="muted">@${escapeHtml(user.username)}</div><code>${escapeHtml(user.id)}</code></div><span class="badge ${isOwnerUser(user.id) ? 'ultimate' : 'pro'}">${escapeHtml(access)}</span></section>
  <div class="stats"><div class="stat"><div class="stat-value">${guilds.length}</div><div class="stat-label">${en ? 'Managed servers' : 'Kezelt szerverek'}</div></div><div class="stat"><div class="stat-value">${isOwnerUser(user.id) ? 'OWNER' : 'ADMIN'}</div><div class="stat-label">${en ? 'Access tier' : 'Hozzáférés'}</div></div><div class="stat"><div class="stat-value">${en ? 'EN' : 'HU'}</div><div class="stat-label">${en ? 'Interface language' : 'Felület nyelve'}</div></div><div class="stat"><div class="stat-value">SECURE</div><div class="stat-label">Discord OAuth2</div></div></div>
  <div class="grid"><section class="card section"><div class="section-kicker">${en ? 'LANGUAGE' : 'NYELV'}</div><h2>${en ? 'Choose your dashboard language' : 'Válaszd ki a dashboard nyelvét'}</h2><p class="muted">${en ? 'Your choice is saved in a secure browser cookie and remains active after signing in again.' : 'A választást biztonságos böngészősüti menti, ezért az újabb belépés után is megmarad.'}</p><div class="language-grid"><a class="language-card${en ? ' active' : ''}" href="/language?lang=en&return=%2Fprofile"><strong>🇬🇧</strong><div><b>English</b><span>${en ? 'Current language' : 'Angol felület'}</span></div></a><a class="language-card${en ? '' : ' active'}" href="/language?lang=hu&return=%2Fprofile"><strong>🇭🇺</strong><div><b>Magyar</b><span>${en ? 'Hungarian interface' : 'Jelenlegi nyelv'}</span></div></a></div></section><section class="card section"><div class="section-kicker">${en ? 'ACCOUNT SECURITY' : 'FIÓKBIZTONSÁG'}</div><h2>${en ? 'Protected Discord session' : 'Védett Discord-munkamenet'}</h2><div class="status-list"><div class="status-row"><strong>Discord OAuth2</strong><span class="status-ok">✓ ${en ? 'Authenticated' : 'Hitelesítve'}</span></div><div class="status-row"><strong>CSRF</strong><span class="status-ok">✓ ${en ? 'Protected forms' : 'Védett űrlapok'}</span></div><div class="status-row"><strong>Owner Center</strong><span class="${isOwnerUser(user.id) ? 'status-ok' : 'muted'}">${isOwnerUser(user.id) ? `✓ ${en ? 'Authorized' : 'Engedélyezve'}` : `— ${en ? 'No owner access' : 'Nincs owner-hozzáférés'}`}</span></div></div></section></div>
  <section class="card section" style="margin-top:16px"><div class="section-kicker">${en ? 'SERVER ACCESS' : 'SZERVERHOZZÁFÉRÉS'}</div><h2>${en ? 'Servers you can manage' : 'Általad kezelhető szerverek'}</h2><div class="language-grid">${serverRows}</div></section>`;
  return layout(en ? 'Profile' : 'Profil', content, session, null, en ? 'en' : 'hu', 'profile');
}

function option(value, label, selected) {
  return `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function channelSectionPosition(channel) {
  return Number(channel?.rawPosition ?? channel?.position ?? 0);
}

function orderedChannelSections(guild, predicate) {
  const allChannels = [...guild.channels.cache.values()];
  const categories = new Map(allChannels
    .filter((channel) => channel.type === ChannelType.GuildCategory)
    .map((channel) => [channel.id, channel]));
  const grouped = new Map();
  const ungrouped = [];

  for (const channel of allChannels.filter(predicate)) {
    const parentId = channel.parentId || channel.parent?.id || null;
    if (parentId && categories.has(parentId)) {
      if (!grouped.has(parentId)) grouped.set(parentId, []);
      grouped.get(parentId).push(channel);
    } else {
      ungrouped.push(channel);
    }
  }

  const sections = ungrouped.map((channel) => ({
    position: channelSectionPosition(channel),
    category: false,
    channels: [channel]
  }));
  for (const [categoryId, channels] of grouped) {
    const category = categories.get(categoryId);
    channels.sort((a, b) => channelSectionPosition(a) - channelSectionPosition(b) || a.name.localeCompare(b.name, 'hu'));
    sections.push({ position: channelSectionPosition(category), category: true, name: category.name, channels });
  }

  return sections.sort((a, b) => a.position - b.position || Number(b.category) - Number(a.category) || String(a.name || a.channels[0]?.name || '').localeCompare(String(b.name || b.channels[0]?.name || ''), 'hu'));
}

function renderChannelSections(guild, selected, predicate, prefix = '# ') {
  return orderedChannelSections(guild, predicate).map((section) => {
    const options = section.channels.map((channel) => option(channel.id, prefix + channel.name, selected)).join('');
    return section.category ? '<optgroup label="' + escapeHtml(section.name) + '">' + options + '</optgroup>' : options;
  }).join('');
}

function channelOptions(guild, selected, categoriesOnly = false) {
  if (categoriesOnly) {
    const categories = [...guild.channels.cache.values()]
      .filter((channel) => channel.type === ChannelType.GuildCategory)
      .sort((a, b) => channelSectionPosition(a) - channelSectionPosition(b) || a.name.localeCompare(b.name, 'hu'));
    return option('', 'Nincs kiválasztva', selected) + categories.map((channel) => option(channel.id, channel.name, selected)).join('');
  }
  const textChannels = (channel) => channel.isTextBased?.() && !channel.isThread?.();
  return option('', 'Nincs kiválasztva', selected) + renderChannelSections(guild, selected, textChannels);
}

function roleOptions(guild, selected, emptyLabel = 'Nincs kiválasztva') {
  const roles = [...guild.roles.cache.values()]
    .filter((role) => role.id !== guild.id && !role.managed)
    .sort((a, b) => b.position - a.position);
  return option('', emptyLabel, selected) + roles.map((role) => option(role.id, role.name, selected)).join('');
}

function roleOptionsMulti(guild, selected = []) {
  const selectedIds = new Set(selected);
  return [...guild.roles.cache.values()]
    .filter((role) => role.id !== guild.id && !role.managed)
    .sort((a, b) => b.position - a.position)
    .map((role) => `<option value="${escapeHtml(role.id)}"${selectedIds.has(role.id) ? ' selected' : ''}>${escapeHtml(role.name)}</option>`)
    .join('');
}

function roleCheckboxes(guild, name, selected = []) {
  const selectedIds = new Set(selected);
  const roles = [...guild.roles.cache.values()]
    .filter((role) => role.id !== guild.id && !role.managed)
    .sort((a, b) => b.position - a.position);
  if (!roles.length) return '<div class="help">Nincs beállítható rang ezen a szerveren.</div>';
  return `<div style="display:flex;flex-direction:column;gap:6px;max-height:240px;overflow:auto;padding:8px;border:1px solid var(--line);border-radius:10px">${roles.map((role) => `<label style="display:flex;align-items:center;gap:10px;padding:7px 9px;border-radius:7px;background:var(--surface-2,#151b24);cursor:pointer"><input type="checkbox" name="${escapeHtml(name)}" value="${escapeHtml(role.id)}"${selectedIds.has(role.id) ? ' checked' : ''}><span>${escapeHtml(role.name)}</span></label>`).join('')}</div>`;
}

function channelOptionsMulti(guild, selected = []) {
  const selectedIds = new Set(selected);
  const textChannels = (channel) => channel.isTextBased?.() && !channel.isThread?.();
  return orderedChannelSections(guild, textChannels).map((section) => {
    const options = section.channels.map((channel) => '<option value="' + escapeHtml(channel.id) + '"' + (selectedIds.has(channel.id) ? ' selected' : '') + '># ' + escapeHtml(channel.name) + '</option>').join('');
    return section.category ? '<optgroup label="' + escapeHtml(section.name) + '">' + options + '</optgroup>' : options;
  }).join('');
}

function voiceChannelOptions(guild, selected) {
  const voiceChannels = (channel) => channel.type === ChannelType.GuildVoice;
  return option('', 'Nincs kiválasztva', selected) + renderChannelSections(guild, selected, voiceChannels, '🔊 ');
}

function check(name, label, checked, help = '') {
  return `<label class="switch"><input type="checkbox" name="${escapeHtml(name)}"${checked ? ' checked' : ''}><span>${escapeHtml(label)}${help ? `<div class="help">${escapeHtml(help)}</div>` : ''}</span></label>`;
}

function planName(plan) {
  return ({ free: 'FREE', pro: 'PRO', ultimate: 'ULTIMATE', premium: 'ULTIMATE' })[plan] || 'FREE';
}

function moduleCheck(guildId, key, name, label, checked, help = '') {
  const allowed = planAllowsModule(guildId, key);
  const minimum = MODULE_MINIMUM_PLAN[key] || 'free';
  if (allowed) return check(name, label, checked, help).replace('<label class="switch"', `<label class="switch" data-module="${escapeHtml(key)}"`).replace('<span>', `<span><small class="module-state ${checked ? 'is-active' : 'is-inactive'}" data-module-state>${checked ? 'Aktív' : 'Inaktív'}</small>`);
  return `<label class="switch locked" data-module="${escapeHtml(key)}"><input type="checkbox" disabled><span><small class="module-state is-locked">🔒 ${planName(minimum)} csomag szükséges</small>${escapeHtml(label)} <b class="plan-tag">${planName(minimum)}</b><div class="help">${escapeHtml(help || 'Ez a funkció ehhez a csomaghoz nem érhető el.')}</div></span></label>`;
}

function featureCheck(guildId, requiredPlan, name, label, checked, help = '') {
  if (planAllows(guildId, requiredPlan)) return check(name, label, checked, help);
  return `<label class="switch locked"><input type="checkbox" disabled><span><small class="module-state is-locked">🔒 ${planName(requiredPlan)} csomag szükséges</small>${escapeHtml(label)} <b class="plan-tag">${planName(requiredPlan)}</b><div class="help">${escapeHtml(help || 'Ez a funkció ehhez a csomaghoz nem érhető el.')}</div></span></label>`;
}

function selectField(name, label, options, help = '') {
  return `<div data-field="${escapeHtml(name)}"><label for="${escapeHtml(name)}">${escapeHtml(label)}</label><select id="${escapeHtml(name)}" name="${escapeHtml(name)}">${options}</select>${help ? `<div class="help">${escapeHtml(help)}</div>` : ''}</div>`;
}

const CONTROL_CENTER_ENGLISH = Object.freeze([
  ["Minden szerverbeállítás egyetlen átlátható kezelőfelületen.", "Every server setting in one clear control center."],
  ["Az adatbázis még nincs beállítva, ezért az AI-memória, XP, emlékeztetők és szolgálati statisztika újraindításkor elveszhet.", "The database is not configured yet, so AI memory, XP, reminders and shift statistics may be lost after a restart."],
  ["Owner RP aktív ezen a szerveren.", "Owner RP is active on this server."],
  ["Discordon a /telepites paranccsal a teljes alap RP-rendszer, a /dokumentum-panelek paranccsal pedig kizárólag a meglévő csatornák dokumentumpaneljei telepíthetők.", "Use /telepites for the base RP system and /dokumentum-panelek to publish document panels only in existing channels."],
  ["A panelek és a Discord-válaszok a kiválasztott nyelven jelennek meg.", "Panels and Discord responses use the selected language."],
  ["Mentés után az adott szerveren frissülnek a slash parancsnevek.", "After saving, slash command names are refreshed for this server."],
  ["Automatikus • a Discord nyelve alapján", "Automatic • based on each user's Discord language"],
  ["Csak Owner által engedélyezett felhasználók használhatják.", "Only users approved by the bot owner may use it."],
  ["Spam-, link- és tartalomvédelem. Anti-Nuke és raid csak Ultimate csomagban.", "Spam, link and content protection. Anti-Nuke and raid protection require Ultimate."],
  ["Case ID és tagválasztós moderációs panel.", "Case IDs and a member-picker moderation panel."],
  ["Egy kattintással adja az ellenőrzött tag rangot.", "Assigns the verified member role with one click."],
  ["A legtöbb csillagot kapott üzenetek automatikus kiemelése.", "Automatically highlights the most-starred messages."],
  ["Adatbázisos személyes emlékeztetők.", "Persistent personal reminders."],
  ["Privát ügycsatorna és staff-kezelés.", "Private case channel, staff controls and HTML transcript."],
  ["Itt egy helyen állítható a teljes általános ticket-rendszer.", "Configure the complete general ticket system here."],
  ["ettől elkülönül, és kizárólag a", "is isolated from it and works only on the"],
  ["azonosítójú Support szerveren működik.", "Support server."],
  ["Csak a bejelölt típusok jelennek meg a szerver ügyintézési paneljén.", "Only selected types appear on the server's ticket panel."],
  ["Ezek a feliratok jelennek meg a tagoknak a ticketpanelen. Például a „Segítségkérés” átírható „Technikai segítségre”.", "You can rename each type per server, for example Support, Application question, Report or Faction application."],
  ["Mentés után a bot frissíti vagy létrehozza a panelt a kiválasztott csatornában.", "After saving, the bot creates or updates the panel in the selected channel."],
  ["Ide kerül a szerver saját Ügyintézési központ panelje.", "The server's own ticket panel is posted here."],
  ["A privát ticketcsatornákat ebben a Discord-kategóriában hozza létre.", "Private ticket channels are created in this Discord category."],
  ["Ez a rang látja és kezelheti a ticketeket, valamint a moderációt.", "This role can view and manage tickets and moderation."],
  ["A tulajdonos és adminok mellett ez az egy rang léphet be.", "Alongside the owner and admins, this selected role can access the dashboard."],
  ["Ez a rang használhatja a Shift Management panelt.", "This role may use the Shift Management panel."],
  ["A tag ezt kapja az ellenőrzőgomb megnyomásakor.", "Members receive this role after verification."],
  ["Ha nincs kiválasztva, az aktuális csatornába ír.", "If not selected, the bot posts in the current channel."],
  ["Ide kerül az egykattintásos ellenőrzőpanel.", "The one-click verification panel is posted here."],
  ["A legtöbb csillagot kapott üzenetek kiemelt csatornája.", "Destination for the most-starred messages."],
  ["A szünet nem számít bele az aktív szolgálatba.", "Break time is excluded from active duty time."],
  ["A saját profilban és a szolgálati rendszerben látható.", "Shown in member profiles and the shift system."],
  ["A szolgálat a Discord fő vezérlőpaneljéről, gombokkal kezelhető.", "Shifts are controlled with buttons from the main Discord panel."],
  ["Csak Staff adhat hozzá szerverinformációt.", "Only staff can add server knowledge."],
  ["A tag külön engedélye nélkül semmit nem tárol róla.", "Nothing personal is stored without the member's consent."],
  ["Titkos kulcsot ide se írj. Az OPENAI_API_KEY csak a Render Environmentbe kerülhet.", "Never enter secrets here. OPENAI_API_KEY must only be stored in Render Environment."],
  ["A teljes védelem gyanús eseménynél azonnal zárol, megőrzi a csatornák eredeti jogosultságait, és Admin/Vezetőség döntését kéri a biztonsági naplóban.", "On suspicious activity, protection locks the server immediately, preserves original channel permissions and requests an Admin/Management decision in the security log."],
  ["A közepes mód normál közösségi szerverhez ajánlott.", "Medium sensitivity is recommended for normal community servers."],
  ["Ide kerül az azonnali riasztás és a három vezetői döntési gomb. Például: minden-log", "Immediate alerts and management decision buttons are posted here."],
  ["Adaptív észlelés normál és friss fiókokra.", "Adaptive detection for normal and fresh accounts."],
  ["Jogosulatlan műveletnél már az első esemény lezárást indít.", "The first unauthorized action triggers lockdown."],
  ["A bot nem választ automatikusan a kirúgás és kitiltás között. A szerver a döntésig lezárva marad; téves riasztásnál pontosan visszaállítja az eredeti csatornajogosultságokat.", "The bot does not choose between kick and ban automatically. The server remains locked until a decision; false alarms restore the original channel permissions."],
  ["Minden új botot azonnal kirúg a NEXA, ha az ID-je nincs ezen a listán — akkor is, ha ismert vagy biztonságos botnak tűnik. A bot ID-jét még a meghívás előtt add hozzá. A Discord ranglistában a NEXA Bot rangja legyen minden más bot rangja fölött, különben a Discord nem engedi kirúgni a támadó botot.", "NEXA immediately removes every newly added bot whose ID is not listed here, even if it appears trusted. Add its ID before inviting it and keep the NEXA role above all other bot roles."],
  ["Bot nyelve ezen a szerveren", "Bot language on this server"],
  ["/ parancsok nyelve", "/ command language"],
  ["Mindig magyar", "Always Hungarian"],
  ["Alaprendszer", "Core system"],
  ["Modulmátrix", "Module matrix"],
  ["Automod és védelem", "Automod and protection"],
  ["Moderáció", "Moderation"],
  ["Részletes naplózás", "Detailed logging"],
  ["XP és szintrendszer", "XP and levels"],
  ["Közösségi extrák", "Community tools"],
  ["Ötletek, szavazás és bejelentés.", "Suggestions, polls and announcements."],
  ["Szolgálat, szünet, statisztika és napló.", "Duty time, breaks, statistics and logs."],
  ["Nexa AI és memória", "NEXA AI and memory"],
  ["Ideiglenes hangcsatornák", "Temporary voice channels"],
  ["Gombos tagellenőrzés", "Button verification"],
  ["Emlékeztetők", "Reminders"],
  ["Custom Command kezelő", "Custom Command manager"],
  ["Eseményfigyelés", "Event monitoring"],
  ["Külön kapcsolható logok", "Individually configurable logs"],
  ["Üzenettörlés", "Message deletion"],
  ["Üzenetszerkesztés", "Message editing"],
  ["Belépés", "Member join"],
  ["Kilépés", "Member leave"],
  ["Rangváltozás", "Role changes"],
  ["Csatornaváltozás", "Channel changes"],
  ["Voice belépés", "Voice join"],
  ["Voice kilépés", "Voice leave"],
  ["Becenév", "Nickname changes"],
  ["Meghívók", "Invites"],
  ["Külön Ticket Center", "Dedicated Ticket Center"],
  ["Bekapcsolva", "Enabled"],
  ["Kikapcsolva", "Disabled"],
  ["Panelcsatorna", "Panel channel"],
  ["Ticket-kategória", "Ticket category"],
  ["Ügyintéző rang", "Staff role"],
  ["Kiválasztva", "Selected"],
  ["Nincs beállítva", "Not configured"],
  ["Rendszer és útvonalak", "System and routing"],
  ["Általános ticket-rendszer", "General ticket system"],
  ["Ticketpanel csatornája", "Ticket panel channel"],
  ["Létrehozott ticketek kategóriája", "Ticket category"],
  ["Ügyintéző / Staff rang", "Support / Staff role"],
  ["Engedélyezett ticket-típusok", "Enabled ticket types"],
  ["Segítségkérés", "Support request"],
  ["TGF / jelentkezési kérdés", "Application question"],
  ["Tag vagy probléma bejelentése", "Member or issue report"],
  ["Vásárlás vagy számlázás", "Purchase or billing"],
  ["Partnerség és együttműködés", "Partnership"],
  ["Egyéb ügy", "Other request"],
  ["Saját elnevezések", "Custom labels"],
  ["Panel szövege", "Panel text"],
  ["Ügyintézési panel leírása", "Ticket panel description"],
  ["Típusválasztás", "Choose type"],
  ["Privát csatorna", "Private channel"],
  ["Lezárás és HTML transcript", "Close and HTML transcript"],
  ["Útvonalak", "Routing"],
  ["Csatornák és kategóriák", "Channels and categories"],
  ["NexaBot fő vezérlőpanel", "Main NEXA control panel"],
  ["Nexa AI beszélgetőcsatorna", "NEXA AI channel"],
  ["Moderációs napló", "Moderation log"],
  ["Figyelmeztetések", "Warnings"],
  ["Moderációs panel", "Moderation panel"],
  ["Üdvözlőcsatorna", "Welcome channel"],
  ["Búcsúzócsatorna", "Goodbye channel"],
  ["Szintlépési értesítések", "Level-up notifications"],
  ["Ötletek csatornája", "Suggestions channel"],
  ["Szolgálati napló", "Shift log"],
  ["Bejelentések csatornája", "Announcements channel"],
  ["Tagellenőrző panel", "Verification panel"],
  ["Starboard csatorna", "Starboard channel"],
  ["Ideiglenes hangszoba belépő", "Temporary voice lobby"],
  ["Ideiglenes hangszobák kategóriája", "Temporary voice category"],
  ["Jogosultságok", "Permissions"],
  ["Rangok és hozzáférés", "Roles and access"],
  ["Automatikus ember rang", "Automatic human role"],
  ["Automatikus bot rang", "Automatic bot role"],
  ["Webes kezelői rang", "Dashboard manager role"],
  ["Szolgálati rang", "Shift role"],
  ["Ellenőrzött tag rang", "Verified member role"],
  ["Önkiszolgáló rangok", "Self-service roles"],
  ["Legfeljebb 10 rang. Telefonon tartsd nyomva a több kijelöléshez.", "Up to 10 roles. Use Ctrl/Cmd to select multiple roles on desktop."],
  ["Kommunikáció", "Communication"],
  ["Botüzenetek", "Bot messages"],
  ["Üdvözlőszöveg", "Welcome message"],
  ["Búcsúzó szöveg", "Goodbye message"],
  ["Szintlépési szöveg", "Level-up message"],
  ["Használható:", "Available:"],
  ["Aktivitás", "Activity"],
  ["Közösségi rendszer", "Community system"],
  ["XP-időkorlát másodpercben", "XP cooldown in seconds"],
  ["Minimum XP üzenetenként", "Minimum XP per message"],
  ["Maximum XP üzenetenként", "Maximum XP per message"],
  ["Starboard küszöb", "Starboard threshold"],
  ["Ennyi ⭐ reakció után kerül ki az üzenet.", "The message is featured after this many ⭐ reactions."],
  ["Szintjutalom rangok", "Level reward roles"],
  ["Állománykezelés", "Shift management"],
  ["Szünetek követése", "Track breaks"],
  ["Havi szolgálati ranglista", "Monthly shift leaderboard"],
  ["Intelligens asszisztens", "Intelligent assistant"],
  ["Nexa AI memória", "NEXA AI memory"],
  ["Szerverismeretek tárolása", "Store server knowledge"],
  ["Beleegyezéses személyes memória", "Consent-based personal memory"],
  ["Memóriák száma típusonként", "Memories per type"],
  ["Nexa AI szerverutasítása", "NEXA AI server instruction"],
  ["Megjelenés", "Appearance"],
  ["Saját arculat", "Custom branding"],
  ["Vezérlőpult neve", "Dashboard name"],
  ["Elsődleges szín", "Primary color"],
  ["Kiemelő szín", "Accent color"],
  ["Logó HTTPS-címe", "Logo HTTPS URL"],
  ["Külön Anti-Raid irányítóközpont", "Dedicated Anti-Raid control center"],
  ["Anti-Raid érzékenység", "Anti-Raid sensitivity"],
  ["Szigorú • 5 belépő / 30 mp", "Strict • 5 joins / 30 sec"],
  ["Közepes • 8 belépő / 30 mp", "Medium • 8 joins / 30 sec"],
  ["Enyhe • 15 belépő / 45 mp", "Relaxed • 15 joins / 45 sec"],
  ["Riasztási és döntési csatorna", "Alert and decision channel"],
  ["Anti-Raid whitelist rangok", "Anti-Raid whitelisted roles"],
  ["Anti-Raid whitelist csatornák", "Anti-Raid whitelisted channels"],
  ["Anti-Raid whitelist felhasználói ID-k", "Anti-Raid whitelisted user IDs"],
  ["Egy Discord ID soronként", "One Discord ID per line"],
  ["Azonnal figyelt veszélyek", "Threats monitored immediately"],
  ["Tömeges belépési hullám", "Mass join wave"],
  ["Friss fiókok észlelése", "Fresh account detection"],
  ["Csatorna létrehozás és törlés", "Channel creation and deletion"],
  ["Rang- és jogosultságváltozás", "Role and permission changes"],
  ["Gyanús ban és kick", "Suspicious bans and kicks"],
  ["Webhook létrehozás", "Webhook creation"],
  ["Teljes Anti-Nuke auditvédelem", "Full Anti-Nuke audit protection"],
  ["Azonnali teljes szerverlezárás", "Immediate server lockdown"],
  ["Vezetői döntés után", "After a management decision"],
  ["Gyanús fiókok kirúgása választható", "Optional kick of suspicious accounts"],
  ["Gyanús fiókok kitiltása választható", "Optional ban of suspicious accounts"],
  ["Üzenetvédelem és büntetések", "Message protection and sanctions"],
  ["Tiltott szavak", "Blocked words"],
  ["Üzenetfigyelés", "Message monitoring"],
  ["Külső linkek", "External links"],
  ["Káromkodás / tiltott szavak", "Profanity / blocked words"],
  ["Ismételt üzenetek", "Repeated messages"],
  ["Automatikus üzenetreakciók", "Automatic enforcement"],
  ["Tiltott üzenetek törlése", "Delete prohibited messages"],
  ["Figyelmeztetés", "Warning"],
  ["Ideiglenes felfüggesztés", "Temporary timeout"],
  ["Engedélyezett botok", "Allowed bots"],
  ["Megbízható botok Discord ID-je", "Trusted bot Discord IDs"],
  ["Nincs kiválasztva", "Not selected"],
  ["Aktív modul", "Active modules"],
  ["Csatorna", "Channels"],
  ["Rang", "Roles"],
  ["Tag", "Members"],
  ["AKTÍV", "ACTIVE"],
  ["KIKAPCSOLVA", "DISABLED"],
  ["Modulok", "Modules"]
]);

function localizeControlCenterHtml(html, language = 'en') {
  if (language !== 'en') return html;
  const protectedParts = [];
  let output = String(html).replace(/<textarea\b[\s\S]*?<\/textarea>|\bvalue="[^"]*"/gi, (part) => {
    const key = `__NEXA_PROTECTED_${protectedParts.length}__`;
    protectedParts.push(part);
    return key;
  });
  for (const [hungarian, english] of [...CONTROL_CENTER_ENGLISH].sort((a, b) => b[0].length - a[0].length)) {
    output = output.split(hungarian).join(english);
  }
  return output.replace(/__NEXA_PROTECTED_(\d+)__/g, (_match, index) => protectedParts[Number(index)] || '');
}

function levelVersion(config) {
  const { rewardRoles, xpMin, xpMax, xpCooldownSeconds, announceLevelUps } = config.community;
  return crypto.createHash('sha256').update(JSON.stringify([
    rewardRoles, xpMin, xpMax, xpCooldownSeconds, announceLevelUps, config.community.activityXp,
    config.modules.levels, config.channels.levels, config.messages.levelUp
  ])).digest('hex').slice(0, 20);
}

function activityXpFields(community, en) {
  const t = (hu, english) => en ? english : hu;
  const rules = community.activityXp;
  const toggle = (key, hu, english) => check('community_' + key, t(hu, english), rules[key]);
  function number(key, hu, english, range = activityLimits[key]) {
    const id = 'community_' + key;
    return `<div><label for="${id}">${t(hu,english)}</label><input id="${id}" name="${id}" type="number" min="${range[0]}" max="${range[1]}" required value="${escapeHtml(rules[key] ?? community[key])}"></div>`;
  }
  return `<div data-xp-sources>
    <input type="hidden" name="activityXpPresent" value="1">
    <div class="xp-source">
      ${toggle('messages','Szöveges üzenetek','Messages')}
      <div class="xp-inputs">
        ${number('xpMin','Minimum XP','Minimum XP',[1,50])}
        ${number('xpMax','Maximum XP','Maximum XP',[1,100])}
        ${number('xpCooldownSeconds','Várakozás (mp)','Cooldown (sec)',[15,300])}
      </div>
      <p class="help">${t('Üzenetenként véletlenszerűen jár XP a két érték között. Fix jutalomhoz írd be mindkét helyre ugyanazt.','XP is random within the range. Set both values to the same amount for a fixed reward.')}</p>
    </div>
    <div class="xp-source">
      ${toggle('reactions','Kapott reakciók','Reactions received')}
      <div class="xp-inputs">
        ${number('reactionAmount','XP az üzenet szerzőjének','XP for the author')}
        ${number('reactionCooldown','Várakozás (mp)','Cooldown (sec)')}
      </div>
      <p class="help">${t('Másik tag reakciójáért jár, üzenetenként egyszer, a küldéstől számított 24 órán belül. A várakozás a szerzőre vonatkozik.','The author earns XP once per message when another member reacts within 24 hours. The cooldown applies to the author.')}</p>
    </div>
    <div class="xp-source xp-voice">
      ${toggle('voice','Hangcsatornában töltött idő','Voice channel time')}
      <div class="xp-inputs">
        ${number('voiceAmount','XP időszakonként','XP per interval')}
        ${number('voiceMinutes','Időszak (perc)','Interval (min)')}
        ${number('minMembers','Minimum létszám','Minimum members')}
        ${number('streamBonus','Megosztási bónusz (XP)','Streaming bonus (XP)')}
      </div>
      ${toggle('ignoreMuted','A némított mikrofonú tagok kihagyása','Exclude members with muted microphones')}
      <p class="help">${t('Az AFK-csatorna, a botok és a süketített tagok kimaradnak. Csak a jogosult tagok számítanak bele a létszámba. A megosztási bónusz csak a saját képernyő megosztásával töltött teljes időszakokra jár. A 0 kikapcsolja a bónuszt.','The AFK channel, bots and deafened members are excluded. Only eligible members count towards the minimum. The bonus applies to full intervals spent sharing your screen. Set it to 0 to disable it.')}</p>
      <output data-xp-hour aria-live="polite"></output>
    </div>
  </div>`;
}

function levelSettingsSection(guild, config, actor, en) {
  const t = (hu, english) => en ? english : hu;
  const { rewardRoles, announceLevelUps, starboardThreshold } = config.community;
  const allowed = canManageRewards(guild, actor);
  const available = [...guild.roles.cache.values()]
    .filter((role) => !rewardRoleIssue(guild, role, config) && canAssignReward(guild, actor, role))
    .sort((a, b) => b.position - a.position);
  const selectedIds = new Set(available.map((role) => role.id));
  const unavailable = rewardRoles.filter((r) => !selectedIds.has(r.roleId));
  const disabled = allowed ? '' : ' disabled';
  const hint = !allowed ? t('A jutalmak szerkesztéséhez Szerver kezelése és Rangok kezelése jog szükséges.', 'Editing rewards requires Manage Server and Manage Roles.') :
    t('A NEXA rangját tedd a jutalomrangok fölé, és engedélyezd a Rangok kezelése jogot. Csak a saját rangod alatti, kiemelt jogok nélküli rangokat választhatod.',
      'Give NEXA Manage Roles and place its role above the rewards. Choose roles below your own without elevated permissions.');
  return `<section id="community" class="card section">
    <div class="section-kicker">${t('Aktivitás','Activity')}</div>
    <h2 class="section-title">${t('Szintek és jutalmak','Levels & rewards')}</h2>
    <input type="hidden" name="levelVersion" value="${levelVersion(getGuildConfig(guild.id))}">
    <div class="module-grid">
      ${moduleCheck(guild.id,'levels','module_levels','XP és szintrendszer',config.modules.levels)}
      ${check('community_announceLevelUps', t('Szintlépések bejelentése','Announce level-ups'), announceLevelUps)}
    </div>
    ${activityXpFields(config.community, en)}
    <div class="field-grid">
      ${selectField('channel_levels','Szintlépési értesítések',channelOptions(guild,config.channels.levels),'Ha nincs kiválasztva, az aktuális csatornába ír.')}
      <div><label for="message_levelUp">Szintlépési szöveg</label><textarea id="message_levelUp" name="message_levelUp" maxlength="500">${escapeHtml(config.messages.levelUp)}</textarea><div class="help">{tag} · {username} · {level} · {server} · {xp} · {role} · {source} · {gain}</div></div>
      <div><label for="community_starboardThreshold">Starboard küszöb</label><input id="community_starboardThreshold" name="community_starboardThreshold" type="number" min="2" max="25" value="${escapeHtml(starboardThreshold)}"><div class="help">Ennyi ⭐ reakció után kerül ki az üzenet.</div></div>
    </div>
    <div data-level-rewards>
      <h3>${t('Automatikus rangjutalmak','Automatic role rewards')} <small data-rewards-count aria-live="polite"></small></h3>
      <p class="help">${t('A tag a következő XP-jóváírásnál megkap minden elért jutalmat. Egy szinthez több rang is járhat. A szabály törlésekor a megszerzett rangok megmaradnak.',
        'Each XP gain awards all missing roles up to the current level. Multiple roles can share a level. Deleting a rule keeps earned roles.')}</p>
      <p class="help">${hint}</p>
      <textarea name="community_rewardRoles" hidden style="display:none">${escapeHtml(rewardRoles.map((item) => item.level+':'+item.roleId).join('\n'))}</textarea>
      <template>
        <div data-reward-row>
          <label>${t('Szint','Level')}<input type="number" min="1" max="1000" required placeholder="5"${disabled}></label>
          <label>${t('Jutalomrang','Reward role')}<select required${disabled}>
            <option value="">${t('Válassz rangot…','Choose a role…')}</option>
            ${available.map((role) => option(role.id, role.name, null)).join('')}
            ${unavailable.map(({ roleId }) => `<option value="${escapeHtml(roleId)}" disabled>${allowed ? '⚠ ' : ''}${escapeHtml(guild.roles.cache.get(roleId)?.name || t('Törölt rang','Deleted role'))}</option>`).join('')}
          </select></label>
          <output></output>
          <button type="button" class="btn secondary small"${disabled}>${t('Törlés','Remove')}</button>
        </div>
      </template>
      <p data-rewards-empty class="help">${t('Még nincs beállított jutalom.','No rewards configured yet.')}</p>
      <div data-rewards-list></div>
      ${!available.length && allowed ? `<p class="help">${t('Nincs választható rang. Ellenőrizd a jogosultságokat és a rangsorrendet.','No available roles. Check permissions and hierarchy.')}</p>` : ''}
      <button class="btn secondary" type="button" data-reward-add data-locked="${available.length ? '0' : '1'}" disabled>${t('+ Jutalom hozzáadása','+ Add reward')}</button>
    </div>
  </section>`;
}

function settingsPage(guild, config, session, saved = false, options = {}) {
  const language = (session?.language || 'en') === 'hu' ? 'hu' : 'en';
  const en = language === 'en';
  const validationError = String(options.error || '').trim().slice(0, 700);
  const validationField = String(options.focus || '').trim().slice(0, 100);
  const ticketSyncError = Boolean(options.ticketSyncError);
  const view = 'control';
  const settingsTitle = en ? 'All settings' : 'Összes beállítás';
  const rpEnabled = isBviGuild(guild.id);
  const entitlement = getGuildEntitlement(guild.id);
  const plan = entitlement.plan;
  const textChannels = (selected) => channelOptions(guild, selected, false);
  const categories = (selected) => channelOptions(guild, selected, true);
  const voiceChannels = (selected) => voiceChannelOptions(guild, selected);
  const roles = (selected) => roleOptions(guild, selected);
  const enabledModules = Object.entries(config.modules).filter(([key]) => key !== 'bvi' && moduleEnabled(guild.id, key)).length + (rpEnabled ? 1 : 0);
  const icon = guildIcon(guild);
  if (guild.id === SUPPORT_GUILD_ID) {
    const supportContent = `<div class="page-head server">${icon}<div class="server-body"><div class="section-kicker">OFFICIAL NEXA OPERATIONS</div><h1>NEXA Support Center <span class="badge ultimate">MANAGED</span></h1><div class="muted">The official NEXA Support server is isolated, owner-managed and restart-safe.</div></div><a class="btn secondary" href="/dashboard">← Szerverek</a></div>${saved ? '<div class="notice">✓ A Support Center automatikus ellenőrzése elkészült.</div>' : ''}<div class="stats"><div class="stat"><div class="stat-value">${guild.memberCount}</div><div class="stat-label">Tag</div></div><div class="stat"><div class="stat-value">ULTIMATE</div><div class="stat-label">Fix csomag</div></div><div class="stat"><div class="stat-value">EN</div><div class="stat-label">Fix nyelv</div></div><div class="stat"><div class="stat-value">SAFE</div><div class="stat-label">Restart audit</div></div></div><section class="card section ticket-center"><div class="section-kicker">NEXA SUPPORT GATEWAY</div><h2 class="section-title">🛰️ Felügyelt Support rendszer</h2><div class="notice">Az első telepítést a botowner kézzel indítja. Render-újraindításkor a NEXA csak olvasási auditot végez, és soha nem hozza létre újra vagy írja felül a rangokat, csatornákat és paneleket. Hiány esetén futtasd kézzel a /support-szerver javitas parancsot.</div><div class="ticket-status-grid"><div><strong>Ticketek</strong><span>✓ Technikai segítség</span></div><div><strong>Ügytípusok</strong><span>✓ Hiba, számlázás, partner</span></div><div><strong>Védelem</strong><span>✓ Anti-Raid + Anti-Nuke</span></div><div><strong>Nyelv</strong><span>✓ Angol alap</span></div></div><div class="ticket-flow"><span>① Indítási audit</span><b>→</b><span>② Kézi owner-javítás</span><b>→</b><span>③ Support Gateway</span><b>→</b><span>④ Napló és transcript</span></div></section><section class="card section"><h2>Fix Support ticket-típusok</h2><div class="module-grid"><div class="switch">🛠️ Technikai segítség</div><div class="switch">🧪 Hibajelentés</div><div class="switch">💳 Előfizetés és számlázás</div><div class="switch">🤝 Partnerség</div><div class="switch">📨 Egyéb NEXA ügy</div></div><p class="help">Ezek kizárólag a hivatalos Support szerveren jelennek meg. A többi szerver saját ticket-típusait a saját Ticket Centerében állíthatja.</p></section>`;
    return layout('NEXA Support Center', localizeControlCenterHtml(supportContent, language), session, config.branding, language);
  }
  const selectedPanelIds=config.tickets.panelChannelIds.length?config.tickets.panelChannelIds:[config.channels.ticketPanel].filter(Boolean);
  const defaultTicketLabels={support:'Support request',application:'Application question',report:'Report',purchase:'Purchase / billing',partnership:'Partnership',other:'Other request'};
  const huTicketLabels={support:'Segítségkérés',application:'TGF / jelentkezés',report:'Panasz vagy bejelentés',purchase:'Vásárlás vagy számlázás',partnership:'Partnerség',other:'Egyéb kérdés'};
  const ticketTypeLabels=Object.fromEntries(['support','application','report','purchase','partnership','other'].map(type=>[type,config.language==='hu'&&config.tickets.labels[type]===defaultTicketLabels[type]?huTicketLabels[type]:config.tickets.labels[type]]).concat(config.tickets.customTypes.map(item=>[item.key,item.label])));
  const defaultTicketMessage='Choose the category of your request. The bot will open a private ticket for you and the assigned staff.';
  const ticketPanelDescription=config.language==='hu'&&config.messages.ticket===defaultTicketMessage?'Válaszd ki az ügyed típusát, és az ügyintézőink hamarosan segítenek.':config.messages.ticket;
  const panelTypes=[...BASE_TICKET_TYPES,...config.tickets.customTypes.map(item=>item.key)];
  const panelTypeChecks=(selectedTypes=[])=>panelTypes.map(type=>`<label class="ticket-panel-type-check" style="display:inline-flex;align-items:center;gap:7px;padding:7px 10px;border:1px solid var(--border,#444444);border-radius:8px;cursor:pointer"><input type="checkbox" value="${escapeHtml(type)}" data-ticket-panel-type style="accent-color:#8b5cf6" ${selectedTypes.includes(type)?'checked':''}><span>${escapeHtml(ticketTypeLabels[type]||config.tickets.customTypes.find(item=>item.key===type)?.label||type)}</span></label>`).join('');
  const panelChannelOptions='<option value="">Válassz szöveges csatornát…</option>'+channelOptionsMulti(guild);
  const panelTypeRows=selectedPanelIds.map(id=>{const channel=guild.channels.cache.get(id);if(!channel)return'';const savedTypes=config.tickets.panelChannelTypes?.[id]||[];const selectedTypes=savedTypes.length?savedTypes:(/partner/i.test(channel.name||'')?['partnership']:config.tickets.enabledTypes);const channelOptions=panelChannelOptions.replace(`value="${id}"`,`value="${id}" selected`);const typeChecks=panelTypeChecks(selectedTypes);return`<div class="ticket-panel-entry" data-ticket-panel-entry style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) auto;gap:12px;align-items:start;margin-bottom:10px;padding:12px;border:1px solid var(--border,#444444);border-radius:12px;min-width:0"><div style="min-width:0"><label>Discord-csatorna</label><select name="channel_ticketPanels" data-ticket-panel-channel style="width:100%;min-width:0">${channelOptions}</select></div><div style="min-width:0"><label>Ebben a panelben nyitható ügyek</label><div class="ticket-panel-type-list" data-ticket-panel-type-list style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">${typeChecks}</div></div><button type="button" class="btn secondary small" data-ticket-panel-remove>Eltávolítás</button><div style="grid-column:1/-1;min-width:0"><label>Ticket leírása</label><textarea name="ticket_panel_description_${escapeHtml(id)}" data-ticket-panel-description maxlength="1000" rows="2" style="width:100%;min-width:0">${escapeHtml(config.tickets.panelDescriptions?.[id]||ticketPanelDescription||'')}</textarea></div></div>`;}).join('');
  const panelRowTemplate = `<div class="ticket-panel-entry" data-ticket-panel-entry style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) auto;gap:12px;align-items:start;margin-bottom:10px;padding:12px;border:1px solid var(--border,#444444);border-radius:12px;min-width:0"><div style="min-width:0"><label>Discord-csatorna</label><select name="channel_ticketPanels" data-ticket-panel-channel style="width:100%;min-width:0">${panelChannelOptions}</select></div><div style="min-width:0"><label>Ebben a panelben nyitható ügyek</label><div class="ticket-panel-type-list" data-ticket-panel-type-list style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">${panelTypeChecks()}</div></div><button type="button" class="btn secondary small" data-ticket-panel-remove>Eltávolítás</button><div style="grid-column:1/-1;min-width:0"><label>Ticket leírása</label><textarea data-ticket-panel-description maxlength="1000" rows="2" style="width:100%;min-width:0"></textarea></div></div>`;
  const ticketSection = `<section id="tickets" class="card section ticket-center"><div class="section-kicker">NEXA CASE MANAGEMENT</div><h2 class="section-title">🎟️ Ticket beállítások</h2><div class="notice">A csatornánkénti paneleken több ügytípus gombot is megjeleníthetsz.</div><div class="ticket-status-grid"><div><strong>Modul</strong><span>${config.modules.tickets ? '◈ Bekapcsolva' : '⚫ Kikapcsolva'}</span></div><div><strong>Panelcsatornák</strong><span>${selectedPanelIds.length ? `✓ ${selectedPanelIds.length} kiválasztva` : '⚠️ Nincs beállítva'}</span></div><div><strong>Ticket-kategória</strong><span>${config.channels.ticketCategory ? '✓ Kiválasztva' : '⚠️ Nincs beállítva'}</span></div><div><strong>Ügyintéző rang</strong><span>${config.roles.staff ? '✓ Kiválasztva' : '⚠️ Nincs beállítva'}</span></div></div><div class="notice"><strong>Mit hova válassz?</strong><br>① <b>Panelcsatorna:</b> ide kerül a ticketnyitó üzenet és a gomb. Több csatornát is kijelölhetsz; Windowson tartsd lenyomva a <b>Ctrl</b>, Macen a <b>⌘ Command</b> billentyűt kattintás közben.<br>② <b>Ticket-kategória:</b> ide hozza létre a bot a megnyitott privát ticketcsatornákat.<br>③ <b>Ügyintéző rang:</b> ezt a rangot kapják azok, akik látják és kezelik a ticketeket.<br>④ <b>Panelen megjelenő gombok:</b> egy csatornához több ügytípust is kijelölhetsz.</div><h3>1. Hova kerüljön a jegynyitó panel?</h3><div class="module-grid">${moduleCheck(guild.id,"tickets","module_tickets","Általános ticket-rendszer",config.modules.tickets,"Privát ügycsatorna és staff-kezelés.")}</div><div class="field-grid"><div data-field="channel_ticketPanels" style="grid-column:1/-1;width:100%;min-width:0"><label>① Ticketpanelek csatornánként</label><div class="ticket-panel-list" data-ticket-panel-list>${panelTypeRows||'<p class="help" data-ticket-panel-empty="1">Még nincs panel. Nyomd meg a „Panel hozzáadása” gombot.</p>'}</div><div class="actions"><button type="button" class="btn secondary" data-ticket-panel-add>＋ Panel hozzáadása</button></div><template id="ticket-panel-row-template">${panelRowTemplate}</template><div class="help">Minden sor egy külön panel. Pipáld be, melyik gombok jelenjenek meg az adott csatornában.</div><div class="ticket-custom-type-add"><label for="ticket-custom-type-label">Saját ügytípus hozzáadása</label><div style="display:flex;gap:8px;align-items:center;max-width:640px"><input id="ticket-custom-type-label" data-ticket-custom-type-label maxlength="60" placeholder="Például: Technikai segítség" style="flex:1;min-width:0"><button type="button" class="btn secondary" data-ticket-custom-type-add>＋ Hozzáadás</button></div><p class="help" data-ticket-custom-type-message>Az új típus minden panelnél pipálható lesz.</p></div></div>${selectField("channel_ticketCategory","② A megnyitott ticketek kategóriája",categories(config.channels.ticketCategory),"Válassz Discord-kategóriát. A bot ebben hozza létre a tagok privát ticketcsatornáit.")}${selectField("role_staff","③ Ticketeket kezelő rang",roles(config.roles.staff),"A kiválasztott rang tagjai látják és kezelik a megnyitott ticketeket.")}</div><h3>2. További ticket-beállítások</h3>${ticketAdvancedFields(config.tickets,guild,escapeHtml)}</section>`;
  const guildId = escapeHtml(guild.id);
  const metrics = [
    [en ? 'Members' : 'Tagok', guild.memberCount],
    [en ? 'Channels' : 'Csatornák', guild.channels.cache.size],
    [en ? 'Roles' : 'Rangok', guild.roles.cache.size],
    [en ? 'Active modules' : 'Aktív modulok', enabledModules]
  ];
  const formatMetric = new Intl.NumberFormat(en ? 'en-GB' : 'hu-HU');
  const sectionLinks = [
    ['modules', en ? 'Modules' : 'Modulok'],
    ['logs', en ? 'Logs' : 'Naplók'],
    ['tickets', en ? 'Tickets' : 'Ticketek'],
    ['announcements', en ? 'Announcements' : 'Kiírások és bejelentések'],
    ['ticket-opening', en ? 'Ticket opening message' : 'Ticket nyitóüzenet'],
    ['channels', en ? 'Channels' : 'Csatornák'],
    ['roles', en ? 'Roles' : 'Rangok'],
    ['messages', en ? 'Messages' : 'Üzenetek'],
    ['community', en ? 'Levels & rewards' : 'Szintek és jutalmak'],
    ['shift', en ? 'Shifts' : 'Szolgálat'],
    ['ai', 'NEXA AI'],
    ['branding', en ? 'Appearance' : 'Megjelenés'],
    ['anti-raid', en ? 'Protection' : 'Védelem']
  ];
  const connected = guild.available !== false;
  const banner = guild.banner
    ? `<img class="guild-console-banner" src="https://cdn.discordapp.com/banners/${guildId}/${escapeHtml(guild.banner)}.webp?size=1024" alt="" decoding="async">`
    : '';
  const accessUntil = entitlement.expiresAt?.toLocaleDateString(en ? 'en-GB' : 'hu-HU');
  const content = `<div class="guild-settings view-${view} guild-console" data-dashboard-view="${view}">
<style>
.guild-console{--console-edge:#293a5f;--console-muted:#adbbd7;--console-blue:#88b9ff}
.guild-console-intro{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(222px,1fr);gap:10px;margin-bottom:12px}
.guild-console-hero{position:relative;isolation:isolate;overflow:hidden;min-width:0;min-height:122px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:17px 19px;border:1px solid #3a4c76;border-radius:12px;background:linear-gradient(112deg,#121b34,#1e2d54 84%)}
.guild-console-hero::before,.guild-console-hero::after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none}
.guild-console-hero::before{background:radial-gradient(ellipse at 86% 13%,#416eb355 0%,transparent 60%),radial-gradient(ellipse at 99% 100%,#6b56a64d 0%,transparent 50%)}
.guild-console-hero::after{background:linear-gradient(100deg,#111a31e8 0%,#15243ab0 57%,#1527413d 100%)}
.guild-console-banner{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;z-index:-1;opacity:.55;filter:grayscale(1)}
.guild-console-identity{flex:1 1 235px;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:10px;min-width:0;max-width:100%}
.guild-console-emblem{display:grid;place-items:center;flex:none;width:42px;height:42px;overflow:hidden;border:1px solid #7487bf;border-radius:10px;background:linear-gradient(145deg,#425592,#28385a);color:#e2e8ff;font-size:15px;font-weight:800}
.guild-console-emblem img{width:100%;height:100%;object-fit:cover}
.guild-console-emblem .server-icon{all:unset}
.guild-console-hero h1{margin:2px 0 4px;color:#f1f5ff;font-size:clamp(20px,2.5vw,32px);line-height:1.08;letter-spacing:-.03em;overflow-wrap:anywhere}
.guild-console-kicker{display:block;color:#aabbe1;font-size:12px;font-weight:650;line-height:1.2}
.guild-console-state{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;color:var(--console-muted);font-size:12px;line-height:1.4}
.guild-console-state-label{display:inline-flex;align-items:center;gap:6px;color:#ade1ff}
.guild-console-state-label::before{content:"";width:6px;height:6px;border-radius:50%;background:#79cdff}
.guild-console-state-label.is-unavailable{color:#ffdaa4}
.guild-console-state-label.is-unavailable::before{background:#ffbb70}
.guild-console .guild-console-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0}
.guild-console .guild-console-action{display:inline-flex;align-items:center;min-height:36px;padding:6px 10px;border:1px solid #526692;border-radius:7px;background:#1a2848e0;color:#eef3ff;font-size:13px;font-weight:680;line-height:1.25;text-decoration:none}
.guild-console .guild-console-action:hover{background:#2b3b64;border-color:#94a9e3}
.guild-console-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;align-content:stretch;margin:0}
.guild-console-metrics>div{--metric:#a2d0ff;min-width:0;display:grid;align-content:center;gap:3px;padding:8px 11px;border:1px solid var(--console-edge);border-radius:8px;background:#131e37}
.guild-console-metrics>div:nth-child(2){--metric:#b8acff}
.guild-console-metrics>div:nth-child(3){--metric:#91d6f1}
.guild-console-metrics>div:nth-child(4){--metric:#ebbbdc}
.guild-console-metrics dt{font-size:12px;line-height:1.25;color:var(--console-muted);overflow-wrap:anywhere}
.guild-console-metrics dd{margin:0;color:var(--metric);font-variant-numeric:tabular-nums;font-size:clamp(16px,1.5vw,22px);font-weight:770;line-height:1.15;overflow-wrap:anywhere}
.guild-console-jump{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:5px;margin:0 0 12px;border:1px solid var(--console-edge);border-radius:9px;background:#111b31}
.guild-console-jump a{display:inline-flex;align-items:center;flex:none;min-height:34px;padding:5px 8px;border:1px solid transparent;border-radius:6px;color:#cbd8ef;font-size:13px;font-weight:650;line-height:1.25;text-decoration:none}
.guild-console-jump a:hover{background:#202f54;color:#fff}
.guild-console-jump a:active{border-color:#6484ce;background:#26375e}
.guild-console :is(.guild-console-jump a,.guild-console-action,.switch>input):focus-visible{outline:2px solid #9fe2ff;outline-offset:3px}
body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section[id]{--section-accent:#a69bff;min-width:0;scroll-margin-top:94px;padding:clamp(13px,1.6vw,19px)!important;border:1px solid #2d3e64!important;border-radius:10px!important;border-top:2px solid var(--section-accent)!important;background:linear-gradient(145deg,#16223c,#101a2f 80%)!important;box-shadow:none!important}
body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section:is(#logs,#channels,#anti-raid){--section-accent:#80c8f1}
body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section:is(#roles,#ai,#protection){--section-accent:#92a8ff}
body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section:is(#messages,#branding,#shift){--section-accent:#c9a9e1}
body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section#community{--section-accent:#e8c2aa}
.guild-console #community::before{display:none}
.guild-console #community .field-grid{margin-top:14px}
.guild-console #community [data-xp-sources]{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,345px),1fr));gap:12px;margin:14px 0}
.guild-console #community .xp-source{min-width:0;background:#101b31;border:1px solid #304369;border-radius:12px;padding:12px}
.guild-console #community .xp-source .help{margin:10px 0 0;line-height:1.55}
.guild-console #community .xp-inputs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,104px),1fr));align-items:end;gap:12px;margin:12px 0}
.guild-console #community .xp-inputs>div{min-width:0}
.guild-console #community .xp-voice{grid-column:1/-1}
.guild-console #community .xp-voice output{display:block;color:#9be0d1;background:#102936;font-size:14px;font-weight:600;line-height:1.5;padding:10px 12px;border-radius:7px;margin-top:12px}
@media(min-width:1000px){.guild-console #community .field-grid>div:has(#message_levelUp){grid-column:span 2}}
.guild-console #community [data-reward-add]{scroll-margin-block:90px}
.guild-console #community [data-level-rewards]{margin-top:16px;border-top:1px solid #304369;padding-top:12px}
.guild-console #community [data-rewards-count]{font-size:13px;color:#acbddc;margin-left:6px}
.guild-console #community [data-reward-row]{display:grid;grid-template-columns:90px minmax(0,1fr) auto auto;gap:12px;align-items:end;margin:12px 0;padding:12px;background:#101b31;border:1px solid #304369;border-radius:8px}
.guild-console #community [data-reward-row] label{min-width:0;margin:0}
.guild-console #community [data-reward-row] output{align-self:end;color:#edcca9;line-height:42px;font-variant-numeric:tabular-nums}
.guild-console #community [data-reward-row] button{min-height:42px}
@media(max-width:780px){.guild-console #community [data-reward-row]{grid-template-columns:80px minmax(0,1fr);gap:8px}.guild-console #community [data-reward-row] output{font-size:12px;line-height:1.4;align-self:center}.guild-console #community [data-reward-row] button{justify-self:end}}
.guild-console .settings>section:target{outline:2px solid #6f9be1;outline-offset:2px}
.guild-console .settings>section .section-kicker{color:var(--section-accent);font-size:11px}
.guild-console .settings>section .section-title{font-size:clamp(19px,1.7vw,23px)!important;line-height:1.2;overflow-wrap:anywhere}
.guild-console .settings>section :is(input:not([type=checkbox],[type=radio]),select,textarea){min-width:0;max-width:100%}
.guild-console .settings{gap:12px}
.guild-console .settings>section .module-grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:7px}
.guild-console .settings>section .switch{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px;min-height:42px;padding:7px 10px;border:1px solid #304369;border-radius:7px;background:#101b31;color:#e0e9fa;font-size:13px;line-height:1.38;cursor:pointer}
.guild-console .settings>section .switch>span{grid-area:1/1;min-width:0;overflow-wrap:anywhere}
.guild-console .settings>section .switch .help{margin-top:3px;font-size:12px;line-height:1.4}
.guild-console .settings>section .switch .module-state{margin-right:5px;line-height:1.3}
.guild-console .settings>section .switch:has(>input:checked){border-color:#4d76bd;background:#152845}
.guild-console .settings>section .switch:has(>input:enabled):hover{border-color:#638bd1}
.guild-console .settings>section .switch.locked{background:#121c30;cursor:default}
.guild-console .settings>section .switch.locked .plan-tag{display:none}
body.nexa-settings-page .guild-console .settings>section .switch>input{appearance:none;grid-area:1/2;width:32px;height:18px;margin:0;border:1px solid #65789e!important;border-radius:99px!important;background:radial-gradient(circle at 8px center,#acbbd4 0 4px,transparent 4.5px),#202d49!important;cursor:pointer}
body.nexa-settings-page .guild-console .settings>section .switch>input:checked{border-color:#8fbbff!important;background:radial-gradient(circle at calc(100% - 7px) center,#f0f6ff 0 4px,transparent 4.5px),#346ecb!important}
body.nexa-settings-page .guild-console .settings>section .switch>input:disabled{opacity:.55;cursor:not-allowed}
.guild-console .settings>.savebar{grid-column:1/-1;min-width:0;flex-wrap:wrap;padding:6px 10px}
.guild-console .settings>.savebar .btn{flex:none;min-height:44px}
@media (min-width:980px){
  body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings{grid-template-columns:repeat(12,minmax(0,1fr));align-items:start}
  body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section{grid-column:1/-1}
  body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section:is(#modules,#channels){grid-column:span 8}
  body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section:is(#logs,#roles){grid-column:span 4}
  body.nexa-v153.nexa-settings-page .workspace-content .guild-console .settings>section:is(#shift,#ai){grid-column:span 6}
  .guild-console .settings>#modules .module-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .guild-console .settings>section:is(#logs,#roles) :is(.module-grid,.field-grid){grid-template-columns:minmax(0,1fr)!important}
}
@media (max-width:900px){.guild-console-intro{grid-template-columns:minmax(0,1fr)}.guild-console-metrics{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:680px){
  .guild-console .settings>section .module-grid,.guild-console .settings>section .field-grid{grid-template-columns:minmax(0,1fr)!important}
  .guild-console .settings>section .switch,.guild-console .guild-console-action{min-height:44px}
}
@media (max-width:560px){
  .guild-console-hero{min-height:0;gap:9px;padding:12px}.guild-console-emblem{width:36px;height:36px;border-radius:8px}
  .guild-console-metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
  .guild-console-metrics>div{padding:7px 9px}.guild-console-jump{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;padding:4px}.guild-console-jump a{min-height:44px}
  .guild-console .savebar>.muted{display:none}
  .guild-console .savebar>.draft-state{overflow-wrap:anywhere}
  .guild-console [data-ticket-panel-entry]{grid-template-columns:minmax(0,1fr)!important}
  .guild-console [data-ticket-panel-remove]{justify-self:start}
}
@media (prefers-reduced-motion:no-preference){.guild-console :is(.guild-console-action,.guild-console-jump a,.switch){transition:background-color .15s ease,border-color .15s ease}}
@media (prefers-reduced-motion:reduce){html:has(.guild-console){scroll-behavior:auto}}
@media (forced-colors:active){body.nexa-settings-page .guild-console .settings>section .switch>input{appearance:auto;width:20px;height:20px}}
</style>
<section class="guild-console-intro" aria-label="${en ? 'Server overview' : 'Szerveráttekintés'}">
  <header class="guild-console-hero">
    ${banner}
    <div class="guild-console-identity">
      <div class="guild-console-emblem" aria-hidden="true">${icon}</div>
      <div>
        <span class="guild-console-kicker">${settingsTitle}</span>
        <h1>${escapeHtml(guild.name)}</h1>
        <div class="guild-console-state">
          <span class="guild-console-state-label${connected ? '' : ' is-unavailable'}">${connected ? (en ? 'Discord connected' : 'Discord-kapcsolat aktív') : (en ? 'Discord unavailable' : 'Discord nem elérhető')}</span>
          <span class="badge ${plan}">${planName(plan)}</span>
          ${accessUntil ? `<span>${en ? 'Access until' : 'Hozzáférés eddig'} ${escapeHtml(accessUntil)}</span>` : ''}
        </div>
      </div>
    </div>
    <div class="guild-console-actions">
      <a class="guild-console-action" href="/billing?guild=${guildId}">${en ? 'Subscription' : 'Előfizetés'}</a>
      ${options.showBtk ? `<a class="guild-console-action" href="/dashboard/guild/${guildId}/btk">BTK</a>` : ''}
      <a class="guild-console-action" href="/dashboard/guild/${guildId}/network/mirror">NEXA MIRROR</a>
      <a class="guild-console-action" href="/dashboard/guild/${guildId}/emergency-hamburg">Emergency Hamburg</a>
      <a class="guild-console-action" href="/dashboard/guild/${guildId}/music">${en ? 'Music' : 'Zene'}</a>
      ${session.user.id === guild.ownerId ? `<a class="guild-console-action" href="/dashboard/guild/${guildId}/rewind">NEXA REWIND</a>
        <a class="guild-console-action" href="/dashboard/guild/${guildId}/discover">NEXA Discover</a>
        <a class="guild-console-action" href="/dashboard/guild/${guildId}/network/events">${en ? 'Events' : 'Események'}</a>
        <a class="guild-console-action" href="/dashboard/guild/${guildId}/partner-consent">${en ? 'Partner messages' : 'Partnermegkeresések'}</a>` : ''}
    </div>
  </header>
  <dl class="guild-console-metrics">${metrics.map(([label, count]) => `<div><dt>${label}</dt><dd>${Number.isFinite(count) ? formatMetric.format(count) : '—'}</dd></div>`).join('')}</dl>
</section>
<nav class="guild-console-jump" aria-label="${en ? 'Settings sections' : 'Beállítási szakaszok'}">
  ${sectionLinks.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}
</nav>
${saved ? '<div class="notice">✓ A NEXA beállításai mentve. A panelek szinkronizálása lefutott.</div>' : ''}${ticketSyncError ? '<div class="notice error">A beállítások mentve, de egy vagy több panel frissítése nem sikerült. Ellenőrizd a bot csatornajogosultságait.</div>' : ''}${validationError ? `<div class="notice error"><strong>⚠️ The settings were not saved.</strong><br>${escapeHtml(validationError)}${validationField ? `<br><span class="muted">The page kept your changes and highlighted the field that needs attention.</span>` : ''}</div>` : ''}${!isPersistentStore() ? '<div class="notice warn">⚠️ Az adatbázis még nincs beállítva, ezért az AI-memória, XP, emlékeztetők és szolgálati statisztika újraindításkor elveszhet.</div>' : ''}${rpEnabled ? '<div class="notice">🎭 <strong>Owner RP aktív ezen a szerveren.</strong> Discordon a /telepites paranccsal a teljes alap RP-rendszer, a /dokumentum-panelek paranccsal pedig kizárólag a meglévő csatornák dokumentumpaneljei telepíthetők.</div>' : ''}
<form method="post" action="/dashboard/guild/${escapeHtml(guild.id)}" data-smart-settings data-persist-draft data-focus-field="${escapeHtml(validationField)}"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="dashboard_view" value="${escapeHtml(view)}"><div class="settings">
<section id="modules" class="card section"><div class="section-kicker">Alaprendszer • ${planName(plan)}</div><h2 class="section-title">${en ? 'Modules' : 'Modulok'}</h2><div class="field-grid"><div><label for="language">Bot nyelve ezen a szerveren</label><select id="language" name="language">${option('en','English (default)',config.language)}${option('hu','Magyar',config.language)}</select><div class="help">A panelek és a Discord-válaszok a kiválasztott nyelven jelennek meg.</div></div><div><label for="commandLanguage">/ parancsok nyelve</label><select id="commandLanguage" name="commandLanguage">${option("auto","Automatikus • a Discord nyelve alapján",config.commandLanguage)}${option("hu","Mindig magyar",config.commandLanguage)}${option("en","Always English",config.commandLanguage)}</select><div class="help">Mentés után az adott szerveren frissülnek a slash parancsnevek.</div></div></div><div class="module-grid">${moduleCheck(guild.id,'protection','module_protection','Automod és védelem',config.modules.protection,'Spam-, link- és tartalomvédelem. Anti-Nuke és raid csak Ultimate csomagban.')}${moduleCheck(guild.id,'moderation','module_moderation','Moderáció',config.modules.moderation,'Case ID és tagválasztós moderációs panel.')}${moduleCheck(guild.id,'logging','module_logging','Részletes naplózás',config.modules.logging)}${moduleCheck(guild.id,'welcome','module_welcome','Welcome és Auto Role',config.modules.welcome)}<a href="#community" class="guild-console-action">${en ? 'Levels & rewards' : 'Szintek és jutalmak'} ↗</a>${moduleCheck(guild.id,'reactionRoles','module_reactionRoles','Button / Reaction Role',config.modules.reactionRoles)}${moduleCheck(guild.id,'customCommands','module_customCommands','Custom Commands',config.modules.customCommands)}${moduleCheck(guild.id,'giveaways','module_giveaways','Giveaway',config.modules.giveaways)}${moduleCheck(guild.id,'suggestions','module_suggestions','Közösségi extrák',config.modules.suggestions,'Ötletek, szavazás és bejelentés.')}${moduleCheck(guild.id,'shift','module_shift','Shift Management',config.modules.shift,'Szolgálat, szünet, statisztika és napló.')}${moduleCheck(guild.id,'ai','module_ai','Nexa AI és memória',config.modules.ai,'Csak Owner által engedélyezett felhasználók használhatják.')}${moduleCheck(guild.id,'tempVoice','module_tempVoice','Ideiglenes hangcsatornák',config.modules.tempVoice)}${moduleCheck(guild.id,'verification','module_verification','Gombos tagellenőrzés',config.modules.verification,'Egy kattintással adja az ellenőrzött tag rangot.')}${moduleCheck(guild.id,'starboard','module_starboard','Starboard',config.modules.starboard,'A legtöbb csillagot kapott üzenetek automatikus kiemelése.')}${moduleCheck(guild.id,'automations','module_automations','Automatizálás / Automations',config.modules.automations)}${moduleCheck(guild.id,'reminders','module_reminders','Emlékeztetők',config.modules.reminders,'Adatbázisos személyes emlékeztetők.')}</div><div class="actions"><a class="btn secondary" href="/dashboard/guild/${escapeHtml(guild.id)}/commands">Custom Command kezelő →</a></div></section>

<section id="logs" class="card section"><div class="section-kicker">Eseményfigyelés</div><h2 class="section-title">${en ? 'Event logs' : 'Eseménynapló'}</h2><div class="module-grid">${check('log_messageDelete','Üzenettörlés',config.logging.messageDelete)}${check('log_messageEdit','Üzenetszerkesztés',config.logging.messageEdit)}${check('log_memberJoin','Belépés',config.logging.memberJoin)}${check('log_memberLeave','Kilépés',config.logging.memberLeave)}${check('log_ban','Ban / unban',config.logging.ban)}${check('log_timeout','Timeout',config.logging.timeout)}${check('log_roleUpdate','Rangváltozás',config.logging.roleUpdate)}${check('log_channelUpdate','Csatornaváltozás',config.logging.channelUpdate)}${check('log_voiceJoin','Voice belépés',config.logging.voiceJoin)}${check('log_voiceLeave','Voice kilépés',config.logging.voiceLeave)}${check('log_nicknameChange','Becenév',config.logging.nicknameChange)}${check('log_invite','Meghívók',config.logging.invite)}${check('log_moderation','Moderáció',config.logging.moderation)}${check('log_automod','Automod',config.logging.automod)}${check('log_security','Security',config.logging.security)}</div></section>

${ticketSection}<section id="ticket-opening" class="card section"><div class="section-kicker">TICKET CENTER · ÜGYFÉLFOGADÁS</div><h2 class="section-title">🎫 Ticket nyitóüzenet és ügyfélprofil</h2><p class="help">A privát ticketcsatornában megjelenő első, automatikus ügyintézési üzenet. Minden ticketkategóriára érvényes.</p><input type="hidden" name="ticket_opening_present" value="1"><div class="field-grid"><div><label for="ticket_opening_title">Üzenet címe</label><input id="ticket_opening_title" name="ticket_opening_title" maxlength="120" placeholder="GAMING COMMUNITY | TICKET CENTER" value="${escapeHtml(config.tickets.openingTitle||'')}"><div class="help">Üresen a rendszer alapértelmezett címet használ.</div></div><div><label class="switch"><input type="checkbox" name="ticket_opening_profile"${config.tickets.openingProfile!==false?' checked':''}><span>Discord-profilkép és felhasználói adatok megjelenítése</span></label><p class="help">A nyitó tag megjelenített neve, felhasználóneve és Discord-azonosítója a privát ticketben.</p></div><div style="grid-column:1/-1"><label for="ticket_opening_text">Üdvözlő és ügyintézési szöveg</label><textarea id="ticket_opening_text" name="ticket_opening_text" rows="7" maxlength="1200" placeholder="Üdvözlünk, {tag}! Köszönjük, hogy felkerested ügyfélszolgálatunkat. Kérjük, várj türelemmel az ügyintéző válaszára.">${escapeHtml(config.tickets.openingText||'')}</textarea><div class="help">Változók: {tag}, {username}, {server}, {ticketId}, {category}, {subject}. A banner a Saját arculat részben beállított ticketkép. Üres szövegnél professzionális alapüzenet jelenik meg.</div></div></div><div class="notice"><strong>Automatikus ügyadatok</strong><br>Jegyazonosító · Kategória · Állapot · Prioritás · Megnyitás ideje · Ügyintéző · Beküldött kérés. A mentés a meglévő ticketvezérlőket is frissíti.</div></section><section id="channels" class="card section"><div class="section-kicker">Útvonalak</div><h2 class="section-title"># Csatornák és kategóriák</h2><div class="field-grid">${selectField('channel_controlCenter','NexaBot fő vezérlőpanel',textChannels(config.channels.controlCenter),'Ide kerül a teljes gombos Discord-panel.')}${selectField('channel_ai','Nexa AI beszélgetőcsatorna',textChannels(config.channels.ai),'Itt minden nem-bot üzenetre válaszol a Nexa AI.')}${selectField('channel_logs','Moderációs napló',textChannels(config.channels.logs))}${selectField('channel_warnings','Figyelmeztetések',textChannels(config.channels.warnings))}${selectField('channel_moderationPanel','Moderációs panel',textChannels(config.channels.moderationPanel))}${selectField('channel_welcome','Üdvözlőcsatorna',textChannels(config.channels.welcome))}${selectField('channel_goodbye','Búcsúzócsatorna',textChannels(config.channels.goodbye))}${selectField('channel_suggestions','Ötletek csatornája',textChannels(config.channels.suggestions))}${selectField('channel_shiftLogs','Szolgálati napló',textChannels(config.channels.shiftLogs))}${selectField('channel_announcements','Bejelentések csatornája',textChannels(config.channels.announcements))}${selectField('channel_verification','Tagellenőrző panel',textChannels(config.channels.verification),'Ide kerül az egykattintásos ellenőrzőpanel.')}${selectField('channel_starboard','Starboard csatorna',textChannels(config.channels.starboard),'A legtöbb csillagot kapott üzenetek kiemelt csatornája.')}${selectField('channel_tempVoiceLobby','Ideiglenes hangszoba belépő',voiceChannels(config.channels.tempVoiceLobby))}${selectField('channel_tempVoiceCategory','Ideiglenes hangszobák kategóriája',categories(config.channels.tempVoiceCategory))}</div></section>

<section id="roles" class="card section"><div class="section-kicker">Jogosultságok</div><h2 class="section-title">◇ Rangok és hozzáférés</h2><div class="field-grid">${selectField('role_human','Automatikus ember rang',roles(config.roles.human || config.roles.auto))}${selectField('role_bot','Automatikus bot rang',roles(config.roles.bot))}${selectField('role_dashboard','Webes kezelői rang',roles(config.roles.dashboard),'A tulajdonos és adminok mellett ez az egy rang léphet be.')}${selectField('role_shift','Szolgálati rang',roles(config.roles.shift),'Ez a rang használhatja a Shift Management panelt.')}${selectField('role_verified','Ellenőrzött tag rang',roles(config.roles.verified),'A tag ezt kapja az ellenőrzőgomb megnyomásakor.')}<div><label for="role_selfRoles">Önkiszolgáló rangok</label><select id="role_selfRoles" name="role_selfRoles" multiple size="7">${roleOptionsMulti(guild, config.community.selfRoles)}</select><div class="help">Legfeljebb 10 rang. Telefonon tartsd nyomva a több kijelöléshez.</div></div></div></section>

<section id="messages" class="card section"><div class="section-kicker">Kommunikáció</div><h2 class="section-title">💬 Botüzenetek</h2><div class="field-grid"><div><label for="message_welcome">Üdvözlőszöveg</label><textarea id="message_welcome" name="message_welcome">${escapeHtml(config.messages.welcome)}</textarea><div class="help">Használható: {tag}, {username}, {server}, {memberCount}</div></div><div><label for="branding_welcomeImageUrl">Belépési köszöntő képe (HTTPS)</label><input id="branding_welcomeImageUrl" name="branding_welcomeImageUrl" type="url" maxlength="500" placeholder="Közvetlen képlink, pl. Discord CDN" value="${escapeHtml(config.branding.welcomeImageUrl)}"><div class="help">A belépési embed nagy képén jelenik meg. Hagyd üresen, ha nem kérsz képet.</div></div><div><label for="message_goodbye">Búcsúzó szöveg</label><textarea id="message_goodbye" name="message_goodbye">${escapeHtml(config.messages.goodbye)}</textarea></div><div><label for="branding_goodbyeImageUrl">Távozási üzenet képe (HTTPS)</label><input id="branding_goodbyeImageUrl" name="branding_goodbyeImageUrl" type="url" maxlength="500" placeholder="Közvetlen képlink" value="${escapeHtml(config.branding.goodbyeImageUrl)}"></div></div></section>

${levelSettingsSection(guild, config, guild.members.cache.get(session.user.id) || (session.user.id === guild.ownerId ? session.user : null), en)}

<section id="shift" class="card section"><div class="section-kicker">Állománykezelés</div><h2 class="section-title">◷ Shift Management</h2><div class="module-grid">${check('shift_trackBreaks','Szünetek követése',config.shift.trackBreaks,'A szünet nem számít bele az aktív szolgálatba.')}${check('shift_showLeaderboard','Havi szolgálati ranglista',config.shift.showLeaderboard,'A saját profilban és a szolgálati rendszerben látható.')}</div><div class="help">A szolgálat a Discord fő vezérlőpaneljéről, gombokkal kezelhető.</div></section>

<section id="ai" class="card section"><div class="section-kicker">Intelligens asszisztens</div><h2 class="section-title">✦ Nexa AI memória</h2><div class="module-grid">${check('ai_serverMemory','Szerverismeretek tárolása',config.ai.serverMemory,'Csak Staff adhat hozzá szerverinformációt.')}${check('ai_personalMemory','Beleegyezéses személyes memória',config.ai.personalMemory,'A tag külön engedélye nélkül semmit nem tárol róla.')}</div><div class="field-grid"><div><label for="ai_maxMemories">Memóriák száma típusonként</label><input id="ai_maxMemories" name="ai_maxMemories" type="number" min="5" max="100" value="${config.ai.maxMemories}"></div><div><label for="ai_systemPrompt">Nexa AI szerverutasítása</label><textarea id="ai_systemPrompt" name="ai_systemPrompt">${escapeHtml(config.ai.systemPrompt)}</textarea><div class="help">Titkos kulcsot ide se írj. Az OPENAI_API_KEY csak a Render Environmentbe kerülhet.</div></div></div></section>

<section id="announcements" class="card section"><div class="section-kicker">NEXA · COMMUNICATION CENTER</div><h2 class="section-title">📣 Kiírások és bejelentések</h2><p class="help">A Discord /bejelentes és /embed parancsok alapértelmezett arculata. Itt csak beállításokat mentesz, nem kerül ki üzenet.</p><input type="hidden" name="announcement_settings_present" value="1"><div class="field-grid"><div><label for="branding_announcementImageUrl">Bejelentés képe (HTTPS)</label><input id="branding_announcementImageUrl" name="branding_announcementImageUrl" type="url" maxlength="500" placeholder="Közvetlen képlink" value="${escapeHtml(config.branding.announcementImageUrl||'')}"><div class="help">Tartalék kép, ha az automatikus banner ki van kapcsolva vagy nem készíthető el. A Discord kep mezője mindig elsőbbséget élvez.</div></div><div><label for="branding_announcementColor">Kiírás színe</label><input type="color" id="branding_announcementColor" name="branding_announcementColor" value="${escapeHtml(config.branding.announcementColor||config.branding.primary)}"></div><div><label for="branding_announcementFooter">Lábléc</label><input type="text" id="branding_announcementFooter" name="branding_announcementFooter" maxlength="250" placeholder="${escapeHtml(guild.name)} • Staff Team" value="${escapeHtml(config.branding.announcementFooter||'')}"></div><div><label class="switch"><input type="checkbox" name="branding_announcementProfile"${config.branding.announcementProfile!==false?' checked':''}><span>Közzétevő Discord-neve és profilképe</span></label><label class="switch"><input type="checkbox" name="branding_announcementTimestamp"${config.branding.announcementTimestamp!==false?' checked':''}><span>Közzététel dátuma és ideje</span></label></div></div><div class="notice"><strong>✦ NEXA Smart Banner</strong><p>A témát a cím, a szöveg és a célcsatorna alapján választja ki, a szerver színeit és logóját használva. Helyben készül, nincs fizetős AI-képgenerálás.</p></div><div class="field-grid"><div><label for="branding_announcementAutoMode">Automatikus banner mód</label><select name="branding_announcementAutoMode" id="branding_announcementAutoMode">${[['off','Kikapcsolva – mentett kép'],['commands','Discord-parancsok automatikus bannere'],['staff','Parancsok + staff üzenetek kijelölt csatornákban']].map(([value,label])=>`<option value="${value}"${config.branding.announcementAutoMode===value?' selected':''}>${escapeHtml(label)}</option>`).join('')}</select></div><div><label for="branding_announcementAutoChannels">További automatikus csatornák</label><select id="branding_announcementAutoChannels" name="branding_announcementAutoChannels" multiple size="5">${channelOptionsMulti(guild,config.branding.announcementAutoChannels||[])}</select><p class="help">Staff mód: a bejelentési csatorna és a kijelölt csatornák. Ctrl+kattintás több csatornához. A bot képpel válaszol, az eredeti üzenetet nem törli.</p></div></div><p class="help">Alapértelmezett célcsatorna: a Csatornák és kategóriák részben a Bejelentések csatornája. A /bejelentes csatorna mezőjével felülírható.</p><div class="notice"><strong>Discord használat</strong><br>/bejelentes cim: ... szoveg: ...<br>A NEXA a választott módban automatikusan elkészíti a bannert, hozzáadja a színt, láblécet és a tényleges közzétevő profilját.</div></section><section id="branding" class="card section"><div class="section-kicker">Megjelenés</div><h2 class="section-title">◈ Saját arculat</h2><div class="field-grid"><div><label for="branding_title">Vezérlőpult neve</label><input id="branding_title" name="branding_title" type="text" maxlength="60" value="${escapeHtml(config.branding.title)}"></div><div><label for="branding_primary">Elsődleges szín</label><input id="branding_primary" name="branding_primary" type="color" value="${escapeHtml(config.branding.primary)}"></div><div><label for="branding_accent">Kiemelő szín</label><input id="branding_accent" name="branding_accent" type="color" value="${escapeHtml(config.branding.accent)}"></div><div><label for="branding_logoUrl">Logó HTTPS-címe</label><input id="branding_logoUrl" name="branding_logoUrl" type="url" maxlength="500" placeholder="https://…" value="${escapeHtml(config.branding.logoUrl)}"></div><div><label for="branding_ticketImageUrl">Ticket-panel képe (HTTPS)</label><input id="branding_ticketImageUrl" name="branding_ticketImageUrl" type="url" maxlength="500" placeholder="Közvetlen képlink" value="${escapeHtml(config.branding.ticketImageUrl)}"><div class="help">A ticket-nyitó panelben jelenik meg. Mentéskor automatikusan frissül.</div></div></div></section>

<section id="anti-raid" class="card section"><div class="section-kicker">NEXA SHIELD • ULTIMATE</div><h2 class="section-title">🚨 Külön Anti-Raid irányítóközpont</h2><div class="notice">A teljes védelem gyanús eseménynél azonnal zárol, megőrzi a csatornák eredeti jogosultságait, és Admin/Vezetőség döntését kéri a biztonsági naplóban.</div><div class="field-grid"><div><label for="protection_sensitivity">Anti-Raid érzékenység</label><select id="protection_sensitivity" name="protection_sensitivity">${option('strict','Szigorú • 5 belépő / 30 mp',config.protection.sensitivity)}${option('medium','Közepes • 8 belépő / 30 mp',config.protection.sensitivity)}${option('relaxed','Enyhe • 15 belépő / 45 mp',config.protection.sensitivity)}</select><div class="help">A közepes mód normál közösségi szerverhez ajánlott.</div></div>${selectField('raid_securityLogs','Riasztási és döntési csatorna',textChannels(config.channels.securityLogs),'Ide kerül az azonnali riasztás és a három vezetői döntési gomb. Például: minden-log')}<div><label>Anti-Raid whitelist rangok</label><select name="protection_whitelistRoles" multiple size="6">${roleOptionsMulti(guild, config.protection.whitelistRoles)}</select></div><div><label>Anti-Raid whitelist csatornák</label><select name="protection_whitelistChannels" multiple size="6">${channelOptionsMulti(guild, config.protection.whitelistChannels)}</select></div><div><label>Anti-Raid whitelist felhasználói ID-k</label><textarea name="protection_whitelistUsers" placeholder="Egy Discord ID soronként">${escapeHtml(config.protection.whitelistUsers.join('\n'))}</textarea></div></div><h3>Azonnal figyelt veszélyek</h3><div class="module-grid">${featureCheck(guild.id,'ultimate','protection_raidDetection','Tömeges belépési hullám',config.protection.raidDetection,'Adaptív észlelés normál és friss fiókokra.')}${featureCheck(guild.id,'ultimate','protection_freshAccounts','Friss fiókok észlelése',config.protection.freshAccounts)}${featureCheck(guild.id,'ultimate','protection_channelGuard','Csatorna létrehozás és törlés',config.protection.channelGuard,'Jogosulatlan műveletnél már az első esemény lezárást indít.')}${featureCheck(guild.id,'ultimate','protection_roleGuard','Rang- és jogosultságváltozás',config.protection.roleGuard)}${featureCheck(guild.id,'ultimate','protection_moderationGuard','Gyanús ban és kick',config.protection.moderationGuard)}${featureCheck(guild.id,'ultimate','protection_webhookGuard','Webhook létrehozás',config.protection.webhookGuard)}${featureCheck(guild.id,'ultimate','protection_antiNuke','Teljes Anti-Nuke auditvédelem',config.protection.antiNuke)}${featureCheck(guild.id,'ultimate','protection_lockdown','Azonnali teljes szerverlezárás',config.protection.lockdown)}</div><h3>Vezetői döntés után</h3><div class="module-grid">${check('protection_kick','Gyanús fiókok kirúgása választható',config.protection.kick)}${check('protection_ban','Gyanús fiókok kitiltása választható',config.protection.ban)}</div><div class="help">A bot nem választ automatikusan a kirúgás és kitiltás között. A szerver a döntésig lezárva marad; téves riasztásnál pontosan visszaállítja az eredeti csatornajogosultságokat.</div></section>

<section id="protection" class="card section"><div class="section-kicker">AUTOMOD</div><h2 class="section-title">⬢ Üzenetvédelem és büntetések</h2><div class="field-grid"><div><label>Tiltott szavak</label><textarea name="protection_blockedWords" placeholder="szó1, szó2, szó3">${escapeHtml(config.protection.blockedWords.join(', '))}</textarea></div></div><h3>Üzenetfigyelés</h3><div class="module-grid">${check('protection_spam','Spam és flood',config.protection.spam)}${check('protection_massMention','Mass mention',config.protection.massMention)}${check('protection_invites','Discord invite',config.protection.invites)}${check('protection_links','Külső linkek',config.protection.links)}${check('protection_scamLinks','Scam linkek',config.protection.scamLinks)}${check('protection_badWords','Káromkodás / tiltott szavak',config.protection.badWords)}${check('protection_capsSpam','Caps spam',config.protection.capsSpam)}${check('protection_emojiSpam','Emoji spam',config.protection.emojiSpam)}${check('protection_repeatedMessage','Ismételt üzenetek',config.protection.repeatedMessage)}</div><h3>Intézkedési rend</h3><div class="field-grid"><div><label>Automatikus intézkedés</label><select name="protection_mode"><option value="alerts"${config.protection.mode==='alerts'?' selected':''}>Csak staff-riasztás</option><option value="warn"${config.protection.mode==='warn'?' selected':''}>Csak figyelmeztetés</option><option value="progressive"${config.protection.mode==='progressive'?' selected':''}>Fokozatos intézkedés</option></select></div>${[['timeoutMinutes','Timeout percek',1,40320],['strikeResetMinutes','Szabálysértési időablak, perc',5,1440],['timeoutAfter','Timeout ettől a szabálysértéstől',1,20],['kickAfter','Kick ettől a szabálysértéstől',2,30],['banAfter','Ban ettől a szabálysértéstől',3,50],['spamLimit','Spam üzenetküszöb • 0: profil',0,50],['spamWindowSeconds','Spam időablak, mp • 0: profil',0,60]].map(([key,label,min,max])=>`<div><label>${label}</label><input type="number" name="protection_${key}" value="${Number(config.protection[key])||0}" min="${min}" max="${max}"></div>`).join('')}</div><p class="muted">Az üzenetszabálysértések fokozatai növekvő sorrendben mentődnek. Csak a bejelölt intézkedések futhatnak; a Support szüneteltetése minden automatikus szankciót felülír.</p><h3>Részletes üzenet- és belépésvédelem</h3><div class="field-grid">${[['mentionLimit','Megjelölésküszöb',30],['emojiLimit','Emoji-küszöb',100],['capsPercent','Nagybetűk küszöbe • százalék',100],['raidJoinLimit','Belépési roham: tagküszöb',100],['freshRaidLimit','Friss fiókok: rohamküszöb',100],['raidWindowSeconds','Belépési roham időablaka • mp',120],['freshAccountDays','Friss fiók életkora • nap',30]].map(([key,title,max])=>`<div><label>${title} • 0: profil</label><input type="number" name="protection_${key}" min="0" max="${max}" value="${Number(config.protection[key])||0}"></div>`).join('')}<div class="span2"><label>Engedélyezett linkdomainek • szóközzel vagy új sorral</label><textarea name="protection_allowedDomains" rows="3" maxlength="3000">${escapeHtml((config.protection.allowedDomains||[]).join('\n'))}</textarea><p class="help">Példa: roblox.com • a valódi aldomainjei is engedélyezettek. Az invite- és scam-szűrő külön működik.</p></div></div><h3>Automatikus üzenetreakciók</h3><div class="module-grid">${check('protection_deleteMessages','Tiltott üzenetek törlése',config.protection.deleteMessages)}${check('protection_warn','Figyelmeztetés',config.protection.warn)}${check('protection_timeout','Ideiglenes felfüggesztés',config.protection.timeout)}</div></section>

<section id="bot-guard" class="card section"><div class="section-kicker">NEXA BOT-GUARD</div><h2 class="section-title">🤖 Engedélyezett botok</h2><div class="notice warn">Minden új botot azonnal kirúg a NEXA, ha az ID-je nincs ezen a listán — akkor is, ha ismert vagy biztonságos botnak tűnik. A bot ID-jét még a meghívás előtt add hozzá. A Discord ranglistában a NEXA Bot rangja legyen minden más bot rangja fölött, különben a Discord nem engedi kirúgni a támadó botot.</div><div><label for="protection_trustedBots">Megbízható botok Discord ID-je</label><textarea id="protection_trustedBots" name="protection_trustedBots" placeholder="Egy bot ID soronként">${escapeHtml(config.protection.trustedBots.join('\n'))}</textarea></div></section>

<div class="savebar"><span class="muted">${en ? 'Changes are applied to Discord after saving.' : 'Mentés után a változások a Discordon is érvénybe lépnek.'}</span><span class="draft-state" data-draft-state role="status">${en ? 'Saved configuration' : 'Mentett beállítások'}</span><button class="btn primary" type="submit">${en ? 'Save changes' : 'Módosítások mentése'}</button></div></div></form></div>`;
  return layout(`${settingsTitle} • ${guild.name}`, localizeControlCenterHtml(content, language), session, config.branding, language);
}

async function customCommandsPage(guild, session, saved = false) {
  const en = (session?.language || 'en') !== 'hu';
  const commands = await guildCommands(guild.id, true);
  const cards = commands.length ? commands.map((command) => `<article class="card"><h3>!${escapeHtml(command.name)}</h3><p class="muted">${escapeHtml(command.response_type)} • ${escapeHtml(command.response?.title || (en ? 'text response' : 'szöveges válasz'))}</p><p>${escapeHtml(String(command.response?.content || '').slice(0, 260))}</p><form method="post" action="/dashboard/guild/${guild.id}/commands/delete"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="name" value="${escapeHtml(command.name)}"><button class="btn secondary" type="submit">${en ? 'Delete' : 'Törlés'}</button></form></article>`).join('') : `<div class="notice warn">${en ? 'No custom commands have been created yet.' : 'Még nincs saját parancs.'}</div>`;
  return layout('Custom Commands', `<div class="page-head"><div><div class="section-kicker">${escapeHtml(guild.name)}</div><h1>Custom Commands</h1><p class="muted">${en ? 'Create safe custom !commands with text, embed or link-button responses.' : 'Saját !parancsok biztonságos szöveges, embed vagy linkgombos válasszal.'}</p></div><a class="btn secondary" href="/dashboard/guild/${guild.id}">← ${en ? 'Settings' : 'Beállítások'}</a></div>${saved ? `<div class="notice">✓ ${en ? 'Command saved.' : 'A parancs mentve.'}</div>` : ''}<section class="card section"><h2>${en ? 'Create or update a command' : 'Parancs létrehozása vagy módosítása'}</h2><form method="post" action="/dashboard/guild/${guild.id}/commands"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>${en ? 'Command name' : 'Parancs neve'}</label><input type="text" name="name" placeholder="rules" maxlength="32" required></div><div><label>${en ? 'Response type' : 'Válasz típusa'}</label><select name="type"><option value="text">${en ? 'Text' : 'Szöveg'}</option><option value="embed">Embed</option><option value="button">${en ? 'Link button' : 'Linkgomb'}</option></select></div><div><label>${en ? 'Embed title' : 'Embed címe'}</label><input type="text" name="title" maxlength="200"></div><div><label>${en ? 'Response' : 'Válasz'}</label><textarea name="content" maxlength="1900" required></textarea></div><div><label>${en ? 'Button label' : 'Gomb felirata'}</label><input type="text" name="button_label" maxlength="80" placeholder="${en ? 'Open website' : 'Weboldal megnyitása'}"></div><div><label>${en ? 'Button HTTPS URL' : 'Gomb HTTPS-linkje'}</label><input type="url" name="button_url" maxlength="500" placeholder="https://example.com"></div></div><button class="btn green" type="submit">${en ? 'Save' : 'Mentés'}</button></form></section><div class="grid">${cards}</div>`, session, getGuildConfig(guild.id).branding, en ? 'en' : 'hu');
}

async function webSupportPage(session, notice = '') {
  const en = (session?.language || 'en') !== 'hu';
  const tickets = await listWebTickets(session.user.id);
  const ticketAiProvider = require('./ticket-ai-provider');
  const aiOption = webSupportAi.available() ? `<input type="hidden" name="ai_provider" value="${escapeHtml(ticketAiProvider.selectedProvider())}">
    <p class="muted">${en
      ? 'For non-urgent technical, bug and general requests, NEXA AI replies first. '+ticketAiProvider.providerName()+' processes your messages. You can request a human agent in the ticket.'
      : 'Nem sürgős technikai, hibajelentési és általános kérdésekre először a NEXA AI válaszol. Az üzeneteidet a '+ticketAiProvider.providerName()+' dolgozza fel. A ticketben kérhetsz emberi ügyintézőt.'}</p>` : '';

  const statusText = (status) => en ? ({ open: 'OPEN', pending: 'PENDING', closed: 'CLOSED' }[status] || String(status).toUpperCase()) : ({ open: 'NYITOTT', pending: 'VÁRAKOZIK', closed: 'LEZÁRT' }[status] || String(status).toUpperCase());
  const rows = tickets.length ? tickets.map((ticket) => `<a class="record" href="/support/${ticket.id}" style="text-decoration:none"><div><strong>#${ticket.id} • ${escapeHtml(ticket.subject)}</strong><div class="muted">${escapeHtml(ticket.category)} • ${escapeHtml(new Date(ticket.updated_at).toLocaleString(en ? 'en-GB' : 'hu-HU'))}</div></div><span class="badge ${ticket.status === 'open' ? 'ultimate' : ''}">${statusText(ticket.status)}</span></a>`).join('') : `<div class="notice warn">${en ? 'You have no web support tickets yet.' : 'Még nincs webes segítségkérésed.'}</div>`;
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • SUPPORT OPERATIONS</div><h1>${en ? 'Support Center' : 'Segítségkérés'}</h1><p class="muted">${en ? 'Your request opens a private ticket on the official NEXA Support server. Replies and status changes appear here automatically.' : 'A kérésedből privát ticket nyílik a hivatalos NEXA Support szerveren. A válaszokat és állapotváltozásokat itt automatikusan követheted.'}</p></div><a class="btn secondary" href="/dashboard">← Dashboard</a></div>${notice ? `<div class="notice">${escapeHtml(notice)}</div>` : ''}<div class="grid"><section class="card section"><h2>${en ? 'New support request' : 'Új segítségkérés'}</h2><form method="post" action="/support"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="request_key" value="${crypto.randomBytes(16).toString('hex')}"><div class="field-grid"><div><label>${en ? 'Subject' : 'Téma'}</label><input type="text" name="subject" maxlength="100" required placeholder="${en ? 'What do you need help with?' : 'Miben kérsz segítséget?'}"></div><div><label>${en ? 'Category' : 'Kategória'}</label><select name="category"><option value="technical">${en ? 'Technical support' : 'Technikai segítség'}</option><option value="bug">${en ? 'Bug report' : 'Hibajelentés'}</option><option value="billing">${en ? 'Subscription / billing' : 'Előfizetés / számlázás'}</option><option value="partnership">${en ? 'Partnership' : 'Partnerség'}</option><option value="other">${en ? 'Other' : 'Egyéb'}</option></select></div><div><label>${en ? 'Priority' : 'Prioritás'}</label><select name="priority"><option value="low">${en ? 'Low' : 'Alacsony'}</option><option value="normal" selected>${en ? 'Normal' : 'Normál'}</option><option value="high">${en ? 'High' : 'Magas'}</option><option value="urgent">${en ? 'Urgent' : 'Sürgős'}</option></select></div></div><label>${en ? 'Message' : 'Üzenet'}</label><textarea name="content" maxlength="4000" required placeholder="${en ? 'Describe the problem in detail…' : 'Írd le pontosan a problémát…'}"></textarea><div class="field-grid"><div><label>${en?'Affected Discord server ID (optional)':'Érintett Discord-szerver-ID (opcionális)'}</label><input name="server_id" pattern="[0-9]{16,22}" maxlength="22"></div><div><label>${en?'Steps to reproduce (for bugs)':'Hiba előidézésének lépései'}</label><textarea name="steps" maxlength="1000"></textarea></div><div><label>${en?'Expected result':'Elvárt működés'}</label><textarea name="expected" maxlength="1000"></textarea></div></div>${aiOption}<button class="btn green" type="submit">${en ? 'Open ticket' : 'Ticket megnyitása'}</button></form></section><section class="card section"><h2>${en ? 'My previous tickets' : 'Korábbi ügyeim'}</h2><div class="record-list">${rows}</div></section></div>`;
  return layout(en ? 'Web Support' : 'Webes segítség', content, session, null);
}

async function webSupportTicketPage(ticketData, session) {
  const { ticket, messages } = ticketData;
  const en = (session?.language || 'en') !== 'hu';
  const sourceText = (message) => message.internal ? (en ? 'INTERNAL NOTE' : 'BELSŐ JEGYZET') : message.source === 'discord' ? 'NEXA SUPPORT' : message.source === 'system' ? (en ? 'SYSTEM' : 'RENDSZER') : (en ? 'YOU • WEB' : 'TE • WEB');
  const messageHtml = messages.map((message) => `<article class="card support-message"><div class="section-kicker">${sourceText(message)}</div><strong>${escapeHtml(message.author_name || 'NEXA')}</strong><p>${escapeHtml(message.content).replaceAll('\n', '<br>')}</p><div class="muted">${escapeHtml(new Date(message.created_at).toLocaleString(en ? 'en-GB' : 'hu-HU'))}</div></article>`).join('');
  const rating = ticket.ai_state === 'off' && ticketOptions(getGuildConfig(SUPPORT_GUILD_ID).tickets).ratingEnabled && ticket.status === 'closed' && !ticket.rating ? `<section class="card section" style="margin-top:18px"><h2>${en ? 'Rate your support experience' : 'Értékeld az ügyintézést'}</h2><form method="post" action="/support/${ticket.id}/rate"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>${en ? 'Rating' : 'Értékelés'}</label><select name="rating"><option value="5">5 • ${en ? 'Excellent' : 'Kiváló'}</option><option value="4">4 • ${en ? 'Good' : 'Jó'}</option><option value="3">3 • ${en ? 'Okay' : 'Rendben'}</option><option value="2">2 • ${en ? 'Poor' : 'Gyenge'}</option><option value="1">1 • ${en ? 'Bad' : 'Rossz'}</option></select></div><div><label>${en ? 'Comment' : 'Megjegyzés'}</label><textarea name="comment" maxlength="1000"></textarea></div></div><button class="btn green" type="submit">${en ? 'Submit rating' : 'Értékelés elküldése'}</button></form></section>` : '';
  const handoff = ticket.user_id === session.user.id && ticket.ai_state === 'active' ? `
    <form method="post" action="/support/${ticket.id}/human" data-support-human${ticket.status === 'closed' || ticket.first_response_at || ticket.assigned_to ? ' hidden' : ''}>
      <input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">
      <button class="btn secondary" type="submit">Emberi ügyintézőt kérek</button>
    </form>` : '';
  const statusText = en ? ticket.status : ({ open: 'nyitott', pending: 'várakozik', closed: 'lezárt' }[ticket.status] || ticket.status);
  const content = `<div data-live-support data-history-page="${ticketData.historyPage?1:0}" data-ticket-id="${ticket.id}" data-ticket-status="${escapeHtml(ticket.status)}"><div class="page-head"><div><div class="section-kicker">WEB SUPPORT #${ticket.id} • ${escapeHtml(String(ticket.priority || 'normal').toUpperCase())}</div><h1>${escapeHtml(ticket.subject)}</h1><p class="muted">${en ? 'Status' : 'Állapot'}: <strong data-support-status>${escapeHtml(statusText)}</strong> • ${en ? 'Agent' : 'Ügyintéző'}: <strong data-support-assignee>${escapeHtml(ticket.assigned_name || (en ? 'Unassigned' : 'Nincs kijelölve'))}</strong> • <span class="live-sync" data-live-sync>${en ? 'CONNECTING' : 'KAPCSOLÓDÁS'}</span></p></div><a class="btn secondary" href="/support/${ticket.id}/transcript">${en?'Conversation export':'Beszélgetés export'}</a><a class="btn secondary" href="/support">← ${en ? 'My tickets' : 'Jegyeim'}</a></div><div class="notice ${ticket.discord_state==='failed'?'warn':''}">${en?'First reply target':'Első válasz célideje'}: ${ticket.metrics?.targetHours||24} ${en?'hours':'óra'} • ${ticket.discord_state==='failed'?(en?'Your request is saved; Discord sync is waiting.':'A kérésed mentve van; a Discord-szinkron javításra vár.'):(en?'Discord connected':'Discord kapcsolódva')}${ticket.close_reason?' • '+escapeHtml(ticket.close_reason):''}</div><div class="record-list" data-support-messages data-count="${messages.length}">${messageHtml || `<div class="notice">${en ? 'No messages yet.' : 'Még nincs üzenet.'}</div>`}</div><section class="card section support-composer" data-support-composer style="margin-top:18px"${ticket.status === 'closed' ? ' hidden' : ''}><h2>${en ? 'Send a reply' : 'Válasz küldése'}</h2><form method="post" action="/support/${ticket.id}/reply"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><textarea name="content" maxlength="4000" required placeholder="${en ? 'Write your reply…' : 'Írd meg a válaszod…'}"></textarea><button class="btn green" type="submit">${en ? 'Send reply' : 'Válasz küldése'}</button></form>${handoff}</section><div class="notice warn support-closed" data-support-closed${ticket.status === 'closed' ? '' : ' hidden'}>${en ? 'This ticket is closed. Reopen it from Discord or Support Operations to continue.' : 'Ez a ticket le van zárva. A folytatáshoz nyisd újra Discordról vagy a Support Operations felületén.'}${ticket.rating ? ` ${en ? 'Your rating' : 'Értékelésed'}: ${Number(ticket.rating)}/5.` : ''}</div>${rating}<div class="actions">${ticketData.previous?`<a class="btn secondary" href="/support/${ticket.id}?before=${escapeHtml(ticketData.previous)}">Korábbi üzenetek</a>`:''}${ticketData.historyPage?`<a class="btn" href="/support/${ticket.id}">Legfrissebb üzenetek</a>`:''}</div></div>`;
  return layout(`Support #${ticket.id}`, content, session, null);
}

async function ownerSupportPage(session, url) {
  const tickets = await listAllWebTickets({ status: url.searchParams.get('status') || '', priority: url.searchParams.get('priority') || '', search: url.searchParams.get('q') || '' });
  const counts = tickets.reduce((acc, ticket) => { acc[ticket.status] = (acc[ticket.status] || 0) + 1; return acc; }, {});
  const rows = tickets.map((ticket) => `<a class="record" href="/owner/support/${ticket.id}" style="text-decoration:none"><div><strong>#${ticket.id} • ${escapeHtml(ticket.subject)}</strong><div class="muted">${escapeHtml(ticket.username)} • ${escapeHtml(ticket.category)}</div></div><div><span class="badge ${ticket.priority === 'urgent' ? 'pro' : ''}">${escapeHtml(String(ticket.priority).toUpperCase())}</span></div><div>${escapeHtml(ticket.assigned_name || 'Nincs felelős')}</div><div>${escapeHtml(new Date(ticket.updated_at).toLocaleString('hu-HU'))}</div><span class="badge ${ticket.status === 'open' ? 'ultimate' : ''}">${escapeHtml(String(ticket.status).toUpperCase())}</span></a>`).join('') || '<div class="notice warn">Nincs találat.</div>';
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • OWNER SUPPORT OPERATIONS</div><h1>Support irányítóközpont</h1><p class="muted">Prioritás, felelős, állapot, belső jegyzet és ügyfélelégedettség egy helyen.</p></div><div class="actions"><a class="btn" href="/owner/support/options">Ügykezelési lehetőségek</a><a class="btn secondary" href="/owner">← Owner Center</a></div></div>${supportModerationControl(session, escapeHtml)}<div class="stats"><div class="stat"><div class="stat-value">${tickets.length}</div><div class="stat-label">Találat</div></div><div class="stat"><div class="stat-value">${counts.open || 0}</div><div class="stat-label">Nyitott</div></div><div class="stat"><div class="stat-value">${counts.pending || 0}</div><div class="stat-label">Várakozik</div></div><div class="stat"><div class="stat-value">${counts.closed || 0}</div><div class="stat-label">Lezárt</div></div></div><form class="owner-search" method="get" action="/owner/support"><input type="search" name="q" placeholder="Ticket, felhasználó vagy téma"><select name="status"><option value="">Minden állapot</option><option value="open">Nyitott</option><option value="pending">Várakozik</option><option value="closed">Lezárt</option></select><select name="priority"><option value="">Minden prioritás</option><option value="urgent">Sürgős</option><option value="high">Magas</option><option value="normal">Normál</option><option value="low">Alacsony</option></select><button class="btn" type="submit">Szűrés</button></form><div class="record-list">${rows}</div>`;
  return layout('Owner Support Operations', content, session, null);
}

async function ownerSupportTicketPage(ticketData, session) {
  const { ticket, messages } = ticketData;
  const messagesHtml = messages.map((message) => `<article class="card support-message" style="border-color:${message.internal ? 'rgba(255,202,100,.35)' : 'var(--line)'}"><div class="section-kicker">${message.internal ? 'INTERNAL NOTE' : escapeHtml(String(message.source || 'system').toUpperCase())}</div><strong>${escapeHtml(message.author_name || 'NEXA')}</strong><p>${escapeHtml(message.content).replaceAll('\n','<br>')}</p><div class="muted">${escapeHtml(new Date(message.created_at).toLocaleString())}</div></article>`).join('');
  const content = `<div data-live-support data-history-page="${ticketData.historyPage?1:0}" data-ticket-id="${ticket.id}" data-ticket-status="${escapeHtml(ticket.status)}"><div class="page-head"><div><div class="section-kicker">SUPPORT OPERATIONS • #${ticket.id}</div><h1>${escapeHtml(ticket.subject)}</h1><p class="muted">${escapeHtml(ticket.username)} (${escapeHtml(ticket.user_id)}) • ${escapeHtml(ticket.category)} • Status: <strong data-support-status>${escapeHtml(ticket.status)}</strong> • Agent: <strong data-support-assignee>${escapeHtml(ticket.assigned_name || 'Unassigned')}</strong> • <span class="live-sync" data-live-sync>CONNECTING</span></p></div><a class="btn secondary" href="/owner/support">← Support queue</a></div><div class="notice ${ticket.metrics?.overdue?'warn':''}">Első válasz célideje: ${ticket.metrics?.targetHours||24} óra • ${ticket.first_response_at?'Válasz megérkezett':ticket.metrics?.overdue?'Célidő túllépve':'Válaszra vár'} • Discord: ${escapeHtml(ticket.discord_state||'synced')}</div><section class="card section"><h3>Bejelentés adatai</h3><p>${escapeHtml(ticket.form_data?.serverId||'')}</p><p>${escapeHtml(ticket.form_data?.steps||'')}</p><p>${escapeHtml(ticket.form_data?.expected||'')}</p></section><div class="grid"><section class="card section"><h2>Ticket controls</h2><form method="post" action="/owner/support/${ticket.id}/manage"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="revision" value="${ticket.revision}"><div class="field-grid"><div><label>Priority</label><select name="value">${['low','normal','high','urgent'].map(value=>`<option value="${value}"${ticket.priority===value?' selected':''}>${value.toUpperCase()}</option>`).join('')}</select><button class="btn secondary small" name="action" value="priority">Save priority</button><label>Másik ügyintéző Discord-ID-je</label><input name="assignee_id" inputmode="numeric" maxlength="22"><button class="btn secondary small" name="action" value="assign">Felelős kijelölése</button></div><div><label>Status</label><select name="status_value"><option value="open"${ticket.status === 'open' ? ' selected' : ''}>Open</option><option value="pending"${ticket.status === 'pending' ? ' selected' : ''}>Pending</option><option value="closed"${ticket.status === 'closed' ? ' selected' : ''}>Closed</option></select><button class="btn secondary small" name="action" value="status">Save status</button></div></div><label>Lezárás indoka • lezárásnál kötelező</label><textarea name="close_reason" maxlength="1000">${escapeHtml(ticket.close_reason||'')}</textarea><div class="actions"><button class="btn green" name="action" value="claim">Claim ticket</button><button class="btn secondary" name="action" value="unclaim">Unassign</button></div><button class="btn secondary" name="action" value="sync">Discord-szinkron javítása</button>${['closed','deleting'].includes(ticket.status)?'<label>Törlés megerősítése: TORLES</label><input name="confirmation" maxlength="6" autocomplete="off"><button class="btn red" name="action" value="delete">Ticket törlése</button>':''}</form></section><section class="card section"><h2>Internal note</h2><form method="post" action="/owner/support/${ticket.id}/note"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><textarea name="content" maxlength="4000" required placeholder="The customer cannot see this note."></textarea><button class="btn" type="submit">Save internal note</button></form></section></div><section class="card section" data-support-composer${ticket.status==='closed'?' hidden':''}><h2>Válasz az ügyfélnek</h2><form method="post" action="/support/${ticket.id}/reply"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><textarea name="content" maxlength="4000" required></textarea><button class="btn green" type="submit">Válasz küldése</button></form></section><div class="record-list" style="margin-top:18px" data-support-messages data-count="${messages.length}">${messagesHtml || '<div class="notice">No messages yet.</div>'}</div><div class="actions">${ticketData.previous?`<a class="btn secondary" href="/owner/support/${ticket.id}?before=${escapeHtml(ticketData.previous)}">Korábbi üzenetek</a>`:''}${ticketData.historyPage?`<a class="btn" href="/owner/support/${ticket.id}">Legfrissebb üzenetek</a>`:''}</div></div>`;
  return layout(`Owner Support #${ticket.id}`, content, session, null);
}
async function notificationsPage(session) {
  const en = (session?.language || 'en') !== 'hu';
  const notifications = await listNotifications(session.user.id);
  await markNotificationsRead(session.user.id);
  const rows = notifications.map((item) => `<a class="record" href="${escapeHtml(item.link || '/support')}" style="text-decoration:none"><div><strong>${escapeHtml(item.title)}</strong><div class="muted">${escapeHtml(item.body)}</div></div><span class="badge ${item.read_at ? '' : 'ultimate'}">${item.read_at ? (en ? 'READ' : 'OLVASOTT') : (en ? 'NEW' : 'ÚJ')}</span></a>`).join('') || `<div class="notice">${en ? 'You have no notifications.' : 'Nincs értesítésed.'}</div>`;
  return layout(en ? 'Notifications' : 'Értesítések', `<div class="page-head"><div><div class="section-kicker">NEXA NOTIFICATION CENTER</div><h1>${en ? 'Notifications' : 'Értesítések'}</h1></div><a class="btn secondary" href="/dashboard">← Dashboard</a></div><div class="record-list">${rows}</div>`, session, null);
}

async function readBody(request) {
  return new URLSearchParams((await readRawBody(request, MAX_BODY_BYTES)).toString('utf8'));
}

async function readRawBody(request, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('Túl nagy kérés');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function validChannelId(guild, value, categoriesOnly = false) {
  if (!value) return null;
  const channel = guild.channels.cache.get(value);
  if (!channel) return null;
  if (categoriesOnly) return channel.type === ChannelType.GuildCategory ? channel.id : null;
  return channel.isTextBased?.() && !channel.isThread?.() ? channel.id : null;
}

function validVoiceId(guild, value) {
  if (!value) return null;
  const channel = guild.channels.cache.get(value);
  return channel?.type === ChannelType.GuildVoice ? channel.id : null;
}

function validRoleId(guild, value) {
  if (!value) return null;
  const role = guild.roles.cache.get(value);
  return role && role.id !== guild.id && !role.managed ? role.id : null;
}

function validRoleIds(guild, values, limit = 20) {
  return [...new Set((Array.isArray(values) ? values : [values])
    .map((value) => validRoleId(guild, value))
    .filter(Boolean))].slice(0, limit);
}

function configFromForm(guild, form, actor = null) {
  const current = getGuildConfig(guild.id);
  if (form.has('levelVersion') && form.get('levelVersion') !== levelVersion(current)) {
    throw validationFailure('A szintbeállítások időközben változtak. Frissítsd az oldalt mentés előtt.', 'community');
  }
  const rewardRoles = form.has('community_rewardRoles') ?
    form.get('community_rewardRoles').split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const match = /^(\d+)\s*:\s*(\d{16,22})$/.exec(line.trim());
      if (!match) throw validationFailure('Minden jutalomhoz válassz szintet és rangot.', 'community');
      return { level: Number(match[1]), roleId: match[2] };
    }) : current.community.rewardRoles;
  const xpSetting = (key, min, max) => {
    const field = 'community_' + key;
    const value = Number(form.get(field) ?? current.community.activityXp[key] ?? current.community[key]);
    if (!Number.isInteger(value) || value < min || value > max) throw validationFailure(`A megadott érték ${min} és ${max} közötti egész szám legyen.`, field);
    return value;
  };
  const advancedTickets=ticketOptionsFromForm(form,current.tickets,id=>validRoleId(guild,id));
  const activityXp = { ...current.community.activityXp };
  if (form.has('activityXpPresent')) {
    for (const key of ['messages','voice','ignoreMuted','reactions']) activityXp[key] = form.has('community_' + key);
    for (const [key, range] of Object.entries(activityLimits)) activityXp[key] = xpSetting(key, ...range);
  }
  const panelChannelIds=[...new Set((form.getAll('channel_ticketPanels')||[]).map(id=>validChannelId(guild,id)).filter(Boolean))];
  const validPanelTypes=new Set([...BASE_TICKET_TYPES,...advancedTickets.customTypes.map(item=>item.key)]);
  const panelTypeEntries=panelChannelIds.map(channelId=>[channelId,[...new Set((form.getAll('ticket_panel_type_'+channelId)||[]).map(value=>String(value||'').trim()).filter(type=>validPanelTypes.has(type)))]]);
  if(panelTypeEntries.some(([,types])=>!types.length)){const error=new Error('Válassz legalább egy ügytípust minden ticketpanelhez.');error.configurationField='channel_ticketPanels';throw error;}
  const panelChannelTypes=Object.fromEntries(panelTypeEntries);
  const panelDescriptions=Object.fromEntries(panelChannelIds.map(channelId=>[channelId,String(form.get('ticket_panel_description_'+channelId)||'').trim().slice(0,1000)]).filter(([,description])=>description));
  const selectedPanelTypes=new Set(panelTypeEntries.flatMap(([,types])=>types));
  const enabledTicketTypes = panelChannelIds.length ? [...selectedPanelTypes] : getGuildConfig(guild.id).tickets.enabledTypes;
  const config = {
    language: form.get('language') === 'en' ? 'en' : 'hu',
    commandLanguage: ['auto', 'hu', 'en'].includes(form.get('commandLanguage')) ? form.get('commandLanguage') : 'en',
    modules: {
      protection: form.has('module_protection'),
      moderation: form.has('module_moderation'),
      tickets: form.has('module_tickets'),
      welcome: form.has('module_welcome'),
      levels: form.has('module_levels') || (!form.has('levelVersion') && !form.has('community_xpMin') && current.modules.levels),
      suggestions: form.has('module_suggestions'),
      customCommands: form.has('module_customCommands'),
      reactionRoles: form.has('module_reactionRoles'),
      giveaways: form.has('module_giveaways'),
      logging: form.has('module_logging'),
      shift: form.has('module_shift'),
      ai: form.has('module_ai'),
      tempVoice: form.has('module_tempVoice'),
      verification: form.has('module_verification'),
      starboard: form.has('module_starboard'),
      reminders: form.has('module_reminders'),
      automations:form.has('module_automations'),
      bvi: false
    },
    channels: {
      controlCenter: validChannelId(guild, form.get('channel_controlCenter')),
      ai: validChannelId(guild, form.get('channel_ai')),
      securityLogs: validChannelId(guild, form.get('raid_securityLogs') || form.get('channel_securityLogs')),
      logs: validChannelId(guild, form.get('channel_logs')),
      ticketPanel: (form.getAll('channel_ticketPanels')||[]).map(id=>validChannelId(guild,id)).filter(Boolean)[0] || validChannelId(guild, form.get('channel_ticketPanel')),
      ticketCategory: validChannelId(guild, form.get('channel_ticketCategory'), true),
      moderationPanel: validChannelId(guild, form.get('channel_moderationPanel')),
      welcome: validChannelId(guild, form.get('channel_welcome')),
      goodbye: validChannelId(guild, form.get('channel_goodbye')),
      warnings: validChannelId(guild, form.get('channel_warnings')),
      levels: form.has('channel_levels') ? validChannelId(guild, form.get('channel_levels')) : current.channels.levels,
      suggestions: validChannelId(guild, form.get('channel_suggestions')),
      shiftLogs: validChannelId(guild, form.get('channel_shiftLogs')),
      announcements: validChannelId(guild, form.get('channel_announcements')),
      verification: validChannelId(guild, form.get('channel_verification')),
      starboard: validChannelId(guild, form.get('channel_starboard')),
      tempVoiceLobby: validVoiceId(guild, form.get('channel_tempVoiceLobby')),
      tempVoiceCategory: validChannelId(guild, form.get('channel_tempVoiceCategory'), true)
    },
    roles: {
      staff: validRoleId(guild, form.get('role_staff')),
      auto: validRoleId(guild, form.get('role_human')),
      human: validRoleId(guild, form.get('role_human')),
      bot: validRoleId(guild, form.get('role_bot')),
      dashboard: validRoleId(guild, form.get('role_dashboard')),
      shift: validRoleId(guild, form.get('role_shift')),
      verified: validRoleId(guild, form.get('role_verified'))
    },
    messages: {
      welcome: form.get('message_welcome'),
      goodbye: form.get('message_goodbye'),
      levelUp: form.get('message_levelUp') ?? current.messages.levelUp,
      ticket: form.has('message_ticket') ? form.get('message_ticket') : current.messages.ticket
    },
    tickets: {
      ...advancedTickets,
      panelChannelIds,
      panelChannelTypes,
      panelDescriptions,
      enabledTypes: enabledTicketTypes,
      labels: Object.fromEntries(['support', 'application', 'report', 'purchase', 'partnership', 'other']
        .map((type) => [type, form.has(`ticket_label_${type}`) ? form.get(`ticket_label_${type}`) : current.tickets.labels[type]]))
    },
    protection: {
      mode: form.get('protection_mode'),
      timeoutMinutes: form.get('protection_timeoutMinutes'),
      strikeResetMinutes: form.get('protection_strikeResetMinutes'),
      timeoutAfter: form.get('protection_timeoutAfter'), kickAfter: form.get('protection_kickAfter'), banAfter: form.get('protection_banAfter'),
      spamLimit: form.get('protection_spamLimit'), spamWindowSeconds: form.get('protection_spamWindowSeconds'),
      mentionLimit:form.get('protection_mentionLimit'),emojiLimit:form.get('protection_emojiLimit'),capsPercent:form.get('protection_capsPercent'),
      raidJoinLimit:form.get('protection_raidJoinLimit'),freshRaidLimit:form.get('protection_freshRaidLimit'),raidWindowSeconds:form.get('protection_raidWindowSeconds'),freshAccountDays:form.get('protection_freshAccountDays'),
      allowedDomains:form.get('protection_allowedDomains'),
      sensitivity: form.get('protection_sensitivity'),
      spam: form.has('protection_spam'),
      flood: form.has('protection_spam'),
      massMention: form.has('protection_massMention'),
      invites: form.has('protection_invites'),
      links: form.has('protection_links'),
      scamLinks: form.has('protection_scamLinks'),
      badWords: form.has('protection_badWords'),
      capsSpam: form.has('protection_capsSpam'),
      emojiSpam: form.has('protection_emojiSpam'),
      repeatedMessage: form.has('protection_repeatedMessage'),
      raidDetection: form.has('protection_raidDetection'),
      freshAccounts: form.has('protection_freshAccounts'),
      antiNuke: form.has('protection_antiNuke'),
      channelGuard: form.has('protection_channelGuard'),
      roleGuard: form.has('protection_roleGuard'),
      moderationGuard: form.has('protection_moderationGuard'),
      webhookGuard: form.has('protection_webhookGuard'),
      deleteMessages: form.has('protection_deleteMessages'),
      warn: form.has('protection_warn'),
      timeout: form.has('protection_timeout'),
      kick: form.has('protection_kick'),
      ban: form.has('protection_ban'),
      lockdown: form.has('protection_lockdown'),
      blockedWords: String(form.get('protection_blockedWords') || '').split(','),
      whitelistRoles: form.getAll('protection_whitelistRoles').map((id) => validRoleId(guild, id)).filter(Boolean),
      whitelistChannels: form.getAll('protection_whitelistChannels').map((id) => validChannelId(guild, id)).filter(Boolean),
      whitelistUsers: String(form.get('protection_whitelistUsers') || '').split(/\s+/).filter((id) => /^\d{16,22}$/.test(id)),
      trustedBots: String(form.get('protection_trustedBots') || '').split(/\s+/).filter((id) => /^\d{16,22}$/.test(id))
    },
    community: {
      xpCooldownSeconds: xpSetting('xpCooldownSeconds', 15, 300),
      xpMin: xpSetting('xpMin', 1, 50),
      xpMax: xpSetting('xpMax', 1, 100),
      activityXp,
      announceLevelUps: form.has('levelVersion') ? form.has('community_announceLevelUps') : current.community.announceLevelUps,
      starboardThreshold: form.get('community_starboardThreshold'),
      selfRoles: form.getAll('role_selfRoles').map((id) => validRoleId(guild, id)).filter(Boolean),
      rewardRoles
    },
    shift: {
      trackBreaks: form.has('shift_trackBreaks'),
      showLeaderboard: form.has('shift_showLeaderboard')
    },
    ai: {
      serverMemory: form.has('ai_serverMemory'),
      personalMemory: form.has('ai_personalMemory'),
      maxMemories: form.get('ai_maxMemories'),
      systemPrompt: form.get('ai_systemPrompt')
    },
    documents: current.documents,
    applications: current.applications,
    chronoGuard: current.chronoGuard,
    branding: {
      title: form.get('branding_title'),
      primary: form.get('branding_primary'),
      accent: form.get('branding_accent'),
      logoUrl: form.get('branding_logoUrl'),
      welcomeImageUrl: form.get('branding_welcomeImageUrl'),
      goodbyeImageUrl: form.get('branding_goodbyeImageUrl'),
      ticketImageUrl: form.get('branding_ticketImageUrl'),
      announcementImageUrl: form.has('announcement_settings_present') ? form.get('branding_announcementImageUrl') : current.branding.announcementImageUrl,
      announcementColor: form.has('announcement_settings_present') ? form.get('branding_announcementColor') : current.branding.announcementColor,
      announcementFooter: form.has('announcement_settings_present') ? form.get('branding_announcementFooter') : current.branding.announcementFooter,
      announcementProfile: form.has('announcement_settings_present') ? form.has('branding_announcementProfile') : current.branding.announcementProfile,
      announcementTimestamp: form.has('announcement_settings_present') ? form.has('branding_announcementTimestamp') : current.branding.announcementTimestamp,
      announcementAutoMode: form.has('announcement_settings_present') ? form.get('branding_announcementAutoMode') : current.branding.announcementAutoMode,
      announcementAutoChannels: form.has('announcement_settings_present') ? form.getAll('branding_announcementAutoChannels').map(id=>validChannelId(guild,id)).filter(id=>id&&[ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(guild.channels.cache.get(id)?.type)) : current.branding.announcementAutoChannels
    },
    logging: {
      messageDelete: form.has('log_messageDelete'),
      messageEdit: form.has('log_messageEdit'),
      memberJoin: form.has('log_memberJoin'),
      memberLeave: form.has('log_memberLeave'),
      ban: form.has('log_ban'),
      timeout: form.has('log_timeout'),
      roleUpdate: form.has('log_roleUpdate'),
      channelUpdate: form.has('log_channelUpdate'),
      voiceJoin: form.has('log_voiceJoin'),
      voiceLeave: form.has('log_voiceLeave'),
      nicknameChange: form.has('log_nicknameChange'),
      invite: form.has('log_invite'),
      moderation: form.has('log_moderation'),
      automod: form.has('log_automod'),
      security: form.has('log_security')
    }
  };
  if (config.community.xpMin > config.community.xpMax) {
    throw validationFailure('A minimum XP nem lehet nagyobb a maximumnál.', 'community_xpMax');
  }
  const issue = rewardSettingsIssue(guild, actor, config, current.community.rewardRoles);
  if (issue) throw validationFailure(issue, 'community');
  return config;
}

function dashboardViewForField(field, fallback = 'settings') {
  void field;
  void fallback;
  return 'control';
}

function validationFailure(message, field = '') {
  const error = new Error(message);
  error.configurationField = field;
  error.statusCode = 400;
  return error;
}

function validateConfiguration(config, guildId = null) {
  if (guildId) {
    const lockedModules = Object.entries(config.modules)
      .filter(([key, enabled]) => key !== 'bvi' && enabled && !planAllowsModule(guildId, key))
      .map(([key]) => `${key} (${planName(MODULE_MINIMUM_PLAN[key])})`);
    if (lockedModules.length) throw validationFailure(`Your current subscription does not include: ${lockedModules.join(', ')}.`, `module_${lockedModules[0]?.split(' ')[0] || ''}`);
    if (!planAllows(guildId, 'ultimate') && (
      config.protection.raidDetection || config.protection.antiNuke || config.protection.lockdown ||
      config.protection.channelGuard || config.protection.roleGuard ||
      config.protection.moderationGuard || config.protection.webhookGuard
    )) {
      throw validationFailure('Anti-Raid Center, Anti-Nuke and instant server lockdown require the Ultimate subscription.', 'protection_raidDetection');
    }
  }
  const requirements = [];
  const need = (condition, field, label) => { if (condition) requirements.push({ field, label }); };
  need(config.modules.protection && !config.channels.securityLogs, 'channel_securityLogs', 'Security log channel');
  need(config.modules.moderation && !config.channels.moderationPanel, 'channel_moderationPanel', 'Moderation panel channel');
  need(config.modules.moderation && !config.channels.logs, 'channel_logs', 'Moderation log channel');
  need(config.modules.moderation && !config.roles.staff, 'role_staff', 'Staff role');
  need(config.modules.tickets && !config.channels.ticketPanel, 'channel_ticketPanel', 'Ticket panel channel');
  need(config.modules.tickets && !config.channels.ticketCategory, 'channel_ticketCategory', 'Ticket category');
  need(config.modules.tickets && !config.roles.staff && !config.tickets.agentRoleIds.length, 'role_staff', 'Ticket staff role');
  need(config.modules.welcome && !config.channels.welcome, 'channel_welcome', 'Welcome channel');
  need(config.modules.suggestions && !config.channels.suggestions, 'channel_suggestions', 'Suggestions channel');
  need(config.modules.shift && !config.channels.shiftLogs, 'channel_shiftLogs', 'Shift log channel');
  need(config.modules.shift && !config.roles.shift, 'role_shift', 'Shift role');
  need(config.modules.verification && !config.channels.verification, 'channel_verification', 'Verification channel');
  need(config.modules.verification && !config.roles.verified, 'role_verified', 'Verified member role');
  need(config.modules.starboard && !config.channels.starboard, 'channel_starboard', 'Starboard channel');
  need(config.modules.tempVoice && !config.channels.tempVoiceLobby, 'channel_tempVoiceLobby', 'Temporary voice lobby');
  need(config.modules.tickets && !config.tickets.enabledTypes.length, 'ticket_type_support', 'At least one enabled ticket type');
  if (requirements.length) {
    const unique = requirements.filter((item, index, array) => array.findIndex((other) => other.field === item.field) === index);
    throw validationFailure(`Complete the required setting${unique.length === 1 ? '' : 's'}: ${unique.map((item) => item.label).join(', ')}.`, unique[0].field);
  }
}
async function upsertPanel(channel, botId, titlePrefix, payload) {
  if(!channel?.guild?.id)throw new Error('Panel channel unavailable.');
  return require('./ticket-operations').withTicketLease('public-panel:'+channel.guild.id+':'+channel.id,async()=>{
  if (!channel?.isTextBased()) throw new Error('A beállított panelcsatorna nem érhető el vagy nem szöveges csatorna.');
  const titlePrefixes = Array.isArray(titlePrefix) ? titlePrefix : [titlePrefix];
  const ticketPayload=require('./platform-panels').ticketPayload;const isTicket=ticketPayload(payload);
  const componentIds = value => { const ids=[]; const walk=o=>{ if(!o||typeof o!=='object')return; if(typeof o.custom_id==='string')ids.push(o.custom_id); for(const v of Object.values(o))if(typeof v==='object')walk(v); }; walk(JSON.parse(JSON.stringify(value.components||[]))); return ids; };
  const expected = new Set(componentIds(payload));
  let existing = null;
  if (isTicket) {
    const registered = await dbQuery('SELECT message_id FROM nexabot_public_panels WHERE guild_id=$1 AND channel_id=$2', [channel.guild.id,channel.id]);
    const id = registered?.rows?.[0]?.message_id;
    if (id) {
      const known = await channel.messages.fetch({message:String(id),force:true}).catch(error=>{if(Number(error.code)!==10008)throw error;return null;});
      if (known?.author?.id===botId && ticketPayload(known)) existing=known;
    }
  }
  if (!existing) {
    const messages = await channel.messages.fetch({ limit: 50 });
    existing = messages?.find(message=>message.author.id===botId&&(isTicket?ticketPayload(message):expected.size?componentIds(message).some(id=>expected.has(id)):message.embeds.some(embed=>titlePrefixes.some(prefix=>embed.title?.startsWith(prefix)))));
  }
  if(existing){try{const message=await existing.edit(require('./next-design').prepareEdit(existing,payload,channel.guild.id));await require('./platform-panels').register(channel,message,payload);return message;}catch(error){if(Number(error.code)!==10008)throw error;}}
  const message=await channel.send({...payload,allowedMentions:{parse:[]}});await require('./platform-panels').register(channel,message,payload);return message;
  });
}

async function syncTicketPanels(guild, config, botUser) {
  if (!moduleEnabled(guild.id, 'tickets')) return;
  const channelIds=[...new Set([...(config.tickets.panelChannelIds||[]),config.channels.ticketPanel].filter(Boolean))];
  const errors=[];
  for(const channelId of channelIds){
    try {
    const channel=guild.channels.cache.get(channelId)||await guild.channels.fetch(channelId);
    if(!channel?.isTextBased?.())throw Error('Configured ticket channel unavailable: '+channelId);
    const selectedTypes=(config.tickets.panelChannelTypes?.[channelId]||[]).filter(type=>config.tickets.enabledTypes.includes(type)||type==='partnership'&&/partner/i.test(channel.name||''));
    const inferredTypes=/partner/i.test(channel.name||'')&&BASE_TICKET_TYPES.includes('partnership')?['partnership']:config.tickets.enabledTypes;
    const panelLanguage=config.language==='hu'||String(guild.preferredLocale||'').toLowerCase().startsWith('hu')?'hu':'en';
    const explicitTypes=Object.prototype.hasOwnProperty.call(config.tickets.panelChannelTypes||{},channelId);
    const payload=ticketPanel(config.tickets.panelDescriptions?.[channelId]||config.messages.ticket, panelLanguage, explicitTypes ? selectedTypes : inferredTypes, config.tickets.labels,config.tickets.customTypes,guild.id);
    await upsertPanel(channel,botUser.id,[panelLanguage==='en'?'📨 Contact center':'📨 Ügyintézési központ','🎫 Segítségkérés','🎫 Support tickets'],payload);
    } catch(error) { errors.push(error); }
  }
  try {
    const additional=await require('./platform-panels').refreshRegistered(guild,botUser.id,channelIds);
    if(additional.failed)errors.push(Error(additional.failed+' registered ticket panels could not be refreshed'));
    console.log('Ticket banner sync '+guild.id+': '+additional.updated+' additional panels, '+additional.failed+' errors.');
  } catch(error) { errors.push(error); }
  if(errors.length)throw new AggregateError(errors, 'One or more ticket panels could not be refreshed');
}

async function syncBrandingPanels(guild, config, botUser) {
  const result={updated:0,failed:0};
  const attempt=async (name,run)=>{try{await run();}catch(error){result.failed++;await recordError(error,{command:'branding_'+name,guildId:guild.id}).catch(()=>null);}};
  const editKnown=async (channelId,messageId,makePayload)=>{
    const channel=await guild.channels.fetch(String(channelId));
    if(!channel?.isTextBased?.()||channel.guild?.id!==guild.id)throw Error('Configured panel channel unavailable');
    const message=await channel.messages.fetch({message:String(messageId),force:true}).catch(error=>{if(Number(error.code)===10008)return null;throw error;});
    if(!message||message.author?.id!==botUser.id)return;
    const payload=await makePayload(message);
    if(!payload)return;
    await message.edit(require('./next-design').prepareEdit(message,payload,guild.id));result.updated++;
  };
  if(guild.id===require('./game-voice').GAMING_COMMUNITY_ID)await attempt('game_voice',async()=>{
    const settings=await require('./game-voice').getSettings(guild.id);
    if(!settings?.panel_channel_id||!settings.panel_message_id)return;
    const t=(en,hu)=>config.language==='en'?en:hu;
    await editKnown(settings.panel_channel_id,settings.panel_message_id,()=>require('./game-voice-discord').panelPayload(t,true,config.branding));
  });
  await attempt('role_panels',async()=>{
    const roles=await dbQuery('SELECT channel_id,message_id FROM nexabot_role_panels WHERE guild_id=$1',[guild.id]);
    for(const row of roles?.rows||[])await attempt('role_panel',()=>editKnown(row.channel_id,row.message_id,message=>{
      if(!message.embeds.length)return null;
      const embeds=message.embeds.map((embed,index)=>index?embed.toJSON():{...embed.toJSON(),color:parseInt(config.branding.primary.slice(1),16)});
      return {embeds,allowedMentions:{parse:[]}};
    }));
  });
  return result;
}

async function syncConfiguredPanels(guild, config, botUser, options = {}) {
  const panelConfig = {
    ...config,
    modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, moduleEnabled(guild.id, key)]))
  };
  const errors=[];
  const attempt=async run=>{try{await run();}catch(error){errors.push(error);}};
  const findChannel=async id=>guild.channels.cache.get(id)||await guild.channels.fetch(id);
  if (config.channels.controlCenter) await attempt(async()=>{
    await upsertPanel(await findChannel(config.channels.controlCenter),botUser.id,'🎛️',controlCenterPanel(panelConfig,dashboardUrl(guild.id)));
  });
  if (!options.skipTickets) await attempt(()=>syncTicketPanels(guild,config,botUser));
  if (moduleEnabled(guild.id,'moderation') && config.channels.moderationPanel) await attempt(async()=>{
    const channel=await findChannel(config.channels.moderationPanel);
    const roleName=config.roles.staff?guild.roles.cache.get(config.roles.staff)?.name:NAMES.staffRole;
    const payload=staffPanel(roleName||'Staff',config.language);
    payload.embeds[0].setColor(config.branding.primary);
    if(config.branding.logoUrl)payload.embeds[0].setThumbnail(config.branding.logoUrl);
    await upsertPanel(channel,botUser.id,'🛡️ NEXA',payload);
  });
  if (moduleEnabled(guild.id,'verification') && config.channels.verification) await attempt(async()=>{
    const channel=await findChannel(config.channels.verification);
    if(!channel?.isTextBased?.())throw Error('Configured verification channel unavailable');
    await upsertVerificationPanel(guild,channel,botUser.id);
  });
  if(errors.length)throw new AggregateError(errors,'One or more configured panels could not be refreshed');
}

async function syncAllTicketPanels(client) {
  const result={checked:0,failed:0};
  for(const guild of client.guilds.cache.values()){
    try{
      const config=getGuildConfig(guild.id);
      if(!moduleEnabled(guild.id,'tickets')||![...(config.tickets.panelChannelIds||[]),config.channels.ticketPanel].some(Boolean))continue;
      result.checked++;
      await syncTicketPanels(guild,config,client.user);
    }catch(error){
      result.failed++;
      await recordError(error,{command:'startup_ticket_panel_sync',guildId:guild.id}).catch(()=>null);
    }
  }
  return result;
}

function forceCommandLocale(node, language, depth = 0) {
  const locale = language === 'en' ? 'en-US' : 'hu';
  // Only the root command name is replaced. Subcommand and option names remain
  // canonical so every existing command handler keeps working in both modes.
  if (depth === 0 && node.name_localizations?.[locale]) node.name = node.name_localizations[locale];
  if (node.description_localizations?.[locale]) node.description = node.description_localizations[locale];
  delete node.name_localizations;
  delete node.description_localizations;
  for (const choice of node.choices || []) {
    if (choice.name_localizations?.[locale]) choice.name = choice.name_localizations[locale];
    delete choice.name_localizations;
  }
  for (const option of node.options || []) forceCommandLocale(option, language, depth + 1);
  return node;
}

async function syncGuildCommandLanguage(guild, language = 'auto') {
  if (!guild?.commands) return;
  const gameVoice = require('./game-voice-discord').buildCommand({ guild: true, gamingCommunity: guild.id === require('./game-voice').GAMING_COMMUNITY_ID }).toJSON();
  const customCommands = await require('./next-commands').definitions(guild.id);
  if (language === 'auto') {
    await guild.commands.set([gameVoice, ...customCommands]);
    await syncMdtGuildCommand(guild);
    return;
  }
  const { localizeCommandJson } = require('./command-localizations');
  const { buildSecurityCommand } = require('./security');
  const { buildAiCommand } = require('./ai');
  const { buildShiftCommand } = require('./shifts');
  const { buildHelpCommand } = require('./help');
  const { buildChronoGuardCommand } = require('./chronoguard');
  const { buildAegisCommand } = require('./aegis');
  const { buildSupportSetupCommand } = require('./support-server');
  const { buildCommand: buildStaffTaskCommand } = require('./staff-workflow');
  const { engagementCommands } = require('./engagement');
  const { moderationCommands } = require('./moderation');
  const { communityCommands } = require('./community');
  const commands = [buildTicketCommand(),
    buildSettingsCommand(), ...buildRpCommands(), buildSecurityCommand(), buildAiCommand(),
    buildShiftCommand(), buildHelpCommand(), buildChronoGuardCommand(), buildAegisCommand(), buildStaffTaskCommand(),
    ...engagementCommands(), require('./platform-moderation').command(), ...moderationCommands(), ...communityCommands()
  ];
  try {
    await requireBelvGuild(guild.id);
    commands.push(buildMdtCommand());
    const belvMdt = require('./belv-mdt');
    if (guild.id === belvMdt.BELV_GUILD_ID) {
      commands.push(belvMdt.buildBelvRosterCommand(), require('./belv-discipline').buildCommand(), require('./belv-kio').buildCommand());
    }
  } catch (error) { if (error.status !== 403) throw error; }
  if (guild.id === SUPPORT_GUILD_ID) commands.push(buildSupportSetupCommand());
  const payload = commands.map((command) => forceCommandLocale(localizeCommandJson(command.toJSON()), language));
  payload.push(forceCommandLocale(gameVoice, language), ...customCommands);
  await guild.commands.set(payload);
}

async function exchangeCode(code) {
  const body = new URLSearchParams({
    client_id: process.env.CLIENT_ID,
    client_secret: process.env.DISCORD_CLIENT_SECRET,
    grant_type: 'authorization_code',
    code,
    redirect_uri: oauthRedirectUri()
  });
  const response = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  if (!response.ok) throw new Error('A Discord nem fogadta el a belépési kódot.');
  return response.json();
}

async function discordApi(path, accessToken) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) throw new Error('A Discord-fiók adatait nem sikerült lekérni.');
  return response.json();
}

function defaultHealthSnapshot(client) {
  const ready = Boolean(client.isReady());
  const startup = process.uptime() < 180;
  return {
    name: 'NexaBot',
    version: '25.8.4',
    healthy: ready || startup,
    status: ready ? 'online' : startup ? 'starting' : 'offline',
    guilds: client.guilds?.cache?.size || 0,
    uptimeSeconds: Math.floor(process.uptime()),
    discord: {
      ready,
      ping: Number.isFinite(client.ws?.ping) ? client.ws.ping : -1
    },
    database: databaseHealth()
  };
}

function powerPage(session, state, message = '') {
  const en = session.language === 'en';
  const t = (english, hungarian) => en ? english : hungarian;
  const power = require('./next-power');
  const label = state.paused ? t('Turn NEXA back on','NEXA visszakapcsolása') :
    t('Turn off NEXA and its protections','NEXA és a védelem kikapcsolása');
  return layout('NEXA · '+t('Master switch','Főkapcsoló'),`
    <div class="page-head"><div><h1>NEXA · ${t('Master switch','Főkapcsoló')}</h1>
    <p>${t('Applies to all connected servers','Az összes csatlakozott szerverre érvényes')}</p></div></div>
    <section class="card section"><h2>${state.paused?t('Paused','Kikapcsolva'):t('Enabled','Bekapcsolva')}</h2>
    ${message?`<p class="notice warn">${escapeHtml(message)}</p>`:''}
    <p>${t('Turning off disconnects the bot and pauses its protections, automations, commands and ticket AI. The web switch remains accessible.',
      'A kikapcsolás bontja a bot Discord-kapcsolatát, leállítja a NEXA védelmét, automatizálásait, parancsait és a ticket AI-t. A webes kapcsoló elérhető marad.')}</p>
    <form method="post" action="${power.PATH}" data-no-draft>
      <input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">
      <button class="btn ${state.paused?'green':'red'}" name="paused" value="${state.paused?'no':'yes'}">${label}</button>
    </form>
    ${state.paused?'':`<p><a href="/owner">${t('Back to Owner Center','Vissza az Owner Centerhez')}</a></p>`}
    </section>`,session);
}

async function handlePower(request,response,url,onPowerChanged) {
  const power=require('./next-power');
  const signedKey=process.env.SESSION_SECRET||sessionSigningKey;
  const secure=rootUrl().startsWith('https://');
  const regular=sessionFor(request);
  let scoped=power.authenticate(cookies(request)[power.COOKIE],signedKey);
  let setCookie=null;
  if (regular && !isBotOwner(regular.user.id)) {
    return sendHtml(response,403,errorPage('NEXA · Főkapcsoló','A főkapcsolót csak a fő botowner kezelheti.',regular));
  }
  if (!scoped && regular && request.method==='GET') {
    const value=power.issue(regular.user.id,regular.language,signedKey);
    scoped=power.authenticate(value,signedKey);
    setCookie=power.cookie(value,secure);
  }
  if (!scoped) return redirect(response,'/login?returnTo='+encodeURIComponent(power.PATH));
  const ownerSession={...regular,...scoped};
  if (request.method==='GET') {
    return sendHtml(response,200,powerPage(ownerSession,power.state()),{'Cache-Control':'no-store',...(setCookie?{'Set-Cookie':setCookie}:{})});
  }
  if (request.method!=='POST') return sendHtml(response,405,errorPage('NEXA · Főkapcsoló','Érvénytelen HTTP-művelet.',ownerSession));
  const form=await readBody(request);
  if (form.get('csrf')!==scoped.csrf) return sendHtml(response,403,errorPage('NEXA · Főkapcsoló','Frissítsd az oldalt, majd próbáld újra.',ownerSession));
  const desired=form.get('paused');
  if (!['yes','no'].includes(desired)) return sendHtml(response,400,powerPage(ownerSession,power.state(),'Érvénytelen kapcsolóállapot.'));
  try {
    const previous=power.state();
    const next=await power.set(scoped.user.id,desired==='yes');
    if (previous.paused!==next.paused) response.once('finish',()=>onPowerChanged?.());
    return redirect(response,url.pathname,null,303);
  } catch (error) {
    return sendHtml(response,error.status||503,powerPage(ownerSession,power.state(),'A kapcsolóállapot nem került mentésre. Ellenőrizd az adatbázist.'),{'Cache-Control':'no-store'});
  }
}

async function handleRequest(client, request, response, healthProvider = null, onPowerChanged = null) {
  const url = new URL(request.url, rootUrl());
  const power=require('./next-power');
  if(url.pathname===power.PATH)return handlePower(request,response,url,onPowerChanged);
  if(power.isPaused()&&!['/health','/health/live','/login','/oauth/callback','/logout'].includes(url.pathname)){
    const session=sessionFor(request);
    if(isBotOwner(session?.user.id)&&request.method==='GET')return redirect(response,power.PATH);
    return sendHtml(response,503,layout('NEXA · Szünetel',`<section class="card section"><h1>NEXA szünetel</h1>
      <p>A tulajdonos leállította a NEXA működését.</p><a href="${power.PATH}">Tulajdonosi főkapcsoló</a></section>`,null),
      {'Cache-Control':'no-store'});
  }
  const observerAsset = url.pathname === '/assets/nexa-eh-observer.js' || url.pathname.startsWith('/assets/eh-ocr/');
  if (observerAsset && await require('./emergency-hamburg-assets').serve(request, response, url.pathname, baseHeaders)) return;
  if(request.method==='GET'&&mdtWebAssets[url.pathname]){const asset=mdtWebAssets[url.pathname];response.writeHead(200,{'Content-Type':asset.type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return response.end(asset.body);}
  if(request.method==='GET'&&url.pathname==='/mdt')return redirect(response,'/mdt-web');
  if(request.method==='GET'&&url.pathname===networkAuth.PREFIX+'/auth/start'){try{if(!rateAllowed(request))return sendJson(response,429,{ok:false,error:'Túl sok belépési kérés.'});const flow=await networkAuth.startFlow(url.searchParams),existing=sessionFor(request);return redirect(response,existing?await networkAuth.completeFlow(flow,existing.user):'/login?mdt_flow='+encodeURIComponent(flow));}catch(error){return sendJson(response,error.status||503,{ok:false,error:error.status?error.message:'A NEXA MDT belépése most nem elérhető.'});}}
  if(url.pathname.startsWith(networkAuth.PREFIX+'/'))return handleNetworkApi(client,request,response,url);
  if (url.pathname.startsWith(MDT_LOADER_PREFIX)) return serveMdtLoader(client, request, response, url, rootUrl(), buildMdtClientScript);
  if (url.pathname.startsWith(MDT_API_PREFIX + '/')) return handleMdtApi(client, request, response, url);
  if (request.method === 'POST' && url.pathname === '/webhooks/stripe') {
    const rawBody = await readRawBody(request, 1_000_000);
    if (!verifyWebhookSignature(rawBody, request.headers['stripe-signature'])) {
      return sendJson(response, 400, { received: false, error: 'Érvénytelen Stripe aláírás.' });
    }
    let event;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
      await processStripeEvent(event);
      return sendJson(response, 200, { received: true });
    } catch (error) {
      await recordError(error, { command: `stripe_webhook:${event?.type || 'parse'}` });
      return sendJson(response, 500, { received: false });
    }
  }
  const session = sessionFor(request);
  if (session) {
    const referencedGuildId=url.pathname.match(/(?:^|\/)(\d{16,22})(?=\/|$)/)?.[1] || url.searchParams.get('guild') || url.searchParams.get('guildId');
    if(referencedGuildId){
      const referencedGuild=client.guilds.cache.get(referencedGuildId);
      const settings = getOwnerSettings();
      if(guildHiddenFromUser(settings,referencedGuildId,session.user.id,referencedGuild?.ownerId) || (referencedGuild && isOwnerUser(session.user.id) && !ownerCanSeeGuild(session.user.id,referencedGuildId,settings,referencedGuild.ownerId)))return sendHtml(response,404,errorPage('A szerver nem található','Ez a szerver ezen a fiókon nem érhető el.',session));
    }
    const requestedLanguage = url.searchParams.get('lang');
    if (requestedLanguage === 'en' || requestedLanguage === 'hu') session.language = requestedLanguage;
    else if (!session.language) session.language = 'en';
    if (url.pathname !== '/language') session.currentPath = url.pathname;
  }

  if (request.method === 'GET' && url.pathname === '/language') {
    const language = url.searchParams.get('lang') === 'hu' ? 'hu' : 'en';
    const requestedReturn = String(url.searchParams.get('return') || (session ? '/dashboard' : '/'));
    const destination = requestedReturn.startsWith('/') && !requestedReturn.startsWith('//') ? requestedReturn : (session ? '/dashboard' : '/');
    if (session) session.language = language;
    return redirect(response, destination, languageCookie(language), 303);
  }

  if(request.method==='GET'&&url.pathname==='/assets/nexa-next.js')return sendJavaScript(response,200,require('./next-ui').client);
  if(url.pathname==='/workflows'&&await require('./next-marketplace').route(client,request,response,url,session,{sendHtml,readBody,redirect,layout,errorPage}))return;
  if(url.pathname==='/changelog'&&await require('./next-public').route(client,request,response,url,session,{sendHtml,readBody,redirect,layout,errorPage}))return;
  if(request.method==='GET'&&url.pathname==='/assets/nexa-operations.js')return sendJavaScript(response,200,require('./platform-client'));
  if (request.method === 'GET' && ['/assets/nexa-start-shield.webp', '/assets/nexa-start-mark.webp'].includes(url.pathname)) {
    const artwork = await require('node:fs/promises').readFile(require('node:path').resolve('.' + url.pathname));
    response.writeHead(200, baseHeaders({ 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400' }));
    return response.end(artwork);
  }
  if (request.method === 'GET' && url.pathname === '/assets/nexa-music.js') {
    const script = await require('node:fs/promises').readFile(require('node:path').resolve('assets', 'nexa-music.js'));
    return sendJavaScript(response, 200, script);
  }
  if (request.method === 'GET' && url.pathname === '/assets/nexa-dashboard.js') {
    return sendJavaScript(response, 200, dashboardClientScript());
  }
  if (request.method === 'GET' && url.pathname === '/health/live') {
    return sendJson(response, 200, { name: 'NexaBot', live: true, uptimeSeconds: Math.floor(process.uptime()) });
  }
  if (request.method === 'GET' && url.pathname === '/health') {
    const current = healthProvider ? await healthProvider() : defaultHealthSnapshot(client);
    const safeHealth = {
      ...current,
      database: current.database ? {
        configured: current.database.configured,
        persistent: current.database.persistent,
        state: current.database.state
      } : undefined
    };
    return sendJson(response, current.healthy ? 200 : 503, safeHealth);
  }
  if (!rateAllowed(request)) return sendHtml(response, 429, errorPage('Túl sok kérés', 'Várj egy percet, majd próbáld újra.', session));
  if (request.method === 'GET' && url.pathname === '/') {
    const promoted = await require('./home-servers').list(client).catch((error) => {
      recordError(error, { command: 'home_server_list' }).catch(() => null);
      return [];
    });
    return sendHtml(response, 200, landing(client, session, publicLanguage(url, request), promoted), publicLanguageHeaders(url));
  }
  if (request.method === 'GET' && url.pathname === '/platform') return sendHtml(response, 200, publicInfoPage('platform', session, publicLanguage(url, request)), publicLanguageHeaders(url));
  if (request.method === 'GET' && url.pathname === '/commands') return sendHtml(response, 200, publicInfoPage('commands', session, publicLanguage(url, request)), publicLanguageHeaders(url));
  if (request.method === 'GET' && url.pathname === '/pricing') return redirect(response, `/subscriptions${url.search || ''}`, null, 301);
  if (request.method === 'GET' && url.pathname === '/subscriptions') return sendHtml(response, 200, pricingPage(session, publicLanguage(url, request)), publicLanguageHeaders(url));
  if (request.method === 'GET' && url.pathname === '/tudaskozpont') return sendHtml(response, 200, knowledgeBasePage(session, publicLanguage(url, request)), publicLanguageHeaders(url));
  if (request.method === 'GET' && url.pathname === '/privacy') return sendHtml(response, 200, publicInfoPage('privacy', session, publicLanguage(url, request)), publicLanguageHeaders(url));
  if (request.method === 'GET' && url.pathname === '/terms') return sendHtml(response, 200, publicInfoPage('terms', session, publicLanguage(url, request)), publicLanguageHeaders(url));
  if (request.method === 'GET' && url.pathname === '/login') {
    if (!process.env.DISCORD_CLIENT_SECRET) {
      return sendHtml(response, 503, errorPage('A webes belépés még nincs bekapcsolva', 'A Renderben add hozzá a DISCORD_CLIENT_SECRET környezeti változót.'));
    }
    const state = randomToken(24);
    const mdtFlow=url.searchParams.get('mdt_flow');
    if(mdtFlow&&!/^[a-zA-Z0-9_-]{32}$/.test(mdtFlow))return sendJson(response,400,{error:'Érvénytelen MDT-belépési folyamat.'});
    for(const[key,value]of oauthStates)if((typeof value==='object'?value.expiresAt:value)<Date.now())oauthStates.delete(key);
    const returnTo=url.searchParams.get('returnTo')||'';
    const safeReturnTo = returnTo===power.PATH ? power.PATH : hamburgReturnTo(returnTo) || (/^(?:\/dashboard\/guild\/\d{16,22}\/music|\/helpdesk(?:\/\d{16,22}(?:\/\d{1,19})?)?|\/case\/\d{16,22}\/\d{1,19}|\/network\/events\/[a-f0-9]{16})$/.test(returnTo) ? returnTo : null);
    oauthStates.set(state, {expiresAt:Date.now() + 10 * 60 * 1000,mdtFlow:mdtFlow||null,returnTo:safeReturnTo});
    const authorize = new URL('https://discord.com/oauth2/authorize');
    authorize.search = new URLSearchParams({
      client_id: process.env.CLIENT_ID,
      redirect_uri: oauthRedirectUri(),
      response_type: 'code',
      scope: 'identify guilds',
      state
    });
    return redirect(response, authorize.toString());
  }
  if (request.method === 'GET' && url.pathname === '/oauth/callback') {
    const state = url.searchParams.get('state');
    const oauthState=state?oauthStates.get(state):null;
    const expiresAt = typeof oauthState==='object'?oauthState?.expiresAt:oauthState;
    if (!state || !expiresAt || expiresAt < Date.now()) {
      return sendHtml(response, 400, errorPage('Sikertelen belépés', 'A belépési kérés lejárt vagy érvénytelen. Próbáld újra.'));
    }
    oauthStates.delete(state);
    try {
      const code = url.searchParams.get('code');
      if (!code) throw new Error('A Discord-belépést megszakították vagy elutasították.');
      const token = await exchangeCode(code);
      const [user, guilds] = await Promise.all([
        discordApi('/users/@me', token.access_token),
        discordApi('/users/@me/guilds', token.access_token)
      ]);
      const sid = randomToken();
      const storedLanguage = cookies(request).nexabot_language === 'hu' ? 'hu' : 'en';
      sessions.set(sid, { user, guilds, language: storedLanguage, csrf: randomToken(20), expiresAt: Date.now() + SESSION_AGE_MS });
      return redirect(response, oauthState?.mdtFlow?await networkAuth.completeFlow(oauthState.mdtFlow,user):oauthState?.returnTo?oauthState.returnTo:isOwnerUser(user.id) ? '/owner' : '/dashboard', sessionCookie(sid));
    } catch (error) {
      return sendHtml(response, 502, errorPage('Sikertelen Discord-belépés', error.message));
    }
  }
  if (request.method === 'GET' && url.pathname === '/logout') {
    const sid = verifiedSessionId(cookies(request).nexabot_session);
    if (sid) sessions.delete(sid);
    return redirect(response, '/', [sessionCookie('', 0),power.cookie('',rootUrl().startsWith('https://'))]);
  }
  if ((url.pathname.startsWith('/dashboard') || url.pathname.startsWith('/owner') || url.pathname.startsWith('/billing') || url.pathname.startsWith('/support') || url.pathname.startsWith('/notifications') || url.pathname.startsWith('/profile')) && !session) {
    if (/^\/dashboard\/guild\/\d{16,22}\/music\/state$/.test(url.pathname)) {
      return sendJson(response, 401, { error: 'Sign in again / Jelentkezz be újra.' });
    }
    const destination = /^\/dashboard\/guild\/\d{16,22}\/music$/.test(url.pathname)
      ? url.pathname : hamburgReturnTo(url.pathname + url.search);
    return redirect(response, destination ? `/login?returnTo=${encodeURIComponent(destination)}` : '/login');
  }
  const networkHelpers = {
    sendHtml: (res, code, body, headers = {}) => sendHtml(res, code, body, { ...publicLanguageHeaders(url), ...headers }),
    sendJson, readBody, redirect, errorPage, escapeHtml,
    layout: (title, body, viewer, branding, language, section) => layout(title, body, viewer, branding, language, section, url.pathname),
    guildHiddenFromUser, ownerCanSeeGuild, userCanManageGuild, planName,
    pageLanguage: url.searchParams.has('lang') ? publicLanguage(url, request) : session?.language || publicLanguage(url, request)
  };
  if (await require('./home-servers').route(client, request, response, url, session, networkHelpers)) return;
  if (await require('./network-owner').route(client, request, response, url, session, networkHelpers)) return;
  if (await require('./network-discover').route(client, request, response, url, session, networkHelpers)) return;
  if (await require('./network-events').route(client, request, response, url, session, networkHelpers)) return;
  if (await require('./network-mirror').route(client, request, response, url, session, networkHelpers)) return;
  if (await require('./network-partner').handlePartnerStudioRequest(client, request, response, url, session, networkHelpers)) return;
  if (HAMBURG_PAGE.test(url.pathname)) {
    const observerHeaders = require('./emergency-hamburg-assets').pageHeaders(baseHeaders());
    if (await require('./emergency-hamburg-web').route(client, request, response, url, session, { ...networkHelpers, observerHeaders })) return;
  }
  const caseEntry=url.pathname.match(/^\/case\/(\d{16,22})\/(\d{1,19})$/);if(caseEntry){if(!session)return redirect(response,'/login?returnTo='+encodeURIComponent(url.pathname));try{if(request.method!=='GET')return sendHtml(response,405,errorPage('Method not allowed','Use GET.',session));const guild=client.guilds.cache.get(caseEntry[1]);if(!guild)throw Object.assign(new Error('Server unavailable'),{status:404});await require('./platform-core').member(guild,session.user.id);const ticket=(await require('./platform-core').query('SELECT owner_id FROM nexabot_tickets WHERE guild_id=$1 AND id=$2',[guild.id,caseEntry[2]])).rows[0];if(!ticket)throw Object.assign(new Error('Ticket not found'),{status:404});if(ticket.owner_id===session.user.id)return redirect(response,'/helpdesk/'+guild.id+'/'+caseEntry[2]);await require('./platform-tickets').get(guild,session.user.id,caseEntry[2]);return redirect(response,'/dashboard/guild/'+guild.id+'/operations/tickets/'+caseEntry[2]);}catch(error){return sendHtml(response,error.status||503,errorPage('NEXA case',error.status?error.message:'Case unavailable.',session));}}
  if(await require('./next-community-web').route(client,request,response,url,session,{sendHtml,readBody,redirect,layout,errorPage}))return;
  if(url.pathname==='/owner/templates'&&await require('./next-marketplace').route(client,request,response,url,session,{sendHtml,readBody,redirect,layout,errorPage}))return;
  if(url.pathname==='/owner/releases'&&await require('./next-public').route(client,request,response,url,session,{sendHtml,readBody,redirect,layout,errorPage}))return;
  if (request.method === 'GET' && url.pathname === '/profile') {
    return sendHtml(response, 200, await profilePage(client, session));
  }
  if (request.method === 'GET' && url.pathname === '/notifications') {
    return sendHtml(response, 200, await notificationsPage(session));
  }
  const apiSupportMatch = url.pathname.match(/^\/api\/support\/(\d+)$/);
  if (request.method === 'GET' && apiSupportMatch) {
    if (!session) return sendJson(response, 401, { error: 'Authentication required.' });
    const ticketData = await getWebTicket(apiSupportMatch[1], session.user.id, isOwnerUser(session.user.id),url.searchParams.get('before'));
    if (!ticketData) return sendJson(response, 404, { error: 'Ticket not found.' });
    return sendJson(response, 200, {
      ticket: {
        id: ticketData.ticket.id,
        subject: ticketData.ticket.subject,
        status: ticketData.ticket.status,
        priority: ticketData.ticket.priority,
        assigned_name: ticketData.ticket.assigned_name || null,
        updated_at: ticketData.ticket.updated_at,
        rating: ticketData.ticket.rating || null, close_reason: ticketData.ticket.close_reason || null, metrics: ticketData.ticket.metrics, discord_state: ticketData.ticket.discord_state, revision: ticketData.ticket.revision,
        ai_active: ticketData.ticket.ai_state === 'active' && !ticketData.ticket.assigned_to && !ticketData.ticket.first_response_at
      },
      previous:ticketData.previous,
      messages: ticketData.messages.map((message) => ({
        id: message.id,
        author_name: message.author_name,
        source: message.source,
        content: message.content,
        internal: Boolean(message.internal), discord_state: message.discord_state,
        created_at: message.created_at
      }))
    });
  }
  if (request.method === 'GET' && url.pathname === '/support') {
    return sendHtml(response, 200, await webSupportPage(session, url.searchParams.get('created') === '1' ? 'A ticket létrejött a hivatalos Support szerveren.' : ''));
  }
  if (request.method === 'POST' && url.pathname === '/support') {
    try {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      const subject = String(form.get('subject') || '').trim().slice(0, 100);
      const content = String(form.get('content') || '').trim().slice(0, 4000);
      const allowedCategories = new Set(['technical', 'bug', 'billing', 'partnership', 'other']);
      const category = allowedCategories.has(form.get('category')) ? form.get('category') : 'other';
      const priority = ['low', 'normal', 'high', 'urgent'].includes(form.get('priority')) ? form.get('priority') : 'normal';
      if (subject.length < 3 || content.length < 5) throw new Error('Adj meg értelmes témát és részletes üzenetet.');
      const ticket = await createWebTicket(client, session.user, { subject, category, content, priority, clientKey: form.get('request_key') || null, aiConsent: form.get('ai_consent') === '1', aiProvider: form.get('ai_provider'), language: session.language, formData: { serverId: form.get('server_id'), steps: form.get('steps'), expected: form.get('expected') } });
      await recordAudit('web_support_create', { actorId: session.user.id, targetId: String(ticket.id) });
      return redirect(response, `/support/${ticket.id}`, null, 303);
    } catch (error) {
      await recordError(error, { command: 'web_support_create', userId: session.user.id });
      return sendHtml(response, 400, errorPage('A segítségkérés nem nyitható meg', error.message, session));
    }
  }
  const supportMatch = url.pathname.match(/^\/support\/(\d+)(?:\/(reply|rate|transcript|human))?$/);
  if (supportMatch) {
    const ticketData = await getWebTicket(supportMatch[1], session.user.id, isOwnerUser(session.user.id),request.method==='GET'?url.searchParams.get('before'):null);
    if (!ticketData) return sendHtml(response, 404, errorPage('A ticket nem található', 'Ehhez az ügyhöz nincs hozzáférésed.', session));
    if(request.method==='GET'&&supportMatch[2]==='transcript') {
      const data=await getWebTicket(supportMatch[1],session.user.id,false);
      if(!data)return sendHtml(response,404,errorPage('A ticket nem található','Ehhez az ügyhöz nincs hozzáférésed.',session));
      const messages=await dbQuery('SELECT author_name,source,content,created_at FROM nexabot_web_support_messages WHERE ticket_id=$1 AND internal=FALSE ORDER BY id ASC',[data.ticket.id]);
      response.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':`attachment; filename="nexa-ticket-${data.ticket.id}.json"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return response.end(JSON.stringify({ticket:{id:data.ticket.id,subject:data.ticket.subject,status:data.ticket.status,closeReason:data.ticket.close_reason},messages:messages.rows},null,2));
    }
    if (request.method === 'GET' && !supportMatch[2]) return sendHtml(response, 200, await webSupportTicketPage(ticketData, session));
    if (request.method === 'POST' && supportMatch[2] === 'reply') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      const content = String(form.get('content') || '').trim().slice(0, 4000);
      if (content.length < 1 || ticketData.ticket.status === 'closed') return sendHtml(response, 400, errorPage('A válasz nem küldhető el', 'The message is empty or the ticket is already closed.', session));
      await addWebReply(client, ticketData.ticket, session.user, content);
      return redirect(response, `/support/${ticketData.ticket.id}`, null, 303);
    }
    if (request.method === 'POST' && supportMatch[2] === 'human') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      await requestWebHuman(client, ticketData.ticket.id, session.user.id);
      return redirect(response, `/support/${ticketData.ticket.id}`, null, 303);
    }
    if (request.method === 'POST' && supportMatch[2] === 'rate') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      await rateWebTicket(ticketData.ticket.id, session.user.id, form.get('rating'), form.get('comment'));
      return redirect(response, `/support/${ticketData.ticket.id}`, null, 303);
    }
  }
  if (request.method === 'GET' && url.pathname === '/billing') {
    return sendHtml(response, 200, await billingPage(client, session, url));
  }
  if (request.method === 'POST' && ['/billing/checkout', '/billing/portal'].includes(url.pathname)) {
    const wantsJson = String(request.headers.accept || '').toLowerCase().includes('application/json');
    const form = await readBody(request);
    if (form.get('csrf') !== session.csrf) {
      return wantsJson
        ? sendJson(response, 403, { ok: false, error: 'Lejárt a munkamenet. Frissítsd az oldalt, majd próbáld újra.' })
        : sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
    }
    const guildId = String(form.get('guild_id') || '').trim();
    const guild = client.guilds.cache.get(guildId);
    const oauthGuild = session.guilds.find((item) => item.id === guildId) || (guild && isOwnerUser(session.user.id) ? { id: guild.id, name: guild.name, permissions: '0' } : null);
    if (!guild || !(await userCanManageGuild(session, oauthGuild, guild))) {
      return wantsJson
        ? sendJson(response, 403, { ok: false, error: 'Ehhez a szerverhez nincs kezelői jogosultságod.' })
        : sendHtml(response, 403, errorPage('Nincs hozzáférésed', 'Ehhez a szerverhez nincs kezelői jogosultságod.', session));
    }
    try {
      if (url.pathname === '/billing/portal') {
        const subscription = getGuildSubscription(guildId);
        const portal = await createCustomerPortalSession(subscription?.customerId, rootUrl(), guildId);
        await recordAudit('billing_portal_open', { actorId: session.user.id, guildId });
        if (wantsJson) return sendJson(response, 200, { ok: true, url: portal.url });
        return redirect(response, portal.url, null, 303);
      }
      const current = getGuildSubscription(guildId);
      if (current && ['active', 'trialing', 'past_due'].includes(current.status)) {
        if (wantsJson) return sendJson(response, 409, { ok: false, error: 'Ehhez a szerverhez már tartozik aktív előfizetés. A módosításhoz nyisd meg a számlázási portált.' });
        return redirect(response, `/billing?guild=${encodeURIComponent(guildId)}&error=${encodeURIComponent('This server already has an active subscription. Use the customer portal to change or cancel it.')}`, null, 303);
      }
      const checkout = await createCheckoutSession({
        guildId,
        discordUserId: session.user.id,
        plan: form.get('plan'),
        cycle: form.get('cycle'),
        returnUrl: rootUrl()
      });
      await recordAudit('billing_checkout_create', { actorId: session.user.id, guildId, metadata: { plan: form.get('plan'), cycle: form.get('cycle') } });
      if (wantsJson) return sendJson(response, 200, { ok: true, url: checkout.url });
      return redirect(response, checkout.url, null, 303);
    } catch (error) {
      await recordError(error, { command: url.pathname, guildId, userId: session.user.id });
      if (wantsJson) return sendJson(response, 400, { ok: false, error: String(error.message || 'Stripe operation failed.').slice(0, 500) });
      return redirect(response, `/billing?guild=${encodeURIComponent(guildId)}&error=${encodeURIComponent(String(error.message || 'Stripe operation failed.').slice(0, 500))}`, null, 303);
    }
  }
  if (url.pathname.startsWith('/owner')) {
    if (!isOwnerUser(session.user.id)) {
      return sendHtml(response, 403, errorPage('Tulajdonosi hozzáférés szükséges', 'Ezt az oldalt kizárólag a BOT_OWNER_ID fiók nyithatja meg.', session));
    }
    const scopedOwnerRoute=url.pathname.match(/^\/owner\/(?:guild|architect|documents|document-studio|tgf-forge|chronoguard|aegis|shifts|erlc)\/(\d{16,22})(?:\/|$)/);
    if(scopedOwnerRoute&&!ownerCanSeeGuild(session.user.id,scopedOwnerRoute[1],getOwnerSettings(),client.guilds.cache.get(scopedOwnerRoute[1])?.ownerId)){
      return sendHtml(response,404,errorPage('A szerver nem található','Ehhez a szerverhez nincs Owner Center-hozzáférésed.',session));
    }
    if(url.pathname.startsWith('/owner/support')&&!isBotOwner(session.user.id)){
      return sendHtml(response,403,errorPage('Fő owner jogosultság szükséges','A központi Support-kezeléshez a fő owner jogosultsága kell.',session));
    }
    if(url.pathname==='/owner/diagnostics'&&['GET','POST'].includes(request.method)) {
      if(request.method==='POST'){const form=await readBody(request);if(form.get('csrf')!==session.csrf)return sendHtml(response,403,errorPage('Lejárt munkamenet','Frissítsd az oldalt.',session));}
      return sendHtml(response,200,await diagnosticsPage(client,session,{layout,escapeHtml},request.method==='POST'));
    }
    if(url.pathname==='/owner/support/options') {
      const guild=client.guilds.cache.get(SUPPORT_GUILD_ID);
      if(!guild)return sendHtml(response,404,errorPage('Support szerver nem elérhető','A bot nincs a hivatalos Support szerveren.',session));
      if(request.method==='GET')return sendHtml(response,200,layout('Support ügykezelési lehetőségek',`<div class="page-head"><div><h1>Support ügykezelési lehetőségek</h1></div><a class="btn secondary" href="/owner/support">← Support</a></div><section class="card section"><form method="post" action="/owner/support/options"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">${ticketAdvancedFields(getGuildConfig(guild.id).tickets,guild,escapeHtml)}<button class="btn green" type="submit">Ügykezelési lehetőségek mentése</button></form></section>`,session));
      if(request.method==='POST') {
        const form=await readBody(request);if(form.get('csrf')!==session.csrf)return sendHtml(response,403,errorPage('Lejárt munkamenet','Frissítsd az oldalt.',session));
        const current=getGuildConfig(guild.id),advanced=ticketOptionsFromForm(form,current.tickets,id=>validRoleId(guild,id));
        await setGuildConfig(guild.id,{...current,tickets:{...current.tickets,...advanced}});
        await recordAudit('support_workflow_options',{guildId:guild.id,actorId:session.user.id});
        return redirect(response,'/owner/support?saved=1',null,303);
      }
    }
    if (request.method === 'GET' && url.pathname === '/owner/support') {
      return sendHtml(response, 200, await ownerSupportPage(session, url));
    }
    if (request.method === 'POST' && url.pathname === '/owner/support/moderation') {
      if (!isBotOwner(session.user.id)) return sendHtml(response, 403, errorPage('Csak a fő botowner', 'A Support moderációs kapcsolóját csak a fő owner kezelheti.', session));
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      if (!['true', 'false'].includes(form.get('paused'))) return sendHtml(response, 400, errorPage('Hibás kapcsolóállapot', 'Frissítsd a Support vezérlőt.', session));
      const guild = client.guilds.cache.get(SUPPORT_GUILD_ID);
      if (!guild) return sendHtml(response, 404, errorPage('A Support szerver nem található', 'A NEXA nincs a hivatalos Support szerveren.', session));
      try {
        const result = await setSupportModerationPaused(guild, session.user.id, form.get('paused') === 'true');
        return redirect(response, `/owner/support?moderation=${result.complete ? 'saved' : 'partial'}#support-moderation`, null, 303);
      } catch (error) {
        await recordError(error, { command: 'support_moderation_web', guildId: guild.id, userId: session.user.id }).catch(() => {});
        return sendHtml(response, error.status || 503, errorPage('A moderációs kapcsoló művelete nem fejeződött be', 'Ellenőrizd az adatbázist és a bot naplóját. Ne tekintsd késznek a kikapcsolást.', session));
      }
    }
    const ownerSupportMatch = url.pathname.match(/^\/owner\/support\/(\d+)(?:\/(manage|note))?$/);
    if (ownerSupportMatch) {
      const ticketData = await getWebTicket(ownerSupportMatch[1], session.user.id, true,request.method==='GET'?url.searchParams.get('before'):null);
      if (!ticketData) return sendHtml(response, 404, errorPage('A ticket nem található', 'Az ügy már nem érhető el.', session));
      if (request.method === 'GET' && !ownerSupportMatch[2]) return sendHtml(response, 200, await ownerSupportTicketPage(ticketData, session));
      if (request.method === 'POST') {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        if (ownerSupportMatch[2] === 'note') {
          const content = String(form.get('content') || '').trim().slice(0, 4000);
          if (!content) return sendHtml(response, 400, errorPage('Üres jegyzet', 'A belső jegyzet nem lehet üres.', session));
          await addInternalNote(ownerSupportMatch[1], session.user, content);
        } else {
          const action = String(form.get('action') || '');
          const value = action === 'status' ? form.get('status_value') : action === 'assign' ? form.get('assignee_id') : form.get('value');
          const changed=await manageWebTicket(client, ownerSupportMatch[1], session.user, action, value, { reason: form.get('close_reason'), revision: form.get('revision'),confirmation:form.get('confirmation') });if(changed.status==='deleted')return redirect(response,'/owner/support',null,303);
        }
        await recordAudit('owner_support_manage', { actorId: session.user.id, targetId: ownerSupportMatch[1], metadata: { action: ownerSupportMatch[2] } });
        return redirect(response, `/owner/support/${ownerSupportMatch[1]}`, null, 303);
      }
    }
    if (request.method === 'GET' && url.pathname === '/owner') {
      return sendHtml(response, 200, await ownerDashboard(client, session, url.searchParams.get('saved') === '1', {
        search: url.searchParams.get('q'),
        page: url.searchParams.get('page'),
        view: url.searchParams.get('view'),
        plan: url.searchParams.get('plan'),
        pinned: url.searchParams.get('pinned'),
        actor: url.searchParams.get('actor'),
        action: url.searchParams.get('action'),
        activityGuild: url.searchParams.get('guild'),
        activityPage: url.searchParams.get('activity_page')
      }));
    }
    const ownerMdtMatch = url.pathname.match(/^\/owner\/mdt(?:\/(\d{16,22})(?:\/(client\.lua|loader\.lua|script))?)?$/);
    if (ownerMdtMatch) {
      if (!isBotOwner(session.user.id)) return sendHtml(response, 403, errorPage('Csak a fő botowner', 'Az MDT telepítése nem használható delegált Owner Center-hozzáféréssel.', session));
      const guild = ownerMdtMatch[1] ? client.guilds.cache.get(ownerMdtMatch[1]) : null;
      if (ownerMdtMatch[1] && !guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA nincs ezen a szerveren.', session));
      try {
        if (request.method === 'GET' && ownerMdtMatch[2] === 'loader.lua') {
          const loader = await getMdtLoaderCommand(guild.id, session.user.id, rootUrl());
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="Belv-MDT-Xeno-Loader.lua"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return response.end(loader.code + '\n');
        }
        if (request.method === 'GET' && ownerMdtMatch[2] === 'script') return sendHtml(response, 200, await mdtClientCodePage(guild.id, session.user.id, rootUrl(), session, { layout:mdtStandaloneLayout, escapeHtml }));
        if (request.method === 'GET' && ownerMdtMatch[2] === 'client.lua') {
          const script = await buildMdtClientScript(guild.id, session.user.id, rootUrl());
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="Belv-MDT-Emergency-Hamburg.lua"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return response.end(script);
        }
        if (request.method === 'GET') return sendHtml(response, 200, await mdtOwnerPage(client, session, guild?.id, { layout:mdtStandaloneLayout, escapeHtml, inspectMemberId: url.searchParams.get('check') }));
        if (request.method === 'POST' && guild && !ownerMdtMatch[2]) {
          const form = await readBody(request);
          if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
          if (form.get('operation') === 'revoke') {
            await revokeMdtOwnerSessions(guild.id, session.user.id);
          } else if (form.get('operation') === 'rotate-loader') {
            await rotateMdtLoaderLink(guild.id, session.user.id);
          } else await saveMdtOwnerForm(guild, session.user.id, form);
          return redirect(response, `/owner/mdt/${guild.id}?saved=1`, null, 303);
        }
        return sendHtml(response, 405, errorPage('Nem engedélyezett kérés', 'Az MDT-beállítás ezen a műveleten nem módosítható.', session));
      } catch (error) {
        return sendHtml(response, error.status || 503, errorPage('NEXA MDT', error.status ? error.message : 'Az MDT-adatbázis nem érhető el.', session));
      }
    }
    const godmodeMatch=url.pathname.match(/^\/owner\/architect\/(\d{16,22})\/godmode$/);
    if(godmodeMatch){
      if(!isBotOwner(session.user.id))return sendHtml(response,403,errorPage('NEXA Godmode','A művelethez a NEXA fő tulajdonosa szükséges.',session));
      const guild=client.guilds.cache.get(godmodeMatch[1]);
      if(!guild)return sendHtml(response,404,errorPage('NEXA Godmode','A szerver nem érhető el.',session));
      return require('./next-godmode-web').route(guild,session,request,response,url,{sendHtml,readBody,redirect,errorPage,layout});
    }
    const ownerArchitectMatch = url.pathname.match(/^\/owner\/architect\/(\d{16,22})(?:\/(plan|apply|repair))?$/);
    if (ownerArchitectMatch) {
      if (!isBotOwner(session.user.id)) {
        return sendHtml(response, 403, errorPage('Elsődleges botowner szükséges', 'A NEXA OS Studio telepítési és javítási műveleteit kizárólag a BOT_OWNER_ID használhatja. A hozzáadott Owner-kezelők sem kapnak hozzáférést.', session));
      }
      const guild = client.guilds.cache.get(ownerArchitectMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      const action = ownerArchitectMatch[2];
      if (request.method === 'GET' && !action) {
        return sendHtml(response, 200, await ownerArchitectPage(guild, session, {
          applied: url.searchParams.get('applied') === '1',
          repaired: String(url.searchParams.get('repaired') || '').slice(0, 80)
        }));
      }
      if (request.method === 'POST' && action) {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt, majd próbáld újra.', session));
        try {
          if (action === 'plan') {
            const prompt = String(form.get('prompt') || '').trim().slice(0, 4000);
            const language = form.get('language') === 'en' ? 'en' : 'hu';
            const scale = ['compact', 'professional', 'enterprise'].includes(form.get('scale')) ? form.get('scale') : 'professional';
            const template = ['smart', 'community', 'gaming', 'creator', 'support', 'clan', 'business', 'agency'].includes(form.get('template'))
              ? form.get('template')
              : 'smart';
            const features = form.getAll('features').filter((key) => ['tickets', 'verification', 'moderation', 'security', 'levels', 'events', 'applications', 'shift', 'voice', 'suggestions', 'reactionRoles', 'giveaways', 'ai'].includes(key));
            const generated = await generateServerBlueprint({ guild, prompt, language, scale, template, features });
            const token = signBlueprintToken(generated.plan, guild.id, session.user.id);
            await recordAudit('owner_architect_plan', {
              actorId: session.user.id,
              guildId: guild.id,
              targetId: planHash(generated.plan),
              metadata: { source: generated.source, scale, template, features, ...blueprintStats(generated.plan) }
            });
            return sendHtml(response, 200, await ownerArchitectPage(guild, session, {
              plan: generated.plan,
              planToken: token,
              prompt,
              template,
              scale,
              features,
              source: generated.source,
              warning: generated.warning
            }));
          }
          if (action === 'apply') {
            if (String(form.get('confirmation') || '').trim() !== 'NEXA OWNER') throw new Error('A megerősítő szöveg pontosan NEXA OWNER legyen.');
            const plan = verifyBlueprintToken(form.get('plan_token'), guild.id, session.user.id);
            await createSnapshot(guild, { source: 'architect-preflight', createdBy: session.user.id, force: true }).catch(() => null);
            const result = await applyServerBlueprint(guild, plan, session.user.id, { prompt: String(form.get('prompt') || '').slice(0, 4000) });
            const panelSync = await syncConfiguredPanels(guild, getGuildConfig(guild.id), client.user).catch((error) => ({ warning: String(error.message || error).slice(0, 300) }));
            await recordAudit('owner_architect_apply', {
              actorId: session.user.id,
              guildId: guild.id,
              targetId: planHash(plan),
              metadata: { ...result.summary, persistent: result.persistent, panelSync }
            });
            return redirect(response, `/owner/architect/${guild.id}?applied=1`, null, 303);
          }
          if (String(form.get('confirmation') || '').trim() !== 'OWNER JAVÍTÁS') throw new Error('A megerősítő szöveg pontosan OWNER JAVÍTÁS legyen.');
          const operation = String(form.get('operation') || '');
          await createSnapshot(guild, { source: `owner-repair-${operation}`, createdBy: session.user.id, force: true }).catch(() => null);
          let label = '';
          let result = null;
          if (operation === 'sync-panels') {
            result = await syncConfiguredPanels(guild, getGuildConfig(guild.id), client.user);
            label = 'NEXA panelek szinkronizálása';
          } else if (operation === 'support-repair' && guild.id === SUPPORT_GUILD_ID) {
            result = await repairSupportServer(guild, client.user, session.user.id);
            label = 'Support-rendszer javítása';
          } else {
            throw new Error('Ismeretlen vagy ezen a szerveren nem engedélyezett javítási művelet.');
          }
          await recordAudit('owner_architect_repair', {
            actorId: session.user.id,
            guildId: guild.id,
            targetId: operation,
            metadata: result || {}
          });
          return redirect(response, `/owner/architect/${guild.id}?repaired=${encodeURIComponent(label)}`, null, 303);
        } catch (error) {
          await recordError(error, { command: `owner_architect_${action}`, guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 400, errorPage('A NEXA OS Studio művelete nem sikerült', error.message, session));
        }
      }
      return sendHtml(response, 405, errorPage('Nem engedélyezett kérés', 'Ezen az útvonalon ez a HTTP-művelet nem használható.', session));
    }
    const ownerGuildMatch = url.pathname.match(/^\/owner\/guild\/(\d{16,22})$/);
    if (request.method === 'GET' && ownerGuildMatch) {
      const guild = client.guilds.cache.get(ownerGuildMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      return sendHtml(response, 200, await ownerGuildPage(guild, session));
    }
    const ownerAegisMatch = url.pathname.match(/^\/owner\/aegis\/(\d{16,22})(?:\/(scan|baseline))?$/);
    if (ownerAegisMatch) {
      const guild = client.guilds.cache.get(ownerAegisMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      const action = ownerAegisMatch[2];
      if (request.method === 'GET' && !action) {
        try {
          return sendHtml(response, 200, await ownerAegisPage(guild, session, {
            scanned: url.searchParams.get('scan') === '1',
            baseline: url.searchParams.get('baseline') === '1',
            error: String(url.searchParams.get('error') || '').slice(0, 250)
          }));
        } catch (error) {
          await recordError(error, { command: 'owner_aegis_page', guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 500, errorPage('Az AEGIS elemzés nem tölthető be', error.message, session));
        }
      }
      if (request.method === 'POST' && action) {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        try {
          await runAegisScan(guild, {
            baseline: action === 'baseline',
            source: 'owner-center',
            createdBy: session.user.id,
            refresh: true
          });
          return redirect(response, `/owner/aegis/${guild.id}?${action}=1`);
        } catch (error) {
          await recordError(error, { command: `owner_aegis_${action}`, guildId: guild.id, userId: session.user.id });
          return redirect(response, `/owner/aegis/${guild.id}?error=${encodeURIComponent(error.message)}`);
        }
      }
    }
    const chronoExportMatch = url.pathname.match(/^\/owner\/chronoguard\/(\d{16,22})\/export\/(\d+)$/);
    if (request.method === 'GET' && chronoExportMatch) {
      const guild = client.guilds.cache.get(chronoExportMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      try {
        const capsule = await buildIncidentCapsule(guild, chronoExportMatch[2]);
        const body = Buffer.from(`${JSON.stringify(capsule, null, 2)}\n`, 'utf8');
        response.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="nexa-chronoguard-${guild.id}-${chronoExportMatch[2]}.json"`,
          'Content-Length': body.length,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        return response.end(body);
      } catch (error) {
        await recordError(error, { command: 'owner_chronoguard_export', guildId: guild.id, userId: session.user.id });
        return sendHtml(response, 400, errorPage('A bizonyítékkapszula nem készíthető el', error.message, session));
      }
    }
    const ownerChronoGuardMatch = url.pathname.match(/^\/owner\/chronoguard\/(\d{16,22})(?:\/(save|snapshot|snapshot-baseline|baseline|scan|restore))?$/);
    if (ownerChronoGuardMatch) {
      const guild = client.guilds.cache.get(ownerChronoGuardMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      const action = ownerChronoGuardMatch[2];
      if (request.method === 'GET' && !action) {
        return sendHtml(response, 200, await ownerChronoGuardPage(guild, session, {
          saved: url.searchParams.get('saved') === '1',
          snapshot: url.searchParams.get('snapshot') === '1',
          scanned: url.searchParams.get('scan') === '1',
          restored: String(url.searchParams.get('restored') || '').slice(0, 300)
        }));
      }
      if (request.method === 'POST' && action) {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        try {
          if (action === 'save') {
            const current = getGuildConfig(guild.id);
            const chronoGuard = {
              enabled: form.has('enabled'),
              autoSnapshotHours: form.get('auto_snapshot_hours'),
              retention: form.get('retention'),
              alertThreshold: form.get('alert_threshold'),
              protectedRoleIds: form.getAll('protected_role_ids').map((id) => validRoleId(guild, id)).filter(Boolean),
              protectedChannelIds: form.getAll('protected_channel_ids').map((id) => validChannelId(guild, id)).filter(Boolean)
            };
            await setGuildConfig(guild.id, { ...current, chronoGuard });
            const overview = await chronoguardOverview(guild);
            if (chronoGuard.enabled && !overview.baseline) await createSnapshot(guild, { source: 'owner-enable', createdBy: session.user.id, baseline: true, force: true });
            await recordAudit('owner_chronoguard_settings', { actorId: session.user.id, guildId: guild.id, metadata: { enabled: chronoGuard.enabled } });
            return redirect(response, `/owner/chronoguard/${guild.id}?saved=1`);
          }
          if (action === 'snapshot' || action === 'snapshot-baseline') {
            await createSnapshot(guild, { source: 'owner', createdBy: session.user.id, baseline: action === 'snapshot-baseline', force: true });
            return redirect(response, `/owner/chronoguard/${guild.id}?snapshot=1`);
          }
          if (action === 'baseline') {
            await setBaseline(guild.id, String(form.get('snapshot_id') || ''), session.user.id);
            return redirect(response, `/owner/chronoguard/${guild.id}?saved=1`);
          }
          if (action === 'scan') {
            await shadowScan(guild, { createdBy: session.user.id });
            return redirect(response, `/owner/chronoguard/${guild.id}?scan=1`);
          }
          if (String(form.get('confirmation') || '').trim() !== 'CHRONOGUARD') throw new Error('A megerősítő szöveg pontosan CHRONOGUARD legyen.');
          const recovery = await restoreSnapshot(guild, String(form.get('snapshot_id') || ''), {
            createdBy: session.user.id,
            createMissing: form.has('create_missing')
          });
          const summary = `${recovery.results.restoredRoles} rang és ${recovery.results.restoredChannels} csatorna beállítása visszaállítva; ${recovery.results.createdRoles + recovery.results.createdChannels} hiányzó elem újralétrehozva; ${recovery.results.errors.length} hiba.`;
          return redirect(response, `/owner/chronoguard/${guild.id}?restored=${encodeURIComponent(summary)}`);
        } catch (error) {
          await recordError(error, { command: `owner_chronoguard_${action}`, guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 400, errorPage('A ChronoGuard művelet nem sikerült', error.message, session));
        }
      }
    }
    const ownerTgfForgeMatch = url.pathname.match(/^\/owner\/tgf-forge\/(\d{16,22})(?:\/(save|delete|install|publish))?$/);
    if (ownerTgfForgeMatch) {
      const guild = client.guilds.cache.get(ownerTgfForgeMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      if (!isBviGuild(guild.id)) return sendHtml(response, 403, errorPage('Az RP-rendszer nincs bekapcsolva', 'A TGF Forge kizárólag az Owner által engedélyezett RP-szervereken használható.', session));
      const action = ownerTgfForgeMatch[2];
      if (request.method === 'GET' && !action) {
        return sendHtml(response, 200, await ownerTgfForgePage(guild, session, {
          editKey: String(url.searchParams.get('edit') || ''),
          saved: url.searchParams.get('saved') === '1',
          installed: url.searchParams.get('installed') === '1',
          published: url.searchParams.get('published') === '1'
        }));
      }
      if (request.method === 'POST' && action) {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        const current = getGuildConfig(guild.id);
        const templates = [...(current.applications?.templates || [])];
        const key = String(form.get('template_key') || '').trim();
        const existingIndex = templates.findIndex((item) => item.key === key);
        try {
          if (action === 'publish') {
            const channelId = validChannelId(guild, form.get('publish_channel_id'));
            const channel = channelId ? guild.channels.cache.get(channelId) : null;
            const roleId = validRoleId(guild, form.get('publish_role_id'));
            const title = String(form.get('publish_title') || '').trim().slice(0, 256);
            const message = String(form.get('publish_message') || '').trim().slice(0, 4000);
            const style = form.get('publish_style') === 'plain' ? 'plain' : 'embed';
            if (!channel?.isTextBased?.() || !message) throw new Error('A célcsatorna és az üzenet megadása kötelező.');
            if (style === 'plain' && message.length > 1900) throw new Error('Az egyszerű szöveges üzenet legfeljebb 1900 karakter lehet. Használd a beágyazott kártyát hosszabb szöveghez.');
            const ping = roleId ? `<@&${roleId}>` : '';
            const payload = style === 'plain'
              ? { content: [ping, title ? `**${title}**` : '', message].filter(Boolean).join('\n\n') }
              : { content: ping || undefined, embeds: [new EmbedBuilder().setColor(current.branding?.primary || '#7c5cff').setTitle(title || 'NEXA közlemény').setDescription(message).setFooter({ text: 'Közzétette a NexaBot Owner Center' }).setTimestamp()] };
            payload.allowedMentions = { roles: roleId ? [roleId] : [] };
            const sent = await channel.send(payload);
            await recordAudit('owner_quick_publish', { actorId: session.user.id, guildId: guild.id, targetId: sent.id, metadata: { channelId, roleId, style } });
            return redirect(response, `/owner/tgf-forge/${guild.id}?published=1`);
          }
          if (action === 'save') {
            if (existingIndex < 0 && templates.length >= 15) throw new Error('Egy szerveren legfeljebb 15 egyedi TGF-folyamat használható.');
            const title = String(form.get('title') || '').trim().slice(0, 45);
            const openChannelId = validChannelId(guild, form.get('open_channel_id'));
            const reviewChannelId = validChannelId(guild, form.get('review_channel_id'));
            const questions = String(form.get('questions') || '').split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean)
              .slice(0, 25)
              .map((line, index) => {
                const optional = /^\?\s*/.test(line);
                return {
                  id: `question_${index + 1}`,
                  label: line.replace(/^\?\s*/, '').trim().slice(0, 1000),
                  placeholder: 'Írd le részletesen a válaszodat.',
                  required: !optional,
                  maxLength: 1000
                };
              })
              .filter((question) => question.label);
            if (!title || !openChannelId || !reviewChannelId) throw new Error('A TGF neve, nyitócsatornája és bírálati csatornája kötelező.');
            if (!questions.length) throw new Error('Legalább egy TGF-kérdést adj meg.');
            const template = {
              key: existingIndex >= 0 ? key : `tgf_${Date.now().toString(36).slice(-6)}_${crypto.randomBytes(2).toString('hex')}`,
              title,
              emoji: String(form.get('emoji') || '📋').trim().slice(0, 16) || '📋',
              description: String(form.get('description') || 'Nyomd meg a gombot a jelentkezés megkezdéséhez.').trim().slice(0, 1000),
              openChannelId,
              reviewChannelId,
              resultChannelId: validChannelId(guild, form.get('result_channel_id')),
              accessRoleId: validRoleId(guild, form.get('access_role_id')),
              reviewerRoleId: validRoleId(guild, form.get('reviewer_role_id')),
              acceptedRoleId: validRoleId(guild, form.get('accepted_role_id')),
              notificationRoleId: validRoleId(guild, form.get('notification_role_id')),
              cooldownHours: Math.min(720, Math.max(0, Number.parseInt(form.get('cooldown_hours'), 10) || 0)),
              blindReview: form.has('blind_review'),
              active: form.has('active'),
              questions
            };
            if (existingIndex >= 0) templates[existingIndex] = template; else templates.push(template);
            await setGuildConfig(guild.id, { ...current, applications: { templates } });
            await recordAudit(existingIndex >= 0 ? 'owner_tgf_template_update' : 'owner_tgf_template_create', { actorId: session.user.id, guildId: guild.id, targetId: template.key, metadata: { version: templateVersion(template) } });
            return redirect(response, `/owner/tgf-forge/${guild.id}?saved=1`);
          }
          if (existingIndex < 0) throw new Error('A TGF-sablon nem található.');
          if (action === 'delete') {
            const [removed] = templates.splice(existingIndex, 1);
            await setGuildConfig(guild.id, { ...current, applications: { templates } });
            await recordAudit('owner_tgf_template_delete', { actorId: session.user.id, guildId: guild.id, targetId: removed.key, metadata: { version: templateVersion(removed) } });
            return redirect(response, `/owner/tgf-forge/${guild.id}?saved=1`);
          }
          const template = findApplicationTemplate(guild.id, key);
          if (!template) throw new Error('A TGF-sablon nem található.');
          const channel = await installApplicationPanel(guild, template, client.user);
          await recordAudit('owner_tgf_template_install', { actorId: session.user.id, guildId: guild.id, targetId: template.key, metadata: { channelId: channel.id, version: templateVersion(template) } });
          return redirect(response, `/owner/tgf-forge/${guild.id}?installed=1`);
        } catch (error) {
          await recordError(error, { command: `owner_tgf_forge_${action}`, guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 400, errorPage('A TGF Forge művelete nem sikerült', error.message, session));
        }
      }
    }
    const ownerDocumentStudioMatch = url.pathname.match(/^\/owner\/document-studio\/(\d{16,22})(?:\/(save|delete|install))?$/);
    if (ownerDocumentStudioMatch) {
      const guild = client.guilds.cache.get(ownerDocumentStudioMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      if (!isBviGuild(guild.id)) return sendHtml(response, 403, errorPage('Az RP-rendszer nincs bekapcsolva', 'A Workflow Studio kizárólag az Owner által engedélyezett RP-szervereken használható.', session));
      const action = ownerDocumentStudioMatch[2];
      if (request.method === 'GET' && !action) {
        return sendHtml(response, 200, ownerDocumentStudioPage(guild, session, {
          editKey: String(url.searchParams.get('edit') || ''),
          saved: url.searchParams.get('saved') === '1',
          installed: url.searchParams.get('installed') === '1'
        }));
      }
      if (request.method === 'POST' && action) {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        const current = getGuildConfig(guild.id);
        const templates = [...(current.documents?.customTypes || [])];
        const key = String(form.get('template_key') || '').trim();
        const existingIndex = templates.findIndex((item) => item.key === key);
        try {
          if (action === 'save') {
            if (existingIndex < 0 && templates.length >= 25) throw new Error('Egy szerveren legfeljebb 25 egyedi dokumentumsablon használható.');
            const title = String(form.get('title') || '').trim().slice(0, 45);
            const channelId = validChannelId(guild, form.get('channel_id'));
            if (!title || !channelId) throw new Error('A dokumentum neve és a célcsatorna kötelező.');
            const fields = [];
            for (let index = 1; index <= 5; index += 1) {
              const label = String(form.get(`field_${index}_label`) || '').trim().slice(0, 45);
              if (!label) continue;
              const style = form.get(`field_${index}_style`) === 'paragraph' ? 'paragraph' : 'short';
              fields.push({
                id: `field_${fields.length + 1}`,
                label,
                placeholder: String(form.get(`field_${index}_placeholder`) || '').trim().slice(0, 100),
                required: form.has(`field_${index}_required`),
                style,
                maxLength: style === 'paragraph' ? 1000 : 200
              });
            }
            if (!fields.length) throw new Error('Legalább egy kérdést adj meg.');
            const template = {
              key: existingIndex >= 0 ? key : `custom_${Date.now().toString(36).slice(-5)}_${crypto.randomBytes(2).toString('hex')}`,
              title,
              emoji: String(form.get('emoji') || '📄').trim().slice(0, 16) || '📄',
              channelId,
              approval: form.has('approval'),
              active: true,
              accessRoleIds: [],
              notificationRoleId: validRoleId(guild, form.get('notification_role_id')),
              caseNumber: form.has('case_number'),
              pingTarget: form.has('ping_target'),
              fields
            };
            if (existingIndex >= 0) templates[existingIndex] = template; else templates.push(template);
            await setGuildConfig(guild.id, { ...current, documents: { ...current.documents, customTypes: templates } });
            await recordAudit(existingIndex >= 0 ? 'owner_document_template_update' : 'owner_document_template_create', {
              actorId: session.user.id, guildId: guild.id, targetId: template.key
            });
            return redirect(response, `/owner/document-studio/${guild.id}?saved=1`);
          }
          if (existingIndex < 0) throw new Error('Az egyedi dokumentumsablon nem található.');
          if (action === 'delete') {
            const [removed] = templates.splice(existingIndex, 1);
            await setGuildConfig(guild.id, { ...current, documents: { ...current.documents, customTypes: templates } });
            await recordAudit('owner_document_template_delete', { actorId: session.user.id, guildId: guild.id, targetId: removed.key });
            return redirect(response, `/owner/document-studio/${guild.id}?saved=1`);
          }
          const type = allDocumentTypes(guild).find((item) => item.key === key && item.custom);
          if (!type) throw new Error('Az egyedi dokumentumsablon nem található.');
          const channel = await installCustomDocumentPanel(guild, type, client.user);
          await recordAudit('owner_document_template_install', { actorId: session.user.id, guildId: guild.id, targetId: type.key, metadata: { channelId: channel.id } });
          return redirect(response, `/owner/document-studio/${guild.id}?installed=1`);
        } catch (error) {
          await recordError(error, { command: `owner_document_studio_${action}`, guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 400, errorPage('A dokumentumsablon művelete nem sikerült', error.message, session));
        }
      }
    }
    const ownerShiftsMatch = url.pathname.match(/^\/owner\/shifts\/(\d{16,22})(?:\/(record\/(\d+)|reset-user|reset-all))?$/);
    if (ownerShiftsMatch) {
      const guild = client.guilds.cache.get(ownerShiftsMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      if (request.method === 'GET' && !ownerShiftsMatch[2]) {
        const userId = /^\d{16,22}$/.test(String(url.searchParams.get('user') || '')) ? String(url.searchParams.get('user')) : null;
        return sendHtml(response, 200, await ownerShiftsPage(guild, session, { userId, saved: url.searchParams.get('saved') === '1' }));
      }
      if (request.method === 'POST' && ownerShiftsMatch[2]) {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        try {
          if (ownerShiftsMatch[2].startsWith('record/')) {
            if (form.get('operation') === 'delete') await deleteShiftRecord(guild.id, ownerShiftsMatch[3], session.user.id);
            else {
              const startedAt = parseBudapestInput(form.get('started_at'));
              const endedAt = form.get('ended_at') ? parseBudapestInput(form.get('ended_at')) : null;
              if (!startedAt || (form.get('ended_at') && !endedAt)) throw new Error('Érvénytelen budapesti dátum vagy időpont.');
              const breakSeconds=form.has('break_minutes')?Number(form.get('break_minutes'))*60:form.get('break_seconds');
              await updateShiftRecord(guild.id, ownerShiftsMatch[3], { startedAt, endedAt, breakSeconds, adjustmentMinutes:form.get('adjustment_minutes')||0 }, session.user.id);
            }
          } else if (ownerShiftsMatch[2] === 'reset-user') {
            if (String(form.get('confirmation') || '').trim() !== 'RESET') throw new Error('A megerősítő szöveg pontosan RESET legyen.');
            const userId = String(form.get('user_id') || '').trim();
            if (!/^\d{16,22}$/.test(userId)) throw new Error('Érvénytelen Discord felhasználói ID.');
            await resetShiftData(guild.id, userId, session.user.id);
          } else {
            if (String(form.get('confirmation') || '').trim() !== 'TELJES RESET') throw new Error('A megerősítő szöveg pontosan TELJES RESET legyen.');
            await resetShiftData(guild.id, null, session.user.id);
          }
          return redirect(response, `/owner/shifts/${guild.id}?saved=1`);
        } catch (error) {
          await recordError(error, { command: 'owner_shift_operation', guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 400, errorPage('A szolgálati művelet nem sikerült', error.message, session));
        }
      }
    }
    const ownerErlcMatch = url.pathname.match(/^\/owner\/erlc\/(\d{16,22})(?:\/(save|toggle|delete|command))?$/);
    if (ownerErlcMatch) {
      const guild = client.guilds.cache.get(ownerErlcMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      if (!isBviGuild(guild.id)) return sendHtml(response, 403, errorPage('Az RP-rendszer nincs bekapcsolva', 'Az ER:LC Bridge csak Owner által engedélyezett RP-szerveren használható.', session));
      const action = ownerErlcMatch[2];
      if (request.method === 'GET' && !action) {
        return sendHtml(response, 200, await ownerErlcPage(guild, session, {
          saved: url.searchParams.get('saved') === '1', commandSent: url.searchParams.get('command') === '1'
        }));
      }
      if (request.method === 'POST' && action) {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        try {
          if (action === 'save') await saveErlcIntegration(guild.id, form.get('server_key'), session.user.id);
          if (action === 'toggle') await setErlcEnabled(guild.id, form.get('enabled') === '1', session.user.id);
          if (action === 'delete') {
            if (String(form.get('confirmation') || '').trim() !== 'ERLC TÖRLÉS') throw new Error('A megerősítő szöveg pontosan ERLC TÖRLÉS legyen.');
            await deleteErlcIntegration(guild.id);
          }
          if (action === 'command') {
            if (String(form.get('confirmation') || '').trim() !== 'KÜLDÉS') throw new Error('A megerősítő szöveg pontosan KÜLDÉS legyen.');
            await runErlcCommand(guild.id, form.get('command'));
          }
          await recordAudit(`owner_erlc_${action}`, { actorId: session.user.id, guildId: guild.id });
          return redirect(response, `/owner/erlc/${guild.id}?${action === 'command' ? 'command=1' : 'saved=1'}`);
        } catch (error) {
          await recordError(error, { command: `owner_erlc_${action}`, guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 400, errorPage('Az ER:LC művelet nem sikerült', error.message, session));
        }
      }
    }
    const ownerDocumentsMatch = url.pathname.match(/^\/owner\/documents\/(\d{16,22})$/);
    if (ownerDocumentsMatch) {
      const guild = client.guilds.cache.get(ownerDocumentsMatch[1]);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      if (!isBviGuild(guild.id)) return sendHtml(response, 403, errorPage('Az RP-rendszer nincs bekapcsolva', 'Előbb kapcsold be ennél a szervernél az Owner Centerben.', session));
      if (request.method === 'GET') {
        return sendHtml(response, 200, ownerDocumentsPage(guild, session, url.searchParams.get('saved') === '1'));
      }
      if (request.method === 'POST') {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
        const current = getGuildConfig(guild.id);
        const types = Object.fromEntries(DOCUMENT_TYPES.map((type) => [type.key, {
          caseNumber: form.has(`doc_case_${type.key}`),
          pingTarget: form.has(`doc_ping_${type.key}`),
          accessRoleIds: [],
          notificationRoleId: validRoleId(guild, form.get(`doc_notify_${type.key}`))
        }]));
        try {
          const customTypes = (current.documents?.customTypes || []).map((template) => ({ ...template, accessRoleIds: [], accessRoleId: null }));
          await setGuildConfig(guild.id, { ...current, documents: { ...current.documents, defaultAccessRoleId: null, defaultAccessRoleIds: [], managerRoleIds: [], types, customTypes } });
          await installDocumentPanels(guild, client.user);
          await recordAudit('owner_document_rules_save', { actorId: session.user.id, guildId: guild.id });
          return redirect(response, `/owner/documents/${guild.id}?saved=1`);
        } catch (error) {
          await recordError(error, { command: 'owner_document_rules', guildId: guild.id, userId: session.user.id });
          return sendHtml(response, 500, errorPage('A dokumentumbeállítás mentése nem sikerült', error.message, session));
        }
      }
    }
    if (request.method === 'POST' && url.pathname === '/owner/rp-toggle') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      const guildId = String(form.get('guild_id') || '').trim();
      if (!/^\d{16,22}$/.test(guildId)) return sendHtml(response, 400, errorPage('Érvénytelen szerver ID', 'Adj meg egy érvényes Discord szerver ID-t.', session));
      const guild = client.guilds.cache.get(guildId);
      if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
      if(!ownerCanSeeGuild(session.user.id,guildId,getOwnerSettings(),guild.ownerId))return sendHtml(response,403,errorPage('Nincs hozzáférésed','Ehhez a szerverhez nincs Owner Center-hozzáférésed.',session));
      const settings = getOwnerSettings();
      const rpGuilds = new Set(settings.rpGuilds);
      const enabled = !rpGuilds.has(guildId);
      if (enabled) rpGuilds.add(guildId); else rpGuilds.delete(guildId);
      await setOwnerSettings({ ...settings, rpGuilds: [...rpGuilds] });
      await syncConfiguredPanels(guild, getGuildConfig(guildId), client.user);
      await recordAudit(enabled ? 'owner_rp_enable' : 'owner_rp_disable', { actorId: session.user.id, guildId, targetId: guildId });
      return redirect(response, '/owner?saved=1');
    }
    if (request.method === 'POST' && (url.pathname === '/owner/ai-access' || url.pathname === '/owner/ai-access/remove')) {
      if(!isBotOwner(session.user.id))return sendHtml(response,403,errorPage('Fő owner jogosultság szükséges','A globális AI-engedélylistát csak a fő owner módosíthatja.',session));
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) {
        return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt, majd próbáld újra.', session));
      }
      const userId = String(form.get('user_id') || '').trim();
      if (!/^\d{16,22}$/.test(userId)) {
        return sendHtml(response, 400, errorPage('Érvénytelen Discord ID', 'A felhasználói azonosító 16–22 számjegyből álljon.', session));
      }
      const settings = getOwnerSettings();
      const users = new Set(settings.aiAllowedUsers);
      if (url.pathname.endsWith('/remove')) users.delete(userId);
      else if (!isOwnerUser(userId)) users.add(userId);
      await setOwnerSettings({ ...settings, aiAllowedUsers: [...users] });
      await recordAudit(url.pathname.endsWith('/remove') ? 'owner_ai_access_remove' : 'owner_ai_access_add', { actorId: session.user.id, targetId: userId });
      return redirect(response, '/owner?saved=1');
    }
    if(request.method==='POST'&&['/owner/access','/owner/access/servers','/owner/access/remove'].includes(url.pathname)){
      if(!isBotOwner(session.user.id))return sendHtml(response,403,errorPage('Fő owner jogosultság szükséges','Owner-hozzáférést csak a fő owner kezelhet.',session));
      const form=await readBody(request);
      if(form.get('csrf')!==session.csrf)return sendHtml(response,403,errorPage('Lejárt munkamenet','Frissítsd az oldalt.',session));
      const ownerId=String(form.get('owner_id')||'').trim();
      if(!/^\d{16,22}$/.test(ownerId)||ownerId===getBotOwnerId())return sendHtml(response,400,errorPage('Érvénytelen Discord ID','Adj meg egy delegált Owner-kezelő Discord ID-t.',session));
      const settings=getOwnerSettings(),ownerUsers=new Set(settings.ownerUsers||[]);
      if(url.pathname==='/owner/access/remove'){
        if(!ownerUsers.has(ownerId))return sendHtml(response,404,errorPage('Owner nem található','Ez a felhasználó nem delegált Owner-kezelő.',session));
        ownerUsers.delete(ownerId);
        const ownerGuildAccess={...(settings.ownerGuildAccess||{})};delete ownerGuildAccess[ownerId];
        const ownerSelfVisibility={...(settings.ownerSelfVisibility||{})};delete ownerSelfVisibility[ownerId];
        const ownerSelfGuildAccess={...(settings.ownerSelfGuildAccess||{})};delete ownerSelfGuildAccess[ownerId];
        await setOwnerSettings({...settings,ownerAclEnabled:ownerUsers.size>0,ownerUsers:[...ownerUsers],ownerGuildAccess,ownerSelfVisibility,ownerSelfGuildAccess});
        await recordAudit('owner_access_remove',{actorId:session.user.id,targetId:ownerId});
      }else{
        const selectedGuildIds=[...new Set(form.getAll('guild_ids').map((value)=>String(value||'').trim()).filter(Boolean))];
        if(selectedGuildIds.some((id)=>!/^\d{16,22}$/.test(id)||!client.guilds.cache.has(id)))return sendHtml(response,400,errorPage('Érvénytelen szerver','Csak olyan szervert választhatsz, amelyen a NEXA jelenleg jelen van.',session));
        if(url.pathname==='/owner/access/servers'&&!ownerUsers.has(ownerId))return sendHtml(response,404,errorPage('Owner nem található','Előbb add hozzá a felhasználót Owner-kezelőként.',session));
        const ownerGuildAccess={...(settings.ownerGuildAccess||{}),[ownerId]:selectedGuildIds};
        const ownerSelfVisibility={...(settings.ownerSelfVisibility||{}),[ownerId]:form.get('self_visibility_enabled')==='1'};
        if(url.pathname==='/owner/access')ownerUsers.add(ownerId);
        await setOwnerSettings({...settings,ownerAclEnabled:true,ownerUsers:[...ownerUsers],ownerGuildAccess,ownerSelfVisibility});
        await recordAudit(url.pathname==='/owner/access'?'owner_access_add':'owner_server_visibility_update',{actorId:session.user.id,targetId:ownerId,metadata:{guildCount:selectedGuildIds.length}});
      }
      return redirect(response,'/owner?view=access&saved=1');
    }
    if(request.method==='POST'&&url.pathname==='/owner/self-visibility'){
      const form=await readBody(request);
      if(form.get('csrf')!==session.csrf)return sendHtml(response,403,errorPage('Lejárt munkamenet','Frissítsd az oldalt.',session));
      const settings=getOwnerSettings();
      const ownerId=String(session.user.id||'');
      if(!settings.ownerUsers?.includes(ownerId)||settings.ownerSelfVisibility?.[ownerId]!==true)return sendHtml(response,403,errorPage('Nincs jogosultság','A fő Owner nem engedélyezte a saját szerverlista beállítását.',session));
      const selectedGuildIds=[...new Set(form.getAll('guild_ids').map((value)=>String(value||'').trim()).filter(Boolean))];
      const allowedIds=settings.ownerGuildAccess?.[ownerId];
      const allowedGuildIds=new Set(Array.isArray(allowedIds)?allowedIds:[...client.guilds.cache.keys()]);
      if(selectedGuildIds.some((id)=>!/^\d{16,22}$/.test(id)||!client.guilds.cache.has(id)||!allowedGuildIds.has(id)||guildHiddenFromUser(settings,id,ownerId,client.guilds.cache.get(id)?.ownerId)))return sendHtml(response,400,errorPage('Érvénytelen szerver','Csak a fő Owner által engedélyezett szervereket választhatod.',session));
      const ownerSelfGuildAccess={...(settings.ownerSelfGuildAccess||{}),[ownerId]:selectedGuildIds};
      await setOwnerSettings({...settings,ownerSelfGuildAccess});
      await recordAudit('owner_self_server_visibility_update',{actorId:session.user.id,targetId:ownerId,metadata:{guildCount:selectedGuildIds.length}});
      return redirect(response,'/owner?view=servers&saved=1');
    }
    if (request.method === 'POST' && url.pathname === '/owner/global') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      const settings = getOwnerSettings();
      const operation = String(form.get('operation') || 'save');
      const ownerId = session.user.id;
      if (operation === 'pin_guild_toggle') {
        const guild = client.guilds.cache.get(String(form.get('pinned_guild') || '').trim());
        if (!guild || !ownerCanSeeGuild(ownerId, guild.id, settings, guild.ownerId)) {
          return sendHtml(response,404,errorPage('A szerver nem található','A szerver ezen a fiókon nem érhető el.',session));
        }
        const primary = isBotOwner(ownerId);
        const pins = new Set((primary ? settings.pinnedGuilds : settings.ownerPinnedGuilds?.[ownerId]) || []);
        if (pins.has(guild.id)) pins.delete(guild.id);
        else pins.add(guild.id);
        const patch = primary ? { pinnedGuilds: [...pins] } : { ownerPinnedGuilds: { ...settings.ownerPinnedGuilds, [ownerId]: [...pins] } };
        await setOwnerSettings({ ...settings, ...patch });
        await recordAudit(pins.has(guild.id) ? 'owner_guild_pinned' : 'owner_guild_unpinned', { actorId: ownerId, targetId: guild.id });
        return redirect(response,'/owner?view=servers&saved=1',null,303);
      }
      if (!isBotOwner(ownerId)) return sendHtml(response,403,errorPage('Fő owner jogosultság szükséges','A globális beállításokat csak a fő owner módosíthatja.',session));
      const guildId = String(form.get('blacklist_guild') || form.get('premium_guild') || '').trim();
      const userId = String(form.get('blacklist_user') || '').trim();
      if (operation === 'owner_guild_visibility_toggle') {
        const targetGuildId=String(form.get('access_guild')||'').trim();
        const targetOwnerId=String(form.get('access_owner_id')||'').trim();
        if(!/^\d{16,22}$/.test(targetGuildId)||!client.guilds.cache.has(targetGuildId))return sendHtml(response,404,errorPage('A szerver nem található','A NEXA Bot nincs ezen a szerveren.',session));
        if(!/^\d{16,22}$/.test(targetOwnerId)||!settings.ownerUsers.includes(targetOwnerId))return sendHtml(response,400,errorPage('Owner nem található','Válassz egy delegált Owner-kezelőt.',session));
        const ownerGuildAccess={...(settings.ownerGuildAccess||{})};
        const allowed=Array.isArray(ownerGuildAccess[targetOwnerId])?new Set(ownerGuildAccess[targetOwnerId]):new Set(client.guilds.cache.keys());
        const visible=allowed.has(targetGuildId);
        if(visible)allowed.delete(targetGuildId);else allowed.add(targetGuildId);
        ownerGuildAccess[targetOwnerId]=[...allowed];
        await setOwnerSettings({...settings,ownerGuildAccess});
        await recordAudit(visible?'owner_server_access_removed':'owner_server_access_granted',{actorId:session.user.id,targetId:targetOwnerId,metadata:{guildId:targetGuildId}});
        return redirect(response,'/owner?view=servers&saved=1');
      }
      if (operation === 'global_visibility_toggle') {
        const hiddenGuildId=String(form.get('hidden_guild')||'').trim();
        if(!/^\d{16,22}$/.test(hiddenGuildId)||!client.guilds.cache.has(hiddenGuildId))return sendHtml(response,404,errorPage('A szerver nem található','A NEXA Bot nincs ezen a szerveren.',session));
        const hiddenGuilds=new Set(settings.hiddenGuilds||[]);
        const wasHidden=hiddenGuilds.has(hiddenGuildId);
        if(wasHidden)hiddenGuilds.delete(hiddenGuildId);else hiddenGuilds.add(hiddenGuildId);
        await setOwnerSettings({...settings,hiddenGuilds:[...hiddenGuilds]});
        await recordAudit(wasHidden?'owner_guild_made_visible':'owner_guild_hidden',{actorId:session.user.id,targetId:hiddenGuildId});
        return redirect(response,'/owner?view=servers&saved=1');
      }
      const blacklistedGuilds = new Set(settings.blacklistedGuilds);
      const blacklistedUsers = new Set(settings.blacklistedUsers);
      if (operation === 'blacklist_guild_toggle') {
        if (!/^\d{16,22}$/.test(guildId)) return sendHtml(response, 400, errorPage('Érvénytelen szerver ID', 'A Discord szerver ID-je 16–22 számjegy.', session));
        if (blacklistedGuilds.has(guildId)) blacklistedGuilds.delete(guildId); else blacklistedGuilds.add(guildId);
      }
      if (operation === 'blacklist_user_toggle') {
        if (!/^\d{16,22}$/.test(userId) || isOwnerUser(userId)) return sendHtml(response, 400, errorPage('Érvénytelen felhasználó ID', 'Owner-kezelő nem tehető blackliste-re.', session));
        if (blacklistedUsers.has(userId)) blacklistedUsers.delete(userId); else blacklistedUsers.add(userId);
      }
      if (!['package_grant', 'package_remove', 'package_set', 'announcement'].includes(operation)) {
        await setOwnerSettings({
          ...settings,
          maintenance: form.get('maintenance') === 'on',
          maintenanceMessage: form.get('maintenance_message'),
          blacklistedGuilds: [...blacklistedGuilds],
          blacklistedUsers: [...blacklistedUsers],
          remoteDisabledModules: form.getAll('disabled_modules')
        });
      }
      if (operation === 'package_grant') {
        if (!/^\d{16,22}$/.test(guildId)) return sendHtml(response, 400, errorPage('Érvénytelen szerver ID', 'Adj meg érvényes Discord szerver ID-t.', session));
        if (!client.guilds.cache.has(guildId)) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
        await grantGuildPlan(guildId, form.get('premium_plan'), {
          days: form.get('premium_days') || null,
          grantedBy: session.user.id,
          note: form.get('premium_note')
        });
      }
      if (operation === 'package_remove') {
        if (!/^\d{16,22}$/.test(guildId)) return sendHtml(response, 400, errorPage('Érvénytelen szerver ID', 'Adj meg érvényes Discord szerver ID-t.', session));
        await revokeGuildPlan(guildId);
      }
      if (operation === 'package_set') {
        if (!/^\d{16,22}$/.test(guildId)) return sendHtml(response, 400, errorPage('Érvénytelen szerver ID', 'Adj meg érvényes Discord szerver ID-t.', session));
        if (!client.guilds.cache.has(guildId)) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
        if (String(form.get('premium_plan')) === 'free') await revokeGuildPlan(guildId);
        else await grantGuildPlan(guildId, form.get('premium_plan'), { days: null, grantedBy: session.user.id, note: 'Owner gyorsbeállítás' });
      }
      if (operation === 'announcement' || operation === 'nexa_introduction') {
        if (!/^\d{16,22}$/.test(guildId)) return sendHtml(response, 400, errorPage('Érvénytelen szerver ID', 'A közleményhez add meg a cél szerver ID-jét.', session));
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
        const config = getGuildConfig(guildId);
        const channel = (config.channels.announcements && guild.channels.cache.get(config.channels.announcements)) || guild.systemChannel;
        if (!channel?.isTextBased()) return sendHtml(response, 400, errorPage('Nincs küldhető csatorna', 'Állíts be bejelentési csatornát a szerver dashboardján.', session));
        const title = String(form.get('announcement_title') || 'NEXA Bot közlemény').trim().slice(0, 200);
        const text = operation === 'nexa_introduction' ? nexaIntroduction() : String(form.get('announcement_text') || '').trim().slice(0, 1800);
        if (!text) return sendHtml(response, 400, errorPage('Üres közlemény', 'Írd be a közlemény szövegét.', session));
        await channel.send({ content: `## ${title}\n${text}`, allowedMentions: { parse: [] } });
      }
      if (['package_grant', 'package_remove', 'package_set'].includes(operation)) {
        const guild = client.guilds.cache.get(guildId);
        if (guild) await syncConfiguredPanels(guild, getGuildConfig(guildId), client.user);
      }
      await recordAudit(`owner_${operation}`, { actorId: session.user.id, targetId: guildId || userId || null });
      return redirect(response, '/owner?saved=1');
    }
  }
  if (request.method === 'GET' && url.pathname === '/dashboard') {
    return sendHtml(response, 200, await dashboardList(client, session, url.searchParams));
  }


  const musicMatch = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/music(\/state)?$/);
  if (musicMatch) {
    const json = Boolean(musicMatch[2]) || (request.method === 'POST' && String(request.headers.accept || '').includes('application/json'));
    const guild = client.guilds.cache.get(musicMatch[1]);
    const settings = guild ? getGuildConfig(guild.id) : null;
    const en = settings?.language !== 'hu';
    const title = en ? 'NEXA Music' : 'NEXA Zene';
    const denied = en ? 'You do not have access to music for this server.' : 'Ehhez a szerverhez nincs zenei hozzáférésed.';
    const respondError = (status, error) => json
      ? sendJson(response, status, { error })
      : sendHtml(response, status, errorPage(title, error, session));
    if (!guild?.available || !session?.guilds.some(item => item.id === guild.id)) return respondError(404, denied);
    try {
      const member = await guild.members.fetch({ user: session.user.id, force: true }).catch(() => null);
      if (!member || member.user.bot) return respondError(403, denied);
      const managerRole = settings.roles.dashboard;
      const managesDashboard = isOwnerUser(session.user.id) || member.id === guild.ownerId
        || member.permissions.has(PermissionFlagsBits.ManageGuild)
        || Boolean(managerRole && member.roles.cache.has(managerRole));
      if (!managesDashboard) {
        const musicPolicy = await require('./music-player').getSettings(guild.id);
        if (!musicPolicy.djRoleIds.some(roleId => member.roles.cache.has(roleId))) return respondError(403, denied);
      }

      const music = require('./music-web');
      if (request.method === 'GET') {
        if (musicMatch[2]) return sendJson(response, 200, await music.state(guild, session.user.id, url.searchParams.get('channelId')));
        const markup = await music.render(guild, { ...session, language: en ? 'en' : 'hu' });
        return sendHtml(response, 200, layout(title, markup, session, settings.branding, en ? 'en' : 'hu', 'music', url.pathname));
      }
      if (request.method !== 'POST' || musicMatch[2]) {
        return respondError(405, en ? 'Method not allowed.' : 'Ez a kérés itt nem használható.');
      }
      const form = new URLSearchParams((await readRawBody(request, 32_768)).toString('utf8'));
      if (form.get('csrf') !== session.csrf) {
        return respondError(403, en ? 'Refresh this page and try again.' : 'Frissítsd az oldalt, majd próbáld újra.');
      }
      const result = await music.mutate(guild, session.user.id, form);
      if (json) return sendJson(response, 200, result);
      return redirect(response, url.pathname, null, 303);
    } catch (error) {
      const code = error.status || error.statusCode;
      if (Number.isInteger(code) && code >= 400 && (code <= 499 || error.userSafe)) {
        return respondError(code, en ? error.message : (error.hungarian || error.message));
      }
      await recordError(error, { command: 'music_web', guildId: guild.id, userId: session.user.id });
      return respondError(503, en ? 'Music is temporarily unavailable.' : 'A zenelejátszó átmenetileg nem elérhető.');
    }
  }

  const commandsMatch = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/commands(\/delete)?$/);
  if (commandsMatch) {
    const guild = client.guilds.cache.get(commandsMatch[1]);
    const oauthGuild = session.guilds.find((item) => item.id === commandsMatch[1]) || (guild && isOwnerUser(session.user.id) ? { id: guild.id, name: guild.name, permissions: '0' } : null);
    if (!guild || !(await userCanManageGuild(session, oauthGuild, guild))) return sendHtml(response, 403, errorPage('Nincs hozzáférésed', 'Ehhez a szerverhez nincs kezelői jogosultságod.', session));
    if (!planAllowsModule(guild.id, 'customCommands')) return sendHtml(response, 403, errorPage('Pro csomag szükséges', 'A Custom Commands modult az Owner Centerben kiosztott Pro vagy Ultimate csomag nyitja meg.', session));
    if (request.method === 'GET' && !commandsMatch[2]) return sendHtml(response, 200, await customCommandsPage(guild, session, url.searchParams.get('saved') === '1'));
    if (request.method === 'POST') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      try {
        if (commandsMatch[2]) await deleteCustomCommand(guild.id, form.get('name'));
        else await saveCustomCommand(guild.id, session.user.id, { name: form.get('name'), type: form.get('type'), title: form.get('title'), content: form.get('content'), buttonLabel: form.get('button_label'), buttonUrl: form.get('button_url') });
        await recordAudit(commandsMatch[2] ? 'custom_command_delete' : 'custom_command_save', { actorId: session.user.id, guildId: guild.id, targetId: form.get('name') });
        return redirect(response, `/dashboard/guild/${guild.id}/commands?saved=1`);
      } catch (error) {
        return sendHtml(response, 400, errorPage('A Custom Command mentése nem sikerült', error.message, session));
      }
    }
  }

  if(await require('./voice-rooms').route(client,request,response,url,session,{sendHtml,sendJson,readBody,redirect,layout,errorPage},userCanManageGuild))return;
  if(await require('./belv-divisions').route(client,request,response,url,session,{sendHtml,sendJson,readBody,redirect,layout,errorPage},userCanManageGuild))return;
  if(await require('./rewind-web').route(client,request,response,url,session,{sendHtml,readBody,readRawBody,redirect,layout,errorPage}))return;
  if(await require('./btk-web').route(client,request,response,url,session,{sendHtml,sendJson,readBody,redirect,layout,errorPage}))return;
  if(await require('./next-web').route(client,request,response,url,session,{sendHtml,sendJson,readBody,redirect,layout,errorPage}))return;
  if(await require('./platform-owner').route(client,request,response,url,session,{sendHtml,readBody,redirect,layout,errorPage}))return;
  if(await require('./platform-web').route(client,request,response,url,session,{sendHtml,sendJson,layout,readBody,redirect,errorPage}))return;

  if(await require('./platform-helpdesk').route(client,request,response,url,session,{redirect,sendHtml,sendJson,readBody,layout,errorPage}))return;

  const guildMatch = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})(?:\/(control|overview|moderation|automod|welcome|tickets|logs|reaction-roles|auto-role|level|giveaway|ai|security|stats|settings))?$/);
  if (guildMatch) {
    const guild = client.guilds.cache.get(guildMatch[1]);
    const oauthGuild = session.guilds.find((item) => item.id === guildMatch[1]) || (guild && isOwnerUser(session.user.id) ? {
      id: guild.id,
      name: guild.name,
      icon: guild.icon,
      owner: false,
      permissions: '0'
    } : null);
    if (!guild || !(await userCanManageGuild(session, oauthGuild, guild))) {
      return sendHtml(response, 403, errorPage('Nincs hozzáférésed', 'Ehhez a szerverhez nincs kezelői jogosultságod.', session));
    }
    if (request.method === 'GET') {
      if(!guildMatch[2])return redirect(response,`/dashboard/guild/${guild.id}/control`);
      if(guildMatch[2]==='overview')return redirect(response,`/dashboard/guild/${guild.id}/operations/overview`);
      if (guildMatch[2] && guildMatch[2] !== 'control') {
        return redirect(response, `/dashboard/guild/${guild.id}/control`);
      }
      return sendHtml(response, 200, settingsPage(guild, getGuildConfig(guild.id), session, url.searchParams.get('saved') === '1', { view: 'control', ticketSyncError: url.searchParams.get('ticketSyncError') === '1', showBtk: await require('./btk-web').canShow(guild, session) }));
    }
    if (request.method === 'POST') {
      let requestedConfig = null;
      const requestedView = 'control';
      try {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) {
          return sendHtml(response, 403, errorPage('Session expired', 'Refresh the page, then try again.', session));
        }
        const actor = session.user.id === guild.ownerId ? session.user :
          isOwnerUser(session.user.id) ? await guild.members.fetch({ user: session.user.id, force: true }).catch(() => null) :
            guild.members.cache.get(session.user.id);
        requestedConfig = configFromForm(guild, form, actor);
        validateConfiguration(requestedConfig, guild.id);
        const previousCommandLanguage = getGuildConfig(guild.id).commandLanguage;
        const config = await setGuildConfig(guild.id, requestedConfig, { actorId: session.user.id });
        await recordAudit('dashboard_settings_save', { actorId: session.user.id, guildId: guild.id });
        const results = await Promise.allSettled([
          syncConfiguredPanels(guild, config, client.user),
          syncBrandingPanels(guild, config, client.user),
          moduleEnabled(guild.id,'tickets') ? require('./ticket-operations').syncAllTicketMessages(client,guild.id) : Promise.resolve(),
          previousCommandLanguage === config.commandLanguage ? Promise.resolve() : syncGuildCommandLanguage(guild, config.commandLanguage)
        ]);
        let ticketSyncError = false;
        for (const result of results) {
          if (result.status === 'rejected' || result.value?.failed) {
            ticketSyncError = true;
            if (result.status === 'rejected') await recordError(result.reason, { command:'dashboard_settings_sync',guildId:guild.id,userId:session.user.id }).catch(()=>null);
          }
        }
        redirect(response, `/dashboard/guild/${guild.id}/${requestedView}?saved=1${ticketSyncError ? '&ticketSyncError=1' : ''}`);
        return;
      } catch (error) {
        await recordError(error, { command: 'dashboard_settings', guildId: guild.id, userId: session.user.id });
        if (requestedConfig) {
          return sendHtml(response, Number(error.statusCode || 400), settingsPage(guild, requestedConfig, session, false, {
            error: error.message,
            focus: error.configurationField || '',
            view: dashboardViewForField(error.configurationField || '', requestedView)
          }));
        }
        return sendHtml(response, 400, errorPage('Settings could not be saved', error.message, session));
      }
    }
  }
  return sendHtml(response, 404, errorPage('Az oldal nem található', 'Ellenőrizd a címet.', session));
}

function startDashboardServer(client, port, options = {}) {
  const http = require('node:http');
  const server = http.createServer((request, response) => {
    handleRequest(client, request, response, options.healthProvider, options.onPowerChanged).catch((error) => {
      console.error('Webes kezelőfelület hibája:', error);
      recordError(error, { command: `${request.method} ${request.url}` });
      if (!response.headersSent) sendHtml(response, 500, errorPage('Váratlan hiba', 'Próbáld újra később.'));
      else response.end();
    });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 20_000;
  server.keepAliveTimeout = 5_000;
  server.maxRequestsPerSocket = 100;
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  server.listen(port, '0.0.0.0', () => console.log(`NexaBot webes kezelőfelület elindult a ${port} porton.`));
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, value] of sessions) if (value.expiresAt < now) sessions.delete(key);
    for (const [key, value] of oauthStates) if (value < now) oauthStates.delete(key);
    for (const [key, value] of requestWindows) if (now - value.startedAt > 120_000) requestWindows.delete(key);
  }, 10 * 60 * 1000);
  cleanup.unref();
  return server;
}

function buildSettingsCommand() {
  const xpAmount = (name, description, key) => (option) => option.setName(name).setDescription(description)
    .setMinValue(activityLimits[key][0]).setMaxValue(activityLimits[key][1]);
  return new SlashCommandBuilder()
    .setName('beallitas')
    .setDescription('A NEXA szerverenkénti beállítása Discordból.')
    .addSubcommand((subcommand) => subcommand
      .setName('szintek')
      .setDescription('XP, szintlépések és jutalomlista. Üresen hagyva megmutatja a beállításokat.')
      .addBooleanOption((option) => option.setName('aktiv').setDescription('XP és automatikus rangjutalmak bekapcsolása'))
      .addIntegerOption((option) => option.setName('minimum').setDescription('Minimum XP üzenetenként').setMinValue(1).setMaxValue(50))
      .addIntegerOption((option) => option.setName('maximum').setDescription('Maximum XP üzenetenként').setMinValue(1).setMaxValue(100))
      .addIntegerOption((option) => option.setName('varakozas').setDescription('Két XP-jóváírás között eltelt idő másodpercben').setMinValue(15).setMaxValue(300))
      .addBooleanOption((option) => option.setName('ertesites').setDescription('Szintlépések bejelentése a szerveren'))
      .addBooleanOption((option) => option.setName('uzenetek').setDescription('Járjon XP az üzenetekért?'))
      .addBooleanOption((option) => option.setName('hang').setDescription('Járjon XP a hangcsatornában töltött időért?'))
      .addIntegerOption(xpAmount('hang-xp', 'XP egy teljes hangcsatornás időszakért', 'voiceAmount'))
      .addIntegerOption(xpAmount('hang-perc', 'Egy hangcsatornás időszak hossza percben', 'voiceMinutes'))
      .addIntegerOption(xpAmount('letszam', 'A hangcsatornában szükséges jogosult tagok száma', 'minMembers'))
      .addBooleanOption((option) => option.setName('nemitott-kizaras').setDescription('Kimaradjanak a némított mikrofonú tagok?'))
      .addIntegerOption(xpAmount('megosztas-xp', 'Képernyőmegosztási bónusz időszakonként (0 = kikapcsolva)', 'streamBonus'))
      .addBooleanOption((option) => option.setName('reakciok').setDescription('Kapjon a szerző XP-t egy másik tag reakciójáért?'))
      .addIntegerOption(xpAmount('reakcio-xp', 'XP a szerzőnek üzenetenként egyszer', 'reactionAmount'))
      .addIntegerOption(xpAmount('reakcio-varakozas', 'Várakozás két reakciójutalom között másodpercben', 'reactionCooldown')))
    .addSubcommand((subcommand) => subcommand
      .setName('szint-rang')
      .setDescription('Automatikus rangjutalom hozzáadása, áthelyezése másik szintre vagy törlése.')
      .addIntegerOption((option) => option.setName('szint').setDescription('A jutalomhoz szükséges szint').setMinValue(1).setMaxValue(1000).setRequired(true))
      .addRoleOption((option) => option.setName('rang').setDescription('Kiosztandó Discord-rang').setRequired(true))
      .addBooleanOption((option) => option.setName('torles').setDescription('Igen esetén törli a szabályt, a már megszerzett rangok megmaradnak')))
    .addSubcommand((subcommand) => subcommand
      .setName('attekintes')
      .setDescription('Megmutatja a szerver beállított csatornáit, rangjait és moduljait.'))
    .addSubcommand((subcommand) => subcommand
      .setName('modul')
      .setDescription('Bekapcsol vagy kikapcsol egy modult ezen a szerveren.')
      .addStringOption((option) => option.setName('modul').setDescription('A módosítandó modul').setRequired(true).addChoices(
        { name: 'Védelem', value: 'protection' }, { name: 'Moderáció', value: 'moderation' },
        { name: 'Ticketek', value: 'tickets' }, { name: 'Üdvözlő üzenetek', value: 'welcome' },
        { name: 'Szintek', value: 'levels' }, { name: 'Ötletek', value: 'suggestions' },
        { name: 'Egyedi parancsok', value: 'customCommands' }, { name: 'Rangválasztó panelek', value: 'reactionRoles' },
        { name: 'Nyereményjátékok', value: 'giveaways' }, { name: 'Naplózás', value: 'logging' },
        { name: 'Szolgálat', value: 'shift' }, { name: 'AI', value: 'ai' },
        { name: 'Ideiglenes hangcsatornák', value: 'tempVoice' }, { name: 'Ellenőrzés', value: 'verification' },
        { name: 'Kiemelt üzenetek', value: 'starboard' }, { name: 'Emlékeztetők', value: 'reminders' },
        { name: 'Automatizálások', value: 'automations' }
      ))
      .addBooleanOption((option) => option.setName('aktiv').setDescription('Bekapcsolás: igen, kikapcsolás: nem').setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('csatorna')
      .setDescription('Beállít egy funkcióhoz tartozó csatornát vagy kategóriát.')
      .addStringOption((option) => option.setName('funkcio').setDescription('Melyik funkció csatornája').setRequired(true).addChoices(
        { name: 'Biztonsági napló', value: 'securityLogs' }, { name: 'Általános napló', value: 'logs' },
        { name: 'Vezérlőközpont', value: 'controlCenter' }, { name: 'AI', value: 'ai' },
        { name: 'Ticket panel', value: 'ticketPanel' }, { name: 'Ticket kategória', value: 'ticketCategory' },
        { name: 'Moderációs panel', value: 'moderationPanel' }, { name: 'Belépési üzenet', value: 'welcome' },
        { name: 'Kilépési üzenet', value: 'goodbye' }, { name: 'Figyelmeztetések', value: 'warnings' },
        { name: 'Szintek', value: 'levels' }, { name: 'Ötletek', value: 'suggestions' },
        { name: 'Szolgálati napló', value: 'shiftLogs' }, { name: 'Közlemények', value: 'announcements' },
        { name: 'Ellenőrzés', value: 'verification' }, { name: 'Kiemelt üzenetek', value: 'starboard' },
        { name: 'Ideiglenes hangcsatorna váró', value: 'tempVoiceLobby' }, { name: 'Ideiglenes hang kategória', value: 'tempVoiceCategory' }
      ))
      .addChannelOption((option) => option.setName('csatorna').setDescription('Válassz csatornát, vagy hagyd üresen a beállítás törléséhez').setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('rang')
      .setDescription('Beállít egy funkcióhoz tartozó Discord-rangot.')
      .addStringOption((option) => option.setName('funkcio').setDescription('Mire használja a bot a rangot').setRequired(true).addChoices(
        { name: 'Személyzet / staff', value: 'staff' }, { name: 'Automata fiók', value: 'auto' },
        { name: 'Ellenőrzött tag', value: 'human' }, { name: 'Bot', value: 'bot' },
        { name: 'Dashboard hozzáférés', value: 'dashboard' }, { name: 'Szolgálat', value: 'shift' },
        { name: 'Hitelesített tag', value: 'verified' }
      ))
      .addRoleOption((option) => option.setName('rang').setDescription('Válassz rangot, vagy hagyd üresen a beállítás törléséhez').setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('uzenet')
      .setDescription('Személyre szabja a szerver automatikus üzeneteit.')
      .addStringOption((option) => option.setName('tipus').setDescription('Melyik üzenet szövege').setRequired(true).addChoices(
        { name: 'Belépési üzenet', value: 'welcome' }, { name: 'Kilépési üzenet', value: 'goodbye' },
        { name: 'Szintlépési üzenet', value: 'levelUp' }, { name: 'Ticket panel leírása', value: 'ticket' }
      ))
      .addStringOption((option) => option.setName('szoveg').setDescription('Az üzenet szövege. Használható: {tag}, {username}, {level}').setRequired(true).setMaxLength(1000)))
    .setDMPermission(false);
}

function buildRpCommands() {
  return [
    new SlashCommandBuilder()
      .setName('telepites')
      .setDescription('Telepíti az Owner által engedélyezett teljes RP-alaprendszert.')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .setDMPermission(false),
    new SlashCommandBuilder()
      .setName('dokumentum-panelek')
      .setDescription('Telepíti az RP dokumentumpaneleket a meglévő csatornákba.')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .setDMPermission(false),
    
  ];
}

module.exports = {
  escapeHtml,
  environmentReadiness,
  ownerDashboard,
  ownerGuildPage,
  ownerArchitectPage,
  ownerDocumentsPage,
  ownerTgfForgePage,
  ownerChronoGuardPage,
  ownerAegisPage,
  knowledgeBasePage,
  configFromForm,
  validateConfiguration,
  userCanManageGuild,
  upsertPanel,
  syncConfiguredPanels,
  syncBrandingPanels,
  syncTicketPanels,
  syncAllTicketPanels,
  syncGuildCommandLanguage,
  startDashboardServer,
  buildSettingsCommand,
  forceCommandLocale,
  buildRpCommands
};
