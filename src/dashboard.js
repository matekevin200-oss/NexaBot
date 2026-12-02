Warning: truncated output (original token count: 13728)
Total output lines: 500

const { buildTicketCommand }=require('./ticket-operations');
const { diagnosticsPage }=require('./owner-diagnostics');
const crypto = require('node:crypto');
const { ChannelType, EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { NAMES, SUPPORT_GUILD_ID } = require('./constants');
const { dashboardTheme } = require('./dashboard-theme');
const { ticketOptionsFromForm,ticketAdvancedFields,BASE_TICKET_TYPES } = require('./workflow-ui');
const { ticketOptions } = require('./workflow-options');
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
const { listWebTickets, listAllWebTickets, getWebTicket, createWebTicket, addWebReply, manageWebTicket, addInternalNote, rateWebTicket, listNotifications, markNotificationsRead } = require('./web-support');
const { controlCenterPanel } = require('./control-center');
const {
  runtimeStats,
  usageSummary,
  operationalSummary,
  recentEvents,
  recentGuildEvents,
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
const requestWindows = new Map();
const sessionSigningKey = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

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
    .replace(/'/g, '&#039;');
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
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https://cdn.discordapp.com https://media.discordapp.net data:; style-src 'unsafe-inline'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com; frame-ancestors 'none'; base-uri 'self'",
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
  qsa('.side-link').forEach((link)=>{
    const target=new URL(link.href,location.origin);const targetPath=target.pathname.replace(/\/$/,'')||'/';
    const exact=targetPath===path&&!target.hash;const ownerHash=targetPath===path&&Boolean(target.hash)&&(hash?target.hash===hash:target.hash==='#overview');
    link.classList.toggle('active',Boolean(exact||ownerHash));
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
function wireTicketPanelTypes(){
  const channels=qs('#channel_ticketPanels'),list=qs('[data-ticket-panel-type-list]'),template=qs('#ticket-panel-type-template');
  if(!channels||!list||!template)return;
  const hu=document.documentElement.lang==='hu';
  const render=()=>{
    const previous=new Map(qsa('[data-ticket-panel-type]',list).map(field=>[field.dataset.ticketPanelType,field.value]));
    const selected=Array.from(channels.selectedOptions);list.replaceChildren();
    if(!selected.length){const empty=document.createElement('p');empty.className='help';empty.textContent=hu?'Először válaszd ki fent a panelcsatornákat.':'Select panel channels above first.';list.append(empty);return;}
    for(const channel of selected){const row=document.createElement('div');row.className='ticket-panel-type-row';row.style.cssText='display:grid;grid-template-columns:1fr minmax(240px,1fr);gap:12px;align-items:center;margin-bottom:10px;padding:12px;border:1px solid var(--border,#444);border-radius:12px';const label=document.createElement('label');label.textContent='# '+channel.textContent.replace(/^#\s*/, '');const field=template.cloneNode(true);field.removeAttribute('id');field.hidden=false;field.name='ticket_panel_type_'+channel.value;field.dataset.ticketPanelType=channel.value;field.value=previous.get(channel.value)||'';row.append(label,field);list.append(row);}
  };
  if(channels.dataset.ticketTypeWired!=='1'){channels.addEventListener('change',render);channels.dataset.ticketTypeWired='1';}render();
}
function validationBanner(form,message){let node=qs('.client-validation',form);if(!node){node=document.createElement('div');node.className='notice error client-validation';form.prepend(node);}node.textContent=message;return node;}
function validateSettings(form){
  const rules=[['module_moderation',['channel_moderationPanel','channel_logs','role_staff'],'Moderation'],['module_tickets',['channel_ticketPanel','channel_ticketCategory','role_staff'],'Tickets'],['module_welcome',['channel_welcome'],'Welcome'],['module_suggestions',['channel_suggestions'],'Community'],['module_shift',['channel_shiftLogs','role_shift'],'Shift'],['module_verification',['channel_verification','role_verified'],'Verification'],['module_starboard',['channel_starboard'],'Starboard'],['module_tempVoice',['channel_tempVoiceLobby'],'Temporary voice'],['module_protection',['channel_securityLogs'],'Protection']];
  qsa('.field-invalid',form).forEach((node)=>node.classList.remove('field-invalid'));
  for(const [toggle,required,label] of rules){const enabled=qs('[name="'+toggle+'"]',form);if(!enabled||!enabled.checked)continue;for(const name of required){const field=qs('[name="'+name+'"]',form);if(toggle==='module_tickets'&&name==='role_staff'&&qsa('[name="ticket_agent_roles"] option:checked',form).length)continue;if(field&&!String(field.value||'').trim()){field.classList.add('field-invalid');validationBanner(form,label+' is enabled, but a required field is missing. Your other settings are still here.');field.closest('.card')?.classList.add('section-attention');field.scrollIntoView({behavior:'smooth',block:'center'});field.focus({preventScroll:true});toast(label+': required setting missing','warn',5200);return false;}}}
  const tickets=qs('[name="module_tickets"]',form);if(tickets&&tickets.checked&&!qsa('[name^="ticket_type_"]:checked',form).length&&!/^[a-z][a-z0-9_-]{0,31}\|.+$/m.test(qs('[name="ticket_custom_types"]',form)?.value||'')){const first=qs('[name^="ticket_type_"]',form);if(first){first.classList.add('field-invalid');first.scrollIntoView({behavior:'smooth',block:'center'});}validationBanner(form,'Tickets are enabled, but no ticket type is selected. Choose at least one type; your other settings are unchanged.');toast('Ticket Center: select at least one ticket type','warn',5200);return false;}return true;
}
function draftKey(form){return 'nexa:draft:'+new URL(form.action,location.origin).pathname;}
function serializeDraft(form){const values={};for(const el of form.elements){if(!el.name||el.name==='csrf'||el.disabled)continue;if((el.type==='checkbox'||el.type==='radio')){values[el.name]=el.checked;}else if(el.multiple){values[el.name]=Array.from(el.selectedOptions).map(o=>o.value);}else{values[el.name]=el.value;}}return {at:Date.now(),values};}
function restoreDraft(form){if(new URLSearchParams(location.search).get('saved')==='1'){sessionStorage.removeItem(draftKey(form));return;}let draft=null;try{draft=JSON.parse(sessionStorage.getItem(draftKey(form))||'null');}catch(_e){}if(!draft||Date.now()-Number(draft.at||0)>7200000)return;for(const el of form.elements){if(!el.name||!(el.name in draft.values)||el.name==='csrf'||el.disabled)continue;const value=draft.values[el.name];if(el.type==='checkbox'||el.type==='radio')el.checked=Boolean(value);else if(el.multiple){const wanted=new Set(Array.isArray(value)?value:[]);Array.from(el.options).forEach(o=>o.selected=wanted.has(o.value));}else el.value=String(value??'');}const state=qs('[data-draft-state]',form);if(state){state.textContent=document.documentElement.lang==='hu'?'Nem mentett piszkozat visszaállítva':'Unsaved draft restored';state.classList.add('unsaved');}toast(document.documentElement.lang==='hu'?'A nem mentett beállításaidat visszaállítottam.':'Your unsaved settings draft was restored.','warn',4200);}
function wireDraft(form){restoreDraft(form);let timer=null;const save=()=>{clearTimeout(timer);timer=setTimeout(()=>{try{sessionStorage.setItem(draftKey(form),JSON.stringify(serializeDraft(form)));const state=qs('[data-draft-state]',form);if(state){state.textContent=document.documentElement.lang==='hu'?'Nem mentett módosítások':'Unsaved changes';state.classList.add('unsaved');}}catch(_e){}},180);};form.addEventListener('input',save);form.addEventListener('change',save);}
function renderSupportMessages(root,messages){const list=qs('[data-support-messages]…3728 tokens truncated… 30px rgba(0,0,0,.12);transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}
body.nexa-v153:not(.nexa-settings-page) .card:before{background:linear-gradient(120deg,rgba(148,122,255,.035),transparent 55%);pointer-events:none}
body.nexa-v153:not(.nexa-settings-page) .card:hover{border-color:color-mix(in srgb,var(--primary) 42%,var(--line));box-shadow:0 14px 36px rgba(0,0,0,.18)}
body.nexa-v153:not(.nexa-settings-page) .section.card,body.nexa-v153:not(.nexa-settings-page) .card.section{padding:22px}
body.nexa-v153:not(.nexa-settings-page) .grid{gap:15px}
body.nexa-v153:not(.nexa-settings-page) .stats{gap:11px;margin:18px 0;background:transparent;border:0}
body.nexa-v153:not(.nexa-settings-page) .stat{position:relative;overflow:hidden;min-height:96px;padding:17px 18px;border:1px solid var(--line);border-radius:14px;background:linear-gradient(145deg,var(--card),color-mix(in srgb,var(--card) 80%,var(--panel)));box-shadow:0 8px 24px rgba(0,0,0,.10)}
body.nexa-v153:not(.nexa-settings-page) .stat:after{content:'';position:absolute;right:-23px;top:-34px;width:88px;height:88px;border:1px solid rgba(160,135,255,.12);border-radius:50%;box-shadow:0 0 0 12px rgba(160,135,255,.025),0 0 0 25px rgba(160,135,255,.018)}
body.nexa-v153:not(.nexa-settings-page) .stat-value{font-size:clamp(23px,2.2vw,32px);font-weight:770;letter-spacing:-.8px}
body.nexa-v153:not(.nexa-settings-page) .stat-label{color:#929bb0;font-size:9px;font-weight:800;letter-spacing:.8px}
body.nexa-v153:not(.nexa-settings-page) .btn{min-height:39px;border-radius:9px;background:linear-gradient(135deg,#9878ff,#704ce0)!important;border:1px solid #a38aff!important;color:#fff!important;box-shadow:0 6px 18px rgba(112,76,224,.17)!important;transition:filter .16s,transform .16s,box-shadow .16s}
body.nexa-v153:not(.nexa-settings-page) .btn:hover{filter:brightness(1.08);transform:translateY(-1px);box-shadow:0 9px 22px rgba(112,76,224,.22)!important}
body.nexa-v153:not(.nexa-settings-page) .btn.secondary,body.nexa-v153:not(.nexa-settings-page) .btn.green{background:var(--card2)!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:none!important}
body.nexa-v153:not(.nexa-settings-page) .btn.danger{background:linear-gradient(135deg,#c64e66,#92334a)!important;border-color:#dc7386!important;color:#fff!important}
body.nexa-v153:not(.nexa-settings-page) input:not([type=checkbox]):not([type=radio]),body.nexa-v153:not(.nexa-settings-page) select,body.nexa-v153:not(.nexa-settings-page) textarea{border:1px solid var(--line)!important;border-radius:9px;background:color-mix(in srgb,var(--panel) 86%,black)!important;color:var(--text)!important;transition:border-color .15s,box-shadow .15s}
body.nexa-v153:not(.nexa-settings-page) input:focus,body.nexa-v153:not(.nexa-settings-page) select:focus,body.nexa-v153:not(.nexa-settings-page) textarea:focus{border-color:#9d80ff!important;box-shadow:0 0 0 3px rgba(138,99,255,.13)!important;outline:0}
body.nexa-v153:not(.nexa-settings-page) .badge{border:1px solid rgba(88,214,188,.22);border-radius:999px;background:rgba(88,214,188,.08);color:#87e4d1}
body.nexa-v153:not(.nexa-settings-page) .badge.pro{border-color:rgba(138,99,255,.28);background:rgba(138,99,255,.11);color:#c2b0ff}
body.nexa-v153:not(.nexa-settings-page) .badge.ultimate{border-color:rgba(241,183,94,.28);background:rgba(241,183,94,.09);color:#efc47d}
body.nexa-v153:not(.nexa-settings-page) .notice{border-radius:12px;background:rgba(88,214,188,.075);border-color:rgba(88,214,188,.23);color:#a6eadb}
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
body.nexa-v153:not(.nexa-settings-page) .n5-dashboard-toolbar{border-color:var(--line);border-radius:15px;background:linear-gradient(125deg,rgba(138,99,255,.10),rgba(255,255,255,.015) 58%,rgba(88,214,188,.035))}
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
body.nexa-v153:not(.nexa-settings-page){--bg:#08110e;--panel:#0d1914;--card:#12221a;--card2:#172b20;--line:#294337;--text:#edf5ef;--muted:#9cafA3;--primary:#68c994;--accent:#70d7a5;--cyan:#8bd9b1;background:radial-gradient(900px 560px at 84% -18%,rgba(51,114,77,.20),transparent 72%),linear-gradient(150deg,#08110e,#0b1711 55%,#08110e)!important;color:var(--text)!important}
body.nexa-v153:not(.nexa-settings-page) .topbar{background:rgba(7,16,12,.94)!important;border-bottom-color:#263e31!important;box-shadow:0 7px 24px rgba(0,0,0,.2)!important}
body.nexa-v153:not(.nexa-settings-page) .brand-mark{background:linear-gradient(145deg,#8bd6a9,#55ae79)!important;color:#07130b!important;box-shadow:0 5px 18px rgba(71,168,108,.2)!important} body.nexa-v153:not(.nexa-settings-page) .brand-text span{color:#83d9a5!important}
body.nexa-v153:not(.nexa-settings-page) .live-pill{background:#10231a!important;border-color:#315943!important;color:#a6d6b6!important}
body.nexa-v153:not(.nexa-settings-page) .navlinks{background:#0c1913!important;border-color:#294236!important} body.nexa-v153:not(.nexa-settings-page) .navlinks a:hover,body.nexa-v153:not(.nexa-settings-page) .navlinks a.active{background:#173324!important;color:#eaf7ee!important} body.nexa-v153:not(.nexa-settings-page) .navlinks a.active:after{background:#6dcd92!important;box-shadow:none!important}
body.nexa-v153:not(.nexa-settings-page) .sidebar{background:linear-gradient(180deg,#0c1812,#08110d)!important;border-color:#253c2e!important} body.nexa-v153:not(.nexa-settings-page) .side-link{color:#9cafA3!important}
body.nexa-v153:not(.nexa-settings-page) .side-link:hover{background:#14261b!important;border-color:#2d4937!important;color:#edf6ef!important} body.nexa-v153:not(.nexa-settings-page) .side-link.active{background:linear-gradient(90deg,#193b28,#13271c)!important;border-color:#365640!important;box-shadow:inset 3px 0 #72d39a!important;color:#f4fbf6!important}
body.nexa-v153:not(.nexa-settings-page) .side-icon{background:#14261b!important;border-color:#294236!important;color:#8fcba5!important} body.nexa-v153:not(.nexa-settings-page) .side-link.active .side-icon{background:#20412d!important;border-color:#3a6547!important;color:#b9ecc9!important}
body.nexa-v153:not(.nexa-settings-page) .contextbar{color:#85a08e!important} body.nexa-v153:not(.nexa-settings-page) .contextbar strong{color:#dcebe0!important} body.nexa-v153:not(.nexa-settings-page) .section-kicker,body.nexa-v153:not(.nexa-settings-page) .eyebrow,body.nexa-v153:not(.nexa-settings-page) .n5-eyebrow{color:#8ed5a7!important}
body.nexa-v153:not(.nexa-settings-page) .card,body.nexa-v153:not(.nexa-settings-page) .section,body.nexa-v153:not(.nexa-settings-page) .panel,body.nexa-v153:not(.nexa-settings-page) .owner-server,body.nexa-v153:not(.nexa-settings-page) .n5-widget,body.nexa-v153:not(.nexa-settings-page) .n5-card{background:linear-gradient(145deg,#13241b,#0e1b14)!important;border-color:#294337!important;color:var(--text)!important;box-shadow:0 12px 32px rgba(0,0,0,.18)!important}
body.nexa-v153:not(.nexa-settings-page) .card:hover,body.nexa-v153:not(.nexa-settings-page) .owner-server:hover{border-color:#467654!important;box-shadow:0 16px 38px rgba(0,0,0,.24)!important}
body.nexa-v153:not(.nexa-settings-page) .stat,body.nexa-v153:not(.nexa-settings-page) .owner-server-metric,body.nexa-v153:not(.nexa-settings-page) .n5-widget-kpi{background:linear-gradient(145deg,#15281d,#102018)!important;border-color:#2d4938!important}
body.nexa-v153:not(.nexa-settings-page) .stat:after{border-color:#74c99428!important;box-shadow:0 0 0 12px #74c9940a,0 0 0 25px #74c99408!important}
body.nexa-v153:not(.nexa-settings-page) .btn:not(.secondary):not(.danger):not(.red),body.nexa-v153:not(.nexa-settings-page) .button.primary{background:linear-gradient(135deg,#78d49a,#55b57c)!important;border-color:#85dfa7!important;color:#08140d!important;box-shadow:0 6px 18px rgba(68,160,102,.16)!important}
body.nexa-v153:not(.nexa-settings-page) .btn.secondary,body.nexa-v153:not(.nexa-settings-page) .button.secondary{background:#14251b!important;border-color:#36513f!important;color:#dcebe0!important;box-shadow:none!important} body.nexa-v153:not(.nexa-settings-page) .btn.green{background:linear-gradient(135deg,#6bc58d,#459b68)!important;border-color:#83d5a0!important;color:#07130b!important}
body.nexa-v153:not(.nexa-settings-page) .badge{background:#102a1c!important;border-color:#326847!important;color:#96dfae!important} body.nexa-v153:not(.nexa-settings-page) .badge.pro{background:#18291e!important;border-color:#46634c!important;color:#c5dfc9!important} body.nexa-v153:not(.nexa-settings-page) .badge.ultimate{background:#2a2115!important;border-color:#6c5330!important;color:#edc788!important}
body.nexa-v153:not(.nexa-settings-page) .notice{background:#10251a!important;border-color:#315f42!important;color:#b9e2c4!important} body.nexa-v153:not(.nexa-settings-page) .notice.warn{background:#271f12!important;border-color:#69522e!important;color:#edd39a!important}
body.nexa-v153:not(.nexa-settings-page) input:not([type=checkbox]):not([type=radio]),body.nexa-v153:not(.nexa-settings-page) select,body.nexa-v153:not(.nexa-settings-page) textarea{background:#09140e!important;border-color:#30483a!important;color:#edf5ef!important} body.nexa-v153:not(.nexa-settings-page) input:focus,body.nexa-v153:not(.nexa-settings-page) select:focus,body.nexa-v153:not(.nexa-settings-page) textarea:focus{border-color:#73c792!important;box-shadow:0 0 0 3px #65c78922!important}
body.nexa-v153:not(.nexa-settings-page) .dashboard-server{grid-template-columns:48px minmax(0,1fr);min-height:158px;padding:16px!important;border-radius:12px!important} body.nexa-v153:not(.nexa-settings-page) .dashboard-server>img,body.nexa-v153:not(.nexa-settings-page) .dashboard-server>.server-icon{width:48px;height:48px;border-radius:11px!important;border-color:#355744!important}
body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(4,minmax(0,1fr));gap:12px!important} body.nexa-v153:not(.nexa-settings-page) .dashboard-server .actions{display:grid;grid-template-columns:1fr 1.15fr;gap:7px;margin-top:4px} body.nexa-v153:not(.nexa-settings-page) .dashboard-server .actions .btn{font-size:10px!important}
body.nexa-v153:not(.nexa-settings-page) .n5-widget-grip{background:#193023!important;border-color:#355742!important;color:#a2d7af!important} body.nexa-v153:not(.nexa-settings-page) .n5-status-chip{background:#14261b!important;border-color:#355440!important;color:#c3d8c9!important} body.nexa-v153:not(.nexa-settings-page) .n5-status-chip.is-active{background:#153322!important;border-color:#3c7950!important;color:#a4e0b4!important}
body.nexa-v153:not(.nexa-settings-page) .n5-ticket-id,body.nexa-v153:not(.nexa-settings-page) .n5-widget-footer-link{color:#92d8a6!important}
body.nexa-v153:not(.nexa-settings-page) .server-network-filter{display:grid;grid-template-columns:minmax(260px,1fr) minmax(180px,240px) auto;gap:9px;margin:0 0 8px;padding:11px;border:1px solid #294337;border-radius:11px;background:#0d1914}
body.nexa-v153:not(.nexa-settings-page) .server-network-search{display:flex;align-items:center;gap:9px;margin:0;padding:0 11px;border:1px solid #30483a;border-radius:8px;background:#09140e;color:#95b9a1}
body.nexa-v153:not(.nexa-settings-page) .server-network-search input{width:100%;min-width:0;border:0!important;background:transparent!important;box-shadow:none!important}
body.nexa-v153:not(.nexa-settings-page) .server-network-result{margin:0 0 12px;color:#8fa696;font-size:10px}
@media(max-width:760px){body.nexa-v153:not(.nexa-settings-page) .server-network-filter{grid-template-columns:1fr}body.nexa-v153:not(.nexa-settings-page) .server-network-filter .btn{width:100%}}
Warning: truncated output (original token count: 39702)
Total output lines: 500

@media(max-width:1380px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:1050px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){body.nexa-v153:not(.nexa-settings-page) .grid:has(>.dashboard-server){grid-template-columns:1fr}}
body.nexa-v153:not(.nexa-settings-page) .locale-switch a.active{background:#1b3826!important;border-color:#3c6949!important;color:#c9efd3!important}
body.nexa-v153:not(.nexa-settings-page) .live-dot{background:#72d39a!important;box-shadow:0 0 10px #72d39a55!important}
body.nexa-v153:not(.nexa-settings-page) .live-pill::before{background:#72d39a!important;box-shadow:0 0 10px #72d39a55!important}
body.nexa-v153:not(.nexa-settings-page) .n5-kpi-icon{background:#193023!important;border-color:#355742!important;color:#a8ddb5!important}
body.nexa-v153:not(.nexa-settings-page) .n5-case-avatar{background:#193023!important;border-color:#41634a!important;color:#c5e6cc!important}
body.nexa-v153:not(.nexa-settings-page) .n5-widget.is-drop-target{border-color:#79c995!important;box-shadow:0 0 0 2px #69c9852a!important}
body.nexa-v153:not(.nexa-settings-page) .n5-widget[draggable=true]{cursor:grab}
@media(prefers-reduced-motion:no-preference){body.nexa-v153:not(.nexa-settings-page) .card,body.nexa-v153:not(.nexa-settings-page) .stat,body.nexa-v153:not(.nexa-settings-page) .dashboard-server{transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}body.nexa-v153:not(.nexa-settings-page) .dashboard-server:hover{transform:translateY(-2px)}}

/* 25.7 workspace rebuild: dedicated authenticated shell, navigation rail and page canvas. */
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page){--bg:#08120e!important;--panel:#0e1a14!important;--card:#13231a!important;--card2:#1b3023!important;--line:#2b4435!important;--text:#edf5ef!important;--muted:#9cafA3!important;--primary:#68c994!important;--accent:#70d7a5!important;--cyan:#8bd9b1!important;background:radial-gradient(920px 500px at 72% -18%,rgba(62,138,91,.20),transparent 70%),#08120e!important;color:var(--text)!important}
html[data-n5-theme=dark] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page){--bg:#08120e!important;--panel:#0e1a14!important;--card:#13231a!important;--card2:#1b3023!important;--line:#2b4435!important;--text:#edf5ef!important;--muted:#9cafA3!important;--primary:#68c994!important;--accent:#70d7a5!important;--cyan:#8bd9b1!important}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page){--bg:#f1f6f2!important;--panel:#f9fcfa!important;--card:#ffffff!important;--card2:#edf5ef!important;--line:#d3e1d7!important;--text:#17251c!important;--muted:#617467!important;--primary:#287b4e!important;--accent:#318c59!important;--cyan:#438a66!important;background:linear-gradient(145deg,#eef5ef,#f8faf8)!important;color:var(--text)!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar{position:sticky;top:0;height:70px;background:#09150f!important;border-bottom:1px solid #263e30!important;box-shadow:0 10px 28px #0002!important;backdrop-filter:blur(18px)}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar{background:#fbfdfb!important;border-color:#d7e2d9!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar-inner{gap:15px;padding:0 24px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context{display:grid;gap:2px;min-width:170px;padding-left:5px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context span{color:#88a691;font-size:9px;font-weight:850;letter-spacing:1.3px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context strong{max-width:260px;overflow:hidden;color:#e5f1e8;font-size:12px;text-overflow:ellipsis;white-space:nowrap}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context strong{color:#21372a}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .brand-mark{background:linear-gradient(145deg,#84d3a0,#4eab72)!important;color:#08150d!important;box-shadow:0 6px 18px #4aaa7029!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .brand-text span{color:#82d8a2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .live-pill{margin-left:auto;border-color:#35533f!important;background:#122319!important;color:#bbd9c2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .live-pill::before{background:#70d7a5!important;box-shadow:0 0 10px #70d7a555!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .navlinks{display:none!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .locale-switch a.active{background:#1c3b29!important;border-color:#4a7354!important;color:#d7f0dc!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-app{display:grid;grid-template-columns:258px minmax(0,1fr);align-items:stretch;min-height:calc(100vh - 70px);max-width:100%;overflow:clip}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{position:sticky;top:70px;display:flex;flex-direction:column;min-width:0;width:258px;height:calc(100vh - 70px);padding:17px 13px 13px;background:#0b1711!important;border-right:1px solid #263d2f!important;overflow:auto}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{background:#f8fbf8!important;border-color:#d7e2d9!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head{display:flex;align-items:center;gap:11px;margin:0 2px 16px;padding:10px;border:1px solid #294335;border-radius:12px;background:linear-gradient(145deg,#14261b,#0e1a13)}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-mark{display:grid;place-items:center;width:36px;height:36px;flex:0 0 36px;border:1px solid #4f805e;border-radius:10px;background:#244630;color:#c4ebcb;font-size:17px;font-weight:900}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head>div{display:grid;min-width:0;gap:3px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head strong{overflow:hidden;color:#e1eee4;font-size:11px;text-overflow:ellipsis;white-space:nowrap}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-head small{overflow:hidden;color:#84a28d;font-size:8px;font-weight:800;letter-spacing:1px;text-overflow:ellipsis;white-space:nowrap}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-nav{min-height:0;overflow:auto;scrollbar-width:thin}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar-foot{display:flex;align-items:center;gap:8px;margin-top:auto;padding:13px 8px 2px;border-top:1px solid #263d2f;color:#88a391;font-size:9px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-online-indicator{width:7px;height:7px;border-radius:50%;background:#69ce91;box-shadow:0 0 9px #69ce9170}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-label{margin-top:14px;padding:6px 9px;color:#72907b!important;font-size:9px;letter-spacing:1.25px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-link{display:flex;gap:10px;margin:2px 0;padding:9px 10px;border:1px solid transparent;border-radius:8px;color:#9db1a2!important;font-size:11px;font-weight:650}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-link:hover,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .sidebar .side-link.active{border-color:#2e4c38!important;background:#193324!important;box-shadow:inset 3px 0 #72d39a!important;color:#eff8f1!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .side-icon{width:24px;height:24px;border-radius:7px;background:#172a1d!important;color:#9dd6ad!important;font-size:12px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar .footer-note{display:none}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-main{width:100%;min-width:0;max-width:none;margin:0;padding:30px clamp(18px,3vw,46px) 72px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;max-width:1480px;margin:0 auto 23px;padding:0 0 21px;border-bottom:1px solid #294236}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-overline{color:#82bd92;font-size:9px;font-weight:850;letter-spacing:1.8px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading h1{margin:7px 0 4px;color:#eef6f0;font-size:clamp(27px,3vw,38px);font-weight:780;letter-spacing:-1.2px;line-height:1.1}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading p{margin:0;color:#97aa9c;font-size:12px}
html[data-n5-theme=light] body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading h1{color:#1c3023}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status{display:flex;align-items:center;gap:8px;padding:8px 11px;border:1px solid #315540;border-radius:8px;background:#102319;color:#bce0c5;font-size:10px;font-weight:750;text-decoration:none;white-space:nowrap}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status i{width:7px;height:7px;border-radius:50%;background:#6dce91;box-shadow:0 0 8px #6dce9170}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status span{margin-left:3px;color:#90b59a}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content{display:grid;gap:18px;width:100%;max-width:1480px;min-width:0;margin:0 auto}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content>.page-head:first-child{display:none!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content>*{min-width:0}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin:0}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat{min-height:96px;padding:15px;border:1px solid #2d4938!important;border-radius:12px!important;background:linear-gradient(155deg,#172a1e,#102018)!important;box-shadow:0 8px 24px #0002!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat-value{font-size:25px;letter-spacing:-.6px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat-label{margin-top:8px;color:#91a998!important;font-size:9px;font-weight:780;letter-spacing:.65px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .card,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .section{border:1px solid #2b4435!important;border-radius:13px!important;background:linear-gradient(155deg,#14251b,#0e1a13)!important;box-shadow:0 10px 28px #0002!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .card.section,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .section.card{padding:20px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content h2{color:#e8f2eb;font-size:18px;letter-spacing:-.3px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content h3{color:#dcebe0;font-size:14px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .muted{color:#99ab9e!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav{position:sticky;top:82px;z-index:10;display:flex;gap:4px;max-width:100%;margin:0;padding:6px;border:1px solid #294335;border-radius:11px;background:#0d1a13;overflow-x:auto;scrollbar-width:thin}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav a{flex:0 0 auto;padding:8px 12px;border-radius:7px;color:#9bb2a0;font-size:10px;font-weight:750;text-decoration:none}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav a:hover{background:#183323;color:#e8f4eb}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-server-grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:14px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-server{display:grid;min-width:0;padding:18px!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-server-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search{grid-template-columns:minmax(180px,1fr) auto auto auto;gap:9px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search input,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content input:not([type=checkbox]):not([type=radio]),body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content select,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content textarea{min-width:0;border:1px solid #35513e!important;border-radius:8px!important;background:#0b1710!important;color:#edf5ef!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .record-list,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .table-wrap,body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content [style*="overflow:auto"]{max-width:100%;overflow:auto}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content table{width:100%;min-width:650px;border-collapse:separate;border-spacing:0;border:1px solid #2c4636;border-radius:10px;overflow:hidden}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content th{background:#17281d!important;color:#a9c0ae!important;font-size:9px;letter-spacing:.5px;text-transform:uppercase}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content td{border-bottom:1px solid #263d2f;color:#d9e7dc}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .btn:not(.secondary):not(.danger):not(.red){background:linear-gradient(135deg,#77cf96,#4eaa72)!important;border-color:#83d9a0!important;color:#07140c!important;box-shadow:0 6px 18px #4eaa7221!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .btn.secondary{border-color:#35503d!important;background:#17291e!important;color:#d6e8da!important;box-shadow:none!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice{border-radius:10px;background:#11261a!important;border-color:#355c40!important;color:#c3dfc9!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice.warn{background:#2c2516!important;border-color:#77603a!important;color:#f0d9a2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice.error{background:#2b1b1c!important;border-color:#754144!important;color:#f2c4c3!important}
@media(max-width:980px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-app{grid-template-columns:220px minmax(0,1fr)}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{width:220px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-main{padding-inline:22px}}
@media(max-width:760px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .topbar-inner{gap:9px;padding:0 13px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-top-context{display:none}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-app{grid-template-columns:minmax(0,1fr);overflow:visible}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar{position:fixed;z-index:40;top:70px;left:0;bottom:0;width:min(310px,86vw);height:auto;transform:translateX(-105%);transition:transform .2s ease;box-shadow:20px 0 45px #0005}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .v2-sidebar.open{transform:translateX(0)}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-main{padding:23px 15px 56px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-heading{align-items:flex-start;flex-direction:column;margin-bottom:16px;padding-bottom:16px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-status{align-self:flex-start}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search{grid-template-columns:1fr 1fr}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search input{grid-column:1/-1}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stats{grid-template-columns:repeat(2,minmax(0,1fr))}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .locale-switch{display:none}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .profile-summary{display:none}}
@media(max-width:420px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat{min-height:82px;padding:11px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .stat-value{font-size:21px}body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .desktop-owner-nav a{padding:7px 9px}}

body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-page{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;max-width:1320px;margin:0 auto}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;min-height:185px;padding:30px 34px;border:1px solid #31543d;border-radius:18px;background:radial-gradient(700px 240px at 86% -20%,#39724a80,transparent 70%),linear-gradient(120deg,#14281b,#0c1911 74%);box-shadow:0 18px 50px #0002}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero .section-kicker{font-size:9px;letter-spacing:2px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero h2{margin:12px 0 5px;font-size:clamp(28px,4vw,44px);letter-spacing:-1.5px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero p{max-width:560px;margin:0;color:#a3b7a8;font-size:13px}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:7px;padding:8px;border:1px solid #294335;border-radius:13px;background:#0b1711}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a{display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 10px;border:1px solid transparent;border-radius:8px;color:#9cafA3;font-size:10px;font-weight:750;text-decoration:none;white-space:nowrap}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a span{color:#6e8d76;font-size:8px;font-weight:900}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a:hover,body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a.active{border-color:#355b40;background:#183323;color:#edf7ef}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a.active span{color:#8dd5a3}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-panel{display:grid;gap:16px;min-width:0;animation:nexaWorkspaceIn .24s ease-out both}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-panel>.section,body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-center-panel>.card{margin:0!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-pa…29702 tokens truncated…me:light}
body.nexa-v153{--bg:#0e1116;--panel:#11161f;--card:#171b23;--card2:#1e232c;--line:#272e38;--text:#e8edf7;--muted:#9aa6b8;--primary:#8050f4;--accent:#9b70ff;--cyan:#ab9aff;--red:#f16c78;--gold:#eab65d;--n5-shadow:0 12px 36px rgba(0,0,0,.22);background:radial-gradient(900px 500px at 72% -18%,rgba(124,92,255,.075),transparent 70%),var(--bg)!important;color:var(--text)!important;color-scheme:dark}
html[data-n5-theme=dark] body.nexa-v153{--bg:#0e1116;--panel:#11161f;--card:#171b23;--card2:#1e232c;--line:#272e38;--text:#e8edf7;--muted:#9aa6b8;--primary:#8050f4;--accent:#9b70ff;--cyan:#ab9aff;--red:#f16c78;--gold:#eab65d;--n5-shadow:0 12px 36px rgba(0,0,0,.22)}
html[data-n5-theme=light] body.nexa-v153{--bg:#f3f4f8;--panel:#fff;--card:#fff;--card2:#f0eff8;--line:#dedfeb;--text:#242536;--muted:#6e7184;--primary:#6847d8;--accent:#7554e8;--cyan:#6455be;--red:#b34e5d;--gold:#936520;--n5-shadow:0 8px 22px rgba(34,31,59,.07);background:var(--bg)!important;color:var(--text)!important;color-scheme:light}
.nexa-v153 .topbar,.nexa-v153 .sidebar,.nexa-v153 .contextbar{background:color-mix(in srgb,var(--panel) 96%,transparent)!important;border-color:var(--line)!important;box-shadow:none!important;backdrop-filter:blur(12px)!important;-webkit-backdrop-filter:blur(12px)!important}
.nexa-v153 .sidebar{background:linear-gradient(180deg,var(--panel),color-mix(in srgb,var(--panel) 92%,#08090d))!important}
.nexa-v153 .app,.nexa-v153 .app>main,.nexa-v153 .main-shell,.nexa-v153 .public-main{background:transparent!important;color:var(--text)!important}
.nexa-v153 .card,.nexa-v153 .section,.nexa-v153 .panel,.nexa-v153 .owner-server,.nexa-v153 .control-ribbon,.nexa-v153 .settings-jump,.nexa-v153 .desktop-owner-nav,.nexa-v153 .owner-search,.nexa-v153 .server-context,.nexa-v153 .side-search,.nexa-v153 .n5-card,.nexa-v153 .ticket-center{background:linear-gradient(145deg,color-mix(in srgb,var(--card) 97%,#fff 3%),var(--card))!important;background-image:none!important;border-color:var(--line)!important;color:var(--text)!important;box-shadow:var(--n5-shadow)!important}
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
html[data-n5-theme=light] .nexa-v153 input,html[data-n5-theme=light] .nexa-v153 select,html[data-n5-theme=light] .nexa-v153 textarea,html[data-n5-theme=light] .nexa-v153 .owner-search input[type=search]{background:#fff!important;border-color:var(--line)!important;color:var(--text)!important}
.nexa-v153 input:focus,.nexa-v153 select:focus,.nexa-v153 textarea:focus{border-color:#8d6aff!important;box-shadow:0 0 0 3px rgba(124,92,255,.16)!important}
.nexa-v153 .btn,.nexa-v153 .button,.nexa-v153 button{background-color:#1a2030!important;background-image:none!important;border-color:#30384a!important;color:var(--text)!important;box-shadow:none!important}
.nexa-v153 .btn.primary,.nexa-v153 .button.primary,.nexa-v153 button.primary,.nexa-v153 .btn:not(.secondary):not(.green):not(.danger){background:linear-gradient(135deg,#8254f1,#663bd9)!important;border-color:#8f6aff!important;color:#fff!important;box-shadow:0 5px 16px rgba(105,69,223,.18)!important}
.nexa-v153 .btn.secondary,.nexa-v153 .btn.green,.nexa-v153 .locale-switch,.nexa-v153 .locale-switch a,.nexa-v153 .live-pill,.nexa-v153 .icon-button,.nexa-v153 .sidebar-toggle,.nexa-v153 [data-n5-theme-toggle]{background:#171d29!important;background-image:none!important;border-color:#2b3342!important;color:#dce1eb!important;box-shadow:none!important}
.nexa-v153 .btn.green{background:#10251f!important;border-color:#244b3e!important;color:#9be0bf!important}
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
${require('./dashboard-theme').controlOsOverride()}</style></head><body data-session-user="${escapeHtml(user?.id||'')}" class="nexa-v153 ${ownerView ? 'owner-mode' : ''}${isGuildSettingsPage ? ' nexa-settings-page' : ''}${redesignShell ? ' app-redesign-v26' : ''}${activePage ? ` page-${escapeHtml(activePage)}` : ''}"><header class="topbar${redesignShell ? ' v2-topbar' : ''}"><div class="topbar-inner">${user ? `<button class="sidebar-toggle" type="button" data-sidebar-toggle aria-label="Menu">☰</button>` : ``}<a class="brand" href="${homeUrl}"><span class="brand-mark">N</span><span class="brand-text">Nexa<span>Bot</span></span></a>${redesignShell ? `<div class="v2-top-context"><span>${ownerView ? 'NEXA / OWNER OPERATIONS' : activeGuildId ? 'NEXA / SERVER CONTROL' : 'NEXA / WORKSPACE'}</span><strong>${escapeHtml(currentGuild?.name || (ownerView ? 'Owner Center' : title))}</strong></div>` : ''}<a class="live-pill" href="/health">NEXA · SYSTEM STATUS</a><nav class="navlinks" aria-label="${pageLanguage === 'en' ? 'Main navigation' : 'Fő navigáció'}"><a${navClass('platform')} href="${platformUrl}">${platformLabel}</a><a${navClass('commands')} href="${commandsUrl}">${commandsLabel}</a><a${navClass('subscriptions')} href="${pricingUrl}">${pricingLabel}</a><a${navClass('guide')} href="${guideUrl}">${guideLabel}</a><a${navClass('privacy')} href="${privacyUrl}">${privacyLabel}</a></nav><div class="spacer"></div><button class="btn secondary small" type="button" data-n5-theme-toggle aria-label="Toggle theme">◐</button>${localeSwitcher}${userMenu}</div></header>${user ? (redesignShell ? `<div class="v2-app"><aside class="sidebar v2-sidebar" id="workspace-navigation"><div class="v2-sidebar-head"><span class="v2-sidebar-mark">N</span><div><strong>${ownerView ? 'Owner Operations' : currentGuild?.name || (pageLanguage === 'en' ? 'Workspace' : 'Munkaterület')}</strong><small>${ownerView ? 'SYSTEM CONTROL' : activeGuildId || 'NEXA COMMAND DECK'}</small></div></div><div class="v2-sidebar-nav">${sidebarNavigation}</div><div class="v2-sidebar-foot"><span class="v2-online-indicator"></span><span>${pageLanguage === 'en' ? 'NEXA services operational' : 'NEXA szolgáltatások működnek'}</span></div></aside><main class="workspace-main"><header class="workspace-heading"><div><div class="workspace-overline">${ownerView ? 'OWNER CENTER' : activeGuildId ? 'SERVER WORKSPACE' : 'NEXA DASHBOARD'}</div><h1>${escapeHtml(title)}</h1><p>${ownerView ? (pageLanguage === 'en' ? 'System overview, service health and administration.' : 'Rendszeráttekintés, szolgáltatásállapot és adminisztráció.') : activeGuildId ? (pageLanguage === 'en' ? 'Manage this Discord server from one workspace.' : 'A Discord-szerver kezelése egyetlen munkafelületről.') : (pageLanguage === 'en' ? 'Your servers, account and NEXA tools.' : 'Szervereid, fiókod és NEXA eszközeid.')}</p></div><a class="workspace-status" href="/health"><i></i>${pageLanguage === 'en' ? 'Systems online' : 'Rendszerek online'} <span>↗</span></a></header><div class="workspace-content">${content}</div></main></div>` : `<div class="app"><aside class="sidebar">${sidebarNavigation}<div class="footer-note">${escapeHtml(productName)}<br><span class="footer-release">NEXA 5.0 Next Generation • build 25.8.4</span></div></aside><main><div class="contextbar"><span>NEXA</span><b>›</b><span>${ownerView ? 'OWNER' : 'CONTROL'}</span><b>›</b><strong data-current-location>${escapeHtml(title)}</strong></div>${content}</main></div>`) : `<main class="public-main">${content}</main>`}<dialog id="n5-palette"><div class="n5-tools"><h2>${pageLanguage==='en'?'Find anything':'Keresés'}</h2><button type="button" class="btn secondary" data-n5-search-close>×</button></div><input type="search" aria-label="Search"><div class="n5-search-results" data-search-results></div></dialog><script src="/assets/nexa-dashboard.js" defer></script><script src="/assets/nexa-next.js" defer></script>${scrollRestoreScript}</body></html>`;
Warning: truncated output (original token count: 16860)
Total output lines: 500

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

function uptimeLabel(seconds, language) {
  const hours = Math.floor((Number(seconds) || 0) / 3600);
  if (hours >= 24) return `${Math.floor(hours / 24)} ${language === 'en' ? 'days' : 'nap'}`;
  if (hours >= 1) return `${hours} ${language === 'en' ? 'hours' : 'óra'}`;
  return `${Math.max(1, Math.floor((Number(seconds) || 0) / 60))} ${language === 'en' ? 'min' : 'perc'}`;
}

function landing(client, session, language = 'hu') {
  const en = language === 'en';
  const guilds = [...client.guilds.cache.values()];
  const guildCount = guilds.length;
  const memberCount = guilds.reduce((sum, guild) => sum + Number(guild.memberCount || 0), 0);
  const activeModules = guilds.reduce((sum, guild) => sum + Object.values(getGuildConfig(guild.id).modules || {}).filter(Boolean).length, 0);
  const runtime = runtimeStats(client);
  const online = client.isReady?.() !== false;
  const dashboardHref = session ? '/dashboard' : '/login';
  const copy = en ? {
    eyebrow: 'DISCORD SERVER MANAGEMENT, MADE SIMPLE', subhead: 'More than a Discord bot.', lead: 'Reliable tools for a safer, more organised and more active community.',
    primary: session ? 'Open dashboard' : 'Get started', secondary: 'See how NEXA works',
    overview: 'Server overview', connected: 'Connected', servers: 'Servers', members: 'Members', modules: 'Active modules', uptime: 'Uptime',
    features: [['◆', 'Advanced moderation', 'Automation, protection and a complete action history.'], ['♙', 'Community tools', 'Tickets, roles and welcome flows for your members.'], ['▥', 'Clear reporting', 'Useful server activity and operational status in one view.'], ['⚙', 'Flexible controls', 'Configure each server separately, with permissions kept in view.']],
    status: online ? 'All core systems operational' : 'NEXA is starting',
    footer: 'NEXA Bot · Discord community management'
  } : {
    eyebrow: 'DISCORD-SZERVERKEZELÉS EGYSZERŰEN', subhead: 'Több, mint egy Discord bot.', lead: 'Stabil eszközök a biztonságosabb, rendezettebb és aktívabb közösségért.',
    primary: session ? 'Vezérlőpult megnyitása' : 'Kezdés ingyen', secondary: 'Tudj meg többet',
    overview: 'Szerver áttekintése', connected: 'Csatlakoztatva', servers: 'Kezelt szerver', members: 'Összes tag', modules: 'Aktív modul', uptime: 'Futási idő',
    features: [['◆', 'Fejlett moderáció', 'Automatikus védelem és részletes intézkedési naplók.'], ['♙', 'Közösségi eszközök', 'Ticketek, rangok és üdvözlési folyamatok a tagoknak.'], ['▥', 'Átlátható kimutatások', 'Hasznos szerveradatok és működési állapot egy nézetben.'], ['⚙', 'Rugalmas beállítások', 'Szerverenként külön konfiguráció, követhető jogosultságokkal.']],
    status: online ? 'Minden alapfunkció működik' : 'A NEXA indul',
    footer: 'NEXA Bot · Discord-közösségkezelés'
  };
  const metrics = [[copy.servers, compactNumber(guildCount, language)], [copy.members, compactNumber(memberCount, language)], [copy.modules, compactNumber(activeModules, language)], [copy.uptime, uptimeLabel(runtime.uptimeSeconds, language)]];
  const featureCards = copy.features.map(([icon, title, body]) => `<article class="home-feature"><span class="home-feature-icon" aria-hidden="true">${icon}</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(body)}</p></article>`).join('');
  const content = `<div class="nexa-home">
    <section class="home-hero">
      <div class="home-copy"><div class="home-eyebrow"><i></i>${escapeHtml(copy.eyebrow)}</div><h1><span>NexaBot</span><br>${escapeHtml(copy.subhead)}</h1><p>${escapeHtml(copy.lead)}</p><div class="home-actions"><a class="home-primary" href="${dashboardHref}">${escapeHtml(copy.primary)} <b aria-hidden="true">→</b></a><a class="home-secondary" href="/platform?lang=${language}">${escapeHtml(copy.secondary)}</a></div></div>
      <aside class="home-preview" aria-label="${escapeHtml(copy.overview)}"><header><div class="home-brand"><span class="home-brand-mark">N</span><strong>NexaBot</strong></div><span class="home-online"><i></i>${escapeHtml(copy.connected)}</span></header><div class="home-preview-body"><nav aria-label="Preview"><b>◈ ${escapeHtml(copy.overview)}</b><span>♙ ${en?'Servers':'Szerverek'}</span><span>◆ ${en?'Moderation':'Moderáció'}</span><span>▤ ${en?'Tickets':'Jegyek'}</span><span>▥ ${en?'Statistics':'Statisztikák'}</span></nav><div class="home-preview-main"><div class="home-preview-title"><div><small>NEXA CORE</small><h2>${escapeHtml(copy.overview)}</h2></div><span class="home-live-dot"><i></i>${escapeHtml(copy.status)}</span></div><div class="home-metrics">${metrics.map(([label,value])=>`<div><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`).join('')}</div><div class="home-service"><span><i></i>${en?'Discord API':'Discord API'}</span><b>${online?(en?'Connected':'Kapcsolódva'):(en?'Starting':'Indul')}</b></div><div class="home-service"><span><i></i>${en?'Database':'Adatbázis'}</span><b>${isPersistentStore()?(en?'Persistent':'Tartós'):(en?'Memory mode':'Memóriamód')}</b></div></div></div></aside>
    </section>
    <section class="home-features">${featureCards}</section>
    <footer class="home-footer"><span>${escapeHtml(copy.footer)}</span><nav><a href="/privacy?lang=${language}">${en?'Privacy':'Adatvédelem'}</a><a href="/terms?lang=${language}">${en?'Terms':'Feltételek'}</a><a href="/commands?lang=${language}">${en?'Commands':'Parancsok'}</a></nav></footer>
  </div><style>
  body.nexa-v153:has(.nexa-home) .public-main{max-width:1520px;padding:26px clamp(18px,3.1vw,48px) 18px}
  .nexa-home{--home-border:#29433a;--home-panel:#10201a;--home-muted:#a5b8ad;color:#edf5ef;padding:10px 0 0}
  .home-hero{display:grid;grid-template-columns:minmax(0,.92fr) minmax(490px,1.08fr);align-items:center;gap:clamp(28px,4vw,62px);padding:clamp(24px,4vw,54px) 0 35px}
  .home-copy{padding:0 0 0 clamp(5px,1.8vw,28px)}.home-eyebrow{display:flex;align-items:center;gap:8px;color:#9acbb0;font-size:10px;font-weight:850;letter-spacing:1.35px}.home-eyebrow i{width:7px;height:7px;border-radius:50%;background:#64d3a0;box-shadow:0 0 0 4px #64d3a01a}
  .home-copy h1{margin:17px 0 15px;color:#f3f6f3;font-size:clamp(44px,5.3vw,74px);font-weight:790;letter-spacing:-.065em;line-height:.98}.home-copy h1 span{color:#85d3a9}.home-copy>p{max-width:455px;margin:0;color:var(--home-muted);font-size:15px;line-height:1.7}.home-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:25px}.home-primary,.home-secondary{display:inline-flex;min-height:43px;align-items:center;justify-content:center;gap:16px;padding:0 16px;border:1px solid #78cda1;border-radius:8px;background:#69c794;color:#07140d!important;font-size:11px;font-weight:850;text-decoration:none;transition:transform .16s,filter .16s}.home-primary:hover,.home-secondary:hover{transform:translateY(-1px);filter:brightness(1.06)}.home-primary b{font-size:16px}.home-secondary{border-color:#416150;background:#102019;color:#dcece2!important}
  .home-preview{overflow:hidden;border:1px solid #315144;border-radius:14px;background:linear-gradient(145deg,#13251e,#0b1713);box-shadow:0 24px 58px #0005}.home-preview>header{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:13px 16px;border-bottom:1px solid #284237}.home-brand{display:flex;align-items:center;gap:9px;font-size:12px}.home-brand-mark{display:grid;place-items:center;width:27px;height:27px;border:1px solid #51826a;border-radius:7px;background:#204333;color:#b5f0cc;font-weight:900}.home-online,.home-live-dot{display:flex;align-items:center;gap:6px;color:#a9c6b5;font-size:9px;font-weight:750}.home-online i,.home-live-dot i{width:6px;height:6px;border-radius:50%;background:#63d39f;box-shadow:0 0 9px #63d39f88}.home-preview-body{display:grid;grid-template-columns:132px minmax(0,1fr);min-height:254px}.home-preview-body>nav{display:flex;flex-direction:column;gap:6px;padding:15px 10px;border-right:1px solid #284237;color:#98ada0;font-size:9px}.home-preview-body>nav b,.home-preview-body>nav span{padding:9px 8px;border-radius:7px}.home-preview-body>nav b{background:#1a3729;color:#d3eedc}.home-preview-main{min-width:0;padding:15px}.home-preview-title{display:flex;align-items:center;justify-content:space-between;gap:12px}.home-preview-title small{color:#84b399;font-size:8px;font-weight:850;letter-spacing:1px}.home-preview-title h2{margin:4px 0 0;font-size:15px}.home-live-dot{padding:6px 8px;border:1px solid #305541;border-radius:999px;background:#14271d;font-size:8px}.home-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin:14px 0 11px}.home-metrics>div{display:grid;gap:7px;min-width:0;padding:10px 8px;border:1px solid #2b4539;border-radius:8px;background:#102019}.home-metrics small{overflow:hidden;color:#91aa9a;font-size:8px;text-overflow:ellipsis;white-space:nowrap}.home-metrics strong{color:#edf5ef;font-size:16px;line-height:1.1}.home-service{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 3px;border-top:1px solid #233b30;color:#99ad9f;font-size:9px}.home-service span{display:flex;align-items:center;gap:7px}.home-service span i{width:6px;height:6px;border-radius:50%;background:#60cf98}.home-service b{color:#d3e5da;font-weight:650}
  .home-features{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;padding:0 0 22px}.home-feature{min-height:120px;padding:16px;border:1px solid #2a4538;border-radius:10px;background:linear-gradient(145deg,#12241b,#0e1c16)}.home-feature-icon{display:grid;place-items:center;width:29px;height:29px;margin-bottom:12px;border:1px solid #3a684f;border-radius:8px;background:#193729;color:#8bd7aa;font-size:13px}.home-feature h3{margin:0 0 6px;color:#e7f1e9;font-size:12px;font-weight:780}.home-feature p{margin:0;color:#9fb2a5;font-size:10px;line-height:1.5}.home-footer{display:flex;justify-content:space-between;gap:14px;padding:15px 3px;border-top:1px solid #263e33;color:#84988c;font-size:9px}.home-footer nav{display:flex;gap:16px}.home-footer a{color:#a9c0b2;text-decoration:none}
  @media(max-width:1000px){.home-hero{grid-template-columns:1fr;gap:26px}.home-copy{padding-left:0}.home-preview{max-width:720px;width:100%}}
  @media(max-width:700px){body.nexa-v153:has(.nexa-home) .public-main{padding:16px}.nexa-home{padding-top:4px}.home-hero{padding-top:24px}.home-copy h1{font-size:clamp(42px,12vw,62px)}.home-copy>p{font-size:13px}.home-preview-body{grid-template-columns:94px minmax(0,1fr);min-height:220px}.home-preview-body>nav{padding:10px 6px;font-size:8px}.home-preview-body>nav b,.home-preview-body>nav span{padding:8px 5px}.home-preview-main{padding:11px}.home-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.home-metrics>div{padding:8px}.home-metrics strong{font-size:14px}.home-live-dot{max-width:135px;font-size:7px}.home-features{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.home-feature{padding:12px;min-height:130px}.home-footer{flex-direction:column}.home-footer nav{justify-content:space-between}}
  </style>`;
  return layout(en ? 'Home' : 'Kezdőlap', content, session, null, language);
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
    eyebrow: 'NEXA SUBSCRIPTIONS', title: 'Choose the subscription that fits your server.',
    lead: 'Start free, then upgrade securely through Stripe. Annual plans include two months at no additional cost.',
    month: 'month', yearly: 'or {price} / year', free: 'Forever free', choose: 'Choose plan', open: 'Open dashboard',
    secure: 'Secure Stripe Checkout · cancel or change the subscription from the customer portal.',
    manual: 'The NEXA owner can still grant complimentary access independently of paid subscriptions.'
  } : {
    eyebrow: 'NEXA ELŐFIZETÉS', title: 'Válaszd ki a szerveredhez illő előfizetést.',
    lead: 'Indulj ingyen, majd válts magasabb csomagra biztonságos Stripe-fizetéssel. Az éves díj két hónap kedvezményt tartalmaz.',
    month: 'hó', yearly: 'vagy {price} / év', free: 'Örökre ingyenes', choose: 'Csomag kiválasztása', open: 'Vezérlőpult megnyitása',
    secure: 'Biztonságos Stripe Checkout · az előfizetés az ügyfélportálon módosítható vagy lemondható.',
    manual: 'A NEXA Owner a fizetős előfizetésektől függetlenül továbbra is adhat ingyenes csomaghozzáférést.'
  };
  const cards = Object.entries(PLAN_CATALOG).map(([key, plan]) => {
    const free = key === 'free';
    const href = free ? (session ? '/dashboard' : '/login') : (session ? `/billing?plan=${key}` : '/login');
    const button = free ? labels.open : labels.choose;
    const features = en ? plan.featuresEn : plan.features;
    return `<article class="price-card${key === 'ultimate' ? ' featured' : ''}"><div class="price-plan">NEXA ${escapeHtml(plan.name.toUpperCase())}</div><h2>${escapeHtml(plan.name)}</h2><div class="price-value">${free ? formatEur(0, language) : formatEur(plan.monthly, language)} <small>/ ${labels.month}</small></div><div class="price-year">${free ? labels.free : labels.yearly.replace('{price}', formatEur(plan.yearly, language))}</div><ul>${features.map((feature) => `<li>${escapeHtml(feature)}</li>`).join('')}</ul><div class="actions"><a class="btn${key === 'ultimate' ? '' : ' secondary'}" href="${href}">${button}</a></div></article>`;
  }).join('');
  const content = `<section class="pricing-hero"><div class="eyebrow">${labels.eyebrow}</div><h1>${labels.title}</h1><p class="lead">${labels.lead}</p></section><div class="secure-checkout"><strong>🔒</strong><span>${labels.secure}</span></div><section class="pricing-grid">${cards}</section><div class="notice" style="margin-top:22px">${labels.manual}</div>`;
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
    success: '✅ Payment verified with Stripe and the subscription is active.',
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
    success: '✅ A fizetést a Stripe-nál ellenőriztük, az előfizetés aktív.',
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
      if (!checkoutSessionId) throw new Error(en ? 'Missing Checkout Session ID.' : 'Hiányzik a Checkout Session…6860 tokens truncated…es and Member intent for a complete scan.'],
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
  const cards = entries.map(([number, title, what, who, where, need], index) => `<details class="knowledge-card"${index === 0 ? ' open' : ''}><summary><span>${escapeHtml(number)}</span><strong>${escapeHtml(title)}</strong><i>+</i></summary><div class="knowledge-body"><dl><div><dt>${labels.what}</dt><dd>${escapeHtml(what)}</dd></div><div><dt>${labels.who}</dt><dd>${escapeHtml(who)}</dd></div><div><dt>${labels.where}</dt><dd>${escapeHtml(where)}</dd></div><div><dt>${labels.need}</dt><dd>${escapeHtml(need)}</dd></div></dl></div></details>`).join('');
  const content = `<section class="knowledge-hero"><div class="eyebrow">NEXA 25.8.4 • SYSTEM ATLAS</div><h1>${labels.title}</h1><p class="lead">${labels.lead}</p><div class="actions"><a class="btn secondary" href="/${en ? '?lang=en' : ''}">← ${labels.back}</a><a class="btn" href="${session ? '/dashboard' : '/login'}">${labels.open}</a></div></section><nav class="knowledge-index" aria-label="${en ? 'Knowledge categories' : 'Tudástár kategóriák'}">${entries.map(([number, title]) => `<span><b>${escapeHtml(number)}</b>${escapeHtml(title)}</span>`).join('')}</nav><section class="knowledge-grid">${cards}</section>`;
  return layout(labels.title, content, session, null, language, 'guide');
}

function errorPage(title, message, session = null) {
  return layout(title, `<div class="card"><h1>${escapeHtml(title)}</h1><p class="error">${escapeHtml(message)}</p><a class="btn secondary" href="/">Vissza</a></div>`, session);
}

function guildIcon(guild) {
  return guild.icon
    ? `<img alt="" src="https://cdn.discordapp.com/icons/${escapeHtml(guild.id)}/${escapeHtml(guild.icon)}.png">`
    : `<div class="server-icon">${escapeHtml(guild.name.slice(0, 2).toUpperCase())}</div>`;
}

async function userCanManageGuild(session, oauthGuild, botGuild) {
  if(isOwnerUser(session?.user?.id))return true;
  if(!botGuild||!session?.user?.id)return false;
  const member=await botGuild.members.fetch({user:session.user.id,force:true}).catch(()=>null);
  if(!member)return false;
  const roleId=getGuildConfig(botGuild.id).roles.dashboard;
  return member.id===botGuild.ownerId||Boolean(member.permissions?.has(PermissionFlagsBits.ManageGuild))||Boolean(roleId&&member.roles.cache.has(roleId));
}

async function manageableGuilds(client, session) {
  if (isOwnerUser(session.user.id)) {
    return [...client.guilds.cache.values()].map((botGuild) => ({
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
  for (const oauthGuild of session.guilds) {
    const botGuild = client.guilds.cache.get(oauthGuild.id);
    if (!botGuild) continue;
    if (await userCanManageGuild(session, oauthGuild, botGuild)) result.push({ oauthGuild, botGuild });
  }
  return result;
}

async function ownerDashboard(client, session, saved = false, options = {}) {
  const ownerViewKeys = ['overview', 'servers', 'system', 'plans', 'access', 'audit', 'operations'];
  const ownerView = ownerViewKeys.includes(String(options.view || '')) ? String(options.view) : 'overview';
  const guilds = [...client.guilds.cache.values()]
    .sort((a, b) => Number(b.memberCount || 0) - Number(a.memberCount || 0));
  const search = String(options.search || '').trim().slice(0, 100);
  const normalizedSearch = search.toLocaleLowerCase('hu-HU');
  const filteredGuilds = normalizedSearch
    ? guilds.filter((guild) => guild.id.includes(normalizedSearch) || guild.name.toLocaleLowerCase('hu-HU').includes(normalizedSearch))
    : guilds;
  const pageSize = 24;
  const totalPages = Math.max(1, Math.ceil(filteredGuilds.length / pageSize));
  const requestedPage = Number.parseInt(options.page, 10);
  const page = Math.min(totalPages, Math.max(1, Number.isInteger(requestedPage) ? requestedPage : 1));
  const visibleGuilds = filteredGuilds.slice((page - 1) * pageSize, page * pageSize);
  const settings = getOwnerSettings();
  const resolveUsers = async (ids) => Promise.all(ids.map(async (id) => {
    const user = client.users.cache.get(id) || await client.users.fetch(id).catch(() => null);
    return { id, label: user ? (user.globalName || user.username || user.tag) : 'Ismeretlen felhasználó' };
  }));
  const [allowedUsers, ownerUsers, summary, operations, errors, audit, premiumResult, subscriptionResult, paymentSummaryResult, paymentsResult] = await Promise.all([
    resolveUsers(settings.aiAllowedUsers),
    resolveUsers(settings.ownerUsers),
    usageSummary(),
    operationalSummary(),
    recentEvents('errors', 8),
    recentEvents('audit', 8),
    dbQuery('SELECT guild_id, premium_type, starts_at, expires_at, granted_by, source, note FROM nexabot_premium ORDER BY starts_at DESC LIMIT 250').catch(() => null),
    dbQuery('SELECT guild_id, discord_user_id, plan, billing_cycle, status, current_period_end, cancel_at_period_end, updated_at FROM nexabot_subscriptions ORDER BY updated_at DESC LIMIT 250').catch(() => null),
    dbQuery("SELECT COALESCE(SUM(amount) FILTER (WHERE status = 'paid' AND currency = 'eur'), 0) AS total_paid, COALESCE(SUM(amount) FILTER (WHERE status = 'paid' AND currency = 'eur' AND created_at >= NOW() - INTERVAL '30 days'), 0) AS paid_30d, COUNT(*) FILTER (WHERE status = 'paid') AS successful, COUNT(*) FILTER (WHERE status <> 'paid') AS failed FROM nexabot_payments").catch(() => null),
    dbQuery('SELECT stripe_invoice_id, guild_id, amount, currency, status, paid_at, created_at FROM nexabot_payments ORDER BY created_at DESC LIMIT 50').catch(() => null)
  ]);
  await Promise.all(visibleGuilds.map((guild) => client.users.cache.get(guild.ownerId) || client.users.fetch(guild.ownerId).catch(() => null)));
  const runtime = runtimeStats(client);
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
  let serverCards = visibleGuilds.length ? visibleGuilds.map((guild) => {
    const activeModules = Object.entries(getGuildConfig(guild.id).modules)
      .filter(([key, enabled]) => key !== 'bvi' && enabled)
      .map(([key]) => key);
    const rpActive = settings.rpGuilds.includes(guild.id);
    if (rpActive) activeModules.push('owner-rp');
    const owner = client.users.cache.get(guild.ownerId);
    const ownerDisplay = owner ? `${owner.globalName || owner.username || owner.tag} (@${owner.username})` : 'Unknown Discord user';
    const disabled = settings.blacklistedGuilds.includes(guild.id);
Warning: truncated output (original token count: 28265)
Total output lines: 500

    const entitlement = getGuildEntitlement(guild.id);
    const plan = entitlement.plan;
    const joined = guild.members.me?.joinedAt ? guild.members.me.joinedAt.toLocaleDateString('hu-HU') : 'ismeretlen';
    const permissions = guild.members.me?.permissions?.toArray?.().length || 0;
    return `<article class="card owner-server${disabled ? ' blacklisted' : ''}"><div class="owner-server-head">${guildIcon(guild)}<div class="owner-server-title"><h3><span class="server-name">${escapeHtml(guild.name)}</span><span class="badge ${plan}">${planName(plan)}</span>${rpActive ? '<span class="badge ultimate">RP AKTÍV</span>' : ''}${disabled ? '<span class="badge" style="color:#ff9cab;background:rgba(255,97,116,.12)">BLACKLIST</span>' : ''}</h3><div class="owner-server-id">${escapeHtml(guild.id)}</div></div></div><div class="owner-server-metrics"><div class="owner-server-metric"><strong>${Number(guild.memberCount || 0)}</strong><span>tag</span></div><div class="owner-server-metric"><strong>${guild.channels.cache.size}</strong><span>csatorna</span></div><div class="owner-server-metric"><strong>${guild.roles.cache.size}</strong><span>rang</span></div><div class="owner-server-metric"><strong>${activeModules.length}</strong><span>aktív modul</span></div></div><div class="owner-server-details"><div><strong>Server owner</strong><br>${escapeHtml(ownerDisplay)}<br><span class="muted">${escapeHtml(guild.ownerId)}</span></div><div><strong>Bot csatlakozott</strong><br>${escapeHtml(joined)}</div><div><strong>Bot jogosultság</strong><br>${permissions} engedély</div><div><strong>Hozzáférési szint</strong><br>${planName(plan)}</div></div><div class="owner-server-actions"><a class="btn secondary" href="/owner/guild/${escapeHtml(guild.id)}">Részletes állapot</a><a class="btn" href="/dashboard/guild/${escapeHtml(guild.id)}">Beállítások</a>${isBotOwner(session.user.id) ? `<a class="btn green" href="/owner/architect/${escapeHtml(guild.id)}">NEXA OS Studio</a>` : ''}<a class="btn" href="/billing?guild=${escapeHtml(guild.id)}">Számlázás</a><a class="btn green" href="/owner/chronoguard/${escapeHtml(guild.id)}">ChronoGuard 10.0</a>${rpActive ? `<a class="btn green" href="/owner/documents/${escapeHtml(guild.id)}">Iratvezérlés</a><a class="btn green" href="/owner/document-studio/${escapeHtml(guild.id)}">Saját iratok</a><a class="btn green" href="/owner/tgf-forge/${escapeHtml(guild.id)}">TGF Forge</a><a class="btn secondary" href="/owner/shifts/${escapeHtml(guild.id)}">Szolgálatkezelés</a><a class="btn secondary" href="/owner/erlc/${escapeHtml(guild.id)}">ER:LC Bridge</a>` : ''}<form class="owner-package" method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="premium_guild" value="${escapeHtml(guild.id)}"><select name="premium_plan" aria-label="Csomag"><option value="free"${plan === 'free' ? ' selected' : ''}>Owner-ajándék törlése (fizetett megmarad)</option><option value="pro"${plan === 'pro' ? ' selected' : ''}>PRO csomag</option><option value="ultimate"${plan === 'ultimate' ? ' selected' : ''}>ULTIMATE csomag</option></select><button class="btn secondary" name="operation" value="package_set" type="submit">Owner-ajándék mentése</button></form><form method="post" action="/owner/rp-toggle"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="guild_id" value="${escapeHtml(guild.id)}"><button class="btn ${rpActive ? 'secondary' : 'green'}" type="submit">${rpActive ? 'RP-rendszer kikapcsolása' : 'RP-rendszer bekapcsolása'}</button></form></div></article>`;
  }).join('') : '<div class="card"><h2>A bot még nincs szerveren</h2><p class="muted">Hívd meg a NexaBotot az első szerverre.</p></div>';
  serverCards = serverCards.replace(/<a class="btn green" href="\/owner\/chronoguard\/(\d+)">ChronoGuard 10\.0<\/a>/g, (_match, guildId) => `<a class="btn green" href="/owner/chronoguard/${guildId}">ChronoGuard</a><a class="btn" href="/owner/aegis/${guildId}">AEGIS Permission DNA</a>`);

  const accessCards = allowedUsers.length ? allowedUsers.map((user) => `<article class="card"><h3>${escapeHtml(user.label)}</h3><p class="muted">Discord ID: ${escapeHtml(user.id)}</p><form method="post" action="/owner/ai-access/remove"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="user_id" value="${escapeHtml(user.id)}"><button class="btn secondary" type="submit">Hozzáférés eltávolítása</button></form></article>`).join('') : '<div class="notice warn">Jelenleg csak te használhatod a Nexa AI-t.</div>';
  const ownerCards = ownerUsers.length ? ownerUsers.map((user) => `<article class="card"><h3>${escapeHtml(user.label)}</h3><p class="muted">Owner-kezelő • ${escapeHtml(user.id)}</p>${isBotOwner(session.user.id) ? `<form method="post" action="/owner/access/remove"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="user_id" value="${escapeHtml(user.id)}"><button class="btn secondary" type="submit">Owner-hozzáférés elvétele</button></form>` : ''}</article>`).join('') : '<p class="muted">Nincs további owner-kezelő.</p>';
  const eventRows = (items, error = false) => items.length ? items.map((item) => `<tr><td>${escapeHtml(item.created_at || item.createdAt || '')}</td><td>${escapeHtml(error ? (item.error_type || item.errorType) : item.action)}</td><td>${escapeHtml(error ? item.message : (item.guild_id || item.guildId || 'globális'))}</td></tr>`).join('') : '<tr><td colspan="3" class="muted">Nincs bejegyzés.</td></tr>';
  const members = guilds.reduce((sum, guild) => sum + Number(guild.memberCount || 0), 0);
  const proCount = guilds.filter((guild) => getGuildPlan(guild.id) === 'pro').length;
  const ultimateCount = guilds.filter((guild) => getGuildPlan(guild.id) === 'ultimate').length;
  const queryFor = (targetPage) => `/owner?page=${targetPage}${search ? `&q=${encodeURIComponent(search)}` : ''}`;
  const pagination = totalPages > 1
    ? `<nav class="pagination" aria-label="Szerverlista oldalak">${page > 1 ? `<a class="btn secondary small" href="${queryFor(page - 1)}">← Előző</a>` : ''}<span>${page}. oldal / ${totalPages}</span>${page < totalPages ? `<a class="btn secondary small" href="${queryFor(page + 1)}">Következő →</a>` : ''}</nav>`
    : '';
  const financialSection = `<section class="card section"><div class="section-kicker">Stripe pénzügyi áttekintés</div><h2 class="section-title">◉ Bevétel és számlaesemények</h2><div class="stats"><div class="stat"><div class="stat-value">${formatMinorCurrency(Number(paymentSummary.total_paid || 0), 'eur')}</div><div class="stat-label">Összes sikeres fizetés</div></div><div class="stat"><div class="stat-value">${formatMinorCurrency(Number(paymentSummary.paid_30d || 0), 'eur')}</div><div class="stat-label">Utolsó 30 nap</div></div><div class="stat"><div class="stat-value">${Number(paymentSummary.successful || 0)}</div><div class="stat-label">Sikeres számla</div></div><div class="stat"><div class="stat-value">${Number(paymentSummary.failed || 0)}</div><div class="stat-label">Sikertelen / nyitott</div></div></div><p class="muted">A kimutatás a Stripe webhook által rögzített bruttó EUR-számlaösszegeket mutatja. Kártyaadatot nem tárol.</p><div style="overflow:auto"><table><thead><tr><th>Stripe számla</th><th>Szerver ID</th><th>Összeg</th><th>Pénznem</th><th>Állapot</th><th>Időpont</th></tr></thead><tbody>${paymentRows}</tbody></table></div></section>`;
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA Bot 25.8.4 • Owner Command Center</div><h1>Hálózati irányítóközpont</h1><p class="muted">A teljes botinfrastruktúra, jogosultsági csomagok, védelem és AI-hozzáférés egy helyen.</p></div><a class="btn secondary" href="${escapeHtml(inviteUrl())}">Bot meghívása</a></div>
${saved ? '<div class="notice">✅ A tulajdonosi beállítás mentve.</div>' : ''}
<nav class="desktop-owner-nav" aria-label="Owner Center szakaszok"><a href="#overview">Áttekintés</a><a href="#system">Rendszer</a>${isBotOwner(session.user.id) ? '<a href="#architect">NEXA OS Studio</a>' : ''}<a href="#packages">Csomagok</a><a href="#access">Hozzáférések</a><a href="#audit">Audit</a><a href="#servers">Szerverek</a></nav>
${financialSection}
<div id="overview" class="stats section"><div class="stat"><div class="stat-value">${guilds.length}</div><div class="stat-label">Szerver</div></div><div class="stat"><div class="stat-value">${members}</div><div class="stat-label">Összes tag</div></div><div class="stat"><div class="stat-value">${proCount}</div><div class="stat-label">Pro hozzáférés</div></div><div class="stat"><div class="stat-value">${ultimateCount}</div><div class="stat-label">Ultimate hozzáférés</div></div></div>
<section id="system" class="card section"><div class="section-kicker">Élő infrastruktúra</div><h2 class="section-title">Rendszerállapot</h2><div class="stats"><div class="stat"><div class="stat-value">${runtime.ping} ms</div><div class="stat-label">Discord ping</div></div><div class="stat"><div class="stat-value">${Math.floor(runtime.uptimeSeconds / 3600)} óra</div><div class="stat-label">Uptime</div></div><div class="stat"><div class="stat-value">${runtime.memoryMb} MB</div><div class="stat-label">Memória</div></div><div class="stat"><div class="stat-value">${isPersistentStore() ? 'ONLINE' : 'MEMÓRIA'}</div><div class="stat-label">Adatbázis</div></div></div><div class="stats"><div class="stat"><div class="stat-value">${operations.usage24h}</div><div class="stat-label">Művelet • 24 óra</div></div><div class="stat"><div class="stat-value">${operations.security24h}</div><div class="stat-label">Védelmi esemény</div></div><div class="stat"><div class="stat-value">${operations.audit24h}</div><div class="stat-label">Auditbejegyzés</div></div><div class="stat"><div class="stat-value">${operations.errors24h}</div><div class="stat-label">Hiba • 24 óra</div></div></div><p class="muted">Node ${escapeHtml(runtime.node)} • AI hívás (30 nap): ${Number(summary.ai || summary.ai_request || 0)} • Összes interakció (30 nap): ${Number(summary.interaction || 0)}</p></section>
<section class="card section"><div class="section-kicker">Production readiness</div><h2 class="section-title">Környezeti biztonsági ellenőrzés</h2><div class="notice ${environment.ready ? '' : 'error'}">${environment.ready ? '✅ Minden kötelező production beállítás rendelkezésre áll.' : `⚠️ Hiányzó kötelező kulcsok: ${escapeHtml(environment.missingRequired.join(', '))}`}</div><div class="status-list">${environmentRows}</div><p class="muted">Az Owner Center csak azt jelzi, hogy egy kulcs megfelelően be van-e állítva; titkos értéket soha nem jelenít meg.</p></section>
<section class="card section"><div class="section-kicker">Kizárólag Owner</div><h2 class="section-title">🎭 RP-rendszer hozzáférése</h2><p class="muted">Az RP-rendszer csak azokon a szervereken működik, amelyeknél lent megnyomod az <strong>RP bekapcsolása</strong> gombot. Normál szerveradmin nem kapcsolhatja be. Aktiválás után a <code>/telepites</code> és <code>/dokumentum-panelek</code> parancs használható, a Discord Control Center pedig RP-gombot kap.</p><div class="notice ${settings.rpGuilds.length ? '' : 'warn'}">Aktív RP-szerverek: <strong>${settings.rpGuilds.length}</strong></div></section>
${isBotOwner(session.user.id) ? `<section id="architect" class="card section"><div class="section-kicker">NEXA OS STUDIO • PRIMARY OWNER ONLY</div><h2 class="section-title">✦ Leírásból teljes Discord-szerver</h2><p class="muted">Írd le természetes nyelven, milyen szervert szeretnél. A NEXA rang-, kategória-, csatorna-, jogosultság-, panel- és modul-tervet készít, előnézetet mutat, majd csak az aláírt jóváhagyásod után hajtja végre. A korábbi tervet később javíthatod és újrafuttathatod.</p><div class="notice">A NEXA OS Studio műveletei a szerverenkénti kártyákon érhetők el. A hozzáadott Owner-kezelők ezt a részt nem látják és nem futtathatják.</div><a class="btn green" href="#servers">Szerver kiválasztása</a></section>` : ''}
<section id="packages" class="card section"><div class="section-kicker">Owner jogosultságkezelés</div><h2 class="section-title">✦ Ingyenes csomag kiosztása</h2><p class="muted">A Stripe-előfizetéstől független Owner-ajándék. Így partnernek, tesztelőnek vagy támogatott szervernek fizetés nélkül adhatsz Pro vagy Ultimate csomagot meghatározott időre vagy korlátlanul.</p><form method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>Cél szerver ID</label><input type="text" name="premium_guild" inputmode="numeric" placeholder="Discord szerver ID" required></div><div><label>Kiosztott csomag</label><select name="premium_plan"><option value="pro">PRO</option><option value="ultimate">ULTIMATE</option></select></div><div><label>Időtartam</label><select name="premium_days"><option value="">Korlátlan idő</option><option value="30">30 nap</option><option value="90">90 nap</option><option value="365">1 év</option></select></div><div><label>Owner megjegyzés</label><input type="text" name="premium_note" maxlength="300" placeholder="Például: partner szerver"></div></div><div class="actions"><button class="btn green" name="operation" value="package_grant" type="submit">Csomag kiosztása</button><button class="btn secondary" name="operation" value="package_remove" type="submit">Ajándékcsomag eltávolítása</button></div></form><h3 style="margin-top:24px">Owner által kiosztott csomagok</h3><div style="overflow:auto"><table><thead><tr><th>Szerver ID</th><th>Csomag</th><th>Lejárat</th><th>Megjegyzés</th></tr></thead><tbody>${packageRows}</tbody></table></div><h3 style="margin-top:24px">Stripe-előfizetések</h3><div style="overflow:auto"><table><thead><tr><th>Szerver ID</th><th>Csomag</th><th>Állapot</th><th>Számlázás</th><th>Forduló</th></tr></thead><tbody>${subscriptionRows}</tbody></table></div></section>
<section class="card section"><div class="section-kicker">Globális vezérlés</div><h2 class="section-title">Maintenance, blacklist és közlemény</h2><form method="post" action="/owner/global"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>Maintenance mód</label><select name="maintenance"><option value="off"${settings.maintenance ? '' : ' selected'}>Kikapcsolva</option><option value="on"${settings.maintenance ? ' selected' : ''}>Bekapcsolva</option></select></div><div><label>Karbantartási üzenet</label><input type="text" name="maintenance_message" maxlength="500" value="${escapeHtml(settings.maintenanceMessage)}"></div><div><label>Szerver blacklist ID</label><input type="text" name="blacklist_guild" inputmode="numeric" placeholder="Discord szerver ID"></div><div><label>Felhasználó blacklist ID</label><input type="text" name="blacklist_user" inputmode="numeric" placeholder="Discord felhasználó ID"></div><div><label>Közlemény cél szerver ID</label><input type="text" name="premium_guild" inputmode="numeric" placeholder="Discord szerver ID"></div><div><label>Közlemény címe</label><input type="text" name="announcement_title" maxlength="200" placeholder="NEXA Bot közlemény"></div><div><label>Közlemény szövege</label><textarea name="announcement_text" maxlength="3000" placeholder="A kijelölt szerver bejelentési csatornájába küldi."></textarea></div><div><label>Globálisan letiltott modulok</label><select name="disabled_modules" multiple size="7">${MODULE_KEYS.filter((key) => key !== 'bvi').map((key) => `<option value="${key}"${settings.remoteDisabledModules.includes(key) ? ' selected' : ''}>${key}</option>`).join('')}</select><div class="help">Vészkapcsoló: minden szerveren leállítja a kijelölt modulokat.</div></div></div><div class="actions"><button class="btn" name="operation" value="save" type="submit">Globális mentés</button><button class="btn secondary" name="operation" value="blacklist_guild_toggle" type="submit">Szerver blacklist váltás</button><button class="btn secondary" name="operation" value="blacklist_user_toggle" type="submit">User blacklist váltás</button><button class="btn" name="operation" value="announcement" type="submit">Közlemény küldése</button></div></form></section>
<section class="card section"><div class="section-kicker">SAJÁT OWNER CENTER</div><h2 class="section-title">Tulajdonosi hozzáférés</h2><p>Az Owner Center a fő <code>BOT_OWNER_ID</code> és az általa kifejezetten felhatalmazott kezelők számára érhető el. A felhatalmazásokat csak a fő owner módosíthatja.</p></section>
<section id="access" class="card section"><div class="section-kicker">Privát hozzáférés</div><h2 class="section-title">✨ Nexa AI engedélylista</h2><p class="muted">Rajtat kívül csak az itt hozzáadott Discord-fiókok használhatják az AI-t szerveren vagy privátban.</p><form method="post" action="/owner/ai-access"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label for="user_id">Discord felhasználói azonosító</label><input id="user_id" name="user_id" type="text" inputmode="numeric" maxlength="22" placeholder="Például: 123456789012345678" required></div><div style="align-self:end"><button class="btn green" type="submit">+ AI-hozzáférés hozzáadása</button></div></div></form><div class="grid" style="margin-top:18px">${accessCards}</div></section>
<div id="audit" class="grid section"><section class="card"><div class="section-kicker">Hibaközpont</div><h2>Legutóbbi hibák</h2><div style="overflow:auto"><table><thead><tr><th>Idő</th><th>Típus</th><th>Üzenet</th></tr></thead><tbody>${eventRows(errors, true)}</tbody></table></div></section><section class="card"><div class="section-kicker">Owner audit</div><h2>Legutóbbi műveletek</h2><div style="overflow:auto"><table><thead><tr><th>Idő</th><th>Művelet</th><th>Szerver</th></tr></thead><tbody>${eventRows(audit)}</tbody></table></div></section></div>
<div id="servers" class="page-head section" style="margin-top:34px"><div><div class="section-kicker">Valós idejű hálózat</div><h2>Szerverek</h2><p class="muted">${filteredGuilds.length} találat • oldalanként legfeljebb ${pageSize} szerver.</p></div></div><form class="owner-search" method="get" action="/owner"><input type="search" name="q" maxlength="100" value="${escapeHtml(search)}" placeholder="Keresés név vagy szerver ID alapján"><button class="btn" type="submit">Keresés</button>${search ? '<a class="btn secondary" href="/owner">Törlés</a>' : ''}</form>${pagination}<div class="owner-server-grid">${serverCards}</div>${pagination}`;
  const section = (startText, endText) => {
    const start = content.indexOf(startText);
    const end = content.indexOf(endText, start + startText.length);
    return start >= 0 && end > start ? content.slice(start, end) : '';
  };
  const pageTitles = {
    overview: ['Vezérlőpult', 'Hálózati áttekintés és fontos rövidutak.'],
    servers: ['Szerverhálózat', 'Keresés, állapot és szerverenkénti eszközök.'],
    system: ['Rendszerfelügyelet', 'Élő állapot és környezeti készenlét.'],
    plans: ['Csomagok és számlázás', 'Előfizetések, ajándékcsomagok és fizetési események.'],
    access: ['Hozzáférések', 'Tulajdonosi szerepkör és AI-engedélylista.'],
    audit: ['Eseményközpont', 'Legutóbbi hibák és tulajdonosi műveletek.'],
    operations: ['Globális műveletek', 'Karbantartás, biztonsági kapcsolók és közlemények.']
  };
  const view = pageTitles[ownerView] ? ownerView : 'overview';
  const navItems = [
    ['overview', 'Áttekintés', '01'], ['servers', 'Szerverek', '02'], ['system', 'Rendszer', '03'],
    ['plans…18265 tokens truncated…iv></section><section class="card"><div class="section-kicker">Containment readiness</div><h2>Mit jelent az elszigetelhetőség?</h2><p class="muted">A NEXA csak olyan tag rangjait tudja módosítani, akinek legmagasabb rangja a NEXA saját rangja alatt van. A pirossal jelzett identitások ellen a bot technikailag nem tudna biztonsági intézkedést végrehajtani, ezért a Discord rangsorrendet kézzel kell javítani.</p></section></div>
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
  ${options.saved ? '<div class="notice">✅ A szolgálati adat módosítása rögzítve és auditálva.</div>' : ''}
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
  ${options.saved ? '<div class="notice">✅ Az ER:LC kulcs ellenőrizve, titkosítva és elmentve.</div>' : ''}${options.commandSent ? '<div class="notice">✅ Az ER:LC parancsot az API elfogadta.</div>' : ''}${apiError ? `<div class="notice error">⚠️ ER:LC API: ${escapeHtml(apiError)}</div>` : ''}
  <div class="stats"><div class="stat"><div class="stat-value">${live ? Number(live.CurrentPlayers || 0) : '—'}</div><div class="stat-label">Online játékos</div></div><div class="stat"><div class="stat-value">${live ? Number(live.MaxPlayers || 0) : '—'}</div><div class="stat-label">Férőhely</div></div><div class="stat"><div class="stat-value">${live ? (Array.isArray(live.Queue) ? live.Queue.length : 0) : '—'}</div><div class="stat-label">Várólista</div></div><div class="stat"><div class="stat-value">${live ? staffCount : '—'}</div><div class="stat-label">ER:LC staff</div></div></div>
  <div class="grid"><section class="card"><div class="section-kicker">Titkos kapcsolat</div><h2>API-kulcs</h2><div class="status-list"><div class="status-row"><strong>Állapot</strong><span class="${integration.enabled ? 'status-ok' : 'muted'}">${integration.configured ? (integration.enabled ? '● Bekapcsolva' : '○ Kikapcsolva') : '○ Nincs beállítva'}</span></div><div class="status-row"><strong>Forrás</strong><span>${escapeHtml(integration.source || '—')}</span></div><div class="status-row"><strong>Kulcs</strong><span>${escapeHtml(integration.keyMask)}</span></div><div class="status-row"><strong>ER:LC szerver</strong><span>${escapeHtml(live?.Name || integration.serverName || '—')}</span></div><div class="status-row"><strong>Join Key</strong><span>${escapeHtml(live?.JoinKey || integration.joinKey || '—')}</span></div></div></section><section class="card"><div class="section-kicker">Kulcs cseréje</div><h2>Biztonságos beállítás</h2><form method="post" action="/owner/erlc/${guild.id}/save"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><label>ER:LC Server Key</label><input type="password" name="server_key" minlength="10" maxlength="500" autocomplete="new-password" placeholder="A kulcs értéke nem lesz többé megjelenítve" required><p class="help">Mentés előtt a NEXA élő API-hívással ellenőrzi, majd AES-256-GCM titkosítással tárolja. A GitHubba nem kerül.</p><button class="btn green" type="submit">Kapcsolat tesztelése és mentése</button></form>${integration.source === 'database' ? `<div class="actions"><form method="post" action="/owner/erlc/${guild.id}/toggle"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="enabled" value="${integration.enabled ? '0' : '1'}"><button class="btn secondary" type="submit">${integration.enabled ? 'Ideiglenes kikapcsolás' : 'Bekapcsolás'}</button></form><form method="post" action="/owner/erlc/${guild.id}/delete"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="text" name="confirmation" placeholder="Írd be: ERLC TÖRLÉS" required><button class="btn danger" type="submit">Kulcs törlése</button></form></div>` : ''}</section></div>
  <section class="card section" style="margin-top:18px"><div class="section-kicker">Virtuális szerverkezelés</div><h2 class="section-title">Owner parancskonzol</h2><form method="post" action="/owner/erlc/${guild.id}/command"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>ER:LC parancs</label><input type="text" name="command" maxlength="200" placeholder=":h Szolgálati közlemény" required><div class="help">Csak egy soros, „:” jellel kezdődő parancs küldhető.</div></div><div><label>Megerősítés</label><input type="text" name="confirmation" placeholder="Írd be: KÜLDÉS" required></div></div><button class="btn" type="submit">Parancs elküldése az ER:LC szerverre</button></form></section>
  <section class="card section" style="margin-top:18px"><div class="section-kicker">Élő szerverlista</div><h2 class="section-title">Játékosok</h2><div style="overflow:auto"><table><thead><tr><th>Név</th><th>Roblox ID</th><th>Csapat</th><th>Hívójel</th><th>Jogosultság</th></tr></thead><tbody>${playerRows}</tbody></table></div></section>`;
  return layout(`ER:LC • ${guild.name}`, content, session, getGuildConfig(guild.id).branding);
}

async function dashboardList(client, session, filters = new URLSearchParams()) {
  const en = (session?.language || 'en') !== 'hu';
  const allGuilds = await manageableGuilds(client, session);
  const search = String(filters.get('q') || '').trim().slice(0, 100).toLocaleLowerCase(en ? 'en-US' : 'hu-HU');
  const selectedPlan = String(filters.get('plan') || '').toLowerCase();
  const guilds = allGuilds.filter(({ oauthGuild, botGuild }) => (!search || oauthGuild.name.toLocaleLowerCase(en ? 'en-US' : 'hu-HU').includes(search) || oauthGuild.id.includes(search)) && (!selectedPlan || getGuildPlan(botGuild.id) === selectedPlan));
  const cards = guilds.length
    ? guilds.map(({ oauthGuild, botGuild }) => {
      const plan = getGuildPlan(botGuild.id);
      const guildConfig = getGuildConfig(botGuild.id);
      const activeModules = Object.values(guildConfig.modules || {}).filter(Boolean).length;
      return `<article class="card server dashboard-server" data-server-card><div class="server-card-glow" aria-hidden="true"></div>${guildIcon(oauthGuild)}<div class="server-body"><h3><span class="server-name">${escapeHtml(oauthGuild.name)}</span><span class="badge ${plan}">${planName(plan)}</span></h3><div class="server-health"><i aria-hidden="true"></i><strong>${en ? 'Connected' : 'Csatlakoztatva'}</strong><span>•</span><span>${activeModules} ${en ? 'active features' : 'aktív funkció'}</span><span>•</span><span>${Number(botGuild.memberCount || 0)} ${en ? 'members' : 'tag'}</span></div></div><div class="server-card-actions"><a class="btn primary" href="/dashboard/guild/${escapeHtml(oauthGuild.id)}/overview">${en ? 'Open server' : 'Szerver megnyitása'} <span aria-hidden="true">↗</span></a><a class="server-card-subscription" href="/billing?guild=${escapeHtml(oauthGuild.id)}">${en ? 'Plan and billing' : 'Csomag és számlázás'}</a></div></article>`;
    }).join('')
    : `<div class="card"><h2>${en ? 'No manageable server' : 'Nincs kezelhető szerver'}</h2><p class="muted">${en ? 'Invite NEXA Bot to a server where you are the owner, an administrator or an authorized role member.' : 'Hívd meg a NexaBotot egy olyan szerverre, ahol tulajdonos, adminisztrátor vagy kijelölt rangú tag vagy.'}</p><a class="btn" href="${escapeHtml(inviteUrl())}">${en ? 'Invite bot' : 'Bot meghívása'}</a></div>`;
  const persistence = isPersistentStore() ? '' : `<div class="notice warn">⚠️ ${en ? 'DATABASE_URL is not configured. Changes may be lost after a restart.' : 'Nincs DATABASE_URL beállítva. A módosítások újraindításkor elveszhetnek.'}</div>`;
  const members = allGuilds.reduce((sum, item) => sum + Number(item.botGuild.memberCount || 0), 0);
  const modules = allGuilds.reduce((sum, item) => sum + Object.values(getGuildConfig(item.botGuild.id).modules).filter(Boolean).length, 0);
  const searchForm = `<form class="server-network-filter" method="get" action="/dashboard"><label class="server-network-search"><span aria-hidden="true">⌕</span><input type="search" name="q" maxlength="100" value="${escapeHtml(search)}" placeholder="${en ? 'Search server name or ID…' : 'Szerver keresése név vagy ID alapján…'}"></label><select name="plan" aria-label="${en ? 'Filter by plan' : 'Szűrés csomag szerint'}"><option value="">${en ? 'All subscriptions' : 'Összes előfizetés'}</option><option value="free"${selectedPlan==='free'?' selected':''}>FREE</option><option value="pro"${selectedPlan==='pro'?' selected':''}>PRO</option><option value="ultimate"${selectedPlan==='ultimate'?' selected':''}>ULTIMATE</option></select><button class="btn secondary" type="submit">${en ? 'Filter' : 'Szűrés'}</button></form>`;
  const resultLabel = en ? 'Showing ' + guilds.length + ' of ' + allGuilds.length + ' servers' : guilds.length + ' / ' + allGuilds.length + ' szerver megjelenítve';
  const directoryTitle = en ? 'Your server workspace' : 'Szerver-munkaterületed';
  const directoryIntro = en ? 'Pick a community to open its control room. Active features and connection status are shown on every card.' : 'Válaszd ki a szervert. Minden kártyán látod a kapcsolat és a bekapcsolt funkciók állapotát.';
  const content = `<section class="network-welcome"><div><span class="section-kicker">NEXA CONTROL • ${en ? 'WORKSPACE' : 'MUNKATERÜLET'}</span><h2>${directoryTitle}</h2><p>${directoryIntro}</p></div><a class="btn secondary" href="/guide">${en ? 'View guide' : 'Útmutató'} ↗</a></section>
  <section class="network-metrics" aria-label="${en ? 'Network summary' : 'Hálózati összegzés'}"><div><span>${en ? 'ACCESSIBLE SERVERS' : 'ELÉRHETŐ SZERVEREK'}</span><strong>${guilds.length}<small> / ${allGuilds.length}</small></strong></div><div><span>${en ? 'COMMUNITY MEMBERS' : 'KÖZÖSSÉGI TAGOK'}</span><strong>${members.toLocaleString(en ? 'en-US' : 'hu-HU')}</strong></div><div><span>${en ? 'CONFIGURED MODULES' : 'BEÁLLÍTOTT MODULOK'}</span><strong>${modules}</strong></div><div><span>NEXA CORE</span><strong class="network-live"><i></i>ONLINE</strong></div></section>
  ${persistence}
  <section class="server-directory"><aside class="server-directory-rail"><span class="section-kicker">${en ? 'DIRECTORY' : 'KÖZÖSSÉGEK'}</span><h3>${en ? 'Find a server' : 'Szerver keresése'}</h3><p>${en ? 'Filter by server name, ID or subscription.' : 'Szűrj név, azonosító vagy előfizetés szerint.'}</p>${searchForm}<div class="directory-rail-note"><b>${en ? 'Access protected' : 'Védett hozzáférés'}</b><span>${en ? 'Only Discord servers you can manage appear here.' : 'Csak azok a szerverek jelennek meg, amelyeket jogosult vagy kezelni.'}</span></div></aside><div class="server-directory-results"><div class="directory-results-head"><div><span class="section-kicker">${en ? 'AVAILABLE WORKSPACES' : 'ELÉRHETŐ MUNKATEREK'}</span><h3>${en ? 'Choose a server' : 'Válassz szervert'}</h3></div><span class="server-network-result">${escapeHtml(resultLabel)}</span></div><div class="grid">${cards}</div></div></section>`;
  return layout(en ? 'My servers' : 'Szervereim', content, session);
}

async function profilePage(client, session) {
  const en = (session?.language || 'en') !== 'hu';
  const user = session.user;
  const guilds = await manageableGuilds(client, session);
  const avatar = user.avatar
    ? `<img class="profile-avatar-large" alt="" src="https://cdn.discordapp.com/avatars/${escapeHtml(user.id)}/${escapeHtml(user.avatar)}.png?size=256">`
    : `<div class="profile-avatar-large">${escapeHtml(String(user.global_name || user.username || 'N').slice(0, 1).toUpperCase())}</div>`;
Warning: truncated output (original token count: 21305)
Total output lines: 500

  const access = isBotOwner(user.id)
    ? (en ? 'Primary bot owner' : 'Elsődleges bottulajdonos')
    : isOwnerUser(user.id)
      ? (en ? 'Authorized Owner operator' : 'Engedélyezett Owner-kezelő')
      : (en ? 'Server manager' : 'Szerverkezelő');
  const serverRows = guilds.length
    ? guilds.slice(0, 12).map(({ oauthGuild, botGuild }) => `<a class="language-card" href="/dashboard/guild/${escapeHtml(botGuild.id)}/overview">${guildIcon(oauthGuild)}<div><b>${escapeHtml(oauthGuild.name)}</b><span>${Number(botGuild.memberCount || 0).toLocaleString(en ? 'en-GB' : 'hu-HU')} ${en ? 'members' : 'tag'} · ${planName(getGuildPlan(botGuild.id))}</span></div></a>`).join('')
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
  ["Privát ügycsatorna, Staff-kezelés és HTML transcript.", "Private case channel, staff controls and HTML transcript."],
  ["Itt egy helyen állítható a teljes általános ticket-rendszer.", "Configure the complete general ticket system here."],
  ["ettől elkülönül, és kizárólag a", "is isolated from it and works only on the"],
  ["azonosítójú Support szerveren működik.", "Support server."],
  ["Csak a bejelölt típusok jelennek meg a szerver ügyintézési paneljén.", "Only selected types appear on the server's ticket panel."],
  ["A neveket szerverenként átírhatod, például: Segélykérés, TGF kérdés, Panasz vagy Frakciójelentkezés.", "You can rename each type per server, for example Support, Application question, Report or Faction application."],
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
  ["Saját elnevez…11305 tokens truncated…ashboard/guild/${guild.id}/commands"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>${en ? 'Command name' : 'Parancs neve'}</label><input type="text" name="name" placeholder="rules" maxlength="32" required></div><div><label>${en ? 'Response type' : 'Válasz típusa'}</label><select name="type"><option value="text">${en ? 'Text' : 'Szöveg'}</option><option value="embed">Embed</option><option value="button">${en ? 'Link button' : 'Linkgomb'}</option></select></div><div><label>${en ? 'Embed title' : 'Embed címe'}</label><input type="text" name="title" maxlength="200"></div><div><label>${en ? 'Response' : 'Válasz'}</label><textarea name="content" maxlength="1900" required></textarea></div><div><label>${en ? 'Button label' : 'Gomb felirata'}</label><input type="text" name="button_label" maxlength="80" placeholder="${en ? 'Open website' : 'Weboldal megnyitása'}"></div><div><label>${en ? 'Button HTTPS URL' : 'Gomb HTTPS-linkje'}</label><input type="url" name="button_url" maxlength="500" placeholder="https://example.com"></div></div><button class="btn green" type="submit">${en ? 'Save' : 'Mentés'}</button></form></section><div class="grid">${cards}</div>`, session, getGuildConfig(guild.id).branding, en ? 'en' : 'hu');
}

async function webSupportPage(session, notice = '') {
  const en = (session?.language || 'en') !== 'hu';
  const tickets = await listWebTickets(session.user.id);
  const statusText = (status) => en ? ({ open: 'OPEN', pending: 'PENDING', closed: 'CLOSED' }[status] || String(status).toUpperCase()) : ({ open: 'NYITOTT', pending: 'VÁRAKOZIK', closed: 'LEZÁRT' }[status] || String(status).toUpperCase());
  const rows = tickets.length ? tickets.map((ticket) => `<a class="record" href="/support/${ticket.id}" style="text-decoration:none"><div><strong>#${ticket.id} • ${escapeHtml(ticket.subject)}</strong><div class="muted">${escapeHtml(ticket.category)} • ${escapeHtml(new Date(ticket.updated_at).toLocaleString(en ? 'en-GB' : 'hu-HU'))}</div></div><span class="badge ${ticket.status === 'open' ? 'ultimate' : ''}">${statusText(ticket.status)}</span></a>`).join('') : `<div class="notice warn">${en ? 'You have no web support tickets yet.' : 'Még nincs webes segítségkérésed.'}</div>`;
  const content = `<div class="page-head"><div><div class="section-kicker">NEXA 25.8.4 • SUPPORT OPERATIONS</div><h1>${en ? 'Support Center' : 'Segítségkérés'}</h1><p class="muted">${en ? 'Your request opens a private ticket on the official NEXA Support server. Replies and status changes appear here automatically.' : 'A kérésedből privát ticket nyílik a hivatalos NEXA Support szerveren. A válaszokat és állapotváltozásokat itt automatikusan követheted.'}</p></div><a class="btn secondary" href="/dashboard">← Dashboard</a></div>${notice ? `<div class="notice">${escapeHtml(notice)}</div>` : ''}<div class="grid"><section class="card section"><h2>${en ? 'New support request' : 'Új segítségkérés'}</h2><form method="post" action="/support"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><input type="hidden" name="request_key" value="${crypto.randomBytes(16).toString('hex')}"><div class="field-grid"><div><label>${en ? 'Subject' : 'Téma'}</label><input type="text" name="subject" maxlength="100" required placeholder="${en ? 'What do you need help with?' : 'Miben kérsz segítséget?'}"></div><div><label>${en ? 'Category' : 'Kategória'}</label><select name="category"><option value="technical">${en ? 'Technical support' : 'Technikai segítség'}</option><option value="bug">${en ? 'Bug report' : 'Hibajelentés'}</option><option value="billing">${en ? 'Subscription / billing' : 'Előfizetés / számlázás'}</option><option value="partnership">${en ? 'Partnership' : 'Partnerség'}</option><option value="other">${en ? 'Other' : 'Egyéb'}</option></select></div><div><label>${en ? 'Priority' : 'Prioritás'}</label><select name="priority"><option value="low">${en ? 'Low' : 'Alacsony'}</option><option value="normal" selected>${en ? 'Normal' : 'Normál'}</option><option value="high">${en ? 'High' : 'Magas'}</option><option value="urgent">${en ? 'Urgent' : 'Sürgős'}</option></select></div></div><label>${en ? 'Message' : 'Üzenet'}</label><textarea name="content" maxlength="4000" required placeholder="${en ? 'Describe the problem in detail…' : 'Írd le pontosan a problémát…'}"></textarea><div class="field-grid"><div><label>${en?'Affected Discord server ID (optional)':'Érintett Discord-szerver-ID (opcionális)'}</label><input name="server_id" pattern="[0-9]{16,22}" maxlength="22"></div><div><label>${en?'Steps to reproduce (for bugs)':'Hiba előidézésének lépései'}</label><textarea name="steps" maxlength="1000"></textarea></div><div><label>${en?'Expected result':'Elvárt működés'}</label><textarea name="expected" maxlength="1000"></textarea></div></div><button class="btn green" type="submit">${en ? 'Open ticket' : 'Ticket megnyitása'}</button></form></section><section class="card section"><h2>${en ? 'My previous tickets' : 'Korábbi ügyeim'}</h2><div class="record-list">${rows}</div></section></div>`;
  return layout(en ? 'Web Support' : 'Webes segítség', content, session, null);
}

async function webSupportTicketPage(ticketData, session) {
  const { ticket, messages } = ticketData;
  const en = (session?.language || 'en') !== 'hu';
  const sourceText = (message) => message.internal ? (en ? 'INTERNAL NOTE' : 'BELSŐ JEGYZET') : message.source === 'discord' ? 'NEXA SUPPORT' : message.source === 'system' ? (en ? 'SYSTEM' : 'RENDSZER') : (en ? 'YOU • WEB' : 'TE • WEB');
  const messageHtml = messages.map((message) => `<article class="card support-message"><div class="section-kicker">${sourceText(message)}</div><strong>${escapeHtml(message.author_name || 'NEXA')}</strong><p>${escapeHtml(message.content).replaceAll('\n', '<br>')}</p><div class="muted">${escapeHtml(new Date(message.created_at).toLocaleString(en ? 'en-GB' : 'hu-HU'))}</div></article>`).join('');
  const rating = ticketOptions(getGuildConfig(SUPPORT_GUILD_ID).tickets).ratingEnabled && ticket.status === 'closed' && !ticket.rating ? `<section class="card section" style="margin-top:18px"><h2>${en ? 'Rate your support experience' : 'Értékeld az ügyintézést'}</h2><form method="post" action="/support/${ticket.id}/rate"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><div class="field-grid"><div><label>${en ? 'Rating' : 'Értékelés'}</label><select name="rating"><option value="5">5 • ${en ? 'Excellent' : 'Kiváló'}</option><option value="4">4 • ${en ? 'Good' : 'Jó'}</option><option value="3">3 • ${en ? 'Okay' : 'Rendben'}</option><option value="2">2 • ${en ? 'Poor' : 'Gyenge'}</option><option value="1">1 • ${en ? 'Bad' : 'Rossz'}</option></select></div><div><label>${en ? 'Comment' : 'Megjegyzés'}</label><textarea name="comment" maxlength="1000"></textarea></div></div><button class="btn green" type="submit">${en ? 'Submit rating' : 'Értékelés elküldése'}</button></form></section>` : '';
  const statusText = en ? ticket.status : ({ open: 'nyitott', pending: 'várakozik', closed: 'lezárt' }[ticket.status] || ticket.status);
  const content = `<div data-live-support data-history-page="${ticketData.historyPage?1:0}" data-ticket-id="${ticket.id}" data-ticket-status="${escapeHtml(ticket.status)}"><div class="page-head"><div><div class="section-kicker">WEB SUPPORT #${ticket.id} • ${escapeHtml(String(ticket.priority || 'normal').toUpperCase())}</div><h1>${escapeHtml(ticket.subject)}</h1><p class="muted">${en ? 'Status' : 'Állapot'}: <strong data-support-status>${escapeHtml(statusText)}</strong> • ${en ? 'Agent' : 'Ügyintéző'}: <strong data-support-assignee>${escapeHtml(ticket.assigned_name || (en ? 'Unassigned' : 'Nincs kijelölve'))}</strong> • <span class="live-sync" data-live-sync>${en ? 'CONNECTING' : 'KAPCSOLÓDÁS'}</span></p></div><a class="btn secondary" href="/support/${ticket.id}/transcript">${en?'Conversation export':'Beszélgetés export'}</a><a class="btn secondary" href="/support">← ${en ? 'My tickets' : 'Jegyeim'}</a></div><div class="notice ${ticket.discord_state==='failed'?'warn':''}">${en?'First reply target':'Első válasz célideje'}: ${ticket.metrics?.targetHours||24} ${en?'hours':'óra'} • ${ticket.discord_state==='failed'?(en?'Your request is saved; Discord sync is waiting.':'A kérésed mentve van; a Discord-szinkron javításra vár.'):(en?'Discord connected':'Discord kapcsolódva')}${ticket.close_reason?' • '+escapeHtml(ticket.close_reason):''}</div><div class="record-list" data-support-messages data-count="${messages.length}">${messageHtml || `<div class="notice">${en ? 'No messages yet.' : 'Még nincs üzenet.'}</div>`}</div><section class="card section support-composer" data-support-composer style="margin-top:18px"${ticket.status === 'closed' ? ' hidden' : ''}><h2>${en ? 'Send a reply' : 'Válasz küldése'}</h2><form method="post" action="/support/${ticket.id}/reply"><input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}"><textarea name="content" maxlength="4000" required placeholder="${en ? 'Write your reply…' : 'Írd meg a válaszod…'}"></textarea><button class="btn green" type="submit">${en ? 'Send reply to NEXA Support' : 'Válasz küldése a NEXA Supportnak'}</button></form></section><div class="notice warn support-closed" data-support-closed${ticket.status === 'closed' ? '' : ' hidden'}>${en ? 'This ticket is closed. Reopen it from Discord or Support Operations to continue.' : 'Ez a ticket le van zárva. A folytatáshoz nyisd újra Discordról vagy a Support Operations felületén.'}${ticket.rating ? ` ${en ? 'Your rating' : 'Értékelésed'}: ${Number(ticket.rating)}/5.` : ''}</div>${rating}<div class="actions">${ticketData.previous?`<a class="btn secondary" href="/support/${ticket.id}?before=${escapeHtml(ticketData.previous)}">Korábbi üzenetek</a>`:''}${ticketData.historyPage?`<a class="btn" href="/support/${ticket.id}">Legfrissebb üzenetek</a>`:''}</div></div>`;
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

function configFromForm(guild, form) {
  const current = getGuildConfig(guild.id);
  const advancedTickets=ticketOptionsFromForm(form,current.tickets,id=>validRoleId(guild,id));
  const panelChannelIds=[...new Set((form.getAll('channel_ticketPanels')||[]).map(id=>validChannelId(guild,id)).filter(Boolean))];
  const enabledTicketTypes=['support','application','report','purchase','partnership','other'].filter(type=>form.has(`ticket_type_${type}`)).concat(advancedTickets.customTypes.map(item=>item.key));
  const panelChannelTypes=Object.fromEntries(panelChannelIds.map(channelId=>[channelId,String(form.get(`ticket_panel_type_${channelId}`)||'')]).filter(([,type])=>enabledTicketTypes.includes(type)).map(([channelId,type])=>[channelId,[type]]));
  return {
    language: form.get('language') === 'en' ? 'en' : 'hu',
    commandLanguage: ['auto', 'hu', 'en'].includes(form.get('commandLanguage')) ? form.get('commandLanguage') : 'en',
    modules: {
      protection: form.has('module_protection'),
      moderation: form.has('module_moderation'),
      tickets: form.has('module_tickets'),
      welcome: form.has('module_welcome'),
      levels: form.has('module_levels'),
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
      economy: form.has('module_economy'),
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
      levels: validChannelId(guild, form.get('channel_levels')),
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
      levelUp: form.get('message_levelUp'),
      ticket: form.get('message_ticket')
    },
    tickets: {
      ...advancedTickets,
      panelChannelIds,
      panelChannelTypes,
      enabledTypes: enabledTicketTypes,
      labels: Object.fromEntries(['support', 'application', 'report', 'purchase', 'partnership', 'other']
        .map((type) => [type, form.get(`ticket_label_${type}`)]))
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
      xpCooldownSeconds: form.get('community_xpCooldownSeconds'),
      xpMin: form.get('community_xpMin'),
      xpMax: form.get('community_xpMax'),
      starboardThreshold: form.get('community_starboardThreshold'),
      selfRoles: form.getAll('role_selfRoles').map((id) => validRoleId(guild, id)).filter(Boolean),
      rewardRoles: String(form.get('community_rewardRoles') || '').split(/\r?\n/).map((line) => {
        const [level, roleId] = line.split(':').map((item) => item.trim());
        return { level, roleId: validRoleId(guild, roleId) };
      }).filter((item) => item.roleId)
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
      ticketImageUrl: form.get('branding_ticketImageUrl')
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
  const messages = await channel.messages.fetch({ limit: 50 });
  const ticketPayload=require('./platform-panels').ticketPayload;const isTicket=ticketPayload(payload);const existing = messages?.find(message=>message.author.id===botId&&((isTicket&&ticketPayload(message))||message.embeds.some(embed=>titlePrefixes.some(prefix=>embed.title?.startsWith(prefix)))));
  if(existing){try{const message=await existing.edit(require('./next-design').prepareEdit(existing,payload,channel.guild.id));await require('./platform-panels').register(channel,message,payload);return message;}catch(error){if(Number(error.code)!==10008)throw error;}}
  const message=await channel.send({...payload,allowedMentions:{parse:[]}});await require('./platform-panels').register(channel,message,payload);return message;
  });
}

async function syncConfiguredPanels(guild, config, botUser) {
  const panelConfig = {
    ...config,
    modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, moduleEnabled(guild.id, key)]))
  };
  if (config.channels.controlCenter) {
    const channel = guild.channels.cache.get(config.channels.controlCenter);
    await upsertPanel(
      channel,
      botUser.id,
      '🎛️',
      controlCenterPanel(panelConfig, dashboardUrl(guild.id))
    );
  }
  if (moduleEnabled(guild.id, 'tickets') && config.channels.ticketPanel) {
    const channelIds=[...new Set([...(config.tickets.panelChannelIds||[]),config.channels.ticketPanel])];
    for(const channelId of channelIds){
      const channel=guild.channels.cache.get(channelId);
      if(!channel?.isTextBased?.())continue;
      const selectedTypes=(config.tickets.panelChannelTypes?.[channelId]||[]).filter(type=>config.tickets.enabledTypes.includes(type));
      const payload=ticketPanel(config.messages.ticket, config.language, selectedTypes.length?selectedTypes:config.tickets.enabledTypes, config.tickets.labels,config.tickets.customTypes,guild.id);
      await upsertPanel(channel,botUser.id,[config.language==='en'?'📨 Contact center':'📨 Ügyintézési központ','🎫 Segítségkérés','🎫 Support tickets'],payload);
    }
  }
  if (moduleEnabled(guild.id, 'moderation') && config.channels.moderationPanel) {
    const channel = guild.channels.cache.get(config.channels.moderationPanel);
    const roleName = config.roles.staff ? guild.roles.cache.get(config.roles.staff)?.name : NAMES.staffRole;
    await upsertPanel(channel, botUser.id, '🛡️ NEXA', staffPanel(roleName || 'Staff', config.language));
  }
  if (moduleEnabled(guild.id, 'verification') && config.channels.verification) {
    const channel = guild.channels.cache.get(config.channels.verification);
    if (channel?.isTextBased()) await upsertVerificationPanel(guild, channel, botUser.id);
  }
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
  if (language === 'auto') {
    await guild.commands.set(await require('./next-commands').definitions(guild.id));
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
    ...engagementCommands(), ...require('./economy-discord').economyCommands(), require('./platform-moderation').command(), ...moderationCommands(), ...communityCommands()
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
  payload.push(...await require('./next-commands').definitions(guild.id));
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

async function handleRequest(client, request, response, healthProvider = null) {
  const url = new URL(request.url, rootUrl());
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
  if (request.method === 'GET' && url.pathname === '/') return sendHtml(response, 200, landing(client, session, publicLanguage(url, request)), publicLanguageHeaders(url));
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
    oauthStates.set(state, {expiresAt:Date.now() + 10 * 60 * 1000,mdtFlow:mdtFlow||null,returnTo:/^(?:\/helpdesk(?:\/\d{16,22}(?:\/\d{1,19})?)?|\/case\/\d{16,22}\/\d{1,19})$/.test(returnTo)?returnTo:null});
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
    return redirect(response, '/', sessionCookie('', 0));
  }
  if ((url.pathname.startsWith('/dashboard') || url.pathname.startsWith('/owner') || url.pathname.startsWith('/billing') || url.pathname.startsWith('/support') || url.pathname.startsWith('/notifications') || url.pathname.startsWith('/profile')) && !session) return redirect(response, '/login');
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
        rating: ticketData.ticket.rating || null, close_reason: ticketData.ticket.close_reason || null, metrics: ticketData.ticket.metrics, discord_state: ticketData.ticket.discord_state, revision: ticketData.ticket.revision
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
      const ticket = await createWebTicket(client, session.user, { subject, category, content, priority, clientKey: form.get('request_key') || null, formData: { serverId: form.get('server_id'), steps: form.get('steps'), expected: form.get('expected') } });
      await recordAudit('web_support_create', { actorId: session.user.id, targetId: String(ticket.id) });
      return redirect(response, `/support/${ticket.id}`, null, 303);
    } catch (error) {
      await recordError(error, { command: 'web_support_create', userId: session.user.id });
      return sendHtml(response, 400, errorPage('A segítségkérés nem nyitható meg', error.message, session));
    }
  }
  const supportMatch = url.pathname.match(/^\/support\/(\d+)(?:\/(reply|rate|transcript))?$/);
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
        view: url.searchParams.get('view')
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
    if (request.method === 'POST' && ['/owner/access', '/owner/access/remove'].includes(url.pathname)) return sendHtml(response, 403, errorPage('Saját Owner Center', 'Hozzáférést csak a fő owner módosíthat az /owner/operators oldalon.', session));
    if (request.method === 'POST' && url.pathname === '/owner/global') {
      const form = await readBody(request);
      if (form.get('csrf') !== session.csrf) return sendHtml(response, 403, errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      const settings = getOwnerSettings();
      const operation = String(form.get('operation') || 'save');
      const guildId = String(form.get('blacklist_guild') || form.get('premium_guild') || '').trim();
      const userId = String(form.get('blacklist_user') || '').trim();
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
      if (operation === 'announcement') {
        if (!/^\d{16,22}$/.test(guildId)) return sendHtml(response, 400, errorPage('Érvénytelen szerver ID', 'A közleményhez add meg a cél szerver ID-jét.', session));
        const guild = client.guilds.cache.get(guildId);
        if (!guild) return sendHtml(response, 404, errorPage('A szerver nem található', 'A NEXA Bot nincs ezen a szerveren.', session));
        const config = getGuildConfig(guildId);
        const channel = (config.channels.announcements && guild.channels.cache.get(config.channels.announcements)) || guild.systemChannel;
        if (!channel?.isTextBased()) return sendHtml(response, 400, errorPage('Nincs küldhető csatorna', 'Állíts be bejelentési csatornát a szerver dashboardján.', session));
        const title = String(form.get('announcement_title') || 'NEXA Bot közlemény').trim().slice(0, 200);
        const text = String(form.get('announcement_text') || '').trim().slice(0, 3000);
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

  if(await require('./belv-divisions').route(client,request,response,url,session,{sendHtml,sendJson,readBody,redirect,layout,errorPage},userCanManageGuild))return;
  if(await require('./btk-web').route(client,request,response,url,session,{sendHtml,sendJson,readBody,redirect,layout,errorPage},userCanManageGuild))return;
  if(await require('./next-web').route(client,request,response,url,session,{sendHtml,sendJson,readBody,redirect,layout,errorPage}))return;
  if(await require('./platform-owner').route(client,request,response,url,session,{sendHtml,readBody,redirect,layout,errorPage}))return;
  if(await require('./platform-web').route(client,request,response,url,session,{sendHtml,sendJson,layout,readBody,redirect,errorPage}))return;

  if(await require('./platform-helpdesk').route(client,request,response,url,session,{redirect,sendHtml,sendJson,readBody,layout,errorPage}))return;

  const economyMatch=url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/economy$/);
  if(economyMatch){
    const guild=client.guilds.cache.get(economyMatch[1]);
    if(!guild)return sendHtml(response,404,errorPage('A szerver nem található','A bot nincs ezen a szerveren.',session));
    try{await require('./economy').manager(guild,session.user.id);}catch(error){return sendHtml(response,403,errorPage('Nincs pénzügyi kezelői hozzáférés',error.economy?error.message:'A jogosultság most nem ellenőrizhető.',session));}
    const {economyPage,economyPost}=require('./economy-web');
    let attemptedForm=null;
    try{
      if(request.method==='POST'){
        const form=await readBody(request);attemptedForm=form;
        if(form.get('csrf')!==session.csrf)return sendHtml(response,403,errorPage('Lejárt munkamenet','Frissítsd az oldalt.',session));
        await economyPost(guild,session,form);
        return redirect(response,'/dashboard/guild/'+guild.id+'/economy?saved=1',null,303);
      }
      if(request.method!=='GET')return sendHtml(response,405,errorPage('Nem támogatott művelet','Használd az oldal űrlapjait.',session));
      const page=require('./economy').integer(url.searchParams.get('page')||1,1,10000,'Oldal');
      return sendHtml(response,200,layout('NEXA Pénzügyi központ',await economyPage(guild,session,{page,message:url.searchParams.get('saved')==='1'?(session.language==='hu'?'A pénzügyi művelet mentve.':'Economy operation saved.'):''}),session,getGuildConfig(guild.id).branding));
    }catch(error){if(error.economy&&attemptedForm){const field=error.field||(/minimum munkabér/.test(error.message)?'workMin':'');return sendHtml(response,400,layout('NEXA Economy',await economyPage(guild,session,{values:attemptedForm,message:error.message,error:true,field}),session,getGuildConfig(guild.id).branding));}await recordError(error,{command:'economy_web',guildId:guild.id,userId:session.user.id});return sendHtml(response,error.economy?400:503,errorPage('A pénzügyi művelet nem hajtható végre',error.economy?error.message:'A pénzügyi szolgáltatás most nem elérhető. Új beküldés előtt ellenőrizd az egyenleget és a naplót.',session));}
  }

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
      if(!guildMatch[2]||guildMatch[2]==='overview')return redirect(response,`/dashboard/guild/${guild.id}/operations/overview`);
      if (guildMatch[2] && guildMatch[2] !== 'control') {
        return redirect(response, `/dashboard/guild/${guild.id}/control`);
      }
      return sendHtml(response, 200, settingsPage(guild, getGuildConfig(guild.id), session, url.searchParams.get('saved') === '1', { view: 'control' }));
    }
    if (request.method === 'POST') {
      let requestedConfig = null;
      const requestedView = 'control';
      try {
        const form = await readBody(request);
        if (form.get('csrf') !== session.csrf) {
          return sendHtml(response, 403, errorPage('Session expired', 'Refresh the page, then try again.', session));
        }
        requestedConfig = configFromForm(guild, form);
        validateConfiguration(requestedConfig, guild.id);
        const config = await setGuildConfig(guild.id, requestedConfig);
        await syncConfiguredPanels(guild, config, client.user);
        await syncGuildCommandLanguage(guild, config.commandLanguage);
        await recordAudit('dashboard_settings_save', { actorId: session.user.id, guildId: guild.id });
        return redirect(response, `/dashboard/guild/${guild.id}/${requestedView}?saved=1`);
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
    handleRequest(client, request, response, options.healthProvider).catch((error) => {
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
  return new SlashCommandBuilder()
    .setName('beallitas')
    .setDescription('A NEXA szerverenkénti beállítása Discordból.')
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
        { name: 'Gazdaság', value: 'economy' }, { name: 'Automatizálások', value: 'automations' }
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
  syncGuildCommandLanguage,
  startDashboardServer,
  buildSettingsCommand,
  buildRpCommands
};
