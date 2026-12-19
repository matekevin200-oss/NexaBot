// Keep the existing XP total. Earlier XP all came from messages.
const XP_SCHEMA = `
  ALTER TABLE nexabot_levels
    ADD COLUMN IF NOT EXISTS voice_xp INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS stream_xp INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS reaction_xp INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS reaction_at TIMESTAMPTZ;
  CREATE TABLE IF NOT EXISTS nexabot_xp_reactions (
    guild_id TEXT NOT NULL, message_id TEXT NOT NULL, credited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guild_id, message_id)
  );
  CREATE INDEX IF NOT EXISTS nexabot_xp_reactions_time ON nexabot_xp_reactions(credited_at);
  CREATE TABLE IF NOT EXISTS nexabot_xp_voice (
    guild_id TEXT NOT NULL, user_id TEXT NOT NULL, through_ms BIGINT NOT NULL,
    period_ms INTEGER NOT NULL, voice_ms INTEGER NOT NULL, stream_ms INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );`;

const MESSAGE = `INSERT INTO nexabot_levels (guild_id,user_id,xp,last_xp_at)
  VALUES ($1,$2,$3,NOW())
  ON CONFLICT (guild_id,user_id) DO UPDATE SET xp=nexabot_levels.xp+EXCLUDED.xp,last_xp_at=NOW()
  RETURNING xp,$3::int AS gain,0 AS bonus`;

// Claim the message and update the author's separate cooldown atomically.
const REACTION = `WITH claimed AS (
  INSERT INTO nexabot_xp_reactions(guild_id,message_id) VALUES($1,$4)
  ON CONFLICT DO NOTHING RETURNING message_id
)
INSERT INTO nexabot_levels AS l (guild_id,user_id,xp,reaction_xp,reaction_at,last_xp_at)
  SELECT $1,$2,$3,$3,NOW(),NOW() FROM claimed
  ON CONFLICT (guild_id,user_id) DO UPDATE SET xp=l.xp+EXCLUDED.xp,
    reaction_xp=l.reaction_xp+EXCLUDED.reaction_xp,reaction_at=NOW(),last_xp_at=NOW()
  WHERE l.reaction_at IS NULL OR l.reaction_at <= NOW()-$5::int*INTERVAL '1 second'
  RETURNING xp,$3::int AS gain,0 AS bonus`;

// Only credit observed time after our previous checkpoint. A repeated or overlapping
// segment cannot pay twice. Carry fractions separately, including across reconnects.
// The whole intervals in the returned row are paid in the same SQL statement and
// discarded with modulo when the next segment arrives.
const VOICE = `WITH progress AS (
  INSERT INTO nexabot_xp_voice AS v (guild_id,user_id,through_ms,period_ms,voice_ms,stream_ms)
    VALUES ($1,$2,$4,$5,$3,CASE WHEN $6 THEN $3 ELSE 0 END)
  ON CONFLICT (guild_id,user_id) DO UPDATE SET
    through_ms=EXCLUDED.through_ms,period_ms=EXCLUDED.period_ms,
    voice_ms=(CASE WHEN v.period_ms=$5 THEN v.voice_ms % $5 ELSE 0 END)
      + LEAST($3,EXCLUDED.through_ms-v.through_ms),
    stream_ms=(CASE WHEN v.period_ms=$5 AND $8::int>0 THEN v.stream_ms % $5 ELSE 0 END)
      + LEAST(EXCLUDED.stream_ms,EXCLUDED.through_ms-v.through_ms)
  WHERE v.through_ms<EXCLUDED.through_ms
  RETURNING voice_ms / period_ms * $7::int AS base,stream_ms / period_ms * $8::int AS bonus
)
INSERT INTO nexabot_levels AS l (guild_id,user_id,xp,voice_xp,stream_xp,last_xp_at)
  SELECT $1,$2,base+bonus,base,bonus,NOW() FROM progress WHERE base+bonus>0
  ON CONFLICT (guild_id,user_id) DO UPDATE SET xp=l.xp+EXCLUDED.xp,
    voice_xp=l.voice_xp+EXCLUDED.voice_xp,stream_xp=l.stream_xp+EXCLUDED.stream_xp,last_xp_at=NOW()
  RETURNING xp,(SELECT base+bonus FROM progress) AS gain,(SELECT bonus FROM progress) AS bonus`;

function createXpStore(query) {
  const members = new Map(), claimed = new Map();
  const key = (guildId, userId) => guildId + ':' + userId;
  async function stats(guildId, userId) {
    const result = await query('SELECT xp,voice_xp,stream_xp,reaction_xp FROM nexabot_levels WHERE guild_id=$1 AND user_id=$2', [guildId, userId]);
    const row = result ? result.rows[0] : members.get(key(guildId, userId));
    const total = Number(row?.xp || 0), voice = Number(row?.voice_xp || 0);
    const stream = Number(row?.stream_xp || 0), reaction = Number(row?.reaction_xp || 0);
    return { total, voice, stream, reaction, message: total - voice - stream - reaction };
  }
  // Read only completed checkpoints. Do not start a timer or credit XP on a diagnostic request.
  async function progress(guildId, userId, rules) {
    const result = await query(`SELECT period_ms,voice_ms,stream_ms,
      (SELECT reaction_at FROM nexabot_levels WHERE guild_id=$1 AND user_id=$2) AS reaction_at
      FROM (SELECT 1) AS seed LEFT JOIN nexabot_xp_voice ON guild_id=$1 AND user_id=$2`, [guildId, userId]);
    const row = result ? result.rows[0] : members.get(key(guildId, userId));
    const period = rules.voiceMinutes * 60000;
    const valid = Number(row?.period_ms ?? row?.period) === period;
    const until = row?.reaction_at ? new Date(row.reaction_at).getTime() + rules.reactionCooldown * 1000 : row?.reactionUntil;
    return {
      voice: valid ? Number(row.voice_ms ?? row.voice) % period : 0,
      stream: valid ? Number(row.stream_ms ?? row.stream) % period : 0,
      reactionWait: Math.max(0, Math.ceil(((until || 0) - Date.now()) / 1000))
    };
  }
  async function leaderboard(guildId, limit) {
    const result = await query('SELECT user_id,xp FROM nexabot_levels WHERE guild_id=$1 ORDER BY xp DESC LIMIT $2', [guildId, limit]);
    if (result) return result.rows.map((row) => ({ userId: row.user_id, xp: Number(row.xp) }));
    return [...members.values()].filter((row) => row.guildId === guildId && row.xp > 0)
      .sort((a,b) => b.xp - a.xp).slice(0,limit).map(({ userId, xp }) => ({ userId, xp }));
  }

  // The bot also supports running without a configured database.
  function memory(guildId, userId, source, args) {
    const id = key(guildId, userId);
    if (!members.has(id)) members.set(id, { guildId, userId, xp: 0, reaction_xp: 0, voice_xp: 0, stream_xp: 0 });
    const row = members.get(id);
    let gain = args[0], bonus = 0;
    if (source === REACTION) {
      const [, messageId, cooldown] = args;
      const claim = key(guildId, messageId), now = Date.now();
      for (const [k, expiry] of claimed) {
        if (expiry > now) break;
        claimed.delete(k);
      }
      if (claimed.has(claim)) return;
      claimed.set(claim, now + 86400000);
      if (row.reactionUntil > now) return;
      row.reactionUntil = now + cooldown * 1000;
      row.reaction_xp += gain;
    } else if (source === VOICE) {
      const [duration, end, period, streaming, amount, extra] = args;
      if (row.through >= end) return;
      const elapsed = Math.min(duration, end - (row.through ?? end - duration));
      const voice = (row.period === period ? row.voice : 0) + elapsed;
      const stream = (row.period === period && extra ? row.stream : 0) + (streaming ? elapsed : 0);
      Object.assign(row, { through: end, period, voice: voice % period, stream: stream % period });
      const base = Math.floor(voice / period) * amount;
      bonus = Math.floor(stream / period) * extra;
      gain = base + bonus;
      row.voice_xp += base;
      row.stream_xp += bonus;
    }
    row.xp += gain;
    if (gain) return { xp: row.xp, gain, bonus };
  }
  async function apply(sql, guildId, userId, ...args) {
    const result = await query(sql, [guildId, userId, ...args]);
    return result ? result.rows[0] : memory(guildId, userId, sql, args);
  }
  return {
    stats, leaderboard, progress,
    message: (guildId, userId, amount) => apply(MESSAGE, guildId, userId, amount),
    reaction: (guildId, userId, messageId, rules) =>
      apply(REACTION, guildId, userId, rules.reactionAmount, messageId, rules.reactionCooldown),
    voice: (guildId, userId, start, end, streaming, rules) =>
      apply(VOICE, guildId, userId, end - start, end, rules.voiceMinutes * 60000,
        Boolean(streaming && rules.streamBonus), rules.voiceAmount, rules.streamBonus)
  };
}

module.exports = { XP_SCHEMA, createXpStore };
