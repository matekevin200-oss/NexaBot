const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

test('existing and new music commands fit the production Discord registration payload', () => {
  const index = path.join(__dirname, '../src/index.js');
  const appSource = fs.readFileSync(index, 'utf8');
  const definitions = appSource.match(/body: \[\.\.\.new Map\(\[([\s\S]*?)\]\.map\(\(item\) => \[item\.name, item\]\)/);
  assert.ok(definitions, 'Find the code that builds the global command manifest.');
  const register = new Function('require', '\n'
    + "const { buildSettingsCommand, buildRpCommands } = require('./dashboard');\n"
    + "const { buildSecurityCommand } = require('./security');\n"
    + "const { buildAiCommand } = require('./ai');\n"
    + "const { buildShiftCommand } = require('./shifts');\n"
    + "const { buildHelpCommand } = require('./help');\n"
    + "const { buildTicketCommand } = require('./ticket-operations');\n"
    + "const { buildChronoGuardCommand } = require('./chronoguard');\n"
    + "const { buildAegisCommand } = require('./aegis');\n"
    + "const { buildSupportSetupCommand } = require('./support-server');\n"
    + "const { engagementCommands } = require('./engagement');\n"
    + "const { moderationCommands } = require('./moderation');\n"
    + "const { communityCommands } = require('./community');\n"
    + "const gameVoice = require('./game-voice-discord');\n"
    + 'return [' + definitions[1] + '];');
  const requireApp = createRequire(index);
  const commands = register(requireApp);
  const names = commands.map(command => command.name);
  const published = new Set(names);
  assert.ok(published.size <= 100, 'The global slash-command limit is 100; got ' + published.size);
  const { buildMusicCommands } = requireApp('./music');
  for (const command of buildMusicCommands()) {
    assert.equal(names.filter(name => name === command.name).length, 1, 'Music command has exactly one route: ' + command.name);
  }
  for (const command of commands) command.toJSON();
});
