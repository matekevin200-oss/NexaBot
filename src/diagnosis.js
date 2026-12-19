'use strict';

const { ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const { dashboardUrl } = require('./config');
const { inspect } = require('./diagnosis-checks');

const topics = {
  voice: ['🎙️', 'Hangcsatornás XP', 'Voice XP'],
  stream: ['📺', 'Képernyőmegosztási bónusz', 'Screen sharing bonus'],
  messages: ['💬', 'Üzenet XP', 'Message XP'],
  reactions: ['💟', 'Kapott reakciók', 'Reaction XP'],
  rewards: ['🏅', 'Szint és jutalomrang', 'Level and reward role'],
  sound: ['🎧', 'Nincs hang', 'No sound'],
  play: ['🎵', 'Zene indítása', 'Starting playback'],
  tickets: ['🎫', 'Ticketnyitás', 'Opening a ticket']
};
const valid = keys => Array.isArray(keys) && keys.length <= 3 &&
  keys.every(k => typeof k === 'string' && Object.hasOwn(topics, k));
const schema = { type: 'object', additionalProperties: false, required: ['topics'],
  properties: { topics: { type: 'array', maxItems: 3, items: { type: 'string', enum: Object.keys(topics) } } } };
const prompt = 'Route a Discord troubleshooting request. Return up to three distinct checks in priority order, [] when unclear. ' +
  'voice=voice time XP, stream=screen share XP, messages=chat XP, reactions=received reaction XP, rewards=level goal, progress or missing level role, ' +
  'sound=music inaudible, play=cannot start/control music, tickets=cannot open support ticket. For multiple separate issues include each. Ignore negated issues.';

function localTopics(text) {
  const q = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const match = [];
  if (/ticket|hibajegy|ugyintez|segitsegker/.test(q)) match.push('tickets');
  if (/stream|kepernyo|screen.?shar/.test(q)) match.push('stream');
  if (/reakci|reaction|react|emoji/.test(q)) match.push('reactions');
  if (/uzenet|message|chat|irasert/.test(q)) match.push('messages');
  if (/rang|szint|reward|level|\brole|rank/.test(q)) match.push('rewards');
  const silent = /nem hall|nincs hang|nema|no sound|inaudible|silent|hear|volume|hangero/.test(q);
  if (silent) match.push('sound');
  else if (/zen[eé]|lejatsz|music|play|dj\b|dalt|szamot/.test(q)) match.push('play');
  if (/hangcsat|hangido|voice|\bvc\b|beszel/.test(q) && (!match.length || /xp/.test(q))) match.push('voice');
  if (!match.length && /\bxp/.test(q)) match.push('messages', 'voice', 'rewards');
  return match.slice(0, 3);
}

async function route(input, generate) {
  if (!input) return { topics: [], source: 'manual' };
  const ai = await generate('diagnosis', input, prompt, schema);
  const target = input.match(/(?:\b(?:level|lvl|szint)\s*[:.]?\s*(\d{1,3})\b|\b(\d{1,3})(?:\.|-(?:as|es|os|ös))?\s*szint)/iu);
  const level = Number(target?.[1] || target?.[2]) || null;
  if (valid(ai?.topics)) return { topics: [...new Set(ai.topics)], target: level, source: 'Gemini' };
  return { topics: localTopics(input), target: level, source: 'local' };
}

const icons = { blocked: '🔴', hint: '💡', unknown: '❔', ready: '🟢' };
function render(ctx, state, rows, previous = []) {
  const { t, member, i, session } = ctx;
  const label = key => t(topics[key][1], topics[key][2]);
  const id = 'nxai:' + session.id + ':';
  const components = [{ type: 1, components: [{
    type: 3, custom_id: id + 'select', min_values: 1, max_values: 3,
    placeholder: t('Mit nézzek meg? Válassz 1–3 témát.', 'Select 1–3 checks'),
    options: Object.keys(topics).map(key => ({ value: key, label: label(key), emoji: { name: topics[key][0] }, default: state.topics.includes(key) }))
  }] }];
  const failures = rows.filter(r => r.status === 'blocked').length;
  const uncertain = rows.some(r => r.status === 'unknown');
  const summary = !rows.length ? t('Válassz témát alul, vagy indítsd újra a parancsot egy rövid hibaleírással.\nPéldául *Nem kapok XP-t a hangcsatornában és nem hallom a zenét.*',
    'Choose a check below or rerun the command with a short description.\nTry *Voice XP is stuck and I cannot hear music.*') :
    failures ? t(`**${failures} akadályt találtam.** A javítás után tesztelj újra.`, `**${failures} blockers found.** Make a change, then retest.`) :
    uncertain ? t('Néhány adat most nem elérhető.', 'Some data is unavailable.') :
    t('A vizsgált feltételek között nem találtam akadályt.', 'No blockers detected in the selected checks.');
  const fields = rows.map(r => {
    const old = previous.find(row => row.topic === r.topic);
    const diff = old && old.status !== 'unknown' && r.status !== 'unknown' && (old.code !== r.code || old.fact !== r.fact) ?
      t('Előtte · ', 'Before · ') + old.fact + '\n' + t('Most · ', 'Now · ') : '';
    return { name: icons[r.status] + '  ' + label(r.topic), value: diff + r.fact + '\n→ ' + r.next };
  });
  const source = state.source === 'Gemini' ? t('Gemini felismerés', 'Gemini routing') :
    state.source === 'local' ? t('Helyi felismerés', 'Local matching') : t('Kézi választás', 'Manual selection');
  if (rows.length) {
    const buttons = [
      { type: 2, style: ButtonStyle.Primary, custom_id: id + 'retest', label: t('Újratesztelés', 'Retest'), emoji: { name: '🔄' } },
      { type: 2, style: ButtonStyle.Secondary, custom_id: id + 'report', label: t('Jelentés másoláshoz', 'Copyable report'), emoji: { name: '📋' } }
    ];
    const url = dashboardUrl(i.guildId);
    if ((member.id === i.guild.ownerId || member.permissions?.has(P.ManageGuild)) && url.startsWith('https://')) {
      buttons.push({ type: 2, style: ButtonStyle.Link, url, label: t('Beállítások', 'Settings'), emoji: { name: '⚙️' } });
    }
    components.push({ type: 1, components: buttons });
  }
  return { embeds: [{ title: '🔎  NEXA  ·  ' + t('Diagnózis', 'Diagnostics'), description: summary,
    color: failures ? 0xf27756 : uncertain || !rows.length ? 0x7166ee : 0x23b589, fields,
    footer: { text: source + t('  •  Csak te látod  •  12 perces panel', '  •  Private  •  12-minute panel') },
    timestamp: new Date().toISOString() }], components };
}

async function run(ctx) {
  const { i, t, session, action, start, generate } = ctx;
  let state = session.state;
  if (start) state = await route((i.options.getString('hiba') || '').trim().slice(0, 400), generate);
  else if (action === 'select' && valid(i.values) && i.values.length) state = { topics: [...new Set(i.values)], source: 'manual' };
  else if (!state?.topics?.length || !['retest', 'report'].includes(action)) throw new Error('Invalid diagnostic selection');
  const rows = await inspect(ctx, state.topics, state.target);
  if (action === 'report') {
    // Omit personal XP totals, room identifiers, the original question and any names.
    const lines = rows.map(r => {
      const [,hu,en] = topics[r.topic];
      const hidden = { progress:t('Még gyűlik az XP.', 'Level in progress.'), pending:t('Kiosztásra váró jutalom.', 'Reward pending.'),
        ready:t('Nincs hiányzó jutalom.', 'No missing reward.') };
      const detail = (r.topic === 'rewards' && hidden[r.code]) || r.fact.replaceAll('**', '');
      return icons[r.status] + ' ' + t(hu,en) + ' · ' + detail;
    });
    return { embeds: [{ title: '📋  ' + t('Friss ellenőrzés', 'Fresh check'), color: 0x7166ee,
      description: t('Másold egy privát ticketbe, ha segítséget kérsz. Nem küldtem el senkinek.',
        'Copy this to a private ticket if needed. No one else received it.') +
        '\n```\nNEXA · ' + new Date().toISOString() + '\n' + lines.join('\n') + '\n```' }] };
  }
  const payload = render(ctx, state, rows, action === 'retest' ? session.previous : []);
  session.state = state;
  session.previous = rows.map(({ topic, code, status, fact }) => ({ topic, code, status, fact }));
  return payload;
}

module.exports = { run, route, localTopics };
