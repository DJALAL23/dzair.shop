import { describe, expect, it } from "vitest";
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { mcpResourceMetadata } from "./resource-metadata";

const handler = { fetch: () => new Response("ok") };

function provider(workerSelfUrl: string) {
  return new OAuthProvider({
    apiRoute: "/mcp",
    apiHandler: handler,
    defaultHandler: handler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    resourceMetadata: mcpResourceMetadata(workerSelfUrl),
  });
}

describe("the MCP resource metadata", () => {
  it("names the API's own https origin as the issuer in production", () => {
    const metadata = mcpResourceMetadata("https://api.shop.dz/");
    expect(metadata.resource).toBe("https://api.shop.dz/mcp");
    expect(metadata.authorization_servers).toEqual(["https://api.shop.dz"]);
    expect(() => provider("https://api.shop.dz/")).not.toThrow();
    expect(mcpResourceMetadata("https://localhost:8787/").authorization_servers).toEqual(["https://localhost:8787"]);
  });

  it("lets a local server on http start, naming no issuer", () => {
    for (const url of ["http://localhost:8787/", "http://127.0.0.1:8787/", "http://[::1]:8787/"]) {
      expect(mcpResourceMetadata(url).authorization_servers, url).toBeUndefined();
      expect(() => provider(url), url).not.toThrow();
    }
    expect(mcpResourceMetadata("http://localhost:8787/").resource).toBe("http://localhost:8787/mcp");
  });

  it("keeps a deployed http address loud: it is a misconfiguration, not a local server", () => {
    expect(mcpResourceMetadata("http://api.shop.dz/").authorization_servers).toEqual(["http://api.shop.dz"]);
    expect(() => provider("http://api.shop.dz/")).toThrow(/HTTPS issuer/);
  });
});
