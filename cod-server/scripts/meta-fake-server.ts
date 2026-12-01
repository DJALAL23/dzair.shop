/**
 * A local fake of Meta's Graph API, for developing ads reporting without a
 * live token: it answers with the real recorded answers in
 * cod-shared/marketing/meta/__fixtures__ (a USD sales account with video
 * ads, a DZD lead account), each account's days moved so its last recorded
 * day is yesterday.
 *
 *   npx tsx scripts/meta-fake-server.ts [--port 8799]
 *
 * Then set META_GRAPH_URL=http://127.0.0.1:8799 in cod-server/.dev.vars and
 * connect the token it prints in the dashboard. A deployed server ignores
 * META_GRAPH_URL unless it is a loopback address. Never point a store at it.
 */
import { createServer } from "node:http";
import { fakeGraph, FAKE_LAST_DAYS } from "../../cod-shared/marketing/meta/fake-graph";
import { addDays } from "../../cod-shared/time/store-day";

const port = Number(process.argv[process.argv.indexOf("--port") + 1]) || 8799;
const TOKEN = "EAAlocalFakeMetaTokenForDevelopmentOnly000";

const yesterday = addDays(new Date().toISOString().slice(0, 10), -1);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const shiftDays = Object.fromEntries(Object.entries(FAKE_LAST_DAYS).map(([account, last]) => [account, daysBetween(last, yesterday)]));
const fake = fakeGraph({ token: TOKEN, shiftDays, debug: { type: "SYSTEM_USER", expires_at: 0, data_access_expires_at: 0 } });

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks).toString("utf8");
  const answer = await fake.fetch(`https://graph.facebook.com${req.url}`, {
    method: req.method,
    headers: Object.fromEntries(Object.entries(req.headers).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
    body: req.method === "POST" ? body : undefined,
  });
  res.writeHead(answer.status, Object.fromEntries(answer.headers));
  res.end(await answer.text());
  console.log(`${req.method} ${req.url?.split("?")[0]} → ${answer.status}`);
}).listen(port, "127.0.0.1", () => {
  console.log(`Fake Meta Graph on http://127.0.0.1:${port}`);
  console.log(`Token to connect: ${TOKEN}`);
  console.log(`Days moved so the last recorded day is ${yesterday}:`, shiftDays);
});
