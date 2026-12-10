const crypto = require('node:crypto');
const config = require('./config');
const core = require('./platform-core');

const PATH = '/owner/nexa-power';
const COOKIE = 'nexa_owner_power';
const AGE = 12 * 60 * 60;
let current = { loaded: false, paused: false, changedAt: null };

function state() { return { ...current }; }
function isPaused() { return current.paused; }

function update(row) {
  if (current.changedAt && (!row?.changed_at || new Date(row.changed_at)<new Date(current.changedAt))) return state();
  current = { loaded: true, paused: Boolean(row?.paused), changedAt: row?.changed_at ?? null };
  return state();
}

async function refresh() {
  if (!process.env.DATABASE_URL) return update(null);
  const result = await core.query("SELECT paused,changed_at FROM nexabot_runtime_power WHERE settings_key='global'");
  return update(result.rows[0]);
}

async function set(actor, paused) {
  if (!config.isBotOwner(actor)) core.fail(403, 'Primary bot owner required / Csak a NEXA fő tulajdonosa használhatja.');
  if (typeof paused !== 'boolean') core.fail(400, 'Invalid power state / Érvénytelen kapcsolóállapot.');
  const result = await core.query(`WITH changed AS (
    INSERT INTO nexabot_runtime_power(settings_key,paused,changed_by) VALUES('global',$1,$2)
    ON CONFLICT(settings_key) DO UPDATE SET paused=EXCLUDED.paused,changed_by=EXCLUDED.changed_by,changed_at=NOW()
    WHERE nexabot_runtime_power.paused IS DISTINCT FROM EXCLUDED.paused RETURNING paused,changed_at
  ), audit AS (
    INSERT INTO nexabot_audit_logs(action,actor_id,metadata)
    SELECT 'nexa_runtime_power',$2,jsonb_build_object('paused',paused) FROM changed RETURNING id
  )
  SELECT paused,changed_at FROM changed`, [paused,actor]);
  if (!result.rows[0]) return refresh();
  return update(result.rows[0]);
}

function signature(token, key) {
  return crypto.createHmac('sha256',key).update('nexa-runtime-power:'+token).digest('base64url');
}

function issue(actor, language, key, now = Date.now()) {
  if (!key || !config.isBotOwner(actor)) return '';
  const token=Buffer.from(JSON.stringify({actor,language,expires:now+AGE*1000,csrf:crypto.randomBytes(24).toString('base64url')})).toString('base64url');
  return token+'.'+signature(token,key);
}

function authenticate(cookie,key,now=Date.now()) {
  if (!key || typeof cookie!=='string' || cookie.length>1200) return null;
  const [token,signed,...rest]=cookie.split('.');
  if (!token || !signed || rest.length) return null;
  const expected=signature(token,key);
  if (signed.length!==expected.length || Buffer.byteLength(signed)!==expected.length ||
      !crypto.timingSafeEqual(Buffer.from(signed),Buffer.from(expected))) return null;
  try {
    const claims=JSON.parse(Buffer.from(token,'base64url').toString('utf8'));
    if (!config.isBotOwner(claims.actor) || typeof claims.csrf!=='string' || !Number.isFinite(claims.expires) || claims.expires<=now) return null;
    return {user:{id:claims.actor},language:claims.language==='en'?'en':'hu',csrf:claims.csrf};
  } catch { return null; }
}

function cookie(value, secure) {
  return COOKIE+'='+encodeURIComponent(value)+'; Path='+PATH+'; HttpOnly; SameSite=Strict; Max-Age='+(value?AGE:0)+(secure?'; Secure':'');
}

module.exports={PATH,COOKIE,state,isPaused,refresh,set,issue,authenticate,cookie};
