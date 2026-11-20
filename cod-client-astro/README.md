# cod-client-astro

The Wocart merchant dashboard, rebuilt with Astro 7 as a prerendered static
app. It holds no data and binds nothing: page serving is static, and the only
server surface forwards sign-in (`/api/auth/*`, `/mcp/oauth/login`) to
cod-server, where Better Auth runs. It deploys to Cloudflare or Vercel.

Read before contributing:

- `CONTEXT.md` — domain vocabulary (Shell / Island / Identity / API seam / Auth
  surface) and boundaries.
- `DESIGN.md` — the design system (tokens, shell layout, migration rules).

## Scripts

```sh
npm run dev            # astro dev on :4321
npm run build          # prerender → dist/ (+ the sign-in forwarder); DEPLOY_TARGET=vercel → .vercel/output
npm run typecheck      # astro check
npm test               # vitest (unit: gate logic)
npm run verify-shells  # fail if shells leak data or reference legacy domains
npm run seed:admin     # create/rotate the first admin (local D1)
npm run seed:admin:remote  # …on the remote D1 (print-only password/API key)
npm run smoke          # live auth/API gate suite (needs DASH_URL/API_URL/SMOKE_*)
npm run deploy         # build + wrangler deploy (Cloudflare)
npm run deploy -- --vercel  # build + vercel deploy --prebuilt (Vercel)
npm run test:auth-contract  # black-box sign-in contract against a running dashboard
```

Install/build always happens from the **repo root** (`npm ci` / `npm install`) —
single root lockfile.

## Get running locally

Prerequisites: repo root `npm ci` done, and cod-server set up first —
its migrations create the schema this dashboard authenticates against:

```sh
# 1. cod-server: migrate + seed demo data into the repo-shared local D1
cd ../cod-server
npm run db:setup:local

# 2. This package: copy config templates
cd ../cod-client-astro
cp wrangler.toml.example wrangler.toml   # PUBLIC_API_URL + COD_SERVER_URL
cp .env.example .env                     # build-time client env
cp .dev.vars.example .dev.vars           # AUTH_FORWARD_SECRET + local URLs

# 3. Create your admin (sign-up is disabled by design — admins are provisioned)
npm run seed:admin
#    → prints email + generated password + API key; save them

# 4. Run the servers (two terminals)
npm run dev              # dashboard → http://localhost:4321
cd ../cod-server && npm run dev   # API → http://localhost:8787
```

Local D1 state lives in `<repo-root>/.wrangler-shared`, written and read by
cod-server only; the dashboard forwards sign-in to it, so `AUTH_FORWARD_SECRET`
must be the same in both `.dev.vars` files. Sign in at
`http://localhost:4321/sign-in` with the seeded credentials.

## Environment contract

| Where | Variable | Purpose |
|---|---|---|
| `wrangler.toml [vars]` (build time, client) | `PUBLIC_API_URL` | backend origin used by `src/lib/api.ts` — production value (Vercel: the shell's value when deploying) |
| `.dev.vars` (build time, client) | `PUBLIC_API_URL` | the same value for local development |
| `wrangler.toml [vars]` / Vercel env (runtime) | `COD_SERVER_URL` | cod-server's origin, where sign-in is forwarded; a fixed target, never the request's host |
| `wrangler secret put` / Vercel env, sensitive (runtime) | `AUTH_FORWARD_SECRET` | signs each forwarded sign-in request; the same value as cod-server's |
| build environment | `DEPLOY_TARGET` | `cloudflare` (default) or `vercel` |

Sign-in's own settings (`BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`,
`AUTH_TRUSTED_ORIGINS`, `MCP_LOGIN_TICKET_SECRET`) belong to cod-server.

`PUBLIC_API_URL` is inlined into the browser bundle by `astro:env/client`, so
changing it needs a rebuild. It is deliberately **not** in `.env`: the Cloudflare
adapter pushes wrangler values and `.dev.vars` into `process.env`, and Astro
loads env with an empty prefix, so Vite's final `process.env` pass outranks the
`.env` files — `.dev.vars` > `wrangler.toml [vars]` > `process.env` > `.env`. A
value in `.env` is silently ignored. Because `.dev.vars` is also read during a
build, a bare `npm run build` on a developer machine bakes the local URL in;
`npm run deploy` parks `.dev.vars` for the build and refuses to upload a bundle
that still contains a loopback URL.

The dashboard binds no database and no KV namespace. See
`wrangler.toml.example` for the full template.

Client bundles must never contain secrets or the legacy dashboard domain —
`verify-shells.mjs` enforces both at build time.

## Architecture in one paragraph

Every page is a prerendered Shell that ships zero data. Its root island mounts
`RequireAuth`, which checks the session (silent spinner at most) and either
redirects to `/sign-in?next=…` or reveals the page inside
`DashboardChrome`. Data flows through the API seam (`src/lib/api.ts`) using a
short-lived JWT (`set-auth-jwt`) that `cod-server` verifies against the signing
keys in its own database — authorization therefore lives entirely in cod-server, where
it is tested (`cod-server/scripts/security/rbac.sh`).
