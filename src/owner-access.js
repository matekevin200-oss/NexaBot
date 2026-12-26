const { getGuildConfig, isBotOwner, moduleEnabled } = require('./config');
const { SUPPORT_GUILD_ID }=require('./constants');

const style = `<style>
.nx-access{display:grid;gap:14px;min-width:0;overflow-wrap:anywhere}
.nx-access .nx-box{min-width:0;border:1px solid #33425f;border-radius:14px;background:#101b30;padding:18px}
.nx-access .nx-title,.nx-access .nx-person,.nx-access .nx-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.nx-access .nx-person,.nx-access .nx-row{padding:15px 0;border-top:1px solid #30405c}
.nx-access .nx-person:last-child,.nx-access .nx-row:last-child{padding-bottom:0}
.nx-access h2,.nx-access h3{margin:0;color:#f2f5ff;letter-spacing:-.02em}
.nx-access h2{font-size:20px}
.nx-access h3{font-size:17px}
.nx-access p,.nx-access small{color:#b5c5df;font-size:13px;line-height:1.55}
.nx-access small{display:block;margin-top:3px}
.nx-access .nx-label{padding:4px 10px;border-radius:8px;font-size:12px;background:#22365d;color:#c0d7ff;font-weight:650}
.nx-access .nx-primary{background:#123d3a;color:#90ead3}
.nx-access .nx-id{font-variant-numeric:tabular-nums;user-select:all;letter-spacing:.03em}
.nx-access .nx-scope{font-weight:650;font-size:14px;color:#c4d6fa}
.nx-access details summary{cursor:pointer;line-height:1.5;font-weight:650;color:#d9e7ff}
.nx-access .nx-person>details{flex-basis:100%}
.nx-access .nx-choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:7px;max-height:300px;overflow:auto;margin:12px 0}
.nx-access label.nx-choice{display:flex;align-items:center;gap:10px;padding:10px;background:#152341;border:1px solid #324769;border-radius:9px;margin:0}
.nx-access .nx-choice input[type=checkbox]{flex-shrink:0;width:17px;height:17px;margin:0}
.nx-access .nx-choice small{font-size:12px}
.nx-access .nx-form{margin:14px 0 0}
.nx-access .nx-form input[type=text]{max-width:380px;margin:6px 0 10px;display:block}
.nx-access .nx-row{display:grid;grid-template-columns:1fr 1.15fr 1fr;align-items:start}
.nx-access .nx-row a{color:#b1ccff;font-weight:650}
.nx-access .nx-person strong{font-size:17px}
.nx-access .nx-person .nx-label{display:inline-block;margin-bottom:5px}
@media(max-width:700px){.nx-access .nx-box{padding:13px}.nx-access .nx-row{grid-template-columns:1fr;gap:7px}.nx-access .nx-person{align-items:flex-start;flex-direction:column}.nx-access .nx-person>details{width:100%;flex-basis:auto}}
</style>`;

// Keep the whole directory behind the primary-owner check, including collapsed forms.
function ownerAccessPanel({ session, settings, guilds, delegates, aiUsers, canSeeGuild, escapeHtml: esc }) {
  if (!isBotOwner(session.user.id)) return '';
  const csrf = `<input type="hidden" name="csrf" value="${esc(session.csrf)}">`;
  const primary = {
    id: session.user.id, username: session.user.username,
    label: session.user.global_name || session.user.username || 'Fő tulajdonos'
  };
  const owners = [primary, ...delegates];
  const t=(hu,en)=>session.language==='en'?en:hu;
  const members=settings.aiGlobalAccess;
  const blocked=new Set(settings.blacklistedGuilds);
  const paused=settings.remoteDisabledModules.includes('ai');
  const enabled=g=>!blocked.has(g.id)&&moduleEnabled(g.id,'ai');
  const active=guilds.filter(enabled).length;
  const aiStatus=g=>{
    const off=paused||blocked.has(g.id);
    const label=off?t('Tiltva','Blocked'):enabled(g)?t('Aktív','Active'):t('Kikapcsolva','Off');
    const control=g.id!==SUPPORT_GUILD_ID && !off?
      `<a class="btn secondary" href="/dashboard/guild/${esc(g.id)}/control#modules">${t('Modulok','Modules')} ↗</a>`:
      `<small>${t('Központilag kezelt','Managed centrally')}</small>`;
    return `<div class="nx-row" data-ai-guild="${esc(g.id)}"><strong>${esc(g.name)}</strong>
      <span class="nx-label${enabled(g)?' nx-primary':''}">${label}</span><div>${control}</div></div>`;
  };
  const handle = (user) => user.username ? '@' + esc(user.username) : esc(user.id);
  const identity = (user) => `<strong>${esc(user.label)}</strong>
    ${user.username ? `<small>${handle(user)}</small>` : ''}
    <small class="nx-id">${esc(user.id)}</small>`;
  const effective = new Map(owners.map((user) => [user.id, new Set(guilds
    .filter((guild) => canSeeGuild(user.id, guild.id, settings, guild.ownerId))
    .map((guild) => guild.id))]));
  const choices = (selected, ownerId) => `<div class="nx-choices">${guilds.map((guild) => {
    const checked = selected.has(guild.id);
    const hidden = ownerId && checked && !effective.get(ownerId).has(guild.id);
    return `<label class="nx-choice"><input type="checkbox" name="guild_ids" value="${esc(guild.id)}"${checked ? ' checked' : ''}>
      <span>${esc(guild.name)}<small>${esc(guild.id)}${hidden ? ' · jelenleg rejtett' : ''}</small></span></label>`;
  }).join('') || '<p>Nincs csatlakoztatott szerver.</p>'}</div>`;
  function edit(user, assigned) {
    const id = `<input type="hidden" name="owner_id" value="${esc(user.id)}">`;
    const selected = new Set(assigned ?? guilds.map((guild) => guild.id));
    return `<details><summary>Szerverek és jogosultságok kezelése</summary>
      <form class="nx-form" method="post" action="/owner/access/servers">${csrf}${id}
        <label class="nx-choice"><input type="checkbox" name="self_visibility_enabled" value="1"${settings.ownerSelfVisibility[user.id] ? ' checked' : ''}>
          <span>A kezelő a kijelölt szervereken belül szűkítheti saját listáját.</span></label>
        <p>Mentés után csak a kijelölt szerverekre szól az engedély. A globálisan rejtett szerverekre külön szabály vonatkozik.</p>
        ${process.env.NEXA_EVOLUTION_ENABLED==='1' ? `<fieldset><legend>Theme Center</legend>
          <input type="hidden" name="theme_grants_present" value="1">
          ${[['edit','Piszkozatok szerkesztése'],['test','Próba az engedélyezett szervereken'],['publish','Globális aktiválás, időzítés és újrapróbálás']].map(([key,title])=>
            `<label class="nx-choice"><input type="checkbox" name="theme_action" value="${key}"${settings.themeGrants?.[user.id]?.includes(key)?' checked':''}>${title}</label>`).join('')}
        </fieldset>` : ''}
        ${choices(selected, user.id)}
        <button class="btn primary" type="submit">Kijelölt szerverek mentése</button>
      </form>
      <details class="nx-form"><summary>Owner-hozzáférés visszavonása</summary>
        <form class="nx-form" method="post" action="/owner/access/remove">${csrf}${id}
          <button class="btn secondary" type="submit">${handle(user)} hozzáférésének visszavonása</button>
        </form>
      </details>
    </details>`;
  }
  const people = owners.map((user) => {
    const main = user.id === primary.id;
    const assigned = settings.ownerGuildAccess[user.id];
    const filtered = !main && settings.ownerSelfVisibility[user.id] && Array.isArray(settings.ownerSelfGuildAccess[user.id]);
    const scope = main ? 'Teljes hozzáférés' : Array.isArray(assigned)
      ? 'Csak a kijelölt szerverek' : filtered ? 'Nincs tulajdonosi korlátozás'
        : 'Az új, nem rejtett szervereket is automatikusan látja.';
    return `<article class="nx-person" data-owner-account="${esc(user.id)}">
      <div><div class="nx-label${main ? ' nx-primary' : ''}">${main ? 'Fő tulajdonos' : 'Delegált Owner'}</div><h3>${identity(user)}</h3></div>
      <div class="nx-scope">${effective.get(user.id).size} / ${guilds.length} szerver látható
        <small>${scope}</small>${filtered ? '<small>Saját szerverlista aktív</small>' : ''}</div>
      ${main ? '' : edit(user, assigned)}
    </article>`;
  }).join('');
  const byServer = guilds.map((guild) => {
    const visible = owners.filter((user) => effective.get(user.id).has(guild.id));
    const roleId = getGuildConfig(guild.id).roles.dashboard;
    const role = roleId && guild.roles?.cache?.get(roleId);
    return `<div class="nx-row" data-access-guild="${esc(guild.id)}">
      <div><a href="/dashboard/guild/${esc(guild.id)}/control">${esc(guild.name)}</a><small>${esc(guild.id)}</small></div>
      <div><small>Owner Center</small>${visible.map(handle).join(', ')}</div>
      <div><small>Webes kezelői rang</small>${role ? '@' + esc(role.name) : roleId ? 'Nem elérhető · ' + esc(roleId) : 'Nincs beállítva'}</div>
    </div>`;
  }).join('');
  return `${style}<div class="nx-access" id="access">
    <section class="nx-box" id="global-ai" data-ai-access="${members?'members':'list'}">
      <div class="nx-title"><h2>${t('Globális AI-hozzáférés','Global AI access')}</h2>
        <span class="nx-label${members?' nx-primary':''}">${members?t('Bekapcsolva · minden tag','On · all members'):t('Csak az engedélylista','Allowlist only')}</span>
      </div>
      <p>${members?t('A szerverek tagjai ott használhatják a NEXA AI-t, ahol az AI modul aktív.','Members can use NEXA AI in servers with the AI module enabled.'):
        t('Csak az ownerek és az AI-engedélylistán lévő fiókok használhatják a NEXA AI-t.','Access is limited to owners and users on the AI allowlist.')}</p>
      <p>${t('Aktív AI-modullal rendelkező szerverek','Servers with the AI module enabled')}　<strong>${active} / ${guilds.length}</strong></p>
      ${!active&&members?`<p class="notice warn">${paused?t('Az AI modul globálisan szünetel.','AI is paused globally.'):
          t('Jelenleg egyik szerveren sem aktív az AI. A Modulok között kapcsold be a „Nexa AI és memória” funkciót, majd mentsd a beállítást.',
          'AI is not active on any server. Enable NEXA AI and memory under Modules and save the change.')}</p>`:''}
      <details><summary>${t('AI szerverenként','AI by server')}</summary>${guilds.map(aiStatus).join('')}</details>
      <p><a class="btn secondary" href="/owner?view=questions">${t('AI-kérdések megnyitása','View AI questions')} →</a></p>
      <form method="post" action="/owner/ai-access/global">${csrf}
        <input type="hidden" name="access" value="${members?'list':'members'}">
        <button class="btn ${members?'secondary':'primary'}" type="submit">${members?t('Váltás engedélylistára','Switch to allowlist'):t('Engedélyezés minden tagnak','Allow all members')}</button>
      </form>
      <small>${t('A lista megmarad. A kapcsoló nem módosít szerverbeállítást, kezelői jogot vagy személyes memóriaengedélyt. A több kérés növelheti a Gemini-keret használatát.',
        'Your list is preserved. Server settings, management permissions and personal memory consent stay unchanged. More requests may use more Gemini quota.')}</small>
    </section>
    <section class="nx-box">
      <div class="nx-title"><h2>Owner Center hozzáférések</h2><span class="nx-label">${owners.length} fiók</span></div>
      <p>Csak a fő tulajdonos módosíthatja ezt a listát. A szerverek száma a jelenlegi láthatósági szabályokat is figyelembe veszi.</p>
      ${people}
    </section>
    <details class="nx-box"><summary>Hozzáférések szerverenként (${guilds.length})</summary>
      <p>A szerver tulajdonosa, a Szerver kezelése joggal rendelkezők és a webes kezelői rang tagjai a saját szerverüket kezelhetik. Ez önmagában nem ad Owner Center hozzáférést.</p>
      ${byServer || '<p>Nincs csatlakoztatott szerver.</p>'}
    </details>
    <details class="nx-box"><summary>Delegált Owner hozzáadása</summary>
      <form class="nx-form" method="post" action="/owner/access">${csrf}
        <label>Discord-azonosító<input name="owner_id" type="text" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22" required></label>
        <p>Jelöld ki a látható szervereket. A felhasználó üres listával is delegált Owner lesz.</p>
        ${choices(new Set())}<button class="btn primary" type="submit">Delegált Owner hozzáadása</button>
      </form>
    </details>
    <section class="nx-box">
      <div class="nx-title"><h2>NEXA AI engedélylista</h2><span class="nx-label">${aiUsers.length} külön engedély</span></div>
      <p>Az Owner-fiókok automatikusan használhatják az AI-t. Egy külön AI-engedély nem ad Owner-jogot.</p>
      ${aiUsers.map((user) => `<div class="nx-person"><div>${identity(user)}</div>
        <form method="post" action="/owner/ai-access/remove">${csrf}<input type="hidden" name="user_id" value="${esc(user.id)}">
          <button class="btn secondary" type="submit">AI-engedély törlése</button></form></div>`).join('')}
      <details><summary>AI-engedély hozzáadása</summary>
        <form class="nx-form" method="post" action="/owner/ai-access">${csrf}
          <label>Discord-azonosító<input name="user_id" type="text" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22" required></label>
          <button class="btn primary" type="submit">AI-engedély mentése</button>
        </form>
      </details>
    </section>
  </div>`;
}

module.exports = { ownerAccessPanel };
