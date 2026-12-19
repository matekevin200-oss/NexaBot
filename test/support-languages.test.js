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
  guild.roles.setPositions=async data=>data.forEach(item=>{guild.roles.cache.get(item.role).position=item.position;});
  guild.channels.setPositions=async data=>data.forEach(item=>{guild.channels.cache.get(item.channel).position=item.position;});
  guild.edit=async data=>Object.assign(guild,data);
  guild.deletions=[];
  for(const spec of [...SUPPORT_ROLES,{key:'everyone',name:'@everyone',permissions:[P.ViewChannel]}]){
    const role={id:spec.key==='everyone'?id:String(100000000000000000n+BigInt(guild.roles.cache.size)),name:spec.name,permissions:new Bits(spec.permissions),editable:true,guild};
    role.position=20-guild.roles.cache.size;
    role.edit=async function(data){assert.equal(data.permissions,undefined);Object.assign(this,data);return this;};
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
    const ch={name,id:name==='🌐・language-selection'?'1556226970982023201':String(++next),guild,type,parentId:parent,
      async setName(value){this.name=value;return this;},
      async delete(){guild.deletions.push(this.id);guild.channels.cache.delete(this.id);},
      async createInvite(){return {url:'https://discord.gg/newSupport'};}, get parent(){return guild.channels.cache.get(this.parentId);},
      async setParent(value){this.parentId=value;return this;},async setPosition(){},async setTopic(topic){this.topic=topic;},
      permissionsFor:GuildChannel.prototype.rolePermissions, messages:{fetch:async opts=>opts?.message?messages.get(opts.message):messages},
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
    if (spec.key==='tickets')channels.ticketCategory=cat;
    for(const [key,name,mode] of spec.channels)if(key!=='hungarianChat')channels[key]=channel({name,parent:key==='language'?null:cat.id,type:mode==='voice'?ChannelType.GuildVoice:ChannelType.GuildText});
  }
  for(const [name,items] of require('../src/support-hub').huSections) {
    const cat=channel({name,type:ChannelType.GuildCategory});
    for(const [key,label,mode] of items)channels[key]=channel({name:label,parent:cat.id,type:mode==='voice'?ChannelType.GuildVoice:ChannelType.GuildText});

  }
  for(const key of ['staffChat','ownerCenter']) channels[key].permissionOverwrites.cache.set(id,{allow:new Bits(0n),deny:new Bits(P.ViewChannel)});
  const ticket=channel({name:'ticket-123',type:ChannelType.GuildText});
  ticket.topic='nexabot-ticket|test|support';
  const settings=config.getGuildConfig(id);
  Object.assign(settings.roles,{staff:roles.support.id,dashboard:roles.management.id});
  Object.assign(settings.channels,{ticketCategory:channels.ticketCategory.id,verification:channels.verification.id,ticketPanel:channels.ticketPanel.id});
  return {guild,roles,channels,member,ticket};
}
function storage(t,registered=[]) {
  let state;
  t.mock.method(config,'dbQuery',async (sql,args=[])=>{
    if(sql.startsWith('INSERT INTO nexabot_support_directory'))state=JSON.parse(args[1]);
    if(sql.startsWith('SELECT data FROM nexabot_support_directory'))return {rows:state?[{data:structuredClone(state)}]:[]};
    if(sql.startsWith('SELECT channel_id FROM nexabot_tickets'))return {rows:registered.map(channel_id=>({channel_id}))};
    if(sql.startsWith('SELECT config FROM nexabot_guild_configs'))return {rows:[{config:config.getGuildConfig(id)}]};
    return {rowCount:1,rows:[]};
  });
  return ()=>state;
}
test('An unexpected private ticket or log in the former public list aborts the cutover',async t=>{
  const {guild,channels}=fixture(),registered=[channels.help.id];
  storage(t,registered);
  const gate=require('../src/support-languages');
  await assert.rejects(gate.sync(guild),/protected or changed/);
  registered.length=0;
  channels.help.topic='nexabot-web-support|27|user';
  await assert.rejects(gate.sync(guild),/protected or changed/);
  channels.help.topic=null;
  channels.help.permissionOverwrites.cache.set(id,{allow:new Bits(0n),deny:new Bits(P.ViewChannel)});
  await assert.rejects(gate.sync(guild),/protected or changed/);
  assert.deepEqual(guild.deletions,[]);
});
test('Cutover resumes after interrupted panel publication, preserving privacy and all existing language choices',async t=>{
  const hub=require('../src/support-hub'),gate=require('../src/support-languages');
  const {guild,member,roles,channels:old,ticket}=fixture();
  const state=storage(t,[ticket.id]);
  const normal=member('normal','verified','english','partner'),staff=member('staff','support','hungarian');
  const fresh=member('fresh');
  assert.throws(()=>gate.sync({id:'another guild'}));
  const before=old.ticketPanel.id;
  const registry=require('../src/platform-panels');
  const mocked=t.mock.method(registry,'register',async()=>{throw new Error('test outage');});
  await assert.rejects(gate.sync(guild),/test outage/);
  assert.equal(guild.deletions.length,0);
  assert.equal(config.getGuildConfig(id).channels.ticketPanel,before);
  mocked.mock.restore();
  const result=await gate.sync(guild);
  assert.equal(result.hu,15);
  assert.equal(result.en,15);
  assert.equal(result.removed,46);
  assert.equal(state().complete,true);
  assert.equal(hub.invite(),'https://discord.gg/newSupport');
  const {channels}=hub.current(guild);
  assert.equal((await channels.huTickets.messages.fetch()).size,1);
  assert.equal((await channels.ticketPanel.messages.fetch()).size,1);
  assert.equal(config.getGuildConfig(id).channels.ticketPanel,channels.ticketPanel.id);
  assert.equal(config.getGuildConfig(id).channels.ticketCategory,old.ticketCategory.id);
  assert.equal(config.getGuildConfig(id).modules.starboard,false);
  assert.equal(channels.staffChat,old.staffChat);
  assert.equal(channels.ownerCenter,old.ownerCenter);
  assert.equal(channels.staffChat.permissionOverwrites.cache.size,1);
  assert.equal(channels.ownerCenter.permissionOverwrites.cache.size,1);
  assert.ok(guild.channels.cache.has(ticket.id));
  assert.equal(ticket.permissionOverwrites.cache.size,0);
  assert.equal(gate.languageOf(normal),'en');
  assert.equal(gate.languageOf(staff),'hu');
  assert.equal(gate.languageOf(fresh),null);
  const selector=(await channels.language.messages.fetch()).first();
  assert.equal(selector.components[0].components[0].custom_id,'support_lang:hu');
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
  const click={guild,guildId:id,user:normal.user,channelId:channels.language.id,message:selector,member:normal,
    deferReply:async()=>{},editReply:async body=>body.embeds[0].description,reply:async()=>false};
  assert.equal(await gate.handle({...click,customId:'support_lang:admin'}),false);
  assert.match(await gate.handle({...click,customId:'support_lang:hu'}),/Magyar/);
  assert.ok(gate.canOpen({...click,channelId:channels.huTickets.id},'support'));
  assert.ok(!gate.canOpen({...click,channelId:channels.ticketPanel.id},'support'));
  assert.ok(!gate.canOpen({...click,channelId:channels.huTickets.id},'purchase'));
  assert.ok(visible(channels.huPartners,roles.hungarian));
  assert.ok(!visible(channels.huPartners,roles.english));
  assert.ok(!visible(channels.partnerApply,roles.verified));
  assert.ok(!channels.partners.permissionsFor(roles.english,false).has(P.SendMessages,false));
  assert.ok(gate.canOpen({...click,channelId:channels.huPartnerApply.id},'partnership'));
  assert.ok(!gate.canOpen({...click,channelId:channels.huPartnerApply.id},'support'));
  assert.ok(!gate.canOpen({...click,channelId:channels.partnerApply.id},'partnership'));
  assert.equal((await channels.huPartnerApply.messages.fetch()).first().components[0].components[0].custom_id,'support_partner_apply');
  const {handleTicketOperations}=require('../src/ticket-operations');
  let form,created;
  const apply={...click,channelId:channels.huPartnerApply.id,customId:'support_partner_apply',showModal:async value=>{form=value.toJSON();}};
  await handleTicketOperations(apply,()=>assert.fail('the form must come first'));
  assert.equal(form.custom_id,'ticket_open:partnership:gateway');
  assert.equal(form.components.length,3);
  const values=new Map([['community','Játékklub'],['content','Közös játékest'],['invite','https://discord.gg/example']]);
  const submitted={...apply,customId:form.custom_id,fields:{fields:values,getTextInputValue:key=>values.get(key)}};
  await handleTicketOperations(submitted,async (...args)=>{created=args;});
  assert.equal(created[1],'partnership');
  assert.equal(created[3].supportGateway,true);
  assert.equal(created[3].aiConsent,false);
  assert.equal(created[3].metadata.extra['Közösség'],'Játékklub');
  values.set('invite','https://example.org/');
  await handleTicketOperations(submitted,()=>assert.fail('bad invite'));
  values.set('invite','');
  await handleTicketOperations({...submitted,channelId:channels.partnerApply.id},()=>assert.fail('wrong language'));
  assert.equal(gate.languageOf(normal),'hu');
  const guide=await gate.handle({...click,channelId:channels.huFaq.id,customId:'support_guide:hu',values:['2'],reply:async p=>p});
  assert.equal(guide.flags,64);
  assert.match(guide.embeds[0].title,/XP/);
  assert.match(await gate.handle({...click,channelId:channels.huPreferences.id,customId:'support_pref:hu:beta'}),/bekapcsolva/);
  assert.ok(normal.roles.cache.has(roles.beta.id));
  const account={...click,user:fresh.user,member:fresh,channelId:channels.huRules.id,customId:'support_pref:hu:verified'};
  assert.equal(await gate.handle(account),false);
  await gate.handle({...click,user:fresh.user,member:fresh,customId:'support_lang:hu'});
  await gate.handle(account);
  await gate.handle(account);
  assert.equal(fresh.roles.cache.has(roles.verified.id),true);
  assert.equal(config.getGuildConfig(id).tickets.transcriptOnClose,true);
  assert.deepEqual(config.getGuildConfig(id).tickets.enabledTypes,['support','report','partnership','other']);
  assert.deepEqual(config.getGuildConfig(id).tickets.categoryRoleIds.support,[roles.support.id]);
  assert.equal(result.roomIcons,57);
  assert.equal(result.roleIcons,13);
  assert.equal(result.panelCount,27);
  assert.equal(result.privateAccessIntact,true);
  // The live directory predates settingsVersion and has an existing invite.
  const beforeMigration=state();
  delete beforeMigration.settingsVersion;
  delete beforeMigration.publicCleanup;
  const oldRules=await guild.channels.create({name:'rules',type:ChannelType.GuildText});
  guild.channels.cache.delete(oldRules.id);
  oldRules.id='1556221181051404370';
  guild.channels.cache.set(oldRules.id,oldRules);
  guild.rulesChannelId=oldRules.id;
  guild.edit=async data=>{guild.rulesChannelId=data.rulesChannel;};
  const renamed=await gate.sync(guild);
  assert.equal(renamed.removed,1);
  assert.equal(guild.rulesChannelId,channels.language.id);
  assert.equal(state().invite,'https://discord.gg/newSupport');
  const rerun=await gate.sync(guild);
  assert.equal(rerun.removed+rerun.created+rerun.published+rerun.rolesUpdated,0);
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
