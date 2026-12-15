# docs/TECHNICAL_NOTES.md — IPL Mock Auction

> Implementation guidance for coding agents. Read before writing any code.
> Labels: ✅ Verified from official source · ⚠ Assumption requiring verification · 🔗 Reference link

---

## 1. Discord Embedded App SDK — Verified Facts

### Installation
```bash
npm install @discord/embedded-app-sdk
```
NPM package: `@discord/embedded-app-sdk`
✅ Source: https://www.npmjs.com/package/@discord/embedded-app-sdk

### Official Example Repository
**URL:** https://github.com/discord/embedded-app-sdk-examples

**Verified repository structure (as of 2026-10-14):**
```
embedded-app-sdk-examples/
├── discord-activity-starter/     ← USE THIS as our starter
│   ├── packages/
│   │   ├── client/               ← React + TypeScript + Vite frontend
│   │   │   ├── src/
│   │   │   ├── vite.config.ts
│   │   │   └── package.json
│   │   └── server/               ← Node.js / TypeScript server
│   │       ├── src/app.ts        ← Token exchange endpoint
│   │       └── package.json
│   └── package.json              ← pnpm workspace root
├── sdk-playground/               ← SDK command/event reference implementation
├── nested-messages/              ← Nested framework (game engine) example
├── pnpm-workspace.yaml
└── biome.json                    ← Linting config (biome, not ESLint)
```

**The `discord-activity-starter` is the recommended starting point** for a TypeScript React Activity.
✅ Source: https://docs.discord.com/developers/activities/overview#sample-projects

### Getting Started Repository (simpler, vanilla JS)
**URL:** https://github.com/discord/getting-started-activity
- `client/` — Vanilla JS + Vite
- `server/` — Node.js + Express
- This is used in the official tutorial but **is not TypeScript** — we prefer the `discord-activity-starter` for TypeScript.

---

## 2. SDK Initialization — Correct Pattern

### Step 1: Instantiate
```typescript
import { DiscordSDK } from "@discord/embedded-app-sdk";

// VITE_ prefix makes this available to browser code
const discordSdk = new DiscordSDK(import.meta.env.VITE_DISCORD_CLIENT_ID);
```

### Step 2: Wait for ready
```typescript
await discordSdk.ready();
// Do NOT proceed without this — SDK is not functional until ready resolves
```

### Step 3: Authorize (get OAuth2 code)
```typescript
const { code } = await discordSdk.commands.authorize({
  client_id: import.meta.env.VITE_DISCORD_CLIENT_ID,
  response_type: "code",
  state: "",
  prompt: "none",
  scope: ["identify", "guilds", "applications.commands"],
});
```

### Step 4: Exchange code for access_token (server-side)
```typescript
// Client calls OUR backend — never Discord directly with the secret
const response = await fetch("/api/token", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ code }),
});
const { access_token } = await response.json();
```

### Step 5: Authenticate
```typescript
const auth = await discordSdk.commands.authenticate({ access_token });
if (auth == null) throw new Error("Authenticate failed");
// auth.user.id is the verified Discord user ID
```

✅ Source: https://docs.discord.com/developers/activities/building-an-activity.md

---

## 3. Activity URL Mapping — Critical

Activities cannot directly serve content from `localhost`. During development:

1. Run frontend: `npm run dev` → http://localhost:5173
2. Run tunnel: `cloudflared tunnel --url http://localhost:5173`
3. Copy the generated URL (e.g., `https://funky-jogging-bunny.trycloudflare.com`)
4. In Discord Developer Portal → Your App → Activities → URL Mappings:
   - Prefix: `/`
   - Target: `funky-jogging-bunny.trycloudflare.com` (without https://)

✅ Source: https://docs.discord.com/developers/activities/building-an-activity.md (Step 4)

**Alternative tunnel tools:** ngrok, bore, or any reverse proxy. cloudflared is free.

**Vite proxy for /api:** To avoid CORS issues when the frontend calls our backend during dev, add a Vite proxy:
```typescript
// vite.config.ts
export default defineConfig({
  server: {
    proxy: {
      "/api": "http://localhost:8787", // Worker dev server port
    },
  },
});
```

---

## 4. Discord Developer Portal — Required Setup

1. Create an app at https://discord.com/developers/applications
2. OAuth2 → Add redirect URI: `https://127.0.0.1` (placeholder; SDK handles actual redirect)
3. OAuth2 → Copy **Client ID** (public) and **Client Secret** (private)
4. Activities → Settings → Enable Activities ✓
5. Activities → URL Mappings → Add mapping (see §3 above)
6. Installation → Enable both "Guild Install" and "User Install" contexts

**Environment variables required:**

| Variable | Location | Purpose |
|---|---|---|
| `VITE_DISCORD_CLIENT_ID` | `.env` (client-safe via Vite) | Passed to SDK constructor |
| `DISCORD_CLIENT_SECRET` | Worker secrets binding | OAuth2 token exchange (NEVER in client) |

✅ Source: https://docs.discord.com/developers/activities/building-an-activity.md

---

## 5. Cloudflare Workers + Durable Objects — Verified Limits

### Free Plan Limits (verified 2026-10-14)

| Resource | Free Limit | Notes |
|---|---|---|
| Worker requests | 100,000/day | HTTP + WebSocket upgrades |
| Worker CPU time | 10ms per request | |
| DO requests | 100,000/day | Each WebSocket message counts |
| DO compute | 13,000 GB-s/day | |
| DO storage backend | SQLite only | |
| KV reads | 100,000/day | |
| KV writes | 1,000/day | |

> **Cloudflare Durable Objects on Free Tier:** Durable Objects are fully available on Cloudflare's Free tier with 100,000 requests/day and SQLite storage. Free tier caps are hard limits (further requests fail until 00:00 UTC reset). The entire MVP architecture is strictly designed to operate within these free quotas with zero infrastructure spend. A paid plan ($5/month base) is only an optional upgrade if the game grows to thousands of concurrent daily users.

### Durable Object WebSocket Pattern

```typescript
// In Worker router
async function handleRoomJoin(request: Request, env: Env): Promise<Response> {
  const roomId = new URL(request.url).searchParams.get("roomId")!;
  const id = env.AUCTION_ROOM.idFromName(roomId);
  const stub = env.AUCTION_ROOM.get(id);
  return stub.fetch(request); // DO handles WebSocket upgrade
}

// In Durable Object
export class AuctionRoom implements DurableObject {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") === "websocket") {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server); // Uses WebSocket Hibernation API
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("Expected WebSocket", { status: 426 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    // Handle incoming messages from this connected client
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    // Handle disconnect
  }
}
```

> **Use `ctx.acceptWebSocket()` (Hibernation API), NOT `server.accept()`** — the Hibernation API allows the DO to sleep while WebSocket connections are maintained, reducing compute costs.

✅ Source: https://developers.cloudflare.com/durable-objects/

### DO Alarm for Auction Timer

The DO Alarm API is the correct way to implement server-side timers that survive hibernation:

```typescript
async function startBiddingTimer(seconds: number) {
  await this.ctx.storage.setAlarm(Date.now() + seconds * 1000);
}

async alarm() {
  // Called when the auction timer expires
  await this.resolveLot();
}
```

---

## 6. Cloudflare Wrangler — Local Development

### Installation
```bash
npm install -g wrangler
# or
npx wrangler
```

### wrangler.toml (example for our project)
```toml
name = "ipl-mock-auction"
main = "packages/server/src/index.ts"
compatibility_date = "2024-01-01"

[durable_objects]
bindings = [
  { name = "AUCTION_ROOM", class_name = "AuctionRoom" }
]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["AuctionRoom"]

[kv_namespaces]
[[kv_namespaces]]
binding = "SQUADS_KV"
id = "your-kv-namespace-id"

[vars]
DISCORD_CLIENT_ID = "your-client-id"

# Secrets (set via `wrangler secret put DISCORD_CLIENT_SECRET`)
# Never put secrets in wrangler.toml
```

### Running locally
```bash
# Frontend
cd packages/client && npm run dev

# Backend (Wrangler dev server)
cd packages/server && wrangler dev

# Tunnel (for Discord URL mapping)
cloudflared tunnel --url http://localhost:5173
```

---

## 7. Known Discord Activity Constraints

| Constraint | Impact | Mitigation |
|---|---|---|
| `localStorage` may be sandboxed or unavailable in some clients | Cannot use for game state | Use server state exclusively; OK to use for cosmetic preferences |
| Cookies may be blocked in the iframe | Cannot use cookie-based sessions | Use WebSocket session identity; access_token in memory |
| Content Security Policy (CSP) restrictions | External resources must be proxy-mapped | Use Discord proxy for external images/APIs |
| App only runs in Discord (not plain browser once SDK is added) | Development testing changes | Use Discord Developer Mode + cloudflared tunnel |
| Activity window has variable size | UI must be responsive | Design for 400px–1200px width |
| GDM channels require `dm_channels.read` scope | Extra approval needed for DM groups | Scope to guild channels only for MVP |
| Non-distributed Activities can only be used by developer team members | Limits testing audience | Create a Discord developer team for collaborators |

✅ Source: https://docs.discord.com/developers/activities/building-an-activity.md (Steps 3–5)

---

## 8. pnpm Workspace Setup

The `discord-activity-starter` uses pnpm workspaces. Our project should follow this pattern:

```yaml
# pnpm-workspace.yaml
packages:
  - "packages/*"
```

```
packages/
├── client/     # React + TypeScript + Vite
├── server/     # Cloudflare Worker + Durable Objects
└── shared/     # Shared TypeScript types (Client ↔ Server contracts)
```

The `shared` package is our addition — not in the starter. It provides typed WebSocket message schemas used by both client and server.

---

## 9. Player Pool Data

- Player data is static JSON embedded in the Worker bundle.
- Data source: IPL 2024 player pool (manual curation required — no free official API).
- Player IDs must be stable UUIDs or slugs (never array indices).
- The pool is read-only. Player attributes do not change during a game.
- Player pool JSON lives at `packages/server/src/data/players.json`.
- ⚠ **The actual player data must be manually created.** Budget approximately 100–150 IPL players for MVP.

---

## 10. Common Setup Problems

| Problem | Solution |
|---|---|
| "SDK is not ready" before `discordSdk.ready()` resolves | Always `await discordSdk.ready()` before any SDK call |
| App works in browser but not in Discord | Check URL mapping — Discord serves via its proxy, not your local URL |
| CORS errors calling `/api` | Add Vite proxy or configure Worker CORS headers |
| WebSocket upgrade fails | Ensure Worker returns `101` response; check DO WebSocket setup |
| `DISCORD_CLIENT_SECRET` exposed in logs | Check that the secret is a Worker secret binding, not a `[vars]` entry |
| DO not persisting after restart | Ensure SQLite storage is used (`ctx.storage.put/get`) not in-memory |
| Timer fires on wrong DO instance | Use `idFromName(roomId)` — consistent routing is critical |
| `authenticate` returns null | Check scopes; ensure `access_token` is valid and not expired |

---

## 11. Future Match Engine Notes

The cricket match simulation engine (Phase 5) should:
- Live in `packages/server/src/engine/matchEngine.ts`.
- Be fully deterministic given a seed: `simulate(seed, battingTactic, bowlingTactic, batter, bowler) → OverResult`.
- Use a seeded PRNG (e.g., `seedrandom` or a simple xorshift) — seed generated server-side per over.
- Never use `Math.random()` directly (not reproducible for debugging).
- Have its own Durable Object class `MatchRoom`, separate from `AuctionRoom`.
- Store match state independently from auction state.
- Tactics influence outcome via a weighted probability matrix — not purely random.

This file will be updated as implementation progresses.
