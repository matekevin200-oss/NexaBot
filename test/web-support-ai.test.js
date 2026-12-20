'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const config = require('../src/config');
const autopilot = require('../src/next-ticket-autopilot');
const ai = require('../src/web-support-ai');
const power = require('../src/next-power');
const { SUPPORT_GUILD_ID } = require('../src/constants');

test('web support AI keeps the conversation private, replies to its question, and honours handoff and pause', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  t.mock.method(config, 'dbQuery', async (sql, args) => {
    const result = await db.query(sql, args);
    return { ...result, rowCount:result.rows.length || result.affectedRows };
  });
  t.mock.method(autopilot,'enabled', guildId => guildId === SUPPORT_GUILD_ID);
  const pause = t.mock.method(power, 'isPaused', () => false);
  await db.exec(`
    CREATE TABLE nexabot_web_support_tickets (
      id BIGSERIAL PRIMARY KEY,user_id TEXT,subject TEXT,category TEXT,priority TEXT DEFAULT 'normal',
      status TEXT DEFAULT 'open',assigned_to TEXT,first_response_at TIMESTAMPTZ,updated_at TIMESTAMPTZ,
      username TEXT,form_data JSONB,discord_state TEXT,client_key TEXT,input_hash TEXT,channel_id TEXT,control_message_id TEXT
    );
    CREATE TABLE nexabot_web_support_messages (
      id BIGSERIAL PRIMARY KEY,ticket_id BIGINT REFERENCES nexabot_web_support_tickets(id),
      author_id TEXT,author_name TEXT,source TEXT,content TEXT,internal BOOLEAN NOT NULL DEFAULT FALSE,
      discord_state TEXT DEFAULT 'synced',discord_message_id TEXT
    );
    CREATE TABLE nexabot_ticket_open_locks (scope_key TEXT PRIMARY KEY,lease_token TEXT,expires_at TIMESTAMPTZ);
    ${require('../src/web-support-ai-schema')}
    ${require('../src/web-support-ai-schema')}
    INSERT INTO nexabot_web_support_tickets(user_id,subject,category,ai_state) VALUES
      ('requester','Voice issue','technical','active'),('someone','Other ticket','technical','off');
    INSERT INTO nexabot_web_support_messages(ticket_id,author_id,source,content,internal) VALUES
      (1,'requester','web','Why is my microphone silent?',FALSE),
      (1,'requester','web','INTERNAL',TRUE),
      (1,'moderator','discord','STAFF',FALSE),
      (2,'someone','web','OTHER TICKET',FALSE);
  `);

  let resolveAnswer;
  let entered;
  const queued = new Promise(resolve => { entered=resolve; });
  const calls = t.mock.method(autopilot, 'answerQuestion', async (guildId, category, rows) => {
    assert.equal(guildId,SUPPORT_GUILD_ID);
    assert.equal(category,'support');
    if (calls.mock.callCount() === 0) {
      assert.deepEqual(rows.map(row => row.content),['Voice issue\nWhy is my microphone silent?']);
      return { language:'en', answer:'Which input is selected in Voice & Video settings?' };
    }
    assert.deepEqual(rows.map(row => [row.assistant,row.content]),[
      [false,'Why is my microphone silent?'],
      [true,'Which input is selected in Voice & Video settings?'],
      [false,'The laptop microphone is selected.']
    ]);
    if (calls.mock.callCount()===1) {
      throw Object.assign(new Error('Provider rate limit'),{providerStatus:429,providerCode:'rate_limit_exceeded',retryAfter:35});
    }
    throw Object.assign(new Error('Provider quota exhausted'),{providerStatus:429,providerCode:'insufficient_quota'});
  });
  assert.equal(ai.offered('technical','normal'), true);
  assert.equal(ai.offered('billing','normal'), false);
  assert.equal(ai.offered('bug','urgent'), false);
  pause.mock.mockImplementation(() => true);
  await ai.tick();
  assert.equal(calls.mock.callCount(),0);
  pause.mock.mockImplementation(() => false);
  await Promise.all([ai.tick(),ai.tick()]);
  assert.equal(calls.mock.callCount(),1);
  const first = (await db.query("SELECT content FROM nexabot_web_support_messages WHERE author_id='nexa-ai'")).rows;
  assert.deepEqual(first,[{content:'Which input is selected in Voice & Video settings?'}]);
  await db.exec("INSERT INTO nexabot_web_support_messages(ticket_id,author_id,source,content) VALUES (1,'requester','web','Thank you! 🙏')");
  await ai.tick();
  await ai.tick();
  assert.equal(calls.mock.callCount(),1);
  assert.deepEqual((await db.query(`SELECT ai_state,ai_responses,ai_lease_token,
    ai_processed_id=(SELECT MAX(id) FROM nexabot_web_support_messages) AS processed
    FROM nexabot_web_support_tickets WHERE id=1`)).rows[0],
    {ai_state:'active',ai_responses:1,ai_lease_token:null,processed:true});
  await db.exec(`INSERT INTO nexabot_web_support_messages(ticket_id,author_id,source,content) VALUES
    (1,'requester','web','The laptop microphone is selected.'),(1,'requester','web','OK')`);
  await ai.tick();
  assert.deepEqual((await db.query("SELECT ai_retry_attempts,ai_retry_at>NOW() AS waiting FROM nexabot_web_support_tickets WHERE id=1")).rows[0],
    {ai_retry_attempts:1,waiting:true});
  await ai.tick();
  assert.equal(calls.mock.callCount(),2);
  await db.query("UPDATE nexabot_web_support_tickets SET ai_retry_at=NOW() WHERE id=1");
  await ai.tick();
  assert.equal(calls.mock.callCount(),3);
  assert.equal((await db.query("SELECT ai_state FROM nexabot_web_support_tickets WHERE id=1")).rows[0].ai_state,'active');
  assert.match((await db.query("SELECT content FROM nexabot_web_support_messages WHERE author_id='nexa-ai' ORDER BY id DESC LIMIT 1")).rows[0].content,/átmenetileg nem elérhető/);
  calls.mock.mockImplementation(async () => {
    entered();
    return new Promise(resolve => { resolveAnswer=resolve; });
  });
  await db.exec("INSERT INTO nexabot_web_support_messages(ticket_id,author_id,source,content) VALUES (1,'requester','web','Can we try again?')");
  const inFlight = ai.tick();
  await Promise.race([queued,inFlight.then(() => assert.fail('Expected a pending AI request'))]);
  assert.equal(await ai.requestHuman(1,'intruder','en'),undefined);
  assert.ok((await ai.requestHuman(1,'requester','en')).notice_id);
  assert.equal(await ai.requestHuman(1,'requester','en'),undefined);
  resolveAnswer({ language:'en',answer:'This must not be sent after handoff.' });
  await inFlight;
  await ai.tick();
  assert.deepEqual((await db.query("SELECT author_name,discord_state FROM nexabot_web_support_messages WHERE author_id='nexa-ai' ORDER BY id")).rows,
    [{author_name:'NEXA AI',discord_state:'synced'},{author_name:'NEXA AI',discord_state:'synced'},{author_name:'NEXA Support',discord_state:'pending'}]);

  t.mock.method(require('../src/ticket-ai-provider'),'selectedProvider',()=> 'gemini');
  const lateWebSupport=require('../src/web-support');
  const recovery=require('../src/ticket-recovery');
  const { Collection }=require('discord.js');
  const role={id:'123456789012345679',name:'NEXA Support',mentionable:true};
  const guild={
    id:SUPPORT_GUILD_ID,
    members:{me:{id:'123456789012345680'}},
    roles:{cache:new Collection([[role.id,role]]),fetch:async()=>{}},
    channels:{fetch:async()=>{}}
  };
  t.mock.method(recovery,'ensureTicketCategory',async()=>({id:'123456789012345681'}));
  const delivered=[];
  let nextChannel=0;
  t.mock.method(recovery,'createTicketChannel',async()=>({
    id:'support-'+ ++nextChannel,guild,permissionsFor:()=>({has:()=>true}),
    async send(payload){delivered.push(payload);return {id:String(delivered.length)};}
  }));
  const client={guilds:{cache:new Map([[guild.id,guild]])}};
  const user={id:'123456789012345682',username:'ticket-user'};
  const draft={subject:'Microphone help',category:'technical',content:'How do I select the right microphone?',
    aiProvider:'gemini',clientKey:'auto-ticket-open-0001',language:'en'};
  const opened=await lateWebSupport.createWebTicket(client,user,draft);
  assert.equal(opened.ai_state,'active');
  assert.equal(opened.discord_state,'synced');
  assert.deepEqual(delivered[1].allowedMentions.roles,[role.id]);
  assert.equal((await lateWebSupport.createWebTicket(client,user,draft)).id,opened.id);
  const stale=await lateWebSupport.createWebTicket(client,user,{...draft,aiProvider:'openai',clientKey:'auto-ticket-open-0002'});
  assert.equal(stale.ai_state,'off');
  const urgent=await lateWebSupport.createWebTicket(client,user,{...draft,priority:'urgent',clientKey:'auto-ticket-open-0003'});
  assert.equal(urgent.ai_state,'off');

  calls.mock.mockImplementation(async (_guildId,_category,rows)=>{
    assert.match(rows.at(-1).content,/How do I select the right microphone/);
    return {language:'en',answer:'Choose an input device under Voice & Video.'};
  });
  await ai.tick();
  const messages=(await db.query("SELECT content FROM nexabot_web_support_messages WHERE ticket_id=$1 AND source='system'",[opened.id])).rows;
  assert.deepEqual(messages,[{content:'Choose an input device under Voice & Video.'}]);
  assert.ok(await ai.requestHuman(opened.id,user.id,'en'));
});
