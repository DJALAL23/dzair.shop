// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { STORE_IDENTITY_KEY, initialsIcon, showStoreIdentity, storeIdentity, storeInitials } from "./store-identity";

const logo = { key: "logo.webp", url: "https://media.example/logo.webp", width: 256, height: 256 };

beforeEach(() => {
  localStorage.clear();
  document.head.innerHTML = '<title></title><link rel="icon" href="data:," />';
});

describe("the store's identity in the browser tab", () => {
  it("takes two initials from a Latin name and the first letter of any other", () => {
    expect(storeInitials("Bébé Doux")).toBe("BD");
    expect(storeInitials("maysa shop online")).toBe("MS");
    expect(storeInitials("دار أمينة")).toBe("د");
    expect(storeInitials("   ")).toBe("");
  });

  it("is the store's logo when it has one", () => {
    expect(storeIdentity({ name: "Maysa", logo })).toEqual({ name: "Maysa", icon: logo.url });
  });

  it("is the store's initials when it has no logo", () => {
    const { icon } = storeIdentity({ name: "Bébé Doux", logo: null });
    expect(icon.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(icon)).toContain(">BD</text>");
  });

  it("never lets a store's name break out of the icon's markup", () => {
    expect(decodeURIComponent(initialsIcon("<script> x"))).not.toContain("<script");
  });

  it("names the tab after the store, shows its icon, and remembers both for the next page", () => {
    showStoreIdentity({ name: "Maysa", logo });
    expect(document.title).toBe("Maysa");
    expect(document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.getAttribute("href")).toBe(logo.url);
    expect(JSON.parse(localStorage.getItem(STORE_IDENTITY_KEY) ?? "null")).toEqual({ name: "Maysa", icon: logo.url });
  });

  it("follows a new name or logo saved in Settings", async () => {
    showStoreIdentity({ name: "Maysa", logo: null });
    showStoreIdentity({ name: "Maysa Shop", logo });
    expect(document.title).toBe("Maysa Shop");
    expect(document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.getAttribute("href")).toBe(logo.url);
  });

  it("is never Wocart's or CodFlow's: the layout ships no fixed title and no fixed icon", () => {
    const layout = readFileSync(join(process.cwd(), "src/layouts/BaseLayout.astro"), "utf8");
    expect(layout).not.toMatch(/favicon\.ico/);
    expect(layout).not.toMatch(/title = "Wocart"/);
    expect(layout).toContain("store-identity");
  });
});
