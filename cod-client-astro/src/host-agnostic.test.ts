/**
 * The dashboard runs on any host: its pages are static and its one server
 * route forwards sign-in to cod-server. Nothing in it may reach for a host's
 * own runtime, a database or a sign-in library on the server side.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = import.meta.dirname;
const FORBIDDEN: Array<[RegExp, string]> = [
  [/from\s+["']cloudflare:[^"']+["']/, "a Cloudflare-only module"],
  [/from\s+["']better-auth-cloudflare["']/, "better-auth-cloudflare"],
  [/from\s+["']drizzle-orm[^"']*["']/, "a database library"],
  [/from\s+["']better-auth["']/, "the Better Auth server"],
  [/from\s+["']better-auth\/(plugins|api|adapters)[^"']*["']/, "a Better Auth server module"],
  [/cod-shared\/db\//, "the store's database schema or client"],
  [/\bD1Database\b|\bKVNamespace\b|\bR2Bucket\b/, "a Cloudflare binding type"],
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx|astro|mjs)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("a dashboard for any host", () => {
  it("imports no host runtime, database or sign-in server", () => {
    const found: string[] = [];
    for (const file of sources(SRC)) {
      const text = readFileSync(file, "utf8");
      for (const [pattern, what] of FORBIDDEN) if (pattern.test(text)) found.push(`${relative(SRC, file)}: ${what}`);
    }
    expect(found).toEqual([]);
  });

  it("ships no image service in its server code, on any host", () => {
    const config = readFileSync(join(SRC, "..", "astro.config.mjs"), "utf8");
    expect(config).toMatch(/^\s*image:\s*\{\s*service:\s*passthroughImageService\(\)\s*\}/m);
    expect(config).not.toMatch(/sharpImageService/);
  });

  it("has exactly the three server routes it needs, and they hold no logic of their own", () => {
    const routes = sources(join(SRC, "pages")).filter((file) => /export const prerender = false/.test(readFileSync(file, "utf8")));
    expect(routes.map((file) => relative(join(SRC, "pages"), file)).sort()).toEqual(["api/auth/[...all].ts", "mcp/oauth/login.ts", "reset-password/[token].ts"]);
    for (const file of routes.filter((f) => !f.includes("reset-password"))) {
      expect(readFileSync(file, "utf8")).toMatch(/signInRoute/);
    }
  });
});
