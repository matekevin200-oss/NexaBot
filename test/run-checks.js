'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const order = read('module-order.txt').split(/\r?\n/).filter(Boolean);
assert.equal(order.length, new Set(order).size, 'module-order.txt contains duplicate paths');
assert.ok(order.includes('src/belv-roster-rules.js'), 'shared BELV helpers are packaged');
for (const name of order) {
  assert.ok(fs.existsSync(path.join(root, name)), 'missing source module: ' + name);
  new vm.Script(read(name), { filename: name });
}
const expectedBundle = read('bundle-header.txt')
  + order.map((name) => '"' + name + '": function(module, exports, require) {\n' + read(name).replace(/\n+$/, '') + '\n\n}').join(',\n')
  + read('bundle-footer.txt');
assert.equal(read('index.js'), expectedBundle, 'index.js is stale; run python3 bundle.py');
new vm.Script(read('live-status.js'), { filename: 'live-status.js' });
const liveStatus = read('live-status.js');
assert.ok(!liveStatus.includes(".setName('belv-jogok')") && !liveStatus.includes('handleBelvPermissionsCommand'), 'BELV rank-permission command implementation is removed');
assert.ok(liveStatus.includes('removeBelvPermissionsCommand'), 'the previously registered BELV permission command is removed from Discord');

const roster = require('../src/belv-roster-rules.js');
assert.equal(roster.classifyBelvRole({ id: '123456789012345678', name: 'Főigazgató BV-01', position: 10 }).rank, 'Főigazgató');
assert.equal(roster.classifyBelvRole({ id: '123456789012345679', name: 'BV-74', position: 5 }).group, 'Hivatásos állomány');
assert.equal(roster.classifyBelvRole({ id: '123456789012345680', name: 'Belvédelmi tag', position: 5 }), null);
assert.equal(roster.classifyBelvRole({ id: '123456789012345678', name: 'Member', position: 5 }, { '123456789012345678': 'BV-10–14' }).group, 'Vezetői állomány');
const mapped = roster.configuredRankRoleMap('{"123456789012345678":"Főigazgató"}');
assert.equal(mapped['123456789012345678'], 'Főigazgató');
assert.deepEqual(roster.configuredRankRoleMap('{bad json'), {});
const member = { roles: { cache: new Map([['123456789012345678', { id: '123456789012345678', name: 'BV-01', position: 1 }]]) } };
assert.equal(roster.rankForMember(member).badge, 'BELV-01', 'leadership ranks use the four-letter BELV prefix with two digits');
assert.equal(roster.classifyBelvRole({ id: '123456789012345681', name: 'BV-40', position: 3 }).badge, 'BVI-40', 'non-leadership ranks keep the BVI prefix');
assert.equal(roster.badgeCode({ group: 'Felsővezetés', max: 9 }, 9), 'BELV-09');
assert.equal(roster.badgeCode({ group: 'Vezetői állomány', max: 14 }, 10), 'BELV-10', 'all leadership ranks use the four-letter BELV prefix');
assert.equal(roster.badgeCode({ group: 'Hivatásos állomány', max: 69 }, 60), 'BVI-60');
assert.deepEqual(roster.badgeRange({ group: 'Felsővezetés', min: 1, max: 1 }), { min: 1, max: 24 }, 'leadership can receive unique badges across the shared BELV-01–BELV-24 pool');
assert.deepEqual(roster.badgeRange({ group: 'Hivatásos állomány', min: 70, max: 89 }), { min: 70, max: 89 }, 'non-leadership badge ranges remain rank-specific');
assert.equal(roster.isConfiguredRoleHolder(member, '123456789012345678'), true);
assert.equal(roster.isConfiguredRoleHolder(member, '123456789012345679'), false);
assert.equal(roster.isConfiguredRoleHolder(member, ''), false);
assert.equal(roster.stripManagedNickname('Kevin | Főigazgató | BV-01', 'Főigazgató', 'BV-01'), 'Kevin');
assert.equal(roster.stripManagedNickname('Kevin | rang nélkül', 'Főigazgató', 'BV-01'), 'Kevin | rang nélkül');
const botId = '123456789012345678', otherId = '123456789012345679';
assert.equal(roster.cleanBotMention('<@' + botId + '> szia <@' + otherId + '>', botId), 'szia <@' + otherId + '>');
assert.equal(roster.cleanBotMention('<@!' + botId + '> szia', botId), 'szia');
assert.equal(roster.adjustedActiveSeconds('2026-01-01T00:00:00Z', '2026-01-01T01:00:00Z', 300, 15), 4200);
assert.equal(roster.adjustedActiveSeconds('2026-01-01T00:00:00Z', '2026-01-01T00:02:00Z', 0, -10), 0);
assert.throws(() => roster.adjustedActiveSeconds('bad', '2026-01-01T00:00:00Z', 0, 1));

const btk = require('../src/btk-core.js');
const btkData = require('../src/btk-data.js');
assert.equal(btk.CATEGORIES.length, 15, 'the BTK has all 15 requested categories');
assert.equal(btk.validateDataset(btkData.articles).length, 150, 'the submitted BTK source contains every unique paragraph from 0 to 149');
assert.deepEqual([...new Set(btkData.articles.map((item) => item.category))].sort(), [...btk.CATEGORIES].sort(), 'the BTK data uses exactly the 15 requested categories');
assert.ok(btkData.articles.every((item) => item.fineEuros <= 8000), 'every source fine is at or below €8,000');
assert.equal(btkData.articles.filter((item) => item.prisonMinutes === 0).length, 12, 'fine-only BTK offenses keep their zero prison time');
assert.equal(btkData.articles.filter((item) => item.definitionProvided).length, 9, 'only the nine definitions present in the source are marked as supplied');
assert.equal(btkData.sentencingRules.length, 10, 'all ten sentencing rules from the submitted document are present');
assert.equal(btkData.supervisionRules.length, 1, 'the supervision and closing text is preserved');
assert.deepEqual([20, 27, 37].map((number) => { const item=btkData.articles[number];return [item.number,item.title,item.prisonMinutes,item.fineEuros]; }), [[20,'Fegyveres rablás',12,7000],[27,'Menekülés rendőri intézkedés elől',6,4000],[37,'Jogosulatlan fegyverbirtoklás',5,4000]], 'the submitted sample amounts and titles remain exact');
assert.equal(btk.normalize('Menekülés rendőri intézkedés elől'), 'menekules rendori intezkedes elol', 'BTK search ignores accents');
assert.equal(btk.editDistance('menekules', 'menekulees', 2), 1, 'BTK search tolerates minor typos');
const sampleBtk = [
  { number: 27, title: 'Menekülés rendőri intézkedés elől', category: btk.CATEGORIES[2], definition: 'Menekülés rendőri intézkedés elől.', prisonMinutes: 6, fineEuros: 4000, confiscations: [], measures: [], keywords: ['menekülés'], overlapGroups: ['rendőri intézkedés'] },
  { number: 28, title: 'Jogosulatlan fegyverbirtoklás', category: btk.CATEGORIES[3], definition: 'Jogosulatlan fegyver birtoklása.', prisonMinutes: 5, fineEuros: 4000, confiscations: ['fegyver'], measures: ['engedély bevonása'], keywords: ['fegyver'], overlapGroups: ['fegyverhasználat'] },
  { number: 29, title: 'Menekülés és intézkedés akadályozása', category: btk.CATEGORIES[2], definition: 'A rendőri intézkedés akadályozása.', prisonMinutes: 4, fineEuros: 2000, confiscations: [], measures: [], keywords: ['menekülés'], overlapGroups: ['rendőri intézkedés'] }
];
assert.equal(btk.searchArticles(sampleBtk, 'menekülees').total, 2, 'BTK search includes fuzzy related results');
assert.equal(btk.searchArticles(sampleBtk, '27. §').results[0].number, 27, 'BTK search supports paragraph numbers');
assert.equal(btk.searchArticles(sampleBtk, '', { category: btk.CATEGORIES[3] }).results[0].number, 28, 'BTK supports category filtering');
const penalty = btk.calculatePenalty(sampleBtk, [27, 28], 20);
assert.equal(penalty.prisonMinutes, 11, 'BTK calculator sums prison time');
assert.equal(penalty.fineEuros, 8000, 'BTK calculator sums fines');
assert.deepEqual(penalty.confiscations, ['fegyver'], 'BTK calculator merges confiscations');
assert.deepEqual(penalty.measures, ['engedély bevonása'], 'BTK calculator merges other measures');
assert.deepEqual(btk.calculatePenalty(sampleBtk, [27, 29], 20).overlaps, ['rendőri intézkedés'], 'BTK calculator warns about overlapping offenses');
assert.throws(() => btk.calculatePenalty(sampleBtk, [27, 27], 20), /csak egyszer/);
assert.throws(() => btk.calculatePenalty(sampleBtk, [27, 28], 10), /meghaladja/);
assert.throws(() => btk.validateArticle({ ...sampleBtk[0], fineEuros: 8001 }), /8 000/);
const all150 = Array.from({ length: 150 }, (_, number) => ({ number, title: `Tétel ${number}`, category: btk.CATEGORIES[number % btk.CATEGORIES.length], definition: `Meghatározás ${number}`, prisonMinutes: 1, fineEuros: 1 }));
assert.equal(btk.validateDataset(all150).length, 150, 'BTK dataset validator accepts every numbered paragraph 0–149');
assert.throws(() => btk.validateDataset(all150.slice(1)), /150 tételt/);
assert.equal(btk.formatDuration(125), '2 óra 5 perc');
assert.ok(require('../src/ai.js').buildAiCommand().toJSON().options.some((option) => option.name === 'panel'), 'the private panel entry point is registered');
assert.ok(order.includes('src/btk-web.js'), 'BTK web center is packaged into the Render bundle');

const { AuditLogEvent, PermissionFlagsBits } = require('discord.js');
const security = require('../src/security.js');
const manageRoleExecutor = { user: { bot: false }, permissions: { has: (permission) => permission === PermissionFlagsBits.ManageRoles } };
assert.equal(security.isAuthorizedMemberRoleChange({ action: AuditLogEvent.MemberRoleUpdate }, manageRoleExecutor), true, 'a human with Manage Roles can make ordinary member role changes without anti-nuke lockdown');
assert.equal(security.isAuthorizedMemberRoleChange({ action: AuditLogEvent.RoleDelete }, manageRoleExecutor), false, 'Manage Roles does not exempt role deletion from anti-nuke');
assert.equal(security.isAuthorizedMemberRoleChange({ action: AuditLogEvent.MemberRoleUpdate }, { ...manageRoleExecutor, user: { bot: true } }), false, 'bots are not exempt from member role update checks');
assert.equal(security.isAuthorizedMemberRoleChange({ action: AuditLogEvent.MemberRoleUpdate }, { user: { bot: false }, permissions: { has: () => false } }), false, 'members without Manage Roles remain subject to the guard');

const belv = read('src/belv-mdt.js');
const belvMdt = require('../src/belv-mdt.js');
assert.ok(!belv.includes('KIO'), 'KIO remains separate from BELV rank roster handling');
const kio = read('src/belv-kio.js');
assert.ok(order.includes('src/belv-kio.js'), 'BELV KIO module is included in the runtime bundle');
const divisions = require('../src/belv-divisions.js');
assert.ok(order.includes('src/belv-divisions.js'), 'SZKA and RIA modules are included in the runtime bundle');
assert.equal(Object.keys(divisions.UNITS).length, 2, 'the BELV installer defines exactly two subunits');
assert.equal(divisions.UNITS.szka.texts.length + divisions.UNITS.ria.texts.length, 26, 'the two subunits define all requested text channels');
assert.equal(divisions.UNITS.szka.voices.length + divisions.UNITS.ria.voices.length, 9, 'the two subunits define all requested voice channels');
assert.equal(divisions.UNITS.szka.roles.length + divisions.UNITS.ria.roles.length, 14, 'the two subunits define the requested distinct rank roles');
const orderedDivisionRoles=[...divisions.UNITS.szka.roles,...divisions.UNITS.ria.roles].map((name,index)=>({id:String(index+1),name}));
const divisionRolePlan=divisions.divisionRolePositionPlan(orderedDivisionRoles,30);
assert.deepEqual(divisionRolePlan.map(item=>item.position),Array.from({length:14},(_,index)=>30-index),'all 14 subunit roles form one contiguous hierarchy block in the requested order');
assert.deepEqual(divisions.divisionRolePositionPlan(orderedDivisionRoles,Math.min(14,29)).map(item=>item.position),Array.from({length:14},(_,index)=>14-index),'the subunit hierarchy block is placed at the bottom of the role list');
const contiguousDivisionGroups={szka:orderedDivisionRoles.slice(0,7).map((role,index)=>({...role,position:30-index})),ria:orderedDivisionRoles.slice(7).map((role,index)=>({...role,position:23-index}))};
assert.equal(divisions.divisionRoleBlockIsOrdered(contiguousDivisionGroups),true,'already-grouped subunit ranks are verified without a needless Discord role move');
assert.equal(divisions.divisionRoleBlockIsOrdered({szka:contiguousDivisionGroups.szka,ria:contiguousDivisionGroups.ria.map(role=>({...role,position:role.position-2}))}),false,'the hierarchy check detects unrelated roles separating subunit ranks');
assert.equal(divisions.divisionRolePositionPlan(orderedDivisionRoles,13),null,'rank grouping does not cross the lowest valid Discord role position');
const hierarchySource=require('../src/belv-roster-rules');
const kioSource=require('../src/belv-kio');
const bomoSource=require('../src/bomo');
const allRecognizedNames=[
  {id:'guild',name:'@everyone',position:0},
  {id:'belv2',name:'BV-02',position:5,editable:true},
  {id:'belv1',name:'BV-01',position:4,editable:true},
  {id:'belv-lead',name:'🏛️┃BELVÉDELMI VEZETŐSÉG',position:3,editable:true},
  {id:'belv-roster',name:'🏛️┃Belvédelmi Állomány',position:2,editable:true},
  {id:'belv-trainer',name:'🎓┃KIKÉPZŐ TISZT',position:1,editable:true},
  {id:'arfk-lead',name:'🚔┃ARFK VEZETŐSÉG',position:1,editable:true},
  {id:'arfk-divider',name:'🚔 | ARFK',position:1,editable:true},
  ...require('../src/belv-legal').CLASS_ROLES.map((item,index)=>({id:'legal'+index,name:item.name,position:20-index,editable:true})),
  {id:'lawyers',name:'Ügyvédek',position:13,editable:true},
  ...divisions.KIO_ROLE_ALIASES.map((name,index)=>({id:'kio-old'+index,name,position:40-index,editable:true})),
  ...kioSource.RANKS.map((name,index)=>({id:'kio'+index,name,position:30-index,editable:true})),
  ...bomoSource.ROLE_SPECS.map((item,index)=>({id:'bomo'+index,name:item.name,position:50-index,editable:true})),
  ...Object.values(divisions.UNITS).flatMap(unit=>unit.roles.map((name,index)=>({id:name,name,position:70-index,editable:true})))
];
const allRankGroups=divisions.recognizedRankGroups({roles:{cache:{values:()=>allRecognizedNames}}});
assert.equal(allRankGroups.belv.length,2,'the full rank planner detects primary BELV ranks');
assert.equal(allRankGroups.kio.length,kioSource.RANKS.length+divisions.KIO_ROLE_ALIASES.length,'the full rank planner detects canonical and legacy KIO ranks');
assert.equal(allRankGroups.bomo.length,bomoSource.ROLE_SPECS.length,'the full rank planner detects every BOMO rank');
assert.equal(allRankGroups.szka.length+allRankGroups.ria.length,14,'the full rank planner includes both subunit ladders');
assert.deepEqual(allRankGroups.belv.map(role=>role.name),['BV-01','BV-02'],'primary BELV ranks are ordered by seniority');
assert.ok(allRankGroups.kio.some(role=>role.name==='Közúti főigazgató-helyettes'),'KIO title aliases are kept out of the BELV hierarchy');
assert.equal(allRankGroups.arfk.length,1,'an ARFK divider is not counted twice as a faction rank');
assert.ok(!allRankGroups.arfk.some(role=>role.id==='arfk-divider'),'separator labels stay out of recognized faction ladders');
const displayGroups={kio:[{id:'rank-kio'}],ria:[{id:'rank-ria'}],bomo:[],szka:[],legal:[],arfk:[]};
const displayHeaders={kio:{id:'header-kio',permissions:{bitfield:0n}},ria:{id:'header-ria',permissions:{bitfield:0n}}};
const displayMember={roles:{cache:new Map([['rank-kio',{}],['rank-ria',{}]])}};
assert.deepEqual(divisions.desiredDividerRoleIds(displayMember,displayGroups,displayHeaders),['header-kio','header-ria'],'subunit members receive only their matching permission-free display headers');
assert.equal(divisions.classifyPrimaryBelvRole({id:'kio-alias',name:'Közúti főigazgató-helyettes'}),null,'a KIO chief deputy role is not misclassified as BELV leadership');
assert.equal(divisions.rankHierarchyIsOrdered([{position:5},{position:4},{position:3}]),true,'the all-ranks verifier accepts one contiguous descending block');
assert.equal(divisions.rankHierarchyIsOrdered([{position:5},{position:3}]),false,'the all-ranks verifier detects gaps between ranks');
assert.equal(divisions.roleSequenceIsOrdered([{position:9},{position:7},{position:3}]),true,'Discord position normalization is accepted when the complete group order remains correct');
assert.ok(read('src/belv-divisions.js').includes('result.roleInventory='),'the BELV audit records every current server role for inventory review');
assert.equal(divisions.styledRankName({name:'BV-01'},'belv'),'🕯️ | BV-01','BELV rank names use the requested icon and vertical separator style');
assert.equal(divisions.styledRankName({name:'👑┃SZKA・Alosztályvezető'},'szka'),'👑 | SZKA・Alosztályvezető','subunit rank names keep their own icon and get a consistent separator');
assert.equal(divisions.styledRankName({name:'🕯️ | BV-01'},'belv'),'🕯️ | BV-01','rank formatting is idempotent');
assert.equal(divisions.styledRankName({name:'| BOMO Parancsnok'},'bomo'),'🕵️ | BOMO Parancsnok','empty legacy emoji separators are cleaned up');
assert.equal(divisions.RANK_STYLE_COLORS.belv,0x22c55e,'BELV ranks use the requested green styling');
assert.notEqual(divisions.RANK_STYLE_COLORS.ria,divisions.RANK_STYLE_COLORS.szka,'RIA and SZKA have distinct role colors');
assert.notEqual(divisions.RANK_STYLE_COLORS.kio,divisions.RANK_STYLE_COLORS.belv,'KIO and BELV use distinct role colors');
assert.notEqual(divisions.RANK_STYLE_COLORS.bomo,divisions.RANK_STYLE_COLORS.ria,'BOMO and RIA use distinct role colors');
assert.deepEqual(Object.keys(allRankGroups),['belvLeadership','belv','belvTrainer','belvRoster','kio','ria','bomo','szka','legal','arfk'],'the hierarchy separates BELV leadership, unit groups, legal roles and ARFK');
assert.equal(divisions.DIVIDER_SPECS.length,7,'separators are configured for each subunit, legal roles, ARFK and other roles');
assert.ok(divisions.DIVIDER_SPECS.every(spec=>spec.name.includes('|')),'each separator role has a visible label');
assert.equal(divisions.isRedundantSeparatorName('--------------------------- másolata'),true,'duplicate legacy divider names are recognized for capacity cleanup');
const fakeDividers=Object.fromEntries(divisions.DIVIDER_SPECS.map(spec=>[spec.key,{id:'divider-'+spec.key,name:spec.name,position:99,editable:true}]));
const fakeGroups=Object.fromEntries(Object.keys(allRankGroups).map(key=>[key,allRankGroups[key]]));
const fakeOthers=[{id:'misc',name:'Booster',position:2,editable:true}];
const arranged=divisions.roleLayoutSequence(fakeGroups,fakeDividers,fakeOthers);
assert.equal(arranged[0].id,'belv-lead','the existing BELV leadership rank serves as the first group header');
assert.ok(arranged.findIndex(role=>role.id==='belv-roster')<arranged.indexOf(fakeDividers.kio),'the existing BELV roster role separates BELV staff from the subunits');
assert.ok(arranged.indexOf(fakeDividers.kio)>arranged.indexOf(fakeDividers['belv-roster']),'KIO follows the BELV staff block');
assert.equal(arranged.at(-1),fakeOthers[0],'unclassified server roles remain at the bottom under Other');
const rolePlan=divisions.roleSequencePositionPlan([{id:'a'},{id:'b'},{id:'c'}],10,[{position:9}]);
assert.deepEqual(rolePlan.map(row=>row.position),[10,8,7],'managed anchor positions are preserved when role separators are ordered');
assert.equal(divisions.roleSequencePositionPlan([{id:'a'},{id:'b'},{id:'c'}],3,[{position:2}]),null,'the planner reports when a managed role consumes the only available slot');
assert.deepEqual(divisions.roleSequencePositionPlan([{id:'a'},{id:'b'},{id:'c'}],3,[]).map(row=>row.position),[3,2,1],'the fallback can use every position below the bot when a managed anchor blocks capacity');
const movableRanks=[{id:'belv',position:12},{id:'kio',position:11},{id:'ria',position:10},{id:'bomo',position:9},{id:'szka',position:8}];
const movableOtherRoles=[{id:'member',position:4},{id:'guest',position:2}];
const completePlan=divisions.completeRolePositionPlan(movableRanks,movableOtherRoles,20);
assert.deepEqual(completePlan.map(item=>item.role),['belv','kio','ria','bomo','szka','member','guest'],'all other manageable roles follow the rank hierarchy at the bottom');
assert.deepEqual(completePlan.map(item=>item.position),[20,19,18,17,16,15,14],'the full hierarchy is placed directly below the bot role');
assert.equal(divisions.completeRoleHierarchyIsOrdered(completePlan.slice(0,5).map(item=>({position:item.position})),completePlan.slice(5).map(item=>({position:item.position}))),true,'rank groups and remaining roles form a single ordered block');
assert.equal(divisions.completeRoleHierarchyIsOrdered([{position:5},{position:4}],[{position:3},{position:1}]),true,'the rank ladder stays contiguous while other roles sit below it');
assert.equal(divisions.completeRoleHierarchyIsOrdered([{position:5},{position:4}],[{position:6}]),false,'other roles cannot sit above the rank ladder');
assert.equal(new Set(Object.values(divisions.UNITS).map(unit => unit.category)).size, 2, 'the installer creates two uniquely named categories');
assert.ok(Object.values(divisions.UNITS).every(unit => unit.texts.filter(([, ,scope])=>scope==='public').map(([key])=>key).sort().join(',')==='application,intro,rules'), 'only the application, intro and rules channels are exposed to the BELV roster');
const divisionsCommand=divisions.buildCommand().toJSON();
assert.equal(divisionsCommand.name,'belv-alosztaly','the subunit management command is registered for BELV');
assert.ok(!read('src/index.js').includes("require('./belv-divisions').buildCommand()"),'the division command is not globally exposed outside BELV');
assert.ok(read('src/belv-mdt.js').includes("require('./belv-divisions').syncGuildCommand(guild)"),'division command registration is scoped to the BELV guild');
assert.equal(divisions.UNITS.szka.minRank,59,'SZKA requires a rank at least as senior as Vezető Ügynök');
assert.equal(divisions.UNITS.ria.minRank,89,'RIA requires a rank at least as senior as Belvédelmi Ügynök');
const eligibleSzka={roles:{cache:new Map([['1',{id:'1',name:'BV-50'}]])}};
const ineligibleSzka={roles:{cache:new Map([['2',{id:'2',name:'BV-60'}]])}};
const eligibleRia={roles:{cache:new Map([['3',{id:'3',name:'BV-70'}]])}};
assert.equal(divisions.hasMinimum(eligibleSzka,'szka'),true,'SZKA accepts the minimum rank');
assert.equal(divisions.hasMinimum(ineligibleSzka,'szka'),false,'SZKA rejects ranks below its minimum');
assert.equal(divisions.hasMinimum(eligibleRia,'ria'),true,'RIA accepts the minimum rank');
assert.ok(divisions.SCHEMA.includes('nexabot_belv_division_resources')&&divisions.SCHEMA.includes('nexabot_belv_division_applications')&&divisions.SCHEMA.includes('nexabot_belv_division_log'),'subunit ids, applications and audit history are stored persistently');
assert.ok(divisions.SCHEMA.includes('nexabot_belv_division_cases'),'inspection, complaint, alert and action records are persistent');
assert.ok(read('src/belv-divisions.js').includes('belv_div:case_submit')&&read('src/belv-divisions.js').includes('emergency_alert'),'subunit forms submit and persist operational case records');
assert.ok(read('src/belv-divisions.js').includes('belv_div:case_close')&&read('src/belv-divisions.js').includes("status='closed'"),'subunit leaders can close tracked cases');
assert.ok(read('src/belv-divisions.js').includes('bot.roles.highest'),'channel overwrites use the cached bot role object');
assert.ok(kio.includes("const BELV_GUILD_ID = '1517509643734221030'"), 'KIO stays inside the BELV guild');
assert.ok(kio.includes("'Közúti Igazgató'") && kio.includes("'Közúti Munkatárs Próbaidőn'"), 'KIO rank ladder is restored');
assert.ok(kio.includes('Meglévő csatornák jogosultságait nem módosítottam.'), 'KIO setup leaves reused channel permissions unchanged');
assert.ok(kio.includes('custom_belv_kio_jelentes') && kio.includes('custom_belv_kio_jegyzokonyv') && kio.includes('custom_belv_kio_fegyelmi'), 'KIO report, minutes and discipline forms are available');
assert.ok(kio.includes("setName('belv-kio')"), 'KIO has a dedicated BELV setup command');
assert.ok(belv.includes('guild.members.fetch()'), 'roster reads current guild membership');
assert.ok(belv.includes('let belvRosterBadgeSchemaPromise = null;'), 'BELV roster badge schema initialization is declared');
assert.ok(belv.includes("badge: 'BELV-01'") && belv.includes("badge: 'BELV-04'"), 'static leadership roster uses the BELV badge prefix');
assert.ok(belv.includes('result.skipped.length}') && !belv.includes('result.skipped.length - result.inactive.length'), 'roster summary does not show a negative skipped count');
assert.ok(belv.includes("['BELV-', 'BVI-', 'BV-']"), 'old nickname badge prefixes are removed during the first re-sync');
const belvNicknameSync = belv.slice(belv.indexOf('for (const { member, rank } of ranked)'), belv.indexOf('for (let offset = 0; offset < writes.length'));
assert.ok(!belv.includes('BELV_NICKNAME_EXEMPT_USER_IDS') && !belvNicknameSync.includes('isBotOwner(member.id)'), 'BELV leaders, including the bot owner, are not skipped during nickname synchronization');
assert.ok(belv.includes("client.on('guildMemberAdd'"), 'new members trigger roster reconciliation');
assert.ok(belv.includes("client.on('guildMemberRemove'"), 'departed members trigger roster reconciliation');
assert.ok(!belv.includes('periodic-reconcile') && !belv.includes('setInterval(() => schedule('), 'BELV roster does not run periodic nickname reconciliations');
assert.ok(belv.includes("client.on('guildMemberUpdate'") && belv.includes('belvRankSignature(oldMember) !== belvRankSignature(newMember)'), 'only BELV rank changes trigger member-update reconciliation');
const belvRank = { id: '123456789012345678', name: 'BV-03', position: 10 };
const otherRole = { id: '123456789012345679', name: 'Közösségi tag', position: 20 };
const rankMember = (roles) => ({ roles: { cache: new Map(roles.map((role) => [role.id, role])) } });
assert.equal(belvMdt.belvRankSignature(rankMember([belvRank])), belvMdt.belvRankSignature(rankMember([belvRank, otherRole])), 'non-BELV role changes do not count as a rank change');
assert.notEqual(belvMdt.belvRankSignature(rankMember([belvRank])), belvMdt.belvRankSignature(rankMember([{ ...belvRank, name: 'BV-04' }])), 'changing the BELV rank changes the monitored rank signature');
assert.equal(belvMdt.belvRankRoleChanged(belvRank, { ...belvRank }), false, 'unchanged BELV rank roles do not trigger reconciliation');
assert.equal(belvMdt.belvRankRoleChanged(belvRank, { ...belvRank, position: 11 }), true, 'BELV rank role order changes trigger reconciliation');
assert.ok(!belv.includes('if (!bot.permissions.has(PermissionFlagsBits.ManageNicknames)) fail'), 'nickname permission must not block roster publishing');
const docs = read('src/documents.js');
assert.ok(docs.includes('if (!member) return false;') && docs.includes('function isBelvDecisionMaker(member)'), 'BELV decision forms enforce server-side role checks');
assert.ok(docs.includes('missingDocumentPermissions(target, botMember, requiredTargetPermissions)'), 'document approval checks destination-channel permissions before publishing');
const discipline = read('src/belv-discipline.js');
assert.ok(order.includes('src/belv-discipline.js'), 'BELV discipline module is included in the runtime bundle');
assert.ok(discipline.includes('nexabot_belv_cases') && discipline.includes('nexabot_belv_case_audit'), 'BELV cases and audit events are persisted');
assert.ok(discipline.includes('UNIQUE(guild_id, interaction_id)'), 'BELV form submissions are idempotent');
assert.ok(discipline.includes('CHANNELS.filter((s) => !s.optional && !plan.channels.get(s.key))'), 'BELV installer creates only missing required channels');
assert.ok(discipline.includes('Meglévő jogosultságot nem módosítottam'), 'BELV installer never changes reused channel permissions');
assert.ok(discipline.includes('A megadott ügynek nincs jóváhagyott határozata') && discipline.includes('72 hours'), 'BELV appeal deadline is checked server-side');
const dashboard = read('src/dashboard.js');
assert.ok(!dashboard.includes('doc_default_roles') && !dashboard.includes('doc_manager_roles') && !dashboard.includes('doc_roles_') && !dashboard.includes('access_role_ids'), 'Owner Center no longer configures document access roles');
assert.ok(dashboard.includes('defaultAccessRoleIds: [], managerRoleIds: []'), 'saving document settings clears old global access-role restrictions');
const approval = docs.slice(docs.indexOf('function canApprove(member, type = null)'), docs.indexOf('\nfunction approvalDenialMessage'));
assert.ok(approval.includes('return isBelvDecisionMaker(member)'), 'BELV approval recognizes the configured role or senior BELV rank');
assert.ok(docs.includes('function belvApprovalRoleId(guild)'), 'BELV approval role ID resolver is defined');

const previousApprovalRoleId = process.env.BELV_APPROVAL_ROLE_ID;
delete process.env.BELV_APPROVAL_ROLE_ID;
try {
  const documentModule = require('../src/documents.js');
  const approvalRole = { id: '123456789012345678', name: 'BELVÉDELMI VEZETŐSÉG' };
  const approver = {
    guild: { id: '1517509643734221030', roles: { cache: [approvalRole] } },
    roles: { cache: new Map([[approvalRole.id, approvalRole]]) }
  };
  const nonApprover = {
    guild: { id: '1517509643734221030', roles: { cache: [approvalRole] } },
    roles: { cache: new Map() }
  };
  assert.equal(documentModule.canApprove(approver), true, 'the BELV leadership role can approve');
  assert.equal(documentModule.canApprove(nonApprover), false, 'members without the BELV leadership role cannot approve');
  const deputyRole = { id: '223456789012345678', name: 'BV-04 Igazgatóhelyettes', position: 20 };
  const deputy = {
    guild: { id: '1517509643734221030', roles: { cache: [deputyRole] } },
    roles: { cache: new Map([[deputyRole.id, deputyRole]]) }
  };
  assert.equal(documentModule.canApprove(deputy), true, 'BV-01–09 leadership ranks can approve without a specially named role');
} finally {
  if (previousApprovalRoleId === undefined) delete process.env.BELV_APPROVAL_ROLE_ID;
  else process.env.BELV_APPROVAL_ROLE_ID = previousApprovalRoleId;
}
assert.ok(!/if \([^\n]+BELV_APPROVAL_GUILD_ID[^\n]+\) return[\s\S]{0,150}Administrator/.test(approval), 'BELV approval must not fall back to admin');
assert.ok(read('src/interactions.js').includes('discordErrorCode === 50013'), 'missing Discord permissions receive a specific interaction error');
const telemetry = require('../src/telemetry.js');
assert.equal(telemetry.redactLogText('DISCORD_TOKEN=abc.def.ghi'), 'DISCORD_TOKEN=[REDACTED]');
assert.equal(telemetry.redactLogText('Authorization: Bearer secret-value'), 'Authorization: [REDACTED]');
assert.equal(telemetry.redactLogText('token: value123'), 'token: [REDACTED]');
const safeMeta = { token: 'value123', nested: 'api_key=private' };
assert.deepEqual(telemetry.safeMetadata(safeMeta), { token: '[REDACTED]', nested: 'api_key=[REDACTED]' });
const eventsSource = read('src/events.js');
assert.ok(eventsSource.includes("recordAudit('bot_guild_joined'") && eventsSource.includes("recordAudit('bot_guild_left'"), 'guild join and leave are persisted');
assert.ok(eventsSource.includes('actorId: null') && eventsSource.includes('actor and cause are unknown'), 'guild leave events never guess an actor');

const ticketRecovery = read('src/ticket-recovery.js');
assert.ok(ticketRecovery.includes('filter(c=>c&&(c.name===NAMES.ticketCategory'), 'ticket category recovery tolerates missing cache entries');
assert.ok(ticketRecovery.includes('filter(c=>c?.parentId===channel.id)') && ticketRecovery.includes('filter(c=>c?.parentId===parent.id)'), 'ticket category recovery tolerates null channel entries');
assert.ok(ticketRecovery.includes('filter(c=>c&&(!c.parentId||c.parentId===channel.id)'), 'ticket orphan recovery skips null channel entries');

const shifts = read('src/shifts.js');
assert.ok(shifts.includes(".setName('reset')") && shifts.includes("setName('megerosites')"), 'shift reset is available through the shared server command');
assert.ok(shifts.includes("!== 'TELJES RESET'") && shifts.includes('PermissionFlagsBits.ManageGuild'), 'full shift reset requires server management and exact confirmation');
assert.ok(shifts.includes("subcommand !== 'reset' && !moduleEnabled"), 'server-wide reset remains usable when the shift module is disabled');
assert.ok(shifts.includes('resetShiftData(interaction.guildId, null, interaction.user.id)'), 'full reset is scoped to the invoking server and audit-logged');
assert.ok(shifts.includes('WHERE guild_id=$1 AND user_id=$2 AND ended_at IS NOT NULL ORDER BY ended_at DESC,id DESC LIMIT 1'), 'targeted service correction selects that member latest closed shift');
assert.ok(shifts.includes('String(row.user_id)!==String(targetUserId)'), 'targeted shift correction verifies row owner');
assert.ok(shifts.includes('Math.abs(minutes)>10080'), 'shift correction is bounded');
const bomo = read('src/bomo.js');
const bomoDocs = read('src/documents.js');
const bomoMdt = read('src/belv-mdt.js');
assert.ok(order.includes('src/bomo.js'), 'BOMO Discord module is included in the runtime bundle');
assert.ok(bomo.includes("const BELV_GUILD_ID = '1517509643734221030'"), 'BOMO setup is pinned to the BELV guild');
assert.ok(bomo.includes('const MAX_INSTALL_ATTEMPTS = 5'), 'BOMO setup has a five-attempt limit');
assert.ok(bomo.includes('interaction.user?.id || \'\') !== String(interaction.guild.ownerId)'), 'BOMO setup is restricted to the guild owner');
assert.ok(bomo.includes('ALTER TABLE nexabot_bomo_installations ADD COLUMN IF NOT EXISTS attempt_count'), 'attempt counts persist across restarts');
assert.ok(bomo.includes('for (const statement of statements) await dbQuery(statement)'), 'BOMO schema migrations run as retryable single statements');
assert.ok(bomo.includes('guild.commands.create(payload)'), 'BOMO setup command is registered as a guild command');
assert.ok(!/applicationCommands\.create|client\.application\.commands/.test(bomo), 'BOMO setup is not registered globally');
assert.ok(bomo.includes("status === 'completed'") && bomo.includes("SETUP_COMMAND"), 'BOMO setup is persistent and removes its guild command after completion');
assert.ok(bomo.includes('isPersistentStore()') && bomo.includes('nexabot_bomo_cases'), 'BOMO requires persistent database storage for setup and cases');
assert.ok(bomo.includes('BOMO-') && bomo.includes('prepareSubmission'), 'BOMO forms assign persistent case numbers');
assert.ok(!/custom_bomo_service_log|service_log/.test(bomo), 'BOMO setup does not add or modify a separate service log channel or form');
const configSource = read('src/config.js');
assert.ok(configSource.includes('/^custom_[a-z0-9_]{4,50}$/'), 'custom document keys can store the BOMO form identifiers');
assert.ok(bomo.includes("key: 'custom_bomo_investigation'") && bomo.includes("name: '🔎┃bomo-belső-vizsgálatok'"), 'BOMO investigation form uses its own channel and leaves the existing BELV channel alone');
assert.ok(bomo.includes("key: 'custom_bomo_order'") && bomo.includes("label: 'Engedélyezett lépések'"), 'BOMO operation orders are a fillable form');
assert.ok(bomo.includes("typeKey === 'custom_bomo_order'"), 'operation order form submissions are restricted to leadership');
assert.ok(bomo.includes('function canSubmit') && bomo.includes('function canApprove'), 'BOMO form submission and approval are role-gated server-side');
assert.ok(bomo.includes('[...(member.roles?.cache?.values?.() || [])].some((role) => isChiefRole(role))'), 'BELV chief role has full BOMO supervision');
assert.ok(bomoDocs.includes('type.approvalChannelId') && bomoDocs.includes('? (configuredReview?.isTextBased?.() ? configuredReview : null)'), 'BOMO approvals cannot silently fall back to another channel');
assert.ok(bomo.includes('type: \'voice\''), 'BOMO voice channels are verified as voice channels');
assert.ok(bomo.includes('category.id !== recordedCategoryId') && bomo.includes('SELECT status,attempt_count,category_id'), 'BOMO retries resume only their recorded category');
assert.ok(bomo.includes('!category || existing.parentId !== categoryId'), 'same-name BELV channels outside a known BOMO category are never adopted');
assert.ok(bomo.includes('if (channel) return channel;') && bomo.includes('if (existing) return existing;') && bomo.includes('const sent = previous || await channel.send(panel)'), 'existing channels and reference messages are left unchanged');
assert.ok(bomo.includes("MARKER_PREFIX + 'orders'") && bomo.includes('previousPanel || previousTemplate'), 'the old orders template is converted to a button form');
assert.ok(!bomo.includes("title: 'Műveleti utasítás sablon'"), 'the static operation order template is removed');
assert.ok(bomo.includes('szerveren belüli RP-eseményekre'), 'BOMO documents are restricted to in-server RP events');
assert.ok(bomoDocs.includes("require('./bomo').canSubmit(member, type.key)"), 'BOMO document submissions are checked server-side');
assert.ok(bomoDocs.includes("require('./bomo').claimCaseDecision"), 'BOMO approvals are persisted and single-decision');
assert.ok(bomoMdt.includes("require('./bomo').syncSetupCommand(guild)"), 'BOMO command sync runs only in the target BELV guild');
assert.ok(read('src/interactions.js').includes("commandName === 'bomo-setup'"), 'BOMO setup interactions are routed');
assert.ok(!read('src/bomo.js').includes('web-'), 'BOMO setup does not add a website route');

const activity = read('src/belv-activity.js');
assert.ok(order.includes('src/belv-activity.js'), 'BELV weekly activity module is included in the runtime bundle');
assert.ok(activity.includes("const BELV_GUILD_ID = '1517509643734221030'"), 'weekly activity is pinned to the BELV guild');
assert.ok(activity.includes("const TIMEZONE = 'Europe/Budapest'"), 'weekly activity uses the Budapest timezone');
assert.ok(activity.includes('CREATE UNIQUE INDEX IF NOT EXISTS nexabot_belv_activity_one_open_shift'), 'only one active service shift per BELV member is allowed');
assert.ok(activity.includes("status=\\'approved\\'") && activity.includes('inspection_count') && activity.includes('SUM(GREATEST(inspection_count,CASE WHEN BTRIM(tasks)'), 'only approved weekly reports and tasks count toward activity');
assert.ok(activity.includes("recordAudit('belv_activity_correction'") && activity.includes('aktivitas-korrekcio'), 'leader corrections and activity changes are audited');
assert.ok(activity.includes('weekly') && activity.includes('leadership') && activity.includes('reports') && activity.includes('service'), 'all activity features use the separate BELV activity channels');
assert.ok(activity.includes("local.weekday === 'Sun' && Number(local.hour) >= 20") && activity.includes('Europe/Budapest') && activity.includes('publishSnapshot'), 'weekly preview and summary scheduler are installed');
assert.ok(read('src/interactions.js').includes("startsWith('aktivitas-')") && read('src/interactions.js').includes("belv_activity:"), 'activity commands, buttons, and forms are routed');
assert.ok(read('src/index.js').includes("require('./belv-activity').startJobs(readyClient)"), 'activity scheduler starts with the bot');
assert.ok(read('src/belv-mdt.js').includes("require('./belv-activity').syncGuildCommands(guild)"), 'activity commands sync only through BELV guild setup');
const activityModule = require('../src/belv-activity.js');
assert.equal(activityModule.weekStartFor(new Date('2026-11-08T22:00:00Z')), '2026-11-02', 'Sunday evening in Budapest remains in the current week');
assert.equal(activityModule.weekStartFor(new Date('2026-11-08T23:30:00Z')), '2026-11-09', 'Monday after Budapest midnight starts the next week');
assert.equal(activityModule.weekStartFor(new Date('2026-11-04T12:00:00Z'), '2026-11-01'), '2026-10-26', 'requested weekly periods normalize to Monday');
assert.ok(!activity.includes('dashboard') && !activity.includes('website') && !activity.includes('/api/'), 'BELV weekly activity does not add website endpoints');

const legal = read('src/belv-legal.js');
assert.ok(order.includes('src/belv-legal.js'), 'BELV legal subdepartment is bundled');
assert.ok(legal.includes("const BELV_GUILD_ID='1517509643734221030'"), 'BELV legal module is isolated to the BELV guild');
assert.ok(legal.includes("guild.id!==BELV_GUILD_ID"), 'legal setup commands are registered only in BELV');
assert.ok(legal.includes("setName('belv-jogi-setup')") && legal.includes("setName('belv-jogi-ugy')") && legal.includes("setName('belv-jogi-lezaras')"), 'BELV legal setup and case commands exist');
assert.ok(legal.includes('PermissionFlagsBits.Administrator') && legal.includes('PermissionFlagsBits.ManageRoles') && legal.includes('PermissionFlagsBits.ManageChannels'), 'legal installation checks administrator and bot permissions');
assert.ok(legal.includes('nexabot_belv_legal_cases') && legal.includes('UNIQUE(guild_id,channel_id)'), 'legal cases persist with guild-scoped unique channels');
assert.ok(legal.includes('permissionOverwrites:perms') && legal.includes('clientUser.id') && legal.includes('lawyer.id'), 'private legal cases grant access to the selected client and lawyer');
assert.ok(legal.includes("function access(g,key){return overwrites(g,[LAWYER_ROLE]);}") && legal.includes("function isLegalMember(m){return Boolean(m?.roles?.cache?.some(r=>r.name===LAWYER_ROLE));}"), 'only the shared lawyers role grants legal-channel access');
assert.ok(legal.includes("LAWYER_ROLE='Ügyvédek'") && legal.includes('syncAttorneyMemberships') && legal.includes('syncAttorneyAggregate'), 'lawyer ranks receive the shared role at setup and rank updates');
assert.ok(read('src/index.js').includes("require('./belv-legal').syncAttorneyAggregate(member)"), 'lawyer aggregate role follows future rank changes');
assert.ok(legal.includes('Lezáráskor az ügycsatorna megmarad') && legal.includes('csak olvasható'), 'case closure preserves the channel');
assert.ok(legal.includes('guild.id!==BELV_GUILD_ID)return') && legal.includes("guild.commands.create(payload)"), 'legal commands register only in the BELV guild');
assert.ok(read('src/belv-mdt.js').includes("require('./belv-legal').syncGuildCommands(guild)"), 'BELV startup sync publishes the legal commands on the BELV server');
const legalModule = require('../src/belv-legal.js');
assert.deepEqual(legalModule.buildCommands().map(command => command.name), ['belv-jogi-setup', 'belv-jogi-ugy', 'belv-jogi-lezaras']);
assert.equal(legalModule.CATEGORIES.reduce((sum, category) => sum + category.channels.length, 0), 13, 'BELV legal setup includes the application channel');

const musicModule = require('../src/music.js');
const musicCommands = musicModule.buildMusicCommands().map(command => command.toJSON());
assert.deepEqual(musicCommands.map(command => command.name), ['zene', 'music']);
assert.ok(musicCommands.every(command => command.options.some(option => option.name === 'panel')), 'music panel publishing is available in both command languages');
const musicMessage = musicModule.musicPanel({ channels: { cache: new Map([
  ['voice-1', { id: 'voice-1', name: 'Zene voice', type: 2, position: 1 }]
]) } }, 'hu');
const musicControls = musicMessage.components.flatMap(row => row.components).map(component => component.toJSON());
assert.ok(musicControls.some(component => component.custom_id === 'nexa_music:channel:hu' && component.options[0].value === 'voice-1'), 'music panel offers the guild voice channels');
assert.ok(musicControls.some(component => component.custom_id === 'nexa_music:search:hu'), 'music panel opens YouTube search');
assert.ok(musicControls.some(component => component.custom_id === 'nexa_music:url:hu'), 'music panel accepts a pasted link');
assert.ok(musicControls.some(component => component.custom_id === 'nexa_music:volume_down:hu') && musicControls.some(component => component.custom_id === 'nexa_music:volume_up:hu'), 'music panel can adjust volume');

// Game voice: exercise actual Discord builders and verify signed modal size and routing.
const gameVoiceModule = require('../src/game-voice-discord.js');
const gameVoiceCommands = gameVoiceModule.buildCommand().toJSON();
assert.equal(gameVoiceCommands.name, 'jatekvc');
assert.deepEqual(gameVoiceCommands.options.map(option => option.name), ['beallitas', 'jatek', 'panel', 'lista']);
const gameVoiceHu = (_en, hu) => hu;
const gameVoicePanel = gameVoiceModule.panelPayload(gameVoiceHu);
assert.equal(gameVoicePanel.components[0].toJSON().components[0].custom_id, 'game_voice:choose');
assert.deepEqual(gameVoicePanel.allowedMentions.parse, []);
const gameVoiceInteraction = { guildId: '123456789012345678', channelId: '123456789012345679', user: { id: '123456789012345680' } };
const gameVoiceAdd = gameVoiceModule.newGameModal(gameVoiceInteraction, gameVoiceHu).toJSON();
assert.equal(gameVoiceAdd.components.length, 4);
assert.deepEqual(gameVoiceAdd.components.map(label => label.component.custom_id), ['name', 'role', 'first', 'second']);
assert.equal(gameVoiceAdd.components[2].component.required, false);
const gameVoiceEdit = gameVoiceModule.newGameModal(gameVoiceInteraction, gameVoiceHu, {
  id: '12345678-1234-4123-8123-123456789012', name: 'Minecraft', role_id: '123456789012345681',
  first_name: 'Minecraft lobby', second_name: 'Minecraft 2'
}).toJSON();
assert.ok(gameVoiceEdit.custom_id.length <= 100 && gameVoiceEdit.custom_id.includes('save-12345678-1234-4123-8123-123456789012'));
assert.equal(gameVoiceEdit.components[0].component.value, 'Minecraft');
assert.equal(gameVoiceEdit.components[1].component.default_values[0].id, '123456789012345681');
assert.equal(gameVoiceEdit.components[2].component.value, 'Minecraft lobby');
assert.ok(read('src/interactions.js').includes('gameVoice.handleInteraction(interaction)'));
assert.ok(read('src/config.js').includes("require('./game-voice').SCHEMA"));
assert.ok(order.includes('src/game-voice.js') && order.includes('src/game-voice-discord.js'));

console.log('NEXA checks passed: ' + order.length + ' source modules, reproducible bundle, BELV permissions, mentions, shifts, and music panel controls.');
