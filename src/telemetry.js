const os = require('node:os');
const { dbQuery } = require('./config');

const MAX_MEMORY_EVENTS = 500;
const memory = {
  usage: [],
  errors: [],
  audit: []
};

const SECRET_FIELD = /(?:token|secret|password|passwd|api[_-]?key|authorization|cookie)/i;
const SECRET_ASSIGNMENT = /([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|authorization|cookie)[A-Za-z0-9_.-]*\s*[:=]\s*)(?:Bearer\s+)?(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const DISCORD_TOKEN = /(?:mfa\.)?[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{20,}/g;
const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;

function redactLogText(value) {
  return String(value ?? '')
    .replace(DISCORD_TOKEN, '[REDACTED_DISCORD_TOKEN]')
    .replace(SECRET_ASSIGNMENT, (match) => {
      const separator = match.match(/[:=]\s*/)?.[0] || '=';
      const label = match.slice(0, match.indexOf(separator));
      return label + separator + '[REDACTED]';
    })
    .replace(BEARER_TOKEN, 'Bearer [REDACTED]');
}

function clean(value, max = 1000) {
  return redactLogText(value).slice(0, max);
}

function safeMetadata(value, seen = new WeakSet()) {
  if (typeof value === 'string') return redactLogText(value).slice(0, 4000);
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => safeMetadata(item, seen));
  return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [
    clean(key, 100),
    SECRET_FIELD.test(key) ? '[REDACTED]' : safeMetadata(item, seen)
  ]));
}

function pushMemory(type, value) {
  memory[type].unshift(value);
  if (memory[type].length > MAX_MEMORY_EVENTS) memory[type].length = MAX_MEMORY_EVENTS;
}

async function recordUsage(eventType, context = {}) {
  const item = {
    eventType: clean(eventType, 80),
    guildId: context.guildId ? clean(context.guildId, 22) : null,
    userId: context.userId ? clean(context.userId, 22) : null,
    name: context.name ? clean(context.name, 100) : null,
    metadata: context.metadata && typeof context.metadata === 'object' ? safeMetadata(context.metadata) : {},
    createdAt: new Date()
  };
  pushMemory('usage', item);
  await dbQuery(
    `INSERT INTO nexabot_usage_events (event_type, guild_id, user_id, name, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [item.eventType, item.guildId, item.userId, item.name, JSON.stringify(item.metadata)]
  ).catch(() => null);
  return item;
}

async function recordAudit(action, context = {}) {
  const item = {
    action: clean(action, 100),
    actorId: context.actorId ? clean(context.actorId, 22) : null,
    guildId: context.guildId ? clean(context.guildId, 22) : null,
    targetId: context.targetId ? clean(context.targetId, 100) : null,
    metadata: context.metadata && typeof context.metadata === 'object' ? context.metadata : {},
    createdAt: new Date()
  };
  pushMemory('audit', item);
  await dbQuery(
    `INSERT INTO nexabot_audit_logs (action, actor_id, guild_id, target_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [item.action, item.actorId, item.guildId, item.targetId, JSON.stringify(item.metadata)]
  ).catch(() => null);
  return item;
}

async function recordError(error, context = {}) {
  const item = {
    errorType: clean(error?.name || 'Error', 100),
    message: clean(error?.message || error || 'Ismeretlen hiba', 2000),
    stack: clean(error?.stack || '', 12_000),
    command: context.command ? clean(context.command, 100) : null,
    guildId: context.guildId ? clean(context.guildId, 22) : null,
    userId: context.userId ? clean(context.userId, 22) : null,
    createdAt: new Date()
  };
  pushMemory('errors', item);
  await dbQuery(
    `INSERT INTO nexabot_error_logs (error_type, message, stack, command, guild_id, user_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [item.errorType, item.message, item.stack, item.command, item.guildId, item.userId]
  ).catch(() => null);
  return item;
}

async function recentEvents(type, limit = 25) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const queries = {
    usage: 'SELECT event_type, guild_id, user_id, name, metadata, created_at FROM nexabot_usage_events ORDER BY created_at DESC LIMIT $1',
    errors: 'SELECT error_type, message, command, guild_id, user_id, created_at FROM nexabot_error_logs ORDER BY created_at DESC LIMIT $1',
    audit: 'SELECT action, actor_id, guild_id, target_id, metadata, created_at FROM nexabot_audit_logs ORDER BY created_at DESC LIMIT $1'
  };
  if (!queries[type]) return [];
  const result = await dbQuery(queries[type], [safeLimit]).catch(() => null);
  return result ? result.rows : memory[type].slice(0, safeLimit);
}

async function recentGuildEvents(type, guildId, limit = 25) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const id = clean(guildId, 22);
  const queries = {
    usage: 'SELECT event_type, guild_id, user_id, name, metadata, created_at FROM nexabot_usage_events WHERE guild_id = $1 ORDER BY created_at DESC LIMIT $2',
    errors: 'SELECT error_type, message, command, guild_id, user_id, created_at FROM nexabot_error_logs WHERE guild_id = $1 ORDER BY created_at DESC LIMIT $2',
    audit: 'SELECT action, actor_id, guild_id, target_id, metadata, created_at FROM nexabot_audit_logs WHERE guild_id = $1 ORDER BY created_at DESC LIMIT $2'
  };
  if (!queries[type] || !id) return [];
  const result = await dbQuery(queries[type], [id, safeLimit]).catch(() => null);
  if (result) return result.rows;
  return memory[type]
    .filter((item) => (item.guildId || item.guild_id) === id)
    .slice(0, safeLimit);
}

const ACTIVITY_USAGE_TYPES = ['interaction', 'custom_command', 'ai', 'reminder_create'];
const ACTIVITY_IGNORED_AUDIT = ['message_deleted', 'message_edited'];
const ACTIVITY_STATES = ['success', 'failed', 'pending', 'recorded', 'uncertain', 'cancelled', 'open', 'closed', 'archived', 'deleted', 'completed', 'reopened'];
const ACTIVITY_MODERATION_ACTIONS = ['ban', 'unban', 'kick', 'timeout', 'untimeout', 'warn', 'clearwarns', 'softban', 'purge'];

async function queryServerActivity(guildIds, { actorId = '', action = '', limit = 26, offset = 0 } = {}) {
  if (!guildIds.length) return { rows: [], limited: false };
  const result = await dbQuery(`
    WITH activity AS (
      SELECT 'usage' AS source, id, guild_id, user_id AS actor_id, event_type AS event,
        SUBSTRING(name FROM '^[[:alpha:]][[:alnum:]_-]{0,31}(?=:|$)') AS command,
        CASE WHEN event_type IN ('custom_command', 'ai', 'reminder_create') THEN 'success' END AS outcome,
        created_at
      FROM nexabot_usage_events
      WHERE guild_id = ANY($1::text[]) AND created_at >= NOW() - INTERVAL '30 days'
        AND event_type = ANY($6::text[])
      UNION ALL
      SELECT 'audit' AS source, audit.id, audit.guild_id, audit.actor_id, audit.action AS event,
        CASE WHEN audit.action = 'moderation_case' AND LOWER(audit.metadata->>'action') = ANY($9::text[]) THEN LOWER(audit.metadata->>'action') END AS command,
        CASE
          WHEN mod_case.outcome = ANY($8::text[]) THEN mod_case.outcome
          WHEN audit.metadata->>'outcome' = ANY($8::text[]) THEN audit.metadata->>'outcome'
          WHEN audit.metadata->>'status' = ANY($8::text[]) THEN audit.metadata->>'status'
        END AS outcome,
        audit.created_at
      FROM nexabot_audit_logs audit
      LEFT JOIN nexabot_moderation_cases mod_case ON audit.action = 'moderation_case'
        AND mod_case.guild_id = audit.guild_id
        AND mod_case.id = CASE
          WHEN audit.metadata->>'caseId' ~ '^[0-9]{1,18}$' THEN (audit.metadata->>'caseId')::bigint
        END
      WHERE audit.guild_id = ANY($1::text[]) AND audit.created_at >= NOW() - INTERVAL '30 days'
        AND audit.action <> ALL($7::text[]) AND audit.action ~ '^[A-Za-z0-9_-]{1,100}$'
    )
    SELECT source, guild_id, actor_id, event, command, outcome, created_at
    FROM activity
    WHERE ($2 = '' OR actor_id = $2)
      AND ($3 = '' OR STRPOS(LOWER(CONCAT_WS(' ', event, REPLACE(event, '_', ' '), command)), $3) > 0)
    ORDER BY created_at DESC, source, id DESC
    LIMIT $4 OFFSET $5
  `, [guildIds, actorId, action, limit, offset, ACTIVITY_USAGE_TYPES, ACTIVITY_IGNORED_AUDIT,
    ACTIVITY_STATES, ACTIVITY_MODERATION_ACTIONS]).catch(() => null);
  if (result) return { rows: result.rows, limited: false };

  const allowedGuildIds = new Set(guildIds);
  const from = Date.now() - 2_592_000_000;
  const isRecent = item => allowedGuildIds.has(item.guildId) && new Date(item.createdAt).getTime() >= from;
  const usage = memory.usage.filter(item => isRecent(item) && ACTIVITY_USAGE_TYPES.includes(item.eventType)).map(item => ({
    source: 'usage', guild_id: item.guildId, actor_id: item.userId, event: item.eventType,
    command: item.name?.match(/^\p{L}[\p{L}\p{N}_-]{0,31}(?=:|$)/u)?.[0],
    outcome: item.eventType === 'interaction' ? null : 'success', created_at: item.createdAt
  }));
  const audit = memory.audit.filter(item => isRecent(item) && /^[A-Za-z0-9_-]{1,100}$/.test(item.action)
    && !ACTIVITY_IGNORED_AUDIT.includes(item.action)).map(item => {
    const moderationAction = String(item.metadata.action || '').toLowerCase();
    return {
      source: 'audit', guild_id: item.guildId, actor_id: item.actorId, event: item.action,
      command: item.action === 'moderation_case' && ACTIVITY_MODERATION_ACTIONS.includes(moderationAction) ? moderationAction : null,
      outcome: [item.metadata.outcome, item.metadata.status].find(state => ACTIVITY_STATES.includes(state)),
      created_at: item.createdAt
    };
  });
  const rows = [...usage, ...audit]
    .filter(item => (!actorId || item.actor_id === actorId)
      && (!action || [item.event, item.event.replaceAll('_', ' '), item.command].some(value => value?.toLowerCase().includes(action))))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || a.source.localeCompare(b.source))
    .slice(offset, offset + limit);
  return { rows, limited: true };
}

async function usageSummary() {
  const result = await dbQuery(
    `SELECT event_type, COUNT(*)::int AS count
     FROM nexabot_usage_events
     WHERE created_at > NOW() - INTERVAL '30 days'
     GROUP BY event_type ORDER BY count DESC`
  ).catch(() => null);
  if (result) return Object.fromEntries(result.rows.map((row) => [row.event_type, Number(row.count)]));
  const summary = {};
  for (const event of memory.usage) summary[event.eventType] = (summary[event.eventType] || 0) + 1;
  return summary;
}

function retentionPolicy(input = {}) {
  const days = (value, fallback, minimum, maximum) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
  };
  return {
    usageDays: days(input.usageDays, 90, 7, 730),
    errorDays: days(input.errorDays, 180, 30, 730),
    auditDays: days(input.auditDays, 365, 30, 1825),
    aiHistoryDays: days(input.aiHistoryDays, 30, 1, 365)
  };
}

async function pruneTelemetry(input = {}) {
  const policy = retentionPolicy(input);
  const statements = [
    ['usage', 'DELETE FROM nexabot_usage_events WHERE created_at < NOW() - ($1 * INTERVAL \'1 day\')', policy.usageDays],
    ['errors', 'DELETE FROM nexabot_error_logs WHERE created_at < NOW() - ($1 * INTERVAL \'1 day\')', policy.errorDays],
    ['audit', 'DELETE FROM nexabot_audit_logs WHERE created_at < NOW() - ($1 * INTERVAL \'1 day\')', policy.auditDays],
    ['aiHistory', 'DELETE FROM nexabot_ai_messages WHERE created_at < NOW() - ($1 * INTERVAL \'1 day\')', policy.aiHistoryDays],
    ['genesisPlans', "DELETE FROM nexabot_genesis_plans p WHERE p.created_at < NOW() - ($1 * INTERVAL '1 day') AND NOT EXISTS (SELECT 1 FROM nexabot_genesis_goals g WHERE g.plan_id=p.id AND g.status='tracking')", policy.aiHistoryDays],
    ['copilotDrafts', "DELETE FROM nexabot_autopilot_drafts WHERE created_at < NOW() - ($1 * INTERVAL '1 day')", 1],
    ['xpReactions', "DELETE FROM nexabot_xp_reactions WHERE credited_at < NOW() - ($1 * INTERVAL '1 day')", 1]
  ];
  const deleted = {};
  for (const [key, sql, days] of statements) {
    const result = await dbQuery(sql, [days]).catch(() => null);
    deleted[key] = Number(result?.rowCount || 0);
  }
  return { policy, deleted };
}

async function operationalSummary() {
  const result = await dbQuery(`
    SELECT
      (SELECT COUNT(*)::int FROM nexabot_usage_events WHERE created_at > NOW() - INTERVAL '24 hours') AS usage_24h,
      (SELECT COUNT(*)::int FROM nexabot_error_logs WHERE created_at > NOW() - INTERVAL '24 hours') AS errors_24h,
      (SELECT COUNT(*)::int FROM nexabot_audit_logs WHERE created_at > NOW() - INTERVAL '24 hours') AS audit_24h,
      (SELECT COUNT(*)::int FROM nexabot_audit_logs WHERE action LIKE 'security_%' AND created_at > NOW() - INTERVAL '24 hours') AS security_24h
  `).catch(() => null);
  if (result?.rows?.[0]) {
    const row = result.rows[0];
    return {
      usage24h: Number(row.usage_24h || 0),
      errors24h: Number(row.errors_24h || 0),
      audit24h: Number(row.audit_24h || 0),
      security24h: Number(row.security_24h || 0)
    };
  }
  const since = Date.now() - 86_400_000;
  return {
    usage24h: memory.usage.filter((item) => new Date(item.createdAt).getTime() > since).length,
    errors24h: memory.errors.filter((item) => new Date(item.createdAt).getTime() > since).length,
    audit24h: memory.audit.filter((item) => new Date(item.createdAt).getTime() > since).length,
    security24h: memory.audit.filter((item) => String(item.action || '').startsWith('security_') && new Date(item.createdAt).getTime() > since).length
  };
}

function runtimeStats(client) {
  const used = process.memoryUsage();
  const cpu = process.cpuUsage();
  return {
    uptimeSeconds: Math.floor(process.uptime()),
    ping: Number.isFinite(client?.ws?.ping) ? client.ws.ping : -1,
    memoryMb: Math.round(used.rss / 1024 / 1024),
    heapMb: Math.round(used.heapUsed / 1024 / 1024),
    cpuSeconds: Math.round((cpu.user + cpu.system) / 10_000) / 100,
    load: os.loadavg()[0],
    node: process.version,
    platform: `${os.platform()} ${os.arch()}`
  };
}

module.exports = {
  recordUsage,
  recordAudit,
  recordError,
  redactLogText,
  safeMetadata,
  recentEvents,
  recentGuildEvents,
  queryServerActivity,
  usageSummary,
  operationalSummary,
  pruneTelemetry,
  retentionPolicy,
  runtimeStats
};
