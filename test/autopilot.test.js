'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const config = require('../src/config');
const web = require('../src/platform-web');
const autopilot = require('../src/next-autopilot');

test('Autopilot limits context, scopes draft access, and uses approved active knowledge', async (t) => {
  const db = new PGlite();
  const owner = '123456789012345678';
  const guildId = '223456789012345678';
  const outsider = '323456789012345678';
  const otherGuild = '423456789012345678';
  const guild = { id: guildId, ownerId: owner };
  guild.members = {
    async fetch({ user }) {
      return { id: user, guild, user: { id: user, bot: false }, permissions: { has: () => false }, roles: { cache: new Map() } };
    }
  };
  t.after(() => db.close());
  process.env.NEXA_AUTOPILOT_GUILDS = guildId;
  process.env.OPENAI_API_KEY = 'test-fixture';
  process.env.NEXA_TICKET_AI_PROVIDER='openai';
  t.after(()=>delete process.env.NEXA_TICKET_AI_PROVIDER);
  process.env.BOT_OWNER_ID = owner;
  t.mock.method(config, 'moduleEnabled', () => true);
  t.mock.method(config, 'isAiAllowedUser', () => true);
  t.mock.method(config, 'dbQuery', async (sql, args) => {
    const response = await db.query(sql, args);
    return { ...response, rowCount: response.rows.length || response.affectedRows };
  });
  await db.exec(`
    CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,owner_id TEXT NOT NULL,
      category TEXT NOT NULL,status TEXT NOT NULL);
    CREATE TABLE nexabot_platform_requests(guild_id TEXT,actor_id TEXT,request_key TEXT,kind TEXT,payload_hash TEXT,
      status TEXT NOT NULL DEFAULT 'pending',result JSONB NOT NULL DEFAULT '{}',PRIMARY KEY(guild_id,request_key));
    CREATE TABLE nexabot_audit_logs(action TEXT,actor_id TEXT,guild_id TEXT,target_id TEXT,metadata JSONB);
    CREATE TABLE nexabot_ticket_messages(id BIGSERIAL PRIMARY KEY,guild_id TEXT,ticket_id BIGINT,author_id TEXT,
      content TEXT,internal BOOLEAN NOT NULL DEFAULT FALSE,state TEXT NOT NULL DEFAULT 'sent');
    INSERT INTO nexabot_tickets(guild_id,owner_id,category,status) VALUES
      ('${guildId}','${outsider}','help','open'), ('${otherGuild}','${outsider}','help','open');
    INSERT INTO nexabot_ticket_messages(guild_id,ticket_id,author_id,content,internal,state) VALUES
      ('${guildId}',1,'${outsider}','Beállítási segítség kell captain@example.com https://example.com/token',FALSE,'sent'),
      ('${guildId}',1,'${owner}','Staff belső jegyzet',TRUE,'sent'),
      ('${guildId}',1,'${owner}','Törölt üzenet',FALSE,'deleted'),
      ('${otherGuild}',2,'${outsider}','Másik szerver adata',FALSE,'sent');
  `);
  await db.exec(`
    ALTER TABLE nexabot_tickets ADD COLUMN channel_id TEXT;
    ALTER TABLE nexabot_tickets ADD COLUMN claimed_by TEXT;
    ALTER TABLE nexabot_tickets ADD COLUMN locked BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE nexabot_tickets ADD COLUMN first_response_at TIMESTAMPTZ;
    ALTER TABLE nexabot_tickets ADD COLUMN form_data JSONB;
    ALTER TABLE nexabot_tickets ADD COLUMN agent_role_ids JSONB;
    ALTER TABLE nexabot_ticket_messages ADD COLUMN discord_message_id TEXT;
    ALTER TABLE nexabot_ticket_messages ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  `);
  await db.exec(require('../src/next-schema'));
  const session = { user: { id: owner }, language: 'hu', csrf: 'session' };
  const submit = (view, action, values) => web.post(guild, session, view, new URLSearchParams({ action, ...values }));
  const entry = { title: 'Elfelejtett beállítási lépés', answer: 'Nyisd meg a beállításlapot.', requestKey: 'entry-one' };
  await assert.rejects(submit('knowledge', 'autopilot-publish', entry), { status: 400 });
  await submit('knowledge', 'autopilot-publish', { ...entry, approved: 'true' });
  await submit('knowledge', 'autopilot-publish', {
    title: 'Kivont régi eljárás', answer: 'Ezt már nem alkalmazzuk.', requestKey: 'entry-retired', approved: 'true'
  });
  await submit('knowledge', 'autopilot-retire', { id: '2' });
  assert.equal((await autopilot.knowledge(guild, owner)).length, 1);

  let calls = 0;
  let automatedCalls = 0;
  const questions=[];
  const automaticContexts=[];
  let autoResult={action:'article',language:'hu',articleId:'1',message:''};
  let providerError=null;
  const modelFetch=t.mock.method(globalThis, 'fetch', async (_url, request) => {
    if(JSON.parse(request.body).text.format.name==='nexa_ticket_auto') {
      automatedCalls++;
      const context=JSON.parse(JSON.parse(request.body).input).context;
      automaticContexts.push(context);
      questions.push(context.question);
      if (providerError) return new Response(JSON.stringify({error:{code:providerError}}),{
        status:429,headers:{'retry-after':'35','content-type':'application/json'}
      });
      return new Response(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(autoResult)}]}]}));
    }
    calls++;
    const input = JSON.parse(JSON.parse(request.body).input);
    assert.deepEqual(input.context.messages, [{ speaker: 'requester', text: 'Beállítási segítség kell [redacted] [redacted]' }]);
    assert.deepEqual(input.context.articles.map(article => article.id), ['1']);
    return new Response(JSON.stringify({ status: 'completed', output: [{ content: [{
      type: 'output_text',
      text: JSON.stringify({ content: '<script> Átadás szükséges.', reason: 'Ellenőrizni kell.', needsHuman: true, articleIds: ['1'] })
    }] }] }));
  });
  const input = { mode: 'summary', requestKey: 'copilot-1', consent: 'true' };
  await assert.rejects(submit('tickets/1', 'autopilot-generate', { ...input, consent: 'false' }), { status: 400 });
  await assert.rejects(submit('tickets/2', 'autopilot-generate', input), { status: 404 });
  const { copilotId } = await submit('tickets/1', 'autopilot-generate', input);
  assert.deepEqual(await submit('tickets/1', 'autopilot-generate', input), { copilotId });
  assert.equal(calls, 1);
  assert.equal((await autopilot.getDraft(guild, owner, 1, copilotId)).needsHuman, true);
  assert.equal(await autopilot.getDraft(guild, owner, 1, '2'), null);
  await assert.rejects(autopilot.getDraft(guild, outsider, 1, copilotId), { status: 403 });
  const copilot = require('../src/next-autopilot-web');
  const html = await copilot.copilot(guild, session, { id: 1, status: 'open' },
    new URLSearchParams({ copilot: copilotId }), () => '<form>');
  assert.match(html, /Emberi ügyintézés szükséges/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Privát piszkozat/);
  assert.equal((await db.query('SELECT COUNT(*)::int AS count FROM nexabot_ticket_messages')).rows[0].count, 4);
  await db.exec("UPDATE nexabot_autopilot_drafts SET created_at=NOW()-INTERVAL '25 hours'");
  assert.equal(await autopilot.getDraft(guild, owner, 1, copilotId), null);
  process.env.NEXA_AUTOPILOT_AUTO_GUILDS = '*';
  const automatic=require('../src/next-ticket-autopilot');
  const channelId='523456789012345678',staff='623456789012345678';
  await db.query("UPDATE nexabot_tickets SET category='support', channel_id=$1 WHERE id=1",[channelId]);
  const sent=[];
  const channel={id:channelId,guild,topic:'nexabot-ticket|'+outsider+'|support',isTextBased:()=>true,
    permissionsFor:()=>({has:()=>true}),async send(message){sent.push(message);return {id:String(sent.length)};}};
  guild.roles={cache:new Map([[staff,{mentionable:true}]])};
  guild.members.me={id:'723456789012345678'};
  guild.channels={fetch:async()=>channel};
  const client={guilds:{cache:new Map([[guildId,guild]])}};
  const ticket=(await db.query('SELECT * FROM nexabot_tickets WHERE id=1')).rows[0];
  await automatic.announceOpen(channel,ticket,[staff,staff,guildId]);
  assert.deepEqual(sent[0].allowedMentions,{parse:[],roles:[staff]});
  await automatic.handle({customId:'ticket-ai:allow',guildId,channelId,channel,user:{id:outsider},id:'823456789012345678',
    async deferUpdate(){},async followUp(){assert.fail('no duplicate confirmation after the ticket notice');}});
  assert.match(sent[1].content,/Miben segíthetek/);
  await db.query(`INSERT INTO nexabot_ticket_messages(guild_id,ticket_id,author_id,content,discord_message_id)
      VALUES($1,1,$2,'A beállítási segítség kell.','message-open')`,[guildId,outsider]);
  // A new message starts processing without waiting for platform-jobs.
  const instantClient={...client,isReady:()=>true};
  await automatic.enqueue(guildId,'message-open',instantClient);
  await automatic.enqueue(guildId,'message-open',instantClient);
  for (let n=0;n<100 && sent.length<3;n++) await new Promise(resolve=>setTimeout(resolve,30));
  assert.match(sent[2].content,/Nyisd meg a beállításlapot/);
  await automatic.enqueue(guildId,'message-open');
  await automatic.tick(client);
  assert.equal(automatedCalls,1);
  assert.equal(sent.length,3);
  await sendQuestion('message-thanks','Rendben, köszi szépen! 👍🏽');
  await automatic.tick(client);
  assert.equal(automatedCalls,1);
  assert.equal(sent.length,3);
  const acknowledged=await automatic.reviewState(guildId,1);
  assert.equal(acknowledged.status,'active');
  assert.equal(acknowledged.responses,1);
  assert.equal(acknowledged.last_reason,'acknowledged');
  await db.query(`INSERT INTO nexabot_ticket_messages(guild_id,ticket_id,author_id,content,discord_message_id)
      VALUES($1,1,$2,'Visszatérítés és fizetés','message-sensitive')`,[guildId,outsider]);
  await automatic.enqueue(guildId,'message-sensitive');
  // A trailing reaction in the same batch must not hide a request for help.
  await sendQuestion('message-thanks-2','👍');
  assert.match(sent[3].content,/emberi ügyintéző/);
  assert.equal((await automatic.reviewState(guildId,1)).status,'human');
  assert.equal(automatedCalls,1);

  const {ticketOpeningModal,handleTicketOperations}=require('../src/ticket-operations');
  const modal=ticketOpeningModal('support','gateway',{},'hu',true).toJSON();
  assert.equal(modal.custom_id,'ticket_open:support:gateway:openai');
  assert.equal(modal.components.length,1);
  assert.equal(modal.components[0].component.custom_id,'content');
  assert.equal(modal.components[0].description,undefined);
  const openingQuestion='Részletes előzmények. '.repeat(60)+'Mi a módja annak, hogy átállítsam az opciót?';
  let openingOptions;
  const supportGuild=require('../src/constants').SUPPORT_GUILD_ID;
  const supportConfig=config.getGuildConfig(supportGuild);
  await config.setGuildConfig(supportGuild,{...supportConfig,modules:{...supportConfig.modules,tickets:true}});
  // The language gate is covered with a Discord guild fixture in support-languages.test.js.
  // This scenario isolates consent on an already authorized support panel.
  t.mock.method(require('../src/support-languages'),'canOpen',(interaction,type)=>interaction.guildId===supportGuild && type==='support');
  const submitOpening=async (customId,fields={})=>{
    await handleTicketOperations({customId,guildId:supportGuild,guild,
      fields:{getTextInputValue:()=>openingQuestion,...fields}},
      async (_interaction,_type,_details,options)=>{openingOptions=options;});
    return openingOptions;
  };
  assert.equal((await submitOpening('ticket_open:support:gateway')).aiConsent,false);
  assert.equal((await submitOpening('ticket_open:support:gateway:gemini')).aiConsent,false);
  const oldFields={fields:new Map([['ai_consent',false]]),getCheckbox:()=>false};
  assert.equal((await submitOpening('ticket_open:support:gateway',oldFields)).aiConsent,false);
  assert.equal((await submitOpening('ticket_open:support:gateway',{...oldFields,getCheckbox:()=>true})).aiConsent,true);
  assert.equal((await submitOpening(modal.custom_id)).aiConsent,true);
  assert.equal(openingOptions.metadata.content,openingQuestion);
  await db.query("DELETE FROM nexabot_autopilot_sessions WHERE ticket_id=1");
  await db.query("UPDATE nexabot_tickets SET form_data=$1,agent_role_ids=$2 WHERE id=1",[openingOptions.metadata,JSON.stringify([staff])]);
  const opened=(await db.query('SELECT * FROM nexabot_tickets WHERE id=1')).rows[0];
  assert.equal(await automatic.start(guildId,opened,openingOptions.aiConsent),true);
  assert.equal(await automatic.start(guildId,opened,openingOptions.aiConsent),false);
  await automatic.announceOpen(channel,opened,[staff],{started:true});
  assert.deepEqual(sent.at(-1).allowedMentions.roles,[staff]);
  assert.deepEqual(sent.at(-1).components[0].toJSON().components.map(button=>button.custom_id),['ticket-ai:stop']);
  await automatic.tick(client);
  assert.equal(questions.at(-1),openingQuestion,'opening description alone is sent to the AI after consent');
  const aiReply=sent.at(-1);
  assert.match(aiReply.content,/Nyisd meg a beállításlapot/);
  assert.doesNotMatch(aiReply.content,/Ez megoldotta|Did this solve/);
  assert.deepEqual(aiReply.components[0].toJSON().components.map(button=>button.custom_id),['ticket-ai:stop']);
  await automatic.tick(client);
  assert.equal(automatedCalls,2,'the opening question does not run twice');
  await automatic.handle({customId:'ticket-ai:stop',guildId,channelId,channel,user:{id:outsider},id:'923456789012345678',
    async deferUpdate(){},async followUp(){assert.fail('no duplicate confirmation after the ticket notice');}});
  assert.equal((await automatic.reviewState(guildId,1)).status,'human');
  assert.deepEqual(sent.at(-1).allowedMentions.roles,[staff]);

  await db.exec("DELETE FROM nexabot_autopilot_sessions WHERE ticket_id=1; UPDATE nexabot_autopilot_knowledge SET retired_at=NOW();");
  const noKnowledgeQuestion='Nem hallom a többieket a Discord hangcsatornáján.';
  await db.query("UPDATE nexabot_tickets SET form_data=$1 WHERE id=1",[{content:noKnowledgeQuestion}]);
  autoResult={action:'guidance',language:'hu',articleId:'',message:'Ellenőrizd a kimeneti eszközt a Discord hangbeállításaiban.'};
  assert.equal(await automatic.start(guildId,opened,true),true);
  await automatic.tick(client);
  assert.equal(questions.at(-1),noKnowledgeQuestion);
  assert.match(sent.at(-1).content,/Ellenőrizd a kimeneti eszközt/);
  assert.equal((await automatic.reviewState(guildId,1)).status,'active');
  assert.deepEqual(sent.at(-1).components[0].toJSON().components.map(button=>button.custom_id),['ticket-ai:stop']);

  async function sendQuestion(token,content) {
    await db.query(`INSERT INTO nexabot_ticket_messages(guild_id,ticket_id,author_id,content,discord_message_id)
      VALUES($1,1,$2,$3,$4)`,[guildId,outsider,content,token]);
    await automatic.enqueue(guildId,token);
    await automatic.tick(client);
  }
  autoResult={action:'clarify',language:'hu',articleId:'',message:'A böngészőben vagy az asztali alkalmazásban használod a Discordot?'};
  await db.query('UPDATE nexabot_autopilot_sessions SET responses=4 WHERE ticket_id=1');
  await sendQuestion('message-more','Még mindig nem hallom őket.');
  assert.match(sent.at(-1).content,/asztali alkalmazásban/);
  assert.deepEqual(automaticContexts.at(-1).messages,[
    {speaker:'requester',text:noKnowledgeQuestion},
    {speaker:'assistant',text:'Ellenőrizd a kimeneti eszközt a Discord hangbeállításaiban.'}
  ]);
  providerError='rate_limit_exceeded';
  const sentBeforeRetry=sent.length;
  await sendQuestion('message-provider-down','A böngészőt használom.');
  const delayed=(await db.query("SELECT pending_id,retry_attempts,retry_at>NOW() AS waiting FROM nexabot_autopilot_sessions WHERE ticket_id=1")).rows[0];
  assert.ok(delayed.pending_id);
  assert.equal(delayed.retry_attempts,1);
  assert.equal(delayed.waiting,true);
  assert.equal(sent.length,sentBeforeRetry);
  const callsBeforeRetry=automatedCalls;
  await automatic.tick(client);
  assert.equal(automatedCalls,callsBeforeRetry);
  await db.query("UPDATE nexabot_autopilot_sessions SET retry_at=NOW() WHERE ticket_id=1");
  providerError=null;
  await automatic.tick(client);
  assert.equal(automatedCalls,callsBeforeRetry+1);
  assert.match(sent.at(-1).content,/asztali alkalmazásban/);
  providerError='insufficient_quota';
  await sendQuestion('message-quota-exhausted','A mikrofon beállításaiban merre menjek most?');
  assert.match(sent.at(-1).content,/átmenetileg nem elérhető/);
  assert.equal((await db.query("SELECT retry_at FROM nexabot_autopilot_sessions WHERE ticket_id=1")).rows[0].retry_at,null);
  assert.equal((await automatic.reviewState(guildId,1)).status,'active');
  assert.deepEqual(sent.at(-1).components[0].toJSON().components.map(button=>button.custom_id),['ticket-ai:stop']);

  guild.roles.everyone={id:guildId};
  const publicId='633456789012345678',privateId='733456789012345678';
  const publicChannel={id:publicId,type:0,rawPosition:1,permissionsFor:()=>({has:()=>true})};
  const privateChannel={id:privateId,type:0,rawPosition:2,permissionsFor:role=>({has:()=>role.id!==guildId})};
  guild.channels.cache=new Map([[publicId,publicChannel],[privateId,privateChannel]]);
  await db.query("DELETE FROM nexabot_autopilot_sessions WHERE ticket_id=1");
  await db.query("UPDATE nexabot_tickets SET form_data=$1 WHERE id=1",[{content:'Mit lehet a szerveren csinálni?'}]);
  assert.equal(await automatic.start(guildId,opened,true),true);
  await automatic.tick(client);
  assert.match(sent.at(-1).content,new RegExp(publicId));
  assert.doesNotMatch(sent.at(-1).content,new RegExp(privateId));
  assert.equal((await automatic.reviewState(guildId,1)).status,'active');
  assert.match(sent.at(-1).content,/NEXA · Szerverinfó/);

  await db.query("UPDATE nexabot_autopilot_knowledge SET retired_at=NULL WHERE id=1");
  await sendQuestion('message-exact-article','Elfelejtett beállítási lépés?');
  assert.match(sent.at(-1).content,/NEXA · Tudásbázis/);
  assert.match(sent.at(-1).content,/Nyisd meg a beállításlapot/);

  process.env.NEXA_TICKET_AI_PROBE='test-provider';
  t.after(() => delete process.env.NEXA_TICKET_AI_PROBE);
  const callsBeforeProbe=automatedCalls;
  await automatic.tick(client);
  await automatic.tick(client);
  assert.equal(automatedCalls,callsBeforeProbe+1);
  const storedProbe=(await db.query("SELECT result FROM nexabot_platform_requests WHERE request_key='ticket-ai-probe:test-provider'")).rows[0].result;
  assert.deepEqual(storedProbe,{outcome:'failed',provider:'openai',status:429,code:'insufficient_quota'});

  const gamingId='1461695326409719966';
  let edited;
  const bot={id:'223456789012345679'};
  const gaming = {id:gamingId,name:'Gaming Community',preferredLocale:'hu',members:{cache:new Map()}};
  const existingChannel={messages:{async fetch(id){
    assert.equal(id,'old-card');
    return {author:bot,async edit(payload){edited=payload;}};
  }}};
  gaming.channels={cache:new Map([['gaming-ticket',existingChannel]])};
  await db.exec("ALTER TABLE nexabot_tickets ADD COLUMN control_message_id TEXT");
  await db.query("INSERT INTO nexabot_tickets(id,guild_id,owner_id,category,status,channel_id,control_message_id,form_data) VALUES(92,$1,$2,'support','open','gaming-ticket','old-card',$3)",
    [gamingId,outsider,{content:'Mit lehet a szerveren csinálni?'}]);
  const sync = await require('../src/ticket-operations').syncAllTicketMessages({
    user:bot,guilds:{cache:new Map([[gamingId,gaming]])}
  });
  assert.deepEqual(sync,{checked:1,failed:0});
  assert.match(edited.components[0].toJSON().components[0].content,/NX-92/);
  assert.match(edited.components[0].toJSON().components[0].content,/Mit lehet a szerveren csinálni/);

  delete process.env.NEXA_TICKET_AI_PROVIDER;
  process.env.GEMINI_API_KEY='gemini-test-fixture';
  t.after(() => delete process.env.GEMINI_API_KEY);
  const provider=require('../src/ticket-ai-provider');
  assert.equal(provider.providerName(),'Google Gemini');
  const geminiModal=ticketOpeningModal('support','guild',{},'hu',true).toJSON();
  assert.equal(geminiModal.custom_id,'ticket_open:support:guild:gemini');
  assert.equal(geminiModal.components.length,1);
  assert.equal(geminiModal.components[0].description,undefined);

  const geminiInputs=[];
  modelFetch.mock.mockImplementation(async (url, request) => {
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    assert.equal(request.headers['x-goog-api-key'],'gemini-test-fixture');
    assert.equal(request.headers.Authorization,undefined);
    const body=JSON.parse(request.body);
    assert.equal(body.generationConfig.responseMimeType,'application/json');
    const schema=body.generationConfig.responseJsonSchema;
    const {prompt,context}=JSON.parse(body.contents[0].parts[0].text);
    geminiInputs.push(context);
    const output=Object.hasOwn(schema.properties,'content')
      ? {content:'A kérdező hangbeállításokról érdeklődik.',needsHuman:false,reason:'',articleIds:[]}
      : {action:'guidance',language:'hu',articleId:'',message:'A Hang és videó beállításoknál válaszd ki a mikrofont.'};
    assert.ok(prompt.length>0);
    return new Response(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[
      {thought:true,text:'internal reasoning'},
      {text:JSON.stringify(output)}
    ]}}]}),{status:200});
  });

  await db.query("DELETE FROM nexabot_autopilot_sessions WHERE ticket_id=1");
  const geminiQuestion='Nem működik a mikrofon a Discordban.';
  await db.query("UPDATE nexabot_tickets SET form_data=$1 WHERE id=1",[{content:geminiQuestion}]);
  assert.equal(await automatic.start(guildId,opened,true),true);
  process.env.NEXA_TICKET_AI_PROBE='gemini:synthetic-gemini';
  await automatic.tick(client);
  assert.deepEqual(geminiInputs.map(input=>input.question),['Hogyan válthatok mikrofont a Discordban?',geminiQuestion]);
  assert.match(sent.at(-1).content,/A Hang és videó beállításoknál/);
  assert.doesNotMatch(sent.at(-1).content,/internal reasoning/);
  assert.equal((await automatic.reviewState(guildId,1)).status,'active');
  assert.deepEqual((await db.query("SELECT result FROM nexabot_platform_requests WHERE request_key='ticket-ai-probe:gemini:synthetic-gemini'")).rows[0].result,
    {outcome:'answered',provider:'gemini',language:'hu'});

  const newDraft=await submit('tickets/1','autopilot-generate',{mode:'summary',consent:'true',requestKey:'copilot-gemini'});
  assert.match((await autopilot.getDraft(guild,owner,1,newDraft.copilotId)).content,/hangbeállításokról/);
  assert.equal(geminiInputs[2].messages.some(message=>message.text.includes('STAFF')),false);
});


test('Gaming Community tickets open with a compact card and keep the controls', () => {
  const { ActionRowBuilder,ButtonBuilder,ButtonStyle,MessageFlags } = require('discord.js');
  const claimant = new ButtonBuilder().setCustomId('ticket_claim').setLabel('Felvétel').setStyle(ButtonStyle.Primary);
  const controls = [new ActionRowBuilder().addComponents(claimant)];
  const guild = { id:'1461695326409719966',name:'Gaming Community',preferredLocale:'hu' };
  const rendered = require('../src/next-design').ticket({
    id:92,owner_id:'1221443482829193270',subject:'Általános segítségkérés',category:'support',
    status:'closed',priority:'normal',form_data:{content:'Mit lehet a szerveren csinálni?'}
  },guild,controls);
  assert.equal(rendered.flags,MessageFlags.IsComponentsV2);
  const card = rendered.components[0].toJSON();
  assert.equal(card.components.length,2);
  assert.match(card.components[0].content,/NX-92.*Általános segítségkérés/);
  assert.match(card.components[0].content,/Mit lehet a szerveren csinálni\?/);
  assert.doesNotMatch(card.components[0].content,/Ügyfélprofil|Ügyintézési|1221443482829193270/i);
  assert.equal(card.components[1].components[0].disabled,true);
  assert.deepEqual(rendered.allowedMentions,{parse:[]});
});


test('Gemini ticket provider handles quota and validates finish reasons without sending errors to another provider', async (t) => {
  const provider = require('../src/ticket-ai-provider');
  const options = {prompt:'only a test',context:{},schema:{type:'object'},instructions:'fixture'};
  process.env.GEMINI_API_KEY='gemini-fixture';
  process.env.NEXA_TICKET_AI_PROVIDER='gemini';
  t.after(() => { delete process.env.GEMINI_API_KEY; delete process.env.NEXA_TICKET_AI_PROVIDER; });
  let response;
  const fetch=t.mock.method(globalThis,'fetch',async (url) => {
    assert.match(url,/generativelanguage\.googleapis\.com/);
    return response;
  });
  response=new Response(JSON.stringify({error:{status:'RESOURCE_EXHAUSTED',message:'quota zero, limit: 0'}}),{status:429});
  await assert.rejects(provider.requestTicketPlan(options),{providerStatus:429,providerCode:'insufficient_quota'});
  response=new Response(JSON.stringify({error:{status:'RESOURCE_EXHAUSTED',details:[
    {'@type':'type.googleapis.com/google.rpc.RetryInfo',retryDelay:'34.2s'}
  ]}}),{status:429});
  await assert.rejects(provider.requestTicketPlan(options),{providerStatus:429,providerCode:'rate_limit_exceeded',retryAfter:35});
  response=new Response(JSON.stringify({candidates:[{finishReason:'MAX_TOKENS',content:{parts:[{text:'{}'}]}}]}));
  await assert.rejects(provider.requestTicketPlan(options),{status:503});
  assert.equal(fetch.mock.callCount(),3);
  fetch.mock.mockImplementation(async url => {
    assert.equal(url,'https://api.openai.com/v1/responses');
    return new Response(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:'{}'}]}]}));
  });
  assert.deepEqual(await require('../src/next-intelligence').requestPlan({...options,name:'nexa_configuration_plan'}),{});
  assert.equal(fetch.mock.callCount(),4);
  delete process.env.GEMINI_API_KEY;
  assert.equal(provider.selectedProvider(),null);
  await assert.rejects(provider.requestTicketPlan(options),{status:503});
  assert.equal(fetch.mock.callCount(),4);
});

test('Ticket controls refresh the panel once, but staff still receive private warnings and errors',async t=>{
  const { handleTicketOperations }=require('../src/ticket-operations');
  const ownerId='231234567890123456',guildId='231234567890123457',channelId='231234567890123458';
  const guild={id:guildId,ownerId,roles:{cache:new Map()},name:'Quiet tickets'};
  guild.members={me:{id:'231234567890123459'},fetch:async({user})=>({id:user,guild,roles:{cache:new Map()}})};
  const ticket={id:1,category:'support',status:'open',revision:1,guild_id:guildId,channel_id:channelId,
    owner_id:'231234567890123460',control_message_id:'control',form_data:{language:'hu',content:'Help me with audio.'}};
  t.mock.method(config,'dbQuery',async sql=>{
    if (sql.startsWith('UPDATE nexabot_tickets SET status=')) ticket.status='pending';
    return {rowCount:1,rows:[ticket]};
  });
  t.mock.method(require('../src/next-design'),'load',async()=>{});
  const edit=t.mock.fn(async()=>{});
  const channel={id:channelId,guild,name:'ticket',permissionOverwrites:{edit:async()=>{}},
    messages:{fetch:async()=>({author:guild.members.me,edit,id:'control'})}};
  const i={customId:'ticket_pending',guildId,channelId,guild,channel,user:{id:ownerId},
    deferUpdate:t.mock.fn(async()=>{}),followUp:t.mock.fn(async()=>{})};
  await handleTicketOperations(i);
  assert.equal(i.deferUpdate.mock.callCount(),1);
  assert.equal(edit.mock.callCount(),1);
  assert.equal(ticket.status,'pending');
  assert.equal(i.followUp.mock.callCount(),0);
  channel.permissionOverwrites.edit=async()=>{throw new Error('test failure');};
  await handleTicketOperations({...i,customId:'ticket_claim'});
  assert.equal(i.followUp.mock.calls[0].arguments[0].flags,64);
  assert.match(i.followUp.mock.calls[0].arguments[0].content,/test failure/);
  await handleTicketOperations({...i,user:{id:ticket.owner_id}});
  assert.equal(i.followUp.mock.calls[1].arguments[0].flags,64);
  assert.match(i.followUp.mock.calls[1].arguments[0].content,/staff/);
});
