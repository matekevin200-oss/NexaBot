const core=require('./platform-core');
const DAY_MS = 86_400_000;
const UTC_WINDOW = "created_at >= ($2::date::timestamp AT TIME ZONE 'UTC') AND created_at < (($3::date + 1)::timestamp AT TIME ZONE 'UTC')";
const dateKey = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

function parseDate(date) {
  const ms = Date.parse(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-') ||
      !Number.isFinite(ms) || dateKey(new Date(ms)) !== date) {
    core.fail(400, 'Invalid report date / Érvénytelen jelentési dátum.');
  }
  return ms;
}

function range(params, now = new Date()) {
  const end = params.get('to') || dateKey(now);
  const endMs = parseDate(end);
  let start = params.get('from');
  if (!start) {
    const days = Number(params.get('days') || 30);
    if (!Number.isInteger(days) || days < 1 || days > 366) {
      core.fail(400, 'Report range must be 1–366 days / A jelentési időszak 1–366 nap lehet.');
    }
    start = dateKey(new Date(endMs - (days - 1) * DAY_MS));
  }
  const span = (endMs - parseDate(start)) / DAY_MS;
  if (span < 0 || span > 365) core.fail(400, 'Report range must be 1–366 days / A jelentési időszak 1–366 nap lehet.');
  return { start, end };
}

async function ticketResponse(guildId, { start, end }) {
  const result = await core.query(`WITH opened AS (
    SELECT CASE WHEN first_response_at >= created_at THEN EXTRACT(EPOCH FROM (first_response_at - created_at)) END AS seconds
    FROM nexabot_tickets WHERE guild_id=$1 AND ${UTC_WINDOW}
  )
  SELECT COUNT(*)::int AS opened, COUNT(seconds)::int AS recorded,
    ROUND(AVG(seconds))::float8 AS "meanSeconds",
    ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds))::float8 AS "medianSeconds"
  FROM opened`, [guildId, start, end]);
  return result.rows[0];
}

async function report(guild, actor, params = new URLSearchParams()) {
  await core.manager(guild, actor);
  const dates = range(params);
  const values = [guild.id, dates.start, dates.end];
  const [activity, cases, commands, tickets, responses] = await Promise.all([
    core.query('SELECT day::text,event,count FROM nexabot_activity_counts WHERE guild_id=$1 AND day BETWEEN $2::date AND $3::date ORDER BY day,event', values),
    core.query(`SELECT action,outcome,count(*)::int AS count FROM nexabot_moderation_cases WHERE guild_id=$1 AND ${UTC_WINDOW} GROUP BY action,outcome`, values),
    core.query(`SELECT name,count(*)::int AS count FROM nexabot_usage_events WHERE guild_id=$1 AND ${UTC_WINDOW} GROUP BY name ORDER BY count DESC,name LIMIT 10`, values),
    core.query(`SELECT status,count(*)::int AS count FROM nexabot_tickets WHERE guild_id=$1 AND ${UTC_WINDOW} GROUP BY status ORDER BY status`, values),
    ticketResponse(guild.id, dates)
  ]);
  return { ...dates, activity: activity.rows, cases: cases.rows, commands: commands.rows, tickets: tickets.rows, responses };
}

function responseCard(data, en) {
  const t = (english, hungarian) => en ? english : hungarian;
  const format = (seconds) => {
    if (seconds === null) return '—';
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const remainder = seconds % 60;
    const parts = [];
    if (hours) parts.push(hours + ' ' + t('h', 'óra'));
    if (minutes) parts.push(minutes + ' ' + t('min', 'perc'));
    if (remainder || !parts.length) parts.push(remainder + ' ' + t('s', 'mp'));
    return parts.join(' ');
  };
  return `<section class="n5-card"><h2>${t('First recorded staff reply', 'Első rögzített ügyintézői válasz')}</h2>
    <dl><dt>${t('Median', 'Medián')}</dt><dd>${format(data.medianSeconds)}</dd>
    <dt>${t('Average', 'Átlag')}</dt><dd>${format(data.meanSeconds)}</dd>
    <dt>${t('Tickets with a recorded reply', 'Rögzített válasszal rendelkező ticketek')}</dt>
    <dd>${data.recorded} / ${data.opened}</dd></dl>
    <p class="muted">${t('Includes tickets opened in the selected UTC dates. Only recorded reply times enter the average and median.',
      'A kiválasztott UTC-napokon nyitott ticketeket mutatja. Az átlag és a medián a rögzített válaszidőkből számol.')}</p>
  </section>`;
}
function bars(rows,event){const counts=new Map();for(const r of rows)if(r.event===event)counts.set(dateKey(r.day),Number(r.count));const values=[...counts.entries()],max=Math.max(1,...values.map(v=>v[1]));return`<div class="n5-bars">${values.map(([d,n],i)=>`<div title="${d}: ${n}"><b>${n}</b><i style="height:${Math.max(3,Math.round(n/max*160))}px;--bar:${['#7b61ff','#536bff','#25bfc2','#44c99a'][i%4]}"></i><small>${d.slice(5)}</small></div>`).join('')||'<p class="muted">No recorded observations / Még nincs rögzített megfigyelés</p>'}</div>`;}
function donut(rows){const total=rows.reduce((n,r)=>n+Number(r.count),0);if(!total)return'<p class="muted">No recorded tickets / Még nincs rögzített ticket</p>';let angle=0;const colors=['#7b61ff','#378aff','#27c2b4','#e4ab57','#c278e6'];const parts=rows.map((r,i)=>{const from=angle;angle+=Number(r.count)/total*360;return colors[i%colors.length]+' '+from+'deg '+angle+'deg';});return`<div class="n5-ring" role="img" aria-label="Ticket status distribution" style="background:conic-gradient(${parts.join(',')})"><span>${total}<small>tickets</small></span></div><div class="n5-tools">${rows.map((r,i)=>`<span class="n5-pill" style="border-color:${colors[i%colors.length]}">${r.status}: ${r.count}</span>`).join('')}</div>`;}
function csv(report){const escape=v=>'"'+String(v??'').replaceAll('"','""').replace(/^[=+@-]/,"'$&")+'"';return'\uFEFF'+[['Date (UTC)','Event','Count'],...report.activity.map(r=>[dateKey(r.day),r.event,r.count])].map(r=>r.map(escape).join(',')).join('\r\n');}
module.exports={range,report,ticketResponse,responseCard,bars,donut,csv};
