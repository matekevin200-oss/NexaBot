const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

test('existing and new music commands fit the production Discord registration payload', t => {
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
  const registry=requireApp('./launch-registry');
  const all=t.mock.method(registry,'enabled',()=>true);
  const hub=t.mock.method(registry,'community',()=>true);
  const expanded=new Set(register(requireApp).map(item=>item.name));
  assert.ok(expanded.has('orbit') && expanded.has('kozosseg') && expanded.size<=100);
  all.mock.restore();hub.mock.restore();
  const { buildMusicCommands } = requireApp('./music');
  for (const command of buildMusicCommands()) {
    assert.equal(names.filter(name => name === command.name).length, 1, 'Music command has exactly one route: ' + command.name);
  }
  const { isRetired } = requireApp('./platform-update');
  for (const command of commands) {
    const payload = command.toJSON();
    assert.equal(isRetired({...payload,type:1,applicationId:'nexa'},'nexa'), false, command.name);
  }
});

test('Cleanup only deletes retired NEXA slash commands and isolates per-command failures', async () => {
  const { retireLegacyCommands } = require('../src/platform-update');
  const removed = [];
  const cmd = (name,type=1,applicationId='nexa') => ({
    applicationId,name,type,id:name,async delete(){
      if (name==='gazdasag') throw new Error('test deletion failure');
      removed.push(name);
    }
  });
  const commands = {fetch: async()=>[cmd('mdt'),cmd('btk'),cmd('gazdasag'),cmd('penz'),cmd('ccrp'),cmd('nx-penz'),
    cmd('ticket'),cmd('music'),cmd('zene'),cmd('play'),cmd('settings'),cmd('custom'),cmd('mdt',2),cmd('penz',1,'other')]};
  const result = await retireLegacyCommands({application:{id:'nexa'},guilds:{cache:[{id:'guild',commands}]}});
  assert.deepEqual(removed,['mdt','btk','penz','ccrp']);
  assert.deepEqual(result.failed,['guild']);
  assert.equal(result.checked,1);
});
