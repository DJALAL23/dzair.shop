import { describe, expect, it } from "vitest";
import { placementOfBreakdown, placementOfClick } from "./placements";

describe("a placement in Meta's reports", () => {
  it.each([
    ["facebook", "feed", "facebook_feed"],
    ["facebook", "facebook_profile_feed", "facebook_feed"],
    ["facebook", "facebook_reels", "facebook_reels"],
    ["facebook", "facebook_reels_overlay", "facebook_reels"],
    ["facebook", "facebook_stories", "facebook_stories"],
    ["facebook", "marketplace", "facebook_elsewhere"],
    ["facebook", "instream_video", "facebook_elsewhere"],
    ["facebook", "video_feeds", "facebook_elsewhere"],
    ["facebook", "search", "facebook_elsewhere"],
    ["facebook", "right_hand_column", "facebook_elsewhere"],
    ["instagram", "feed", "instagram_feed"],
    ["instagram", "stream", "instagram_feed"],
    ["instagram", "instagram_reels", "instagram_reels"],
    ["instagram", "instagram_stories", "instagram_stories"],
    ["instagram", "instagram_explore", "instagram_elsewhere"],
    ["instagram", "instagram_explore_grid_home", "instagram_elsewhere"],
    ["audience_network", "an_classic", "audience_network"],
    ["audience_network", "rewarded_video", "audience_network"],
    ["messenger", "messenger_inbox", "messenger"],
    ["threads", "threads_feed", "threads"],
    ["whatsapp", "status", "whatsapp"],
    ["oculus", "feed", "other"],
  ])("%s / %s is %s", (platform, position, expected) => {
    expect(placementOfBreakdown(platform, position)).toBe(expected);
  });
});

describe("a placement an ad link carried", () => {
  it.each([
    ["Facebook_Mobile_Feed", null, "facebook_feed"],
    ["Facebook_Desktop_Feed", null, "facebook_feed"],
    ["Facebook_Mobile_Reels", null, "facebook_reels"],
    ["Facebook_Stories", null, "facebook_stories"],
    ["Facebook_Marketplace", null, "facebook_elsewhere"],
    ["Facebook_Instream_Video", null, "facebook_elsewhere"],
    ["Instagram_Feed", "ig", "instagram_feed"],
    ["Instagram_Reels", "ig", "instagram_reels"],
    ["Instagram_Stories", "ig", "instagram_stories"],
    ["Instagram_Explore", "ig", "instagram_elsewhere"],
    ["Messenger_Inbox", "msg", "messenger"],
    ["Audience_Network_Classic", "an", "audience_network"],
    ["Threads_Feed", null, "threads"],
    ["Mobile_Feed", "fb", "facebook_feed"],
    ["Something_New", null, "other"],
  ])("%s (from %s) is %s", (placement, siteSource, expected) => {
    expect(placementOfClick(placement, siteSource)).toBe(expected);
  });

  it("is not known when the click named no placement", () => {
    expect(placementOfClick(null, "fb")).toBeNull();
    expect(placementOfClick("  ", null)).toBeNull();
  });
});
