'use strict';

const { ChannelType: C, PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');
const { SUPPORT_GUILD_ID, NAMES } = require('./constants');
const { safeSelfRole } = require('./level-rewards');
const config = require('./config');
const core = require('./platform-core');
const twin = require('./next-twin');
const { esc } = require('./platform-web');

const voiceTypes = new Set([C.GuildVoice, C.GuildStageVoice]);
const channelTypes = new Set([C.GuildText, C.GuildAnnouncement, C.GuildForum, C.GuildMedia, ...voiceTypes]);

// A member cannot use dependent permissions without ViewChannel, or speak
// without Connect. A stage listener also needs approval from a moderator.
function access(guild, roles, channel) {
  const net = twin.permissions(guild, roles, channel);
  const visible = net.has(P.ViewChannel);
  const voice = voiceTypes.has(channel.type);
  const connect = visible && voice && net.has(P.Connect);
  const speak = connect && channel.type !== C.GuildStageVoice && net.has(P.Speak);
  const post = visible && !voice && net.has(P.SendMessages);
  const history = visible && !voice && net.has(P.ReadMessageHistory);
  const state = !visible ? 'hidden' : !voice ? post ? 'write' : 'read'
    : !connect ? 'locked' : speak ? 'talk' : 'listen';
  const missing = !visible ? ['ViewChannel'] : voice ?
    !connect ? ['Connect'] : !speak && channel.type !== C.GuildStageVoice ? ['Speak'] : []
    : [...(!post ? ['SendMessages'] : []), ...(!history ? ['ReadMessageHistory'] : [])];
  return { visible, post, history, speak, connect, state, missing };
}

function denial(guild, roles, channel, key, t) {
  const overwrites = channel.permissionOverwrites.cache;
  const denies = id => new PermissionsBitField(overwrites.get(id)?.deny ?? 0n).has(P[key], false);
  const named = roles.filter(role => denies(role.id)).map(role => role.name);
  if (named.length) return t('channel deny for ', 'csatornatiltás ennél a rangnál – ') + named.join(', ');
  if (denies(guild.id)) return t('channel deny for @everyone', '@everyone csatornatiltás');
  return t('missing from server roles', 'egyik rang sem biztosítja ezt a jogot');
}

function counts(rows, side) {
  return ['visible','post','connect','speak'].map(key => rows.filter(row => row[side][key]).length);
}

function inspect(guild, viewer, channels, before, after) {
  const rows = [];
  for (const channel of channels.values()) {
    if (!channel || (channel.guildId || channel.guild?.id) !== guild.id ||
        !channelTypes.has(channel.type) || !channel.permissionOverwrites?.cache ||
        /^nexabot-(?:ticket|web-support)/i.test(channel.topic || '') ||
        !channel.permissionsFor?.(viewer)?.has(P.ViewChannel)) continue;
    const a = access(guild, before, channel);
    const b = access(guild, after, channel);
    const changed = a.state !== b.state || a.history !== b.history;
    rows.push({ channel, a, b, changed, voice:voiceTypes.has(channel.type) });
  }
  rows.sort((a,b) => Number(b.changed)-Number(a.changed) || a.channel.rawPosition-b.channel.rawPosition);
  return { rows, before:counts(rows,'a'), after:counts(rows,'b') };
}

// Only use panel metadata for channels which the manager can inspect. Group
// alternatives by role so a second accessible panel can satisfy the route.
function entryPaths(rows, panels, settings, hub, t) {
  const byChannel = new Map(rows.map(row => [row.channel.id, row]));
  const paths = new Map();
  function add(channelId, roleId, kind, label) {
    const row = byChannel.get(channelId);
    if (!row || !roleId) return;
    if (!paths.has(roleId)) paths.set(roleId, []);
    paths.get(roleId).push({ row, kind, label });
  }
  for (const panel of panels) {
    if (!Array.isArray(panel.roles)) continue;
    for (const role of panel.roles) {
      add(panel.channel_id, role?.roleId || role, panel.panel_type, t('Role panel','Rangpanel'));
    }
  }
  if (settings.modules.verification) {
    add(settings.channels.verification,settings.roles.verified,'verify',t('Verification','Ellenőrzés'));
  }
  if (hub) for (const key of ['hungarian','english']) {
    add(hub.channels.language?.id,hub.roles[key]?.id,'language',t('Language','Nyelv'));
  }
  return paths;
}

function checkPaths(paths, before, after, t) {
  const warnings = [];
  for (const role of after) {
    if (before.some(r => r.id === role.id)) continue;
    const routes = paths.get(role.id);
    if (!routes?.length) continue;
    if (!routes.some(({row}) => row.a.history)) {
      const names = [...new Set(routes.map(({row}) => '#'+row.channel.name))].join(', ');
      warnings.push(t(`A new member cannot read the selector for “${role.name}” in ${names}. Grant ViewChannel and ReadMessageHistory before assigning this role.`,
        `A tag a „${role.name}” rang nélkül nem éri el a választót itt – ${names}. A belépő rangnak engedélyezd a csatorna és az üzenetelőzmények megtekintését.`));
    }
    if (role.editable === false || (!safeSelfRole(role) && routes.some(path => !['verify','language'].includes(path.kind)))) {
      warnings.push(t(`Check the bot’s role position and the permissions of “${role.name}” before using the selector.`,
        `Ellenőrizd a „${role.name}” jogosultságait és azt, hogy a NEXA rangja fölötte van-e.`));
    }
  }
  return warnings;
}

async function render(guild, session, params) {
  const t = (en,hu) => session.language === 'hu' ? hu : en;
  const viewer = await core.manager(guild,session.user.id);
  const [roles, channels, result, music] = await Promise.all([
    guild.roles.fetch(), guild.channels.fetch(),
    config.dbQuery('SELECT channel_id,panel_type,roles FROM nexabot_role_panels WHERE guild_id=$1',[guild.id]).catch(()=>null),
    require('./music-player').getSettings(guild.id).catch(()=>null)
  ]);
  if (!guild.roles.everyone || !channels) core.fail(503,t('Discord data unavailable.','A Discord adatai nem elérhetők.'));
  const settings = config.getGuildConfig(guild.id);
  const hub = guild.id === SUPPORT_GUILD_ID ? require('./support-hub').current(guild) : null;
  const available = [...roles.values()].filter(r => r.id !== guild.id && !r.managed).sort((a,b)=>b.position-a.position);
  const eligible = new Set(available.map(r => r.id));
  const auto = guild.id !== SUPPORT_GUILD_ID && config.moduleEnabled(guild.id,'welcome') &&
    (config.configuredRole(guild,'human') || config.configuredRole(guild,'auto',NAMES.memberRole));
  const defaults = eligible.has(auto?.id) && auto.editable !== false ? [auto.id] : [];
  const manual = params.has('manual') || params.has('before') || params.has('after');
  const before = twin.select(guild, roles, manual ? params.getAll('before') : defaults);
  const next = hub?.roles[session.language==='hu'?'hungarian':'english']?.id ||
    (settings.modules.verification && settings.roles.verified);
  const after = twin.select(guild, roles, manual ? params.getAll('after') : [...defaults, ...(eligible.has(next)?[next]:[])]);
  const report = inspect(guild,viewer,channels,before,after);
  const { rows } = report;
  const paths = entryPaths(rows,result?.rows || [],settings,hub,t);
  const warnings = checkPaths(paths,before,after,t);
  const base = '/dashboard/guild/'+guild.id;
  const path = base+'/next/journey';
  if (!result || !music) warnings.push(t('Some panel data is unavailable. Only the available checks are shown.','Néhány panel adatai nem elérhetők. Csak az elvégezhető vizsgálatok látszanak.'));
  if (auto && auto.editable === false) warnings.push(t('Check the automatic role. NEXA cannot assign it.','Ellenőrizd az automatikus rangot. A NEXA nem tudja kiosztani.'));
  if (!report.before[0]) warnings.push(t('New members cannot see any of the tested channels.','Az új tag egyetlen vizsgált csatornát sem lát.'));
  if (rows.some(row=>!row.voice) && !report.after[1]) warnings.push(t('After the role change, there is nowhere to post in the tested channels.','A választás után a tag egyik vizsgált csatornába sem tud írni.'));
  const welcome = rows.find(row=>row.channel.id===settings.channels.welcome);
  if (settings.modules.welcome && welcome && !welcome.a.visible) {
    warnings.push(t('The welcome channel is hidden on arrival. Check ViewChannel for the initial roles.','Belépéskor az üdvözlőcsatorna rejtett. Ellenőrizd a belépő rangok ViewChannel jogát.'));
  }
  const sensitive = new Set(['logs','securityLogs','shiftLogs','controlCenter','moderationPanel'].map(k=>settings.channels[k]).filter(Boolean));
  const leaks = rows.filter(r=>sensitive.has(r.channel.id) && (r.a.visible || r.b.visible));
  if (leaks.length) warnings.push(t('Check staff channel visibility for the selected roles – ','Ellenőrizd, hogy láthatja-e ezeket a belső csatornákat a kiválasztott tag – ')+leaks.map(r=>'#'+r.channel.name).join(', '));
  const tickets = new Set([settings.channels.ticketPanel,...(settings.tickets.panelChannelIds||[])]);
  const ticketRows = rows.filter(r=>tickets.has(r.channel.id));
  if (settings.modules.tickets && ticketRows.length && !ticketRows.some(row=>row.b.history)) {
    warnings.push(t('The ticket panel is unreadable after the role change. Check message history and visibility.','A választás után a ticketpanel nem olvasható. Ellenőrizd az előzményeket és a láthatóságot.'));
  }
  const musicPanel = rows.find(row=>row.channel.id===music?.panelChannelId);
  if (musicPanel && !musicPanel.b.history) warnings.push(t('The music panel is unreadable after the change.','A választás után a zenepanel nem olvasható.'));
  if (musicPanel && musicPanel.b.history && guild.members.me && !rows.some(row=>row.b.connect && row.channel.type===C.GuildVoice &&
      row.channel.permissionsFor(guild.members.me)?.has([P.ViewChannel,P.Connect,P.Speak]))) {
    warnings.push(t('The panel is visible but there is no tested voice room where the member can join and NEXA can play.','A panel látszik, de nincs olyan vizsgált hangszoba, ahová a tag beléphet és a NEXA zenélhet.'));
  }
  const rewards = new Map(settings.community.rewardRoles.map(item=>[item.roleId,item.level]));
  const names = roles => ['@everyone', ...roles.map(role=>role.name)].join(' + ');
  const metricNames = [t('Visible','Látható'),t('Can post','Írhat ide'),t('Can join voice','Beléphet hangra'),t('Can speak','Beszélhet')];
  const states = {hidden:t('Hidden','Rejtett'),read:t('Read only','Csak olvasás'),write:t('Can post','Írhat'),
    locked:t('Cannot join','Nem léphet be'),talk:t('Can speak','Beszélhet'),listen:t('Can listen','Hallgathat')};
  function cell(row, side, chosen) {
    const value = row[side];
    const reason = value.missing.map(key=>key+' · '+denial(guild,chosen,row.channel,key,t)).join(' / ');
    return `<div class="nj-state" data-state="${value.state}"><b>${states[value.state]}</b>${reason?`<small>${esc(reason)}</small>`:''}</div>`;
  }
  const beforeLabel=t('On arrival','Belépéskor'), afterLabel=t('After selection','Választás után');
  const list = available.map(role=>{
    const notes = new Set((paths.get(role.id)||[]).map(r=>r.label));
    if (rewards.has(role.id)) notes.add(t('Level ','Szint ')+rewards.get(role.id));
    if (defaults.includes(role.id)) notes.add(t('Automatic','Automatikus'));
    const box = (stage,chosen,label) => `<label><input type="checkbox" name="${stage}" value="${esc(role.id)}" aria-label="${esc(label+' · '+role.name)}" ${chosen.some(r=>r.id===role.id)?'checked':''}></label>`;
    return `<div class="nj-line" data-nj-role><div>${esc(role.name)}<small>${esc([...notes].join(' · '))}</small></div>${box('before',before,beforeLabel)}${box('after',after,afterLabel)}</div>`;
  }).join('');
  const headers = label => `<div class="nj-line nj-head"><span>${label}</span><span>${beforeLabel}</span><span>${afterLabel}</span></div>`;
  const issues = [...new Set(warnings)];
  return `<div class="nj" data-journey>
    <section class="nj-start">
      <div class="section-kicker">${t('Role preview','Rangok előnézete')}</div>
      <h2>${t('What can a new member do?','Mit tehet egy új tag?')}</h2>
      <p>${t('Compare two sets of roles across the server. Nothing changes in Discord.','Hasonlíts össze két rangbeállítást az egész szerveren. A próba semmit sem módosít a Discordon.')}</p>
      <form method="get" action="${path}#results">
        <input type="hidden" name="manual" value="1">
        <details ${manual?'':'open'}><summary>${t('Choose roles','Rangok kiválasztása')}</summary>
          <p>${t('Both sides include @everyone. Select up to 25 additional roles per side.','Az @everyone mindkét oldalon érvényes. Oszloponként legfeljebb 25 további rangot válassz.')}</p>
          <input type="search" data-nj-find placeholder="${t('Find a role or level','Rang vagy szint keresése')}" aria-label="${t('Find roles','Rangkeresés')}">
          <div class="nj-picker">${headers(t('Role','Rang'))}${list}</div>
        </details>
        <div class="nj-actions"><button type="submit" class="btn">${t('Run walkthrough','Próba indítása')} →</button>
          <button type="button" class="btn secondary" data-nj-copy hidden>${t('Copy arrival roles to both sides','Belépési rangok mindkét oldalra')}</button>
          <a href="${path}">${t('Reset','Alaphelyzet')}</a></div>
      </form>
    </section>
    <section id="results" class="nj-results">
      <div class="section-kicker">${t('Last walkthrough','Legutóbbi próba')}</div>
      <div class="nj-path"><div><small>${beforeLabel}</small>${esc(names(before))}</div><span aria-hidden="true">→</span><div><small>${afterLabel}</small>${esc(names(after))}</div></div>
      <div class="nj-metrics">${metricNames.map((name,i)=>`<div><small>${name}</small><strong>${report.before[i]} <span>→</span> ${report.after[i]}</strong></div>`).join('')}</div>
      ${issues.length ? `<aside class="nj-alert"><h3>${t('Check these first','Ezeket nézd meg először')}</h3><ul>${issues.map(issue=>`<li>${esc(issue)}</li>`).join('')}</ul><a href="${base}/control#roles">${t('Open server settings','Szerverbeállítások megnyitása')} →</a></aside>` : ''}
      <h2>${t('Channel access','Csatornák elérése')}</h2>
      <p>${t('Only channels you can inspect are included. Private tickets, personal overrides, timeouts and Discord screening are excluded. Panel checks use saved settings.','Csak az általad látható csatornákat vizsgáljuk. A privát ticketek, az egyéni felülírások, az időkorlátok és a Discord belépési ellenőrzése kimaradnak. A paneleket a mentett beállítások alapján vizsgáljuk.')}</p>
      <div class="nj-actions" data-nj-tools hidden>
        <input type="search" data-nj-search aria-label="${t('Search channels','Csatornakeresés')}" placeholder="${t('Channel or permission','Csatorna vagy jogosultság')}">
        <select data-nj-filter aria-label="${t('Show channels','Csatornák szűrése')}">
          <option value="all">${t('All channels','Összes csatorna')}</option>
          <option value="change">${t('Changed','Változott')}</option>
          <option value="unlock">${t('Newly visible','Most vált láthatóvá')}</option>
          <option value="lost">${t('No longer visible','Eltűnt')}</option>
          <option value="voice">${t('Voice','Hangcsatornák')}</option>
        </select><output aria-live="polite"></output>
      </div>
      ${headers(t('Channel','Csatorna'))}
      ${rows.map(row=>{
        const flags = [row.changed?'change':'',!row.a.visible && row.b.visible?'unlock':'',row.a.visible && !row.b.visible?'lost':'',row.voice?'voice':''].join(' ');
        return `<div class="nj-line" data-nj-channel="${flags}"><div><b>${row.voice?'◖':'#'} ${esc(row.channel.name)}</b>${row.changed ? `<small>${t('Changed','Változott')}</small>` : ''}</div>${cell(row,'a',before)}${cell(row,'b',after)}</div>`;
      }).join('')}
    </section></div>`;
}

module.exports = { render, inspect, entryPaths, checkPaths };
