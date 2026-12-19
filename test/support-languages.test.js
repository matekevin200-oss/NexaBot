'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Collection,PermissionFlagsBits:P,PermissionsBitField:Bits,ChannelType,GuildChannel,PermissionOverwrites}=require('discord.js');
const {SUPPORT_GUILD_ID:id}=require('../src/constants');
const {SUPPORT_ROLES,SUPPORT_CATEGORIES}=require('../src/support-server');
const config=require('../src/config');
const {once}=require('node:events');

function fixture(){
  const guild={id,ownerId:'owner',client:{user:{id:'bot'}},channels:{cache:new Collection(),fetch:async()=>{}},roles:{cache:new Collection(),fetch:async()=>{}}};
  const roles={},channels={},members=new Collection();
  for(const spec of [...SUPPORT_ROLES,{key:'everyone',name:'@everyone',permissions:[P.ViewChannel]}]){
    const role={id:spec.key==='everyone'?id:String(100000000000000000n+BigInt(guild.roles.cache.size)),name:spec.name,permissions:new Bits(spec.permissions),editable:true,guild};
    guild.roles.cache.set(role.id,role);roles[spec.key]=role;
  }
  guild.roles.everyone=roles.everyone;
  function member(user,...keys){
    const cache=new Collection(keys.map(key=>[roles[key].id,roles[key]]));
    const obj={guild,id:user,user:{id:user},permissions:new Bits(0n),roles:{cache,
      add:async roleId=>cache.set(roleId,guild.roles.cache.get(roleId)),remove:async roleId=>cache.delete(roleId)}};
    members.set(user,obj);return obj;
  }
  guild.members={list:async()=>members,fetch:async({user})=>members.get(user)};
  let next=100000000000000000n;
  function channel({name,type,parent,permissionOverwrites=[]}){
    const messages=new Collection(),cache=new Collection();
    const ch={name,id:String(++next),guild,type,parentId:parent, get parent(){return guild.channels.cache.get(this.parentId);},
      async setParent(value){this.parentId=value;return this;},async setPosition(){},async setTopic(topic){this.topic=topic;},
      permissionsFor:GuildChannel.prototype.rolePermissions, messages:{fetch:async()=>messages},
      async send(body){const msg={id:String(++next),author:guild.client.user,...body,async edit(change){Object.assign(this,change);return this;}};
        messages.set(msg.id,msg);return msg;},
      permissionOverwrites:{cache,async set(list){
        cache.clear();
        for(const entry of list){
          const raw=PermissionOverwrites.resolve(entry,guild);
          cache.set(entry.id,{allow:new Bits(raw.allow),deny:new Bits(raw.deny)});
        }
      }}};
    guild.channels.cache.set(ch.id,ch);
    if(permissionOverwrites.length)ch.permissionOverwrites.set(permissionOverwrites);
    return ch;
  }
  guild.channels.create=async data=>channel(data);
  for(const spec of SUPPORT_CATEGORIES){
    const cat=channel({name:spec.name,type:ChannelType.GuildCategory});
    for(const [key,name,mode] of spec.channels)channels[key]=channel({name,parent:cat.id,type:mode==='voice'?ChannelType.GuildVoice:ChannelType.GuildText});
  }
  for(const key of ['staffChat','ownerCenter']) channels[key].permissionOverwrites.cache.set(id,{allow:new Bits(0n),deny:new Bits(P.ViewChannel)});
  const ticket=channel({name:'ticket-123',type:ChannelType.GuildText});
  ticket.topic='nexabot-ticket|test|support';
  return {guild,roles,channels,member,ticket};
}
test('Only the official guild uses the language gate. Existing members reset once, private channels and staff are preserved.', async t=>{
  let installed=false;
  t.mock.method(config,'dbQuery',async sql=>{
    if(sql.startsWith('INSERT INTO nexabot_support_language_gate'))installed=true;
    return {rowCount:installed?1:0};
  });
  t.mock.method(require('../src/platform-panels'),'register',async()=>{});
  const gate=require('../src/support-languages');
  const {guild,member,roles,channels,ticket}=fixture();
  const normal=member('normal','verified','english','partner'),staff=member('staff','support','hungarian');
  const fresh=member('fresh');
  assert.throws(()=>gate.sync({id:'another guild'}));
  const old=await channels.language.send({embeds:[],components:[{components:[{customId:'community_self_roles'}]}]});
  const legacy=await channels.ticketPanel.send({flags:32768,embeds:[],components:[{type:17,components:[{type:1,components:[{custom_id:'ticket_type:purchase'}]}]}]});
  const result=await gate.sync(guild);
  assert.ok(!JSON.stringify(legacy.components).includes('ticket_type:purchase'));
  assert.ok(JSON.stringify(legacy.components).includes('Open the current support panel'));
  assert.equal((await channels.ticketPanel.messages.fetch()).size,2);
  const {syncTicketPanels}=require('../src/dashboard');
  await syncTicketPanels(guild,{},guild.client.user);
  assert.equal((await channels.ticketPanel.messages.fetch()).size,2);
  assert.equal(result.reset,1);
  assert.equal(result.hu,13);
  assert.equal(result.en,25);
  assert.equal(installed,true);
  assert.deepEqual(result.mismatches,[]);
  assert.equal(channels.staffChat.permissionOverwrites.cache.size,1);
  assert.equal(channels.ownerCenter.permissionOverwrites.cache.size,1);
  assert.equal(ticket.permissionOverwrites.cache.size,0);
  assert.equal(gate.languageOf(normal),null);
  assert.equal(gate.languageOf(staff),'hu');
  assert.equal(gate.languageOf(fresh),null);
  assert.equal((await channels.language.messages.fetch()).size,1);
  assert.equal(old.components[0].components[0].custom_id,'support_lang:hu');
  assert.deepEqual(gate.selfRoles(guild,[roles.hungarian.id,roles.english.id,roles.beta.id]),[roles.beta.id]);
  const visible=(ch,role)=>ch.permissionsFor(role,false).has(P.ViewChannel,false);
  assert.ok(visible(channels.language,roles.everyone));
  assert.ok(!visible(channels.rules,roles.everyone));
  assert.ok(!visible(channels.rules,roles.verified));
  assert.ok(visible(channels.rules,roles.english));
  assert.ok(!visible(channels.rules,roles.hungarian));
  assert.ok(visible(channels.hungarianChat,roles.hungarian));
  assert.ok(!visible(channels.hungarianChat,roles.english));
  assert.ok(visible(channels.hungarianChat,roles.support));
  assert.ok(!channels.rules.permissionsFor(roles.english,false).has(P.SendMessages,false));
  assert.ok(channels.general.permissionsFor(roles.english,false).has(P.SendMessages,false));
  const click={guild,guildId:id,user:normal.user,channelId:channels.language.id,message:old,member:normal,
    deferReply:async()=>{},editReply:async body=>body.embeds[0].description,reply:async()=>false};
  assert.equal(await gate.handle({...click,customId:'support_lang:admin'}),false);
  assert.match(await gate.handle({...click,customId:'support_lang:hu'}),/Magyar/);
  const huTickets=guild.channels.cache.find(c=>c.name.includes('hu-ticket'));
  assert.ok(gate.canOpen({...click,channelId:huTickets.id},'support'));
  assert.ok(!gate.canOpen({...click,channelId:channels.ticketPanel.id},'support'));
  assert.ok(!gate.canOpen({...click,channelId:huTickets.id},'purchase'));
  assert.equal(gate.languageOf(normal),'hu');
  const {ticketLanguage}=require('../src/ticket-operations');
  assert.equal(ticketLanguage(guild,{language:'en'},normal),'hu');
  const rerun=await gate.sync(guild);
  assert.equal(rerun.reset+rerun.changed+rerun.created+rerun.published,0);
  assert.equal(gate.languageOf(normal),'hu');
  assert.match(await gate.handle({...click,customId:'support_lang:en'}),/English/);
  assert.equal(gate.languageOf(normal),'en');
  assert.ok(normal.roles.cache.has(roles.partner.id));
  assert.ok(!normal.roles.cache.has(roles.hungarian.id));
  await gate.onJoin(normal);
  assert.equal(gate.languageOf(normal),null);
  roles.english.permissions=new Bits(P.ManageRoles);
  await assert.rejects(gate.handle({...click,customId:'support_lang:en'}),/privileged/);
});
test('Free access leaves restricted servers private and retires old checkout and MDT entry points',async t=>{
  const {startDashboardServer}=require('../src/dashboard');
  assert.equal(config.getGuildPlan('test'),'free');
  assert.equal(config.planAllows('test','ultimate'),true);
  assert.equal(config.planAllowsModule('test','bvi'),false);
  const server=startDashboardServer({guilds:{cache:new Map()}},0);
  t.after(()=>server.close());
  await once(server,'listening');
  const root='http://127.0.0.1:'+server.address().port;
  for(const path of ['/mdt','/mdt-web','/api/mdt/network','/owner/mdt','/subscriptions','/billing/checkout','/pricing','/webhooks/stripe']){
    const res=await fetch(root+path,{method:path.includes('checkout')||path.includes('webhooks')?'POST':'GET',redirect:'manual'});
    assert.equal(res.status,404,path);
  }
  const home=await (await fetch(root+'/')).text();
  assert.doesNotMatch(home,/href=["']\/(?:subscriptions|pricing|billing|mdt)/);
});
