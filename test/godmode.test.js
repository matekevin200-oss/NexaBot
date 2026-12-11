'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {PGlite}=require('@electric-sql/pglite');
const {ChannelType,PermissionsBitField}=require('discord.js');
const config=require('../src/config');
const godmode=require('../src/next-godmode');

test('Godmode proposes a bounded blueprint and rolls back only unchanged, empty resources',async(t)=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const actor='123456789012345678',guildId='223456789012345678';
  process.env.BOT_OWNER_ID=actor;
  process.env.OPENAI_API_KEY='test-fixture';
  t.mock.method(config,'dbQuery',async(sql,args)=>{
    const rows=await db.query(sql,args);
    return {...rows,rowCount:rows.rows.length||rows.affectedRows};
  });
  await db.exec(`
    CREATE TABLE nexabot_ticket_open_locks(scope_key TEXT PRIMARY KEY,lease_token TEXT,expires_at TIMESTAMPTZ);
    CREATE TABLE nexabot_schema_migrations(version INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE nexabot_public_releases(version TEXT PRIMARY KEY);
    CREATE TABLE nexabot_tickets(id BIGSERIAL PRIMARY KEY);
    CREATE TABLE nexabot_audit_logs(action TEXT,actor_id TEXT,guild_id TEXT,target_id TEXT,metadata JSONB);
    CREATE TABLE nexabot_platform_requests(guild_id TEXT,actor_id TEXT,request_key TEXT,kind TEXT,payload_hash TEXT,
      status TEXT NOT NULL DEFAULT 'pending',result JSONB NOT NULL DEFAULT '{}',PRIMARY KEY(guild_id,request_key));
  `);
  await db.exec(require('../src/next-schema'));
  const structure={explanation:'Támogatási szerver',roles:['Segítő'],categories:[
    {name:'Támogatás',audience:'Segítő',channels:[{name:'új-ügyek',type:'text',topic:'Ügyek kezelése'},{name:'Meeting',type:'voice',topic:''}]}
  ]};
  assert.throws(()=>godmode.blueprint({...structure,categories:[{...structure.categories[0],audience:'Unknown'}]}),{status:400});
  assert.throws(()=>godmode.blueprint({...structure,roles:['@everyone']}),{status:400});
  let proposedEdits;
  t.mock.method(globalThis,'fetch',async(_url,request)=>{
    const data=JSON.parse(request.body);
    let response=structure;
    if (data.text.format.name==='nexa_godmode_topic') {
      assert.deepEqual(JSON.parse(data.input).context,{channelName:'tájékoztató'});
      response={explanation:'Tisztább témaleírás',topic:'Hírek és közlemények'};
    } else if(data.text.format.name==='nexa_godmode_edits') {
      const input=JSON.parse(data.input);
      assert.equal(input.context.accessRole.name,'Játékos');
      assert.equal(input.context.resources.length,3);
      response={explanation:'Átnevezés, elhelyezés és hozzáférés',edits:proposedEdits};
    } else assert.equal(data.text.format.name,'nexa_godmode_structure');
    return new Response(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(response)}]}]}));
  });
  const roles=new Map(),channels=new Map();
  let next=323456789012345678n;
  const guild={
    id:guildId,
    roles:{
      async fetch(id){return id?roles.get(id):roles;},
      async create(input){
        assert.deepEqual(input.permissions,[]);
        const id=String(next++);
        const role={id,name:input.name,permissions:{bitfield:0n},editable:true,members:new Map(),async delete(){roles.delete(id);}};
        roles.set(id,role);return role;
      }
    },
    channels:{
      async fetch(id){return id?channels.get(id):channels;},
      async create(input){
        const id=String(next++);
        const channel={id,name:input.name,type:input.type,parentId:input.parent??null,topic:input.topic,
          deletable:true,members:new Map(),messages:{fetch:async()=>new Map()},
          permissionOverwrites:{cache:new Map((input.permissionOverwrites||[]).map(row=>[row.id,{id:row.id,type:0,allow:{bitfield:1n},deny:{bitfield:0n}}]))},
          async delete(){channels.delete(id);}};
        channels.set(id,channel);return channel;
      }
    },
    members:{fetchMe:async()=>({id:'423456789012345678',permissions:{has:()=>true}}),fetch:async()=>new Map()}
  };
  const draft={prompt:'Tervezd meg egy ügyfélszolgálat felépítését.',consent:true,requestKey:'godmode-one'};
  const {id}=await godmode.propose(guild,actor,draft);
  assert.deepEqual(await godmode.propose(guild,actor,draft),{id});
  assert.equal(roles.size,0);
  assert.equal(channels.size,0);
  assert.deepEqual(await godmode.check(guild,actor,id),[]);
  roles.set('existing',{name:'Segítő'});
  assert.deepEqual(await godmode.check(guild,actor,id),['Segítő']);
  await assert.rejects(godmode.apply(guild,actor,id,true),{status:409});
  assert.equal(channels.size,0);
  roles.clear();
  await assert.rejects(godmode.apply(guild,actor,id,false),{status:400});
  await godmode.apply(guild,actor,id,true);
  await godmode.apply(guild,actor,id,true);
  assert.equal(roles.size,1);
  assert.equal(channels.size,3);
  assert.equal((await godmode.list(guild,actor))[0].resources.length,4);
  const channel=[...channels.values()].find(item=>item.type===ChannelType.GuildText);
  channel.messages.fetch=async()=>new Map([['msg',{}]]);
  const rollback=await godmode.undo(guild,actor,id,true);
  assert.equal(rollback.remaining,3);
  assert.equal(channels.size,2);
  assert.equal(roles.size,1);
  assert.equal((await godmode.list(guild,actor))[0].status,'partially_undone');
  channel.messages.fetch=async()=>new Map();
  assert.equal((await godmode.undo(guild,actor,id,true)).remaining,0);
  assert.equal(channels.size,0);
  assert.equal(roles.size,0);

  const existing={
    id:String(next++),guildId,name:'tájékoztató',type:ChannelType.GuildText,topic:'Régi téma',
    permissionsFor:() => ({has:() => true}), async setTopic(topic) { this.topic=topic; }
  };
  channels.set(existing.id,existing);
  const editDraft={prompt:'Írd át a szöveges csatorna témáját hírekre.',channelId:existing.id,consent:true,requestKey:'topic-edit'};
  const edit=await godmode.propose(guild,actor,editDraft);
  assert.deepEqual(await godmode.propose(guild,actor,editDraft),edit);
  assert.equal(existing.topic,'Régi téma');
  assert.deepEqual(await godmode.check(guild,actor,edit.id),[]);
  existing.topic='Külső módosítás';
  await assert.rejects(godmode.apply(guild,actor,edit.id,true),{status:409});
  assert.equal(existing.topic,'Külső módosítás');
  existing.topic='Régi téma';
  await assert.rejects(godmode.apply(guild,actor,edit.id,false),{status:400});
  await godmode.apply(guild,actor,edit.id,true);
  await godmode.apply(guild,actor,edit.id,true);
  assert.equal(existing.topic,'Hírek és közlemények');
  existing.topic='Külső módosítás';
  assert.equal((await godmode.undo(guild,actor,edit.id,true)).remaining,1);
  assert.equal(existing.topic,'Külső módosítás');
  existing.topic='Hírek és közlemények';
  assert.equal((await godmode.undo(guild,actor,edit.id,true)).remaining,0);
  assert.equal(existing.topic,'Régi téma');
  assert.equal(channels.size,1);

  const memberRole={id:String(next++),name:'Játékos',guild,editable:true,permissions:new PermissionsBitField(),
    async setName(name){this.name=name;},
    async setPermissions(bits){this.permissions=new PermissionsBitField(bits);}
  };
  roles.set(memberRole.id,memberRole);
  const category={id:String(next++),name:'Közösség',guildId,type:ChannelType.GuildCategory,permissionsFor:existing.permissionsFor};
  channels.set(category.id,category);
  existing.parentId=null;
  existing.permissionOverwrites={cache:new Map(),async delete(role){ this.cache.delete(role.id); },async edit(role,patch){
    const row=this.cache.get(role.id)||{allow:new PermissionsBitField(),deny:new PermissionsBitField()};
    for (const [permission,value] of Object.entries(patch)) {
      row.allow.remove(permission);
      row.deny.remove(permission);
      if (value!==null) (value?row.allow:row.deny).add(permission);
    }
    this.cache.set(role.id,row);
  }};
  existing.setParent=async function(id,options){assert.equal(options.lockPermissions,false);this.parentId=id;};
  existing.setName=async function(name){this.name=name;};
  proposedEdits=[
    {id:existing.id,field:'name',value:'hírek'},
    {id:existing.id,field:'parent',value:category.id},
    {id:existing.id,field:'view',value:'allow'},
    {id:memberRole.id,field:'name',value:'Közösségi tag'},
    {id:memberRole.id,field:'send',value:'allow'}
  ];
  const batchDraft={prompt:'Módosítsd a kijelölt csatornát és rangot.',resourceIds:[existing.id,category.id,memberRole.id].join('\n'),
    accessRole:memberRole.id,consent:true,requestKey:'edit-batch'};
  const batch = await godmode.propose(guild,actor,batchDraft);
  assert.equal(existing.name,'tájékoztató');
  assert.deepEqual(await godmode.check(guild,actor,batch.id),[]);
  await godmode.apply(guild,actor,batch.id,true);
  assert.equal(existing.name,'hírek');
  assert.equal(existing.parentId,category.id);
  assert.equal(existing.permissionOverwrites.cache.get(memberRole.id).allow.has('ViewChannel'),true);
  assert.equal(memberRole.name,'Közösségi tag');
  assert.equal(memberRole.permissions.has('SendMessages'),true);
  memberRole.permissions.add('AttachFiles');
  assert.equal((await godmode.undo(guild,actor,batch.id,true)).remaining,0);
  assert.deepEqual([existing.name,existing.parentId,memberRole.name],['tájékoztató',null,'Játékos']);
  assert.equal(existing.permissionOverwrites.cache.has(memberRole.id),false);
  assert.equal(memberRole.permissions.has('SendMessages'),false);
  assert.equal(memberRole.permissions.has('AttachFiles'),true);

  assert.equal((await godmode.audit(guild,actor)).administratorCount,0);
  proposedEdits=[{id:'333456789012345678',field:'name',value:'unexpected'}];
  await assert.rejects(godmode.propose(guild,actor,{...batchDraft,requestKey:'bad-target'}),{status:400});
});
