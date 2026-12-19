'use strict';
const { ChannelType: T, ButtonStyle } = require('discord.js');
const { SUPPORT_GUILD_ID } = require('./constants');
const { dashboardUrl, inviteUrl } = require('./config');

// Each row defines both translations. A new channel must have both labels and the same access mode.
const sections = [
  ['01', 'Kezdés', 'Start here', [
    ['readonly','huWelcome','kezdőlap','welcome','start-here','Az első lépések és a hivatalos NEXA-linkek.','First steps and official NEXA links.'],
    ['readonly','huRules','szabályzat','rules','rules','A közösség szabályai és a fellebbezés menete.','Community rules and how to appeal a decision.'],
    ['readonly','huNews','közlemények','announcements','announcements','Kiadások, karbantartások és szolgáltatási hírek.','Releases, maintenance and service notices.'],
    ['readonly','huPreferences','értesítések','verification','notifications','Válaszd ki, miről kérsz értesítést.','Manage your notification preferences.']
  ]],
  ['02','Ügyfélszolgálat','Support',[
    ['readonly','huTickets','privát-ügyintézés','ticketPanel','open-a-ticket','Nyiss privát ügyet a NEXA csapatánál.','Open a private case with the NEXA team.'],
    ['readonly','huFaq','tudásbázis','faq','knowledge-base','Válassz témát a lépésenkénti útmutatókhoz.','Choose a topic for step-by-step help.'],
    ['chat','huHelp','segítség','help','help','Nyilvános segítségkérés. Ne küldj személyes adatot.','Public questions about NEXA. Keep personal information private.'],
    ['chat','huBugs','hibajelentések','bugs','bug-reports','Írd le, mit csináltál, mit vártál és mi történt.','Share reproduction steps, the expected result and what happened.'],
    ['voice','huSupport','Hangos segítség','supportVoice1','Voice support']
  ]],
  ['03','Közösség','Community',[
    ['chat','hungarianChat','beszélgetés','general','general','Beszélgess a többi NEXA-felhasználóval.','Meet other community members.'],
    ['chat','huIdeas','javaslatok','suggestions','suggestions','Egy ötlet egy üzenetben, lehetőleg példával.','Share one idea per message with an example.'],
    ['chat','huCommands','botparancsok','botCommands','bot-commands','A /help megmutatja a nyilvános parancsokat.','Use /help to find public commands.'],
    ['voice','huVoice','Társalgó','lounge','Lounge']
  ]],
  ['04','Partnerség','Partnerships',[
    ['readonly','huPartners','partnereink','partners','partner-spotlight','A csapat által jóváhagyott partnerközösségek bemutatkozásai.','Meet our approved partner communities.'],
    ['readonly','huPartnerApply','partnerjelentkezés','partnerApply','become-a-partner','Mutasd be a közösségedet privát partneri ticketben.','Introduce your community in a private partnership ticket.']
  ]]
];
const symbols={
  '01':['🧭','📜','📢','🔔'],
  '02':['🎫','📚','💬','🐞','🎧'],
  '03':['☕','💡','🤖','🔊'],
  '04':['🤝','📨']
};
const types={category:T.GuildCategory,readonly:T.GuildText,chat:T.GuildText,voice:T.GuildVoice};
const layout=[{key:'language',name:'🌐・nyelv-language',mode:'readonly',type:T.GuildText,lang:null,topic:'Válassz nyelvet a folytatáshoz. • Choose your language to continue.'}];
for (const lang of ['hu','en']) {
  const hu=lang==='hu';
  for(const [number,left,right,items] of sections) {
    const parent=lang+number;
    layout.push({key:parent,name:`${hu?'🇭🇺':'🇬🇧'}  ${number}  ·  ${hu?left:right}`,lang,type:T.GuildCategory,mode:'category'});
    for (const [i,[mode,huKey,huName,enKey,enName,huTopic,enTopic]] of items.entries()) {
      const icon=symbols[number][i];
      layout.push({key:hu?huKey:enKey,icon,name:icon+'・'+(hu?huName:enName),mode,type:types[mode],lang,parent,topic:hu?huTopic:enTopic});
    }
  }
}

const roleDesign={
  owner:['👑 NEXA  ·  Owner',0xf3bd62], management:['🛡️ NEXA  ·  Management',0xb99bff],
  developer:['🧑‍💻 NEXA  ·  Engineering',0x719ff8], support:['🎧 NEXA  ·  Support',0x39c8b2],
  tester:['🧪 Quality Assurance',0x95ace5], partner:['🤝 Community Partner',0xd39b70],
  supporter:['💎 Community Contributor',0x96b7bf], verified:['✅ Member',0x9caec2],
  announcements:['📢 Product News',0], beta:['🧬 Beta Updates',0],
  hungarian:['🇭🇺 HU  ·  Magyar',0], english:['🇬🇧 EN  ·  English',0], muted:['🔇 Restricted',0x7d8590]
};
const privateNames={
  tickets:'🎫  90  ·  Private tickets',staff:'🛡️  91  ·  Team operations',owner:'👑  92  ·  Administration',
  staffChat:'💬・team-chat', staffTasks:'📋・case-handover', reports:'📨・internal-reports',staffAnnouncements:'📝・announcement-drafts',
  ticketLogs:'🎟️・ticket-log',moderationLogs:'⚖️・moderation-log',securityLogs:'🔐・security-log',errorLogs:'🚨・error-log',
  memberLogs:'👥・member-log',discordUpdates:'📰・discord-updates',staffVoice:'🎙️・Team room',
  ownerCenter:'🎛️・owner-console',ownerLogs:'🔎・owner-audit',criticalAlerts:'🚩・critical-alerts',developerTest:'🧰・staging'
};
const blue=0x5a82f6, green=0x24b7a3, amber=0xe3aa52;
const row=(...components)=>({type:1,components});
const button=(custom_id,label,style=ButtonStyle.Secondary,emoji)=>({type:2,custom_id,label,style,...(emoji?{emoji:{name:emoji}}:{})});
const external=(label,url,emoji='🔗')=>({type:2,style:ButtonStyle.Link,label,url,emoji:{name:emoji}});
const jump=(label,ch)=>external(label,`https://discord.com/channels/${SUPPORT_GUILD_ID}/${ch.id}`,ch.name?.includes('・') ? ch.name.split('・')[0] : '🔗');
function panel(title,description,{fields=[],components=[],color=blue,footer='NEXA Support'}={}) {
  return {embeds:[{title,description,fields,color,footer:{text:footer}}],components,allowedMentions:{parse:[]}};
}
const field=(name,value)=>({name,value});
function faq(hu) {
  return hu ? [
    ['Telepítés és jogosultságok','A meghívás után a Discord szerverbeállításaiban helyezd a NEXA rangját a kezelendő rangok fölé. A webes kezelőfelületen válaszd ki a szervert, állítsd be a csatornákat, majd mentsd a változtatásokat.'],
    ['Nem látom a szerveremet','Ellenőrizd, hogy a megfelelő Discord-fiókkal jelentkeztél be, a NEXA tagja a szervernek, és van szerverkezelési jogod. Jelentkezz ki a kezelőfelületről, majd lépj vissza.'],
    ['XP és jutalomrangok','A Szintek részen kapcsold be az XP-t. Állítsd be az üzenetek, reakciók, hangcsatornában töltött idő és képernyőmegosztás értékeit. Rendeld a rangokat a kívánt szintekhez. A NEXA csak a saját rangja alatti rangokat tudja kiosztani.'],
    ['Zene és hang','Lépj be egy hangcsatornába, majd a zenei panel keresőjébe írd be az előadót és a címet. Ha nincs hang, ellenőrizd a bot csatlakozási és beszédjogát, valamint a helyi hangerőt.'],
    ['Ticketek beállítása','A kezelőfelületen válassz ticketpanel-csatornát, privát kategóriát és ügyintézői rangot. Ellenőrizd, hogy a bot kezelhet csatornákat, majd nyiss egy próbaügyet normál tagként.'],
    ['Hibakeresés és programtervezés','Az érintett szerveren írd be a `/nexa diagnozis` parancsot. Válassz témát vagy írd le a hibát. Javítás után indíts újratesztelést, majd szükség esetén másold a jelentést a privát ticketbe. Közösségi programot a `/nexa program` paranccsal tervezhetsz. A `/nexa esemeny` mutatja a meghirdetett eseményeket, a jelentkezésedet és a várólistás helyedet.']
  ] : [
    ['Installation and permissions','Invite NEXA, then move its role above the roles it will manage in Discord server settings. Select your server on the dashboard, choose the channels and save your changes.'],
    ['My server is missing','Check that you signed in with the right Discord account, NEXA is in your server and you have Manage Server permission. Sign out of the dashboard and back in.'],
    ['XP and level rewards','Enable XP under Levels. Set rewards for messages, reactions, voice time and screen sharing. Assign a role to each milestone. NEXA can only grant roles below its own.'],
    ['Music and sound','Join a voice channel, open the music search and enter the artist and song title. If there is no sound, check Connect and Speak permissions for NEXA and the local volume.'],
    ['Setting up tickets','Choose a ticket panel channel, a private category and a support role in the dashboard. Check that NEXA can manage channels and open a test case as a regular member.'],
    ['Troubleshooting and events','Run `/nexa diagnose` in the affected server. Select a topic or describe your issue. Retest after a change and copy the report into a private ticket if needed. Try `/nexa event` to plan an activity. Use `/nexa events` to browse events, sign up or check your waitlist position.']
  ];
}
function directory(c) {
  const result={language:panel('🌐  NEXA Support','**Válassz nyelvet  /  Choose your language**',{
    fields:[field('🇭🇺  Magyar','A Magyar gombbal megnyílik a magyar ügyfélszolgálat, a tudásbázis és a közösség. Itt később is válthatsz.'),
      field('🇬🇧  English','Select English for the support desk, knowledge base and community. You can switch languages here at any time.')],
    components:[row(button('support_lang:hu','Magyar',1,'🇭🇺'),button('support_lang:en','English',1,'🇬🇧'))],
    footer:'NEXA  /  HU  ·  EN'
  })};
  for (const lang of ['hu','en']) {
    const hu=lang==='hu';
    const t=(a,b)=>hu?a:b;
    const dest=t({start:'huWelcome',rules:'huRules',news:'huNews',prefs:'huPreferences',desk:'huTickets',faq:'huFaq',help:'huHelp',bugs:'huBugs',ideas:'huIdeas',general:'hungarianChat',partners:'huPartners',apply:'huPartnerApply'},
      {start:'welcome',rules:'rules',news:'announcements',prefs:'verification',desk:'ticketPanel',faq:'faq',help:'help',bugs:'bugs',ideas:'suggestions',general:'general',partners:'partners',apply:'partnerApply'});
    const ref=key=>'<#'+c[dest[key]].id+'>';
    const card=(key,title,description,options={})=>{
      const icon=layout.find(spec=>spec.key===dest[key]).icon;
      result[dest[key]]=panel(icon+'  '+title,description,{color:['desk','help'].includes(key)?green:key==='bugs'?amber:blue,footer:'NEXA Support  /  '+lang.toUpperCase(),...options});
    };
    card('start',t('Üdv a NEXA ügyfélszolgálatán!','Welcome to NEXA Support'),
      t(`Első lépésként olvasd el a szabályzatot ${ref('rules')}. A nyelvet itt tudod módosítani <#${c.language.id}>.`,
        `Start with ${ref('rules')}. You can change your language in <#${c.language.id}>.`),{
      fields:[
        field(t('🎛️   Beállítások','🎛️   Setup'),t(`A ${ref('faq')} lépésről lépésre segít a telepítésben. A frissítéseket itt követheted ${ref('news')}.`,`Browse ${ref('faq')} for setup guides and follow ${ref('news')} for updates.`)),
        field(t('🎧   Segítségkérés','🎧   Get help'),t(`Nyilvános kérdést itt tehetsz fel ${ref('help')}. Személyes ügyhöz nyiss privát ticketet.`,`Ask general questions in ${ref('help')}. Open a private ticket for account-specific issues.`)),
        field(t('💬   Közösség','💬   Community'),t(`Csatlakozz a beszélgetéshez ${ref('general')}, vagy küldj egy ötletet ${ref('ideas')}.`,`Join ${ref('general')} or share an idea in ${ref('ideas')}.`))
      ],
      components:[row(jump(t('Tudásbázis','Knowledge base'),c[dest.faq]),jump(t('Privát ticket','Open a ticket'),c[dest.desk])),
        row(external(t('Kezelőfelület','Dashboard'),dashboardUrl(),'🎛️'),external(t('Bot meghívása','Invite NEXA'),inviteUrl(),'🤖'))]
    });
    card('rules',t('Közösségi szabályzat','Community rules'),t('A szabályok a szöveges és a hangcsatornákban is érvényesek.','These rules apply to both text and voice channels.'),{
      color:amber,fields:[
        field(t('01   Tisztelet','01   Respect'),t('Tilos a zaklatás, a gyűlöletbeszéd, a személyeskedés, a spam és a kéretlen említés.','No harassment, hate speech, personal attacks, spam or unsolicited mentions.')),
        field(t('02   Biztonság','02   Safety'),t('Ne ossz meg jelszót, tokent, API-kulcsot vagy személyes adatot. A stáb sem kér ilyet. Tilos a csalás, a káros, korhatáros vagy jogellenes tartalom és a védelem kijátszása.','Never share passwords, tokens, API keys or personal data. Staff will never ask for them. Scams, harmful, adult or illegal content and bypassing protections are prohibited.')),
        field(t('03   Hivatkozások','03   Links'),t('Reklámot, meghívót és külső hivatkozást csak a stáb engedélyével küldj.','Advertising, invitations and external links require staff approval.')),
        field(t('04   Ügyintézés','04   Support'),t(`Egy ügyhöz egy ticketet nyiss. A hibát pontosan, bizalmas adatok nélkül írd le. Moderátori döntést privát ügyben kérhetsz felülvizsgálni ${ref('desk')}.`,`Open one ticket per issue. Report bugs accurately without confidential details. Appeal moderation decisions in private via ${ref('desk')}.`)),
        field('Discord',t('Tartsd be a Discord felhasználási feltételeit és közösségi irányelveit.','Follow the Discord Terms of Service and Community Guidelines.'))
      ],components:[row(button('support_pref:'+lang+':verified',t('Elfogadom a szabályzatot','I agree to the rules'),3,'✅')),
        row(external(t('Irányelvek','Guidelines'),'https://discord.com/guidelines','📜'),jump(t('Értesítések','Notifications'),c[dest.prefs]))]
    });
    card('news',t('NEXA közlemények','NEXA announcements'),t('Itt jelennek meg a fontos fejlesztések, a karbantartási hírek és a szolgáltatási közlemények.','Follow this channel for release news, maintenance and service updates.'),{
      components:[row(jump(t('Értesítések beállítása','Notification preferences'),c[dest.prefs]))]
    });
    card('prefs',t('Értesítéseim','My notifications'),t('Válassz témát az értesítési rang be- vagy kikapcsolásához. A nyelvi beállításod ettől nem változik.','Choose a topic to toggle its notification role. Your language choice stays the same.'),{
      components:[row(button('support_pref:'+lang+':announcements',t('NEXA hírek','Product news'),2,'📢'),button('support_pref:'+lang+':beta',t('Bétaverziók','Beta updates'),2,'🧪'))]
    });
    card('faq',t('Miben segíthetünk?','How can we help?'),t('Válassz egy témát. A rövid útmutatót csak te látod.','Choose a topic below. Only you can see your step-by-step guide.'),{
      components:[row({type:3,custom_id:'support_guide:'+lang,placeholder:t('Téma kiválasztása','Choose a topic'),options:faq(hu).map(([label],i)=>({label,value:String(i),emoji:{name:['🔧','🔍','🏆','🎵','🎫','✨'][i]}}))}),
        row(jump(t('Nem oldódott meg?','Still need help?'),c[dest.desk]),external(t('Kezelőfelület','Dashboard'),dashboardUrl()))]
    });
    card('partners',t('Partnerközösségek','Partner spotlight'),t(
      'Itt mutatjuk be a NEXA partnereit, közös programjainkat és a csatlakozási lehetőségeket. A bemutatkozásokat a csapat teszi közzé.',
      'Explore NEXA partner communities, joint events and ways to join. Our team publishes approved introductions here.'),{
      color:amber,components:[row(jump(t('Legyél partnerünk','Become a partner'),c[dest.apply]))]
    });
    card('apply',t('Legyél a NEXA partnere','Partner with NEXA'),t(
      'Közös játékestet, szerverbemutatót vagy más együttműködést tervezel? Küldd el az ötleted a csapatnak.',
      'Planning a game night, a server spotlight or another collaboration? Share your idea with our team.'),{
      fields:[
        field(t('🧭  Mit írjak bele?','🧭  What should I include?'),t('Mesélj a közösségedről, és írd le, hogyan tudnánk együtt dolgozni. A nyilvános szervermeghívó opcionális.','Introduce your community and explain how we could work together. A public server invite is optional.')),
        field(t('🔒  Mi történik ezután?','🔒  What happens next?'),t('Beküldéskor privát ticket nyílik. A csapat ott válaszol. A jelentkezés és a meghívód nem kerül ki automatikusan.','Submitting the form opens a private ticket. Our team will reply there. Your application and invite stay private during review.'))
      ],components:[row(button('support_partner_apply',t('Partnerjelentkezés','Apply for partnership'),1,'🤝'),jump(t('Partnereink','Meet our partners'),c[dest.partners]))]
    });
    card('desk',t('Privát ügyintézés','Private support'),t('Válassz ügytípust, majd írd le a kérdésed. Egy privát csatornát nyitunk neked és az ügyintézőknek.','Choose a category and describe your issue. A private channel will open for you and the support team.'),{
      color:green,fields:[
        field(t('Mit érdemes megadni?','What to include'),t('Az érintett funkció, a szerver azonosítója és a hiba pontos szövege.','The affected feature, your server ID and the exact error message.')),
        field(t('Bizalmas adatok','Sensitive information'),t('Jelszót, tokent és API-kulcsot privát ügyben se küldj.','Never send passwords, tokens or API keys, even in a private ticket.'))
      ],components:[row({type:3,custom_id:'support_ticket_category_select',placeholder:t('Ügytípus kiválasztása','Choose a category'),options:[
        {label:t('Technikai segítség','Technical support'),value:'support',emoji:{name:'🛠️'}},{label:t('Hibajelentés','Bug report'),value:'report',emoji:{name:'🐞'}},
        {label:t('Partnerség','Partnership'),value:'partnership',emoji:{name:'🤝'}},{label:t('Egyéb kérdés','Other request'),value:'other',emoji:{name:'📩'}}
      ]}),row(button('support_ticket_open',t('Technikai segítséget kérek','Get technical support'),1,'🎧'),jump(t('Tudásbázis','Knowledge base'),c[dest.faq]))]
    });
    for (const [key,title,description] of [
      [t('hungarianChat','general'),t('Társalgó','Community lounge'),t('Mutatkozz be, mesélj a szerveredről, és oszd meg a tapasztalataidat.','Introduce yourself, tell us about your server and share what you have learned.')],
      [t('huCommands','botCommands'),t('Botparancsok','Bot commands'),t('A `/help` megmutatja a parancsokat. A `/beallitas` megnyitja a kezelőfelületet.','Use `/help` to list commands and `/beallitas` to open the dashboard.')]
    ]) {
      result[key]=panel(layout.find(s=>s.key===key).icon+'  '+title,description,{components:[row(jump(t('Szabályzat','Rules'),c[dest.rules]),jump(t('Segítség','Help'),c[dest.help]))]});
    }
    card('help',t('Kérdezz a közösségtől','Ask the community'),t(`Írd meg, mit próbáltál, és hol akadtál el. A csatorna nyilvános. Személyes ügyet itt nyithatsz ${ref('desk')}.`,`Describe what you tried and where you got stuck. This is a public channel. For personal issues, use ${ref('desk')}.`));
    card('bugs',t('Hibajelentés','Report a bug'),t('Melyik funkciót használtad? Milyen lépésekkel ismételhető meg a hiba? Mit vártál és mi történt helyette? A képernyőképről takard ki az azonosítókat.','Which feature did you use? How can we reproduce the issue? What did you expect to see and what happened instead? Redact identifiers from screenshots.'),{components:[row(jump(t('Bizalmas bejelentés','Confidential report'),c[dest.desk]))]});
    card('ideas',t('Javasolj fejlesztést','Suggest an improvement'),t('Mi okoz nehézséget? Írd le, hogyan oldanád meg, és mutass egy példát. Ha van már hasonló ötlet, folytasd az alatta indított beszélgetést.','What problem would this solve? Describe your suggestion and give an example. If a similar idea exists, join that conversation.'));
  }
  return result;
}
module.exports={layout,roleDesign,privateNames,directory,faq,jump,panel,row};
