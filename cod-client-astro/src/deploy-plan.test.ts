import { describe, expect, it } from "vitest";
import { TARGETS, apiUrlFor, isLoopbackUrl, loopbacksIn, targetFrom } from "../scripts/deploy-plan.mjs";

const TOML = '[vars]\nPUBLIC_API_URL = "https://api.shop.dz"\nCOD_SERVER_URL = "https://api.shop.dz"\n';

describe("what a dashboard deploy builds with", () => {
  it("deploys to Cloudflare unless --vercel is given", () => {
    expect(targetFrom(["node", "deploy.mjs"])).toBe("cloudflare");
    expect(targetFrom(["node", "deploy.mjs", "--force-local"])).toBe("cloudflare");
    expect(targetFrom(["node", "deploy.mjs", "--vercel"])).toBe("vercel");
  });

  it("reads the bundle each host serves", () => {
    expect(TARGETS.cloudflare.bundle).toBe("dist/client");
    expect(TARGETS.vercel.bundle).toBe(".vercel/output/static");
  });

  it("takes wrangler.toml on Cloudflare, whatever the shell says", () => {
    expect(apiUrlFor("cloudflare", { env: { PUBLIC_API_URL: "https://other.dz" }, toml: TOML })).toBe("https://api.shop.dz");
    expect(apiUrlFor("cloudflare", { env: { PUBLIC_API_URL: "https://other.dz" }, toml: undefined })).toBeUndefined();
  });

  it("takes the shell first on Vercel, then wrangler.toml", () => {
    expect(apiUrlFor("vercel", { env: { PUBLIC_API_URL: " https://other.dz " }, toml: TOML })).toBe("https://other.dz");
    expect(apiUrlFor("vercel", { env: { PUBLIC_API_URL: "  " }, toml: TOML })).toBe("https://api.shop.dz");
    expect(apiUrlFor("vercel", { env: {}, toml: undefined })).toBeUndefined();
  });

  it("ignores a commented-out value", () => {
    expect(apiUrlFor("cloudflare", { env: {}, toml: '# PUBLIC_API_URL = "https://old.dz"\n' })).toBeUndefined();
  });

  it("knows every address a deployed dashboard cannot reach", () => {
    for (const url of ["http://localhost:8787", "http://127.0.0.1", "http://0.0.0.0:1", "http://[::1]:8787", "http://api.localhost"]) {
      expect(isLoopbackUrl(url), url).toBe(true);
    }
    for (const url of ["https://api.shop.dz", "https://localhost.shop.dz", "not a url"]) {
      expect(isLoopbackUrl(url), url).toBe(false);
    }
  });

  it("finds a loopback address baked into the bundle", () => {
    expect(loopbacksIn('fetch("http://localhost:8787/api")+"http://127.0.0.1"')).toEqual(["http://localhost:8787", "http://127.0.0.1"]);
    expect(loopbacksIn('fetch("https://api.shop.dz/api")')).toEqual([]);
  });
});
