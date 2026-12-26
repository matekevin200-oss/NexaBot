'use strict';
const questions=require('./ai-questions');
const {isBotOwner,getOwnerSettings}=require('./config');

const style=`<style>
.nx-questions{display:grid;gap:14px;min-width:0;overflow-wrap:anywhere}
.nx-questions :is(article,.nq-tools,.nq-empty){border:1px solid #2c4264;background:#0d192e;border-radius:16px;padding:clamp(14px,2vw,22px);min-width:0}
.nx-questions .nq-tools{background:linear-gradient(115deg,#11284a,#0d192e)}
.nx-questions .nq-line{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.nx-questions .nq-filters{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin:15px 0 0}
.nx-questions .nq-filters label{flex:1 1 190px;min-width:0;margin:0}
.nx-questions .nq-filters :is(input,select){display:block;width:100%;margin:5px 0 0;min-width:0}
.nx-questions .nq-name{display:flex;min-width:0;align-items:center;gap:12px}
.nx-questions .nq-name b{display:grid;place-items:center;flex:0 0 42px;height:42px;border-radius:50%;background:#163965;color:#b9e6ff;border:1px solid #3c6397;font-size:18px}
.nx-questions .nq-name small{display:block;user-select:all;letter-spacing:.04em}
.nx-questions :is(time,small,label,.nq-info){font-size:13px;font-variant-numeric:tabular-nums;color:#bbcee9;line-height:1.55}
.nx-questions .nq-info{margin:14px 0 0}
.nx-questions .nq-source{font-size:13px;font-weight:600;color:#aadfff}
.nx-questions article .nq-text{padding-inline-start:15px;margin:18px 0;border-inline-start:3px solid #41bcff;color:#edf6ff;font-size:17px;line-height:1.6;white-space:pre-wrap;unicode-bidi:plaintext}
.nx-questions .nq-links{display:flex;gap:18px;flex-wrap:wrap}
.nx-questions .nq-links a{font-size:14px;font-weight:600;color:#98cdff;text-decoration:underline;text-underline-offset:4px}
.nx-questions .nq-empty{margin:0;line-height:1.6;color:#c2d4eb}
</style>`;

async function panel(session,guilds,filters,esc) {
  const viewer=session.user.id;
  if (!isBotOwner(viewer)) throw new Error('Primary owner required');
  const en=session.language==='en';
  const t=(hu,english)=>en?english:hu;
  const {blacklistedGuilds}=getOwnerSettings();
  const scope=guilds.filter(g=>g.available!==false && !blacklistedGuilds.includes(g.id));
  const {guildId='',userId='',before=''}=filters;
  const result=await questions.readPage(viewer,scope,filters).catch(()=>null);
  const href=(user=userId,cursor='')=>{
    const params=new URLSearchParams({view:'questions'});
    if (guildId) params.set('guild',guildId);
    if (user) params.set('asker',user);
    if (cursor) params.set('before',cursor);
    return '/owner?'+esc(params.toString());
  };
  const date=new Intl.DateTimeFormat(en?'en-GB':'hu-HU',{timeZone:'Europe/Budapest',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  const cards=result?.items.map(item=>{
    const at=new Date(item.at);
    const display=item.name || item.username;
    const link=item.shared?null:`https://discord.com/channels/${item.guildId}/${item.channelId}/${item.id}`;
    return `<article>
      <div class="nq-line">
        <div class="nq-name"><b aria-hidden="true">${esc([...display][0]?.toUpperCase()||'?')}</b>
          <div><strong><bdi>${esc(display)}</bdi></strong> <span class="nq-source">@${esc(item.username)}</span>
            <small>${esc(item.userId)}</small></div>
        </div>
        <time datetime="${at.toISOString()}">${esc(date.format(at))}</time>
      </div>
      <p class="nq-text" dir="auto">${esc(item.text)}</p>
      <div class="nq-line">
        <span class="nq-source"><bdi>${esc(item.guild)}</bdi>　/　${item.shared?t('Önként megosztva · /nexa kerdes','Shared by author · /nexa ask'):`#<bdi>${esc(item.channel)}</bdi>`}</span>
        <div class="nq-links">
          ${userId===item.userId?'':`<a href="${href(item.userId)}">${t('Csak tőle','Only this user')}</a>`}
          ${link?`<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${t('Eredeti üzenet','View on Discord')} ↗</a>`:''}
        </div>
      </div>
    </article>`;
  }).join('');
  const empty=!result?t('A lista most nem érhető el. Próbáld meg később.','The list is unavailable. Try again later.'):
    t('Ezen az oldalon nincs megjeleníthető kérdés. Ellenőrizd a szűrőket, vagy frissíts az új kérdésekhez.',
      'No questions are visible on this page. Check your filters or refresh to see new questions.');
  return `${style}<div class="nx-questions">
    <section class="nq-tools">
      <div class="nq-line"><strong>${t('Utolsó 7 nap','Last 7 days')} · Budapest</strong>
        <div class="nq-links">${guildId||userId||before?`<a href="/owner?view=questions">${t('Szűrők törlése','Clear filters')}</a>`:''}
          <a href="${href()}">↻ ${t('Frissítés','Refresh')}</a>
        </div>
      </div>
      <form class="nq-filters" method="get" action="/owner">
        <input type="hidden" name="view" value="questions">
        <label>${t('Szerver','Server')}<select name="guild">
          <option value="">${t('Összes szerver','All servers')}</option>
          ${scope.map(g=>`<option value="${esc(g.id)}"${g.id===guildId?' selected':''}>${esc(g.name)}</option>`).join('')}
        </select></label>
        <label>${t('Kérdező Discord-azonosítója','Asker’s Discord ID')}
          <input type="text" name="asker" inputmode="numeric" pattern="[0-9]{16,22}" maxlength="22" value="${esc(userId)}" placeholder="${t('Mindenki','Everyone')}">
        </label>
        <button type="submit" class="btn primary">${t('Szűrés','Filter')}</button>
      </form>
      <p class="nq-info">${t('Itt a számodra is olvasható nyilvános kérdések és a szerzőjük által külön megosztott /nexa kerdes kérdések jelennek meg. A törölt és szerkesztett üzenetek, a DM-ek és a ticketek kimaradnak.',
        'This list shows answered public questions you can read and individual /nexa ask questions shared by their authors. Deleted or edited posts, DMs and tickets are excluded.')}</p>
    </section>
    ${cards||`<p class="nq-empty" role="status">${empty}</p>`}
    <div class="nq-line">
      ${before?`<a class="btn secondary" href="${href()}">↑ ${t('Legfrissebbek','Latest')}</a>`:''}
      ${result?.next?`<a class="btn secondary" href="${href(userId,result.next)}">${t('Korábbi kérdések','Older questions')} →</a>`:''}
    </div>
  </div>`;
}
module.exports={panel};
