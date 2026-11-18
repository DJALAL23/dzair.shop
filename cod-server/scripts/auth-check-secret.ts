#!/usr/bin/env -S npx tsx
/**
 * Proves a BETTER_AUTH_SECRET opens the store's signing key, before it is set
 * on cod-server. Sign-in moved from the dashboard to cod-server: the value
 * must be the one the dashboard had, or every member is signed out and the
 * stored key cannot be read. The secret is never printed.
 *
 *   npm run auth:check-secret                  # local database
 *   npm run auth:check-secret -- --remote      # the deployed database
 *
 * The value comes from BETTER_AUTH_SECRET when set, otherwise it is asked for
 * (hidden) or read from stdin. Exit 0: safe to set. Exit 1: not this store's.
 */
import { execSync } from "node:child_process";
import { createInterface } from "node:readline";
import { getCloudEnv } from "./cloud-env.mjs";
import { opensSigningKey, type StoredSigningKey } from "../src/auth/secret-check";

async function candidate(): Promise<string> {
  if (process.env.BETTER_AUTH_SECRET) return process.env.BETTER_AUTH_SECRET.trim();
  if (!process.stdin.isTTY) {
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    return text.trim();
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const mute = rl as unknown as { _writeToOutput: (s: string) => void };
  const write = mute._writeToOutput.bind(rl);
  mute._writeToOutput = (s) => (s.includes("BETTER_AUTH_SECRET") ? write(s) : undefined);
  const value = await new Promise<string>((resolve) => rl.question("BETTER_AUTH_SECRET (hidden): ", resolve));
  rl.close();
  process.stdout.write("\n");
  return value.trim();
}

function storedKeys(remote: boolean): StoredSigningKey[] {
  const { dbName } = getCloudEnv();
  const where = remote ? "--remote" : "--local --persist-to ../.wrangler-shared";
  const sql = "SELECT id, private_key, created_at, expires_at FROM jwkss";
  const out = execSync(`npx wrangler d1 execute ${dbName} ${where} --json --command "${sql}"`, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const rows = (JSON.parse(out) as Array<{ results: Array<Record<string, unknown>> }>)[0]?.results ?? [];
  return rows.map((row) => ({
    id: String(row.id),
    privateKey: String(row.private_key),
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at === null || row.expires_at === undefined ? null : Number(row.expires_at),
  }));
}

async function main(): Promise<void> {
  const remote = process.argv.includes("--remote");
  const secret = await candidate();
  if (!secret) {
    console.error("No value given: set BETTER_AUTH_SECRET or type it when asked.");
    process.exit(2);
  }
  const verdict = await opensSigningKey(secret, storedKeys(remote));
  const where = remote ? "the deployed database" : "the local database";
  if (verdict === "does-not-open") {
    console.error(`✗ This value does not open the signing key in ${where}. Do not set it on cod-server: find the value the dashboard has, or plan a reset (docs: self-hosting/upgrading).`);
    process.exit(1);
  }
  console.log(
    verdict === "opens"
      ? `✓ This value opens the signing key in ${where}: set it on cod-server (wrangler secret put BETTER_AUTH_SECRET).`
      : `✓ ${where} has no signing key yet: any new value is safe; the next sign-in makes one.`,
  );
}

main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exit(2);
});
