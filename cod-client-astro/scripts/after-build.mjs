#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withDetailRoutes } from "../detail-routes.mjs";

if ((process.env.DEPLOY_TARGET ?? "cloudflare") === "vercel") {
  const path = fileURLToPath(new URL("../.vercel/output/config.json", import.meta.url));
  if (!existsSync(path)) {
    console.error("after-build: a Vercel build left no .vercel/output/config.json.");
    process.exit(1);
  }
  writeFileSync(path, `${JSON.stringify(withDetailRoutes(JSON.parse(readFileSync(path, "utf8"))), null, 2)}\n`);
  console.log("after-build: detail addresses answered by the app shell on Vercel.");
}
