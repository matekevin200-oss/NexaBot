'use strict';
const {randomBytes,hkdfSync,createCipheriv,createDecipheriv}=require('node:crypto');
const {TARGET_MS,zonedTimeToUtc}=require('./new-year');

const SCHEMA=`CREATE TABLE IF NOT EXISTS nexabot_time_capsule(
  user_id text NOT NULL, slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 3),
  id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  opens_at timestamptz NOT NULL, sealed text NOT NULL,
  PRIMARY KEY(user_id, slot), UNIQUE(user_id, id)
);
CREATE INDEX IF NOT EXISTS nexabot_capsule_opening ON nexabot_time_capsule(opens_at);`;
class CapsuleError extends Error {
  constructor(status,hu,en){super(en);this.status=status;this.hu=hu;}
}
function missing(){throw new CapsuleError(404,'Ez a levél nem elérhető.','This letter is unavailable.');}
function key(){
  const secret=process.env.NEXA_CAPSULE_KEY || process.env.DISCORD_CLIENT_SECRET;
  if(!secret || Buffer.byteLength(secret)<32)throw new CapsuleError(503,'A biztonságos tárolás még nincs beállítva.','Secure storage is not configured.');
  return hkdfSync('sha256',Buffer.from(secret),'NEXA','private-time-capsule-v1',32);
}
function seal(value,aad){
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key(),iv);
  cipher.setAAD(Buffer.from(aad));
  const bytes=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64url');
}
function unseal(value,aad){
  const bytes=Buffer.from(value,'base64url');
  const decipher=createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));
  decipher.setAAD(Buffer.from(aad));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}
function newYear(now) {
  if(now<TARGET_MS)return TARGET_MS;
  let year=new Date(now).getUTCFullYear()+1;
  if(zonedTimeToUtc(year,1,1)<=now)year++;
  return zonedTimeToUtc(year,1,1);
}
function deadlines(now=Date.now()) {
  return {newyear:newYear(now),week:now+7*86400000,month:now+30*86400000,hundred:now+100*86400000};
}
function options(hu,now=Date.now()){
  const year=new Date(newYear(now)+3600000).getUTCFullYear();
  return {newyear:hu?year+' első perce':year+' at midnight',week:hu?'7 nap múlva':'In 7 days',
    month:hu?'30 nap múlva':'In 30 days',hundred:hu?'100 nap múlva':'In 100 days'};
}
function repository(query,clock=Date.now) {
  let setup;
  async function sql(statement,args=[]) {
    const result=await query(statement,args);
    if(!result)throw new CapsuleError(503,'A tároló átmenetileg nem elérhető.','Storage temporarily unavailable.');
    return result;
  }
  async function init(){
    setup??=sql(SCHEMA).catch(e=>{setup=null;throw e;});
    await setup;
  }
  async function cleanup(){
    await init();
    await sql("DELETE FROM nexabot_time_capsule WHERE opens_at<=now()-interval '30 days'");
  }
  async function list(uid) {
    await init();
    return (await sql(`SELECT id,created_at,opens_at,opens_at<=now() AS ready FROM nexabot_time_capsule
      WHERE user_id=$1 AND opens_at>now()-interval '30 days' ORDER BY opens_at`,[uid])).rows;
  }
  async function save(uid,when,text,expected){
    const value=typeof text==='string'?text.trim():'';
    if(!value || value.length>750 || value.includes('\0'))
      throw new CapsuleError(400,'Írj 1–750 karaktert.','Write 1–750 characters.');
    await init();
    const id=randomBytes(12).toString('hex');
    const choices=deadlines(clock());
    if(!Object.hasOwn(choices,when))missing();
    if(when==='newyear' && Number(expected)!==choices.newyear)
      throw new CapsuleError(409,'Már elmúlt éjfél. Válassz új időpontot.','Midnight has passed. Choose a new date.');
    const opens=choices[when],encrypted=seal(value,JSON.stringify([uid,id,opens]));
    const result=await sql(`INSERT INTO nexabot_time_capsule(user_id,slot,id,opens_at,sealed)
      SELECT $1,s,$2,$3,$4 FROM generate_series(1,3) AS s
      WHERE NOT EXISTS(SELECT 1 FROM nexabot_time_capsule WHERE user_id=$1 AND slot=s AND opens_at>now()-interval '30 days')
      ORDER BY s LIMIT 1
      ON CONFLICT (user_id,slot) DO UPDATE SET id=EXCLUDED.id,created_at=now(),opens_at=EXCLUDED.opens_at,sealed=EXCLUDED.sealed
      WHERE nexabot_time_capsule.opens_at<=now()-interval '30 days' RETURNING id,opens_at`,
      [uid,id,new Date(opens),encrypted]);
    if(!result.rows.length)throw new CapsuleError(409,'Legfeljebb három leveled lehet. Frissítsd a listát.','You can keep three letters. Refresh your list.');
    return result.rows[0];
  }
  async function open(uid,id){
    await init();
    const r=(await sql(`SELECT sealed,opens_at FROM nexabot_time_capsule WHERE user_id=$1 AND id=$2
      AND opens_at<=now() AND opens_at>now()-interval '30 days'`,[uid,id])).rows[0];
    if(!r)missing();
    return unseal(r.sealed,JSON.stringify([uid,id,new Date(r.opens_at).getTime()]));
  }
  async function remove(uid,id){
    await init();
    if(!(await sql('DELETE FROM nexabot_time_capsule WHERE user_id=$1 AND id=$2 RETURNING id',[uid,id])).rows.length)missing();
  }
  return {list,open,save,remove,cleanup};
}
const store=repository((...args)=>require('./config').dbQuery(...args));
function start(){
  const sweep=()=>store.cleanup().catch(()=>console.warn('NEXA capsule storage unavailable'));
  void sweep();
  setInterval(sweep,86400000).unref();
}
module.exports={repository,store,start,SCHEMA,CapsuleError,options,deadlines,newYear};
