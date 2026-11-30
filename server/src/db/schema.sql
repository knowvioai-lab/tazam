-- Tazam — PostgreSQL schema (PRD §29). Money is stored in integer minor units (cents).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ───────────── Identity & access ─────────────
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  username text NOT NULL,
  email text NOT NULL,
  phone text,
  country text NOT NULL,
  date_of_birth date NOT NULL,
  password_hash text,
  avatar_url text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','restricted','suspended','deleted')),
  email_verified boolean NOT NULL DEFAULT false,
  mfa_secret text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_uq ON users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (lower(email));

CREATE TABLE IF NOT EXISTS user_roles (
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('viewer','creator','moderator','finance','admin')),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  genres text[] NOT NULL DEFAULT '{}',
  languages text[] NOT NULL DEFAULT '{}',
  formats text[] NOT NULL DEFAULT '{}',
  personalization_enabled boolean NOT NULL DEFAULT true,
  data_saver boolean NOT NULL DEFAULT false,
  autoplay_on_mobile_data boolean NOT NULL DEFAULT true,
  onboarded boolean NOT NULL DEFAULT false,
  notification_prefs jsonb NOT NULL DEFAULT '{"email":true,"push":true,"marketing":false}'
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by uuid
);

CREATE TABLE IF NOT EXISTS email_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('verify','reset')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE IF NOT EXISTS creator_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  handle text NOT NULL,
  legal_name text NOT NULL,
  biography text NOT NULL DEFAULT '',
  avatar_url text,
  banner_url text,
  country text NOT NULL,
  payout_currency text NOT NULL DEFAULT 'USD',
  categories text[] NOT NULL DEFAULT '{}',
  is_studio boolean NOT NULL DEFAULT false,
  id_document_type text,
  id_document_ref text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','under_review','approved','rejected','suspended','restricted')),
  verified boolean NOT NULL DEFAULT false,
  monetization_enabled boolean NOT NULL DEFAULT false,
  agreement_accepted_at timestamptz,
  ai_ip_acknowledged_at timestamptz,
  review_note text,
  reviewed_by uuid,
  fanclub_price_cents int CHECK (fanclub_price_cents IS NULL OR (fanclub_price_cents > 0 AND fanclub_price_cents <= 500)),
  fanclub_perks text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS creator_handle_uq ON creator_profiles (lower(handle));

CREATE TABLE IF NOT EXISTS studio_members (
  creator_id uuid REFERENCES creator_profiles(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  permission_role text NOT NULL CHECK (permission_role IN ('owner','content_manager','editor','analytics_viewer')),
  PRIMARY KEY (creator_id, user_id)
);

-- ───────────── Content ─────────────
CREATE TABLE IF NOT EXISTS genres (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS video_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES users(id),
  purpose text NOT NULL DEFAULT 'main' CHECK (purpose IN ('main','trailer','clip','episode')),
  original_name text,
  mime text,
  size_bytes bigint,
  total_chunks int,
  received_chunks int[] NOT NULL DEFAULT '{}',
  storage_key text,
  playback_key text,
  thumbnail_url text,
  duration_seconds int,
  width int,
  height int,
  processing_status text NOT NULL DEFAULT 'uploading' CHECK (processing_status IN ('uploading','processing','ready','failed')),
  failure_reason text,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS video_renditions (
  id serial PRIMARY KEY,
  video_asset_id uuid REFERENCES video_assets(id) ON DELETE CASCADE,
  resolution int NOT NULL,
  bitrate int NOT NULL,
  manifest_key text NOT NULL,
  UNIQUE (video_asset_id, resolution)
);

CREATE TABLE IF NOT EXISTS subtitles (
  id serial PRIMARY KEY,
  video_asset_id uuid REFERENCES video_assets(id) ON DELETE CASCADE,
  language text NOT NULL,
  label text NOT NULL,
  storage_key text NOT NULL
);

CREATE OR REPLACE FUNCTION tz_tags_text(text[]) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT array_to_string($1, ' ') $$;

CREATE TABLE IF NOT EXISTS productions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  kind text NOT NULL CHECK (kind IN ('movie','series')),
  content_type text NOT NULL CHECK (content_type IN ('feature_film','short_film','series','animation','documentary','micro_drama')),
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  synopsis text NOT NULL,
  language text NOT NULL DEFAULT 'English',
  age_rating text NOT NULL DEFAULT 'PG' CHECK (age_rating IN ('G','PG','PG-13','16+','18+')),
  access_type text NOT NULL DEFAULT 'free' CHECK (access_type IN ('free','premium','exclusive','fanclub')),
  price_cents int CHECK (price_cents IS NULL OR (price_cents > 0 AND price_cents <= 500)),
  rental_hours int,
  transition_at timestamptz,
  transition_to text CHECK (transition_to IS NULL OR transition_to IN ('free','premium')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','uploading','processing','processing_failed','pending_review','changes_required','approved','scheduled','published','rejected','unpublished','suspended','archived')),
  release_date timestamptz,
  published_at timestamptz,
  poster_url text,
  banner_url text,
  video_asset_id uuid REFERENCES video_assets(id),
  trailer_asset_id uuid REFERENCES video_assets(id),
  duration_seconds int,
  production_status text CHECK (production_status IS NULL OR production_status IN ('upcoming','ongoing','completed','on_hiatus','cancelled')),
  release_frequency text,
  est_seasons int,
  est_episodes int,
  free_intro_episodes int NOT NULL DEFAULT 1,
  tags text[] NOT NULL DEFAULT '{}',
  credits text,
  sponsored boolean NOT NULL DEFAULT false,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('simple', tz_tags_text(tags)), 'B') ||
    setweight(to_tsvector('english', coalesce(synopsis,'')), 'C')) STORED
);
CREATE INDEX IF NOT EXISTS productions_search_idx ON productions USING gin (search);
CREATE INDEX IF NOT EXISTS productions_title_trgm ON productions USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS productions_status_idx ON productions (status, kind);

CREATE TABLE IF NOT EXISTS production_genres (
  production_id uuid REFERENCES productions(id) ON DELETE CASCADE,
  genre_id int REFERENCES genres(id) ON DELETE CASCADE,
  is_primary boolean NOT NULL DEFAULT false,
  PRIMARY KEY (production_id, genre_id)
);

CREATE TABLE IF NOT EXISTS ai_disclosures (
  production_id uuid PRIMARY KEY REFERENCES productions(id) ON DELETE CASCADE,
  tools_used text NOT NULL,
  visual_nature text NOT NULL,
  synthetic_voice boolean NOT NULL DEFAULT false,
  synthetic_likeness boolean NOT NULL DEFAULT false,
  likeness_consent text,
  third_party_assets text,
  commercial_rights_confirmed boolean NOT NULL,
  human_contributions text,
  is_dramatization boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_id uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  season_number int NOT NULL,
  title text,
  description text,
  artwork_url text,
  release_date timestamptz,
  UNIQUE (production_id, season_number)
);

CREATE TABLE IF NOT EXISTS episodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  production_id uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  episode_number int NOT NULL,
  title text NOT NULL,
  description text,
  thumbnail_url text,
  video_asset_id uuid REFERENCES video_assets(id),
  duration_seconds int,
  access_type text NOT NULL DEFAULT 'premium' CHECK (access_type IN ('free','premium','exclusive','fanclub')),
  price_cents int CHECK (price_cents IS NULL OR (price_cents > 0 AND price_cents <= 500)),
  release_date timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','uploading','processing','processing_failed','pending_review','changes_required','approved','scheduled','published','rejected','unpublished','suspended','archived')),
  review_note text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (season_id, episode_number)
);

CREATE TABLE IF NOT EXISTS discovery_clips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  title text NOT NULL,
  description text,
  clip_type text NOT NULL CHECK (clip_type IN ('trailer','teaser','excerpt','highlight','short_film','micro_drama','promo')),
  parent_production_id uuid REFERENCES productions(id) ON DELETE SET NULL,
  parent_episode_id uuid REFERENCES episodes(id) ON DELETE SET NULL,
  video_asset_id uuid REFERENCES video_assets(id),
  poster_url text,
  age_rating text NOT NULL DEFAULT 'PG',
  tags text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','processing','pending_review','changes_required','published','rejected','unpublished','suspended')),
  review_note text,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Engagement ─────────────
CREATE TABLE IF NOT EXISTS creator_follows (user_id uuid REFERENCES users(id) ON DELETE CASCADE, creator_id uuid REFERENCES creator_profiles(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, creator_id));
CREATE TABLE IF NOT EXISTS series_follows (user_id uuid REFERENCES users(id) ON DELETE CASCADE, production_id uuid REFERENCES productions(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, production_id));
CREATE TABLE IF NOT EXISTS likes (user_id uuid REFERENCES users(id) ON DELETE CASCADE, target_type text NOT NULL CHECK (target_type IN ('production','episode','clip')), target_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, target_type, target_id));
CREATE TABLE IF NOT EXISTS comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('production','episode','clip')),
  target_id uuid NOT NULL,
  parent_id uuid REFERENCES comments(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','removed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_target_idx ON comments (target_type, target_id, created_at DESC);
CREATE TABLE IF NOT EXISTS ratings (user_id uuid REFERENCES users(id) ON DELETE CASCADE, production_id uuid REFERENCES productions(id) ON DELETE CASCADE, rating int NOT NULL CHECK (rating BETWEEN 1 AND 5), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, production_id));
CREATE TABLE IF NOT EXISTS watchlists (user_id uuid REFERENCES users(id) ON DELETE CASCADE, production_id uuid REFERENCES productions(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, production_id));
CREATE TABLE IF NOT EXISTS blocks (user_id uuid REFERENCES users(id) ON DELETE CASCADE, blocked_user_id uuid REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (user_id, blocked_user_id));
CREATE TABLE IF NOT EXISTS recommendation_feedback (user_id uuid REFERENCES users(id) ON DELETE CASCADE, target_type text NOT NULL, target_id uuid NOT NULL, feedback_type text NOT NULL DEFAULT 'not_interested', created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, target_type, target_id));
CREATE TABLE IF NOT EXISTS recent_searches (user_id uuid REFERENCES users(id) ON DELETE CASCADE, query text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, query));
CREATE TABLE IF NOT EXISTS search_log (id bigserial PRIMARY KEY, query text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

-- ───────────── Playback & qualified watch time ─────────────
CREATE TABLE IF NOT EXISTS watch_progress (
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('movie','episode')),
  target_id uuid NOT NULL,
  production_id uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  position_seconds int NOT NULL DEFAULT 0,
  duration_seconds int,
  completed boolean NOT NULL DEFAULT false,
  hidden boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS playback_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  device_id text,
  target_type text NOT NULL CHECK (target_type IN ('movie','episode','clip','trailer')),
  target_id uuid NOT NULL,
  production_id uuid,
  creator_id uuid,
  video_asset_id uuid,
  access_type text NOT NULL,
  entitlement text NOT NULL,
  duration_seconds int,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  last_position int NOT NULL DEFAULT 0,
  last_state text NOT NULL DEFAULT 'playing',
  ended_at timestamptz,
  qualified_seconds int NOT NULL DEFAULT 0,
  monetizable_seconds int NOT NULL DEFAULT 0,
  completed boolean NOT NULL DEFAULT false,
  is_self_stream boolean NOT NULL DEFAULT false,
  flagged boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS playback_sessions_user_idx ON playback_sessions (user_id, last_heartbeat_at DESC);

CREATE TABLE IF NOT EXISTS playback_events (
  id bigserial PRIMARY KEY,
  session_id uuid REFERENCES playback_sessions(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  position int,
  rate real,
  event_time timestamptz NOT NULL DEFAULT now()
);

-- one row per (session, day) — aggregated eligible playback
CREATE TABLE IF NOT EXISTS qualified_watch_records (
  id bigserial PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES playback_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  production_id uuid NOT NULL REFERENCES productions(id),
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  access_type text NOT NULL,
  qualified_seconds int NOT NULL DEFAULT 0,
  monetizable_seconds int NOT NULL DEFAULT 0,
  eligibility_status text NOT NULL DEFAULT 'eligible' CHECK (eligibility_status IN ('eligible','ineligible','flagged')),
  reason text,
  completed boolean NOT NULL DEFAULT false,
  watch_date date NOT NULL DEFAULT current_date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, watch_date)
);
CREATE INDEX IF NOT EXISTS qwr_user_date_idx ON qualified_watch_records (user_id, watch_date);
CREATE INDEX IF NOT EXISTS qwr_prod_date_idx ON qualified_watch_records (production_id, watch_date);

CREATE TABLE IF NOT EXISTS trending_rankings (
  id bigserial PRIMARY KEY,
  batch_id uuid NOT NULL,
  production_id uuid NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  rank int NOT NULL,
  unique_streams int NOT NULL,
  watch_seconds bigint NOT NULL,
  completions int NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  calculated_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Subscriptions & finance ─────────────
CREATE TABLE IF NOT EXISTS subscription_plans (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  price_cents int NOT NULL CHECK (price_cents >= 0),
  currency text NOT NULL DEFAULT 'USD',
  interval_days int NOT NULL DEFAULT 30,
  features text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  promo_percent_off int NOT NULL DEFAULT 0 CHECK (promo_percent_off BETWEEN 0 AND 100),
  promo_ends_at timestamptz
);
CREATE TABLE IF NOT EXISTS regional_prices (
  plan_id int REFERENCES subscription_plans(id) ON DELETE CASCADE,
  country text NOT NULL,
  currency text NOT NULL,
  amount_minor bigint NOT NULL,
  usd_rate numeric(18,8) NOT NULL,           -- 1 unit local = usd_rate USD (for consistent conversion)
  available boolean NOT NULL DEFAULT true,
  PRIMARY KEY (plan_id, country)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  plan_id int NOT NULL REFERENCES subscription_plans(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','past_due','grace_period','cancelled','expired','refunded')),
  period_start timestamptz,
  period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  grace_until timestamptz,
  provider text,
  provider_authorization text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subs_user_idx ON subscriptions (user_id, status);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  purpose text NOT NULL CHECK (purpose IN ('subscription','premiere_purchase','premiere_rental','fanclub','tip')),
  subscription_id uuid REFERENCES subscriptions(id),
  target_type text,
  target_id uuid,
  creator_id uuid REFERENCES creator_profiles(id),
  provider text NOT NULL,
  provider_reference text NOT NULL,
  idempotency_key text,
  currency text NOT NULL DEFAULT 'USD',
  amount_minor bigint NOT NULL,        -- charged in local currency
  usd_rate numeric(18,8) NOT NULL DEFAULT 1,
  gross_cents bigint NOT NULL,         -- USD cents (G)
  tax_cents bigint NOT NULL DEFAULT 0, -- T
  fee_cents bigint NOT NULL DEFAULT 0, -- F
  refunded_cents bigint NOT NULL DEFAULT 0, -- R
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','refunded','partially_refunded','charged_back')),
  period_start timestamptz,
  period_end timestamptz,
  allocated_at timestamptz,
  checkout_url text,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  UNIQUE (provider, provider_reference)
);
CREATE UNIQUE INDEX IF NOT EXISTS payments_idem_uq ON payments (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  scope_type text NOT NULL CHECK (scope_type IN ('premium','production','episode','fanclub')),
  scope_id uuid,
  source_payment_id uuid REFERENCES payments(id),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS entitlements_user_idx ON entitlements (user_id, scope_type);

CREATE TABLE IF NOT EXISTS revenue_share_rules (
  id serial PRIMARY KEY,
  revenue_type text NOT NULL CHECK (revenue_type IN ('subscription','premiere','fanclub','tip','advertising')),
  creator_bps int NOT NULL,
  platform_bps int NOT NULL,
  version int NOT NULL,
  effective_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  CHECK (creator_bps + platform_bps = 10000),
  UNIQUE (revenue_type, version)
);

CREATE TABLE IF NOT EXISTS settlement_periods (
  id serial PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','settled')),
  settled_at timestamptz,
  UNIQUE (starts_at, ends_at)
);

CREATE TABLE IF NOT EXISTS revenue_allocations (
  id bigserial PRIMARY KEY,
  payment_id uuid REFERENCES payments(id),           -- NULL for reserve distributions
  creator_id uuid REFERENCES creator_profiles(id),   -- NULL = undistributed reserve
  rule_id int NOT NULL REFERENCES revenue_share_rules(id),
  eligible_watch_seconds bigint NOT NULL DEFAULT 0,
  total_watch_seconds bigint NOT NULL DEFAULT 0,
  exact_amount numeric(20,6) NOT NULL,
  allocated_cents bigint NOT NULL,
  kind text NOT NULL DEFAULT 'creator' CHECK (kind IN ('creator','reserve','platform','reserve_distribution','adjustment')),
  settlement_period_id int REFERENCES settlement_periods(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS alloc_payment_creator_uq ON revenue_allocations (payment_id, creator_id, kind) WHERE creator_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS alloc_payment_reserve_uq ON revenue_allocations (payment_id, kind) WHERE creator_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS alloc_reserve_dist_uq ON revenue_allocations (settlement_period_id, creator_id) WHERE kind='reserve_distribution';

-- Immutable double-entry ledger. Every transaction_group sums to zero.
CREATE TABLE IF NOT EXISTS financial_ledger (
  id bigserial PRIMARY KEY,
  transaction_group_id uuid NOT NULL,
  account text NOT NULL,                -- e.g. creator:<uuid>:pending, platform:revenue, reserve:undistributed
  creator_id uuid,
  amount_cents bigint NOT NULL,
  entry_type text NOT NULL,
  reference_type text,
  reference_id text,
  rule_version int,
  memo text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_account_idx ON financial_ledger (account);
CREATE INDEX IF NOT EXISTS ledger_creator_idx ON financial_ledger (creator_id);

CREATE OR REPLACE FUNCTION ledger_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'financial_ledger is append-only'; END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ledger_no_update ON financial_ledger;
CREATE TRIGGER ledger_no_update BEFORE UPDATE OR DELETE ON financial_ledger FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

CREATE TABLE IF NOT EXISTS creator_statements (
  id bigserial PRIMARY KEY,
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  settlement_period_id int NOT NULL REFERENCES settlement_periods(id),
  subscription_cents bigint NOT NULL DEFAULT 0,
  direct_cents bigint NOT NULL DEFAULT 0,
  reserve_cents bigint NOT NULL DEFAULT 0,
  adjustment_cents bigint NOT NULL DEFAULT 0,
  net_cents bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (creator_id, settlement_period_id)
);

CREATE TABLE IF NOT EXISTS payout_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  method text NOT NULL CHECK (method IN ('bank','mobile_money','paypal')),
  bank_name text,
  account_name text NOT NULL,
  account_last4 text NOT NULL,
  provider_reference text,
  verification_status text NOT NULL DEFAULT 'verified' CHECK (verification_status IN ('pending','verified','failed')),
  is_default boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  payout_account_id uuid REFERENCES payout_accounts(id),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'USD',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','under_review','approved','processing','paid','failed','rejected')),
  idempotency_key text,
  reviewed_by uuid,
  second_approver uuid,
  reason text,
  provider_reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS withdrawals_idem_uq ON withdrawals (creator_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES payments(id),
  kind text NOT NULL DEFAULT 'refund' CHECK (kind IN ('refund','chargeback')),
  amount_cents bigint NOT NULL,
  reason text,
  status text NOT NULL DEFAULT 'completed',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id bigserial PRIMARY KEY,
  provider text NOT NULL,
  event_reference text NOT NULL,
  payload jsonb NOT NULL,
  processing_status text NOT NULL DEFAULT 'received',
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_reference)
);

-- ───────────── Ops, moderation, notifications ─────────────
CREATE TABLE IF NOT EXISTS notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, created_at DESC);

CREATE SEQUENCE IF NOT EXISTS case_seq START 1001;
CREATE TABLE IF NOT EXISTS content_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_number text NOT NULL UNIQUE DEFAULT ('TZ-' || nextval('case_seq')),
  reporter_id uuid REFERENCES users(id),
  target_type text NOT NULL CHECK (target_type IN ('production','episode','clip','comment','creator','user')),
  target_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('copyright','likeness','inappropriate','misleading_ai','harassment','spam','fraud','not_ai_generated','other')),
  details text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','actioned','dismissed')),
  moderator_id uuid,
  decision text,
  decision_reason text,
  evidence text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE TABLE IF NOT EXISTS moderation_reviews (
  id bigserial PRIMARY KEY,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  moderator_id uuid REFERENCES users(id),
  decision text NOT NULL CHECK (decision IN ('approved','changes_required','rejected','suspended','reinstated')),
  reason text,
  automated_checks jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS appeals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','upheld','overturned')),
  decision_reason text,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fraud_flags (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  user_id uuid,
  creator_id uuid,
  session_id uuid,
  details jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','cleared','confirmed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id bigserial PRIMARY KEY,
  actor_id uuid,
  action text NOT NULL,
  target_type text,
  target_id text,
  details jsonb,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id),
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','resolved')),
  response text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS system_config (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS homepage_sections (
  key text PRIMARY KEY,
  title text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  position int NOT NULL
);

CREATE TABLE IF NOT EXISTS job_runs (name text PRIMARY KEY, last_run_at timestamptz, last_result jsonb);
