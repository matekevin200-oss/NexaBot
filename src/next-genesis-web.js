const genesis = require('./next-genesis');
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
  const canPlan = genesis.enabled(guild.id) && config.moduleEnabled(guild.id, 'ai') &&
    config.isAiAllowedUser(actor) && Boolean(process.env.OPENAI_API_KEY);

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
    return `<section class="card section">
      <h2>#${esc(row.id)} · ${local(STATUS[row.status])}</h2>
      <h3>${esc(plan.goal)}</h3><p style="white-space:pre-wrap">${esc(plan.explanation)}</p>
      ${plan.steps.length ? `<ol>${plan.steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>` : ''}
      ${comparison}
      <details><summary>${t('Baseline metrics', 'Kiinduló mutatók')}</summary>${metrics(plan.baseline)}</details>
      ${row.status === 'applied' && latest ? `<details><summary>${t('Current metrics', 'Jelenlegi mutatók')}</summary>${metrics(latest)}
        <p>${t('The observed change may have several causes.', 'A megfigyelt változásnak több oka is lehet.')}</p></details>` : ''}
      ${approve}${expired}${revert}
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
    case 'genesis-apply':
      return genesis.transition(guild, actor, body.get('id'));
    case 'genesis-revert':
      return genesis.transition(guild, actor, body.get('id'), true);
    default:
      core.fail(400, 'Unknown GENESIS action / Ismeretlen GENESIS-művelet.');
  }
}

module.exports = { page, post };
