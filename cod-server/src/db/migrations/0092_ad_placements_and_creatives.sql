-- Ads reporting: where Meta showed the ads, and which video, image, headline
-- or text it showed in each.
--
-- `marketing_daily_placements` is Meta's spend and results of one ad set on
-- one of its account's days, split by placement (`publisher_platform` and
-- `platform_position` as Meta names them: facebook / feed, instagram /
-- instagram_reels…).
--
-- `marketing_assets` is each video, image, headline and primary text Meta
-- showed in an ad: `asset_key` is `video:<video id>`, `image:<hash>`,
-- `title:<id>` or `body:<id>`. `marketing_daily_assets` is Meta's split of an
-- ad's day by those assets. Meta splits videos, images and headlines whole;
-- primary texts only in part.
--
-- Additive: three new tables, empty, and their indexes. One progress marker
-- is cleared so the next sync reads the last 28 days again, with the new
-- splits; every day already read is kept.
CREATE TABLE marketing_daily_placements (
  platform TEXT NOT NULL,
  adset_id TEXT NOT NULL,
  day TEXT NOT NULL,
  publisher_platform TEXT NOT NULL,
  platform_position TEXT NOT NULL,
  account_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  spend_micros INTEGER NOT NULL CHECK (spend_micros >= 0),
  impressions INTEGER NOT NULL CHECK (impressions >= 0),
  link_clicks INTEGER NOT NULL CHECK (link_clicks >= 0),
  purchases INTEGER NOT NULL CHECK (purchases >= 0),
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (platform, adset_id, day, publisher_platform, platform_position)
);

CREATE INDEX marketing_daily_placements_day ON marketing_daily_placements (platform, day);

CREATE TABLE marketing_assets (
  platform TEXT NOT NULL,
  account_id TEXT NOT NULL,
  asset_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'image', 'title', 'body')),
  name TEXT,
  text TEXT,
  thumbnail_url TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (platform, account_id, asset_key)
);

CREATE TABLE marketing_daily_assets (
  platform TEXT NOT NULL,
  ad_id TEXT NOT NULL,
  day TEXT NOT NULL,
  asset_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'image', 'title', 'body')),
  account_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  adset_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  spend_micros INTEGER NOT NULL CHECK (spend_micros >= 0),
  impressions INTEGER NOT NULL CHECK (impressions >= 0),
  link_clicks INTEGER NOT NULL CHECK (link_clicks >= 0),
  purchases INTEGER NOT NULL CHECK (purchases >= 0),
  video_3s_views INTEGER NOT NULL CHECK (video_3s_views >= 0),
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (platform, ad_id, day, asset_key)
);

CREATE INDEX marketing_daily_assets_day ON marketing_daily_assets (platform, day);

-- data-safety: marketing_accounts.regions_synced_on — a progress marker, cleared so the next sync reads the last 28 days again with placements and creatives; no day already read is removed.
UPDATE marketing_accounts SET regions_synced_on = NULL;
