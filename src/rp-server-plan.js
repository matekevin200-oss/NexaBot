const { ChannelType } = require('discord.js');

const { GuildText, GuildVoice } = ChannelType;

const RP_ROLES = [
  { key: 'lead', name: 'RP • Vezetőség', color: 0xb18aff, permissions: [], hoist: true },
  { key: 'moderator', name: 'RP • Moderátor', color: 0x829aff, permissions: [], hoist: true },
  { key: 'support', name: 'RP • Ügyintéző', color: 0x55b9dc, permissions: [], hoist: true },
  { key: 'police', name: 'RP • Rendőrség', color: 0x6399ef, permissions: [] },
  { key: 'ems', name: 'RP • Mentőszolgálat', color: 0xda8fac, permissions: [] },
  { key: 'fire', name: 'RP • Tűzoltóság', color: 0xec9876, permissions: [] },
  { key: 'player', name: 'RP • Játékos', color: 0xabb7d1, permissions: [] }
];

const RP_CATEGORIES = [
  {
    key: 'info', name: 'RP • Információk', access: null,
    channels: [
      {
        key: 'start', name: 'rp-kezdés', type: GuildText, readonly: true,
        topic: 'A városi szerepjáték a szabályzattal kezdődik. Belépéshez és a Játékos ranghoz a jelentkezési csatornában találod a tudnivalókat.'
      },
      {
        key: 'rules', name: 'rp-szabályzat', type: GuildText, readonly: true,
        topic: 'Tiszteld a játékosokat. Tilos az indokolatlan támadás (RDM), a szándékos indokolatlan gázolás (VDM), a külső információ felhasználása (metagaming) és más karakterének kényszerítése (powergaming). Kétes helyzetben szólj a staffnak.'
      },
      {
        key: 'news', name: 'rp-közlemények', type: GuildText, readonly: true,
        topic: 'A közösség hivatalos hírei, karbantartások, szezonkezdések és szabályzatfrissítések.'
      }
    ]
  },
  {
    key: 'community', name: 'RP • Közösség', access: null,
    channels: [
      { key: 'ooc_chat', name: 'rp-ooc-társalgó', type: GuildText, topic: 'Karakteren kívüli beszélgetés és ismerkedés. Az itt elhangzottak nem részei a városi történetnek.' },
      { key: 'media', name: 'rp-képek-és-klipek', type: GuildText, topic: 'Közösségi képek és rövid videók. Megosztás előtt takard ki mások személyes adatait.' },
      { key: 'ooc_voice', name: 'RP • OOC társalgó', type: GuildVoice }
    ]
  },
  {
    key: 'help', name: 'RP • Ügyintézés', access: null,
    channels: [
      { key: 'questions', name: 'rp-kérdések', type: GuildText, topic: 'A szerepjátékhoz és a közösséghez kapcsolódó általános kérdések. Bizalmas ügyben keresd az ügyintézőket.' },
      {
        key: 'applications', name: 'rp-jelentkezés', type: GuildText, readonly: true,
        topic: 'Játékosranghoz vagy frakciótagsághoz kérj útmutatást az RP Ügyintézőktől. A karaktered nevét és rövid hátterét készítsd elő. Jelszót és személyes adatot ne adj meg.'
      }
    ]
  },
  {
    key: 'city', name: 'RP • Városi élet', access: ['lead', 'moderator', 'support', 'player', 'police', 'ems', 'fire'],
    channels: [
      { key: 'city_chat', name: 'rp-városi-társalgó', type: GuildText, topic: 'Karakteren belüli városi jelenetek és beszélgetések.' },
      { key: 'characters', name: 'rp-karakterek', type: GuildText, topic: 'Mutasd be a karaktered nevét, történetét és célját. A szerepjátékhoz kitalált adatokat használj.' },
      { key: 'city_events', name: 'rp-városi-programok', type: GuildText, topic: 'Közös jelenetek egyeztetése, városi események és játékosprogramok.' },
      { key: 'city_voice', name: 'RP • Városi beszélgetés', type: GuildVoice }
    ]
  },
  {
    key: 'police', name: 'RP • Rendőrség', access: ['lead', 'moderator', 'police'],
    channels: [
      { key: 'police_briefing', name: 'rp-rendőrségi-eligazítás', type: GuildText, topic: 'Fiktív műszakbeosztás, városi szolgálati koordináció és frakcióhírek.' },
      { key: 'police_reports', name: 'rp-rendőrségi-jelentések', type: GuildText, topic: 'Játékon belüli ügyek és szolgálatok rövid összefoglalói.' },
      { key: 'police_voice', name: 'RP • Rendőrségi rádió', type: GuildVoice }
    ]
  },
  {
    key: 'ems', name: 'RP • Mentőszolgálat', access: ['lead', 'moderator', 'ems'],
    channels: [
      { key: 'ems_briefing', name: 'rp-mentős-eligazítás', type: GuildText, topic: 'Fiktív mentőszolgálati műszakok és szerepjátékbeli koordináció.' },
      { key: 'ems_reports', name: 'rp-mentési-jelentések', type: GuildText, topic: 'Játékbeli mentési jelenetek összefoglalói. Valós egészségügyi adat itt ne szerepeljen.' },
      { key: 'ems_voice', name: 'RP • Mentőszolgálati rádió', type: GuildVoice }
    ]
  },
  {
    key: 'fire', name: 'RP • Tűzoltóság', access: ['lead', 'moderator', 'fire'],
    channels: [
      { key: 'fire_briefing', name: 'rp-tűzoltó-eligazítás', type: GuildText, topic: 'Fiktív tűzoltósági műszakok, gyakorlatok és városi szerepjáték egyeztetése.' },
      { key: 'fire_reports', name: 'rp-vonulási-jelentések', type: GuildText, topic: 'Játékon belüli vonulások és közösségi gyakorlatok összefoglalói.' },
      { key: 'fire_voice', name: 'RP • Tűzoltósági rádió', type: GuildVoice }
    ]
  },
  {
    key: 'staff', name: 'RP • Személyzet', access: ['lead', 'moderator', 'support'],
    channels: [
      { key: 'staff_chat', name: 'rp-staff-társalgó', type: GuildText, topic: 'Belső egyeztetés a szerver működéséről és a szerepjáték szervezéséről.' },
      { key: 'staff_reviews', name: 'rp-jelentkezések-bírálata', type: GuildText, topic: 'Játékos- és frakciójelentkezések egyeztetése az arra jogosult staff körében.' },
      { key: 'staff_voice', name: 'RP • Staff egyeztető', type: GuildVoice }
    ]
  },
  {
    key: 'logs', name: 'RP • Naplózás', access: ['lead', 'moderator'],
    channels: [
      { key: 'mod_log', name: 'rp-moderációs-napló', type: GuildText, readonly: true, topic: 'A moderációs események elkülönített naplócsatornája.' },
      { key: 'server_log', name: 'rp-szervernapló', type: GuildText, readonly: true, topic: 'Szerveresemények és biztonsági naplók helye.' }
    ]
  }
];

module.exports = { RP_ROLES, RP_CATEGORIES };
