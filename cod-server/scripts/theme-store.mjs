#!/usr/bin/env node
/**
 * A local store to build a theme against: its own database and media in one
 * folder, its own port and its own keys. It never touches ../.wrangler-shared.
 *
 *   node scripts/theme-store.mjs setup --state <dir> [--port <n>] [--store-id <id>]
 *   node scripts/theme-store.mjs start --state <dir>
 *
 * setup creates wrangler.toml from its template when it is missing, applies
 * every migration, seeds the store (menus, collections, legal pages, shipping)
 * and an admin, and writes <dir>/store.json: the API's address, the
 * storefront key, and the admin's email, password and merchant API key.
 * Running it again applies new migrations and keeps the keys.
 *
 * start serves the API on the port setup chose, with the store's media in its
 * own folder (MEDIA_HOST r2, served by this server), whatever .dev.vars says.
 *
 * Plain Node, no shell: paths with spaces work on Windows, macOS and Linux.
 */

import { spawnSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getCloudEnv } from "./cloud-env.mjs";

const SERVER_DIR = fileURLToPath(new URL("../", import.meta.url));
const REPO_DIR = resolve(SERVER_DIR, "..");
const CONFIG = join(SERVER_DIR, "wrangler.toml");
const TEMPLATE = join(SERVER_DIR, "wrangler.toml.example");
const STORE_FILE = "store.json";

function fail(message) {
  console.error(`\ntheme-store: ${message}\n`);
  process.exit(1);
}

function option(args, name) {
  const at = args.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
  if (at === -1) return undefined;
  const arg = args[at];
  return arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : args[at + 1];
}

function binary(packageName, relative) {
  const path = join(REPO_DIR, "node_modules", packageName, relative);
  if (!existsSync(path)) fail(`${packageName} is not installed. Run, in ${REPO_DIR}:\n  npm ci --workspace cod-shared --workspace cod-server --include-workspace-root`);
  return path;
}

function node(args, { env = {}, log } = {}) {
  const output = log ? openSync(log, "a") : "inherit";
  const result = spawnSync(process.execPath, args, {
    cwd: SERVER_DIR,
    env: { ...process.env, ...env },
    stdio: ["ignore", output, output],
  });
  if (log) closeSync(output);
  if (result.status !== 0) {
    if (log) process.stderr.write(`${readFileSync(log, "utf8").split("\n").slice(-30).join("\n")}\n`);
    fail(`failed: node ${args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(" ")}${log ? `\nFull output: ${log}` : ""}`);
  }
}

function answers(port, host) {
  return new Promise((done) => {
    const socket = connect({ port, host });
    socket.setTimeout(500);
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      done(false);
    });
    socket.once("error", () => done(false));
  });
}

function canListen(port, host) {
  return new Promise((done) => {
    const server = createServer();
    server.once("error", (error) => done(error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT"));
    server.listen(port, host, () => server.close(() => done(true)));
  });
}

async function freePort(port) {
  if ((await answers(port, "127.0.0.1")) || (await answers(port, "::1"))) return false;
  return (await canListen(port, "127.0.0.1")) && (await canListen(port, "::1"));
}

async function firstFreePort(from) {
  for (let port = from; port < from + 100; port += 1) if (await freePort(port)) return port;
  fail(`no free port between ${from} and ${from + 99}.`);
}

function readStore(state) {
  const file = join(state, STORE_FILE);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

async function setup(args) {
  const stateArg = option(args, "state");
  if (!stateArg) fail("--state <dir> is required: the folder that holds this store's database and media.");
  const state = resolve(process.cwd(), stateArg);
  if (resolve(state) === resolve(REPO_DIR, ".wrangler-shared")) fail("--state must not be .wrangler-shared: give the theme's store its own folder.");
  mkdirSync(state, { recursive: true });

  if (!existsSync(CONFIG)) {
    copyFileSync(TEMPLATE, CONFIG);
    console.log("theme-store: created cod-server/wrangler.toml from wrangler.toml.example (local values only).");
  }

  const previous = readStore(state);
  const wrangler = binary("wrangler", join("bin", "wrangler.js"));
  const tsx = binary("tsx", join("dist", "cli.mjs"));
  const { dbName } = getCloudEnv();
  const storeId = previous?.storeId ?? option(args, "store-id") ?? "store-theme-local";
  const storeApiKey = previous?.storeApiKey ?? `cod_${randomBytes(16).toString("hex")}`;
  const portArg = option(args, "port");
  const port = portArg ? Number(portArg) : previous?.port ?? (await firstFreePort(8787));
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`--port must be a port number, not "${portArg}".`);

  const log = join(state, "setup.log");
  writeFileSync(log, "");
  console.log(`theme-store: migrating the database in ${state}`);
  node([wrangler, "d1", "migrations", "apply", dbName, "--local", "--persist-to", state], { log });

  console.log("theme-store: seeding the store");
  node([tsx, join("scripts", "seed-store.ts"), `--store-id=${storeId}`, `--persist-to=${state}`], {
    env: { STORE_API_KEY: storeApiKey },
    log,
  });

  let admin = previous?.admin;
  if (!admin) {
    console.log("theme-store: creating the admin");
    const { seedAdmin } = await import("../../cod-client-astro/scripts/seed-admin.mjs");
    const seeded = await seedAdmin({ email: "admin@theme.local", name: "Theme developer", persistTo: state, quiet: true });
    admin = { email: seeded.email, password: seeded.password, apiKey: seeded.apiKey };
  }

  const store = {
    apiUrl: `http://localhost:${port}`,
    port,
    storeId,
    storeApiKey,
    admin,
    state,
    platform: REPO_DIR,
  };
  writeFileSync(join(state, STORE_FILE), `${JSON.stringify(store, null, 2)}\n`);
  console.log(`theme-store: ready. Start it with: node scripts/theme-store.mjs start --state "${state}"`);
}

function start(args) {
  const stateArg = option(args, "state");
  if (!stateArg) fail("--state <dir> is required.");
  const state = resolve(process.cwd(), stateArg);
  const store = readStore(state);
  if (!store) fail(`${join(state, STORE_FILE)} is missing: run setup first.`);
  const wrangler = binary("wrangler", join("bin", "wrangler.js"));
  const origin = `http://localhost:${store.port}`;
  const child = spawn(
    process.execPath,
    [
      wrangler, "dev",
      "--port", String(store.port),
      "--persist-to", state,
      "--var", "MEDIA_HOST:r2",
      "--var", "MEDIA_DELIVERY:direct",
      "--var", `MEDIA_ORIGIN:${origin}/media`,
      "--var", `WORKER_URL:${origin}`,
      "--var", `WORKER_SELF_URL:${origin}/`,
    ],
    { cwd: SERVER_DIR, stdio: "inherit" },
  );
  const stop = () => child.kill("SIGTERM");
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  child.on("exit", (code) => process.exit(code ?? 0));
}

const [command, ...rest] = process.argv.slice(2);
if (command === "setup") await setup(rest);
else if (command === "start") start(rest);
else fail("usage: node scripts/theme-store.mjs setup --state <dir> [--port <n>] | start --state <dir>");
