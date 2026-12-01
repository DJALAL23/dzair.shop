-- Ads reporting (marketing analytics, Meta first): the merchant's own
-- tokens, the ad accounts they follow, the campaigns, ad sets and ads, and
-- each ad's numbers per day, as Meta reports them.
--
-- Additive: six new tables, empty; six indexes. No existing row or column
-- is changed.
--
-- A connection holds one pasted token (several when the merchant's ad
-- accounts sit in several Business Managers); it is never returned by the
-- API. An ad account belongs to the connection it is read through; removing
-- the connection keeps the account and its history (connection_id becomes
-- null). Days are the ad account's own days (its time zone), as Meta
-- reports them. Money is in the account's currency, in whole micro-units
-- (Meta sends up to six decimals), so sums are exact; budgets as Meta gives
-- them, in the currency's minor unit. An account's resume_json is where a
-- sync cut short by its budget stopped, so the next run goes on from there.
-- A region row is Meta's region (the
-- 1984 map) and the wilaya it is, null when Meta could not place it.
-- No CHECK on a vocabulary (platform, level, status): they grow, and a CHECK
-- in SQLite changes only by rebuilding the table.
CREATE TABLE marketing_connections (
  id TEXT PRIMARY KEY NOT NULL,
  platform TEXT NOT NULL,
  label TEXT NOT NULL,
  access_token TEXT NOT NULL,
  subject_id TEXT,
  subject_name TEXT,
  token_type TEXT,
  scopes TEXT,
  expires_at TEXT,
  data_access_expires_at TEXT,
  status TEXT NOT NULL,
  error_kind TEXT,
  error_message TEXT,
  checked_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE marketing_accounts (
  platform TEXT NOT NULL,
  account_id TEXT NOT NULL,
  connection_id TEXT REFERENCES marketing_connections(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  currency TEXT NOT NULL,
  timezone_name TEXT NOT NULL,
  timezone_offset_hours REAL,
  account_status INTEGER,
  followed INTEGER NOT NULL DEFAULT 0 CHECK (followed IN (0, 1)),
  followed_at TEXT,
  backfill_from TEXT,
  backfilled_from TEXT,
  entities_synced_at TEXT,
  recent_synced_at TEXT,
  window_synced_on TEXT,
  regions_synced_on TEXT,
  retry_after TEXT,
  error_kind TEXT,
  error_message TEXT,
  error_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resume_json TEXT,
  PRIMARY KEY (platform, account_id)
);

CREATE INDEX marketing_accounts_connection ON marketing_accounts (connection_id);

CREATE TABLE marketing_objects (
  platform TEXT NOT NULL,
  object_id TEXT NOT NULL,
  level TEXT NOT NULL,
  account_id TEXT NOT NULL,
  campaign_id TEXT,
  adset_id TEXT,
  name TEXT NOT NULL,
  effective_status TEXT,
  configured_status TEXT,
  objective TEXT,
  optimization_goal TEXT,
  promoted_pixel_id TEXT,
  promoted_event TEXT,
  attribution_spec TEXT,
  daily_budget_minor INTEGER,
  lifetime_budget_minor INTEGER,
  created_time TEXT,
  updated_time TEXT,
  creative_id TEXT,
  creative_type TEXT,
  url_tags TEXT,
  link TEXT,
  carries_ad_id INTEGER CHECK (carries_ad_id IS NULL OR carries_ad_id IN (0, 1)),
  thumbnail_url TEXT,
  thumbnail_expires_at TEXT,
  video_id TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (platform, object_id)
);

CREATE INDEX marketing_objects_account ON marketing_objects (platform, account_id, level);

CREATE TABLE marketing_daily (
  platform TEXT NOT NULL,
  ad_id TEXT NOT NULL,
  day TEXT NOT NULL,
  account_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  adset_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  attribution_setting TEXT,
  spend_micros INTEGER NOT NULL CHECK (spend_micros >= 0),
  impressions INTEGER NOT NULL CHECK (impressions >= 0),
  reach INTEGER NOT NULL CHECK (reach >= 0),
  clicks INTEGER NOT NULL CHECK (clicks >= 0),
  link_clicks INTEGER NOT NULL CHECK (link_clicks >= 0),
  outbound_clicks INTEGER NOT NULL CHECK (outbound_clicks >= 0),
  landing_page_views INTEGER NOT NULL CHECK (landing_page_views >= 0),
  video_plays INTEGER NOT NULL CHECK (video_plays >= 0),
  video_3s_views INTEGER NOT NULL CHECK (video_3s_views >= 0),
  video_thruplays INTEGER NOT NULL CHECK (video_thruplays >= 0),
  video_p25 INTEGER NOT NULL CHECK (video_p25 >= 0),
  video_p50 INTEGER NOT NULL CHECK (video_p50 >= 0),
  video_p75 INTEGER NOT NULL CHECK (video_p75 >= 0),
  video_p95 INTEGER NOT NULL CHECK (video_p95 >= 0),
  video_p100 INTEGER NOT NULL CHECK (video_p100 >= 0),
  purchases INTEGER NOT NULL CHECK (purchases >= 0),
  purchase_value_micros INTEGER NOT NULL CHECK (purchase_value_micros >= 0),
  leads INTEGER NOT NULL CHECK (leads >= 0),
  checkouts INTEGER NOT NULL CHECK (checkouts >= 0),
  adds_to_cart INTEGER NOT NULL CHECK (adds_to_cart >= 0),
  content_views INTEGER NOT NULL CHECK (content_views >= 0),
  messaging_started INTEGER NOT NULL CHECK (messaging_started >= 0),
  windows_json TEXT,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (platform, ad_id, day)
);

CREATE INDEX marketing_daily_account_day ON marketing_daily (platform, account_id, day);

CREATE TABLE marketing_daily_regions (
  platform TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  day TEXT NOT NULL,
  region TEXT NOT NULL,
  account_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  wilaya_id INTEGER,
  spend_micros INTEGER NOT NULL CHECK (spend_micros >= 0),
  impressions INTEGER NOT NULL CHECK (impressions >= 0),
  link_clicks INTEGER NOT NULL CHECK (link_clicks >= 0),
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (platform, campaign_id, day, region)
);

CREATE INDEX marketing_daily_regions_account_day ON marketing_daily_regions (platform, account_id, day);

CREATE TABLE marketing_sync_runs (
  id TEXT PRIMARY KEY NOT NULL,
  platform TEXT NOT NULL,
  account_id TEXT,
  connection_id TEXT,
  cause TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT,
  steps TEXT,
  calls INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  max_usage_pct REAL,
  error_kind TEXT,
  error_message TEXT
);

CREATE INDEX marketing_sync_runs_account ON marketing_sync_runs (platform, account_id, started_at);

CREATE INDEX marketing_sync_runs_started ON marketing_sync_runs (started_at);
