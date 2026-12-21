'use strict';
const {randomUUID}=require('node:crypto');
const {PNG}=require('pngjs');
const {themeAccess,themeActions}=require('./access-policy');
const {query}=require('./platform-core');
const slots=['logo','background','avatar','banner','font'];
const limit=2*1024*1024;
const invalid=(error='artwork',status=400)=>{throw Object.assign(new Error(error),{status,reason:error});};
function sanitize(slot,bytes) {
  if(!slots.includes(slot) || !bytes?.length || bytes.length>limit) invalid();
  if(slot==='font'){
    // WOFF2 only. The browser's font sanitizer must also accept the file.
    if(bytes.length<48 || bytes.toString('ascii',0,4)!=='wOF2' || bytes.readUInt32BE(8)!==bytes.length ||
       !bytes.readUInt16BE(12) || bytes.readUInt16BE(14)!==0 || bytes.readUInt32BE(16)>8*1024*1024 ||
       bytes.readUInt32BE(20)>bytes.length-48) invalid();
    return bytes;
  }
  if(bytes.length<33 || bytes.toString('hex',0,8)!=='89504e470d0a1a0a' ||
     bytes.toString('ascii',12,16)!=='IHDR' || bytes.readUInt32BE(16)>2048 || bytes.readUInt32BE(20)>2048 ||
     bytes.readUInt32BE(16)*bytes.readUInt32BE(20)>2097152 || bytes[28]!==0) invalid();
  try {
    const {width,height,data}=PNG.sync.read(bytes,{checkCRC:true});
    const result=PNG.sync.write({width,height,data});
    if(result.length>limit) invalid();
    return result;
  } catch { invalid(); }
}
async function references(input,previous={}) {
  const result={};
  for(const slot of slots) {
    const id=input['art_'+slot]??previous[slot];
    if(!id)continue;
    if(!/^[a-f0-9-]{36}$/.test(id))invalid();
    result[slot]=id;
  }
  const ids=Object.values(result);
  if(ids.length) {
    const files=(await query('SELECT id,slot FROM nexa6_assets WHERE id::text=ANY($1::text[])',[ids])).rows;
    if (files.length!==ids.length || files.some(f=>result[f.slot]!==f.id)) invalid();
  }
  return result;
}
async function serve(request,response,url,session,h) {
  const upload=url.pathname.match(/^\/owner\/themes\/assets\/([a-z]+)$/);
  const download=url.pathname.match(/^\/evolution\/assets\/([0-9a-f-]{36})$/);
  const actor=session?.user.id;
  if (upload && request.method==='POST') {
    if(!actor || !themeAccess(actor,'edit') || !session.csrf || request.headers['x-nexa-csrf']!==session.csrf) invalid('forbidden',403);
    const slot=upload[1];
    if(!slots.includes(slot)||!(Number(request.headers['content-length'])<=limit))invalid();
    const bytes=sanitize(slot,await h.readRawBody(request,limit));
    const id=randomUUID();
    const saved=await query(`WITH uploaded AS (
      INSERT INTO nexa6_assets(id,slot,pixels,actor_id)
      SELECT $1::uuid,$2::text,$3::bytea,$4::text WHERE
        (SELECT coalesce(sum(octet_length(pixels)),0) FROM nexa6_assets)+octet_length($3::bytea)<=67108864
      RETURNING id,slot,actor_id
    ) INSERT INTO nexabot_audit_logs(action,actor_id,metadata)
      SELECT 'evolution_asset_upload',actor_id,jsonb_build_object('id',id,'slot',slot) FROM uploaded RETURNING action`,
    [id,slot,bytes,actor]);
    if(!saved.rows.length)invalid('storage',409);
    h.sendJson(response,201,{id});return true;
  }
  if(download && request.method==='GET'){
    const id=download[1],active=require('./evolution-theme').webTheme()?.artwork||{};
    const publicFile=['logo','background','font'].some(slot=>active[slot]===id);
    if(!publicFile && !themeActions(actor).length)invalid('missing',404);
    const asset=(await query('SELECT slot,pixels FROM nexa6_assets WHERE id::text=$1',[id])).rows[0];
    if (!asset)invalid('missing',404);
    response.writeHead(200,h.baseHeaders({'Content-Type':asset.slot==='font'?'font/woff2':'image/png',
      'Content-Security-Policy':"default-src 'none'; sandbox"}));
    response.end(Buffer.from(asset.pixels));return true;
  }
  invalid('missing',404);
}
module.exports={sanitize,references,serve,slots};
