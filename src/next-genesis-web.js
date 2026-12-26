const genesis = require('./next-genesis');
const tracker = require('./next-goal-tracker');
const core = require('./platform-core');
const config = require('./config');
const { esc } = require('./platform-web');

const STATUS = {
  proposed: ['Proposed', 'Javasolt'],
  applied: ['Applied', 'Alkalmazva'],
  reverted: ['Reverted', 'Visszavonva']
};
const LABEL = {
  'modules.welcome': ['Welcome module', 'Üdvözlőmodul'],
  'tickets.maxOpenPerUser': ['Open tickets per member', 'Nyitott ticketek tagonként'],
  'tickets.transcriptOnClose': ['Transcript on ticket closure', 'Átirat a ticket lezárásakor']
};

async function page(guild, session, { form, button, values }) {
  const en = session.language !== 'hu';
  const t = (english, hungarian) => en ? english : hungarian;
  const local = (labels) => labels[en ? 0 : 1];
  const actor = session.user.id;
  const { rows, latest } = await genesis.list(guild, actor);
  const tracking = await tracker.list(guild.id,actor,rows.map(row=>row.id));
  const canPlan = genesis.enabled(guild.id) && config.moduleEnabled(guild.id, 'ai') &&
    config.isAiAllowedUser(actor,guild.id) && Boolean(process.env.OPENAI_API_KEY);

  const proposal = canPlan ? form(session, 'genesis-propose') + `
    <label>${t('Server goal', 'Szervercél')}
      <textarea name="goal" maxlength="2000" required>${esc(values?.get('goal') || '')}</textarea>
    </label>
    <label><input name="consent" type="checkbox" value="true" required>
      ${t('I approve sending the goal, aggregate metrics and supported settings to the configured AI provider.',
        'Hozzájárulok, hogy a cél, az összesített mutatók és a támogatott beállítások a beállított AI-szolgáltatóhoz kerüljenek.')}
    </label>
    ${button(t('Prepare a plan', 'Terv készítése'))}</form>` :
    `<p>${t('Planning is paused or AI access has not been configured for your account.',
      'A tervezés szünetel, vagy a fiókodhoz még nincs beállítva az AI-hozzáférés.')}</p>`;

  const formatValue = (value) => typeof value === 'boolean' ?
    (value ? t('On', 'Be') : t('Off', 'Ki')) : esc(value);
  const metrics = (observed) => `<dl>
    <dt>${t('Members', 'Tagok')}</dt><dd>${esc(observed.members ?? '—')}</dd>
    <dt>${t('Recorded messages, last seven UTC dates', 'Rögzített üzenetek, az utolsó hét UTC-napon')}</dt>
    <dd>${esc(observed.messages7d ?? t('No recorded data', 'Nincs rögzített adat'))}</dd>
    ${observed.responses ? `<dt>${t('Average recorded first staff reply, last seven UTC dates',
      'Átlagos rögzített első ügyintézői válaszidő, az utolsó hét UTC-napon')}</dt>
      <dd>${observed.responses.meanSeconds === null ? '—' :
        esc(observed.responses.meanSeconds) + ' ' + t('s', 'mp')} ·
        ${esc(observed.responses.recorded)}/${esc(observed.responses.opened)} ${t('tickets', 'ticket')}</dd>` : ''}
    <dt>${t('Recorded tickets by status', 'Rögzített ticketek státusz szerint')}</dt>
    <dd>${observed.tickets.map(({ status, count }) => esc(status) + ' · ' + esc(count)).join(' / ') || '0'}</dd>
  </dl>`;

  const action = (id, name, label) => form(session, name) +
    `<input type="hidden" name="id" value="${esc(id)}">${button(label)}</form>`;
  const targets = {
    reply_seconds:t('Average staff reply, at most (seconds)','Átlagos staff válaszidő, legfeljebb (mp)'),
    messages:t('Recorded messages, at least (last 7 UTC days)','Rögzített üzenetek, legalább (utolsó 7 UTC-nap)'),
    members:t('Members, at least','Tagok, legalább'),
    open_tickets:t('Open or pending tickets, at most','Nyitott vagy függő ticket, legfeljebb')
  };
  const phases = {tracking:t('Tracking','Követés alatt'),reached:t('Target reached','Cél elérve'),
    missed:t('Target missed','Cél nem teljesült'),stopped:t('Stopped','Leállítva'),no_data:t('No data at deadline','A határidőkor nincs adat')};
  const autoLabels = {
    queued:t('Follow-up is queued','Az új terv sorban áll'),
    proposed:t('Follow-up is ready for review','Az új terv jóváhagyásra vár'),
    trial_started:t('A seven-day trial is running','A hétnapos próba fut'),
    trial_kept:t('Target reached. Trial setting kept.','A cél teljesült. A próba beállítása megmaradt.'),
    rollback:t('Rollback queued','A visszaállítás sorban áll'),
    rolled_back:t('Previous setting restored','A korábbi beállítás visszaállt'),
    review:t('Automation needs review','Az automatizálás ellenőrzésre vár'),
    expired:t('The automatic follow-up window expired','Az automatikus újratervezés ideje lejárt'),
    cancelled:t('Automation stopped','Az automatizálás leállt')
  };
  function trackingCard(row) {
    const goal = tracking.get(String(row.id));
    const automationStatus = autoLabels[goal?.trial_state] || autoLabels[goal?.auto_state];
    if (goal) return `<div class="n5-banner"><h3>${esc(phases[goal.status])} · ${esc(targets[goal.metric])}</h3>
      <p>${t('Target','Cél')} ${esc(goal.target)} · ${t('Latest measurement','Legutóbbi mérés')} ${esc(goal.latest_value ?? '—')}</p>
      <p>${t('Deadline (UTC)','Határidő (UTC)')} ${esc(new Date(goal.deadline).toISOString())}</p>
      ${goal.recent.length?`<p>${t('Last measurements','Utolsó mérések')} · ${esc(goal.recent.map(value=>value??'—').join(' / '))}</p>`:''}
      ${automationStatus ? `<p>${automationStatus}${goal.auto_plan_id ?
        ` · <a href="#genesis-plan-${esc(goal.auto_plan_id)}">#${esc(goal.auto_plan_id)}</a>` : ''}</p>` : ''}
      ${goal.status==='tracking'||goal.auto_state==='queued' ? action(row.id,'genesis-track-stop',goal.trial_of
        ? t('Stop trial and restore setup','Próba leállítása és visszaállítás') : t('Stop tracking and automation','Követés és automatizálás leállítása')) : ''}
      ${goal.status==='missed' && canPlan && !goal.trial_of && !['queued','trial_started','proposed'].includes(goal.auto_state) ? `${form(session,'genesis-followup')}
        <input type="hidden" name="id" value="${esc(row.id)}">
        <label><input name="consent" type="checkbox" value="true" required>
          ${t('I approve sending the original goal, aggregate measurements and supported settings to the configured AI provider.',
            'Hozzájárulok, hogy az eredeti cél, az összesített mérések és a támogatott beállítások a beállított AI-szolgáltatóhoz kerüljenek.')}
        </label>${button(t('Prepare a revised plan', 'Új terv a mérések alapján'))}</form>` : ''}
      ${goal.status==='no_data'?`<p>${t('Verify that the relevant events are recorded on the Statistics page.',
        'A Statisztikák oldalon ellenőrizd, hogy a NEXA rögzíti-e a megfelelő eseményeket.')}</p>`:''}</div>`;
    if (!genesis.enabled(guild.id) || row.status==='reverted') return '';
    return `<details class="n5-banner"><summary>${t('Track a measurable target','Mérhető cél követése')}</summary>
      ${form(session,'genesis-track-start')}<input type="hidden" name="id" value="${esc(row.id)}">
      <label>${t('Metric','Mutató')}<select name="metric">${Object.entries(targets).map(([key,title])=>`<option value="${key}">${esc(title)}</option>`).join('')}</select></label>
      <label>${t('Target','Célérték')}<input name="target" type="number" min="0" max="100000000" required></label>
      <label>${t('Deadline in days','Határidő napokban')}<input name="days" type="number" min="1" max="30" value="7" required></label>
      <label>${t('Sample interval (hours)','Mérési időköz (óra)')}<select name="hours">${[1,6,12,24].map(h=>`<option value="${h}" ${h===6?'selected':''}>${h}</option>`).join('')}</select></label>
      ${canPlan ? `<label>${t('If the target is missed','Ha a cél nem teljesül')}
        <select name="autoMode"><option value="off">${t('Record the result','Eredmény rögzítése')}</option>
          <option value="advice">${t('Prepare one revised plan for approval','Egy új terv készítése jóváhagyásra')}</option>
          ${actor===guild.ownerId ? `<option value="trial">${t('Run one seven-day ticket-limit trial','Egy hétnapos ticketlimit-próba indítása')}</option>` : ''}
        </select></label>
        ${actor===guild.ownerId ? `<p>${t('For ticket goals, choose the permitted number of open tickets per member. Genesis restores the previous limit if the trial fails or ends without data.',
          'Ticketcélhoz add meg a tagonként nyitható ticketek megengedett tartományát. Sikertelen vagy adat nélküli próba végén a Genesis visszaállítja a korábbi limitet.')}</p>
          <label>${t('Trial minimum','Próba minimuma')} <input type="number" name="min" min="1" max="10" value="1"></label>
          <label>${t('Trial maximum','Próba maximuma')} <input type="number" name="max" min="1" max="10" value="3"></label>` : ''}
        <label><input type="checkbox" name="autoConsent" value="true">
          ${t('I approve sending the goal and aggregate measurements to the AI provider and running the selected option.',
            'Hozzájárulok a cél és az összesített mérések AI-szolgáltatóhoz továbbításához, valamint a kiválasztott mód futtatásához.')}
        </label>` : ''}
      ${button(t('Start tracking','Célkövetés indítása'))}</form></details>`;
  }
  const plans = rows.map(row => {
    const { plan } = row;
    const comparison = plan.changes.length ?
      `<table><thead><tr><th>${t('Setting', 'Beállítás')}</th><th>${t('Before', 'Előtte')}</th><th>${t('After', 'Utána')}</th></tr></thead>
       <tbody>${plan.changes.map(change => `<tr><th scope="row">${esc(local(LABEL[change.path]))}</th>
       <td>${formatValue(change.before)}</td><td>${formatValue(change.after)}</td></tr>`).join('')}</tbody></table>` :
      `<p>${t('This plan contains guidance only.', 'Ez a terv javaslatokat tartalmaz.')}</p>`;
    const approve = row.status === 'proposed' && row.fresh && plan.changes.length && canPlan ?
      action(row.id, 'genesis-apply', t('Approve these changes', 'Módosítások jóváhagyása')) : '';
    const revert = row.status === 'applied' ?
      action(row.id, 'genesis-revert', t('Undo these changes', 'Módosítások visszavonása')) : '';
    const expired = row.status === 'proposed' && !row.fresh && plan.changes.length ?
      `<p>${t('Approval expired after 24 hours.', 'A jóváhagyási idő 24 óra után lejárt.')}</p>` : '';
    return `<section class="card section" id="genesis-plan-${esc(row.id)}">
      <h2>#${esc(row.id)} · ${local(STATUS[row.status])}</h2>
      <h3>${esc(plan.goal)}</h3>${plan.followupOf ? `<p>${t('Follow-up to plan','Előző terv')} #${esc(plan.followupOf)}</p>` : ''}<p style="white-space:pre-wrap">${esc(plan.explanation)}</p>
      ${plan.steps.length ? `<ol>${plan.steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>` : ''}
      ${comparison}
      <details><summary>${t('Baseline metrics', 'Kiinduló mutatók')}</summary>${metrics(plan.baseline)}</details>
      ${row.status === 'applied' && latest ? `<details><summary>${t('Current metrics', 'Jelenlegi mutatók')}</summary>${metrics(latest)}
        <p>${t('The observed change may have several causes.', 'A megfigyelt változásnak több oka is lehet.')}</p></details>` : ''}
      ${approve}${expired}${revert}${trackingCard(row)}
    </section>`;
  }).join('');

  return `<section class="card section"><h2>NEXA GENESIS</h2>
    <p>${t('Describe a goal. Review the proposed steps and the configuration preview before applying any changes.',
      'Írj le egy célt. Alkalmazás előtt nézd át a javasolt lépéseket és a beállítások előnézetét.')}</p>
    ${proposal}</section>${plans}`;
}

async function post(guild, session, view, body) {
  if (view !== 'genesis') core.fail(400, 'Invalid GENESIS route / Érvénytelen GENESIS-útvonal.');
  const actor = session.user.id;
  switch (body.get('action')) {
    case 'genesis-propose':
      return genesis.propose(guild, actor, {
        goal: body.get('goal'), consent: body.get('consent') === 'true', requestKey: body.get('requestKey')
      });
    case 'genesis-followup':
      return genesis.propose(guild, actor, {
        followupOf: body.get('id') || '', consent: body.get('consent') === 'true', requestKey: body.get('requestKey')
      });
    case 'genesis-apply':
      return genesis.transition(guild, actor, body.get('id'));
    case 'genesis-track-start':
      return tracker.start(guild,actor,Object.fromEntries(body));
    case 'genesis-track-stop':
      return tracker.stop(guild,actor,body.get('id'));
    case 'genesis-revert':
      return genesis.transition(guild, actor, body.get('id'), true);
    default:
      core.fail(400, 'Unknown GENESIS action / Ismeretlen GENESIS-művelet.');
  }
}

module.exports = { page, post };
