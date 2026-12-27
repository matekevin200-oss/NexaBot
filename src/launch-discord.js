'use strict';
const {SlashCommandBuilder,MessageFlags,escapeMarkdown}=require('discord.js');
const {localizeCommandJson}=require('./command-localizations');
const registry=require('./launch-registry');
const service=require('./launch-service');

function command() {
  return new SlashCommandBuilder().setName('kozosseg').setDMPermission(false)
    .setDescription('Közösségi programok és játékok ezen a szerveren.');
}
function definitions(){
  return [registry.community()?command():null,registry.enabled('orbit')?require('./orbit-discord').buildCommand():null].filter(Boolean);
}
let synced,queue=Promise.resolve();
const signature=()=>definitions().map(c=>c.name).join(',');
function registered(value) {synced=value;}
function sync(client) {
  // Start-up uses the normal global manifest. Subsequent changes only touch our two commands.
  const work=async()=>{
    if (!client.nexaCommandsReady || !client.application?.commands) return false;
    const target=signature();
    if (synced===target) return true;
    const manager=client.application.commands;
    const actual=await manager.fetch();
    for (const name of ['kozosseg','orbit']) {
      const current=actual.find(x=>x.type===1 && x.name===name && x.applicationId===client.application.id);
      const cmd=definitions().find(c=>c.name===name);
      if (cmd && !current) await manager.create(localizeCommandJson(cmd.toJSON()));
      if (!cmd && current) await manager.delete(current.id);
    }
    synced=target;
    return target===signature();
  };
  queue=queue.then(work,work);
  return queue;
}
async function handle(i) {
  const hu=!i.locale?.startsWith('en');
  const t=(h,e)=>hu?h:e;
  if (!i.deferred) await i.deferReply({flags:MessageFlags.Ephemeral});
  try {
    const ctx=await service.context(i.guild,i.user.id);
    const rows=await service.list(ctx.gid);
    if (!rows.length) throw new Error('Empty');
    const base=require('./config').dashboardUrl();
    const link=new URL('/community/'+ctx.gid,base);
    const description=rows.map(f=>`**[${f.name}](${link.href}/${f.id})** · ${t(f.hu,f.en)}\n${f.title?
      (f.closed?'◌ ':'● ')+escapeMarkdown(f.title):t('Indításra vár','Awaiting setup')}`).join('\n\n');
    return i.editReply({embeds:[{title:t('NEXA · Közösség','NEXA · Community'),description,color:0x50caff}],
      components:link.protocol==='https:'?[{type:1,components:[{type:2,style:5,label:t('Közösség megnyitása','Open community'),url:link.href}]}]:[],
      allowedMentions:{parse:[]}});
  } catch {
    return i.editReply({content:t('A közösségi programok most nem érhetők el.','Community activities unavailable.'),allowedMentions:{parse:[]}});
  }
}
module.exports={definitions,sync,signature,registered,handle};
