const { randomBytes } = require('node:crypto');
const { ChannelType, Events, GuildFeature, PermissionFlagsBits, escapeMarkdown } = require('discord.js');
const { dashboardUrl, dbQuery, getBotOwnerId } = require('./config');
const { recordError } = require('./telemetry');

const INVITE_SECONDS = 24 * 60 * 60;
const TEXT_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const RETRY_INTERVAL = 30_000;

function guildDetails(guild) {
  return {
    guild_id: guild.id,
    guild_name: guild.name || null,
    guild_owner_id: guild.ownerId || null,
    member_count: Number.isInteger(guild.memberCount) ? guild.memberCount : null
  };
}

async function makeOwnerInvite(guild) {
  if (!guild || guild.available === false || guild.features?.includes(GuildFeature.InvitesDisabled)) return null;
  const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
  const everyone = guild.roles.everyone;
  if (!me || !everyone) return null;
  const channels = [...guild.channels.cache.values()]
    .filter(channel => TEXT_CHANNELS.includes(channel.type))
    .sort((a, b) => Number(b.id === guild.systemChannelId) - Number(a.id === guild.systemChannelId) || a.rawPosition - b.rawPosition);
  for (const channel of channels) {
    if (!channel.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel)) continue;
    if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.CreateInstantInvite])) continue;
    const invite = await channel.createInvite({
      maxAge: INVITE_SECONDS,
      maxUses: 1,
      unique: true,
      reason: 'NEXA membership notification for the configured bot owner'
    }).catch(error => {
      if ([10003, 50001, 50013, 50069].includes(Number(error.code))) return null;
      throw error;
    });
    if (invite?.url) return invite.url;
  }
  return null;
}

function membershipMessage(job, inviteUrl, stillPresent) {
  const title = job.present ? 'A NEXA új szerverhez csatlakozott' : 'A NEXA már nincs a szerveren';
  const lines = [
    `**${title}**`,
    `Szerver: ${escapeMarkdown(job.guild_name || 'Ismeretlen szerver')} (${job.guild_id})`,
    job.guild_owner_id ? `Discord-szervertulajdonos ID-je: ${job.guild_owner_id}` : '',
    Number.isInteger(job.member_count) ? `Taglétszám: ${job.member_count.toLocaleString('hu-HU')}` : '',
    `Észlelve: <t:${Math.floor(new Date(job.created_at).getTime() / 1000)}:F>`
  ];
  if (job.present && stillPresent) {
    lines.push(`Kezelőfelület: <${dashboardUrl(job.guild_id).replace(/\/$/, '')}/control>`);
  }
  if (job.present) {
    lines.push(inviteUrl ? `Szervermeghívó (egyszer használható, legfeljebb 24 óráig): ${inviteUrl}`
      : stillPresent
        ? 'Szervermeghívó nem érhető el. Ellenőrizd a nyilvános csatornák meghívóbeállításait és a NEXA jogosultságát.'
        : 'Szervermeghívó nem érhető el, mert a NEXA már nincs a szerveren.');
  } else {
    lines.push('A Discord eseménye nem közli az eltávolítás okát vagy végrehajtóját.');
  }
  return lines.filter(Boolean).join('\n');
}

async function recordTransition(details, present, ownerId) {
  return dbQuery(
    `WITH changed AS (
       INSERT INTO nexabot_guild_memberships AS state (guild_id, guild_name, guild_owner_id, member_count, present)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id) DO UPDATE SET guild_name=COALESCE(EXCLUDED.guild_name,state.guild_name),
         guild_owner_id=COALESCE(EXCLUDED.guild_owner_id,state.guild_owner_id),
         member_count=COALESCE(EXCLUDED.member_count,state.member_count),present=EXCLUDED.present,updated_at=NOW()
       WHERE state.present IS DISTINCT FROM EXCLUDED.present
       RETURNING guild_id,guild_name,guild_owner_id,member_count,present
     )
     INSERT INTO nexabot_guild_owner_alerts (guild_id,guild_name,guild_owner_id,member_count,present,recipient_id)
     SELECT guild_id,guild_name,guild_owner_id,member_count,present,$6 FROM changed WHERE $6::text IS NOT NULL`,
    [details.guild_id, details.guild_name, details.guild_owner_id, details.member_count, present, ownerId]
  );
}

async function reconcileGuilds(client, ownerId, waiting) {
  const capturedAt = new Date();
  const current = new Map();
  let after;
  for (;;) {
    const page = await client.guilds.fetch({ limit: 200, ...(after ? { after } : {}) });
    for (const guild of page.values()) {
      current.set(guild.id, guildDetails(client.guilds.cache.get(guild.id) || guild));
    }
    if (page.size < 200) break;
    const cursor = page.reduce((max, guild) => BigInt(guild.id) > BigInt(max) ? guild.id : max, '0');
    if (cursor === after) throw new Error('Discord guild list pagination did not advance');
    after = cursor;
  }
  const queued = [...new Set(waiting.map(event => event.details.guild_id))];
  await dbQuery(
    `WITH known AS MATERIALIZED (SELECT 1 FROM nexabot_guild_membership_sync WHERE bot_id=$5),
     initialized AS (INSERT INTO nexabot_guild_membership_sync(bot_id) VALUES($5) ON CONFLICT DO NOTHING),
     current_guilds AS MATERIALIZED (
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS entry(guild_id text,guild_name text,guild_owner_id text,member_count integer)
     ), observations AS (
       SELECT guild_id,guild_name,guild_owner_id,member_count,TRUE AS present FROM current_guilds WHERE NOT(guild_id=ANY($4::text[]))
       UNION ALL
       SELECT s.guild_id,s.guild_name,s.guild_owner_id,s.member_count,FALSE
       FROM nexabot_guild_memberships s WHERE s.present AND NOT(s.guild_id=ANY($4::text[])) AND NOT EXISTS (
         SELECT 1 FROM current_guilds current WHERE current.guild_id=s.guild_id
       )
     ), changed AS (
       INSERT INTO nexabot_guild_memberships AS state (guild_id,guild_name,guild_owner_id,member_count,present)
       SELECT guild_id,guild_name,guild_owner_id,member_count,present FROM observations
       ON CONFLICT (guild_id) DO UPDATE SET guild_name=COALESCE(EXCLUDED.guild_name,state.guild_name),
         guild_owner_id=COALESCE(EXCLUDED.guild_owner_id,state.guild_owner_id),
         member_count=COALESCE(EXCLUDED.member_count,state.member_count),present=EXCLUDED.present,updated_at=NOW()
       WHERE state.updated_at <= $3 AND state.present IS DISTINCT FROM EXCLUDED.present
       RETURNING guild_id,guild_name,guild_owner_id,member_count,present
     )
     INSERT INTO nexabot_guild_owner_alerts (guild_id,guild_name,guild_owner_id,member_count,present,recipient_id)
     SELECT guild_id,guild_name,guild_owner_id,member_count,present,$2 FROM changed WHERE $2::text IS NOT NULL AND EXISTS (SELECT 1 FROM known)`,
    [JSON.stringify([...current.values()]), ownerId, capturedAt, queued, client.user.id]
  );
}

async function leaseAlert(ownerId, token) {
  const result = await dbQuery(
    `UPDATE nexabot_guild_owner_alerts SET lease_token=$2,lease_until=NOW()+INTERVAL '3 minutes'
     WHERE id=(
       SELECT id FROM nexabot_guild_owner_alerts WHERE recipient_id=$1 AND sent_at IS NULL AND next_attempt_at<=NOW()
         AND (lease_until IS NULL OR lease_until<=NOW())
       ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
     ) RETURNING *`, [ownerId, token]
  );
  return result?.rows[0];
}

async function deliverAlert(client, job, token) {
  const user = await client.users.fetch(job.recipient_id);
  const guild = client.guilds.cache.get(job.guild_id);
  let inviteUrl = job.present && guild && new Date(job.invite_expires_at).getTime() > Date.now() ? job.invite_url : null;
  if (job.present && guild && !inviteUrl) {
    inviteUrl = await makeOwnerInvite(guild);
    if (inviteUrl && token) {
      await dbQuery(
        `UPDATE nexabot_guild_owner_alerts SET invite_url=$3,invite_expires_at=NOW()+($4::integer*INTERVAL '1 second')
         WHERE id=$1 AND lease_token=$2`,
        [job.id, token, inviteUrl, INVITE_SECONDS]
      );
    }
    job.invite_url = inviteUrl;
    job.invite_expires_at = new Date(Date.now() + INVITE_SECONDS * 1000);
  }
  await user.send({
    content: membershipMessage(job, inviteUrl, Boolean(guild)),
    allowedMentions: { parse: [] },
    nonce: `nxg:${job.id}`,
    enforceNonce: true,
    flags: 'SuppressEmbeds'
  });
}

function registerGuildMembershipNotifications(client) {
  const memory = new Map();
  const pendingWrites = [];
  const memoryAlerts = [];
  let requiresSnapshot = true;
  let draining = false;

  async function saveEvent(event) {
    const result = await recordTransition(event.details, event.present, event.ownerId);
    if (result !== null || memory.get(event.details.guild_id) === event.present) return;
    memory.set(event.details.guild_id, event.present);
    if (event.ownerId) memoryAlerts.push({
      ...event.details, present: event.present, recipient_id: event.ownerId, created_at: event.createdAt,
      id: randomBytes(8).toString('hex'), attempts: 0, next_attempt_at: 0
    });
  }

  async function flush() {
    if (draining || !client.isReady()) return;
    draining = true;
    try {
      const ownerId = getBotOwnerId();
      while (pendingWrites.length) {
        await saveEvent(pendingWrites[0]);
        pendingWrites.shift();
      }
      if (!ownerId) return;
      for (let index = 0; index < 10; index++) {
        const token = randomBytes(12).toString('hex');
        const leased = await leaseAlert(ownerId, token);
        const job = leased || memoryAlerts.find(item => item.recipient_id === ownerId && item.next_attempt_at <= Date.now());
        if (!job) break;
        try {
          await deliverAlert(client, job, leased ? token : null);
        } catch (error) {
          const delay = Math.min(3600, 30 * 2 ** Math.min(job.attempts, 7));
          if (leased) {
            await dbQuery(
              `UPDATE nexabot_guild_owner_alerts SET attempts=attempts+1,next_attempt_at=NOW()+($3::integer*INTERVAL '1 second'),
               lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2`, [job.id, token, delay]
            );
          } else {
            job.attempts++;
            job.next_attempt_at = Date.now() + delay * 1000;
          }
          if (job.attempts <= 1) await recordError(error, { command: 'guild_membership_owner_dm', guildId: job.guild_id });
          continue;
        }
        if (leased) {
          await dbQuery(
            `UPDATE nexabot_guild_owner_alerts SET sent_at=NOW(),lease_token=NULL,lease_until=NULL,invite_url=NULL,invite_expires_at=NULL
             WHERE id=$1 AND lease_token=$2`, [job.id, token]
          );
        } else {
          memoryAlerts.splice(memoryAlerts.indexOf(job), 1);
        }
      }
    } catch (error) {
      await recordError(error, { command: 'guild_membership_notification_queue' });
    } finally {
      draining = false;
    }
  }

  async function tick() {
    if (!client.isReady()) return;
    if (requiresSnapshot && !draining) {
      draining = true;
      try {
        await reconcileGuilds(client, getBotOwnerId(), pendingWrites);
        requiresSnapshot = false;
        await dbQuery("DELETE FROM nexabot_guild_owner_alerts WHERE sent_at<NOW()-INTERVAL '30 days'");
      } catch (error) {
        await recordError(error, { command: 'guild_membership_reconcile' });
      } finally {
        draining = false;
      }
    }
    await flush();
  }

  function observe(guild, present) {
    pendingWrites.push({ details: guildDetails(guild), present, ownerId: getBotOwnerId(), createdAt: new Date() });
    return flush();
  }
  client.on(Events.GuildCreate, guild => observe(guild, true));
  client.on(Events.GuildDelete, guild => observe(guild, false));
  client.once(Events.ClientReady, () => {
    void tick();
    setInterval(() => void tick(), RETRY_INTERVAL).unref();
  });
}

module.exports = { registerGuildMembershipNotifications };
