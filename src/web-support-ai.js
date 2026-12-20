const { randomUUID } = require('node:crypto');
const { SUPPORT_GUILD_ID } = require('./constants');
const { query } = require('./platform-core');
const autopilot = require('./next-ticket-autopilot');
const { isAcknowledgement, ticketTurns } = require('./conversation-filter');
const { recordError } = require('./telemetry');

const CATEGORIES = { technical: 'support', bug: 'support', other: 'other' };
const OPEN = "status IN ('open','pending')";
const ACTIVE = "ai_state='active' AND " + OPEN + " AND assigned_to IS NULL AND first_response_at IS NULL";
const VISIBLE = "NOT internal AND source='web'";

function available() {
  return !require('./next-power').isPaused() && autopilot.enabled(SUPPORT_GUILD_ID);
}

function offered(category, priority) {
  return Object.hasOwn(CATEGORIES, category) && priority !== 'urgent' && available();
}

async function requestHuman(ticketId, userId) {
  const content = 'Emberi ügyintézőt kértél. A supportcsapat folytathatja a ticketet.';
  return (await query(`WITH handed_off AS (
    UPDATE nexabot_web_support_tickets SET ai_state='human',ai_lease_token=NULL,ai_lease_until=NULL,updated_at=NOW()
    WHERE id=$1 AND user_id=$2 AND ai_state='active' AND ${OPEN} RETURNING *
  ), notice AS (
    INSERT INTO nexabot_web_support_messages(ticket_id,author_id,author_name,source,content,discord_state)
    SELECT id,'nexa-ai','NEXA Support','system',$3,'pending' FROM handed_off RETURNING id,ticket_id
  ) SELECT handed_off.*,notice.id AS notice_id FROM handed_off JOIN notice ON notice.ticket_id=handed_off.id`,
  [ticketId,userId,content])).rows[0];
}

async function tick(client) {
  if (!available()) return;
  const token = randomUUID();
  const claim = (await query(`WITH ready AS (
    SELECT t.id FROM nexabot_web_support_tickets t
    WHERE ${ACTIVE} AND (ai_lease_until IS NULL OR ai_lease_until<NOW())
      AND (ai_retry_at IS NULL OR ai_retry_at<=NOW()) AND EXISTS (
      SELECT 1 FROM nexabot_web_support_messages m WHERE m.ticket_id=t.id AND m.author_id=t.user_id
      AND ${VISIBLE} AND m.id>t.ai_processed_id
    ) ORDER BY t.id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE nexabot_web_support_tickets t SET ai_lease_token=$1,ai_lease_until=NOW()+INTERVAL '2 minutes'
    FROM ready WHERE t.id=ready.id RETURNING t.*`, [token])).rows[0];
  if (!claim) return;

  try {
    const rows = (await query(`SELECT id,content,(source='system') AS assistant FROM nexabot_web_support_messages
      WHERE ticket_id=$1 AND NOT internal AND
      ((author_id=$2 AND source='web') OR (author_id='nexa-ai' AND source='system' AND author_name IN ('NEXA AI','NEXA Knowledge Base','NEXA Tudásbázis','NEXA Szerverinfó')))
      ORDER BY id DESC LIMIT 12`, [claim.id,claim.user_id])).rows.reverse();
    const latest = rows.at(-1);
    if (latest?.assistant) return;
    if (!latest || !offered(claim.category, claim.priority)) return;
    const opening = String(claim.ai_processed_id) === '0';
    const turns = ticketTurns(rows, claim.ai_processed_id);
    if (opening) {
      // A descriptive subject still needs a response even if the body is "Thanks".
      if (!turns.length && claim.subject && !isAcknowledgement(claim.subject)) {
        turns.push({ ...latest, content:claim.subject });
      } else if (turns.length) {
        const question=turns.at(-1);
        question.lookupContent=question.content;
        question.content=claim.subject+'\n'+question.content;
      }
    }
    if (!turns.length) {
      await query(`UPDATE nexabot_web_support_tickets SET ai_processed_id=$3,ai_retry_at=NULL,ai_retry_attempts=0
        WHERE id=$1 AND ai_lease_token=$2 AND ${ACTIVE} AND priority<>'urgent'`, [claim.id,token,latest.id]);
      return;
    }
    const guild=client?.guilds?.cache.get(claim.form_data?.serverId || SUPPORT_GUILD_ID);
    let decision;
    try {
      decision = await autopilot.answerQuestion(SUPPORT_GUILD_ID,CATEGORIES[claim.category],turns,{guild,userId:claim.user_id});
    } catch (error) {
      await recordError(error, {command:'web_ticket_ai_provider'}).catch(() => null);
      decision = autopilot.providerDecision(error,claim.ai_retry_attempts);
    }
    if (!available()) return;
    if (decision.retryIn) {
      await query(`UPDATE nexabot_web_support_tickets SET ai_retry_attempts=ai_retry_attempts+1,
        ai_retry_at=NOW()+make_interval(secs=>$3),ai_lease_token=NULL,ai_lease_until=NULL
        WHERE id=$1 AND ai_lease_token=$2 AND ai_state='active'`,[claim.id,token,decision.retryIn]);
      return;
    }
    const handoff = !decision.answer && !decision.notice;
    const message = decision.answer || decision.notice || 'A ticketet a supportcsapat folytatja.';
    await query(`WITH settled AS (
      UPDATE nexabot_web_support_tickets SET ai_state=$4,ai_processed_id=$3,ai_responses=ai_responses+$5,
        ai_language=$6,ai_retry_at=NULL,ai_retry_attempts=0,ai_lease_until=NULL,ai_lease_token=NULL,updated_at=NOW()
      WHERE id=$1 AND ai_lease_token=$2 AND ${ACTIVE} AND priority<>'urgent'
        AND NOT EXISTS (SELECT 1 FROM nexabot_web_support_messages WHERE ticket_id=$1 AND id>$3
          AND author_id=nexabot_web_support_tickets.user_id AND ${VISIBLE})
      RETURNING id
    ) INSERT INTO nexabot_web_support_messages(ticket_id,author_id,author_name,source,content)
      SELECT id,'nexa-ai',$8,'system',$7 FROM settled`,
    [claim.id,token,latest.id,handoff?'human':'active',decision.answer?1:0,decision.language,message,
      decision.source==='announcement'?'NEXA Szerverinfó':decision.source==='knowledge'?'NEXA Tudásbázis':'NEXA AI']);
  } finally {
    await query('UPDATE nexabot_web_support_tickets SET ai_lease_token=NULL,ai_lease_until=NULL WHERE id=$1 AND ai_lease_token=$2',
      [claim.id,token]);
  }
}

module.exports = { available, offered, requestHuman, tick };
