# docs/ARCHITECTURE.md — IPL Mock Auction

> Read `PROJECT_SPEC.md` before this file. This document describes **how** the system is built; the spec describes **what** it does.

---

## 1. System Overview

```mermaid
flowchart TD
    A["Discord Client (Desktop / Mobile / Web)"] -->|"iframe / Embedded App SDK"| B["Activity Frontend\n(React + TypeScript + Vite)"]
    B -->|"HTTPS REST"| C["Cloudflare Worker\n(HTTP Router / Token Exchange)"]
    B -->|"WebSocket"| D["Durable Object\n(Room / Auction Controller)"]
    C -->|"Token exchange only"| E["Discord OAuth2 API"]
    D -->|"Durable Object Storage"| F["DO SQLite Storage\n(Live Room State)"]
    D -->|"KV write-through"| G["Cloudflare KV\n(Permanent Squad Records)"]
    D --- H["Player Pool JSON\n(Static asset in Worker)"]
```

**Key principle:** The Durable Object is the single authoritative controller for each room. All game decisions (bid resolution, timer, player award) happen inside the DO. Clients are display surfaces only.

---

## 2. Frontend Architecture

### Technology
- **React 18** + **TypeScript** — component-based UI.
- **Vite** — build tool and local dev server.
- **@discord/embedded-app-sdk** — Discord RPC communication.

### Responsibilities
- Render all UI: lobby, auction, squad dashboard.
- Communicate with Discord client via SDK (identity, channel context).
- Authenticate the user by exchanging an OAuth2 code with our Worker's `/api/token` endpoint.
- Connect to the room's Durable Object via WebSocket.
- Render server-broadcast state — never compute authoritative game state client-side.
- Show loading, error, connection-lost, and reconnecting states.

### Structure (planned)
```
packages/client/src/
├── main.tsx               # SDK init, auth, root render
├── App.tsx                # Router: Lobby → Auction → Squad
├── discord/
│   └── sdk.ts             # DiscordSDK singleton + auth helpers
├── rooms/
│   ├── LobbyScreen.tsx
│   ├── AuctionScreen.tsx
│   └── SquadScreen.tsx
├── components/
│   ├── PlayerCard.tsx
│   ├── BidPanel.tsx
│   ├── Timer.tsx
│   ├── ParticipantList.tsx
│   └── FranchisePanel.tsx
├── ws/
│   └── roomClient.ts      # WebSocket connection + message dispatch
├── state/
│   └── roomStore.ts       # Zustand or useReducer store — READ ONLY from server
└── types/
    └── shared.ts          # Re-export from packages/shared
```

### Discord SDK Initialization Pattern

```typescript
import { DiscordSDK } from "@discord/embedded-app-sdk";

const discordSdk = new DiscordSDK(import.meta.env.VITE_DISCORD_CLIENT_ID);

// Always wait for ready before anything else
await discordSdk.ready();

// Authorize
const { code } = await discordSdk.commands.authorize({
  client_id: import.meta.env.VITE_DISCORD_CLIENT_ID,
  response_type: "code",
  state: "",
  prompt: "none",
  scope: ["identify", "guilds", "applications.commands"],
});

// Exchange code via our backend (never do this client-side)
const { access_token } = await fetch("/api/token", {
  method: "POST",
  body: JSON.stringify({ code }),
}).then(r => r.json());

// Authenticate with Discord client
const auth = await discordSdk.commands.authenticate({ access_token });
```

> **⚠ Warning:** Once the SDK is initialized, the app can only run inside Discord — not in a plain browser. This is expected and correct behavior.

---

## 3. Backend Architecture

### Technology
- **Cloudflare Workers** — HTTP routing, token exchange, WebSocket upgrade.
- **Durable Objects** — stateful, single-instance room controllers with WebSocket support.
- **Cloudflare KV** — permanent storage for completed squad records.
- **Static JSON** — player pool embedded in the Worker bundle.

### Worker (HTTP Router)

Handles:
- `POST /api/token` — Discord OAuth2 token exchange (uses `DISCORD_CLIENT_SECRET` which is a secret binding, never exposed to client).
- `GET /api/room/:roomId/join` → upgrades to WebSocket, routes to Durable Object.
- `POST /api/room/create` → creates a new Durable Object instance.
- `GET /api/squad/:franchiseId` → reads squad from KV (permanent record access).

### Durable Object — `AuctionRoom`

One DO instance per active room. It is the single source of truth.

**Responsibilities:**
- Manage WebSocket connections for all room participants.
- Enforce room capacity (≤ 10).
- Run the auction state machine (see §5).
- Validate all bids server-side.
- Maintain authoritative timer (server-side `setTimeout` or alarm API).
- Broadcast state updates to all connected clients.
- Write completed auction records to KV on auction completion.
- Handle reconnection: resend current full state snapshot on WebSocket open.

**Storage:**
- DO SQLite (via `this.ctx.storage`) for live room state (fast, transactional).
- Cloudflare KV for permanent squad records (persists after DO is evicted).

```
DO Storage Schema (SQLite):
  room_state: JSON blob { phase, config, players, franchises, currentLot, timer, transactions }
  participants: JSON blob [{ userId, discordTag, franchiseId, franchiseName, connected }]
```

---

## 4. Activity Launch and Authentication Flow

```mermaid
sequenceDiagram
    participant D as Discord Client
    participant F as Frontend (iframe)
    participant W as Cloudflare Worker
    participant O as Discord OAuth2

    D->>F: Launch Activity iframe
    F->>F: discordSdk.ready()
    F->>D: discordSdk.commands.authorize(scopes)
    D->>O: OAuth2 authorization
    O->>D: authorization code
    D->>F: returns { code }
    F->>W: POST /api/token { code }
    W->>O: Exchange code for access_token (with CLIENT_SECRET)
    O->>W: { access_token }
    W->>F: { access_token }
    F->>D: discordSdk.commands.authenticate({ access_token })
    D->>F: auth object (user identity confirmed)
    F->>F: Identity established — proceed to Lobby
```

**Security notes:**
- `DISCORD_CLIENT_SECRET` lives only in Cloudflare Worker secrets — never in frontend code.
- The `access_token` returned to the client is valid only within the Activity session scope.
- Discord user identity is confirmed by the SDK's `authenticate` command — never trust client-provided user IDs.

---

## 5. Room Lifecycle and State Machine

```mermaid
stateDiagram-v2
    [*] --> LOBBY: Room Created
    LOBBY --> LOBBY: Players join / leave / rename franchise
    LOBBY --> CONFIGURING: Creator opens config panel
    CONFIGURING --> LOBBY: Config saved
    LOBBY --> AUCTION: Creator starts (≥2 players)
    AUCTION --> BIDDING: Next player selected
    BIDDING --> BIDDING: Valid bid received
    BIDDING --> AWARDING: Timer expires (with bids)
    BIDDING --> UNSOLD: Timer expires (no bids)
    AWARDING --> BIDDING: Next player
    UNSOLD --> BIDDING: Next player
    BIDDING --> COMPLETED: Pool exhausted or stop condition
    COMPLETED --> SQUAD_VIEW: Squads saved to KV
    SQUAD_VIEW --> [*]: Session ends
```

### Auction State Machine Details

| State | Server Action | Client Action |
|---|---|---|
| `BIDDING` | Start countdown, accept bids | Show player card, bid button, timer |
| Bid received | Validate, update highest, reset countdown | Show new high bid, flash feedback |
| `AWARDING` | Award player, deduct purse, update squad | Animate award, show buyer |
| `UNSOLD` | Mark unsold, log | Show unsold banner |
| `COMPLETED` | Write squads to KV, broadcast results | Show auction summary |

---

## 6. WebSocket Event Protocol

All WebSocket messages use typed JSON envelopes:

### Client → Server

```typescript
type ClientMessage =
  | { type: "JOIN_ROOM"; roomId: string; franchiseName: string }
  | { type: "PLACE_BID"; amount: number; auctionLotId: string }
  | { type: "START_AUCTION" } // creator only
  | { type: "UPDATE_CONFIG"; config: Partial<AuctionConfig> } // creator only
  | { type: "HEARTBEAT" }
```

### Server → Client

```typescript
type ServerMessage =
  | { type: "ROOM_STATE_SNAPSHOT"; state: RoomState } // sent on join/reconnect
  | { type: "PARTICIPANT_UPDATE"; participants: Participant[] }
  | { type: "AUCTION_LOT_STARTED"; player: Player; basePrice: number; lotId: string }
  | { type: "BID_UPDATE"; highBid: number; highBidder: FranchiseId; timeRemaining: number }
  | { type: "BID_REJECTED"; reason: string } // sent only to the bidder
  | { type: "LOT_SOLD"; player: Player; buyer: FranchiseId; price: number }
  | { type: "LOT_UNSOLD"; player: Player }
  | { type: "AUCTION_COMPLETE"; results: AuctionResults }
  | { type: "ERROR"; code: string; message: string }
  | { type: "HEARTBEAT_ACK" }
```

### Reconnection Protocol

1. Client opens WebSocket with room ID and user identity.
2. Server sends `ROOM_STATE_SNAPSHOT` with the full current state.
3. Client discards any locally cached state and renders from snapshot.
4. If the auction is mid-lot, the client resumes showing the current state.

---

## 7. Storage and Persistence

### Storage Layers

| Layer | Technology | Purpose | Persistence |
|---|---|---|---|
| Live room state | DO SQLite | Active auction, bids, timer | Survives DO hibernation; lost if DO is deleted |
| Player pool | Static JSON in Worker | Read-only player catalogue | Permanent (in code) |
| Completed squads | Cloudflare KV | Permanent franchise records | Permanent |
| Match state | DO SQLite (future) | Active match per over | Survives hibernation |
| Match history | Cloudflare KV (future) | Saved match results | Permanent |

### KV Key Schema

```
squad:{franchiseId}           → FranchiseSquad JSON
auction:{auctionId}           → AuctionResult JSON
user:{discordUserId}:squads   → string[] of franchiseIds
```

### Data Separation

```typescript
// Static player pool (embedded in Worker)
interface Player { id: string; name: string; role: Role; ... }

// Live auction state (DO SQLite)
interface AuctionLot { player: Player; highBid: number; highBidder: FranchiseId | null; timer: number; phase: "BIDDING" | "AWARDING" | "UNSOLD" }

// Permanent records (KV)
interface FranchiseSquad { franchiseId: string; ownerId: string; auctionId: string; players: AcquiredPlayer[]; purseRemaining: number; playingXI: string[] | null; battingOrder: string[] | null; }
```

---

## 8. Security and Cheating Prevention

| Threat | Mitigation |
|---|---|
| Client submits false purse balance | Server maintains authoritative purse; client never sends purse |
| Client submits false bid amount | Server validates bid ≥ current high + increment |
| Client bids on behalf of another user | Server identifies bidder from WebSocket session, not message content |
| Client submits duplicate bid | DO processes bids serially; duplicate requests are idempotent |
| Client manipulates timer | All timers run server-side via DO alarm or setTimeout |
| Client claims to own a player | Ownership tracked server-side; validated on every bid |
| Client injects false Discord identity | Identity verified via SDK `authenticate` + backend verification |
| Room creator locks out others | Creator privileges are role-checked server-side; creators cannot award themselves players |
| Rapid-fire bid spamming | Rate limiting per WebSocket connection inside DO |
| Secret exposure | `DISCORD_CLIENT_SECRET` is a Worker secret binding, never in client code |

---

## 9. URL Mappings and Deployment

### Local Development

| Prefix | Target | Purpose |
|---|---|---|
| `/` | `localhost:5173` via cloudflared tunnel | Frontend |
| `/api` | `localhost:8787` (Worker dev server) | Backend |

### Production (future)

| Prefix | Target |
|---|---|
| `/` | Cloudflare Pages (or Worker static assets) |
| `/api` | Cloudflare Worker |

The Activity URL mapping in the Discord Developer Portal must point to the tunnel URL (dev) or the production Worker URL.

---

## 10. Hosting Limitations and Free-Tier Analysis

### Cloudflare Workers Free Plan

| Resource | Free Limit | Our Usage Estimate |
|---|---|---|
| Worker requests/day | 100,000 | Low — mostly WebSocket upgrades |
| Worker CPU time | 10ms per request | Adequate for routing |
| KV reads/day | 100,000 | Low — squad reads |
| KV writes/day | 1,000 | Low — squad saves |

### Cloudflare Durable Objects on Free Plan

> **Free Tier Limits & Behavior:** Durable Objects are fully available on the Workers Free tier. Daily limits are:
> - **Requests:** 100,000 requests/day (HTTP, RPC, WebSocket messages, alarms)
> - **Compute Duration:** 13,000 GB-seconds/day
> - **Storage Backend:** SQLite storage only
> - **Failure Behavior when Exceeded:** Daily limits on the Free plan are hard caps. When any daily limit is reached, subsequent operations fail with errors until the reset at 00:00 UTC.
> - **Architectural Safeguard:** The MVP is strictly designed around these free limits via WebSocket hibernation (`ctx.acceptWebSocket()`), server-side lot timers via DO Alarm API, and client-side cosmetic tick rendering (avoiding 1-second WebSocket broadcast spam).

| Resource | Free Tier Limit | Paid ($5/month base) |
|---|---|---|
| DO requests | 100,000/day | 1M/month included |
| Compute duration | 13,000 GB-s/day | 400,000 GB-s/month included |
| Storage backend | SQLite | SQLite |
| Over-limit behavior | Hard cap: fails until 00:00 UTC | Pay-as-you-go overage |

### Realistic Usage Estimate (MVP)

For a 10-player room, 100-player auction, ~20-second timer per lot:
- ~200 bid events per auction (generous)
- ~100 timer ticks (1/second if broadcasted — avoidable by client-side countdown)
- ~10 WebSocket connections maintained
- **Total per auction: ~400–500 DO requests**

For 10 simultaneous rooms: **~5,000 DO requests per concurrent session** — well within free limits.

> **Zero-Budget Guarantee:** The project runs on the Free tier throughout development and MVP testing. No paid upgrades will be made without explicit owner approval.

### Alternative: Fly.io Free Tier

If Cloudflare paid tier is not acceptable, Fly.io offers:
- 3 shared-CPU VMs free (always-on).
- Sufficient for a Node.js WebSocket server.
- Would replace Durable Objects with an in-memory room store + PostgreSQL.
- Increases architectural complexity and adds a database dependency.
- **Not the initial choice — documented as fallback.**

---

## 11. Error Handling and Reconnection

- Frontend detects WebSocket close and shows a "Reconnecting…" overlay.
- Frontend retries with exponential backoff (1s, 2s, 4s, max 30s).
- On reconnect, server sends full `ROOM_STATE_SNAPSHOT`.
- If an auction lot is in progress, the client resumes at the current state without rewinding.
- If the room's DO was evicted while mid-auction, the room state is recovered from DO SQLite (DO storage survives hibernation).
- Abandoned rooms (no WebSocket connections for 5+ minutes mid-auction) log an incomplete state and halt the auction timer to avoid silent progression.
