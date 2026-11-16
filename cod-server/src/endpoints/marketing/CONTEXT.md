# Ads Reporting Context

What the store's ads spent, read from the ad platform, set beside the orders
they brought, followed to their real outcome. Meta first; the tables carry a
`platform` for TikTok and Google later. Wocart only reads: it never changes a
campaign, a budget or an ad.

## Language

**Connection**:
One access token the merchant pasted (`/marketing/meta/connections`). It opens every ad account its Meta user or system user can see. Kept in D1, never returned by the API. `broken` once Meta refuses it; a new token or a check that answers makes it work again. A system user's token never expires; a person's does, and Meta says when (`debug_token`, asked by POST so the token never rides a URL).
_Avoid_: Integration, app, credentials

**Ad Account**:
An ad account a connection opened. **Followed** or not: only followed ones are synced and counted in the report; one no longer followed keeps its days, and the orders its ads brought leave the report with it.

### Real Cost
What one unit of an ad account's currency really costs the merchant in dinars, from one of its days on (`marketing_account_rates`): one top-up as the card statement shows it — Meta charged 1,000 DZD, the card was charged 6.69 EUR, each euro cost 280 DA, so 1 DZD of Meta spend costs 1.8732 DA. The report counts the account's spend at it; without one, USD and EUR take the store's exchange rate and dinars count at face value. Meta's own amount is kept beside it, never replaced. Its days are its own time zone's (**Account Day**), its money its own currency. It belongs to the connection it is read through and keeps its history when that connection is removed.
_Avoid_: Business, page

**Sync**:
Reading what is due for one followed account (`cod-shared/marketing/meta-sync.ts`): its campaigns, ad sets and ads every six hours; yesterday and today every run; the 28 days Meta keeps correcting once a day; spend by region once a day; older days back to the day the merchant asked, 30 at a time, never beyond the 37 months Meta keeps. A run cut short by its budget or Meta's limits records where it stopped (**Resume Point**) and the next run goes on from there. Numbers are written only when they changed.
_Avoid_: Import, fetch

**Meta Says**:
Meta's own count of results (purchases, leads, conversations) in its default attribution window, the number Ads Manager shows. Shown, never added to Wocart's counts. Other windows are kept apart in `windows_json`; they overlap and are never summed.
_Avoid_: Conversions, ROAS

**Tied Order**:
An order whose captured click names an ad (`order_attribution.ad_id`, from `utm_content={{ad.id}}`). Only tied orders count for an ad. An ad without the URL parameters can never have one.
_Avoid_: Attributed sale, conversion

**Ads Report**:
`GET /marketing/report` (finance:read): for the orders placed in a period (Algeria store days), each ad's spend in dinars beside its tied orders and what became of them. Campaigns and ad sets are sums of their ads. **Maturity** is the share of those orders whose story has ended; until it is high, the period's results keep improving.
_Avoid_: Dashboard, analytics

**Left After Ads**:
Cash collected on delivered orders, minus what the delivered units cost (frozen on the lines), minus delivery and return fees, minus ad spend. Store costs (rent, team pay) are not in it. Blank when part of the spend has no exchange rate.
_Avoid_: Profit, net, ROI

**Break-even per Order**:
The most an order of a product can cost in ads before the product loses money on it (`cod-shared/marketing/products.ts`), from the product's own orders placed in the period, all channels: share shipped × (delivery rate × margin per delivered − return rate × cost per return), the margin being the cash collected (the parcel's COD amount, as Left After Ads counts it) minus the kept units' cost and the delivery cost. A product's ad spend is that of the ads whose link opens its page or one of its landing pages; an order of several products shares its cash by the value kept and its delivery and return costs by line value. Blank until one of its parcels has ended.
_Avoid_: Target CPA, max CPA

**Delivery Cost of a Parcel**:
The carrier's price frozen on the shipment (`shipping_cost` when delivered, `return_fee` when returned), a driver's fee for a driver parcel; without a carrier price, the order's delivery fee (the shipping profile's price) as an **estimate**, labelled; free delivery is unknown and counted as such.

**Region**:
Meta's place for spend: the 48 wilayas of 1984 in English ("Algiers Province") or "Unknown". A wilaya created since counts in the one it was cut from, so Meta's spend in a region sits beside the orders from it.

## Rules

- Money is kept in integer micro-units of the account's currency; dinars come from the merchant's own rate on each day (Costs → Exchange rates), never a guess. Spend without a rate is named, in its own currency.
- Synced Meta spend is counted from Meta; the Costs page's "Ads" category is for spend Wocart cannot read. Never both for the same ads.
- The scheduled sync has a meter of its own (20 Meta calls an hour on the Free plan's 50 per invocation) and takes the longest-unsynced accounts first.
- A refused token breaks its connection and stops its accounts; a throttle or a passing trouble waits at least 15 minutes; Meta's answer for an account a token can no longer see (`#2`, transient) is told apart from a throttle on screen.
- `META_GRAPH_URL` points the server at a local fake (`scripts/meta-fake-server.ts`) and is ignored unless it is a loopback address.

## Boundaries

- Order outcomes, shipments and their money belong to Orders and Shipments; this context reads them, never writes them.
- Exchange rates belong to Finance (`exchange_rates`).
- The Conversions API (what Wocart sends to Meta) belongs to the Meta App and its consumer; this context only reads from Meta.
