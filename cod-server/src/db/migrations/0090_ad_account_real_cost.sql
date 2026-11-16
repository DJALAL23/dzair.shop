-- What an ad account's spend really costs the merchant, in dinars (Ads
-- reporting). A merchant who pays Meta with a card in euros or dollars bought
-- at their own price pays more for each unit of the account's currency than
-- Meta's own conversion says: Meta charged 1,000 DZD, the card was charged
-- 6.69 EUR, each euro cost 280 DA, so those 1,000 DZD cost 1,873.20 DA.
--
-- One row is one such top-up: what Meta charged, in the account's currency
-- (micro-units, like the spend it prices), and what that cost the merchant,
-- in dinar centimes. It holds from the account day `valid_from` until the
-- account's next row. An account without a row keeps the store's exchange
-- rate for its currency, and dinars at face value.
--
-- Additive: one new table, empty, and its unique index. No existing row or
-- column is changed.
CREATE TABLE marketing_account_rates (
  id TEXT PRIMARY KEY NOT NULL,
  platform TEXT NOT NULL,
  account_id TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  charged_micros INTEGER NOT NULL CHECK (charged_micros > 0),
  paid_centimes INTEGER NOT NULL CHECK (paid_centimes > 0),
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX marketing_account_rates_from ON marketing_account_rates (platform, account_id, valid_from);
