const { ChannelType, EmbedBuilder } = require('discord.js');

const GUILD_ID = '1538593417334890509';
const PUBLIC_CATEGORY_ID = '1577789124201553960';
const CHANNELS = [
  {
    key: 'ranks',
    name: '📊・ranglétra-és-feladatkörök',
    topic: 'Az AMSZ rangsora és az egyes beosztások feladatai.',
    matches: (name) => name.includes('rang')
  },
  {
    key: 'promotion',
    name: '📈・előléptetési-rend',
    topic: 'Az AMSZ fejlődési és előléptetési szempontjai.',
    matches: (name) => name.includes('elolept') || name.includes('elomenet')
  }
];

const normalize = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('hu-HU')
  .replace(/[^a-z0-9]/g, '');

function ranksEmbed() {
  const description = [
    '**Rangsor felülről lefelé**',
    '',
    '🚑 **Főigazgató** — az AMSZ teljes működéséért felel, kijelöli az irányt és felügyeli a vezetői döntéseket. A Discord-szerepkör kezelési jogokat is tartalmaz.',
    '🩺 **Főigazgató-helyettes** — a főigazgatót helyettesíti, összehangolja a napi működést és követi a vezetői feladatokat.',
    '⚕️ **Orvosigazgató** — a képzési és szakmai RP-elveket hangolja össze, segíti a mentőtisztet és a tanulók felkészítését.',
    '📡 **Mentésirányító** — fogadja és rendszerezi a riasztásokat, egységeket koordinál, és rövid, pontos rádióforgalmat tart fenn.',
    '🚨 **Mentőtiszt** — vezeti a saját egységét és a helyszíni ellátás RP-folyamatát a szerver szabályai szerint.',
    '🩹 **Mentőápoló** — a mentőtiszt irányításával részt vesz az ellátásban, és segíti az eset dokumentálását.',
    '🧰 **Mentőtechnikus** — a felszerelés és az eszközök RP-szerű előkészítését, ellenőrzését és kezelését támogatja.',
    '🚐 **Gépkocsivezető** — az egység biztonságos közlekedését, járművének készenlétét és a helyszínre jutást segíti.',
    '🎓 **Mentőszolgálati tanuló** — képzésen vesz részt; feladatot oktató vagy kijelölt szolgálati vezető felügyeletével végez.',
    '📝 **TGF-jelölt** — jelentkezése vagy felvételi folyamata elbírálás alatt áll; önálló szolgálati jogkört nem jelent.',
    '🚑 **Mentőszolgálati állomány** — közös állományi hozzáférést jelöl; önmagában nem ad vezetői jogkört.',
    '👤 **Lakosság** — a nyilvános információkhoz és ügyintézéshez kapcsolódó szerepkör.',
    '',
    '**Fontos:** a rangleírás a szolgálati feladatkört mutatja. Más frakció egységét csak megfelelő felhatalmazással lehet irányítani. A rangok kiosztását ez a tájékoztató nem végzi el.'
  ].join('\n');
  return new EmbedBuilder()
    .setColor(0x17365d)
    .setAuthor({ name: 'ALFÖLDI MENTŐSZOLGÁLAT • NEXA' })
    .setTitle('📊 Ranglétra és feladatkörök')
    .setDescription(description)
    .setFooter({ text: 'AMSZ • szolgálati tájékoztató' });
}

function promotionEmbed() {
  const description = [
    '**Az előrelépés alapelvei**',
    '',
    'Az előrelépés nem automatikus, és nem pusztán a szolgálati időn múlik. A vezetőség az adott beosztás megüresedését, a megbízhatóságot, az aktivitást, a szabályismeretet, a csapatmunkát, a dokumentáció pontosságát és a szükséges képzések teljesítését veszi figyelembe.',
    '',
    '1. **TGF-jelölt → Mentőszolgálati tanuló:** a jelentkezés elfogadása és az alapoktatás megkezdése.',
    '2. **Tanuló → beosztás szerinti állomány:** az előírt képzések és gyakorlatok sikeres teljesítése.',
    '3. **Állomány → szakmai beosztás:** igazolt felkészültség, megfelelő szolgálati magatartás és vezetői kinevezés.',
    '4. **Vezetői beosztások:** szervezeti szükséglet, bizonyított koordinációs készség és külön vezetői döntés.',
    '',
    '**Minden kinevezést a vezetőség rögzít.** A csatorna nem ad és nem vesz el rangot; az egyéni értékelés és a kinevezés a vezetőség feladata.'
  ].join('\n');
  return new EmbedBuilder()
    .setColor(0xc5a34a)
    .setAuthor({ name: 'ALFÖLDI MENTŐSZOLGÁLAT • NEXA' })
    .setTitle('📈 Fejlődés és előléptetési rend')
    .setDescription(description)
    .setFooter({ text: 'AMSZ • kinevezési tájékoztató' });
}

async function upsert(channel, marker, embed, client) {
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const old = recent?.find((message) => message.author.id === client.user.id
    && message.embeds.some((item) => item.footer?.text === marker));
  embed.setFooter({ text: marker });
  if (old) await old.edit({ embeds: [embed] });
  else await channel.send({ embeds: [embed] });
}

async function ensure(client) {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return { skipped: true, reason: 'A NEXA nincs jelen az AMSZ szerveren.' };
  await guild.channels.fetch();
  const category = guild.channels.cache.get(PUBLIC_CATEGORY_ID);
  if (!category || category.type !== ChannelType.GuildCategory) {
    return { skipped: true, reason: 'A nyilvános AMSZ-kategória nem található; nem hoztam létre másik kategóriát.' };
  }

  const results = [];
  for (const definition of CHANNELS) {
    const found = guild.channels.cache.find((channel) => channel.type === ChannelType.GuildText
      && channel.parentId === category.id
      && definition.matches(normalize(channel.name)));
    const channel = found || await guild.channels.create({
      name: definition.name,
      type: ChannelType.GuildText,
      parent: category.id,
      topic: definition.topic,
      reason: 'Hiányzó AMSZ rangtájékoztató pótlása; rangokhoz és meglévő csatornákhoz nem nyúl'
    });
    const embed = definition.key === 'ranks' ? ranksEmbed() : promotionEmbed();
    const marker = definition.key === 'ranks'
      ? 'AMSZ • Ranglétra tájékoztató'
      : 'AMSZ • Előléptetési tájékoztató';
    await upsert(channel, marker, embed, client);
    results.push({ key: definition.key, channelId: channel.id, created: !found });
  }
  return { channels: results };
}

module.exports = { ensure, GUILD_ID };
