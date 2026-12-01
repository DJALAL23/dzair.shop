-- Sign-in moves to this server, and its rate limits move to this database:
-- every Worker instance counts in the same place, each count is one atomic
-- update, and a password reset is limited per address across the whole store
-- rather than per instance. One row per client address and sign-in path; rows
-- whose last request is older than the longest window are pruned every hour.
CREATE TABLE IF NOT EXISTS rateLimits (
  id           TEXT PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE,
  count        INTEGER NOT NULL,
  last_request INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS rate_limits_last_request_idx ON rateLimits(last_request);
