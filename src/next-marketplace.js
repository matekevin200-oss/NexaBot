const core = require('./platform-core');
const config = require('./config');
const flow = require('./next-flow');
const { esc } = require('./platform-web');

async function submit(guild, actor, id) {
  await core.manager(guild, actor);
  const row = (await flow.list(guild, actor)).find(item => String(item.id) === String(id));
  if (!row) core.fail(404, 'Flow not found.');
  const graph = flow.validate(row.graph);
  if (/(?:sk-(?:proj-|live-)?[a-zA-Z0-9]{12}|whsec_|mfa\.)/.test(JSON.stringify(graph))) core.fail(400, 'Remove secrets before sharing.');
  return (await core.query('INSERT INTO nexabot_flow_templates(guild_id,author_id,name,graph) VALUES($1,$2,$3,$4) RETURNING id',
    [guild.id, actor, row.name, graph])).rows[0];
}

async function approve(actor, id, publish) {
  if (!config.isOwnerUser(actor)) core.fail(403, 'Owner approval required.');
  const result = await core.query("UPDATE nexabot_flow_templates SET state=$1,reviewer_id=$2 WHERE id=$3 AND state='review' RETURNING id",
    [publish ? 'public' : 'rejected', actor, id]);
  if (!result.rowCount) core.fail(409, 'Template already reviewed.');
  await core.audit('workflow_template_reviewed', { actorId: actor, metadata: { id, publish } });
}

async function rate(actor, id, score) {
  if (!/^[1-9]\d{0,17}$/.test(String(id)) || !/^[1-5]$/.test(String(score))) {
    core.fail(400, 'Choose a score of 1–5 / Válassz értékelést 1 és 5 között.');
  }
  const result = await core.query(`INSERT INTO nexabot_flow_template_ratings(template_id,voter_id,score)
    SELECT id,$2,$3 FROM nexabot_flow_templates WHERE id=$1 AND state='public' AND author_id<>$2
    ON CONFLICT(template_id,voter_id) DO UPDATE SET score=EXCLUDED.score,updated_at=NOW() RETURNING score`,
    [id, core.id(actor), Number(score)]);
  if (!result.rowCount) core.fail(403, 'Ratings are available for other creators’ public templates / Más készítők nyilvános sablonjai értékelhetők.');
  return { saved: true };
}

async function list(owner = false) {
  return (await core.query(`SELECT t.id,t.name,t.graph,t.state,t.author_id,ratings.votes,ratings.average
    FROM (SELECT * FROM nexabot_flow_templates WHERE $1::boolean OR state='public' ORDER BY id DESC LIMIT 50) t
    CROSS JOIN LATERAL (
      SELECT COUNT(*)::int AS votes,ROUND(AVG(score),1)::float8 AS average
      FROM nexabot_flow_template_ratings WHERE template_id=t.id
    ) ratings ORDER BY t.id DESC`, [owner])).rows;
}

async function route(client, request, response, url, session, helpers) {
  if (!['/workflows', '/owner/templates'].includes(url.pathname)) return false;
  const owner = url.pathname.startsWith('/owner');
  try {
    if (owner && !config.isOwnerUser(session?.user?.id)) core.fail(403, 'Owner access required.');
    if (request.method === 'POST') {
      if (!session?.user?.id || !session.csrf) core.fail(403, 'Sign in to continue / Jelentkezz be a folytatáshoz.');
      const body = await helpers.readBody(request);
      if (body.get('csrf') !== session.csrf) core.fail(403, 'Session expired.');
      if (owner) await approve(session.user.id, body.get('id'), body.get('publish') === 'true');
      else await rate(session.user.id, body.get('id'), body.get('score'));
      helpers.redirect(response, url.pathname, null, 303);
      return true;
    }
    if (request.method !== 'GET') core.fail(405, 'Method not allowed.');
    const rows = await list(owner);
    const id = url.searchParams.get('download');
    if (id) {
      const row = rows.find(item => String(item.id) === id);
      if (!row) core.fail(404, 'Template not found.');
      response.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="nexa-workflow-${row.id}.json"`
      });
      response.end(JSON.stringify(row.graph, null, 2));
      return true;
    }
    const en = session?.language !== 'hu';
    const t = (english, hungarian) => en ? english : hungarian;
    const token = session ? `<input type="hidden" name="csrf" value="${esc(session.csrf)}">` : '';
    const cards = rows.map(row => {
      const key = `<input type="hidden" name="id" value="${esc(row.id)}">`;
      const decision = owner && row.state === 'review' ? `<form method="post">${token}${key}
        <label>${t('Decision', 'Döntés')}<select name="publish"><option value="true">${t('Approve publicly', 'Nyilvános jóváhagyás')}</option>
        <option value="false">${t('Reject', 'Elutasítás')}</option></select></label><button class="btn">${t('Record decision', 'Döntés mentése')}</button></form>` : '';
      const vote = !owner && session?.user?.id && session.user.id !== row.author_id ? `<form method="post">${token}${key}
        <label>${t('Score', 'Értékelés')}<select name="score">${[1,2,3,4,5].map(score => `<option value="${score}">${score}</option>`).join('')}</select></label>
        <button class="btn secondary">${t('Save rating', 'Értékelés mentése')}</button></form>` : '';
      const rating = row.votes ? t('Average rating', 'Átlagos értékelés') + ' ' + new Intl.NumberFormat(en ? 'en' : 'hu').format(row.average) + '/5 · ' + row.votes + ' ' + t('ratings', 'értékelés') :
        t('No ratings yet', 'Még nincs értékelés');
      return `<section class="card section"><h2>${esc(row.name)}</h2><p>#${esc(row.id)}${owner?' · '+esc(row.state):''} · ${esc(rating)}</p>
        <pre class="n5-json">${esc(JSON.stringify(row.graph,null,2))}</pre>
        <a class="btn secondary" href="?download=${esc(row.id)}">${t('Download JSON', 'JSON letöltése')}</a>${decision}${vote}</section>`;
    }).join('');
    helpers.sendHtml(response, 200, helpers.layout('NEXA Workflow Library', `<h1>Workflow Marketplace</h1>
      <p>${t('Import a reviewed template into Flow Studio, choose channels and roles, then save and enable it.',
        'Importáld az ellenőrzött sablont a Flow Studióba, válassz csatornákat és rangokat, majd mentsd és kapcsold be.')}</p>
      ${cards || `<p>${t('No reviewed templates yet', 'Még nincs ellenőrzött sablon.')}</p>`}`, session));
  } catch (error) {
    helpers.sendHtml(response, error.status || 503, helpers.errorPage('Workflow library',
      error.status ? error.message : 'Template library unavailable.', session));
  }
  return true;
}

module.exports = { submit, approve, list, rate, route };
