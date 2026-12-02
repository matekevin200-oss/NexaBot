const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  ModalBuilder, PermissionFlagsBits, SlashCommandBuilder, TextInputBuilder,
  TextInputStyle, UserSelectMenuBuilder
} = require('discord.js');
const { dbQuery } = require('./config');

const timers = new Map();
const creating = new Set();
let botClient = null;
const TABLES = `
CREATE TABLE IF NOT EXISTS nexabot_voice_room_settings (
  guild_id TEXT PRIMARY KEY, creator_role_id TEXT NOT NULL, category_id TEXT NOT NULL,
  panel_channel_id TEXT NOT NULL, panel_message_id TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexabot_voice_rooms (
  guild_id TEXT NOT NULL, owner_id TEXT NOT NULL, channel_id TEXT, channel_name TEXT NOT NULL,
  allowed_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb, delete_after TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(guild_id, owner_id), UNIQUE(channel_id)
);
`;
let schemaPromise;
async function ensureSchema() {
  if (!schemaPromise) schemaPromise = (async () => {
    const statements = TABLES.split(';').map((statement) => statement.trim()).filter(Boolean);
    if (!await dbQuery(statements[0]) || !await dbQuery(statements[1])) throw new Error('A személyes hangszobákhoz tartós adatbázis-kapcsolat szükséges.');
    return true;
  })().catch((error) => { schemaPromise = null; throw error; });
  return schemaPromise;
}
const id = (value) => String(value || '').replace(/[^0-9]/g, '');
const cleanName = (value) => String(value || '').trim().replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').slice(0, 95) || 'Saját hangszoba';
const isManager = (interaction) => interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || interaction.guild?.ownerId === interaction.user?.id;
function expireReply(interaction) {
  const timer = setTimeout(() => interaction.deleteReply().catch(() => null), 60_000);
  timer.unref?.();
}
async function ephemeral(interaction, content) {
  const result = await interaction.reply({ content, ephemeral: true });
  expireReply(interaction);
  return result;
}
async function transientReply(interaction, payload) {
  const result = await interaction.reply({ ...payload, ephemeral: true });
  expireReply(interaction);
  return result;
}
async function transientUpdate(interaction, payload) {
  const result = await interaction.update(payload);
  expireReply(interaction);
  return result;
}
async function transientEditReply(interaction, content) {
  const result = await interaction.editReply(content);
  expireReply(interaction);
  return result;
}

function buildCommands() {
  return [new SlashCommandBuilder()
    .setName('hangszoba').setDescription('Személyes hangszobák beállítása')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName('beallitas').setDescription('Rang, kategória és panel beállítása')
      .addRoleOption((o) => o.setName('rang').setDescription('A szobát létrehozható rang').setRequired(true))
      .addChannelOption((o) => o.setName('kategoria').setDescription('A szobák kategóriája').addChannelTypes(ChannelType.GuildCategory).setRequired(true))
      .addChannelOption((o) => o.setName('panel').setDescription('Szöveges csatorna a panelhez').addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((s) => s.setName('panel').setDescription('A személyes hangszoba-panel újraküldése')
      .addChannelOption((o) => o.setName('csatorna').setDescription('Panel szöveges csatornája').addChannelTypes(ChannelType.GuildText).setRequired(false)))
  ];
}

function panelPayload() {
  const embed = new EmbedBuilder().setColor(0x5965f2).setTitle('🎙️ Személyes hangszoba')
    .setDescription('Hozd létre vagy nyisd meg a saját hangszobádat. A nevedet és a belépésre jogosult tagokat a NEXA elmenti, így a következő alkalommal is visszaállítja a beállításaidat.\n\n**A szoba 10 perc üresjárat után törlődik.**');
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('voice_room:create').setLabel('Saját szoba létrehozása / megnyitása').setEmoji('🎙️').setStyle(ButtonStyle.Primary));
  return { embeds: [embed], components: [row] };
}

async function configureGuild(guild, { roleId, categoryId, panelChannelId }) {
  await ensureSchema();
  const role = guild.roles.cache.get(id(roleId));
  const category = guild.channels.cache.get(id(categoryId));
  const panelChannel = guild.channels.cache.get(id(panelChannelId));
  const botMember = guild.members.me || await guild.members.fetchMe();
  if (!role || role.id === guild.id || role.managed) throw new Error('Válassz egy érvényes, nem kezelt létrehozó rangot.');
  if (role.position >= botMember.roles.highest.position) throw new Error('A létrehozó rang legyen a NEXA rangja alatt.');
  if (category?.type !== ChannelType.GuildCategory) throw new Error('Válassz egy létező Discord-kategóriát.');
  if (!panelChannel?.isTextBased?.() || panelChannel.isThread?.()) throw new Error('Válassz egy normál szöveges csatornát a panelnek.');
  const previous = await dbQuery('SELECT panel_channel_id,panel_message_id FROM nexabot_voice_room_settings WHERE guild_id=$1', [guild.id]);
  const old = previous?.rows?.[0];
  const message = await panelChannel.send(panelPayload());
  try {
    const saved = await dbQuery(`INSERT INTO nexabot_voice_room_settings(guild_id,creator_role_id,category_id,panel_channel_id,panel_message_id)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(guild_id) DO UPDATE SET creator_role_id=EXCLUDED.creator_role_id,
      category_id=EXCLUDED.category_id,panel_channel_id=EXCLUDED.panel_channel_id,panel_message_id=EXCLUDED.panel_message_id,updated_at=NOW() RETURNING guild_id`,
      [guild.id, role.id, category.id, panelChannel.id, message.id]);
    if (!saved?.rows?.length) throw new Error('A beállítások adatbázisba mentése nem sikerült.');
  } catch (error) {
    await message.delete().catch(() => null);
    throw error;
  }
  if (old?.panel_message_id) {
    const oldChannel = guild.channels.cache.get(old.panel_channel_id) || await guild.channels.fetch(old.panel_channel_id).catch(() => null);
    if (oldChannel?.isTextBased?.()) {
      const oldMessage = await oldChannel.messages.fetch(old.panel_message_id).catch(() => null);
      if (oldMessage?.author?.id === botMember.id && oldMessage.id !== message.id) await oldMessage.delete().catch(() => null);
    }
  }
  return { role, category, panelChannel, message };
}

async function setup(interaction) {
  if (!isManager(interaction)) return ephemeral(interaction, 'Ezt a beállítást a szerver kezelői használhatják.');
  await interaction.deferReply({ ephemeral: true });
  const configured = await configureGuild(interaction.guild, {
    roleId: interaction.options.getRole('rang')?.id,
    categoryId: interaction.options.getChannel('kategoria')?.id,
    panelChannelId: interaction.options.getChannel('panel')?.id
  });
  return transientEditReply(interaction, `A hangszoba-panel elkészült itt: ${configured.panelChannel}. Létrehozó rang: **${configured.role.name}**; kategória: **${configured.category.name}**.`);
}

async function route(client, request, response, url, session, helpers, userCanManageGuild) {
  const match = url.pathname.match(/^\/dashboard\/guild\/(\d{16,22})\/voice-rooms$/);
  if (!match) return false;
  const guild = client.guilds.cache.get(match[1]);
  const oauthGuild = session.guilds?.find((item) => item.id === match[1]) || (guild ? { id: guild.id, name: guild.name, owner: false, permissions: '0' } : null);
  if (!guild || !(await userCanManageGuild(session, oauthGuild, guild))) {
    helpers.sendHtml(response, 403, helpers.errorPage('Nincs hozzáférésed', 'Ehhez a szerverhez nincs kezelői jogosultságod.', session));
    return true;
  }
  const t = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const channelSelect = (name, label, channels, selected, emptyLabel) => `<div><label for="${name}">${label}</label><select id="${name}" name="${name}" required><option value="">${emptyLabel}</option>${channels.map((channel) => `<option value="${t(channel.id)}"${channel.id === selected ? ' selected' : ''}>${t(channel.name)}</option>`).join('')}</select></div>`;
  const page = (settings, saved = false, error = '', rooms = []) => {
    const textChannels = [...guild.channels.cache.values()].filter((channel) => channel.type === ChannelType.GuildText).sort((a,b) => a.rawPosition - b.rawPosition);
    const categories = [...guild.channels.cache.values()].filter((channel) => channel.type === ChannelType.GuildCategory).sort((a,b) => a.rawPosition - b.rawPosition);
    const roles = [...guild.roles.cache.values()].filter((role) => role.id !== guild.id && !role.managed).sort((a,b) => b.position - a.position);
    const roleOptions = `<div><label for="creator_role_id">Létrehozáshoz szükséges rang</label><select id="creator_role_id" name="creator_role_id" required><option value="">Válassz rangot</option>${roles.map((role) => `<option value="${t(role.id)}"${role.id === settings?.creator_role_id ? ' selected' : ''}>${t(role.name)}</option>`).join('')}</select><div class="help">Csak az ezzel a ranggal rendelkező tagok tudják megnyitni a szobakészítő panelt.</div></div>`;
    const status = settings ? `<div class="ticket-status-grid"><div><strong>Állapot</strong><span>🟢 Beállítva</span></div><div><strong>Panel</strong><span>${t(guild.channels.cache.get(settings.panel_channel_id)?.name || 'Nincs meg')}</span></div><div><strong>Kategória</strong><span>${t(guild.channels.cache.get(settings.category_id)?.name || 'Nincs meg')}</span></div><div><strong>Létrehozó rang</strong><span>${t(guild.roles.cache.get(settings.creator_role_id)?.name || 'Nincs meg')}</span></div></div>` : '<div class="notice warn">Még nincs beállítva. Válaszd ki a rangot, a kategóriát és a panel helyét, majd mentsd el.</div>';
    const roomRows = rooms.map((room) => {
      const channel = guild.channels.cache.get(room.channel_id);
      const owner = guild.members.cache.get(room.owner_id);
      const name = channel?.name || room.channel_name || 'Ismeretlen szoba';
      const ownerName = owner?.displayName || owner?.user?.tag || room.owner_id;
      const occupants = channel?.members?.size ?? 0;
      const accessCount = Array.isArray(room.allowed_user_ids) ? room.allowed_user_ids.length : 0;
      return `<tr><td><strong>${t(name)}</strong><div class="help">${channel ? `<a href="https://discord.com/channels/${guild.id}/${channel.id}" target="_blank" rel="noopener">Csatorna megnyitása</a>` : 'Csatorna nincs a gyorsítótárban'} · ${occupants} bent</div></td><td>${t(ownerName)}<div class="help">ID: ${t(room.owner_id)}</div></td><td>${accessCount} engedélyezett tag</td><td><form method="post" action="/dashboard/guild/${guild.id}/voice-rooms" onsubmit="return confirm('Biztosan törlöd ezt a hangszobát? A tulajdonos mentett neve és belépési listája megmarad.')"><input type="hidden" name="csrf" value="${t(session.csrf)}"><input type="hidden" name="action" value="delete_room"><input type="hidden" name="owner_id" value="${t(room.owner_id)}"><button class="btn secondary" type="submit">🗑️ Törlés</button></form></td></tr>`;
    }).join('');
    const roomSection = `<section class="card section"><h2>Aktív személyes szobák <span class="muted">(${rooms.length})</span></h2><p class="muted">A szervert kezelő felhasználók innen bármelyik aktív szobát törölhetik. A törlés után a tulajdonos elmentett neve és belépési listája megmarad.</p>${rooms.length ? `<div style="overflow-x:auto"><table class="data-table"><thead><tr><th>Szoba</th><th>Tulajdonos</th><th>Belépési lista</th><th>Művelet</th></tr></thead><tbody>${roomRows}</tbody></table></div>` : '<div class="notice">Jelenleg nincs aktív személyes hangszoba.</div>'}</section>`;
    const content = `<div class="page-head"><div><div class="section-kicker">NEXA • SZERVERMODUL</div><h1>🎙️ Személyes hangszobák</h1><p class="muted">A panel helyét, a létrehozó rangot és a szobák kategóriáját itt állíthatod be.</p></div><a class="btn secondary" href="/dashboard/guild/${guild.id}">← Szerverbeállítások</a></div>${saved ? '<div class="notice">✅ Beállítások mentve, a panel kiküldve.</div>' : ''}${error ? `<div class="notice error">${t(error)}</div>` : ''}${status}<section class="card section"><h2>Panel és jogosultságok</h2><form method="post" action="/dashboard/guild/${guild.id}/voice-rooms"><input type="hidden" name="csrf" value="${t(session.csrf)}"><div class="field-grid">${roleOptions}${channelSelect('category_id','Személyes szobák kategóriája',categories,settings?.category_id,'Válassz kategóriát')}${channelSelect('panel_channel_id','Panel szöveges csatornája',textChannels,settings?.panel_channel_id,'Válassz csatornát')}</div><div class="notice" style="margin-top:16px">A szoba tulajdonosa Discordon tudja módosítani a szobanevet és a belépési listát. Ezek a beállítások mentve maradnak; az üres szoba 10 perc után törlődik.</div><button class="btn green" type="submit">✓ Mentés és panel kiküldése</button></form></section>${roomSection}`;
    return helpers.layout('Személyes hangszobák • ' + guild.name, content, session, require('./config').getGuildConfig(guild.id).branding);
  };
  try {
    await ensureSchema();
    const current = await dbQuery('SELECT * FROM nexabot_voice_room_settings WHERE guild_id=$1', [guild.id]);
    const settings = current?.rows?.[0] || null;
    if (request.method === 'GET') {
      const active = await dbQuery('SELECT * FROM nexabot_voice_rooms WHERE guild_id=$1 AND channel_id IS NOT NULL ORDER BY updated_at DESC', [guild.id]);
      helpers.sendHtml(response, 200, page(settings, url.searchParams.get('saved') === '1', '', active?.rows || []));
      return true;
    }
    if (request.method !== 'POST') {
      helpers.sendHtml(response, 405, helpers.errorPage('Nem támogatott művelet', 'Használd az oldal űrlapját.', session));
      return true;
    }
    const form = await helpers.readBody(request);
    if (form.get('csrf') !== session.csrf) {
      helpers.sendHtml(response, 403, helpers.errorPage('Lejárt munkamenet', 'Frissítsd az oldalt.', session));
      return true;
    }
    if (form.get('action') === 'delete_room') {
      const ownerId = id(form.get('owner_id'));
      const savedRoom = await roomRow(guild.id, ownerId);
      if (!savedRoom?.channel_id) {
        helpers.redirect(response, `/dashboard/guild/${guild.id}/voice-rooms`, null, 303);
        return true;
      }
      const channel = guild.channels.cache.get(savedRoom.channel_id) || await guild.channels.fetch(savedRoom.channel_id).catch(() => null);
      cancelTimer(savedRoom.channel_id);
      if (channel) await channel.delete('A szerver kezelője törölte a személyes hangszobát');
      await dbQuery('UPDATE nexabot_voice_rooms SET channel_id=NULL,delete_after=NULL,updated_at=NOW() WHERE guild_id=$1 AND owner_id=$2', [guild.id, ownerId]);
      helpers.redirect(response, `/dashboard/guild/${guild.id}/voice-rooms`, null, 303);
      return true;
    }
    await configureGuild(guild, { roleId: form.get('creator_role_id'), categoryId: form.get('category_id'), panelChannelId: form.get('panel_channel_id') });
    helpers.redirect(response, `/dashboard/guild/${guild.id}/voice-rooms?saved=1`, null, 303);
    return true;
  } catch (error) {
    console.error('Webes hangszoba-beállítási hiba:', error);
    const current = await dbQuery('SELECT * FROM nexabot_voice_room_settings WHERE guild_id=$1', [guild.id]).catch(() => null);
    const active = await dbQuery('SELECT * FROM nexabot_voice_rooms WHERE guild_id=$1 AND channel_id IS NOT NULL ORDER BY updated_at DESC', [guild.id]).catch(() => null);
    helpers.sendHtml(response, 400, page(current?.rows?.[0] || null, false, error.message || 'A mentés nem sikerült.', active?.rows || []));
    return true;
  }
}

async function repost(interaction) {
  if (!isManager(interaction)) return ephemeral(interaction, 'Ezt a panelt a szerver kezelői küldhetik ki.');
  await interaction.deferReply({ ephemeral: true });
  await ensureSchema();
  const saved = await dbQuery('SELECT * FROM nexabot_voice_room_settings WHERE guild_id=$1', [interaction.guildId]);
  if (!saved?.rows?.length) return transientEditReply(interaction, 'Előbb állítsd be a rendszert: `/hangszoba beallitas`.');
  const target = interaction.options.getChannel('csatorna') || interaction.guild.channels.cache.get(saved.rows[0].panel_channel_id);
  if (!target?.isTextBased?.()) return transientEditReply(interaction, 'A panelcsatorna nem található. Add meg a `csatorna` opciót.');
  const message = await target.send(panelPayload());
  await dbQuery('UPDATE nexabot_voice_room_settings SET panel_channel_id=$2,panel_message_id=$3,updated_at=NOW() WHERE guild_id=$1', [interaction.guildId, target.id, message.id]);
  return transientEditReply(interaction, `A panel újra kint van itt: ${target}.`);
}

async function handleCommand(interaction) {
  if (!interaction.inGuild()) return ephemeral(interaction, 'Ez a funkció Discord-szerveren használható.');
  try { return interaction.options.getSubcommand() === 'beallitas' ? await setup(interaction) : await repost(interaction); }
  catch (error) { console.error('Hangszoba beállítási hiba:', error); if (interaction.deferred || interaction.replied) return transientEditReply(interaction, 'Nem sikerült beállítani a hangszobákat. Ellenőrizd a bot jogosultságait és az adatbázis-kapcsolatot.'); return ephemeral(interaction, 'Nem sikerült beállítani a hangszobákat.'); }
}

async function roomRow(guildId, ownerId) {
  const result = await dbQuery('SELECT * FROM nexabot_voice_rooms WHERE guild_id=$1 AND owner_id=$2', [guildId, ownerId]);
  return result?.rows?.[0] || null;
}
function cancelTimer(channelId) { const timer = timers.get(channelId); if (timer) clearTimeout(timer); timers.delete(channelId); }

async function applyPermissions(channel, ownerId, users) {
  const overwrites = [
    { id: channel.guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Connect] },
    { id: ownerId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] }
  ];
  for (const userId of users) if (userId !== ownerId && channel.guild.members.cache.has(userId)) overwrites.push({ id: userId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] });
  await channel.permissionOverwrites.set(overwrites, 'NEXA személyes hangszoba hozzáférési listája');
}

function controls(room) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('voice_room:rename').setLabel('Név módosítása').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('voice_room:access').setLabel('Belépők beállítása').setEmoji('👥').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('voice_room:delete').setLabel('Saját szoba törlése').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
  );
  const count = Array.isArray(room.allowed_user_ids) ? room.allowed_user_ids.length : 0;
  return { content: `**Saját hangszobád:** <#${room.channel_id}>\nMentett belépési engedély: **${count} tag**.`, components: [row], ephemeral: true };
}

async function openRoom(interaction, requestedName) {
  await ensureSchema();
  const settingsResult = await dbQuery('SELECT * FROM nexabot_voice_room_settings WHERE guild_id=$1', [interaction.guildId]);
  const settings = settingsResult?.rows?.[0];
  if (!settings) return ephemeral(interaction, 'Ezen a szerveren még nincs beállítva személyes hangszoba-panel.');
  const member = interaction.member;
  if (!member?.roles?.cache?.has(settings.creator_role_id)) return ephemeral(interaction, 'A saját hangszoba létrehozásához nincs meg a szükséges rangod.');
  if (creating.has(`${interaction.guildId}:${interaction.user.id}`)) return ephemeral(interaction, 'A szobád létrehozása már folyamatban van.');
  creating.add(`${interaction.guildId}:${interaction.user.id}`);
  try {
    const category = interaction.guild.channels.cache.get(settings.category_id) || await interaction.guild.channels.fetch(settings.category_id).catch(() => null);
    if (!category || category.type !== ChannelType.GuildCategory) return ephemeral(interaction, 'A beállított hangcsatorna-kategória nem található. Kérd meg a szerver kezelőjét a beállítás javítására.');
    const botMember = interaction.guild.members.me || await interaction.guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionFlagsBits.ManageChannels)) return ephemeral(interaction, 'A botnak `Csatornák kezelése` jogosultság szükséges.');
    if (member.voice?.channelId && !botMember.permissions.has(PermissionFlagsBits.MoveMembers)) return ephemeral(interaction, 'A botnak `Tagok áthelyezése` jogosultság is kell, mert a jelenlegi hangcsatornádból kell áthelyeznie.');
    let room = await roomRow(interaction.guildId, interaction.user.id);
    const name = cleanName(requestedName || room?.channel_name || `${interaction.user.username} szobája`);
    let channel = room?.channel_id ? (interaction.guild.channels.cache.get(room.channel_id) || await interaction.guild.channels.fetch(room.channel_id).catch(() => null)) : null;
    if (channel?.type !== ChannelType.GuildVoice) channel = null;
    const allowed = Array.isArray(room?.allowed_user_ids) ? room.allowed_user_ids : [];
    if (channel) {
      cancelTimer(channel.id);
      await channel.setName(name, 'A tulajdonos újra megnyitotta a személyes hangszobáját');
      await channel.setParent(category, { lockPermissions: false }).catch(() => null);
      await applyPermissions(channel, interaction.user.id, allowed);
      await dbQuery('UPDATE nexabot_voice_rooms SET channel_name=$3,delete_after=NULL,updated_at=NOW() WHERE guild_id=$1 AND owner_id=$2', [interaction.guildId, interaction.user.id, name]);
    } else {
      const permissions = [
        { id: interaction.guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Connect] },
        { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
        ...allowed.filter((userId) => interaction.guild.members.cache.has(userId) && userId !== interaction.user.id).map((userId) => ({ id: userId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] }))
      ];
      channel = await interaction.guild.channels.create({ name, type: ChannelType.GuildVoice, parent: category.id, permissionOverwrites: permissions, reason: `NEXA személyes hangszoba: ${interaction.user.tag}` });
      const stored = await dbQuery(`INSERT INTO nexabot_voice_rooms(guild_id,owner_id,channel_id,channel_name,allowed_user_ids,delete_after)
        VALUES($1,$2,$3,$4,$5::jsonb,NULL) ON CONFLICT(guild_id,owner_id) DO UPDATE SET channel_id=EXCLUDED.channel_id,channel_name=EXCLUDED.channel_name,delete_after=NULL,updated_at=NOW()
        RETURNING *`, [interaction.guildId, interaction.user.id, channel.id, name, JSON.stringify(allowed)]);
      room = stored?.rows?.[0] || { channel_id: channel.id, channel_name: name, allowed_user_ids: allowed };
    }
    if (member.voice?.channelId) await member.voice.setChannel(channel, 'NEXA személyes hangszoba megnyitása').catch(() => null);
    if (!channel.members.size) await scheduleDeletion({ guild_id: interaction.guildId, owner_id: interaction.user.id, channel_id: channel.id });
    const payload = controls({ ...room, channel_id: channel.id, allowed_user_ids: allowed });
    return transientReply(interaction, payload);
  } finally { creating.delete(`${interaction.guildId}:${interaction.user.id}`); }
}

async function authorizeOwner(interaction) {
  const room = await roomRow(interaction.guildId, interaction.user.id);
  if (!room?.channel_id) { await ephemeral(interaction, 'Még nincs saját aktív szobád. Használd a panel gombját a létrehozáshoz.'); return null; }
  const channel = interaction.guild.channels.cache.get(room.channel_id) || await interaction.guild.channels.fetch(room.channel_id).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildVoice) { await dbQuery('UPDATE nexabot_voice_rooms SET channel_id=NULL,delete_after=NULL WHERE guild_id=$1 AND owner_id=$2', [interaction.guildId, interaction.user.id]); await ephemeral(interaction, 'A szobád már nem létezik. Nyisd meg újra a panelről, a mentett beállításaid megmaradnak.'); return null; }
  return { room, channel };
}

async function handleComponent(interaction) {
  const customId = String(interaction.customId || '');
  if (!interaction.inGuild()) return ephemeral(interaction, 'Ez a funkció csak szerveren használható.');
  if (customId === 'voice_room:create') {
    const modal = new ModalBuilder().setCustomId('voice_room:name').setTitle('Saját hangszoba');
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('room_name').setLabel('Hangcsatorna neve').setStyle(TextInputStyle.Short).setMaxLength(95).setRequired(false).setPlaceholder('Üresen hagyva a korábbi név marad')));
    return interaction.showModal(modal);
  }
  if (customId === 'voice_room:name') return openRoom(interaction, interaction.fields.getTextInputValue('room_name'));
  if (customId === 'voice_room:rename') {
    const found = await authorizeOwner(interaction); if (!found) return;
    const modal = new ModalBuilder().setCustomId('voice_room:rename_submit').setTitle('Hangszoba átnevezése');
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('room_name').setLabel('Új csatornanév').setStyle(TextInputStyle.Short).setMaxLength(95).setRequired(true).setValue(found.room.channel_name)));
    return interaction.showModal(modal);
  }
  if (customId === 'voice_room:rename_submit') {
    const found = await authorizeOwner(interaction); if (!found) return;
    const name = cleanName(interaction.fields.getTextInputValue('room_name'));
    await found.channel.setName(name, 'A szobatulajdonos átnevezte a saját szobáját');
    await dbQuery('UPDATE nexabot_voice_rooms SET channel_name=$3,updated_at=NOW() WHERE guild_id=$1 AND owner_id=$2', [interaction.guildId, interaction.user.id, name]);
    return ephemeral(interaction, `A szoba neve mostantól **${name}**.`);
  }
  if (customId === 'voice_room:delete') {
    const found = await authorizeOwner(interaction); if (!found) return;
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('voice_room:delete_confirm').setLabel('Igen, törlöm').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('voice_room:delete_cancel').setLabel('Mégse').setStyle(ButtonStyle.Secondary)
    );
    return transientReply(interaction, { content: `Biztosan törlöd a **${found.channel.name}** hangcsatornát? A név és a belépési lista elmentve marad, később újra megnyithatod.`, components: [row] });
  }
  if (customId === 'voice_room:delete_cancel') return transientUpdate(interaction, { content: 'A törlést megszakítottad.', components: [] });
  if (customId === 'voice_room:delete_confirm') {
    const found = await authorizeOwner(interaction); if (!found) return;
    cancelTimer(found.channel.id);
    await found.channel.delete('A szobatulajdonos törölte a saját hangszobáját');
    await dbQuery('UPDATE nexabot_voice_rooms SET channel_id=NULL,delete_after=NULL,updated_at=NOW() WHERE guild_id=$1 AND owner_id=$2', [interaction.guildId, interaction.user.id]);
    return transientUpdate(interaction, { content: 'A hangszobát töröltem. A név és a belépési lista megmaradt; a panelről később újra létrehozhatod.', components: [] });
  }
  if (customId === 'voice_room:access') {
    const found = await authorizeOwner(interaction); if (!found) return;
    const select = new UserSelectMenuBuilder().setCustomId('voice_room:access_users').setPlaceholder('Válaszd ki, ki léphet be').setMinValues(0).setMaxValues(25);
    if (typeof select.setDefaultUsers === 'function' && found.room.allowed_user_ids?.length) select.setDefaultUsers(found.room.allowed_user_ids.slice(0, 25));
    return transientReply(interaction, { content: 'Válaszd ki a belépésre jogosult tagokat. A lista a mentett engedélyeket váltja fel; a tulajdonos mindig beléphet.', components: [new ActionRowBuilder().addComponents(select)] });
  }
  if (customId === 'voice_room:access_users') {
    const found = await authorizeOwner(interaction); if (!found) return;
    const allowed = [...new Set(interaction.values || [])].filter((userId) => userId !== interaction.user.id).slice(0, 25);
    await dbQuery('UPDATE nexabot_voice_rooms SET allowed_user_ids=$3::jsonb,updated_at=NOW() WHERE guild_id=$1 AND owner_id=$2', [interaction.guildId, interaction.user.id, JSON.stringify(allowed)]);
    await applyPermissions(found.channel, interaction.user.id, allowed);
    return transientUpdate(interaction, { content: allowed.length ? `Belépési engedély beállítva **${allowed.length} tagnak**.` : 'A belépési engedélylista törölve; a szobába csak te léphetsz be.', components: [] });
  }
}

async function handleVoiceState(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!guild) return;
  await ensureSchema();
  const touched = new Set([oldState.channelId, newState.channelId].filter(Boolean));
  if (!touched.size) return;
  const rows = await dbQuery('SELECT * FROM nexabot_voice_rooms WHERE guild_id=$1 AND channel_id = ANY($2::text[])', [guild.id, [...touched]]);
  for (const room of rows?.rows || []) {
    const channel = guild.channels.cache.get(room.channel_id);
    if (!channel) { await dbQuery('UPDATE nexabot_voice_rooms SET channel_id=NULL,delete_after=NULL WHERE guild_id=$1 AND owner_id=$2', [guild.id, room.owner_id]); cancelTimer(room.channel_id); continue; }
    if (channel.members.size > 0) {
      cancelTimer(channel.id);
      await dbQuery('UPDATE nexabot_voice_rooms SET delete_after=NULL WHERE guild_id=$1 AND owner_id=$2', [guild.id, room.owner_id]);
    } else await scheduleDeletion(room);
  }
}

async function scheduleDeletion(room) {
  const channelId = room.channel_id;
  if (!channelId) return;
  cancelTimer(channelId);
  const due = Date.now() + 10 * 60 * 1000;
  await dbQuery('UPDATE nexabot_voice_rooms SET delete_after=TO_TIMESTAMP($3/1000.0),updated_at=NOW() WHERE guild_id=$1 AND owner_id=$2', [room.guild_id, room.owner_id, due]);
  timers.set(channelId, setTimeout(async () => {
    timers.delete(channelId);
    try {
      const latest = await roomRow(room.guild_id, room.owner_id);
      if (!latest || latest.channel_id !== channelId || !latest.delete_after) return;
      const guild = botClient?.guilds?.cache?.get(room.guild_id);
      const channel = guild?.channels?.cache?.get(channelId) || await guild?.channels?.fetch(channelId).catch(() => null);
      if (channel?.members?.size) { await dbQuery('UPDATE nexabot_voice_rooms SET delete_after=NULL WHERE guild_id=$1 AND owner_id=$2', [room.guild_id, room.owner_id]); return; }
      if (channel) await channel.delete('NEXA: a személyes hangszoba 10 perce üres');
      await dbQuery('UPDATE nexabot_voice_rooms SET channel_id=NULL,delete_after=NULL,updated_at=NOW() WHERE guild_id=$1 AND owner_id=$2 AND channel_id=$3', [room.guild_id, room.owner_id, channelId]);
    } catch (error) { console.error('Személyes hangszoba lejárat hiba:', error); }
  }, Math.max(1000, due - Date.now())));
  timers.get(channelId)?.unref?.();
}

async function handleChannelDelete(channel) {
  if (!channel.guild) return;
  cancelTimer(channel.id);
  await ensureSchema();
  await dbQuery('UPDATE nexabot_voice_rooms SET channel_id=NULL,delete_after=NULL,updated_at=NOW() WHERE guild_id=$1 AND channel_id=$2', [channel.guild.id, channel.id]);
}

async function restore(client) {
  botClient = client;
  try {
    await ensureSchema();
    const result = await dbQuery('SELECT * FROM nexabot_voice_rooms WHERE channel_id IS NOT NULL');
    for (const room of result?.rows || []) {
      const guild = client.guilds.cache.get(room.guild_id);
      const channel = guild?.channels.cache.get(room.channel_id) || await guild?.channels?.fetch(room.channel_id).catch(() => null);
      if (!channel) { await dbQuery('UPDATE nexabot_voice_rooms SET channel_id=NULL,delete_after=NULL WHERE guild_id=$1 AND owner_id=$2', [room.guild_id, room.owner_id]); continue; }
      if (channel.members.size) { await dbQuery('UPDATE nexabot_voice_rooms SET delete_after=NULL WHERE guild_id=$1 AND owner_id=$2', [room.guild_id, room.owner_id]); continue; }
      await scheduleDeletion(room);
    }
  } catch (error) { console.error('Személyes hangszobák visszaállítása sikertelen:', error); }
}

module.exports = { buildCommands, handleCommand, handleComponent, handleVoiceState, handleChannelDelete, restore, route };
