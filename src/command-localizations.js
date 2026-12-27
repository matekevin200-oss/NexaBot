const { Locale } = require('discord.js');
const ENGLISH_LOCALES = Object.values(Locale).filter((locale) => locale !== 'hu');
const TRANSLATIONS = Object.freeze({
  idokapszula: ['time-capsule','Open your own letters or choose a time to write one.'],
  'idokapszula.mikor':['when','When should the letter open?'],
  orbit:['orbit','Explore your community expedition, vote and light the daily beacon.'],
  kozosseg:['community','Open the shared activities and games available on this server.'],
  arena: ['arena','Open the channel tournament or prepare a new knockout competition.'],
  'arena.nev': ['name','New tournament name. Leave blank for the current tournament.'],
  'arena.csapat': ['team-size','Players per team. Defaults to 1v1.'],
  'arena.letszam': ['capacity','Maximum players, in complete teams.'],
  beallitas: ['settings', 'Configure NEXA Bot on this server.'],
  'beallitas.szintek': ['levels', 'Configure XP and announcements or view the current settings and rewards.'],
  'beallitas.szintek.aktiv': ['enabled', 'Enable XP and automatic role rewards.'],
  'beallitas.szintek.minimum': ['minimum', 'Minimum XP per message.'],
  'beallitas.szintek.maximum': ['maximum', 'Maximum XP per message.'],
  'beallitas.szintek.varakozas': ['cooldown', 'Seconds between XP gains.'],
  'beallitas.szintek.ertesites': ['announce', 'Announce level-ups.'],
  'beallitas.szintek.uzenetek': ['messages', 'Award XP for messages.'],
  'beallitas.szintek.hang': ['voice', 'Award XP for time in a voice channel.'],
  'beallitas.szintek.hang-xp': ['voice-xp', 'XP per full voice interval.'],
  'beallitas.szintek.hang-perc': ['voice-minutes', 'Length of each voice interval in minutes.'],
  'beallitas.szintek.letszam': ['minimum-members', 'Minimum eligible members in the channel.'],
  'beallitas.szintek.nemitott-kizaras': ['exclude-muted', 'Exclude members whose microphone is muted.'],
  'beallitas.szintek.megosztas-xp': ['stream-xp', 'Bonus XP per interval of screen sharing. Set to 0 to disable.'],
  'beallitas.szintek.reakciok': ['reactions', 'Award XP to authors for reactions from another member.'],
  'beallitas.szintek.reakcio-xp': ['reaction-xp', 'XP for the author, once per message.'],
  'beallitas.szintek.reakcio-varakozas': ['reaction-cooldown', 'Seconds between reaction rewards for each author.'],
  'beallitas.szint-rang': ['level-role', 'Add, move or remove an automatic role reward.'],
  'beallitas.szint-rang.szint': ['level', 'Required level.'],
  'beallitas.szint-rang.rang': ['role', 'Discord role to award.'],
  'beallitas.szint-rang.torles': ['remove', 'Remove the rule and keep previously earned roles.'],
  telepites: ['rp-install', 'Install the complete Owner-approved RP base system.'],
  'dokumentum-panelek': ['document-panels', 'Install RP document panels in the existing channels.'],
  vedelem: ['security', 'Manage NEXA Bot automatic server protection.'],
  'vedelem.statusz': ['status', 'Show the current protection status.'],
  'vedelem.feloldas': ['unlock', 'Release the active raid lockdown.'],
  nexa: ['nexa', 'NEXA command center, system status and AI assistant.'],
  'nexa.diagnozis': ['diagnose', 'Check and retest a problem privately using current server conditions.'],
  'nexa.diagnozis.hiba': ['issue', 'What went wrong? Gemini may process this description. Do not include secrets.'],
  'nexa.esemeny': ['events', 'Browse upcoming events, sign up, see your waitlist position and review scheduling polls.'],
  'nexa.program': ['event', 'Plan a community event and preview a scheduling poll privately.'],
  'nexa.program.tema': ['theme', 'Describe your event idea for Gemini, for example a Minecraft build-off. No personal data.'],
  'nexa.tema': ['topic', 'Inspect or correct the ticket assistant’s server theme. Requires Manage Server.'],
  'nexa.tema.leiras': ['description', 'Short public theme. Enter auto to return to automatic detection.'],
  'nexa.tanit': ['teach', 'Save an approved answer for tickets on this server. Requires Manage Server.'],
  'nexa.tanit.kerdes': ['question', 'A frequently asked question without personal data.'],
  'nexa.tanit.valasz': ['answer', 'Public answer without personal data, mentions or links.'],
  'nexa.tanit.jovahagyom': ['approve', 'I approve sharing this answer across tickets on this server.'],
  'nexa.kerdes': ['ask', 'Ask NEXA AI a question.'],
  'nexa.kerdes.megosztas': ['share', 'Share this question and my name with NEXA’s primary owner for 7 days. Off by default.'],
  'nexa.kerdes.szoveg': ['text', 'What would you like to ask?'],
  'nexa.dokumentum': ['document', 'Create an official or community document.'],
  'nexa.dokumentum.tipus': ['type', 'What kind of document should be created?'],
  'nexa.dokumentum.reszletek': ['details', 'Required content and details.'],
  'nexa.emlekezz': ['remember', 'Save an authorized memory.'],
  'nexa.emlekezz.tipus': ['type', 'Who does this memory belong to?'],
  'nexa.emlekezz.szoveg': ['text', 'What should NEXA remember?'],
  'nexa.memoria': ['memory', 'Show saved memories.'],
  'nexa.memoria.tipus': ['type', 'Which memory would you like to view?'],
  'nexa.felejts': ['forget', 'Delete the selected memory.'],
  'nexa.felejts.tipus': ['type', 'Which memory should be deleted?'],
  'nexa.beleegyezes': ['consent', 'Allow or disable personal AI memory.'],
  'nexa.beleegyezes.engedelyezve': ['enabled', 'May NEXA AI store personal memories for you on this server?'],
  szolgalat: ['shift', 'Shift and duty management.'],
  'szolgalat.panel': ['panel', 'Post the shift control panel.'],
  'szolgalat.idomodositas': ['time-adjustment', 'Correct a shift record by exact minutes (Staff).'],
  'szolgalat.idomodositas.tag': ['member', 'Member whose latest closed shift will be adjusted.'],
  'szolgalat.idomodositas.irany': ['direction', 'Add or subtract time.'],
  'szolgalat.idomodositas.perc': ['minutes', 'Minutes to adjust (1–10080).'],
  'szolgalat.idomodositas.indok': ['reason', 'Required reason for the correction.'],
  'szolgalat.statisztika': ['statistics', 'Show duty time and shift statistics.'],
  'szolgalat.statisztika.tag': ['member', 'View another member with Staff permission.'],
  'szolgalat.ranglista': ['leaderboard', 'Show the monthly duty leaderboard.'],
  'szolgalat.naplo': ['records', 'Show recent shift records and their IDs.'],
  'szolgalat.naplo.tag': ['member', 'View another member with Staff permission.'],
  'szolgalat.naplo.darab': ['count', 'Number of records (1–20).'],
  'szolgalat.aktivak': ['active-duty', 'Show the active duty roster privately (Staff).'],
  'szolgalat.osszesito': ['roster-summary', 'Show the staff duty summary for 7, 30 or 90 days.'],
  'szolgalat.osszesito.napok': ['days', 'Choose the reporting period.'],
  feladat: ['task', 'NEXA Staff Task Center.'],
  'feladat.kiosztas': ['assign', 'Assign a task and an optional deadline to a member.'],
  'feladat.kiosztas.tag': ['member', 'The member responsible for the task.'],
  'feladat.kiosztas.cim': ['title', 'Short, clear task title.'],
  'feladat.kiosztas.leiras': ['details', 'Instructions and completion criteria.'],
  'feladat.kiosztas.hatarido': ['deadline', 'Optional: YYYY-MM-DD HH:MM in Budapest time.'],
  'feladat.sajat': ['mine', 'Show your open tasks.'],
  'feladat.attekintes': ['overview', 'View server tasks. (Staff)'],
  'feladat.attekintes.allapot': ['status', 'Filter tasks by status.'],
  'feladat.allapot': ['update', 'Accept, complete or reopen a task.'],
  'feladat.allapot.azonosito': ['task_id', 'Task ID.'],
  'feladat.allapot.uj_allapot': ['new_status', 'New task status.'],
  ticket: ['ticket', 'NEXA ticket controls and staff statistics.'],
  'ticket.statisztika': ['statistics', 'Show private ticket statistics for ticket staff.'],
  'ticket.statisztika.napok': ['days', 'Choose the reporting period.'],
  'szolgalat.szabadsag': ['leave-request', 'Submit a leave or absence request.'],
  'szolgalat.szabadsag.kezdet': ['start', 'First day: YYYY-MM-DD'],
  'szolgalat.szabadsag.vege': ['end', 'Last day: YYYY-MM-DD'],
  'szolgalat.szabadsag.indok': ['reason', 'Reason for the absence.'],
  'szolgalat.beosztas': ['schedule', 'Schedule a member for a shift (Staff).'],
  'szolgalat.beosztas.tag': ['member', 'Member to schedule.'],
  'szolgalat.beosztas.kezdet': ['start', 'YYYY-MM-DD HH:MM in server time.'],
  'szolgalat.beosztas.vege': ['end', 'YYYY-MM-DD HH:MM in server time.'],
  'szolgalat.beosztas.megjegyzes': ['note', 'Optional task or note.'],
  help: ['help', 'Open the interactive NEXA Bot help center.', 'sugo'],
  chronoguard: ['chronoguard', 'Owner controls for the NEXA digital server twin.'],
  'chronoguard.statusz': ['status', 'Show ChronoGuard snapshots and incident status.'],
  'chronoguard.vizsgalat': ['scan', 'Compare the live server with the security baseline.'],
  'chronoguard.pillanatkep': ['snapshot', 'Create a signed server snapshot manually.'],
  aegis: ['aegis', 'NEXA Permission DNA and privilege blast-radius analysis.'],
  'aegis.statusz': ['status', 'Show live permission risk.'],
  'aegis.vizsgalat': ['scan', 'Run a complete Permission DNA scan.'],
  'aegis.bazis': ['baseline', 'Record an approved permission baseline.'],
  'support-szerver': ['support-server', 'Owner installer for the official NEXA support server.'],
  'support-szerver.moderacio': ['moderation', 'Owner controls to pause or restore Support moderation.'],
  'support-szerver.telepites': ['install', 'Create or update the complete server, permissions and panels.'],
  'support-szerver.panelek': ['panels', 'Refresh all NEXA-managed information and control panels.'],
  'support-szerver.javitas': ['repair', 'Repair support modules, roles, channels and global blocks.'],
  'support-szerver.nyelvek': ['languages', 'Check and restore the Hungarian and English language channels.'],
  'support-szerver.ellenorzes': ['check', 'Check required roles, categories and channels.'],
  cia: ['cia', 'Primary-owner-only CIA installer, updater and reinstaller.'],
  'cia.telepites': ['install', 'Create the complete CIA faction structure once.'],
  'cia.ujratelepites': ['reinstall', 'Only the primary owner: update and expand the installed CIA system.'],
  'cia.rangok-frissitese': ['refresh-roles', 'Refresh installed CIA role names and reference panels.'],
  'cia.ellenorzes': ['check', 'Check the installed CIA faction structure without changing it.'],
  hitelesites: ['verification', 'Manage button-based member verification.'],
  'hitelesites.panel': ['panel', 'Post or refresh the verification panel.'],
  emlekezteto: ['reminder', 'Persistent personal reminders.'],
  'emlekezteto.letrehozas': ['create', 'Create a new reminder.'],
  'emlekezteto.letrehozas.ido': ['time', 'For example: 10m, 2h, 3d or 1w.'],
  'emlekezteto.letrehozas.uzenet': ['message', 'What should NEXA remind you about?'],
  'emlekezteto.lista': ['list', 'Show your active reminders.'],
  'emlekezteto.torles': ['delete', 'Delete a reminder.'],
  'emlekezteto.torles.azonosito': ['id', 'ID shown in the reminder list.'],
  ban: ['ban', 'Ban a member from the server.', 'kitiltas'],
  'ban.tag': ['member', 'Member to ban.'],
  'ban.indok': ['reason', 'Reason for the ban.'],
  'ban.uzenet_torles': ['delete_hours', 'Delete this many hours of messages.'],
  unban: ['unban', 'Remove a user ban.', 'kitiltas-feloldas'],
  'unban.felhasznalo_id': ['user_id', 'Discord ID of the banned user.'],
  'unban.indok': ['reason', 'Reason for removing the ban.'],
  kick: ['kick', 'Kick a member from the server.', 'kirugas'],
  'kick.tag': ['member', 'Member to kick.'],
  'kick.indok': ['reason', 'Reason for the kick.'],
  timeout: ['timeout', 'Temporarily suspend a member.', 'felfuggesztes'],
  'timeout.tag': ['member', 'Member to suspend.'],
  'timeout.perc': ['minutes', 'Duration in minutes, up to 28 days.'],
  'timeout.indok': ['reason', 'Reason for the suspension.'],
  untimeout: ['untimeout', 'Remove a member suspension.', 'felfuggesztes-feloldas'],
  'untimeout.tag': ['member', 'Member whose suspension should be removed.'],
  'untimeout.indok': ['reason', 'Reason for removing the suspension.'],
  warn: ['warn', 'Issue a warning to a member.', 'figyelmeztetes'],
  'warn.tag': ['member', 'Member to warn.'],
  'warn.indok': ['reason', 'Reason for the warning.'],
  'warn.bizonyitek': ['evidence', 'Optional evidence or image URL.'],
  warnings: ['warnings', 'Show a member’s active warnings.', 'figyelmeztetesek'],
  'warnings.tag': ['member', 'Member whose warnings should be shown.'],
  clearwarns: ['clearwarns', 'Delete a member’s active warnings.', 'figyelmeztetesek-torlese'],
  'clearwarns.tag': ['member', 'Member whose warnings should be deleted.'],
  'clearwarns.indok': ['reason', 'Reason for deleting the warnings.'],
  clear: ['clear', 'Delete multiple messages.', 'uzenetek-torlese'],
  'clear.darab': ['amount', 'Number of messages from 1 to 100.'],
  slowmode: ['slowmode', 'Set the channel slowmode.', 'lassitas'],
  'slowmode.masodperc': ['seconds', 'Use 0 to disable; maximum 6 hours.'],
  lock: ['lock', 'Lock the current channel.', 'zaras'],
  'lock.indok': ['reason', 'Reason for locking the channel.'],
  unlock: ['unlock', 'Unlock the current channel.', 'feloldas'],
  'unlock.indok': ['reason', 'Reason for unlocking the channel.'],
  nick: ['nick', 'Change a member nickname.', 'becenev'],
  'nick.tag': ['member', 'Member whose nickname should change.'],
  'nick.indok': ['reason', 'Reason for the change.'],
  'nick.becenev': ['nickname', 'New nickname; leave empty to remove it.'],
  userinfo: ['userinfo', 'Show detailed information about a member.', 'tagadatok'],
  'userinfo.tag': ['member', 'Member to view.'],
  serverinfo: ['serverinfo', 'Show detailed server information.', 'szerveradatok'],
  avatar: ['avatar', 'Show a user profile picture.', 'profilkep'],
  'avatar.tag': ['member', 'User to view.'],
  szint: ['level', 'Show your community level.'],
  'szint.tag': ['member', 'Show another member’s level.'],
  'szint-ranglista': ['level-leaderboard', 'Show the server XP leaderboard.'],
  rank: ['rank', 'Show your community rank.'],
  'rank.tag': ['member', 'Show another member’s rank.'],
  leaderboard: ['leaderboard', 'Show the server XP leaderboard.', 'xp-ranglista'],
  otlet: ['suggestion', 'Submit a suggestion to the voting channel.'],
  'otlet.szoveg': ['text', 'Your suggestion.'],
  szavazas: ['poll', 'Create a multiple-choice poll.'],
  'szavazas.kerdes': ['question', 'Poll question.'],
  'szavazas.valaszok': ['answers', 'Answers separated with |, up to 10.'],
  bejelentes: ['announcement', 'Post a polished announcement as the bot.'],
  'bejelentes.cim': ['title', 'Announcement title.'],
  'bejelentes.szoveg': ['text', 'Announcement text.'],
  'bejelentes.kep': ['image', 'Optional HTTPS image URL.'],
  rangpanel: ['role-panel', 'Post the self-service role selection panel.'],
  'rangpanel.tipus': ['type', 'Panel control type.'],
  nyeremenyjatek: ['quick-giveaway', 'Start a quick giveaway.'],
  'nyeremenyjatek.nyeremeny': ['prize', 'Prize to win.'],
  'nyeremenyjatek.percek': ['minutes', 'Duration in minutes.'],
  'nyeremenyjatek.nyertesek': ['winners', 'Number of winners.'],
  giveaway: ['giveaway', 'Create and manage giveaways.', 'nyeremeny-kezelo'],
  'giveaway.create': ['create', 'Create a new giveaway.'],
  'giveaway.create.prize': ['prize', 'Giveaway prize.'],
  'giveaway.create.minutes': ['minutes', 'Duration in minutes.'],
  'giveaway.create.winners': ['winners', 'Number of winners.'],
  'giveaway.create.required_role': ['required_role', 'Required role.'],
  'giveaway.create.required_server': ['required_server', 'Required external server ID.'],
  'giveaway.create.min_account_age': ['min_account_age', 'Minimum account age in days.'],
  'giveaway.end': ['end', 'End a giveaway immediately.'],
  'giveaway.end.message_id': ['message_id', 'Giveaway message ID.'],
  'giveaway.reroll': ['reroll', 'Draw a new winner.'],
  'giveaway.reroll.message_id': ['message_id', 'Closed giveaway message ID.']
});

const CHOICE_TRANSLATIONS = Object.freeze({
  'nexa.dokumentum.tipus': {
    hivatalos: 'Official document',
    bejelentes: 'Announcement or notice',
    szabalyzat: 'Policy or procedure',
    jelentes: 'Summary or report'
  },
  'nexa.emlekezz.tipus': { personal: 'Personal memory', server: 'Server knowledge (Staff)' },
  'nexa.memoria.tipus': { personal: 'My personal memories', server: 'Server knowledge (Staff)' },
  'nexa.felejts.tipus': { shares: 'All my AI questions shared in this server', personal: 'All personal memories', server: 'All server knowledge (Admin)' },
  'rangpanel.tipus': { select: 'Select menu', button: 'Buttons', reaction: 'Emoji reactions' }
});

function localizeNode(node, path) {
  const translation = TRANSLATIONS[path];
  if (translation) {
    const [englishName, englishDescription, hungarianName = node.name] = translation;
    node.name_localizations = { ...Object.fromEntries(ENGLISH_LOCALES.map((locale) => [locale, englishName])), hu: hungarianName };
    if (node.description) {
      node.description_localizations = {
        hu: node.description,
        ...Object.fromEntries(ENGLISH_LOCALES.map((locale) => [locale, englishDescription]))
      };
    }
  }
  const choices = CHOICE_TRANSLATIONS[path];
  if (choices && Array.isArray(node.choices)) {
    for (const choice of node.choices) {
      const english = choices[choice.value];
      if (english) choice.name_localizations = { hu: choice.name, ...Object.fromEntries(ENGLISH_LOCALES.map((locale) => [locale, english])) };
    }
  }
  for (const option of node.options || []) localizeNode(option, `${path}.${option.name}`);
  return node;
}

function localizeCommandJson(command) {
  const localized = JSON.parse(JSON.stringify(command));
  return localizeNode(localized, localized.name);
}

const CANONICAL_COMMAND_NAMES = new Map();
for (const [path, translation] of Object.entries(TRANSLATIONS)) {
  if (path.includes('.')) continue;
  CANONICAL_COMMAND_NAMES.set(path.toLowerCase(), path);
  if (translation?.[0]) CANONICAL_COMMAND_NAMES.set(String(translation[0]).toLowerCase(), path);
  if (translation?.[2]) CANONICAL_COMMAND_NAMES.set(String(translation[2]).toLowerCase(), path);
}

function canonicalCommandName(name) {
  const input = String(name || '').toLowerCase();
  return CANONICAL_COMMAND_NAMES.get(input) || input;
}

module.exports = { TRANSLATIONS, localizeCommandJson, canonicalCommandName };
