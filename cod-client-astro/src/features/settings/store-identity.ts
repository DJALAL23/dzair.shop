import type { StoreSummary } from "./store-summary";

export const STORE_IDENTITY_KEY = "store-identity";

export interface StoreIdentity {
  name: string;
  icon: string;
}

export function storeInitials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const latin = /^[A-Za-z]/.test(name.trim());
  return (latin ? words.slice(0, 2) : words.slice(0, 1)).map((word) => word.charAt(0).toUpperCase()).join("");
}

export function initialsIcon(name: string): string {
  const text = (storeInitials(name) || "·").replace(/[<>&"']/g, "");
  const size = text.length > 1 ? 30 : 36;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#6d28d9"/><text x="32" y="33" fill="#fff" font-family="system-ui,-apple-system,Segoe UI,Tahoma,sans-serif" font-size="${size}" font-weight="700" text-anchor="middle" dominant-baseline="central">${text}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function storeIdentity(store: Pick<StoreSummary, "name" | "logo">): StoreIdentity {
  return { name: store.name, icon: store.logo?.url ?? initialsIcon(store.name) };
}

export function showStoreIdentity(store: Pick<StoreSummary, "name" | "logo">): void {
  const identity = storeIdentity(store);
  try {
    localStorage.setItem(STORE_IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    /* storage unavailable */
  }
  if (typeof document === "undefined") return;
  document.title = identity.name;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link) link.href = identity.icon;
}
