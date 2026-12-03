function dashboardTheme() {
  return `
/* NEXA Operations Interface ------------------------------------------------ */
:root{
  --bg:#070914;
  --panel:#0b1020;
  --card:#10172a;
  --card2:#161f36;
  --line:#283650;
  --text:#f5f7ff;
  --muted:#93a0b7;
  --cyan:#5fd4ff;
  --red:#ff667d;
  --gold:#f2b84b;
  --shadow:0 24px 70px rgba(0,0,0,.32);
}
*{scrollbar-color:#3b332c #0b0a09;scrollbar-width:thin}
body{
  letter-spacing:-.01em;
  background:
    linear-gradient(rgba(255,255,255,.018) 1px,transparent 1px),
    linear-gradient(90deg,rgba(255,255,255,.018) 1px,transparent 1px),
    radial-gradient(850px 520px at 70% -8%,rgba(168,115,69,.13),transparent 72%),
    #090908;
  background-size:48px 48px,48px 48px,auto,auto;
}
body::before{
  content:"";
  position:fixed;
  inset:0;
  pointer-events:none;
  background:linear-gradient(180deg,rgba(9,9,8,.08),rgba(9,9,8,.76));
  z-index:-1;
}
.topbar{
  height:76px;
  background:rgba(12,11,10,.94);
  border-bottom:1px solid rgba(255,255,255,.08);
  box-shadow:0 12px 35px rgba(0,0,0,.18);
}
.topbar-inner{max-width:1920px;margin:auto;padding:0 30px;gap:20px}
.brand{font-size:18px;letter-spacing:.1px}
.brand-mark{
  width:42px;height:42px;border-radius:11px;
  background:linear-gradient(145deg,#e0c29d 0,#9b6840 100%);
  color:#17120e;
  box-shadow:0 0 0 1px rgba(255,255,255,.25),0 10px 32px rgba(0,0,0,.32);
}
.brand-mark::after{inset:4px;border-color:rgba(23,18,14,.2);border-radius:8px}
.brand-text{color:#f5efe8}.brand span{color:inherit}.brand-text span{color:var(--accent)}
.live-pill{
  border-color:rgba(148,137,159,.28);
  background:#151118;
  color:#bcb5c6;
  letter-spacing:.65px;
  padding:7px 11px;
}
.navlinks{border:0;background:transparent;padding:0;gap:3px}
.navlinks a{padding:9px 13px;border-radius:8px;font-size:12px;letter-spacing:.2px}
.live-dot{background:#998fa8;box-shadow:0 0 0 3px rgba(153,143,168,.12)}
.navlinks a.active{background:#1b1815;box-shadow:inset 0 0 0 1px #342d27}
.navlinks a.active::after{display:none}
.locale-switch{display:flex;padding:3px;border:1px solid var(--line);border-radius:9px;background:#100e0c}
.locale-switch a{padding:6px 8px;border-radius:6px;text-decoration:none;color:var(--muted);font-size:11px;font-weight:900}
.locale-switch a.active{background:#2b241e;color:#ffffff}
.owner-language-lock span{padding:6px 9px;color:#9ed3ff;font:900 10px ui-monospace,monospace;letter-spacing:.7px;white-space:nowrap}
.avatar{border-radius:10px}
.app{grid-template-columns:284px minmax(0,1fr);min-height:calc(100vh - 76px)}
.sidebar{
  top:76px;height:calc(100vh - 76px);
  padding:28px 18px;
  background:rgba(13,12,10,.95);
  border-right:1px solid rgba(255,255,255,.07);
}
.side-label{padding:18px 13px 7px;color:#586579;font-size:10px;letter-spacing:1.8px}
.side-label:first-child{padding-top:4px}
.side-link{
  position:relative;
  gap:11px;margin:3px 0;padding:11px 13px;
  border:1px solid transparent;border-radius:9px;
  color:#8d99aa;font-size:13px;font-weight:720;
}
.side-link:hover{color:#ffffff;background:#191613;border-color:#302a24;box-shadow:none}
.side-link.active{
  color:#ffffff;background:#211b17;border-color:#3a3028;
  box-shadow:none;
}
.side-link.active::before{
  content:"";position:absolute;left:-19px;top:7px;bottom:7px;width:3px;border-radius:3px;
  background:var(--accent);box-shadow:none;
}
main{max-width:1540px;padding:42px 46px 110px}
.public-main{max-width:1460px;padding-top:0}
.page-head{align-items:flex-end;justify-content:space-between;margin-bottom:28px}
.page-head h1{margin:6px 0 5px;font-size:clamp(34px,4vw,54px);font-weight:850;letter-spacing:-2.1px;line-height:1.05}
.section-kicker{color:var(--accent);font-size:10px;letter-spacing:1.7px}
.btn{
  min-height:42px;padding:10px 16px;border-radius:9px;
  background:linear-gradient(135deg,color-mix(in srgb,var(--primary) 88%,#ffffff),var(--primary));
  border:1px solid color-mix(in srgb,var(--primary) 72%,#ffffff);
  box-shadow:0 9px 24px rgba(0,0,0,.22);
  font-size:13px;font-weight:800;
}
.btn:hover{transform:translateY(-1px);filter:brightness(1.1)}
.btn.secondary{background:#15120f;border-color:#382f28;color:#d9d1c7}
.btn.green{background:#300b6b;border-color:#411685;color:#f2edff}
.btn.danger{background:#78263a;border-color:#a13d54}
.btn.small{min-height:34px;padding:7px 11px;font-size:11px}
.stats{gap:1px;margin:22px 0;background:var(--line);border:1px solid var(--line);border-radius:13px;overflow:hidden}
.stat{border:0;border-radius:0;background:#15120f;padding:19px 21px}
.stat-value{font-size:27px;line-height:1.1;letter-spacing:-1px;font-variant-numeric:tabular-nums}
.stat-label{margin-top:7px;color:#768398;font-size:9px;letter-spacing:1.25px}
.card{
  background:linear-gradient(145deg,rgba(22,19,16,.98),rgba(13,12,10,.98));
  border:1px solid #302a24;border-radius:14px;padding:23px;
  box-shadow:0 18px 55px rgba(0,0,0,.22);
}
.card::before{display:none}
.card h2,.card h3{letter-spacing:-.45px}
.section-title{font-size:20px;margin-top:4px}
.grid{gap:14px}
.notice{border-radius:9px;padding:12px 14px;background:#110b19;border-color:#2b1b4a}
.notice.warn{background:#19150d;border-color:#4b3b1d}
.notice.error,.error{background:#1c0f15;border-color:#572334}
select,textarea,input[type=text],input[type=number],input[type=url],input[type=color],input[type=password],input[type=datetime-local],input[type=search]{
  border-radius:8px!important;border-color:#3b332c!important;background:#0e0c0b!important;
  min-height:44px;color:#f4f7fb!important;padding:10px 12px!important;
}
select:focus,textarea:focus,input:focus{border-color:var(--primary)!important;box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 12%,transparent)!important}
label{font-size:12px;color:#d3dbe7}
.help{color:#748196}
.field-grid{gap:16px 18px}
.module-grid{gap:9px}
.switch{min-height:64px;border-radius:9px;background:#11100e;border-color:#302a24;padding:13px}
.switch:hover{background:#191613;border-color:#4a3e33}
.switch input{accent-color:var(--accent)}
.savebar{bottom:16px;border-radius:11px;border-color:#334157;background:rgba(10,14,21,.95)}
.badge{border:1px solid rgba(117,82,224,.2);background:#120c1b;color:#9d84e9}
.badge.pro{border-color:rgba(40,200,255,.25);background:#0b1920;color:#6edcff}
.badge.ultimate{border-color:color-mix(in srgb,var(--primary) 45%,transparent);background:color-mix(in srgb,var(--primary) 12%,#0c1119);color:#d5cdff}
table{font-size:12px;border:1px solid #1f2936;border-radius:10px;overflow:hidden}
thead{background:#0a0f17}th{color:#78869a}th,td{padding:12px 10px;border-color:#202a38}
tbody tr:hover{background:rgba(255,255,255,.018)}
.desktop-owner-nav{
  top:90px;padding:7px;border-radius:10px;border-color:#253142;background:rgba(8,12,18,.96);
  box-shadow:0 12px 35px rgba(0,0,0,.22);
}
.desktop-owner-nav a{border-radius:7px;padding:9px 14px}
.desktop-owner-nav a:hover{background:#17202c}

/* Owner network cards */
.owner-server-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.owner-server{gap:16px;padding:20px;border-radius:13px;background:#0b1018}
.owner-server:hover{border-color:#344357;transform:translateY(-1px);transition:.18s ease}
.owner-server-head img,.owner-server-head .server-icon{width:50px;height:50px;flex-basis:50px;border-radius:11px}
.owner-server-title h3{font-size:16px}.owner-server-id{color:#66758a}
.owner-server-metrics{gap:1px;border:1px solid #202a38;border-radius:9px;overflow:hidden;background:#202a38}
.owner-server-metric{border:0;border-radius:0;background:#0e141e;padding:11px}
.owner-server-metric strong{font-size:18px;font-variant-numeric:tabular-nums}
.owner-server-metric span{font-size:8px;letter-spacing:1px}
.owner-server-details{font-size:11px;line-height:1.6}
.owner-server-actions{grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.owner-server-actions>.btn,.owner-server-actions>form>.btn{min-height:39px;padding:8px;font-size:11px}
.owner-package{grid-column:1/-1;grid-template-columns:minmax(0,1fr) auto}
.owner-package select{min-height:39px!important;font-size:11px}
.owner-search{padding:10px;border:1px solid #202a38;border-radius:11px;background:#0a0f16}
.owner-search input[type=search]{margin:0}
.owner-server.blacklisted{background:#160d12;border-color:#5c2636}

/* Dashboard server picker */
.server.card{padding:17px 18px;border-radius:11px;background:#0b1018}
.server.card:hover{border-color:#344357;background:#0e151f}
.server img,.server-icon{width:48px;height:48px;border-radius:10px}
.server-body h3{font-size:15px}.server-body .muted{font-size:11px;margin-top:4px}

/* Public site */
.marketing .hero{display:grid;grid-template-columns:minmax(0,.95fr) minmax(520px,1.05fr);align-items:center;gap:64px;min-height:690px;padding:80px 0 64px}
.marketing .hero h1{font-size:clamp(58px,6.3vw,94px);letter-spacing:-5.5px;line-height:.91;margin:24px 0 28px}
.marketing .hero .lead{max-width:680px;font-size:18px;line-height:1.7}
.gradient{background:linear-gradient(100deg,#ffffff 5%,var(--accent) 46%,var(--cyan));-webkit-background-clip:text;color:transparent}
.eyebrow{border-radius:7px;background:#0c1517;border-color:#2e2142;color:#ac90ea;letter-spacing:1.45px}
.hero-proof{display:flex;flex-wrap:wrap;gap:9px 20px;margin-top:23px;color:#8491a3;font-size:12px}
.hero-proof span{display:flex;align-items:center;gap:7px}.hero-proof i{color:var(--accent);font-style:normal}
.product-stage{position:relative;padding:40px 0 30px}
.product-shell{overflow:hidden;border:1px solid #2c394a;border-radius:15px;background:#080c12;box-shadow:0 40px 110px rgba(0,0,0,.55),0 0 0 8px rgba(255,255,255,.018)}
.shell-bar{height:42px;display:flex;align-items:center;gap:6px;padding:0 14px;border-bottom:1px solid #202a37;background:#0b1018}
.shell-bar>i{width:7px;height:7px;border-radius:50%;background:#314052}.shell-title{margin-left:8px;color:#77869b;font:800 9px/1 ui-monospace,monospace;letter-spacing:1.3px}
.shell-body{display:grid;grid-template-columns:150px 1fr;min-height:400px}.shell-side{padding:18px 11px;border-right:1px solid #1e2734;background:#090d13}.shell-brand{display:flex;align-items:center;gap:7px;margin:0 7px 20px;font-size:11px;font-weight:900}.shell-brand b{display:grid;place-items:center;width:26px;height:26px;border-radius:7px;background:#dce7f2;color:#071017}.shell-link{padding:9px 10px;margin:4px 0;border-radius:6px;color:#667589;font-size:9px;font-weight:800}.shell-link.active{color:#eaf2fb;background:#151e2a}.shell-main{padding:22px}.shell-head{display:flex;justify-content:space-between;align-items:center}.shell-head h3{margin:3px 0;font-size:18px}.shell-status{padding:6px 8px;border:1px solid #321e5a;border-radius:6px;background:#100a1c;color:#8e70e5;font-size:8px;font-weight:900;letter-spacing:1px}.shell-metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:20px 0}.shell-metric{padding:14px;border:1px solid #202a38;border-radius:8px;background:#0b111a}.shell-metric strong{display:block;font-size:20px}.shell-metric span{color:#728095;font-size:8px;text-transform:uppercase;letter-spacing:.9px}.signal-card{padding:14px;border:1px solid #202a38;border-radius:8px;background:#090e15}.signal-top{display:flex;justify-content:space-between;font-size:9px;font-weight:800}.signal-bars{height:72px;display:flex;align-items:flex-end;gap:5px;margin-top:12px}.signal-bars i{flex:1;border-radius:2px 2px 0 0;background:linear-gradient(var(--accent),#30164f)}.signal-bars i:nth-child(1){height:28%}.signal-bars i:nth-child(2){height:48%}.signal-bars i:nth-child(3){height:34%}.signal-bars i:nth-child(4){height:68%}.signal-bars i:nth-child(5){height:43%}.signal-bars i:nth-child(6){height:82%}.signal-bars i:nth-child(7){height:61%}.signal-bars i:nth-child(8){height:94%}.signal-bars i:nth-child(9){height:72%}.signal-bars i:nth-child(10){height:88%}
.float-chip{position:absolute;z-index:3;min-width:142px;padding:10px 12px;border:1px solid #2a3747;border-radius:9px;background:rgba(10,15,22,.96);box-shadow:0 15px 36px rgba(0,0,0,.35);color:#7f8da0;font-size:9px}.float-chip strong{display:block;color:#eef4fb;font-size:10px}.chip-a{top:15px;right:-24px}.chip-b{bottom:0;left:-28px}
.live-network{display:grid;grid-template-columns:2fr repeat(4,1fr);border:1px solid #202b38;border-radius:12px;overflow:hidden;background:#0a0f16}
.network-intro,.network-stat{padding:18px 20px}.network-stat{border-left:1px solid #202b38}.network-stat strong,.network-stat span{display:block}.network-stat strong{font-size:18px}.network-stat span,.network-intro span{color:#758398;font-size:10px;text-transform:uppercase;letter-spacing:.7px}.network-intro strong{display:block;margin:3px 0}
.section-block{padding:100px 0 0}.section-heading{display:grid;grid-template-columns:1fr minmax(300px,.65fr);gap:50px;align-items:end;margin-bottom:30px}.section-heading h2,.security-copy h2,.cta-panel h2{font-size:clamp(34px,4.3vw,58px);line-height:1.02;letter-spacing:-2.4px;margin:9px 0}.section-heading>p{color:#8491a3;line-height:1.75}
.capability-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;padding:1px;background:#202a38;border:1px solid #202a38;border-radius:13px;overflow:hidden}.capability{min-height:285px;padding:25px;background:#0b1018}.capability.wide{grid-column:span 2}.capability-code{display:inline-flex;padding:5px 7px;border:1px solid #2a3748;border-radius:5px;color:var(--accent);font:900 9px/1 ui-monospace,monospace;letter-spacing:1px}.capability h3{margin:35px 0 9px;font-size:20px}.capability p,.capability li{color:#7f8da0;font-size:12px}.capability ul,.access-card ul{padding:0;margin:18px 0 0;list-style:none}.capability li,.access-card li{padding:6px 0;border-top:1px solid #192330}.capability li::before,.access-card li::before{content:"+";margin-right:8px;color:var(--accent)}
.workflow{display:grid;grid-template-columns:repeat(3,1fr);counter-reset:step}.workflow-step{position:relative;padding:24px 24px 24px 76px;border-top:1px solid #263342;counter-increment:step}.workflow-step::before{content:"0" counter(step);position:absolute;left:10px;top:19px;color:#536176;font:800 25px/1 ui-monospace,monospace}.workflow-step h3{margin:0 0 7px}.workflow-step p{color:#7f8da0;font-size:13px}
.access-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.access-card{padding:24px;border:1px solid #202a38;border-radius:12px;background:#0b1018}.access-card.featured{border-color:color-mix(in srgb,var(--primary) 52%,#202a38);box-shadow:inset 0 3px var(--primary)}.access-name{color:var(--accent);font:900 9px/1 ui-monospace,monospace;letter-spacing:1.4px}.access-card h3{font-size:22px;margin:16px 0}.access-card li{color:#8b98aa;font-size:12px}.access-note{margin-top:18px;color:#5f6d80;font-size:10px}
.security-showcase{display:grid;grid-template-columns:.85fr 1.15fr;gap:50px}.trust-list{display:grid;gap:8px;margin-top:25px}.trust-item{display:flex;gap:14px;padding:13px 0;border-top:1px solid #202a38}.trust-item>b{color:var(--accent);font:800 11px/1.6 ui-monospace,monospace}.trust-item strong,.trust-item span{display:block}.trust-item span{color:#758397;font-size:11px}.security-console{align-self:center;padding:20px;border:1px solid #263342;border-radius:12px;background:#070b10;box-shadow:0 30px 75px rgba(0,0,0,.34)}.console-line{display:grid;grid-template-columns:72px 1fr auto;gap:15px;padding:12px 8px;border-bottom:1px solid #17212d;font:11px/1.4 ui-monospace,monospace}.console-line time{color:#59687d}.console-line span{color:#a5b0bf}.console-line b{color:var(--accent)}
.cta-panel{text-align:center;padding:70px 30px;border:1px solid #273444;border-radius:14px;background:radial-gradient(520px 260px at 50% 120%,color-mix(in srgb,var(--primary) 20%,transparent),transparent),#0a0f16}.cta-panel p{max-width:690px;margin:auto;color:#8491a3}.site-footer{display:flex;align-items:center;gap:22px;margin-top:90px;padding:28px 0;border-top:1px solid #202a38;color:#677589;font-size:11px}.site-footer>a:not(.brand){margin-left:auto;text-decoration:none}.site-footer>a:not(.brand)+a{margin-left:0}

/* Subscriptions and billing */
.pricing-hero{padding:76px 0 34px;text-align:center}.pricing-hero h1{font-size:clamp(48px,6vw,78px);line-height:.98;letter-spacing:-4px;margin:18px auto;max-width:980px}.pricing-hero .lead{margin:auto}.pricing-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:34px}.price-card{display:flex;flex-direction:column;min-height:520px;padding:25px;border:1px solid #263342;border-radius:14px;background:linear-gradient(155deg,#111821,#090e15);position:relative;overflow:hidden}.price-card.featured{border-color:#9f7a56;box-shadow:inset 0 3px #d2b079,0 25px 70px rgba(0,0,0,.28)}.price-card .price-plan{color:var(--accent);font:900 11px/1 ui-monospace,monospace;letter-spacing:1.4px}.price-card h2{font-size:28px;margin:15px 0 4px}.price-value{font-size:33px;font-weight:950;letter-spacing:-1.5px}.price-value small{font-size:12px;color:var(--muted);font-weight:700;letter-spacing:0}.price-year{min-height:24px;color:#7f8da0;font-size:11px}.price-card ul{list-style:none;margin:22px 0;padding:0}.price-card li{padding:9px 0;border-top:1px solid #202a38;color:#9da9b8;font-size:12px}.price-card li::before{content:"✓";color:#977ed6;margin-right:9px}.price-card .actions{margin-top:auto}.price-card .btn{width:100%}.billing-grid{display:grid;grid-template-columns:minmax(0,.7fr) minmax(420px,1.3fr);gap:18px}.billing-plans{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.billing-plan{padding:18px;border:1px solid #263342;border-radius:12px;background:#0b1119}.billing-plan h3{margin:7px 0}.billing-plan .btn{width:100%;margin-top:10px}.billing-cycle{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:12px}.billing-cycle label{display:flex;align-items:center;gap:7px;padding:9px;border:1px solid #293648;border-radius:8px;font-size:11px}.secure-checkout{display:flex;gap:12px;align-items:center;padding:14px;border:1px solid #2d2346;border-radius:10px;background:#100b19;color:#b8a8dd;font-size:12px}

/* Knowledge Base */
.knowledge-hero{padding:72px 0 34px;max-width:940px}.knowledge-hero h1{font-size:clamp(48px,6vw,82px);line-height:.95;letter-spacing:-4px;margin:20px 0 24px}.knowledge-index{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;margin:24px 0 34px;border:1px solid var(--line);border-radius:13px;overflow:hidden;background:var(--line)}.knowledge-index span{display:flex;gap:9px;align-items:center;min-height:58px;padding:12px;background:#12100e;color:#a79e94;font-size:10px;font-weight:780}.knowledge-index b{color:var(--accent);font:900 9px/1 ui-monospace,monospace}.knowledge-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.knowledge-card{border:1px solid #332c26;border-radius:12px;background:linear-gradient(145deg,#161310,#100f0d);overflow:hidden}.knowledge-card[open]{border-color:#5a493a;background:#181410}.knowledge-card summary{display:grid;grid-template-columns:34px 1fr 24px;align-items:center;gap:10px;min-height:76px;padding:17px 19px;cursor:pointer;list-style:none}.knowledge-card summary::-webkit-details-marker{display:none}.knowledge-card summary span{color:var(--accent);font:900 10px/1 ui-monospace,monospace}.knowledge-card summary strong{font-size:15px}.knowledge-card summary i{display:grid;place-items:center;width:22px;height:22px;border:1px solid #42372e;border-radius:5px;color:#a99a8b;font-style:normal;transition:transform .18s ease}.knowledge-card[open] summary i{transform:rotate(45deg);color:var(--accent)}.knowledge-body{padding:0 19px 19px}.knowledge-body dl{margin:0;border-top:1px solid #302923}.knowledge-body dl>div{display:grid;grid-template-columns:145px 1fr;gap:16px;padding:12px 0;border-bottom:1px solid #28221d}.knowledge-body dl>div:last-child{border-bottom:0}.knowledge-body dt{color:#d7c7b5;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:.75px}.knowledge-body dd{margin:0;color:#9f968c;font-size:12px;line-height:1.65}

/* AEGIS */
.aegis-score{display:grid;place-items:center;width:168px;aspect-ratio:1;border:1px solid #514235;border-radius:50%;background:radial-gradient(circle,#1d1814 0 54%,transparent 55%),conic-gradient(var(--accent) var(--score),#2d2721 0);padding:7px}.aegis-score>div{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;background:#11100e;text-align:center}.aegis-score strong{font-size:38px;line-height:1}.aegis-score span{color:var(--muted);font-size:9px;text-transform:uppercase;letter-spacing:1px}.risk-critical{color:#ff7d88}.risk-high{color:#e5a267}.risk-medium{color:#d5bf78}.risk-low{color:#9a91aa}.dna-code{display:block;max-width:100%;overflow-wrap:anywhere;padding:10px;border:1px solid #332c26;border-radius:7px;background:#0d0c0b;color:#d2b079;font:10px/1.5 ui-monospace,monospace}

/* Dedicated ticket center */
.ticket-center{border-color:#31506a;background:radial-gradient(700px 300px at 100% 0,rgba(56,139,181,.12),transparent),linear-gradient(145deg,#101820,#0c1118)}
.ticket-status-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:18px 0 28px}.ticket-status-grid>div{padding:14px;border:1px solid #273b4d;border-radius:10px;background:#0b1219}.ticket-status-grid strong,.ticket-status-grid span{display:block}.ticket-status-grid strong{margin-bottom:7px;color:#758da2;font:850 9px/1.2 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.8px}.ticket-status-grid span{color:#d8e5ef;font-size:12px;font-weight:800}
.ticket-flow{display:grid;grid-template-columns:1fr auto 1fr auto 1fr auto 1fr;gap:9px;align-items:center;margin-top:22px;padding:14px;border:1px solid #294459;border-radius:10px;background:#091118}.ticket-flow span{padding:9px;border-radius:7px;background:#111d27;color:#c6d9e8;text-align:center;font-size:10px;font-weight:850}.ticket-flow b{color:#5eaacb}
.settings-jump{position:sticky;top:68px;z-index:8;display:flex;gap:7px;overflow-x:auto;margin:0 0 16px;padding:9px;border:1px solid #293645;border-radius:11px;background:rgba(9,13,18,.94);backdrop-filter:blur(14px)}.settings-jump a{flex:0 0 auto;padding:8px 11px;border-radius:7px;color:#8d9bad;text-decoration:none;font-size:10px;font-weight:850}.settings-jump a:hover{background:#182430;color:#e7f2fa}

.settings-jump a.active{background:linear-gradient(135deg,color-mix(in srgb,var(--primary) 24%,#121a2a),#121927);color:#ffffff;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--primary) 48%,transparent)}
.contextbar{display:flex;align-items:center;gap:8px;margin:-8px 0 24px;color:#64738e;font:800 10px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;text-transform:uppercase;letter-spacing:1px}.contextbar strong{color:#cfd8ee}.contextbar b{color:var(--primary)}
.field-invalid{border-color:var(--red)!important;box-shadow:0 0 0 3px rgba(255,102,125,.15)!important}.section-attention{border-color:rgba(255,102,125,.55)!important;box-shadow:0 0 0 2px rgba(255,102,125,.08),0 20px 70px rgba(0,0,0,.34)!important}
.live-sync{display:inline-flex;align-items:center;gap:6px;padding:3px 7px;border:1px solid var(--line);border-radius:999px;color:#7d8aa2;font:800 9px/1.4 ui-monospace,monospace;letter-spacing:.6px}.live-sync.is-live{border-color:rgba(149,82,224,.3);background:rgba(149,82,224,.08);color:var(--accent)}.live-sync.is-live::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--accent);box-shadow:0 0 10px var(--accent)}
.support-message{padding:15px!important;background:linear-gradient(145deg,rgba(16,23,42,.98),rgba(9,14,26,.98))!important}.support-message p{white-space:pre-wrap;overflow-wrap:anywhere}
.cycle-disabled{opacity:.48;cursor:not-allowed}.billing-cycle label:has(input:checked){border-color:color-mix(in srgb,var(--primary) 55%,var(--line));background:color-mix(in srgb,var(--primary) 10%,transparent)}
/* 14.0 visual cleanup: remove the previous brown legacy skin without changing layout semantics */
body{background:linear-gradient(rgba(255,255,255,.014) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.014) 1px,transparent 1px),radial-gradient(900px 560px at 72% -8%,color-mix(in srgb,var(--primary) 18%,transparent),transparent 72%),#060812;background-size:48px 48px,48px 48px,auto,auto}.topbar{background:rgba(6,8,18,.90)}.brand-mark{background:linear-gradient(145deg,var(--primary),#372789);color:#ffffff}.sidebar{background:linear-gradient(180deg,rgba(9,13,26,.97),rgba(6,9,18,.94))}.side-link:hover{background:#111a2c;border-color:#25324a}.side-link.active{background:linear-gradient(90deg,color-mix(in srgb,var(--primary) 20%,#10172a),#101725);border-color:color-mix(in srgb,var(--primary) 35%,#283650)}.card{background:linear-gradient(145deg,rgba(16,23,42,.98),rgba(9,14,25,.98));border-color:#293650}.stat{background:#101725}.btn.secondary{background:#111827;border-color:#2c3a55;color:#dbe5f7}.locale-switch{background:#0b1020}.locale-switch a.active{background:#18223a}.switch{background:#0d1423;border-color:#293650}.switch:hover{background:#121c30;border-color:#3b4b6d}.knowledge-card{background:linear-gradient(145deg,#10172a,#0b1020);border-color:#293650}.knowledge-card[open]{background:#121a2c;border-color:#425575}.knowledge-index span{background:#101725}.aegis-score>div{background:#0b1020}.dna-code{background:#0a0f1b;border-color:#293650;color:#b9c5ff}.price-card.featured{border-color:color-mix(in srgb,var(--primary) 52%,#293650);box-shadow:inset 0 3px var(--primary),0 25px 70px rgba(0,0,0,.28)}

@media(min-width:1500px){.owner-mode main{max-width:1700px}.owner-server-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:1180px) and (min-width:901px){.access-grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:1180px){.marketing .hero{grid-template-columns:1fr;gap:25px}.product-stage{max-width:760px}.live-network{grid-template-columns:repeat(2,1fr)}.network-intro{grid-column:1/-1}.network-stat{border-top:1px solid #202b38}.capability-grid{grid-template-columns:repeat(2,1fr)}.capability.wide{grid-column:auto}.owner-server-actions{grid-template-columns:repeat(2,1fr)}.knowledge-index{grid-template-columns:repeat(2,1fr)}.pricing-grid{grid-template-columns:repeat(2,1fr)}.billing-grid{grid-template-columns:1fr}.billing-plans{grid-template-columns:1fr}}
@media(max-width:900px){.app{grid-template-columns:1fr}.sidebar{display:none}main{padding:28px 18px 80px}.public-main{padding-top:0}.marketing .hero{min-height:auto;padding-top:60px}.topbar-inner{padding:0 16px}.section-heading,.security-showcase{grid-template-columns:1fr}.live-network{grid-template-columns:1fr 1fr}.owner-server-grid{grid-template-columns:1fr}.workflow{grid-template-columns:1fr}.workflow-step{border-top:1px solid #263342}.access-grid{grid-template-columns:1fr}.knowledge-grid{grid-template-columns:1fr}.site-footer{flex-wrap:wrap}.site-footer>a:not(.brand){margin-left:0}.ticket-status-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ticket-flow{grid-template-columns:1fr}.ticket-flow b{display:none}}
@media(max-width:600px){.topbar{height:64px}.marketing .hero h1{font-size:48px;letter-spacing:-3px}.product-stage{display:none}.capability-grid{grid-template-columns:1fr}.live-network{grid-template-columns:1fr}.network-intro,.network-stat{grid-column:auto;border-left:0}.section-block{padding-top:70px}.owner-server-metrics{grid-template-columns:repeat(2,1fr)}.owner-server-actions{grid-template-columns:1fr}.owner-package{grid-template-columns:1fr}.page-head{align-items:flex-start;flex-direction:column}.stats{grid-template-columns:1fr 1fr}.stat{padding:15px}.console-line{grid-template-columns:60px 1fr}.console-line b{display:none}.knowledge-hero h1{font-size:45px;letter-spacing:-2.6px}.knowledge-index{grid-template-columns:1fr}.knowledge-body dl>div{grid-template-columns:1fr;gap:3px}.pricing-grid{grid-template-columns:1fr}.pricing-hero h1{font-size:44px;letter-spacing:-2.5px}.billing-plans{grid-template-columns:1fr}}

/* NEXA 21 Reborn • preserve the established control-center layout */
:root{--primary:#497bf4;--accent:#8fcaff;--bg:#070c18;--panel:#0c1527;--card:#101b30;--card2:#14233d;--line:#263d60;--muted:#9cabc3;--text:#edf4ff;--shadow:0 18px 55px rgba(0,5,18,.4)}
body{background:radial-gradient(1000px 650px at 82% -10%,rgba(74,119,238,.17),transparent 70%),radial-gradient(900px 600px at 4% 48%,rgba(61,180,215,.07),transparent 68%),#070c18;background-attachment:fixed;color:var(--text)}
body::before{background:linear-gradient(180deg,rgba(7,12,24,.06),rgba(7,12,24,.45))}
.topbar{background:rgba(9,17,32,.94);border-color:#233753;backdrop-filter:blur(18px)}
.sidebar{background:rgba(9,17,31,.96);border-color:#213550}.brand-mark{background:linear-gradient(145deg,#99d2ff,#4e7ff3);color:#08152a}.brand-text{color:#edf6ff}.brand-mark::after{border-color:rgba(8,21,42,.2)}
.card,.section,.stat{background:linear-gradient(150deg,rgba(17,30,51,.96),rgba(11,21,38,.96));border-color:var(--line);box-shadow:0 9px 28px rgba(0,5,18,.18)}
.card:hover{border-color:#375b89}.side-link:hover,.side-link.active,.navlinks a.active{background:#15283e;border-color:#304f74}.side-link.active::before{background:#78bcff;box-shadow:0 0 15px rgba(95,176,255,.35)}
.btn{transition:transform .16s,box-shadow .16s,background .16s}.btn:hover{transform:translateY(-1px);box-shadow:0 6px 22px rgba(39,112,235,.21)}.btn.secondary{background:#142338;border-color:#2d486a;color:#d3e5fa}.btn.green{background:linear-gradient(135deg,#397cec,#3162c7);border-color:#5999fa;color:#ffffff}
.locale-switch{background:#101f34}.locale-switch a.active{background:#234361}.live-pill{background:#0b2027;border-color:#224d52;color:#bc8ee1}.live-dot{background:#9b5ad7;box-shadow:0 0 0 3px rgba(155,90,215,.12)}
input,select,textarea{background:#09182b!important;border-color:#294561!important;color:#e2efff!important}input:focus,select:focus,textarea:focus{border-color:#75b6ff!important;box-shadow:0 0 0 3px rgba(79,154,245,.14)!important;outline:none}.notice{border-color:#305174;background:#102641}.notice.warn{border-color:#826c39;background:#2a241a}.notice.error{border-color:#843c51;background:#291825}
.support-message p{white-space:pre-wrap;overflow-wrap:anywhere}.record{background:rgba(13,27,46,.85);border-color:#294360}.record:hover{background:#152f4c;border-color:#4774a3}.ticket-center{background:radial-gradient(600px 350px at 100% 0,rgba(60,146,242,.14),transparent),#0e1b2c;border-color:#365775}
.section-kicker{color:#8fcaff}.muted,.help{color:#9eafc5}.savebar{background:rgba(9,20,37,.96);border-color:#304e70;backdrop-filter:blur(12px)}.live-sync.is-live{color:#9f67d9}.stat-value{color:#edf5ff}
:focus-visible{outline:2px solid #86c5ff;outline-offset:3px}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important;animation:none!important}}


`;
}

function controlOsOverride(){return `
/* NEXA CONTROL OS · authenticated dashboard redesign; presentation only */
html body.nexa-v153.app-redesign-v26{
 --bg:#070b17!important;--panel:#0d1426!important;--card:#141d32!important;
 --card2:#1b2740!important;--line:#303e60!important;--text:#f4f6ff!important;
 --muted:#a8b7d1!important;--primary:#918cff!important;--accent:#84c8ff!important;
 --cyan:#84c8ff!important;--gold:#eecb8a!important;
 background:radial-gradient(900px 560px at 83% -9%,rgba(110,92,220,.16),transparent 70%),#080d1c!important;
 color:#f4f6ff!important;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif!important
}
html body.nexa-v153.app-redesign-v26 .topbar{
 height:74px!important;background:rgba(8,13,28,.97)!important;
 border-bottom:1px solid #2b3855!important;box-shadow:0 8px 35px #03060d55!important
}
html body.nexa-v153.app-redesign-v26 .topbar-inner{padding:0 27px!important}
html body.nexa-v153.app-redesign-v26 .brand-mark,
html body.nexa-v153.app-redesign-v26 .v2-sidebar-mark{
 background:linear-gradient(140deg,#a2e1ff,#938aff)!important;color:#10162b!important;
 border-radius:13px!important;box-shadow:0 0 0 1px #aecbff70,0 10px 24px #666cda33!important
}
html body.nexa-v153.app-redesign-v26 .brand-text{color:#f4f7ff!important;font-weight:850!important}
html body.nexa-v153.app-redesign-v26 .brand-text span{color:#9acaff!important}
html body.nexa-v153.app-redesign-v26 .v2-top-context>span,
html body.nexa-v153.app-redesign-v26 .v2-sidebar-head small,
html body.nexa-v153.app-redesign-v26 .workspace-overline,
html body.nexa-v153.app-redesign-v26 .section-kicker{color:#9bb2eb!important;letter-spacing:.12em!important}
html body.nexa-v153.app-redesign-v26 .live-pill,
html body.nexa-v153.app-redesign-v26 .workspace-status{
 color:#b8d5ff!important;background:#17223c!important;border:1px solid #405779!important;border-radius:99px!important
}
html body.nexa-v153.app-redesign-v26 .v2-app{
 grid-template-columns:270px minmax(0,1fr)!important;min-height:calc(100vh - 74px)!important;
 background:transparent!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar{
 background:linear-gradient(180deg,#0e172a,#0a1021)!important;border-right:1px solid #293955!important;
 padding:28px 15px!important;box-shadow:none!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-head{
 background:#16233b!important;border:1px solid #334967!important;
 padding:14px!important;border-radius:15px!important;margin-bottom:22px!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav a,
html body.nexa-v153.app-redesign-v26 .side-link{
 color:#b1bfd8!important;border:1px solid transparent!important;
 border-radius:11px!important;transition:background .15s,border-color .15s!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav a:hover,
html body.nexa-v153.app-redesign-v26 .side-link:hover{
 background:#1b2a47!important;border-color:#354e79!important;color:#ffffff!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav a.active,
html body.nexa-v153.app-redesign-v26 .side-link.active{
 color:#ffffff!important;background:linear-gradient(105deg,#303c6c,#1b2c50)!important;
 border-color:#626eae!important;box-shadow:inset 3px 0 #a6b8ff!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-foot{
 border-top:1px solid #2d3e5e!important;color:#94a9c7!important
}
html body.nexa-v153.app-redesign-v26 .workspace-main{
 max-width:none!important;min-width:0!important;
 padding:34px clamp(21px,3.3vw,58px) 65px!important;background:transparent!important
}
html body.nexa-v153.app-redesign-v26 .workspace-heading{
 border-bottom:1px solid #2a3b57!important;padding-bottom:24px!important;margin-bottom:29px!important
}
html body.nexa-v153.app-redesign-v26 .workspace-heading h1{
 color:#f8f9ff!important;font-size:clamp(32px,3.1vw,46px)!important;
 font-weight:820!important;letter-spacing:-.052em!important
}
html body.nexa-v153.app-redesign-v26 .workspace-heading p{color:#a5b4cd!important}
html body.nexa-v153.app-redesign-v26 .workspace-content{max-width:1470px!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .card,
html body.nexa-v153.app-redesign-v26 .workspace-content .section,
html body.nexa-v153.app-redesign-v26 .workspace-content .owner-server,
html body.nexa-v153.app-redesign-v26 .workspace-content .stat,
html body.nexa-v153.app-redesign-v26 .workspace-content .stat-card,
html body.nexa-v153.app-redesign-v26 .workspace-content .status-card,
html body.nexa-v153.app-redesign-v26 .workspace-content .n5-widget{
 background:linear-gradient(145deg,#17233b,#101a2d)!important;color:#f0f4ff!important;
 border:1px solid #324765!important;border-radius:17px!important;box-shadow:0 12px 33px #0003!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content .card:hover,
html body.nexa-v153.app-redesign-v26 .workspace-content .owner-server:hover{border-color:#6989c4!important}
html body.nexa-v153.app-redesign-v26 .workspace-content h1,
html body.nexa-v153.app-redesign-v26 .workspace-content h2,
html body.nexa-v153.app-redesign-v26 .workspace-content h3{color:#f5f8ff!important;letter-spacing:-.025em!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .muted,
html body.nexa-v153.app-redesign-v26 .workspace-content .help{color:#aabbd4!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .btn{
 border-radius:10px!important;background:#233557!important;border:1px solid #4b658e!important;
 color:#eaf0ff!important;font-weight:700!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content .btn:hover{
 background:#324773!important;border-color:#7d9be0!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content .btn.green,
html body.nexa-v153.app-redesign-v26 .workspace-content .btn.primary{
 background:linear-gradient(115deg,#8ac8ff,#a39bff)!important;border-color:transparent!important;
 color:#0d152e!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content input,
html body.nexa-v153.app-redesign-v26 .workspace-content select,
html body.nexa-v153.app-redesign-v26 .workspace-content textarea{
 background:#0c172b!important;color:#eef3ff!important;
 border:1px solid #405478!important;border-radius:10px!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content input:focus,
html body.nexa-v153.app-redesign-v26 .workspace-content select:focus,
html body.nexa-v153.app-redesign-v26 .workspace-content textarea:focus{
 outline:2px solid #88b4ff55!important;border-color:#94baff!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content table{
 background:#121d32!important;border:1px solid #334967!important;border-radius:12px!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content th{background:#202e4b!important;color:#c6d6f3!important}
html body.nexa-v153.app-redesign-v26 .workspace-content td{border-bottom-color:#2f415f!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .badge{
 background:#28365b!important;border:1px solid #586c9d!important;color:#d7e0ff!important;border-radius:8px!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content .owner-view-tabs a,
html body.nexa-v153.app-redesign-v26 .workspace-content .tabs a{
 background:#14213a!important;border:1px solid #344b70!important;color:#b4c6e8!important;border-radius:10px!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content .owner-view-tabs a.active,
html body.nexa-v153.app-redesign-v26 .workspace-content .tabs a.active{
 background:#304879!important;color:#ffffff!important;border-color:#84a2e8!important
}
html body.nexa-v153.app-redesign-v26 .profile-menu summary,
html body.nexa-v153.app-redesign-v26 .locale-switch{
 background:#14233c!important;border-color:#374f72!important
}
html body.nexa-v153.app-redesign-v26 .profile-popover{
 background:#142038!important;border-color:#3a5175!important
}
/* One shared NEXA palette across Owner Center, server directory and server workspaces. */
body.nexa-v153.app-redesign-v26{
 --nexa-surface:#111a2e;--nexa-surface-raised:#17233b;--nexa-border:#34496d;
 --nexa-accent:#9690ff;--nexa-cyan:#8bd5ff;--nexa-copy:#aab8d2
}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-welcome{
 border-color:#3b4b78!important;
 background:radial-gradient(720px 250px at 84% -25%,rgba(127,112,255,.25),transparent 70%),linear-gradient(120deg,#17233e,#0e172b 76%)!important;
 box-shadow:0 20px 55px rgba(0,0,0,.26),inset 0 1px rgba(255,255,255,.035)!important
}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-command-hero p,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-welcome p{color:#aab8d2!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results{
 border-color:#344563!important;background:linear-gradient(145deg,#111b30,#0c1425)!important
}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a{color:#b4c1dc!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a:hover,
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a.active{
 border-color:#59679e!important;background:linear-gradient(110deg,#303c70,#1d2c4c)!important;color:#ffffff!important
}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-workspace-nav a.active span{color:#a9b5ff!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-lead{
 border-color:#435584!important;background:linear-gradient(135deg,#202e55,#121d35 76%)!important
}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-overview-lead p{color:#aab8d2!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list a{
 border-color:#35496b!important;background:linear-gradient(145deg,#182540,#101a2d)!important
}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list a:hover{border-color:#7180c0!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list span{color:#9ba9d5!important}
body.nexa-v153.app-redesign-v26.owner-mode:not(.nexa-settings-page) .owner-shortcut-list b{color:#edf2ff!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics{border-color:#344563!important;background:#344563!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics>div{background:#121d33!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics>div>span,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-metrics strong small{color:#9eafce!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .network-live i{background:#9a61d9!important;box-shadow:0 0 11px #9a61d966!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail h3,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-results-head h3{color:#f0f3ff!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-rail>p{color:#aab8d2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-rail-note,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-results-head .server-network-result{
 border-color:#405474!important;background:#172540!important;color:#bed0f0!important
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-rail-note b{color:#e0e9ff!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .directory-rail-note span{color:#aab8d2!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server>.actions{border-color:#2d3f60!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .owner-search input,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content input:not([type=checkbox]):not([type=radio]),
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content select,
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content textarea{
 border-color:#405478!important;background:#0c172b!important;color:#eef3ff!important
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .btn:not(.secondary):not(.danger):not(.red){
 background:linear-gradient(115deg,#8ac8ff,#9690ff)!important;border-color:transparent!important;color:#0d152e!important;box-shadow:0 7px 22px rgba(108,134,255,.16)!important
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .btn.secondary{
 border-color:#405478!important;background:#172540!important;color:#e3ebff!important
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice{
 border-color:#405478!important;background:#13213a!important;color:#d9e7ff!important
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice.warn{border-color:#75633f!important;background:#2c271d!important;color:#f0dfb0!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .notice.error{border-color:#75445a!important;background:#291a2a!important;color:#f3c6d5!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .record{border-color:#344563!important;background:#111b30!important;color:#e7edff!important}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .workspace-content .record:hover{border-color:#7180c0!important;background:#182644!important}
@media(prefers-reduced-motion:reduce){body.nexa-v153.app-redesign-v26 *{animation:none!important;transition:none!important}}
@media(max-width:920px){
 html body.nexa-v153.app-redesign-v26 .v2-app{display:block!important}
 html body.nexa-v153.app-redesign-v26 .v2-sidebar{width:280px!important}
 html body.nexa-v153.app-redesign-v26 .workspace-main{padding:22px 18px 50px!important}
}
@media(max-width:600px){
 html body.nexa-v153.app-redesign-v26 .workspace-heading h1{font-size:30px!important}
 html body.nexa-v153.app-redesign-v26 .workspace-heading{display:block!important}
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server{
 position:relative;isolation:isolate;overflow:hidden;perspective:900px;
 transform-style:preserve-3d;transition:transform .28s ease,border-color .28s ease,box-shadow .28s ease;
 animation:nexaServerEnter .55s both
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server:nth-child(2){animation-delay:.06s}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server:nth-child(3){animation-delay:.12s}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server:nth-child(n+4){animation-delay:.18s}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-directory-results .dashboard-server:hover{
 transform:translateY(-4px) rotateX(1deg);border-color:#7381bb!important;
 box-shadow:0 20px 48px #0005,0 0 0 1px #8f7af722!important
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-card-glow{
 position:absolute;z-index:-1;inset:-1px auto auto 36%;width:180px;height:110px;
 background:radial-gradient(ellipse,#8170ff24,transparent 72%);pointer-events:none
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-health{
 display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-top:8px;color:#aab8cf;font-size:11px
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-health strong{color:#9e8ce4;font-size:10px;font-weight:800}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-health i{
 width:7px;height:7px;border-radius:50%;background:#7157d6;box-shadow:0 0 12px #7157d688
}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-card-actions{grid-column:1/-1;display:grid;grid-template-columns:1fr;gap:9px;margin-top:6px;padding-top:12px;border-top:1px solid #293953}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-card-actions .btn{justify-content:center;min-height:42px}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-card-subscription{justify-self:center;color:#a9bad5;font-size:10px;text-decoration:none}
body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-card-subscription:hover{color:#ffffff;text-decoration:underline}
.module-state{display:inline-flex!important;width:max-content;max-width:100%;margin:0 0 7px;padding:4px 8px;border:1px solid transparent;border-radius:999px;font-size:9px;font-weight:850;letter-spacing:.25px;line-height:1.2}
.module-state.is-active{color:#a69ce8;background:#20153b;border-color:#3b2d68}
.module-state.is-inactive{color:#bec6d6;background:#263044;border-color:#3a4964}
.module-state.is-locked{color:#f3ce88;background:#3a3020;border-color:#655031}
.switch.locked{opacity:.88}
@keyframes nexaServerEnter{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
@media(max-width:620px){body.nexa-v153.app-redesign-v26:not(.nexa-settings-page) .server-health{font-size:10px}}
@media(prefers-reduced-motion:reduce){
 html body.nexa-v153.app-redesign-v26 *{transition:none!important;animation:none!important}
}


/* Distinct but restrained menu accents, with motion kept accessible. */
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link{position:relative;overflow:hidden;transition:color .2s ease,background .2s ease,border-color .2s ease,transform .2s ease,box-shadow .2s ease}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link::after{content:"";position:absolute;inset:0 auto 0 0;width:2px;background:var(--menu-accent,#8e82d5);opacity:0;transition:opacity .2s ease}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link:hover{transform:translateX(3px);border-color:color-mix(in srgb,var(--menu-accent,#8e82d5) 45%,transparent);background:color-mix(in srgb,var(--menu-accent,#8e82d5) 11%,#111b2c);color:#f5f7ff}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link.active{border-color:color-mix(in srgb,var(--menu-accent,#8e82d5) 46%,#283650);background:linear-gradient(100deg,color-mix(in srgb,var(--menu-accent,#8e82d5) 18%,#101a2d),#121d31 75%);box-shadow:inset 0 1px #ffffff0b,0 8px 20px #0002}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link.active::after{opacity:1}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link .side-icon{color:var(--menu-accent,#8e82d5);transition:filter .2s ease}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link:hover .side-icon{filter:drop-shadow(0 0 5px color-mix(in srgb,var(--menu-accent,#8e82d5) 55%,transparent))}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/dashboard"]{--menu-accent:#8e7dd8}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/billing"]{--menu-accent:#8eb8ff}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/owner?view=overview"]{--menu-accent:#9177d6}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/owner/btk"]{--menu-accent:#c2a0ff}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/owner/operators"]{--menu-accent:#ed9fc4}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/owner/releases"]{--menu-accent:#f6b978}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/owner/templates"]{--menu-accent:#7bd4e4}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/owner/support"]{--menu-accent:#f1d27e}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/owner/diagnostics"]{--menu-accent:#f08b91}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link[href*="/control"]{--menu-accent:#9697ff}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a{transition:transform .18s ease,filter .18s ease,border-color .18s ease}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:hover{transform:translateY(-2px);filter:brightness(1.13)}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+1){--menu-accent:#8f85d5}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+2){--menu-accent:#8db7ff}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+3){--menu-accent:#c29aff}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+4){--menu-accent:#ed9fbc}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+5){--menu-accent:#80d2df}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+6){--menu-accent:#edc879}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n){--menu-accent:#e79b78}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a.active{background:color-mix(in srgb,var(--menu-accent,#8996ff) 17%,#10172a)!important;border-color:color-mix(in srgb,var(--menu-accent,#8996ff) 50%,#26334f)!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a span{color:var(--menu-accent,#8996ff)!important}
html body.nexa-v153.app-redesign-v26 .owner-center-panel{animation:nexaWorkspaceIn .28s cubic-bezier(.2,.7,.2,1) both}
html body.nexa-v153.app-redesign-v26 .owner-server{transition:transform .2s ease,border-color .2s ease,box-shadow .2s ease}
html body.nexa-v153.app-redesign-v26 .owner-server:hover{transform:translateY(-3px);border-color:#6278a6;box-shadow:0 16px 34px #03081675}
html body.nexa-v153.app-redesign-v26 .nexa-promo-send{background:linear-gradient(135deg,#826df1,#596fe1)!important;border-color:#a6a1ff!important;color:#ffffff!important;box-shadow:0 8px 20px #4f62d533}
@media(prefers-reduced-motion:reduce){html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav>a.side-link,html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a,html body.nexa-v153.app-redesign-v26 .owner-server{transition:none!important}}

/* NEXA Control Deck · full signed-in redesign including all server settings */
html body.nexa-v153.app-redesign-v26{
 --bg:#080d19!important;--panel:#10192b!important;--card:#131f35!important;--card2:#1b2b47!important;
 --line:#314665!important;--text:#f2f5ff!important;--muted:#a3b2ca!important;
 --primary:#8e83ff!important;--accent:#9c70d9!important;--cyan:#83c9ff!important;--gold:#edca85!important;
 min-height:100vh;background:
 radial-gradient(820px 500px at 88% -8%,rgba(106,105,227,.17),transparent 68%),
 radial-gradient(720px 460px at 8% 85%,rgba(117,53,192,.08),transparent 70%),
 linear-gradient(160deg,#080d19,#0a1020 70%,#0b1425)!important;
 background-attachment:fixed!important;color:var(--text)!important
}
html body.nexa-v153.app-redesign-v26 .topbar{
 position:sticky!important;top:0;z-index:50;height:72px!important;
 background:rgba(8,13,25,.86)!important;border-bottom:1px solid #273951!important;
 box-shadow:0 12px 38px #02061270!important;backdrop-filter:blur(18px) saturate(135%)
}
html body.nexa-v153.app-redesign-v26 .topbar-inner{gap:15px!important;padding:0 clamp(14px,2.1vw,30px)!important}
html body.nexa-v153.app-redesign-v26 .brand-mark{
 background:linear-gradient(145deg,#998de0,#6caeff 64%,#8d80ff)!important;color:#0b1521!important;
 border:1px solid #c6b2ff4a;border-radius:13px!important;box-shadow:0 0 25px #9467d225!important
}
html body.nexa-v153.app-redesign-v26 .brand-text{font-size:17px!important;font-weight:900!important}
html body.nexa-v153.app-redesign-v26 .brand-text span{color:#9480d9!important}
html body.nexa-v153.app-redesign-v26 .live-pill{background:#181024!important;border-color:#413761!important;color:#a49be0!important}
html body.nexa-v153.app-redesign-v26 .navlinks{gap:3px;padding:4px;border:1px solid #293953;border-radius:12px;background:#0e1728}
html body.nexa-v153.app-redesign-v26 .navlinks a{padding:9px 12px;border-radius:8px;color:#aab8cf!important;transition:.18s ease}
html body.nexa-v153.app-redesign-v26 .navlinks a:hover{background:#1b2940;color:#ffffff!important}
html body.nexa-v153.app-redesign-v26 .navlinks a:nth-child(1){--menu-accent:#907fd8}
html body.nexa-v153.app-redesign-v26 .navlinks a:nth-child(2){--menu-accent:#91b9ff}
html body.nexa-v153.app-redesign-v26 .navlinks a:nth-child(3){--menu-accent:#bf9bff}
html body.nexa-v153.app-redesign-v26 .navlinks a:nth-child(4){--menu-accent:#74d7dd}
html body.nexa-v153.app-redesign-v26 .navlinks a:nth-child(5){--menu-accent:#f0c77e}
html body.nexa-v153.app-redesign-v26 .navlinks a.active{background:color-mix(in srgb,var(--menu-accent) 18%,#10192c);color:#ffffff!important;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--menu-accent) 40%,transparent)}
html body.nexa-v153.app-redesign-v26 .v2-app{grid-template-columns:270px minmax(0,1fr)!important;gap:0!important;min-height:calc(100vh - 72px)!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar{
 position:sticky!important;top:72px!important;height:calc(100vh - 72px)!important;
 padding:22px 14px!important;background:linear-gradient(180deg,rgba(13,23,39,.98),rgba(8,15,27,.98))!important;
 border-right:1px solid #263851!important;box-shadow:8px 0 32px #02071530!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-head{
 min-height:70px!important;padding:12px!important;border:1px solid #34476a!important;border-radius:14px!important;
 background:linear-gradient(125deg,#182948,#132139 64%,#142b2c)!important;box-shadow:inset 0 1px #ffffff0a!important
}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-mark{background:linear-gradient(145deg,#a8a0ff,#a381d8)!important;color:#101526!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-head strong{color:#f3f6ff!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-head small{color:#94a9d8!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-nav{padding:14px 2px 18px!important}
html body.nexa-v153.app-redesign-v26 .side-label{margin:13px 10px 6px!important;color:#8291ad!important;font-size:9px!important;letter-spacing:1.55px!important}
html body.nexa-v153.app-redesign-v26 .side-search{border:1px solid #30435f!important;border-radius:11px!important;background:#101b2c!important}
html body.nexa-v153.app-redesign-v26 .side-search input{color:#eaf1ff!important}
html body.nexa-v153.app-redesign-v26 .side-link{min-height:42px!important;margin:4px 2px!important;padding:10px 12px!important;border:1px solid transparent!important;border-radius:10px!important;color:#9aaac3!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/dashboard"]{--menu-accent:#8b78d5}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/billing"]{--menu-accent:#8eb8ff}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner?view=overview"]{--menu-accent:#9179d6}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/btk"]{--menu-accent:#c3a0ff}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/operators"]{--menu-accent:#ee9fc5}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/releases"]{--menu-accent:#f2b77a}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/templates"]{--menu-accent:#7bd5e2}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/support"]{--menu-accent:#f0d17a}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/diagnostics"]{--menu-accent:#f18a95}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/control"]{--menu-accent:#9b93ff}
html body.nexa-v153.app-redesign-v26 .side-link:hover{transform:translateX(3px)!important;background:color-mix(in srgb,var(--menu-accent,#8ea9ff) 12%,#111d31)!important;border-color:color-mix(in srgb,var(--menu-accent,#8ea9ff) 32%,transparent)!important;color:#ffffff!important}
html body.nexa-v153.app-redesign-v26 .side-link.active{background:linear-gradient(110deg,color-mix(in srgb,var(--menu-accent,#8ea9ff) 21%,#121e32),#121e32 75%)!important;border-color:color-mix(in srgb,var(--menu-accent,#8ea9ff) 52%,#263a58)!important;color:#f6f7ff!important;box-shadow:0 8px 22px #03081650!important}
html body.nexa-v153.app-redesign-v26 .side-icon{color:var(--menu-accent,#a186d7)!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-foot{border-top:1px solid #263850!important;color:#8193ae!important}
html body.nexa-v153.app-redesign-v26 .workspace-main{max-width:none!important;padding:34px clamp(20px,3vw,48px) 90px!important}
html body.nexa-v153.app-redesign-v26 .workspace-heading{
 position:relative;overflow:hidden;align-items:center!important;min-height:132px;margin:0 0 23px!important;padding:25px 28px!important;
 border:1px solid #35486b!important;border-radius:17px!important;
 background:radial-gradient(460px 170px at 95% 0,rgba(137,122,255,.21),transparent 72%),linear-gradient(112deg,#172744,#111c30 68%,#142a2a)!important;
 box-shadow:0 16px 42px #02081650!important
}
html body.nexa-v153.app-redesign-v26 .workspace-heading::after{
 content:"";position:absolute;right:-60px;top:-180px;width:340px;height:340px;border:1px solid #aebeff1c;border-radius:50%;
 box-shadow:0 0 0 28px #93a6ff08,0 0 0 58px #93a6ff06;pointer-events:none;animation:nexaOrbit 22s linear infinite
}
@keyframes nexaOrbit{to{transform:rotate(360deg)}}
html body.nexa-v153.app-redesign-v26 .workspace-overline{color:#98aaf0!important;font-size:9px!important;letter-spacing:2px!important}
html body.nexa-v153.app-redesign-v26 .workspace-heading h1{font-size:clamp(31px,3.8vw,48px)!important;letter-spacing:-1.6px!important}
html body.nexa-v153.app-redesign-v26 .workspace-heading p{color:#a7b6cf!important}
html body.nexa-v153.app-redesign-v26 .workspace-status{position:relative;z-index:1;background:#191127!important;border-color:#403765!important;color:#a098e3!important}
html body.nexa-v153.app-redesign-v26 .workspace-content{max-width:1480px;margin:0 auto}
html body.nexa-v153.app-redesign-v26 .workspace-content .card,
html body.nexa-v153.app-redesign-v26 .workspace-content .section,
html body.nexa-v153.app-redesign-v26 .workspace-content .stat{
 border-color:#2d4161!important;background:linear-gradient(145deg,#131f34,#101a2b 82%)!important;
 box-shadow:0 11px 30px #03091838,inset 0 1px #ffffff08!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content .card:hover{border-color:#526b96!important;box-shadow:0 16px 36px #02081670,inset 0 1px #ffffff0b!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+1){--tile-accent:#8d77d8}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+2){--tile-accent:#86b8ff}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+3){--tile-accent:#c09aff}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n){--tile-accent:#f0c982}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat-value{color:var(--tile-accent,#aa91d9)!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat-label{color:#9eafca!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .section-kicker{color:#9aabec!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .section-title{letter-spacing:-.6px!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .btn{border-radius:10px!important;transition:transform .18s ease,filter .18s ease,box-shadow .18s ease!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .btn:hover{transform:translateY(-1px);filter:brightness(1.09);box-shadow:0 8px 20px #0003!important}
html body.nexa-v153.app-redesign-v26 .workspace-content input:not([type=checkbox]):not([type=radio]),
html body.nexa-v153.app-redesign-v26 .workspace-content textarea,
html body.nexa-v153.app-redesign-v26 .workspace-content select{
 border:1px solid #344a6d!important;border-radius:10px!important;background:#0d1729!important;color:#edf3ff!important;
 box-shadow:inset 0 1px 5px #02061055!important
}
html body.nexa-v153.app-redesign-v26 .workspace-content input:focus,
html body.nexa-v153.app-redesign-v26 .workspace-content textarea:focus,
html body.nexa-v153.app-redesign-v26 .workspace-content select:focus{border-color:#968cff!important;box-shadow:0 0 0 3px #8e83ff26!important;outline:0!important}
html body.nexa-v153.app-redesign-v26 .guild-settings{animation:nexaDeckEnter .42s cubic-bezier(.2,.7,.2,1) both}
@keyframes nexaDeckEnter{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server{
 position:relative;overflow:hidden;display:flex;align-items:center;gap:18px!important;min-height:150px;padding:26px!important;margin:0 0 18px!important;
 border:1px solid #3b4e79!important;border-radius:17px!important;
 background:radial-gradient(340px 220px at 88% 0,rgba(144,132,255,.28),transparent 72%),linear-gradient(115deg,#182943,#1a2340 57%,#143338)!important;
 box-shadow:0 18px 44px #050a1a66!important
}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server .server-body{position:relative;z-index:1;flex:1}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server h1{font-size:clamp(28px,3.8vw,43px)!important;letter-spacing:-1.4px!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server .section-kicker{color:#a4afff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server .actions{position:relative;z-index:1}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon{
 display:grid!important;grid-template-columns:repeat(6,minmax(0,1fr))!important;gap:8px!important;margin:0 0 16px!important;padding:9px!important;
 border:1px solid #304362!important;border-radius:14px!important;background:#0e1728!important
}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div{
 min-height:61px!important;padding:10px 12px!important;border:1px solid #293c5b!important;border-radius:10px!important;
 background:linear-gradient(145deg,#172640,#121d31)!important
}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+1){--tile-accent:#8b70d9}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+2){--tile-accent:#8db7ff}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+3){--tile-accent:#c19bff}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+4){--tile-accent:#f0c579}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+5){--tile-accent:#75d7dc}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n){--tile-accent:#f092aa}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div strong{color:var(--tile-accent,#e7edff)!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div span:not(.control-pulse){color:#9baac3!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .stats{gap:11px!important;margin:0 0 16px!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .stats .stat{min-height:88px!important;padding:16px!important;border-radius:13px!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings-jump{display:flex!important;position:sticky;top:82px;z-index:20;margin:0 0 16px!important;padding:7px!important;border:1px solid #314363!important;border-radius:12px!important;background:#0d1728ed!important;backdrop-filter:blur(14px)}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings-jump a{padding:9px 13px!important;border-radius:8px!important;background:linear-gradient(120deg,#304071,#24435c)!important;color:#e3e8ff!important;font-weight:850!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings{display:grid!important;gap:14px!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section{
 position:relative;overflow:hidden;margin:0!important;padding:22px!important;border:1px solid #2e4262!important;border-radius:15px!important;
 background:linear-gradient(135deg,#141f34,#101a2c 80%)!important;box-shadow:0 12px 30px #02081740,inset 0 1px #ffffff07!important;
 animation:nexaSectionIn .4s ease both
}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+1){border-top-color:#856ed4!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+2){border-top-color:#88b5ff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+3){border-top-color:#ba9aff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+4){border-top-color:#edc477!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+5){border-top-color:#75cfd7!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n){border-top-color:#e88eaa!important}
@keyframes nexaSectionIn{from{opacity:.5;transform:translateY(8px)}to{opacity:1;transform:none}}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section h2,
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section h3{color:#e9eeff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .field-grid{gap:14px!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings label{color:#e3eaff!important;font-weight:750!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .help,
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .muted{color:#a5b4ce!important}
html body.nexa-v153.app-redesign-v26 .owner-command-hero,
html body.nexa-v153.app-redesign-v26 .network-welcome{border-radius:17px!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav{gap:8px!important;padding:9px!important;border-color:#304565!important;background:linear-gradient(135deg,#111b2d,#101728)!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a{min-height:48px!important;border-radius:10px!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+1){--menu-accent:#8870d7}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+2){--menu-accent:#8cb8ff}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+3){--menu-accent:#c19eff}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+4){--menu-accent:#eb9fbe}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+5){--menu-accent:#77d5dd}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+6){--menu-accent:#ecc879}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n){--menu-accent:#eb9c77}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a.active{background:color-mix(in srgb,var(--menu-accent) 17%,#121a2c)!important;border-color:color-mix(in srgb,var(--menu-accent) 48%,#26334f)!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a span{color:var(--menu-accent)!important}
html body.nexa-v153.app-redesign-v26 .owner-server,
html body.nexa-v153.app-redesign-v26 .home-feature{border-radius:14px!important}
html body.nexa-v153.app-redesign-v26 .workspace-content table{border-collapse:separate!important;border-spacing:0 5px!important}
html body.nexa-v153.app-redesign-v26 .workspace-content th{color:#a7b9d8!important}
html body.nexa-v153.app-redesign-v26 .workspace-content td{background:#111c2f!important;border-top:1px solid #2a3e5e!important;border-bottom:1px solid #2a3e5e!important}
html body.nexa-v153.app-redesign-v26 .workspace-content td:first-child{border-left:1px solid #2a3e5e!important;border-radius:9px 0 0 9px}
html body.nexa-v153.app-redesign-v26 .workspace-content td:last-child{border-right:1px solid #2a3e5e!important;border-radius:0 9px 9px 0}
@media(max-width:980px){
 html body.nexa-v153.app-redesign-v26 .v2-app{grid-template-columns:230px minmax(0,1fr)!important}
 html body.nexa-v153.app-redesign-v26 .workspace-main{padding:24px 20px 70px!important}
 html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon{grid-template-columns:repeat(3,minmax(0,1fr))!important}
}
@media(max-width:700px){
 html body.nexa-v153.app-redesign-v26 .v2-app{display:block!important}
 html body.nexa-v153.app-redesign-v26 .v2-sidebar{position:relative!important;top:auto!important;width:100%;height:auto!important;max-height:42vh;border-right:0!important;border-bottom:1px solid #263851!important}
 html body.nexa-v153.app-redesign-v26 .workspace-main{padding:18px 14px 60px!important}
 html body.nexa-v153.app-redesign-v26 .workspace-heading{align-items:flex-start!important;flex-direction:column!important;padding:20px!important}
 html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon{grid-template-columns:repeat(2,minmax(0,1fr))!important}
 html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server{align-items:flex-start!important;flex-wrap:wrap}
 html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server .actions{width:100%;display:flex;flex-wrap:wrap}
}
@media(prefers-reduced-motion:reduce){
 html body.nexa-v153.app-redesign-v26 .workspace-heading::after,
 html body.nexa-v153.app-redesign-v26 .guild-settings,
 html body.nexa-v153.app-redesign-v26 .guild-settings .settings>section{animation:none!important}
 html body.nexa-v153.app-redesign-v26 *,
 html body.nexa-v153:has(.nexa-home) .nexa-home *{scroll-behavior:auto!important;transition:none!important}

/* NIGHTSHIFT: unified indigo / violet / blue identity across all routes */
html body.nexa-v153{
 --bg:#090c19!important;--panel:#11182c!important;--card:#151e35!important;--card2:#1d2947!important;--line:#354267!important;--text:#f3f5ff!important;--muted:#a6b4d0!important;--primary:#9b8bff!important;--accent:#70c8ff!important;--cyan:#76d5e5!important;--gold:#edc77d!important;
 background:radial-gradient(900px 520px at 86% -10%,rgba(106,91,226,.17),transparent 66%),radial-gradient(730px 460px at 5% 90%,rgba(53,139,220,.10),transparent 68%),linear-gradient(145deg,#090c19,#0b1020 58%,#10152a)!important;background-attachment:fixed!important;color:#f3f5ff!important
}
html body.nexa-v153 .topbar{background:#090c19e8!important;border-color:#303c5d!important;box-shadow:0 12px 38px #03061175!important;backdrop-filter:blur(18px) saturate(140%)}
html body.nexa-v153 .brand-mark{background:linear-gradient(145deg,#86dfff,#9183ff 62%,#d28cff)!important;color:#0d1222!important;border-color:#c0bcff65!important;box-shadow:0 0 24px #8776ff35!important}
html body.nexa-v153 .brand-text{color:#f3f5ff!important}html body.nexa-v153 .brand-text span{color:#a396ff!important}
html body.nexa-v153 .live-pill{background:#121b32!important;border-color:#3a4a72!important;color:#bdcaff!important}
html body.nexa-v153 .navlinks{border-color:#303d61!important;background:#10182b!important}
html body.nexa-v153 .navlinks a{color:#aab8d1!important;border-radius:8px;transition:background .18s,color .18s,transform .18s}
html body.nexa-v153 .navlinks a:nth-child(1){--site-menu:#78cfff}html body.nexa-v153 .navlinks a:nth-child(2){--site-menu:#aa9aff}html body.nexa-v153 .navlinks a:nth-child(3){--site-menu:#e89ed2}html body.nexa-v153 .navlinks a:nth-child(4){--site-menu:#6ed4df}html body.nexa-v153 .navlinks a:nth-child(5){--site-menu:#f0c77e}
html body.nexa-v153 .navlinks a:hover,html body.nexa-v153 .navlinks a.active{color:var(--site-menu,#c2ccff)!important;background:color-mix(in srgb,var(--site-menu,#8b93ff) 12%,#121a2e)!important}
html body.nexa-v153 .locale-switch,html body.nexa-v153 .profile-menu summary{background:#131d33!important;border-color:#364a70!important}html body.nexa-v153 .profile-popover{background:#111b30!important;border-color:#394d73!important}
html body.nexa-v153 .public-main{color:#f3f5ff!important}
html body.nexa-v153 .public-main h1,html body.nexa-v153 .public-main h2,html body.nexa-v153 .public-main h3{color:#f3f5ff!important}
html body.nexa-v153 .public-main p,html body.nexa-v153 .public-main .muted,html body.nexa-v153 .public-main .help{color:#a9b7d1!important}
html body.nexa-v153 .public-main .section-kicker{color:#a398ff!important;letter-spacing:.14em!important}
html body.nexa-v153 .public-main .page-head{border-color:#354267!important}
html body.nexa-v153 .public-main .card,html body.nexa-v153 .public-main .section,html body.nexa-v153 .public-main .panel,html body.nexa-v153 .public-main .feature-card{
 border-color:#354267!important;background:linear-gradient(145deg,#151f36,#10182a 82%)!important;color:#f0f3ff!important;box-shadow:0 14px 40px #02061355,inset 0 1px #ffffff08!important;border-radius:14px!important
}
html body.nexa-v153 .public-main .card:nth-child(4n+1){border-top-color:#9c8cff!important}html body.nexa-v153 .public-main .card:nth-child(4n+2){border-top-color:#75cfff!important}html body.nexa-v153 .public-main .card:nth-child(4n+3){border-top-color:#e59ed3!important}html body.nexa-v153 .public-main .card:nth-child(4n){border-top-color:#ebc77f!important}
html body.nexa-v153 .public-main .btn,html body.nexa-v153 .public-main a.btn{border-radius:10px!important;transition:transform .18s ease,filter .18s ease,box-shadow .18s ease!important}
html body.nexa-v153 .public-main .btn:hover{transform:translateY(-1px);filter:brightness(1.09)}
html body.nexa-v153 .public-main .btn.green,html body.nexa-v153 .public-main .btn.primary{background:linear-gradient(130deg,#a697ff,#6d80f1)!important;border-color:#a79cff!important;color:#0b1021!important;box-shadow:0 9px 27px #756ef144!important}
html body.nexa-v153 .public-main input:not([type=checkbox]):not([type=radio]),html body.nexa-v153 .public-main textarea,html body.nexa-v153 .public-main select{border:1px solid #354970!important;border-radius:10px!important;background:#0e172a!important;color:#eff3ff!important;box-shadow:inset 0 1px 5px #02061155!important}
html body.nexa-v153 .public-main input:focus,html body.nexa-v153 .public-main textarea:focus,html body.nexa-v153 .public-main select:focus{border-color:#9b8bff!important;box-shadow:0 0 0 3px #8e83ff28!important;outline:0!important}
html body.nexa-v153 .public-main table th{color:#b1bfdb!important}html body.nexa-v153 .public-main table td{background:#111c30!important;border-color:#2d4161!important;color:#e6ecfa!important}
html body.nexa-v153 .public-main .status-ok,html body.nexa-v153 .public-main .live-sync.is-live{color:#78d5ed!important}
html body.nexa-v153 .public-main .badge{border-color:#455a82!important;background:#1a2741!important;color:#c5d0eb!important}
html body.nexa-v153 .public-main .pricing-card,html body.nexa-v153 .public-main .plan-card,html body.nexa-v153 .public-main .pricing-plan{background:radial-gradient(350px 140px at 100% 0,#6d67d923,transparent 72%),linear-gradient(150deg,#161f39,#10182a)!important;border:1px solid #3a4b72!important;border-radius:16px!important;box-shadow:0 18px 48px #02061360!important}
html body.nexa-v153 .public-main .pricing-card.featured,html body.nexa-v153 .public-main .plan-card.featured,html body.nexa-v153 .public-main .popular{border-color:#9187ff!important;box-shadow:0 0 0 1px #9187ff44,0 18px 50px #5d54d928!important}
html body.nexa-v153 .footer-note,html body.nexa-v153 .public-main footer{color:#909fbb!important;border-color:#2f3e5e!important}
html body.nexa-v153 .footer-note a,html body.nexa-v153 .public-main footer a{color:#bbc9e8!important}
html body.nexa-v153 .notice{border-color:#46577e!important;background:#161f35!important;color:#e7edff!important}html body.nexa-v153 .notice.error{border-color:#9d5d83!important;background:#2c1a31!important}html body.nexa-v153 .notice.warn{border-color:#78653e!important;background:#2a2519!important}
html body.nexa-v153.app-redesign-v26{--bg:#090c19!important;--panel:#11182c!important;--card:#151e35!important;--card2:#1d2947!important;--line:#354267!important;--primary:#9b8bff!important;--accent:#70c8ff!important;--cyan:#76d5e5!important;--gold:#edc77d!important;background:radial-gradient(900px 520px at 86% -10%,rgba(106,91,226,.17),transparent 66%),radial-gradient(730px 460px at 5% 90%,rgba(53,139,220,.10),transparent 68%),linear-gradient(145deg,#090c19,#0b1020 58%,#10152a)!important}
html body.nexa-v153.app-redesign-v26 .brand-mark{background:linear-gradient(145deg,#86dfff,#9183ff 62%,#d28cff)!important;color:#0d1222!important}
html body.nexa-v153.app-redesign-v26 .brand-text span{color:#a396ff!important}
html body.nexa-v153.app-redesign-v26 .live-pill,html body.nexa-v153.app-redesign-v26 .workspace-status{background:#141c34!important;border-color:#3d4b77!important;color:#b9c7ff!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar{background:linear-gradient(180deg,#0f172b,#0a1020)!important;border-color:#293a59!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-head{background:linear-gradient(125deg,#1b284a,#172038 64%,#18304a)!important;border-color:#394b75!important}
html body.nexa-v153.app-redesign-v26 .v2-sidebar-mark{background:linear-gradient(145deg,#9e91ff,#75d6eb)!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/dashboard"]{--menu-accent:#9d91ff!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/billing"]{--menu-accent:#80ceff!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner?view=overview"]{--menu-accent:#9b8bff!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/btk"]{--menu-accent:#c29aff!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/operators"]{--menu-accent:#ed9fc4!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/releases"]{--menu-accent:#f0b879!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/templates"]{--menu-accent:#77d1e5!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/support"]{--menu-accent:#f0d17a!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/owner/diagnostics"]{--menu-accent:#f18a9a!important}
html body.nexa-v153.app-redesign-v26 .side-link[href*="/control"]{--menu-accent:#75cfff!important}
html body.nexa-v153.app-redesign-v26 .workspace-heading{background:radial-gradient(420px 160px at 95% 0,#6c6adb30,transparent 70%),linear-gradient(112deg,#1a2443,#131b34 68%,#142b44)!important;border-color:#3b4e79!important}
html body.nexa-v153.app-redesign-v26 .workspace-heading::after{border-color:#aebeff1c!important;box-shadow:0 0 0 28px #93a6ff08,0 0 0 58px #93a6ff06!important}
html body.nexa-v153.app-redesign-v26 .workspace-status{color:#a9cbff!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .card,html body.nexa-v153.app-redesign-v26 .workspace-content .section,html body.nexa-v153.app-redesign-v26 .workspace-content .stat{background:linear-gradient(145deg,#151f37,#10182b 82%)!important;border-color:#34466c!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+1){--tile-accent:#a394ff!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+2){--tile-accent:#7dcfff!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n+3){--tile-accent:#e69bd1!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .stat:nth-child(4n){--tile-accent:#edc77d!important}
html body.nexa-v153.app-redesign-v26 .workspace-content .btn.green,html body.nexa-v153.app-redesign-v26 .workspace-content .btn.primary{background:linear-gradient(130deg,#a798ff,#6c80f0)!important;border-color:#aa9fff!important;color:#0a1021!important}
html body.nexa-v153.app-redesign-v26 .workspace-content input:not([type=checkbox]):not([type=radio]),html body.nexa-v153.app-redesign-v26 .workspace-content textarea,html body.nexa-v153.app-redesign-v26 .workspace-content select{background:#0e172a!important;border-color:#394b72!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .page-head.server{background:radial-gradient(420px 190px at 90% 0,#9a8dff38,transparent 70%),linear-gradient(120deg,#1a2544,#1a2040 60%,#122d43)!important;border-color:#48578a!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon{background:#0f172a!important;border-color:#36496d!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div{background:linear-gradient(145deg,#182541,#121c31)!important;border-color:#34466a!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+1){--tile-accent:#9c8bff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+2){--tile-accent:#75cfff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+3){--tile-accent:#c59cff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+4){--tile-accent:#f0c77f!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n+5){--tile-accent:#73d4e4!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .control-ribbon>div:nth-child(6n){--tile-accent:#e997c7!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section{background:linear-gradient(145deg,#151e34,#10182b 82%)!important;border-color:#34466a!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+1){border-top-color:#9e90ff!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+2){border-top-color:#77d1ee!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+3){border-top-color:#e99ad1!important}
html body.nexa-v153.app-redesign-v26.nexa-settings-page .guild-settings .settings>section:nth-of-type(6n+4){border-top-color:#f0c77f!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+1){--menu-accent:#9d8dff!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+2){--menu-accent:#80cfff!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+3){--menu-accent:#d09fff!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+4){--menu-accent:#e999cc!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+5){--menu-accent:#71d4e1!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n+6){--menu-accent:#edc77f!important}
html body.nexa-v153.app-redesign-v26 .owner-workspace-nav a:nth-child(7n){--menu-accent:#e99c7e!important}
html body.nexa-v153.app-redesign-v26 .nexa-promo-send{background:linear-gradient(130deg,#a194ff,#647dee)!important;border-color:#b1a8ff!important;color:#101329!important}
html body.nexa-v153.app-redesign-v26 .home-support-button{background:linear-gradient(130deg,#8296ff,#6278ee)!important;border-color:#9aa8ff!important;color:#0c1327!important}
@media(max-width:760px){html body.nexa-v153 .navlinks{flex-wrap:wrap;justify-content:center}html body.nexa-v153 .topbar-inner{gap:7px!important}}
@media(prefers-reduced-motion:reduce){html body.nexa-v153 *,html body.nexa-v153:has(.nexa-home) *{animation:none!important;transition:none!important}}
}`}
module.exports = { dashboardTheme, controlOsOverride };
