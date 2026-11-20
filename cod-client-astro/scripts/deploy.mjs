#!/usr/bin/env node
/**
 * Build and deploy the dashboard, to Cloudflare or Vercel.
 *
 * `PUBLIC_API_URL` is a build-time client value: `astro:env/client` inlines it
 * into the browser bundle, so whatever is present when `astro build` runs is
 * what every shopper's browser will call forever after. Three files can supply
 * it, and the order is not the obvious one — the Cloudflare adapter pushes both
 * wrangler values and `.dev.vars` into `process.env`, and Astro reads env with
 * an empty prefix, so Vite's final `process.env` pass outranks the .env files:
 *
 *   .dev.vars  >  wrangler.toml [vars]  >  process.env  >  .env
 *
 * `.dev.vars` is local-development-only by Cloudflare's own definition, but it
 * is read during a build too. Building on a developer machine therefore baked
 * `http://localhost:8787` into production — the dashboard deployed fine and
 * then failed every API call. This script removes that trap: the dev overrides
 * are set aside for the build, and the built bundle is checked before anything
 * ships.
 *
 * Usage:
 *   npm run deploy                     # Cloudflare (wrangler deploy)
 *   npm run deploy -- --vercel         # Vercel (vercel deploy --prebuilt)
 *   npm run deploy -- --force-local    # deploy a loopback URL on purpose
 */

import { execSync } from "node:child_process";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getCloudEnv } from "../../cod-server/scripts/cloud-env.mjs";
import { TARGETS, apiUrlFor, isLoopbackUrl, loopbacksIn, targetFrom } from "./deploy-plan.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DEV_VARS = `${ROOT}.dev.vars`;
const DEV_VARS_PARKED = `${ROOT}.dev.vars.deploying`;
const WRANGLER_TOML = `${ROOT}wrangler.toml`;

const forceLocal = process.argv.includes("--force-local");
const target = targetFrom(process.argv);
const where = target === "vercel" ? "the shell's PUBLIC_API_URL or wrangler.toml [vars]" : "wrangler.toml [vars]";

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function inlinedLoopbacks() {
  const files = execSync(`find ${ROOT}${TARGETS[target].bundle} -name '*.js'`, { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  return new Set(files.flatMap((file) => loopbacksIn(readFileSync(file, "utf8"))));
}

const toml = existsSync(WRANGLER_TOML) ? readFileSync(WRANGLER_TOML, "utf8") : undefined;
const apiUrl = apiUrlFor(target, { env: process.env, toml });
if (!apiUrl) {
  stop(`Error: no PUBLIC_API_URL in ${where}.

That is the value the browser bundle is built with. ${
    target === "vercel"
      ? "Run:\n\n  PUBLIC_API_URL=https://api.yourdomain.com npm run deploy -- --vercel"
      : 'Add it:\n\n  [vars]\n  PUBLIC_API_URL = "https://api.yourdomain.com"'
  }`);
}

if (isLoopbackUrl(apiUrl) && !forceLocal) {
  stop(`Error: PUBLIC_API_URL is a local address (${apiUrl}), from ${where}.

A deployed dashboard cannot reach your machine, so every API call would fail.
Set the deployed cod-server origin, then deploy again. To deploy the local
value anyway (rarely what you want), add --force-local.`);
}

if (target === "vercel" && !existsSync(`${ROOT}.vercel/project.json`)) {
  stop(`Error: this folder is not linked to a Vercel project.

  npx vercel link

Then set COD_SERVER_URL and AUTH_FORWARD_SECRET on that project (see the
self-hosting deploy guide) and deploy again.`);
}

const { serverUrl } = getCloudEnv();
if (serverUrl && serverUrl !== apiUrl) {
  console.warn(`Warning: PUBLIC_API_URL (${apiUrl}) differs from COD_SERVER_URL in the repo-root .env (${serverUrl}).`);
}

const parked = existsSync(DEV_VARS);
if (parked) renameSync(DEV_VARS, DEV_VARS_PARKED);
try {
  console.log(`Building the dashboard for ${target} against ${apiUrl} ...`);
  execSync("npm run build", {
    stdio: "inherit",
    cwd: ROOT,
    env: { ...process.env, DEPLOY_TARGET: target, ...(target === "vercel" ? { PUBLIC_API_URL: apiUrl } : {}) },
  });
} finally {
  if (parked) renameSync(DEV_VARS_PARKED, DEV_VARS);
}

const loopbacks = inlinedLoopbacks();
if (loopbacks.size > 0 && !forceLocal) {
  stop(`Error: the built client bundle still contains ${[...loopbacks].join(", ")}.

Something re-introduced a local value at build time. Deployment stopped: the
bundle was NOT uploaded. Check for PUBLIC_API_URL in .dev.vars or .env.`);
}

execSync(target === "vercel" ? "npx vercel deploy --prebuilt --prod" : "npx wrangler deploy", { stdio: "inherit", cwd: ROOT });
