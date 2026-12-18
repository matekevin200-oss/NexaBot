const { channelKind, channelLimits, channelSettings } = require('./xp-rules');

function channelXpFields(guild, config, en, escapeHtml, orderedChannelSections) {
  const t = (hu, english) => en ? english : hu;
  const sections = orderedChannelSections(guild, channelKind);
  const options = sections.map((section) => {
    const items = section.channels.map((channel) => {
      const voice = channelKind(channel) === 'voice';
      const label = (voice ? t('Hang · ', 'Voice · ') : '# ') + channel.name;
      return `<option value="${escapeHtml(channel.id)}" data-kind="${channelKind(channel)}"${channel.id === guild.afkChannelId ? ' data-afk' : ''}>${escapeHtml(label)}</option>`;
    }).join('');
    return section.category ? `<optgroup label="${escapeHtml(section.name)}">${items}</optgroup>` : items;
  }).join('');
  const fields = {
    messageAmount: t('XP / üzenet', 'XP / message'),
    reactionAmount: t('XP / kapott reakció', 'XP / reaction received'),
    voiceAmount: t('XP / időszak', 'Voice XP / interval'),
    voiceMinutes: t('Időszak (perc)', 'Interval (min)'),
    streamBonus: t('Megosztás (+XP)', 'Sharing (+XP)')
  };
  const inputs = Object.entries(fields).map(([field, label]) => {
    const [min, max] = channelLimits[field];
    return `<label>${label}<input type="number" inputmode="numeric" min="${min}" max="${max}" data-rate="${field}"></label>`;
  }).join('');
  return `<div id="channel-xp" data-channel-xp>
    <h3>${t('XP csatornánként', 'XP by channel')}</h3>
    <p class="help">${t('Válassz csatornát, majd add meg az eltérő jutalmakat. Az üres mező a fenti értéket használja. A 0 XP kikapcsolja az adott jutalmat. A szálak a szülőcsatorna beállításait követik.',
      'Choose a channel and enter its custom rewards. Leave a field blank to use the default above. Set an amount to 0 to disable that reward. Threads follow their parent channel.')}</p>
    <p class="help">${t('Csak a fent bekapcsolt tevékenységekért jár XP. A várakozási idő az egész szerverre érvényes.',
      'Only sources enabled above earn XP. Cooldowns apply across the server.')}</p>
    <input type="hidden" name="community_channelXp" value="${escapeHtml(JSON.stringify(config.community.channelXp || {}))}">
    <div class="xp-picker">
      <select aria-label="${t('Csatorna kiválasztása','Choose a channel')}" data-xp-picker>
        <option value="">${t('Csatorna kiválasztása…','Choose a channel…')}</option>${options}
      </select>
      <button type="button" class="btn secondary" data-xp-add disabled>${t('+ Hozzáadás', '+ Add channel')}</button>
    </div>
    <p class="help" data-xp-empty>${t('Minden csatorna a szerver alapértékeit használja.', 'All channels use the server defaults.')}</p>
    <div data-xp-list></div>
    <template>
      <div class="xp-source" data-xp-row>
        <div class="xp-row-title"><strong></strong><div>
          <button type="button" class="btn secondary small" data-xp-zero>${t('XP kikapcsolása','Disable XP')}</button>
          <button type="button" class="btn secondary small" data-xp-remove>${t('Alapértékek','Reset')}</button>
        </div></div>
        <div class="xp-inputs">${inputs}</div>
        <output aria-live="polite"></output>
      </div>
    </template>
  </div>`;
}

// Embedded in the dashboard script. Keep the hidden JSON in sync with the
// settings form so validation, drafts and partial saves all use the same data.
function wireChannelXp(form) {
  const root = form.querySelector('[data-channel-xp]');
  if (!root) return;
  const hu = document.documentElement.lang === 'hu';
  const t = (huText, enText) => hu ? huText : enText;
  const picker = root.querySelector('[data-xp-picker]');
  const add = root.querySelector('[data-xp-add]');
  const list = root.querySelector('[data-xp-list]');
  const saved = form.elements.community_channelXp;
  const choices = new Map(Array.from(picker.options).map((option) => [option.value, option]));
  const defaults = (key) => form.elements.namedItem('community_' + key);
  const toggle = () => { add.disabled = !picker.value || picker.selectedOptions[0].disabled; };
  function refresh() {
    const settings = {};
    for (const row of list.children) {
      const id = row.dataset.id;
      const values = {};
      const min = defaults('xpMin').value, max = defaults('xpMax').value;
      for (const input of row.querySelectorAll('input')) {
        const key = input.dataset.rate;
        input.placeholder = key === 'messageAmount' ? (min === max ? min : min + '–' + max) : defaults(key).value;
        if (input.value !== '') values[key] = input.valueAsNumber;
      }
      settings[id] = values;
      const lines = [];
      const ai = form.elements.channel_ai?.value === id;
      const voice = choices.get(id).dataset.kind === 'voice';
      const afk = choices.get(id).hasAttribute('data-afk');
      const amount = (key) => values[key] ?? defaults(key).valueAsNumber;
      const messages = !ai && defaults('messages').checked;
      const reactions = !ai && defaults('reactions').checked;
      if (messages) lines.push((values.messageAmount ?? row.querySelector('[data-rate=messageAmount]').placeholder) + t(' XP / üzenet', ' XP / message'));
      if (reactions) lines.push(amount('reactionAmount') + t(' XP / reakció', ' XP / reaction'));
      if (ai) lines.push(t('Az AI-csatornában nincs szöveges XP.', 'No text XP in the AI channel.'));
      if (voice && afk) lines.push(t('Az AFK-csatornában nincs hangidőért járó XP.', 'AFK time earns no voice XP.'));
      else if (voice && defaults('voice').checked) {
        const periods = Math.floor(60 / amount('voiceMinutes'));
        if (Number.isFinite(periods)) {
          lines.push(t('60 perc alatt ', 'In 60 minutes ') + periods * amount('voiceAmount') + ' XP');
          if (amount('streamBonus')) lines.push(t('megosztással ', 'with sharing ') + periods * (amount('voiceAmount') + amount('streamBonus')) + ' XP');
        }
      } else if (voice) lines.push(t('A hangcsatornás XP fent ki van kapcsolva.', 'Voice XP is disabled above.'));
      if (!messages && values.messageAmount > 0 && !ai) lines.push(t('Az üzenetekért járó XP ki van kapcsolva.', 'Message XP is disabled.'));
      if (!reactions && values.reactionAmount > 0 && !ai) lines.push(t('A reakciókért járó XP ki van kapcsolva.', 'Reaction XP is disabled.'));
      row.querySelector('output').textContent = !form.elements.module_levels?.checked ? t('A szintrendszer ki van kapcsolva.', 'Levels are disabled.') :
        lines.join(' · ') || t('Nincs aktív XP-forrás.', 'No active XP sources.');
    }
    root.querySelector('[data-xp-empty]').hidden = list.children.length > 0;
    saved.value = JSON.stringify(settings);
    toggle();
  }
  function changed() {
    refresh();
    saved.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function append(id, values) {
    const option = choices.get(id);
    if (!id || !option || option.disabled) return;
    const row = root.querySelector('template').content.firstElementChild.cloneNode(true);
    row.dataset.id = id;
    row.querySelector('strong').textContent = option.textContent;
    for (const input of row.querySelectorAll('input')) {
      const key = input.dataset.rate;
      if (option.dataset.kind !== 'voice' && key !== 'messageAmount' && key !== 'reactionAmount') input.parentElement.remove();
      else input.value = values[key] ?? '';
    }
    row.querySelector('[data-xp-remove]').addEventListener('click', () => {
      row.remove();
      option.disabled = false;
      changed();
      picker.focus();
    });
    row.querySelector('[data-xp-zero]').addEventListener('click', () => {
      for (const input of row.querySelectorAll('input')) input.value = input.min === '0' ? '0' : '';
      changed();
    });
    option.disabled = true;
    list.append(row);
    return row;
  }
  for (const [id, values] of Object.entries(JSON.parse(saved.value))) append(id, values);
  picker.addEventListener('change', toggle);
  add.addEventListener('click', () => {
    const row = append(picker.value, {});
    picker.value = '';
    changed();
    row?.querySelector('input').focus();
  });
  for (const element of [list, form.querySelector('[data-xp-sources]'), form.elements.module_levels, form.elements.channel_ai]) {
    element?.addEventListener('input', refresh);
  }
  refresh();
}

function channelXpFromForm(form, guild, current) {
  const value = form.get('community_channelXp');
  if (value === null) return current;
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new Error('Érvénytelen csatornabeállítás.'); }
  return channelSettings(parsed, guild);
}

module.exports = { channelXpFields, wireChannelXp, channelXpFromForm };
