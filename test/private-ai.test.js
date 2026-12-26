'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {ChannelType}=require('discord.js');
const config=require('../src/config');

const OWNER='123456789012345678';
const OUTSIDER='123456789012345679';
const BOT='123456789012345680';

function fixtureGuild(id,name) {
  const members=new Map([[OWNER,{id:OWNER}]]);
  const everyone={id};
  const permission=allowed=>({has:()=>allowed});
  const channels=new Map([
    ['public',{id:'423456789012345678',name:name+' public',type:ChannelType.GuildText,rawPosition:1,permissionsFor:()=>permission(true)}],
    ['private',{id:'423456789012345679',name:'staff-only',type:ChannelType.GuildText,rawPosition:2,permissionsFor:target=>permission(target!==everyone)}],
    ['not-visible',{id:'423456789012345680',name:'hidden to requester',type:ChannelType.GuildText,rawPosition:3,permissionsFor:target=>permission(target===everyone)}],
    ['ticket',{id:'423456789012345681',name:'another ticket',type:ChannelType.GuildText,rawPosition:4,topic:'nexabot-ticket|test',permissionsFor:()=>permission(true)}]
  ]);
  return {id,name,available:true,roles:{everyone},members:{cache:members,fetch:async ({user})=>members.get(user)||null},channels:{cache:channels}};
}

test('Gemini handles real DM messages with per-server context and gated channel mentions',async t=>{
  process.env.BOT_OWNER_ID=OWNER;
  process.env.GEMINI_API_KEY='gemini-fixture';
  t.after(()=>{
    delete process.env.BOT_OWNER_ID;
    delete process.env.GEMINI_API_KEY;
  });
  const ai=require('../src/ai');
  const first=fixtureGuild('223456789012345678','Gaming Club');
  const second=fixtureGuild('223456789012345679','Közös Klub');
  const foreign=fixtureGuild('223456789012345680','Külső Világ');
  foreign.members.cache.clear();
  const client={user:{id:BOT},guilds:{cache:new Map([first,second,foreign].map(guild=>[guild.id,guild]))}};
  await config.setGuildConfig(first.id,{modules:{ai:false}});
  await config.setGuildConfig(second.id,{modules:{ai:true},channels:{ai:'323456789012345678'}});
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.match(url,/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
    assert.equal(options.headers['x-goog-api-key'],'gemini-fixture');
    const body=JSON.parse(options.body);
    assert.equal(body.generationConfig.responseMimeType,undefined);
    calls.push(body.contents);
    return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[
      {thought:true,text:'hidden model thoughts'},{text:'Itt a válasz a kérdésedre.'}
    ]}}]}),{status:200});
  });

  async function send(content,{id=OWNER,guild=null,type=guild?ChannelType.GuildText:ChannelType.DM,mention=false,topic=null,repliedUser=null}={}) {
    now+=6_000;
    const replies=[];
    const channel={id:'323456789012345678',type,topic,sendTyping:async()=>{}};
    await ai.handleAiMessage({content,guild,channel,client,author:{id,username:'Test user',bot:false},
      member:guild?.members.cache.get(id),mentions:{repliedUser,users:new Set(mention?[BOT]:[])},
      async reply(payload){replies.push(payload);}
    });
    for(const entry of replies) assert.deepEqual(entry.allowedMentions,{parse:[],repliedUser:false});
    return replies[0]?.content;
  }

  assert.match(await send('Adj egy rövid tippet a beszélgetéshez.'),/Itt a válasz/);
  assert.match(await send('Hogyan folytassam?'),/Itt a válasz/);
  assert.deepEqual(calls[1].map(turn=>turn.role),['user','model','user']);
  assert.doesNotMatch(JSON.stringify(calls[1]),/hidden model thoughts/);
  assert.match(await send('!új'),/Új beszélgetést/);
  await send('Segíts egy új beszélgetésben.');
  assert.equal(calls[2].length,1);

  const choices=await send('Milyen csatornák vannak a szerveren?');
  assert.match(choices,/Gaming Club/);
  assert.match(choices,/Közös Klub/);
  assert.doesNotMatch(choices,/Külső Világ/);
  assert.equal(calls.length,3);
  assert.match(await send('!szerver Gaming Club'),/ezt a szervert használom/);
  await send('Milyen csatornákat láthatok?');
  const privateScope=JSON.parse(calls.at(-1).at(-1).parts[0].text).server;
  assert.equal(privateScope.id,first.id);
  assert.deepEqual(privateScope.channels.map(channel=>channel.name),['Gaming Club public']);
  assert.equal(calls.at(-1).length,1);
  await send('És a Közös Klub szerveren?');
  const nextScope=JSON.parse(calls.at(-1).at(-1).parts[0].text).server;
  assert.equal(nextScope.id,second.id);
  assert.equal(calls.at(-1).length,1);
  second.members.cache.clear();
  const beforeDenied=calls.length;
  assert.match(await send('Még ott mit tudok csinálni?'),/nem elérhető/);
  assert.equal(calls.length,beforeDenied);
  assert.match(await send('!szerver '+foreign.id),/nem találtam közös szervert/);

  assert.match(await send('<@'+BOT+'> Milyen csatornáid vannak?',{guild:first,mention:true}),/Itt a válasz/);
  assert.equal(JSON.parse(calls.at(-1).at(-1).parts[0].text).server.id,first.id);
  second.members.cache.set(OWNER,{id:OWNER});
  const beforeQuiet=calls.length;
  for (const text of ['👍🏽','Oké, köszi!','Köszönöm szépen.','rendben','Thanks a lot!','👌']) {
    assert.equal(await send(text),undefined);
    assert.equal(await send('<@'+BOT+'> '+text,{guild:first,mention:true}),undefined);
    assert.equal(await send(text,{guild:second}),undefined);
  }
  assert.equal(await send('Mikor jössz?',{guild:second,repliedUser:{id:OUTSIDER}}),undefined);
  assert.equal(calls.length,beforeQuiet);
  assert.match(await send('Köszi, de továbbra sincs hang.'),/Itt a válasz/);
  assert.match(await send('Ezt így kell csinálni?',{guild:second}),/Itt a válasz/);
  const callCount=calls.length;
  assert.equal(await send('Ennek nem kell választ kapnia.',{guild:first}),undefined);
  assert.equal(await send('<@'+BOT+'> Meglévő ticket',{guild:first,mention:true,topic:'nexabot-ticket|test'}),undefined);
  assert.equal(await send('Nem egyszemélyes DM.',{type:ChannelType.GroupDM}),undefined);
  await send('Engedély nélküli kérés.',{id:OUTSIDER});
  assert.match(await send('AIza'+'X'.repeat(35)),/API-kulcs nélkül/);
  assert.equal(calls.length,callCount);
  // The new global grant is scoped to the enabled guild, even for the same member.
  second.members.cache.set(OUTSIDER,{id:OUTSIDER});
  first.members.cache.set(OUTSIDER,{id:OUTSIDER});
  assert.match(await send('Miért változhat az időjárás?',{id:OUTSIDER,guild:second}),/Itt a válasz/);
  const afterMember=calls.length;
  assert.equal(afterMember,callCount+1);
  await send('<@'+BOT+'> Hogyan készül a kenyér?',{id:OUTSIDER,guild:first,mention:true});
  await send('Mit jelent a szivárvány?',{id:OUTSIDER});
  await config.setOwnerSettings({aiGlobalAccess:false});
  await send('Hogyan épül fel egy felhő?',{id:OUTSIDER,guild:second});
  assert.equal(calls.length,afterMember);
  await config.setOwnerSettings({});
});

test('Only standalone acknowledgements are silent, while follow-up answers and questions pass through',()=>{
  const {isAcknowledgement}=require('../src/conversation-filter');
  for (const text of ['Okés :)','Rendben, köszi!','Got it, thank you very much','👍🏽','<:thanks:123456789012345678>'])
    assert.equal(isAcknowledgement(text),true,text);
  for (const text of ['oké?', 'Köszi, de nem megy', 'igen', 'nem', '4', '❓', 'Emberi ügyintézőt kérek', 'play Thanks'])
    assert.equal(isAcknowledgement(text),false,text);
});
