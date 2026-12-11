module.exports = `
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_state TEXT NOT NULL DEFAULT 'off';
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_language TEXT NOT NULL DEFAULT 'hu';
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_processed_id BIGINT NOT NULL DEFAULT 0;
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_responses INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_lease_token TEXT;
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_lease_until TIMESTAMPTZ;
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_retry_at TIMESTAMPTZ;
  ALTER TABLE nexabot_web_support_tickets ADD COLUMN IF NOT EXISTS ai_retry_attempts INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX IF NOT EXISTS nexabot_web_support_ai_active ON nexabot_web_support_tickets (id)
    WHERE ai_state='active' AND status IN ('open','pending') AND assigned_to IS NULL AND first_response_at IS NULL;
`;
