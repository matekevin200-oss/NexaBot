'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const primary = '111111111111111111', delegate = '222222222222222222';
const limited = '333333333333333333', ai = '444444444444444444', outsider = '555555555555555555';
process.env.BOT_OWNER_ID = primary;
process.env.DISCORD_CLIENT_SECRET = 'fixture';
const { getOwnerSettings, setOwnerSettings, setGuildConfig } = require('../src/config');
const { ownerDashboard, startDashboardServer } = require('../src/dashboard');

function fixture() {
  const members = new Map([
    [primary, { id: primary, globalName: 'Fő tulaj', username: 'test-primary' }],
    [delegate, { id: delegate, globalName: '<Test & Owner>', username: 'test-delegate' }],
    [ai, { id: ai, username: 'test-ai' }]
  ]);
  const guilds = Array.from({ length: 26 }, (_, index) => ({
    id: '1234567890123456' + String(index).padStart(2, '0'), name: 'Group ' + index, ownerId: outsider,
    memberCount: 20, members: {}, channels: { cache: new Map() }, roles: { cache: new Map() }
  }));
  const client = {
    isReady: () => true,
    guilds: { cache: new Map(guilds.map((guild) => [guild.id, guild])) },
    users: { cache: members, fetch: async () => { throw new Error('not available'); } }
  };
  return { client, guilds };
}

test('the access page shows every owner, distinguishes AI and reflects actual scopes without saving anything', async () => {
  const { client, guilds } = fixture();
  const roleId = '777777777777777777';
  guilds[0].roles.cache.set(roleId, { id: roleId, name: 'Team <manager>' });
  await setGuildConfig(guilds[0].id, { roles: { dashboard: roleId } });
  await setOwnerSettings({
    ownerAclEnabled: true, ownerUsers: [primary,delegate,limited,delegate],
    ownerGuildAccess: { [limited]: guilds.slice(0,4).map((g) => g.id) },
    ownerSelfVisibility: { [limited]: true }, ownerSelfGuildAccess: { [limited]: [guilds[0].id,guilds[1].id] },
    guildPrivacyVersion: 2, hiddenGuilds: [guilds[1].id], aiAllowedUsers: [ai]
  });
  const session = { user: { id: primary, username: 'test-primary' }, csrf: 'sample', guilds: [], language: 'hu' };
  const snapshot = getOwnerSettings();
  const html = await ownerDashboard(client, session, false, { view: 'access', search: 'no matches', page: '2' });
  assert.equal((html.match(/data-owner-account=/g) || []).length, 3);
  assert.equal((html.match(/data-access-guild=/g) || []).length, 26);
  assert.ok(html.includes('26 / 26 szerver látható'));
  assert.ok(html.includes('25 / 26 szerver látható'));
  assert.ok(html.includes('1 / 26 szerver látható'));
  assert.equal((html.match(/automatikusan látja/g) || []).length, 1);
  assert.ok(html.includes('Saját szerverlista aktív'));
  assert.ok(html.includes('Ismeretlen felhasználó') && html.includes(limited));
  assert.ok(html.includes('&lt;Test &amp; Owner&gt;') && html.includes('@test-delegate'));
  assert.ok(html.includes('@Team &lt;manager&gt;'));
  assert.ok(html.includes('@test-ai') && !html.includes(`data-owner-account="${ai}"`));
  assert.ok(!html.includes(`name="owner_id" value="${primary}"`));
  assert.ok(html.includes('action="/owner/access/servers"') && html.includes('action="/owner/access/remove"'));
  assert.ok(!html.includes('action="/owner/global"'));
  assert.deepEqual(getOwnerSettings(), snapshot);
  await setOwnerSettings({});
  const alone = await ownerDashboard(client, session, false, { view: 'access' });
  assert.equal((alone.match(/data-owner-account=/g) || []).length, 1);
  assert.ok(alone.includes('@test-primary'));
});

let fixtureNumber = 0;
async function dashboardSession(t, client, page) {
  const server = startDashboardServer(client, 0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  // Give each test an independent client in the dashboard's shared request limiter.
  const address = '192.0.2.' + (++fixtureNumber);
  const localFetch = fetch;
  const request = (url, options) => localFetch(url, {
    ...options, headers: { ...options.headers, 'x-forwarded-for': address }
  });
  let loginId;
  t.mock.method(global, 'fetch', async (url) => {
    if (url === 'https://discord.com/api/oauth2/token') return Response.json({ access_token: 'fixture' });
    if (url === 'https://discord.com/api/v10/users/@me') return Response.json({ id: loginId, username: 'viewer' });
    if (url === 'https://discord.com/api/v10/users/@me/guilds') return Response.json([]);
    throw new Error('unexpected external request');
  });
  const get = (path, cookie = '') => request(base + path, { redirect: 'manual', headers: { cookie } });
  const guest = await get(page);
  assert.equal(guest.headers.get('location'), '/login?returnTo=' + encodeURIComponent(page));
  async function login(id) {
    loginId = id;
    const authorize = await get(guest.headers.get('location'));
    const state = new URL(authorize.headers.get('location')).searchParams.get('state');
    const callback = await get('/oauth/callback?code=fixture&state=' + state);
    assert.equal(callback.headers.get('location'), page);
    return callback.headers.get('set-cookie').split(';')[0];
  }
  return { get, login, request, base };
}

test('owner access survives login, refuses other viewers and keeps management behind CSRF and primary ownership', async (t) => {
  const { client, guilds } = fixture();
  await setOwnerSettings({ ownerAclEnabled: true, ownerUsers: [delegate], ownerGuildAccess: { [delegate]: [] } });
  const page = '/owner?view=access';
  const { get, login, request, base } = await dashboardSession(t, client, page);
  const viewer = await login(primary);
  const admin = await login(delegate);
  const levelPath = '/dashboard/guild/' + guilds[0].id + '/level';
  assert.equal((await get(levelPath)).headers.get('location'), '/login?returnTo=' + encodeURIComponent(levelPath));
  assert.equal((await get(levelPath, admin)).status, 404);
  assert.equal((await get(levelPath, viewer)).headers.get('location'), levelPath.replace('/level', '/control#community'));
  assert.equal((await get('/owner/access', viewer)).headers.get('location'), page);
  for (const cookie of [admin, await login(outsider)]) {
    const response = await get(page, cookie);
    assert.equal(response.status, 403);
    assert.ok(!(await response.text()).includes('data-owner-account='));
  }
  const response = await get(page, viewer);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const html = await response.text();
  assert.ok(html.includes('0 / 26 szerver látható'));
  const csrf = html.match(/action="\/owner\/access\/servers">\s*<input type="hidden" name="csrf" value="([^"]+)"/)[1];
  const edit = (cookie, token, target) => request(base + '/owner/access/servers', {
    method: 'POST', redirect: 'manual', headers: { cookie },
    body: new URLSearchParams({ csrf: token, owner_id: target, guild_ids: guilds[0].id })
  });
  assert.equal((await edit(admin, csrf, delegate)).status, 403);
  assert.equal((await edit(viewer, 'wrong', delegate)).status, 403);
  assert.equal((await edit(viewer, csrf, primary)).status, 400);
  assert.deepEqual(getOwnerSettings().ownerGuildAccess[delegate], []);
  assert.equal((await edit(viewer, csrf, delegate)).headers.get('location'), page + '&saved=1');
  assert.deepEqual(getOwnerSettings().ownerGuildAccess[delegate], [guilds[0].id]);
});

test('only the primary owner can confirm a single current membership and cancel without typing a server ID', async (t) => {
  const { client, guilds } = fixture();
  const [target, other] = guilds;
  const calls = [];
  target.name = 'Teszt <server>';
  target.joinedTimestamp = 15000;
  target.leave = async () => { calls.push(target.id); };
  other.leave = async () => { calls.push(other.id); };
  target.fetchOwner = async () => null;
  await setOwnerSettings({ ownerAclEnabled: true, ownerUsers: [delegate] });
  const originalSettings = getOwnerSettings();
  const { getGuildConfig } = require('../src/config');
  const { recentGuildEvents } = require('../src/telemetry');
  await setGuildConfig(target.id, { community: { xpMin: 11, xpMax: 33 } });
  const originalConfig = structuredClone(getGuildConfig(target.id));
  const list = '/owner/network/servers';
  const path = (g) => list + '/' + g.id + '/leave';
  const { get, login, request, base } = await dashboardSession(t, client, list);
  const owner = await login(primary);
  const operator = await login(delegate);
  const read = async (g = target, cookie = owner) => {
    const response = await get(path(g) + '?lang=hu', cookie);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes('Igen, lépjen ki') && html.includes('Mégse'));
    assert.ok(html.includes('data-leave-review') && !html.includes('id="confirm-guild"'));
    if (g === target) assert.ok(html.includes('Teszt &lt;server&gt;'));
    return {
      csrf: html.match(/name="csrf" value="([^"]+)"/)[1],
      confirmation: html.match(/name="confirmation" value="([^"]+)"/)[1], action: 'leave'
    };
  };
  const submit = (data, g = target, cookie = owner) => request(base + path(g), {
    method: 'POST', headers: { cookie }, redirect: 'manual', body: new URLSearchParams(data)
  });
  for (const cookie of [operator, await login(outsider)]) {
    assert.equal((await get(list, cookie)).status, 403);
    assert.equal((await get(path(target), cookie)).status, 403);
  }
  const directory = await (await get('/owner?view=servers', owner)).text();
  assert.ok(directory.includes(path(target)));
  assert.ok(!(await (await get('/owner?view=servers', operator)).text()).includes('data-nexa-leave'));
  const results = await (await get(list + '?q=' + target.id, owner)).text();
  assert.ok(results.includes(path(target)) && !results.includes(path(other)));
  assert.ok((await (await get(list + '/' + target.id, owner)).text()).includes(path(target)));
  const first = await read();
  assert.equal((await submit(first, target, operator)).status, 403);
  assert.equal((await submit({ ...first, csrf: 'invalid' })).status, 403);
  assert.equal((await submit(first, other)).status, 409);
  assert.equal((await submit({ ...first, confirmation: target.id })).status, 409);
  assert.equal((await submit({ ...first, action: 'cancel' })).status, 303);
  assert.equal((await submit(first)).status, 409);
  const stale = await read();
  target.joinedTimestamp++;
  assert.equal((await submit(stale)).status, 409);
  const old = await read();
  await read(other);
  assert.equal((await submit(old)).status, 409);
  assert.deepEqual(calls, []);
  const valid = await read();
  const results2 = await Promise.all([submit(valid), submit(valid)]);
  assert.equal(results2.filter((r) => r.status === 303 && r.headers.get('location') === list).length, 1);
  assert.deepEqual(calls, [target.id]);
  const receipt = await (await get(list, owner)).text();
  assert.ok(receipt.includes('A NEXA kilépett a szerverről.') && receipt.includes('Teszt &lt;server&gt;'));
  assert.ok(!receipt.includes(path(target)) && receipt.includes(path(other)));
  assert.equal((await get(path(target), owner)).status, 404);
  assert.deepEqual(getOwnerSettings(), originalSettings);
  assert.deepEqual(getGuildConfig(target.id), originalConfig);
  const audit = (await recentGuildEvents('audit',target.id)).filter((entry) => entry.action === 'owner_guild_leave');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].actorId, primary);
  // A new membership must not be excluded or act on an old confirmation.
  client.guilds.cache.set(target.id, { ...target, joinedTimestamp: 89000 });
  assert.equal((await get(path(target), owner)).status, 200);
  assert.equal((await submit(valid)).status, 409);
  assert.deepEqual(calls, [target.id]);
});

test('an expired review or a failed Discord request never reports a successful departure', async (t) => {
  const { client, guilds } = fixture();
  const guild = guilds[4];
  const list = '/owner/network/servers';
  const page = list + '/' + guild.id + '/leave';
  const { get, login, request, base } = await dashboardSession(t,client,page);
  const owner = await login(primary);
  let now = Date.now(), attempts = 0;
  t.mock.method(Date, 'now', () => now);
  guild.leave = async () => { attempts++; throw new Error('test Discord failure'); };
  async function review() {
    const html = await (await get(page, owner)).text();
    const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
    const confirmation = html.match(/name="confirmation" value="([^"]+)"/)[1];
    return () => request(base + page, { method: 'POST', redirect: 'manual', headers: { cookie: owner },
      body: new URLSearchParams({ csrf, confirmation, action: 'leave' }) });
  }
  const expired = await review();
  now += 301000;
  assert.equal((await expired()).status, 409);
  assert.equal(attempts, 0);
  const fail = await review();
  assert.equal((await fail()).status, 502);
  assert.equal((await fail()).status, 409);
  assert.equal(attempts, 1);
  const html = await (await get(list + '?left=1', owner)).text();
  assert.ok(!html.includes('NEXA left the server.') && html.includes(page));
});

test('Global AI defaults to enabled in AI servers only and only the primary owner can switch back to the stored list',async t=>{
  const config=require('../src/config');
  const {client,guilds}=fixture();
  const here=guilds[0].id,there=guilds[1].id;
  await setGuildConfig(here,{modules:{ai:true}});
  await setGuildConfig(there,{modules:{ai:false}});
  const seed={ownerAclEnabled:true,ownerUsers:[delegate],aiAllowedUsers:[ai],blacklistedUsers:[limited]};
  await setOwnerSettings(seed);
  t.after(()=>setOwnerSettings({}));
  const can=(user,guild)=>config.isAiAllowedUser(user,guild);
  assert.equal(getOwnerSettings().aiGlobalAccess,true);
  assert.equal(can(outsider,here),true);
  assert.equal(can(outsider,there),false);
  assert.equal(can(outsider),false);
  assert.equal(can(limited,here),false);
  assert.equal(can('',here),false);
  assert.equal(config.isOwnerUser(outsider),false);
  const path='/owner?view=access';
  const {get,login,request,base}=await dashboardSession(t,client,path);
  const owner=await login(primary),other=await login(delegate);
  const view=async cookie=>(await get(path,cookie)).text();
  const html=await view(owner);
  assert.match(html,/data-ai-access="members"/);
  assert.ok(html.includes('data-ai-guild="'+here+'"><strong>Group 0</strong>'));
  assert.ok(html.includes('/dashboard/guild/'+there+'/control#modules'));
  assert.match(html,/1 \/ 26<\/strong>/);
  const change=(cookie,csrf,access)=>request(base+'/owner/ai-access/global',{
    method:'POST',redirect:'manual',headers:{cookie},body:new URLSearchParams({csrf,access})
  });
  const csrf=html.match(/action="\/owner\/ai-access\/global"><input type="hidden" name="csrf" value="([^"]+)"/)[1];
  assert.equal((await change(other,csrf,'list')).status,403);
  assert.equal((await change(owner,'bad','list')).status,403);
  assert.equal((await change(owner,csrf,'anything')).status,400);
  assert.equal(can(outsider,here),true);
  const changed=await change(owner,csrf,'list');
  assert.equal(changed.status,303);
  assert.equal(changed.headers.get('location'),path+'&saved=1#global-ai');
  assert.match(await view(owner),/data-ai-access="list"/);
  await setOwnerSettings(JSON.parse(JSON.stringify(getOwnerSettings())));
  assert.equal(can(outsider,here),false);
  assert.equal(can(ai,here),true);
  assert.equal(can(delegate,here),true);
  assert.equal((await change(owner,csrf,'members')).status,303);
  assert.equal(can(outsider,here),true);
  assert.deepEqual(getOwnerSettings().aiAllowedUsers,[ai]);
  assert.equal(config.moduleEnabled(there,'ai'),false);
  await setOwnerSettings({...seed,blacklistedGuilds:[here]});
  assert.equal(can(outsider,here),false);
  await setOwnerSettings({...seed,remoteDisabledModules:['ai']});
  assert.equal(can(outsider,here),false);
  assert.equal(can(ai,here),false);
  await setOwnerSettings({...seed,aiGlobalAccess:'false'});
  assert.equal(can(outsider,here),false);
});

test('The approved AI rollout targets only the original live installation and guilds already joined at approval',()=>{
  const {targets,CUTOFF}=require('../src/ai-member-rollout');
  const bot='600000000000000000',env={CLIENT_ID:bot,RENDER:'true',RENDER_EXTERNAL_HOSTNAME:'nexabot-25vo.onrender.com'};
  const owner={aiGlobalAccess:true,blacklistedGuilds:[limited],remoteDisabledModules:[]};
  const {client,guilds}=fixture();
  client.user={id:bot};
  guilds[0].joinedTimestamp=CUTOFF-10000;
  guilds[1].joinedTimestamp=CUTOFF+1;
  guilds[2].members.me={joinedTimestamp:CUTOFF-1000};
  guilds[3].joinedTimestamp=CUTOFF-1000;
  owner.blacklistedGuilds.push(guilds[3].id);
  assert.deepEqual(targets(client,owner,env,CUTOFF),[guilds[0].id,guilds[2].id]);
  for(const [changes,vars,time] of [
    [{aiGlobalAccess:false},{},CUTOFF],[{maintenance:true},{},CUTOFF],[{remoteDisabledModules:['ai']},{},CUTOFF],
    [{},{RENDER_EXTERNAL_HOSTNAME:'another.example'},CUTOFF],[{},{CLIENT_ID:outsider},CUTOFF],
    [{},{RENDER:'false'},CUTOFF],[{},{},CUTOFF+86400000]
  ])assert.deepEqual(targets(client,{...owner,...changes},{...env,...vars},time),[]);
});

test('PostgreSQL enables only modules.ai with an atomic history entry, honors a fresh block and never overwrites a later opt-out',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const {activate,CUTOFF}=require('../src/ai-member-rollout');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`CREATE TABLE nexabot_schema_migrations(version integer PRIMARY KEY,name text NOT NULL);
    CREATE TABLE nexabot_owner_settings(settings_key text PRIMARY KEY,settings jsonb NOT NULL);
    CREATE TABLE nexabot_guild_configs(guild_id text PRIMARY KEY,config jsonb NOT NULL,updated_at timestamptz);
    CREATE TABLE nexabot_config_versions(guild_id text,config jsonb NOT NULL,previous jsonb,actor_id text CHECK(actor_id IS NULL));`);
  const {client,guilds}=fixture();
  const [a,b,c,departed,already,later]=guilds;
  for(const g of [a,b,c,already])g.joinedTimestamp=CUTOFF-5000;
  const env={CLIENT_ID:primary,RENDER:'true',RENDER_EXTERNAL_URL:'https://nexabot-25vo.onrender.com'};
  client.user={id:primary};
  const config={getOwnerSettings:()=>({aiGlobalAccess:true,remoteDisabledModules:[],blacklistedGuilds:[]}),
    getBotOwnerId:()=>primary,dbQuery:db.query.bind(db),getGuildConfig:id=>cache.get(id)};
  const original={language:'hu',modules:{ai:false,tickets:true},ai:{personalMemory:false},extra:{keep:1}};
  const cache=new Map(guilds.map(g=>[g.id,structuredClone(original)]));
  await db.query("INSERT INTO nexabot_owner_settings VALUES('global',$1)",[{blacklistedGuilds:[b.id]}]);
  for(const g of [a,b,departed,already]){
    if(g===already)cache.get(g.id).modules.ai=true;
    await db.query('INSERT INTO nexabot_guild_configs(guild_id,config) VALUES ($1,$2)',[g.id,cache.get(g.id)]);
  }
  const read=async id=>(await db.query('SELECT config FROM nexabot_guild_configs WHERE guild_id=$1',[id])).rows[0]?.config;
  // A failing history insert must roll back both the settings and the one-time marker.
  await assert.rejects(activate(client,config,env,CUTOFF),{code:'23514'});
  assert.deepEqual(await read(a.id),original);
  assert.deepEqual(cache.get(a.id),original);
  await db.exec('ALTER TABLE nexabot_config_versions DROP CONSTRAINT nexabot_config_versions_actor_id_check');
  assert.equal(await activate(client,config,env,CUTOFF),2);
  assert.deepEqual(await read(a.id),{...original,modules:{ai:true,tickets:true}});
  assert.deepEqual(cache.get(a.id),await read(a.id));
  assert.deepEqual(await read(b.id),original);
  assert.deepEqual(await read(departed.id),original);
  assert.deepEqual(await read(c.id),{modules:{ai:true}});
  const history=await db.query('SELECT * FROM nexabot_config_versions ORDER BY guild_id');
  assert.equal(history.rows.length,2);
  assert.deepEqual(history.rows[0].previous,original);
  assert.equal(history.rows[0].actor_id,primary);
  await db.query('UPDATE nexabot_guild_configs SET config=$1 WHERE guild_id=$2',[original,a.id]);
  later.joinedTimestamp=CUTOFF+1;
  assert.equal(await activate(client,config,env,CUTOFF+50000),0);
  assert.deepEqual(await read(a.id),original);
  assert.equal(await read(later.id),undefined);
});

test('AI questions require primary ownership and current read access, expire in a week and never copy Discord posts',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const {ChannelType,Collection}=require('discord.js');
  const db=new PGlite();
  t.after(()=>db.close());
  const config=require('../src/config');
  const feed=require('../src/ai-questions');
  const {handleAiMessage,handleAiCommand}=require('../src/ai');
  const {client,guilds}=fixture(),guild=guilds[0],member={id:primary};
  client.user={id:'111112222233333444'};
  let canRead=true,isPublic=true,isMember=true;
  const messages=new Map(),fetches=[];
  guild.members.fetch=async ({user,force})=>user===primary && force && isMember?member:null;
  guild.roles.everyone={id:guild.id};
  const channel={
    id:'987654321123456789',guildId:guild.id,name:'chat<unsafe>',type:ChannelType.GuildText,
    permissionsFor:who=>({has:()=>who===member?canRead:isPublic}),
    permissionOverwrites:{cache:new Collection()},sendTyping:async()=>{},
    messages:{fetch:async opts=>{
      fetches.push(opts);
      if (!messages.has(opts.message)) throw new Error('Deleted');
      return messages.get(opts.message);
    }}
  };
  guild.channels.cache.set(channel.id,channel);
  const author={id:ai,username:'test-user',globalName:'Éva <script>'};
  const msg={client,guild,channel,id:'110000000001111111',author,member:{id:ai},
    content:'<@'+client.user.id+'> Mi a Bluetooth?',mentions:{users:new Set([client.user.id])},
    reply:async()=>{}};
  await setOwnerSettings({ownerUsers:[delegate],aiGlobalAccess:true,blacklistedGuilds:[]});
  await setGuildConfig(guild.id,{modules:{ai:true},channels:{ai:channel.id,ticketCategory:outsider}});
  const ref=(changes={},text='Kérdés')=>feed.publicReference({...msg,...changes},text);
  for (const data of [{guild:null},{author:{...author,bot:true}},{webhookId:ai},{editedTimestamp:1}]) assert.equal(ref(data),null);
  for (const extra of [{nsfw:true},{parent:{nsfw:true}},{type:ChannelType.PrivateThread},
    {type:ChannelType.DM},{parentId:outsider},{topic:'nexabot-ticket|test'},{topic:'nexabot-web-support|test'},
    {permissionOverwrites:{cache:new Collection([['role',{deny:{any:()=>true}}]])}}]) {
    assert.equal(ref({channel:{...channel,...extra}}),null);
  }
  for(const secret of ['token=example','test@example.org','+36 20 123 4567','https://invalid.test/?secret=a']) assert.equal(ref({},secret),null);
  isPublic=false;
  assert.equal(ref(),null);
  isPublic=true;
  const page='/owner?view=questions';
  const {get,login}=await dashboardSession(t,client,page);
  const viewer=await login(primary);
  for (const cookie of [await login(delegate),await login(outsider)]) assert.equal((await get(page,cookie)).status,403);
  await assert.rejects(feed.readPage(delegate,[guild]),/Primary/);
  const unavailable=await get(page+'&lang=hu',viewer);
  assert.match(await unavailable.text(),/lista most nem érhető el/);
  t.mock.method(config,'dbQuery',db.query.bind(db));
  await feed.prune();
  const read=(filters={})=>feed.readPage(primary,guilds,filters);
  const reply=t.mock.fn(async()=>{});
  const save=t.mock.method(feed,'record');
  await handleAiMessage({...msg,reply});
  assert.equal(reply.mock.callCount(),1);
  assert.equal(save.mock.callCount(),1);
  await save.mock.calls[0].result;
  await feed.record(ref());
  const stored=(await db.query('SELECT * FROM nexabot_ai_questions')).rows;
  assert.equal(stored.length,1);
  assert.doesNotMatch(JSON.stringify(stored),/Bluetooth|Éva|test-user/);
  messages.set(msg.id,msg);
  assert.equal((await read({userId:delegate})).items.length,0);
  assert.equal((await read({guildId:guilds[1].id})).items.length,0);
  assert.equal((await read({before:"' OR TRUE"})).items.length,0);
  assert.equal(fetches.length,0);
  assert.equal((await read()).items[0].text,'Mi a Bluetooth?');
  assert.deepEqual(fetches[0],{message:msg.id,force:true,cache:false});
  const response=await get(page+'&guild='+guild.id+'&asker='+ai,viewer);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const html=await response.text();
  for (const expected of ['Éva &lt;script&gt;','@test-user','Mi a Bluetooth?',ai,'chat&lt;unsafe&gt;',
    'https://discord.com/channels/'+guild.id+'/'+channel.id+'/'+msg.id]) assert.ok(html.includes(expected),expected);
  assert.doesNotMatch(html,/Éva <script>|chat<unsafe>/);
  assert.doesNotMatch(await (await get(page+'&asker='+delegate,viewer)).text(),/Mi a Bluetooth/);
  assert.doesNotMatch(await (await get(page+'&asker=%22%3E%3Cscript%3EtestZZ',viewer)).text(),/<script>testZZ/);
  for (const extra of [{editedTimestamp:123},{content:'secret=pass'},{author:{id:delegate}},{channel:{...channel,id:ai}}]){
    messages.set(msg.id,{...msg,...extra});
    assert.equal((await read()).items.length,0);
  }
  messages.clear();
  assert.equal((await read()).items.length,0);
  messages.set(msg.id,msg);
  canRead=false;
  assert.equal((await read()).items.length,0);
  canRead=true;
  isPublic=false;
  assert.equal((await read()).items.length,0);
  isPublic=true;
  isMember=false;
  assert.equal((await read()).items.length,0);
  isMember=true;
  for(let i=0;i<10;i++){
    const copy={...msg,id:'22000000000111111'+i};
    messages.set(copy.id,copy);
    await feed.record(ref(copy));
  }
  const first=await read();
  assert.equal(first.items.length,10);
  assert.ok(first.next);
  const last=await read({before:first.next});
  assert.equal(last.items.length,1);
  assert.equal(last.items[0].id,msg.id);
  assert.equal(last.next,null);
  await db.query("UPDATE nexabot_ai_questions SET asked_at=now()-interval '7 days'");
  assert.equal((await read()).items.length,0);
  await feed.prune();
  assert.equal((await db.query("SELECT * FROM nexabot_ai_questions")).rows.length,0);
  save.mock.resetCalls();
  const editReply=t.mock.fn(async()=>{});
  await handleAiCommand({user:member,guildId:guild.id,guild,channel,member,deferred:true,editReply,
    options:{getSubcommand:()=>'kerdes',getString:()=>'Mi a Bluetooth?'}});
  assert.equal(editReply.mock.callCount(),1);
  assert.equal(save.mock.callCount(),0);
  assert.equal((await read()).items.length,0);
  // The slash option is per-question. A public channel or memory consent alone cannot opt in.
  const slash=require('../src/command-localizations').localizeCommandJson(require('../src/ai').buildAiCommand().toJSON());
  const option=slash.options.find(x=>x.name==='kerdes').options.find(x=>x.name==='megosztas');
  assert.equal(option.required,false);
  assert.equal(option.name_localizations['en-US'],'share');
  assert.ok(option.description.includes('7 napra'));
  const asker={id:outsider,username:'test-asker',globalName:'Kata <teszt>'};
  const interaction={commandName:'nexa',id:'912345678901234567',user:asker,guildId:guild.id,
    guild,channel,member:{id:asker.id},deferred:true,editReply,locale:'hu',
    options:{getSubcommand:()=>'kerdes',getString:()=>'Mire jó a Bluetooth?',getBoolean:key=>key==='megosztas'}};
  const secret=process.env.DISCORD_CLIENT_SECRET;
  t.after(()=>{process.env.DISCORD_CLIENT_SECRET=secret;process.env.BOT_OWNER_ID=primary;});
  await assert.rejects(feed.share(interaction),/Secure storage/);
  process.env.DISCORD_CLIENT_SECRET='tests-only-unique-secret-for-questions';
  for(const extra of [{guild:null,guildId:null},{channel:{...channel,type:ChannelType.DM}},
    {channel:{...channel,topic:'nexabot-ticket|test'}},{channel:{...channel,parentId:outsider}},
    {channel:{...channel,topic:'nexabot-web-support|test'}},{options:{...interaction.options,getBoolean:()=>false}},
    {options:{...interaction.options,getSubcommand:()=>'dokumentum'}},
    {options:{...interaction.options,getString:()=>'jelszó=minta'}}]){
    assert.equal(await feed.share({...interaction,...extra}),false);
  }
  assert.equal((await read()).items.length,0);
  await handleAiCommand(interaction);
  const payload=editReply.mock.calls.at(-1).arguments[0];
  const button=payload.components[0].components[0];
  assert.equal(button.custom_id,'ai-question:revoke:'+interaction.id);
  const shared=(await db.query('SELECT * FROM nexabot_ai_questions')).rows;
  assert.equal(shared.length,1);
  assert.equal(shared[0].channel_id,null);
  assert.doesNotMatch(JSON.stringify(shared),/Bluetooth|Kata|test-asker/);
  const count=fetches.length;
  const question=(await read()).items[0];
  assert.equal(question.name,asker.globalName);
  assert.equal(question.text,interaction.options.getString());
  assert.equal(fetches.length,count);
  assert.equal(question.shared,true);
  assert.ok(!('channelId' in question));
  const sharedHtml=await (await get(page+'&lang=hu',viewer)).text();
  assert.ok(sharedHtml.includes('Önként megosztva') && sharedHtml.includes('Kata &lt;teszt&gt;'));
  assert.ok(!sharedHtml.includes('/channels/'+guild.id+'/'+channel.id+'/'+interaction.id));
  process.env.BOT_OWNER_ID=delegate;
  assert.equal((await feed.readPage(delegate,[guild])).items.length,0);
  process.env.BOT_OWNER_ID=primary;
  await feed.remove(guild.id,delegate,interaction.id);
  await feed.remove(guilds[1].id,asker.id,interaction.id);
  assert.equal((await read()).items.length,1);
  const revoke={customId:button.custom_id,editReply,guildId:guild.id,user:asker,deferUpdate:async()=>{}};
  await feed.withdraw(revoke);
  assert.equal(editReply.mock.calls.at(-1).arguments[0].components[0].components[0].disabled,true);
  assert.equal((await read()).items.length,0);
  await feed.share({...interaction,id:'912345678901234568'});
  await feed.share({...interaction,id:'912345678901234569'});
  await feed.record(ref());
  await handleAiCommand({...interaction,options:{getSubcommand:()=>'felejts',getString:()=>'shares'}});
  assert.deepEqual((await read()).items.map(item=>item.id),[msg.id]);
});
