'use strict';
const fs=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'..');
const read=file=>fs.readFileSync(join(root,file),'utf8');
const trial=require('./orbit-trial');
const demo=join(root,'docs/NEXA-ORBIT-2027.html');
function build() {
  const {shell}=require('../src/orbit-web');
  return `<!doctype html><html lang="hu"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
<title>NEXA ORBIT · 2027 · Interaktív demó</title>
<style>${read('assets/nexa-evolution.css')}\n${read('assets/nexa-orbit.css')}</style></head>
<body class="n6"><main class="shell">${shell({csrf:'',language:'hu'},'',String)}</main>
<script>window.OrbitTrial=(${trial.toString()})((()=>{const module={exports:{}};
${read('src/orbit-rules.js')}
return module.exports;})());</script>
<script>${read('assets/nexa-orbit-map.js')}</script>
<script>${read('assets/nexa-orbit.js')}</script>
</body></html>\n`;
}
if(require.main===module)fs.writeFileSync(demo,build());
module.exports={build,demo};
