const { AuditLogEvent, PermissionFlagsBits } = require('discord.js');
const core = require('./platform-core');
const diagnostics = require('./next-diagnostics');

const PERMISSIONS = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'BanMembers'];
const STATES = ['open', 'investigating', 'resolved', 'false_positive'];

function permissionGrants(entry) {
  if (entry?.action !== AuditLogEvent.RoleUpdate && entry?.action !== AuditLogEvent.RoleCreate) return [];
  const change = entry.changes?.find(item => item.key === 'permissions');
  if (change?.new === undefined || (entry.action === AuditLogEvent.RoleUpdate && change.old === undefined)) return [];
  try {
    const after = BigInt(change.new);
    const before = BigInt(change.old ?? 0);
    return PERMISSIONS.filter(name => (after & PermissionFlagsBits[name]) !== 0n && (before & PermissionFlagsBits[name]) === 0n);
  } catch {
    return [];
  }
}

async function observe(entry, guild) {
  const permissions = permissionGrants(entry);
  if (!permissions.length || !entry.id || !guild) return;
  await diagnostics.record(guild.id, 'audit-permissions:' + entry.id, 'role_permissions_granted',
    entry.executorId || null, entry.targetId || null, { auditEntryId: entry.id, permissions });
}

function incidentId(value) {
  const id = String(value || '');
  if (!/^[1-9]\d{0,17}$/.test(id)) core.fail(400, 'Invalid incident ID / Érvénytelen incidensazonosító.');
  return id;
}

async function inspect(guild, actor, value) {
  await core.manager(guild, actor);
  const id = incidentId(value);
  const result = await core.query('SELECT * FROM nexabot_security_events WHERE guild_id=$1 AND id=$2', [guild.id, id]);
  if (!result.rows[0]) core.fail(404, 'Incident unavailable / Az incidens nem érhető el.');
  const history = await core.query(`SELECT actor_id,metadata,created_at FROM nexabot_audit_logs
    WHERE guild_id=$1 AND target_id=$2 AND action='sentinel_incident_review' ORDER BY id DESC LIMIT 20`, [guild.id, id]);
  return { event: result.rows[0], history: history.rows };
}

async function review(guild, actor, { id, revision, state, note }) {
  await core.manager(guild, actor);
  id = incidentId(id);
  note = String(note || '').trim();
  if (!STATES.includes(state) || !note || note.length > 500 || !/^[1-9]\d{0,8}$/.test(String(revision))) {
    core.fail(400, 'Choose an incident state and enter a review note / Válassz státuszt és adj meg indoklást.');
  }
  const result = await core.query(`WITH changed AS (
    UPDATE nexabot_security_events SET review_state=$4,review_revision=review_revision+1
    WHERE guild_id=$1 AND id=$2 AND review_revision=$3 RETURNING id
  )
  INSERT INTO nexabot_audit_logs(action,guild_id,actor_id,target_id,metadata)
  SELECT 'sentinel_incident_review',$1,$5,changed.id::text,jsonb_build_object('state',$4::text,'note',$6::text)
  FROM changed RETURNING id`, [guild.id, id, revision, state, actor, note]);
  if (!result.rowCount) core.fail(409, 'Incident changed; open it again / Az incidens megváltozott, nyisd meg újra.');
  return { saved: true, incidentId: id };
}

module.exports = { observe, permissionGrants, inspect, review, STATES };
