const autopilot = require('./next-autopilot');
const tickets = require('./platform-tickets');
const { esc } = require('./platform-web');

const MODES = {
  reply: ['Draft a reply', 'Válaszjavaslat'],
  summary: ['Summarize for handoff', 'Összefoglaló átadáshoz'],
  'translate-hu': ['Translate to Hungarian', 'Fordítás magyarra'],
  'translate-en': ['Translate to English', 'Fordítás angolra']
};

async function copilot(guild, session, ticket, params, form) {
  const actor = session.user.id;
  const en = session.language !== 'hu';
  const t = (english, hungarian) => en ? english : hungarian;
  const status=await require('./next-ticket-autopilot').reviewState(guild.id,ticket.id);
  const automation=status?`<section class="card section"><h2>${t('Ticket AI','Ticket AI')}</h2><p>${status.status==='active'?
    t('AI assistance enabled by requester','A ticket nyitója engedélyezte az AI-t'):status.last_reason==='requester_resolved'?
    t('Requester marked the issue as resolved','A ticket nyitója megoldottnak jelölte'):t('Human follow-up','Emberi utánkövetés')}
    · ${esc(status.responses)} ${t('automatic replies','automatikus válasz')}</p></section>`:'';
  if (!autopilot.available(guild.id, actor) || ['deleted', 'deleting'].includes(ticket.status)) return automation;
  const id = params.get('copilot');
  const draft = id ? await autopilot.getDraft(guild, actor, ticket.id, id) : null;
  const output = draft ? `<h3>${esc(MODES[draft.mode][en ? 0 : 1])}</h3>
    ${draft.needsHuman ? `<p class="notice warn">${t('Human review needed', 'Emberi ügyintézés szükséges')} · ${esc(draft.reason)}</p>` : ''}
    <div class="op-message">${esc(draft.content)}</div>
    ${draft.articleIds.length ? `<p>${t('Referenced knowledge entries', 'Felhasznált tudásbázis-bejegyzések')} · ${esc(draft.articleIds.join(', '))}</p>` : ''}
    <p>${t('Review the draft before copying it into your reply.', 'Ellenőrizd a piszkozatot, mielőtt a válaszba másolod.')}</p>` :
    id ? `<p class="muted">${t('This draft is unavailable or has expired.', 'A piszkozat nem érhető el vagy lejárt.')}</p>` : '';
  return automation+`<section class="card section" id="autopilot"><h2>Autopilot Copilot</h2>
    ${output}${form(session, 'autopilot-generate')}
    <label>${t('Mode', 'Mód')}<select name="mode">
      ${Object.entries(MODES).map(([key, labels]) => `<option value="${key}">${esc(labels[en ? 0 : 1])}</option>`).join('')}
    </select></label>
    <label><input type="checkbox" name="consent" value="true" required>
      ${t('Send up to 12 recent public ticket messages and approved knowledge entries to ',
        'Engedélyezem legfeljebb 12 friss nyilvános ügyüzenet és a jóváhagyott tudásbázis-bejegyzések továbbítását ide: ')}${esc(require('./ticket-ai-provider').providerName())}.
    </label><button class="btn secondary" type="submit">${t('Prepare private draft', 'Privát piszkozat készítése')}</button></form>
  </section>`;
}

async function knowledge(guild, session, form) {
  const actor = session.user.id;
  const rows = await autopilot.knowledge(guild, actor);
  const { categories } = await tickets.allowedCategories(guild, actor);
  const en = session.language !== 'hu';
  const t = (english, hungarian) => en ? english : hungarian;
  return `<section class="card section"><h2>${t('Autopilot knowledge base', 'Autopilot tudásbázis')}</h2>
    ${form(session, 'autopilot-publish').replace('<form ', '<form data-no-draft ')}
    <label>${t('Title', 'Cím')}<input name="title" maxlength="120" required></label>
    <label>${t('Approved answer', 'Jóváhagyott válasz')}<textarea name="answer" maxlength="500" required></textarea></label>
    <label>${t('Ticket category', 'Ticketkategória')}<select name="category"><option value="">${t('All categories', 'Minden kategória')}</option>
      ${categories.map(category => `<option value="${esc(category)}">${esc(category)}</option>`).join('')}
    </select></label>
    <label><input type="checkbox" name="approved" value="true" required>
      ${t('I reviewed this entry and it can be used in customer replies.', 'Ellenőriztem, hogy a bejegyzés felhasználható az ügyfeleknek szóló válaszokban.')}
    </label><button class="btn" type="submit">${t('Publish entry', 'Bejegyzés közzététele')}</button></form>
  </section>${rows.map(entry => `<section class="card section"><h3>#${esc(entry.id)} · ${esc(entry.title)}</h3>
    <div class="op-message">${esc(entry.answer)}</div><p>${esc(entry.category || t('All categories', 'Minden kategória'))}</p>
    ${form(session, 'autopilot-retire')}<input type="hidden" name="id" value="${esc(entry.id)}">
    <button class="btn secondary" type="submit">${t('Retire', 'Inaktiválás')}</button></form></section>`).join('')}`;
}

module.exports = { copilot, knowledge };
