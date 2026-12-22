const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../src/music-search');
const sources = require('../src/music-sources');
const music = require('../src/music');
const player = require('../src/music-player');

function gemini(t, reply) {
  const saved = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  t.after(() => {
    if (saved === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved;
  });
  return t.mock.method(global, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\//);
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    const text = JSON.stringify(reply(body.contents[0].parts[0].text));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });
  });
}

test('Gemini interprets a Hungarian request, selects actual catalog records and ignores conversation', async t => {
  const fetch = gemini(t, text => text === 'helló srácok' ? { music: false, query: '' } : { music: true, query: 'Azahriah Mind1' });
  const api = t.mock.method(sources, 'searchAudius', async () => [
    { title: 'Unrelated', artist: 'Elsewhere' },
    { title: 'Mind1 (remix)', artist: 'Azahriah', durationMs: 180000 },
    { title: 'Mind1', artist: 'Azahriah', durationMs: 175000 }
  ]);
  const result = await catalog.find('server', 'member', 'tedd be lécci az azariah mindegyet', true);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(api.mock.calls[0].arguments[0], 'Azahriah Mind1');
  assert.deepEqual(result.map(track => track.title), ['Mind1', 'Mind1 (remix)']);
  assert.equal(await catalog.find('server', 'member', 'helló srácok', true), null);
  await assert.rejects(catalog.find('server', 'member', 'https://example.com/song'), { status: 400 });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(api.mock.callCount(), 1);
});

test('Gemini failure falls back to literal search, and choices expire and cannot be replayed', async t => {
  gemini(t, () => { throw Error('provider unavailable'); });
  const hit = { title: 'My song', artist: 'Singer', url: 'https://audio.example.net/private' };
  const lookup = t.mock.method(sources, 'searchAudius', async () => [hit]);
  const tracks = await catalog.find('testguild', '1', 'My song');
  assert.equal(lookup.mock.calls[0].arguments[0], 'My song');
  const [picked, expired] = catalog.offer('testguild', '1', 'room', [tracks[0], tracks[0]]);
  assert.equal(JSON.stringify(picked).includes('private'), false);
  assert.throws(() => catalog.claim(picked.id, 'other', '1'), { status: 403 });
  assert.throws(() => catalog.claim(picked.id, 'testguild', '2'), { status: 403 });
  assert.equal(catalog.claim(picked.id, 'testguild', '1').track, hit);
  assert.throws(() => catalog.claim(picked.id, 'testguild', '1'), { status: 403 });
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 181000);
  assert.throws(() => catalog.claim(expired.id, 'testguild', '1'), { status: 403 });
});

test('Discord panel, raw title, slash search and dropdown work through the music handlers', async t => {
  const bot = { id: '100000000000000000' };
  const guildId = '100000000000000001';
  const channelId = '100000000000000002';
  const user = { id: '100000000000000003' };
  const message = {
    guildId, channelId, id: '100000000000000004', author: bot, embeds: [{ title: 'NEXA MUSIC' }],
    edit: async payload => { message.panel = payload; }
  };
  const channel = { id: channelId, guildId, type: 0, messages: { fetch: async () => message } };
  const client = { user: bot, guilds: { cache: new Map() } };
  const guild = { id: guildId, client, channels: { cache: new Map([[channelId, channel]]), fetch: async () => channel } };
  client.guilds.cache.set(guildId, guild);
  t.mock.method(player, 'getSettings', async () => ({ panelChannelId: channelId, panelMessageId: message.id }));
  t.mock.method(player, 'onChange', () => {});
  const search = t.mock.method(player, 'search', async () => [
    { id: 'bound-choice', title: 'Track one', artist: 'Artist', durationMs: 121000 }
  ]);
  await music.ensureMusicPanel(client);
  const buttons = message.panel.components.flatMap(row => row.toJSON().components);
  assert.ok(buttons.some(button => button.custom_id.startsWith('nexa_music:v2_search:')));
  let output;
  const post = {
    channelId, author: user, guild, channel, member: { voice: { channelId: 'room' } }, content: 'Track one',
    reply: async payload => { output = payload; }
  };
  await music.handleMusicMessage({ ...post, channelId: 'other' });
  await music.handleMusicMessage({ ...post, channel: { topic: 'nexabot-ticket|test' } });
  await music.handleMusicMessage({ ...post, content: 'https://example.net' });
  await music.handleMusicMessage({ ...post, author: bot, member: null });
  await music.handleMusicMessage({ ...post, content: 'Oké, köszi! 👍' });
  await music.handleMusicMessage({ ...post, reference:{messageId:'other'}, content:'Később megyek' });
  assert.equal(search.mock.callCount(), 0);
  assert.equal(await music.handleMusicMessage(post),true);
  assert.equal(search.mock.calls[0].arguments[3].plainMessage, true);
  assert.equal(output.allowedMentions.repliedUser, false);
  const interaction = {
    guildId, channelId, client, guild, message, user, commandName: 'zene',
    options: { getSubcommand: () => 'kereses', getString: () => 'Track one' },
    deferReply: async () => {}, editReply: async payload => { output = payload; }
  };
  await music.handleMusicCommand(interaction);
  const menu = output.components[0].toJSON().components[0];
  assert.equal(menu.options[0].value, 'bound-choice');
  assert.match(menu.options[0].description, /2:01/);
  const act = t.mock.method(player, 'act', async () => ({ current: { title: 'Track one' }, queue: [], status: 'playing' }));
  await music.handleMusicComponent({
    ...interaction, customId: menu.custom_id, values: ['bound-choice'],
    isButton: () => false, isStringSelectMenu: () => true
  });
  assert.deepEqual(act.mock.calls[0].arguments.slice(1), [user.id, 'play', { choice: 'bound-choice' }]);
  assert.match(output.content, /Track one/);
  const yt='https://youtu.be/u01aEH4QhbM';
  assert.equal(await music.handleMusicMessage({...post,content:yt}),true);
  assert.deepEqual(act.mock.calls.at(-1).arguments.slice(1),[user.id,'play',{input:yt,channelId:'room'}]);
  const radio='youtube.com/watch?v=iQlhqBomoXE&list=RDiQlhqBomoXE&start_radio=1';
  const beforePaste=act.mock.calls.length;
  assert.equal(await music.handleMusicMessage({...post,content:radio}),true);
  assert.deepEqual(act.mock.calls.at(-1).arguments.slice(1),[user.id,'play',{input:'https://www.youtube.com/watch?v=iQlhqBomoXE',channelId:'room'}]);
  for(const item of [{reference:{messageId:'reply'}},{channelId:'elsewhere'},{member:{}},{content:'check '+radio},{channel:{topic:'nexabot-ticket|test'}}]){
    await music.handleMusicMessage({...post,content:radio,...item});
  }
  assert.equal(act.mock.calls.length,beforePaste+1);
  const mod=t.mock.method(require('../src/platform-moderation'),'commandAccess',async()=>{});
  const modal={
    ...interaction,isButton:()=>false,isStringSelectMenu:()=>false,isModalSubmit:()=>true,
    customId:'nexa_music:submit_search:hu',fields:{getTextInputValue:()=>yt}
  };
  await music.handleMusicComponent(modal);
  assert.equal(mod.mock.calls.at(-1).arguments[0].commandName,'play');
  assert.equal(act.mock.calls.at(-1).arguments[3].input,yt);
  await music.handleMusicComponent({...modal,fields:{getTextInputValue:()=>radio}});
  assert.equal(act.mock.calls.at(-1).arguments[3].input,radio);
  await music.handleMusicCommand({...interaction,options:{getSubcommand:()=> 'kereses',getString:()=>radio}});
  assert.equal(act.mock.calls.at(-1).arguments[3].input,'https://www.youtube.com/watch?v=iQlhqBomoXE');
  act.mock.mockImplementationOnce(async()=>{throw Object.assign(new Error('unavailable'),{status:422,metadata:{artist:'Artist',title:'My track'}});});
  await music.handleMusicMessage({...post,content:radio});
  assert.equal(output.allowedMentions.repliedUser,false);
  assert.match(output.content,/Audius/);
  assert.equal(output.components[0].toJSON().components[0].options[0].value,'bound-choice');
  const file={id:'123456789012345678',name:'test.wav'};
  let shown;
  await music.handleMusicComponent({...interaction,isButton:()=>true,customId:'nexa_music:upload:hu',
    showModal:async value=>{shown=value.toJSON();}});
  assert.equal(shown.components[0].component.custom_id,'track');
  await music.handleMusicComponent({...modal,customId:shown.custom_id,fields:{getUploadedFiles:()=>({first:()=>file})}});
  assert.equal(act.mock.calls.at(-1).arguments[3].file,file);
  search.mock.mockImplementation(async()=>{ throw Object.assign(new Error('No matches'),{status:404}); });
  output=null;
  await music.handleMusicMessage({ ...post, content:'Este csatlakozom.' });
  assert.equal(output,null);
  await music.handleMusicMessage({ ...post, content:'Játszd le a Minta dalt' });
  assert.equal(output.content,'No matches');
});

test('a previous NEXA panel controls the player without moving the active panel or skipping permissions', async t => {
  const bot = { id: '110000000000000000' };
  const guildId = '110000000000000001';
  const channelId = '110000000000000002';
  const active = {
    author: bot, id: '110000000000000003', channelId, guildId, embeds: [{ title: 'NEXA MUSIC' }],
    edit: async () => {}
  };
  const channel = { id: channelId, guildId, type: 0, messages: { fetch: async () => active } };
  const client = { user: bot, guilds: { cache: new Map() } };
  const guild = { id: guildId, client, channels: { cache: new Map([[channelId, channel]]), fetch: async () => channel } };
  client.guilds.cache.set(guildId, guild);
  const settings = { panelChannelId: channelId, panelMessageId: active.id };
  t.mock.method(player, 'getSettings', async () => settings);
  t.mock.method(player, 'onChange', () => {});
  const access = t.mock.method(require('../src/platform-moderation'), 'commandAccess', async () => {});
  const act = t.mock.method(player, 'act', async () => ({ status: 'paused', queue: [] }));
  await music.ensureMusicPanel(client);
  const user = { id: '110000000000000004' };
  const old = { ...active, id: '110000000000000005' };
  let output;
  const interaction = {
    client, guild, guildId, channelId, user, message: old, customId: 'nexa_music:v2_toggle:hu',
    isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false,
    deferReply: async () => {}, editReply: async payload => { output = payload; },
    reply: async payload => { output = payload; }
  };
  await music.handleMusicComponent(interaction);
  assert.equal(access.mock.callCount(), 1);
  assert.deepEqual(act.mock.calls[0].arguments, [guild, user.id, 'toggle', {}]);
  assert.match(output.content, /szünetel/);
  assert.equal(output.components[0].toJSON().components[0].url, 'https://discord.com/channels/' + guildId + '/' + channelId + '/' + active.id);
  const current={...interaction, message:active, deferUpdate:t.mock.fn(async()=>{}),
    followUp:t.mock.fn(async()=>{}),deferReply:()=>assert.fail('duplicate response'),editReply:()=>assert.fail('must not edit panel')};
  await music.handleMusicComponent(current);
  assert.equal(act.mock.callCount(), 2);
  assert.equal(current.deferUpdate.mock.callCount(),1);
  assert.equal(current.followUp.mock.callCount(),0);
  await music.handleMusicComponent({ ...interaction, message: { ...old, author: user } });
  await music.handleMusicComponent({ ...interaction, message: { ...old, guildId: 'another' } });
  await music.handleMusicComponent({ ...interaction, message: { ...old, embeds: [{ title: 'Other panel' }] } });
  assert.equal(act.mock.callCount(), 2);
  const otherChannel = '110000000000000006';
  channel.permissionsFor = () => ({ has: () => false });
  await music.handleMusicComponent({
    ...interaction, member: { id: user.id }, channelId: otherChannel, message: { ...old, channelId: otherChannel }
  });
  assert.equal(act.mock.callCount(), 3);
  assert.equal(output.components, undefined, 'the shortcut must not reveal a hidden channel');
  access.mock.mockImplementation(async () => { throw Object.assign(new Error('Disabled'), { status: 403 }); });
  await music.handleMusicComponent(interaction);
  assert.equal(act.mock.callCount(), 3);
  assert.equal(output.content, 'Disabled');
  await music.handleMusicComponent(current);
  assert.equal(act.mock.callCount(),3);
  assert.equal(current.followUp.mock.calls[0].arguments[0].flags,64);
  assert.equal(current.followUp.mock.calls[0].arguments[0].content,'Disabled');
  access.mock.mockImplementation(async()=>{});
  for (const action of ['previous','skip','stop','volume_up','volume_down','loop','shuffle','leave']) {
    await music.handleMusicComponent({...current,customId:'nexa_music:v2_'+action+':hu'});
  }
  assert.equal(current.deferUpdate.mock.callCount(),10);
  assert.equal(current.followUp.mock.callCount(),1);
  act.mock.mockImplementation(async()=>({channelId:'restricted',volume:60}));
  await music.handleMusicComponent({...current,customId:'nexa_music:v2_volume_up:hu'});
  const hidden=current.followUp.mock.calls.at(-1).arguments[0];
  assert.equal(hidden.flags,64);
  assert.match(hidden.content,/60%/);
  act.mock.mockImplementation(async()=>({status:'error'}));
  await music.handleMusicComponent(current);
  assert.match(current.followUp.mock.calls.at(-1).arguments[0].content,/nem indult/);
});

test('each guild restores its own zene-parancs panel even if the same channel name exists elsewhere', async t => {
  const client = { user: { id: '120000000000000000' }, guilds: { cache: new Map() } };
  const edited = [];
  for (const id of ['120000000000000001', '120000000000000002']) {
    const channel = { id: id + '1', guildId: id, type: 0, name: 'zene-parancs' };
    const old = {
      id: id + '2', author: client.user, guildId: id, channelId: channel.id,
      embeds: [{ title: '🎵 NEXA zenevezérlő' }], edit: async () => edited.push(id)
    };
    channel.messages = { fetch: async () => [old] };
    client.guilds.cache.set(id, { id, client, channels: { cache: new Map([[channel.id, channel]]) } });
  }
  t.mock.method(player, 'getSettings', async () => ({}));
  t.mock.method(player, 'onChange', () => {});
  await music.ensureMusicPanel(client);
  assert.deepEqual(edited, [...client.guilds.cache.keys()]);
});

test('a panel outside the history window recovers on click after its saved message was deleted', async t => {
  const guildId = '130000000000000001';
  const channelId = '130000000000000002';
  const client = { user: { id: '130000000000000003' }, guilds: { cache: new Map() } };
  const user = { id: '130000000000000004' };
  const message = {
    author: client.user, id: '130000000000000005', channelId, guildId,
    embeds: [{ title: 'NEXA MUSIC' }], edit: t.mock.fn(async () => {})
  };
  const channel = { id: channelId, type: 0, guildId, name: 'music', messages: {
    fetch: async options => {
      if (options.message) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
      return [];
    }
  } };
  const guild = { id: guildId, client, channels: { cache: new Map([[channelId, channel]]), fetch: async () => channel } };
  client.guilds.cache.set(guildId, guild);
  t.mock.method(player, 'getSettings', async () => ({ panelChannelId: channelId, panelMessageId: '130000000000000006' }));
  t.mock.method(require('../src/platform-moderation'), 'commandAccess', async () => {});
  const act = t.mock.method(player, 'act', async () => ({ queue: [] }));
  const interaction = {
    client, guild, guildId, channelId, user, message, customId: 'nexa_music:v2_queue:hu',
    isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false,
    deferReply: async () => {}, editReply: t.mock.fn(async () => {})
  };
  await music.handleMusicComponent(interaction);
  await music.handleMusicComponent(interaction);
  assert.equal(act.mock.callCount(), 2);
  assert.equal(message.edit.mock.callCount(), 1);
  assert.equal(interaction.editReply.mock.calls[0].arguments[0].embeds[0].toJSON().title, 'NEXA MUSIC · Várólista');
});

test('Explicit title lookup coalesces only within the server and ranks the original over covers or partial matches',async t=>{
  const fetch=gemini(t,()=>{throw new Error('an exact lookup should not contact Gemini');});
  const api=t.mock.method(sources,'searchAudius',async()=>[
    {source:'audius',title:'Northern Lights (cover)',artist:'Mira'},
    {source:'audius',title:'Miracle Lights',artist:'Another artist'},
    {source:'audius',title:'Northern Lights',artist:'Mira'},
    {source:'audius',title:'Northern lights',artist:'Míra'}
  ]);
  const [a,b]=await Promise.all(['one','two'].map(user=>catalog.find('room-a',user,'Mira Northern Lights')));
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(api.mock.callCount(),1);
  assert.deepEqual(a.map(m=>m.title),['Northern Lights','Northern Lights (cover)']);
  a[0].durationMs=14;
  assert.equal(b[0].durationMs,undefined);
  await catalog.find('room-b','one','Mira Northern Lights');
  assert.equal(api.mock.callCount(),2);
  assert.equal(await catalog.find('room-b','one','password: test-private',true),null);
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(api.mock.callCount(),2);
});

test('Restricted voice room metadata stays off public panels and alternatives require an explicit pick',async t=>{
  const guildId='157000000000000000',voiceId='157000000000000001';
  const guild={id:guildId,roles:{everyone:{id:guildId}},channels:{cache:new Map([[voiceId,{
    id:voiceId,guildId,permissionsFor:()=>({has:()=>false})
  }]])}};
  t.mock.method(player,'activeRooms',()=>[{current:{title:'Private song'},queue:[{title:'Secret title'}],channelId:voiceId,connected:true}]);
  const panel=music.musicPanel(guild,'hu');
  assert.doesNotMatch(JSON.stringify(panel),/Private song|Secret title|157000000000000001/);
  const act=t.mock.method(player,'act',async()=>{throw Object.assign(new Error('metadata only'),{
    status:422,metadata:{title:'Northern Lights (Official Video)',artist:'Mira - Topic'}});});
  const search=t.mock.method(player,'search',async()=>[{id:'abc',title:'Northern Lights',artist:'Mira',durationMs:160000}]);
  const reply=await music.handleMusicCommand({user:{id:'157000000000000002'},guild,guildId,commandName:'zene',deferred:true,
    options:{getSubcommand:()=> 'lejatszas',getString:()=> 'https://youtu.be/12345678901',getChannel:()=>null},editReply:async payload=>payload});
  assert.equal(act.mock.callCount(),1);
  assert.equal(search.mock.calls[0].arguments[2],'Mira Northern Lights');
  assert.match(reply.content,/Audius/);
  assert.equal(reply.components.length,1);
});

test('Startup never creates a channel or publishes a new panel after its saved room disappeared',async t=>{
  const id='1461695326409719966',old='1582819715628142592';
  const client={user:{id:'151000000000000003'},guilds:{cache:new Map()}};
  const cache=new Map(),posts=[];
  const guild={id,client,channels:{cache,fetch:async()=>cache},members:{me:client.user}};
  client.guilds.cache.set(id,guild);
  const channel=(channelId,name,extra={})=>({id:channelId,name,guildId:id,type:0,permissionsFor:()=>({has:()=>true}),
    messages:{fetch:async()=>[]},send:async payload=>{
      posts.push({channelId,payload});
      return {id:'151000000000000008',author:client.user,channelId};
    },...extra});
  for (const [k,ch] of Object.entries({
    chat:channel('151000000000000001','general'),
    voice:channel('151000000000000002','🎵 Music Room',{type:2}),
    ticket:channel('151000000000000004','ᴢᴇɴᴇ',{topic:'nexabot-ticket|test'})
  })) cache.set(k,ch);
  const cfg={panelChannelId:old,panelMessageId:'151000000000000005'};
  t.mock.method(player,'getSettings',async()=>cfg);
  t.mock.method(player,'onChange',()=>{});
  await music.ensureMusicPanel(client);
  assert.equal(posts.length,0);
  cache.set('music',channel('151000000000000006','│・🕹️・・ᴢᴇɴᴇ'));
  cache.set('extra',channel('151000000000000007','Music-commands'));
  await music.ensureMusicPanel(client);
  assert.equal(posts.length,0);
  cache.delete('extra');
  await music.ensureMusicPanel(client);
  await music.ensureMusicPanel(client);
  assert.equal(posts.length,0);
  const channelId=cache.get('music').id;
  const edit=t.mock.fn(async()=>{});
  cache.get('music').messages.fetch=async()=>[{id:'151000000000000008',channelId,guildId:id,author:client.user,embeds:[{title:'NEXA MUSIC'}],edit}];
  await music.ensureMusicPanel(client);
  assert.equal(edit.mock.callCount(),1);
  assert.equal(posts.length,0);
});

test('The linked VINI title keeps Froppi and will not auto-play a remix or an unrelated artist',async t=>{
  const metadata={artist:'VINI',title:'VINI - RASTA G | FROPPI (Official Music Video)'};
  assert.equal(player.alternativeQuery({status:422,metadata}),'VINI RASTA G FROPPI');
  const cover={source:'audius',artist:'VINI',title:'Rasta G | Froppi (Remix)'};
  const other={source:'audius',artist:'Other',title:'VINI - RASTA G | FROPPI'};
  const exact={source:'audius',artist:'VINI',title:'Rasta G | Froppi'};
  const hit=t.mock.method(sources,'searchAudius',async()=>[cover,other]);
  assert.equal(await catalog.recording('test-other','actor',metadata),null);
  hit.mock.mockImplementation(async()=>[cover,other,exact]);
  assert.deepEqual(await catalog.recording('test-exact','actor',metadata),exact);
  assert.equal(hit.mock.calls[0].arguments[0],'vini rasta g froppi');
});

test('Padka without an available recording offers a safe browser handoff without a panel',async t=>{
  const id='147000000000000001';
  t.mock.method(require('../src/config'),'dashboardUrl',guild=>'https://nexa.example.org/dashboard/guild/'+guild);
  t.mock.method(player,'act',async()=>{throw Object.assign(new Error('metadata only'),{status:422,videoId:'9y_Qf_0inKk',
    metadata:{title:'T. Danny - Padka (Official Music Video)',artist:'T. Danny'}});});
  t.mock.method(player,'search',async()=>[]);
  const reply=await music.handleMusicCommand({user:{id:'147000000000000002'},guild:{id},guildId:id,commandName:'zene',deferred:true,
    options:{getSubcommand:()=> 'lejatszas',getString:()=> 'https://youtu.be/9y_Qf_0inKk?si=share',getChannel:()=>null},editReply:async payload=>payload});
  assert.match(reply.content,/Padka/);
  const buttons=reply.components[0].toJSON().components;
  assert.match(reply.content,/Watch Together/);
  assert.ok(reply.content.includes('`https://www.youtube.com/watch?v=9y_Qf_0inKk`'));
  assert.doesNotMatch(JSON.stringify(reply),/si=share/);
  assert.equal(buttons[0].url,'https://discord.com/application-directory/880218394199220334');
  assert.equal(buttons[1].url,'https://nexa.example.org/dashboard/guild/'+id+'/music/dj#video=9y_Qf_0inKk');
  assert.equal(buttons[2].url,'https://nexa.example.org/dashboard/guild/'+id+'/music#share=9y_Qf_0inKk');
  assert.match(buttons[3].custom_id,/upload/);
  assert.doesNotMatch(JSON.stringify(reply),/147000000000000002|googlevideo/);
});

test('Archive sees only normalized artist and title after a confirmed YouTube request misses Audius',async t=>{
  const meta={artist:'Joth - Topic',title:'Joth - Cyberpunk Moonlight Sonata (Official Audio)'};
  const match={source:'archive',artist:'Joth',title:'Cyberpunk Moonlight Sonata'};
  const archive=t.mock.method(sources,'searchArchive',async()=>match);
  const audius=t.mock.method(sources,'searchAudius',async()=>[]);
  assert.equal(await catalog.recording('no-video','actor',meta,{}),null);
  assert.equal(archive.mock.callCount(),0);
  assert.equal(await catalog.recording('private-guild','private-member',meta,{},'u01aEH4QhbM'),match);
  assert.deepEqual(archive.mock.calls[0].arguments,['joth','cyberpunk moonlight sonata']);
  audius.mock.mockImplementation(async()=>[{...match,source:'audius'}]);
  assert.equal((await catalog.recording('found','member',meta,{},'u01aEH4QhbM')).source,'audius');
  assert.equal(await catalog.recording('secret','member',{...meta,title:'secret@example.net'}, {},'u01aEH4QhbM'),null);
  assert.equal(archive.mock.callCount(),1);
  audius.mock.mockImplementation(async()=>{throw Error('offline');});
  assert.equal(await catalog.recording('unavailable','member',meta,{},'u01aEH4QhbM'),match);
  archive.mock.mockImplementation(async()=>{throw Error('timeout');});
  assert.equal(await catalog.recording('timeout','member',meta,{},'u01aEH4QhbM'),null);
});

test('Sign-in failure offers Watch Together even without a dashboard or a search provider',async t=>{
  const id='147000000000000001';
  t.mock.method(require('../src/config'),'dashboardUrl',()=>null);
  t.mock.method(player,'act',async()=>{throw Object.assign(new Error('metadata only'),{status:422,videoId:'9y_Qf_0inKk',
    loginRequired:true,metadata:{title:'T. Danny - Padka',artist:'T. Danny'}});});
  t.mock.method(player,'search',async()=>{throw Error('provider offline');});
  const reply=await music.handleMusicCommand({user:{id:'147000000000000002'},guild:{id},guildId:id,commandName:'music',deferred:true,
    options:{getSubcommand:()=> 'play',getString:()=> 'https://youtu.be/9y_Qf_0inKk?si=share',getChannel:()=>null},editReply:async payload=>payload});
  assert.match(reply.content,/requires sign-in/);
  assert.match(reply.content,/Watch Together/);
  assert.equal(reply.components[0].toJSON().components[0].url,'https://discord.com/application-directory/880218394199220334');
  assert.deepEqual(reply.allowedMentions,{parse:[]});
});

test('Link alternatives reuse local suggestions without Gemini or another remote search',async t=>{
  const ai=gemini(t,()=>({music:true,query:'Wrong'}));
  const cover={source:'audius',artist:'T. Danny',title:'Padka (cover)'};
  const api=t.mock.method(sources,'searchAudius',async()=>[cover]);
  t.mock.method(sources,'searchArchive',async()=>null);
  const meta={artist:'T. Danny',title:'T. Danny - Padka (Official Music Video)'};
  assert.equal(await catalog.recording('suggestions','actor',meta,{},'9y_Qf_0inKk'),null);
  const query=player.alternativeQuery({status:422,metadata:meta});
  assert.deepEqual(await catalog.find('suggestions','actor',query,false,{},true),[cover]);
  await assert.rejects(catalog.find('other-guild','actor',query,false,{},true),{status:404});
  assert.equal(api.mock.callCount(),1);
  assert.equal(ai.mock.callCount(),0);
});
