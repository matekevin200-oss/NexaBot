'use strict';
const {SlashCommandBuilder,MessageFlags,escapeMarkdown}=require('discord.js');
const service=require('./orbit-service');
const {worlds}=require('./orbit-rules');

function buildCommand() {
  return new SlashCommandBuilder().setName('orbit').setDMPermission(false)
    .setDescription('Közös expedíció, napi jeladás és szavazás a következő útvonalról.');
}
const row=(...components)=>({type:1,components});
const safe=s=>escapeMarkdown(String(s)).replace(/@/g,'＠');
function card(state,hu) {
  const t=(h,e)=>hu?h:e;
  const r=state.run;
  const components=[],fields=[];
  const url=new URL('/orbit/'+state.gid,require('./config').dashboardUrl());
  const link=url.protocol==='https:'?[{type:2,style:5,label:t('Csillagtérkép','Star map'),url:url.href}]:[];
  const btn=(action,label,style=2,disabled=false)=>({
    type:2,custom_id:'orbit:'+r.id+':'+action+':'+r.log.length,label,style,disabled
  });
  const title='✦  ORBIT   /   '+(r?safe(r.title):'NEXA 2027');
  let description;
  if (!r) {
    const last=state.archive[0];
    description=last?`**${safe(last.title)}** · ${last.worlds}/5 · ${last.points} / ${last.goal} ⚡\n${t('Saját pontjaid','Your points')} · ${last.score}`:
      t('Még nincs közös expedíció.','No expeditions yet.');
    description+='\n'+(state.manager?t('A csillagtérképen indíthatsz szezont vagy kérhetsz szövetséget.','Start a season or request an alliance on the star map.'):
      t('A szerver kezelője indíthat új szezont.','A server manager can start a new season.'));
    if (link.length) components.push(row(...link));
  } else {
    const n=r.log.length,v=r.votes;
    const bar=Math.min(16,Math.floor(r.points/r.goal*16));
    description=`**${worlds[n]}**  ·  ${n+1}/5  ·  <t:${Math.floor(r.end/1000)}:R>\n`+
      '▰'.repeat(bar)+'▱'.repeat(16-bar)+`  **${r.points} / ${r.goal}** ⚡\n`+
      t(`Még **${r.next-r.points}** pont a következő bolygóig. **${r.count}** pilóta.`,
        `**${r.next-r.points}** points to the next planet. **${r.count}** pilots.`);
    if (r.ally) description+='\n'+t('Szövetséges','Ally')+' · '+safe(r.ally);
    if (r.me?.joined) {
      const m=r.missions[0];
      fields.push({name:t('Saját eredmény','Your progress'),value:`${r.me.score} ⚡ · ${r.me.streak} ${t('nap zsinórban','days in a row')} · ${r.me.badges.length}/4 ${t('jelvény','badges')}`});
      fields.push({name:t('Napi jeladás','Daily beacon'),value:t('Minden harmadik jel +3 közös pont. Éjfélkor újra jelezhetsz budapesti idő szerint.',
        'Every third beacon adds 3 team points. Resets at midnight in Budapest.')});
      components.push(row(btn('signal',m.done?t('Ma már jeleztél','Sent today'):t('Jeladás','Beacon')+' +'+m.value,3,m.done),btn('refresh',t('Frissítés','Refresh')),...link));
      if (n<4) {
        fields.push({name:t('Következő szakasz','Next sector'),value:t('Napút · +2 a napi jelért. Holdút · +2 minden XP-feladatért.','Solar · +2 per beacon. Lunar · +2 per XP mission.')});
        components.push(row(...['solar','lunar'].map((route,i)=>btn(route,(i?t('☾ Holdút','☾ Lunar'):t('☀ Napút','☀ Solar'))+' · '+v[route],r.me.vote===route?1:2))));
      }
      components.push(row(...(state.sources.length||r.me.tracking?[btn(r.me.tracking?'off':'on',r.me.tracking?t('XP-követés kikapcsolása','Stop XP tracking'):t('Nyilvános XP-követés be','Opt in to public XP'))]:[]),
        btn('leave',t('Kilépés az expedícióból','Leave expedition'))));
    } else {
      description+='\n'+(r.other?t('A másik szerveren csatlakoztál.','You joined on the other server.'):
        t('A részvétel önkéntes. A napi jeladás XP nélkül is működik.','Participation is optional. No XP needed for daily beacons.'));
      components.push(row(btn('join',t('Csatlakozom','Join'),1,r.other),...link));
    }
  }
  return {embeds:[{title,description,fields,color:0x47d5ff,footer:{text:'NEXA   /   ORBIT     ✦     2027'}}],components,allowedMentions:{parse:[]}};
}

async function handle(i) {
  const hu=!i.locale?.startsWith('en');
  const button=i.isButton();
  if (button) await i.deferUpdate();
  else if (!i.deferred) await i.deferReply({flags:MessageFlags.Ephemeral});
  try {
    const ctx=await service.context(i.guild,i.user.id);
    let note='';
    if (button) {
      const [,id,kind,index]=i.customId.split(':');
      const vote=['solar','lunar'].includes(kind),track=['on','off'].includes(kind);
      if (vote||track||['join','leave','signal'].includes(kind)) {
        const input={id,sector:Number(index),route:kind,enabled:kind==='on'};
        try {
          const result=await service.act(ctx,vote?'vote':track?'track':kind,input);
          if (result.base) note='+'+result.base+' ⚡'+(result.extra?'  ·  +3 '+(hu?'közös bónusz':'team bonus'):'');
        } catch (e) {
          if (!['stale','used','join','other','sources'].includes(e.orbit)) throw e;
          note=hu?'Az állapot megváltozott, a gombokat frissítettem.':'The state changed. Controls refreshed.';
        }
      }
    }
    const payload=card(await service.view(ctx),hu);
    if (note) payload.embeds[0].description=note+'\n\n'+payload.embeds[0].description;
    return i.editReply(payload);
  } catch {
    return i.editReply({content:hu?'Az ORBIT most nem érhető el számodra.':'ORBIT is currently unavailable to you.',embeds:[],components:[],allowedMentions:{parse:[]}});
  }
}
module.exports={buildCommand,card,handle};
