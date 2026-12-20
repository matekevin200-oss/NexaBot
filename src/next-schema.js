module.exports=`
ALTER TABLE nexabot_public_releases ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE TABLE IF NOT EXISTS nexabot_config_versions(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,config JSONB NOT NULL,previous JSONB,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS nexabot_config_versions_guild ON nexabot_config_versions(guild_id,id DESC);
CREATE TABLE IF NOT EXISTS nexabot_intelligence_limits(guild_id TEXT NOT NULL,actor_id TEXT NOT NULL,window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),attempts INT NOT NULL DEFAULT 0,PRIMARY KEY(guild_id,actor_id));
CREATE TABLE IF NOT EXISTS nexabot_intelligence_plans(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,actor_id TEXT NOT NULL,prompt TEXT NOT NULL,explanation TEXT NOT NULL,changes JSONB NOT NULL,base_hash TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'proposed',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),applied_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS nexabot_flows(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,actor_id TEXT NOT NULL,name TEXT NOT NULL,graph JSONB NOT NULL,enabled BOOLEAN NOT NULL DEFAULT FALSE,revision INT NOT NULL DEFAULT 1,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS nexabot_flow_versions(id BIGSERIAL PRIMARY KEY,flow_id BIGINT NOT NULL REFERENCES nexabot_flows(id),revision INT NOT NULL,graph JSONB NOT NULL,actor_id TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(flow_id,revision));
CREATE TABLE IF NOT EXISTS nexabot_flow_runs(id BIGSERIAL PRIMARY KEY,flow_id BIGINT NOT NULL REFERENCES nexabot_flows(id),guild_id TEXT NOT NULL,event_key TEXT NOT NULL,subject_id TEXT NOT NULL,graph JSONB NOT NULL,node_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',due_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),lease_until TIMESTAMPTZ,error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(flow_id,event_key));
CREATE INDEX IF NOT EXISTS nexabot_flow_runs_due ON nexabot_flow_runs(status,due_at);
CREATE TABLE IF NOT EXISTS nexabot_flow_steps(run_id BIGINT NOT NULL REFERENCES nexabot_flow_runs(id),node_id TEXT NOT NULL,result JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(run_id,node_id));
CREATE TABLE IF NOT EXISTS nexabot_release_catalog(version TEXT PRIMARY KEY,title TEXT NOT NULL,notes JSONB NOT NULL,notes_en JSONB NOT NULL DEFAULT '[]',modules JSONB NOT NULL DEFAULT '[]',visibility TEXT NOT NULL DEFAULT 'internal',kind TEXT NOT NULL DEFAULT 'feature',support_announcement BOOLEAN NOT NULL DEFAULT false,published_at TIMESTAMPTZ,created_by TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
ALTER TABLE nexabot_release_catalog ADD COLUMN IF NOT EXISTS notes_en JSONB NOT NULL DEFAULT '[]';
ALTER TABLE nexabot_release_catalog ADD COLUMN IF NOT EXISTS support_announcement BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS nexabot_staff_tasks(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,creator_id TEXT NOT NULL,assignee_id TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',revision INT NOT NULL DEFAULT 1,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
ALTER TABLE nexabot_staff_tasks ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ;
ALTER TABLE nexabot_staff_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS nexabot_live_boards(guild_id TEXT PRIMARY KEY,category_id TEXT,channel_ids JSONB NOT NULL DEFAULT '{}',message_ids JSONB NOT NULL DEFAULT '{}',enabled BOOLEAN NOT NULL DEFAULT FALSE,last_refresh_at TIMESTAMPTZ,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS nexabot_security_events(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,event_key TEXT NOT NULL,kind TEXT NOT NULL,actor_id TEXT,target_id TEXT,detail JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(guild_id,event_key));
CREATE INDEX IF NOT EXISTS nexabot_security_events_guild ON nexabot_security_events(guild_id,id DESC);
ALTER TABLE nexabot_tickets ADD COLUMN IF NOT EXISTS locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE nexabot_tickets ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]';
ALTER TABLE nexabot_tickets ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE nexabot_tickets ADD COLUMN IF NOT EXISTS linked_case BIGINT;
CREATE TABLE IF NOT EXISTS nexabot_slash_studio(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,kind TEXT NOT NULL,payload JSONB NOT NULL,allowed_roles JSONB NOT NULL DEFAULT '[]',actor_id TEXT NOT NULL,discord_id TEXT,state TEXT NOT NULL DEFAULT 'pending',UNIQUE(guild_id,name));
CREATE TABLE IF NOT EXISTS nexabot_flow_templates(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,author_id TEXT NOT NULL,name TEXT NOT NULL,graph JSONB NOT NULL,state TEXT NOT NULL DEFAULT 'review',reviewer_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS nexabot_events(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,creator_id TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,starts_at TIMESTAMPTZ NOT NULL,ends_at TIMESTAMPTZ NOT NULL,capacity INT NOT NULL CHECK(capacity BETWEEN 1 AND 10000),signed_up INT NOT NULL DEFAULT 0,discord_event_id TEXT,discord_state TEXT NOT NULL DEFAULT 'pending',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS nexabot_event_members(event_id BIGINT NOT NULL REFERENCES nexabot_events(id),user_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'joined',attended BOOLEAN NOT NULL DEFAULT FALSE,rating INT CHECK(rating BETWEEN 1 AND 5),PRIMARY KEY(event_id,user_id));
ALTER TABLE nexabot_event_members ADD COLUMN IF NOT EXISTS waiting_since TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS nexabot_event_wait_queue ON nexabot_event_members(event_id,waiting_since,user_id) WHERE status='waiting';
CREATE INDEX IF NOT EXISTS nexabot_guild_events ON nexabot_events(guild_id,starts_at) WHERE discord_state='synced';
CREATE TABLE IF NOT EXISTS nexabot_program_polls (
  guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT NOT NULL PRIMARY KEY,
  title TEXT NOT NULL, hook TEXT NOT NULL, slots JSONB NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
  last_slot TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_recent_program_polls ON nexabot_program_polls(guild_id,channel_id,created_at DESC);
CREATE OR REPLACE FUNCTION nexabot_event_rsvp(g TEXT,e BIGINT,u TEXT,joining BOOLEAN) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE item nexabot_events%ROWTYPE; prior TEXT; chosen TEXT; replacement TEXT;
BEGIN
 -- All paths lock the same event row, including web signups and Discord buttons.
 SELECT * INTO item FROM nexabot_events WHERE id=e AND guild_id=g FOR UPDATE;
 IF NOT FOUND OR item.discord_state<>'synced' OR item.starts_at<=clock_timestamp() THEN RAISE EXCEPTION 'Event not open for registration'; END IF;
 SELECT status INTO prior FROM nexabot_event_members WHERE event_id=e AND user_id=u;
 IF joining AND COALESCE(prior,'') NOT IN ('joined','waiting') THEN
  chosen:=CASE WHEN item.signed_up>=item.capacity THEN 'waiting' ELSE 'joined' END;
  INSERT INTO nexabot_event_members(event_id,user_id,status,waiting_since)
    VALUES(e,u,chosen,CASE WHEN chosen='waiting' THEN clock_timestamp() END)
    ON CONFLICT(event_id,user_id) DO UPDATE SET status=EXCLUDED.status,waiting_since=EXCLUDED.waiting_since;
  IF chosen='joined' THEN UPDATE nexabot_events SET signed_up=signed_up+1 WHERE id=e; END IF;
 ELSIF NOT joining AND prior IN ('joined','waiting') THEN
  UPDATE nexabot_event_members SET status='cancelled',waiting_since=NULL WHERE event_id=e AND user_id=u;
  IF prior='joined' THEN
   SELECT user_id INTO replacement FROM nexabot_event_members WHERE event_id=e AND status='waiting'
     ORDER BY waiting_since,user_id LIMIT 1 FOR UPDATE;
   IF FOUND THEN
    UPDATE nexabot_event_members SET status='joined',waiting_since=NULL WHERE event_id=e AND user_id=replacement;
   ELSE
    UPDATE nexabot_events SET signed_up=GREATEST(0,signed_up-1) WHERE id=e;
   END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('saved',true,'participation',COALESCE(chosen,CASE WHEN joining THEN prior ELSE 'cancelled' END));
END $$;
CREATE TABLE IF NOT EXISTS nexabot_application_forms(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,creator_id TEXT NOT NULL,title TEXT NOT NULL,questions JSONB NOT NULL,role_id TEXT,closes_at TIMESTAMPTZ,enabled BOOLEAN NOT NULL DEFAULT TRUE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS nexabot_application_entries(id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,form_id BIGINT NOT NULL REFERENCES nexabot_application_forms(id),user_id TEXT NOT NULL,answers JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'pending',reviewer_id TEXT,review_note TEXT,interview_at TIMESTAMPTZ,request_key TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(guild_id,request_key));
CREATE INDEX IF NOT EXISTS nexabot_application_entries_guild ON nexabot_application_entries(guild_id,id DESC);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(25,'nexa_next_generation') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_genesis_plans (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  plan JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','applied','reverted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_at TIMESTAMPTZ,
  reverted_at TIMESTAMPTZ,
  UNIQUE (guild_id,request_key)
);
CREATE INDEX IF NOT EXISTS nexabot_genesis_plans_owner ON nexabot_genesis_plans(guild_id,actor_id,id DESC);
CREATE INDEX IF NOT EXISTS nexabot_genesis_plans_retention ON nexabot_genesis_plans(created_at);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(30,'nexa_genesis_plans') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_learning_reviews(
  id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,owner_id TEXT NOT NULL,category TEXT NOT NULL,
  title TEXT NOT NULL,answer TEXT NOT NULL,source_kind TEXT NOT NULL,source_id BIGINT NOT NULL,source_revision INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',message_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '7 days',
  UNIQUE(guild_id,category,title),UNIQUE(guild_id,source_kind,source_id)
);
CREATE INDEX IF NOT EXISTS nexabot_learning_expires ON nexabot_learning_reviews(expires_at);
CREATE TABLE IF NOT EXISTS nexabot_server_topics(
  guild_id TEXT PRIMARY KEY, detected JSONB NOT NULL DEFAULT '[]', override_topic VARCHAR(140),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS nexabot_autopilot_knowledge(
  id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,actor_id TEXT NOT NULL,title TEXT NOT NULL,
  answer TEXT NOT NULL,category TEXT NOT NULL,request_key TEXT NOT NULL,retired_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(guild_id,request_key)
);
CREATE INDEX IF NOT EXISTS nexabot_autopilot_knowledge_active ON nexabot_autopilot_knowledge(guild_id,category,id DESC) WHERE retired_at IS NULL;
CREATE TABLE IF NOT EXISTS nexabot_autopilot_drafts(
  id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,ticket_id BIGINT NOT NULL REFERENCES nexabot_tickets(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,draft JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_autopilot_drafts_retention ON nexabot_autopilot_drafts(created_at);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(32,'nexa_autopilot_copilot') ON CONFLICT DO NOTHING;
ALTER TABLE nexabot_security_events ADD COLUMN IF NOT EXISTS review_state TEXT NOT NULL DEFAULT 'open';
ALTER TABLE nexabot_security_events ADD COLUMN IF NOT EXISTS review_revision INTEGER NOT NULL DEFAULT 1;
INSERT INTO nexabot_schema_migrations(version,name) VALUES(33,'nexa_sentinel_incident_review') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_flow_template_ratings(
  template_id BIGINT NOT NULL REFERENCES nexabot_flow_templates(id) ON DELETE CASCADE,
  voter_id TEXT NOT NULL, score INT NOT NULL CHECK(score BETWEEN 1 AND 5),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(template_id,voter_id)
);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(35,'nexa_workflow_template_ratings') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_autopilot_sessions(
  ticket_id BIGINT PRIMARY KEY REFERENCES nexabot_tickets(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('active','human')),
  consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),pending_id BIGINT,last_answered_id BIGINT,
  responses INT NOT NULL DEFAULT 0,lease_token UUID,lease_until TIMESTAMPTZ,last_reason TEXT
);
CREATE INDEX IF NOT EXISTS nexabot_autopilot_pending ON nexabot_autopilot_sessions(pending_id) WHERE status='active' AND pending_id IS NOT NULL;
INSERT INTO nexabot_schema_migrations(version,name) VALUES(36,'nexa_ticket_autopilot') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_genesis_goals(
  plan_id BIGINT PRIMARY KEY REFERENCES nexabot_genesis_plans(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,actor_id TEXT NOT NULL,metric TEXT NOT NULL,target INTEGER NOT NULL,hours INTEGER NOT NULL,
  deadline TIMESTAMPTZ NOT NULL,status TEXT NOT NULL DEFAULT 'tracking',next_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  latest_value BIGINT,lease_token UUID,lease_until TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS nexabot_genesis_goals_due ON nexabot_genesis_goals(next_at) WHERE status='tracking';
CREATE TABLE IF NOT EXISTS nexabot_genesis_samples(
  id BIGSERIAL PRIMARY KEY,plan_id BIGINT NOT NULL REFERENCES nexabot_genesis_goals(plan_id) ON DELETE CASCADE,
  value BIGINT,sampled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_genesis_samples_plan ON nexabot_genesis_samples(plan_id,sampled_at DESC);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(37,'nexa_genesis_goal_tracking') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_godmode_plans(
 id BIGSERIAL PRIMARY KEY,guild_id TEXT NOT NULL,actor_id TEXT NOT NULL,plan JSONB NOT NULL,
 status TEXT NOT NULL DEFAULT 'proposed',resources JSONB NOT NULL DEFAULT '[]',error TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexabot_godmode_owner ON nexabot_godmode_plans(guild_id,actor_id,id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS nexabot_godmode_active ON nexabot_godmode_plans(guild_id)
  WHERE status IN ('applying','undoing');
INSERT INTO nexabot_schema_migrations(version,name) VALUES(38,'nexa_godmode_blueprints') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_runtime_power(
 settings_key TEXT PRIMARY KEY,paused BOOLEAN NOT NULL DEFAULT FALSE,changed_by TEXT NOT NULL,
 changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(39,'nexa_global_power_switch') ON CONFLICT DO NOTHING;
ALTER TABLE nexabot_autopilot_sessions ADD COLUMN IF NOT EXISTS opening_pending BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS nexabot_autopilot_opening ON nexabot_autopilot_sessions(consent_at,ticket_id)
  WHERE status='active' AND opening_pending;
INSERT INTO nexabot_schema_migrations(version,name) VALUES(40,'nexa_ticket_opening_question') ON CONFLICT DO NOTHING;
ALTER TABLE nexabot_genesis_goals ADD COLUMN IF NOT EXISTS auto_mode TEXT NOT NULL DEFAULT 'off';
ALTER TABLE nexabot_genesis_goals ADD COLUMN IF NOT EXISTS auto_state TEXT NOT NULL DEFAULT 'idle';
ALTER TABLE nexabot_genesis_goals ADD COLUMN IF NOT EXISTS auto_bounds JSONB;
ALTER TABLE nexabot_genesis_goals ADD COLUMN IF NOT EXISTS auto_plan_id BIGINT;
ALTER TABLE nexabot_genesis_goals ADD COLUMN IF NOT EXISTS trial_of BIGINT REFERENCES nexabot_genesis_goals(plan_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS nexabot_genesis_automation_due ON nexabot_genesis_goals(next_at,plan_id)
  WHERE auto_state IN ('queued','rollback');
INSERT INTO nexabot_schema_migrations(version,name) VALUES(41,'nexa_genesis_automation') ON CONFLICT DO NOTHING;
ALTER TABLE nexabot_autopilot_sessions ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ;
ALTER TABLE nexabot_autopilot_sessions ADD COLUMN IF NOT EXISTS retry_attempts INTEGER NOT NULL DEFAULT 0;
INSERT INTO nexabot_schema_migrations(version,name) VALUES(42,'nexa_ticket_ai_provider_retry') ON CONFLICT DO NOTHING;
ALTER TABLE nexabot_autopilot_sessions ADD COLUMN IF NOT EXISTS last_reply TEXT;
CREATE TABLE IF NOT EXISTS nexabot_ticket_announcements (
  guild_id TEXT NOT NULL,channel_id TEXT NOT NULL,message_id TEXT NOT NULL,content TEXT NOT NULL,
  search_text TEXT NOT NULL,source_revision BIGINT NOT NULL,posted_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(guild_id,message_id)
);
CREATE INDEX IF NOT EXISTS nexabot_ticket_announcements_recent
  ON nexabot_ticket_announcements(guild_id,posted_at DESC);
CREATE INDEX IF NOT EXISTS nexabot_ticket_announcements_by_channel
  ON nexabot_ticket_announcements(guild_id,channel_id);
CREATE TABLE IF NOT EXISTS nexabot_ticket_announcement_scans (
  guild_id TEXT NOT NULL,channel_id TEXT NOT NULL,cursor_id TEXT,complete BOOLEAN NOT NULL DEFAULT FALSE,
  next_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),lease_token UUID,lease_until TIMESTAMPTZ,
  PRIMARY KEY(guild_id,channel_id)
);
CREATE INDEX IF NOT EXISTS nexabot_ticket_announcement_scans_due ON nexabot_ticket_announcement_scans(next_at);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(43,'nexa_ticket_announcement_context') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nexabot_monthly_settings (
  guild_id TEXT PRIMARY KEY, first_month DATE NOT NULL, muted_by TEXT
);
CREATE TABLE IF NOT EXISTS nexabot_monthly_reports (
  guild_id TEXT NOT NULL, month_start DATE NOT NULL, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(guild_id,month_start)
);
INSERT INTO nexabot_schema_migrations(version,name) VALUES(44,'nexa_monthly_owner_reports') ON CONFLICT DO NOTHING;



`;
