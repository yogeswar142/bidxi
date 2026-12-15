# docs/BUILD_PLAN.md — IPL Mock Auction

> Dependency-aware, phased implementation plan. Read `docs/ARCHITECTURE.md` and `docs/TECHNICAL_NOTES.md` before executing any phase.

---

## Phase 0 — Research, Planning, and Documentation ✅ IN PROGRESS

**Objective:** Understand the Discord Activity ecosystem, make architecture decisions, and produce persistent documentation before writing any application code.

**Deliverables:**
- [x] `PROJECT_SPEC.md`
- [x] `AGENTS.md`
- [x] `docs/ARCHITECTURE.md`
- [x] `docs/BUILD_PLAN.md` (this file)
- [x] `docs/TECHNICAL_NOTES.md`
- [x] `docs/DECISIONS.md`
- [x] `docs/DEVELOPMENT_LOG.md`

**Acceptance Criteria:**
- All documentation files created and internally consistent.
- Architecture is verified against current official Discord docs.
- Cloudflare free-tier limits are documented with a realistic usage estimate.
- Unresolved decisions are listed and flagged for user approval.
- No application code written yet.

**Risks:**
- Discord documentation may lag behind SDK changes.

**Completion Checklist:**
- [x] Workspace inspected (empty project).
- [x] Official Discord Activity documentation read.
- [x] `embedded-app-sdk-examples` repository structure inspected.
- [x] `discord-activity-starter` verified as the correct template.
- [x] Cloudflare DO limits verified.
- [x] All 7 documentation files created.
- [ ] User has approved unresolved decisions (see DEVELOPMENT_LOG.md §Decisions Awaiting Approval).

---

## Phase 1 — Discord Activity Foundation

**Objective:** A minimal Discord Activity that launches in Discord, authenticates a user, and displays a placeholder screen.

**Dependencies:** Phase 0 complete. Discord Developer Portal app created with client ID and client secret.

**Estimated Complexity:** Medium — setup is straightforward but tunnel and portal config must be correct.

### Tasks (in order)

1. **Initialize project from `discord-activity-starter`**
   - Clone or copy `discord-activity-starter` into this workspace.
   - Adapt package names to `ipl-mock-auction`.
   - Verify pnpm workspace structure: `packages/client`, `packages/server`, `packages/shared` (add shared).
   - Install dependencies: `pnpm install`.

2. **Configure environment variables**
   - Create `.env` from `example.env`.
   - Populate `VITE_DISCORD_CLIENT_ID` (from Discord Developer Portal OAuth2 page).
   - Configure `DISCORD_CLIENT_SECRET` as a Wrangler secret (NOT in `.env` or version control).
   - Add `.env` to `.gitignore`.

3. **Implement SDK initialization in client**
   - File: `packages/client/src/main.tsx`
   - Initialize `DiscordSDK` with client ID.
   - Implement `setupDiscordSdk()`: ready → authorize → token exchange → authenticate.
   - Show a loading indicator during SDK setup.
   - Show a clear error screen if SDK setup fails.

4. **Implement token exchange in server**
   - File: `packages/server/src/index.ts`
   - Worker route: `POST /api/token` — exchanges OAuth2 code for access_token.
   - Use `DISCORD_CLIENT_SECRET` from secret binding.
   - Return `{ access_token }` to client.
   - Add appropriate CORS headers for Activity origin.

5. **Create wrangler.toml**
   - Worker name, compatibility date.
   - Secret binding for `DISCORD_CLIENT_SECRET`.
   - DO binding for `AUCTION_ROOM` (placeholder — actual class in Phase 2).
   - KV namespace binding for `SQUADS_KV`.

6. **Create minimal Activity screen**
   - Display: "IPL Mock Auction" title.
   - Display authenticated Discord username and avatar.
   - Display the current channel name (using `discordSdk.commands.getChannel`).
   - No game functionality yet.

7. **Configure Discord Developer Portal**
   - Create app (if not done).
   - Add redirect URI: `https://127.0.0.1`.
   - Enable Activities.
   - Add URL mapping (tunnel URL → `/`).

8. **Verify Activity launches in Discord**
   - Run `npm run dev` in `packages/client`.
   - Run `wrangler dev` in `packages/server`.
   - Run `cloudflared tunnel --url http://localhost:5173`.
   - Launch Activity from Discord App Launcher.
   - Confirm: user identity displayed, no console errors.

9. **Document local development instructions**
   - Update `DEVELOPMENT_LOG.md` with exact commands.
   - Document the tunnel URL rotation issue (tunnel URL changes on restart — must re-update portal mapping).

### Expected Files After Phase 1
```
bidxi/
├── packages/
│   ├── client/
│   │   ├── src/
│   │   │   ├── main.tsx
│   │   │   ├── App.tsx
│   │   │   └── discord/sdk.ts
│   │   ├── index.html
│   │   ├── vite.config.ts
│   │   ├── tsconfig.json
│   │   └── package.json
│   ├── server/
│   │   ├── src/
│   │   │   └── index.ts       # Worker + POST /api/token
│   │   ├── wrangler.toml
│   │   ├── tsconfig.json
│   │   └── package.json
│   └── shared/
│       ├── src/
│       │   └── types.ts       # Shared TypeScript interfaces
│       └── package.json
├── pnpm-workspace.yaml
├── package.json
├── .env                       # NOT committed
├── .gitignore
├── AGENTS.md
├── PROJECT_SPEC.md
└── docs/
    ├── ARCHITECTURE.md
    ├── BUILD_PLAN.md
    ├── TECHNICAL_NOTES.md
    ├── DECISIONS.md
    └── DEVELOPMENT_LOG.md
```

### Test Requirements
- Build runs without TypeScript errors: `tsc --noEmit`.
- Activity launches in Discord without errors.
- Auth flow completes successfully.
- Token is not exposed in browser network tab (server-mediated).

### Acceptance Criteria
- [ ] `pnpm run build` succeeds in client and server.
- [ ] Activity is visible in Discord App Launcher.
- [ ] Activity shows the authenticated user's Discord username.
- [ ] No client secret or access token appears in client source code.
- [ ] SDK `ready()`, `authorize()`, `authenticate()` all resolve successfully.

### Risks
- Discord Developer Portal configuration mistakes are the most common failure point.
- Tunnel URL must match URL mapping exactly.

---

## Phase 2 — Lobby and Room Infrastructure

**Objective:** Multiple Discord users can create and join named rooms, see each other's presence, and set franchise names. Real-time sync via WebSocket.

**Dependencies:** Phase 1 complete and verified.

### Tasks (in order)

1. **Define shared types for lobby**
   - File: `packages/shared/src/types.ts`
   - `Participant`, `RoomState`, `AuctionConfig` (defaults only), `ClientMessage` (JOIN, HEARTBEAT), `ServerMessage` (ROOM_STATE_SNAPSHOT, PARTICIPANT_UPDATE, ERROR).

2. **Implement `AuctionRoom` Durable Object — lobby phase**
   - File: `packages/server/src/rooms/AuctionRoom.ts`
   - WebSocket Hibernation API: `ctx.acceptWebSocket()`.
   - Handle `JOIN_ROOM` message: validate room capacity, register participant, broadcast `PARTICIPANT_UPDATE`.
   - Handle `HEARTBEAT`: respond with `HEARTBEAT_ACK`.
   - Handle `webSocketClose`: mark participant as disconnected, broadcast update.
   - Handle reconnection: send `ROOM_STATE_SNAPSHOT` on WebSocket open if participant already exists.
   - Enforce max 10 participants.
   - Store room state in DO SQLite via `ctx.storage.put("state", JSON.stringify(state))`.

3. **Add Worker routes for room management**
   - `POST /api/room/create` → creates a new DO instance with a random room code, returns `{ roomId, roomCode }`.
   - `GET /api/room/join?roomCode=XXXX` → upgrades to WebSocket; resolves room code to DO id, routes to DO.

4. **Create lobby UI**
   - `LobbyScreen.tsx`: Create Room / Join Room buttons.
   - `ParticipantList.tsx`: Shows all connected participants with status indicators.
   - `FranchiseNameModal.tsx`: Input for choosing franchise name before joining.
   - Implement room code display for the creator, and room code input for joiners.
   - Show loading and error states.

5. **Implement WebSocket client**
   - File: `packages/client/src/ws/roomClient.ts`
   - Open WebSocket connection with room ID + user identity (via query params or first message).
   - Dispatch incoming server messages to state store.
   - Implement reconnection with exponential backoff.
   - Expose `send(message: ClientMessage)` function.

6. **Implement client-side room state store**
   - File: `packages/client/src/state/roomStore.ts`
   - Use `useReducer` or Zustand.
   - State is populated ONLY from server messages — no client-side game computation.

7. **Add room validation**
   - Server rejects joins if room is full (>10) or room code is invalid.
   - Server rejects joins if auction has already started.
   - Clear error messages returned to client.

8. **Test disconnect/reconnect**
   - Disconnect a client, verify others see status change within 5 seconds.
   - Reconnect, verify state is restored from `ROOM_STATE_SNAPSHOT`.

### Test Requirements
- Unit test: `AuctionRoom.handleJoin()` — valid join, duplicate join, full room rejection.
- Unit test: participant disconnect detection.
- Integration test: 2 clients join same room and receive consistent state.

### Acceptance Criteria
- [ ] 2–10 clients can join the same room.
- [ ] All clients see participant updates within 2 seconds.
- [ ] Invalid room codes return a clear error.
- [ ] Disconnect + reconnect restores player's slot and state.
- [ ] Room rejects join after auction starts.
- [ ] DO room state persists in SQLite (verified by restarting wrangler dev).

---

## Phase 3 — Automated Auction Engine

**Objective:** The full auction runs server-authoritatively. Multiple players bid in real-time. Server enforces all rules. Auction completes with a results screen.

**Dependencies:** Phase 2 complete and verified. Player pool data file created.

**Estimated Complexity:** High — most complex phase. Contains the game's core logic.

### Tasks (in order)

1. **Create player pool data**
   - File: `packages/server/src/data/players.json`
   - Minimum 60 players for MVP testing, 100 for production feel.
   - Each player: `id` (stable UUID/slug), `name`, `role`, `basePrice`, `battingRating`, `bowlingRating`, `fieldingRating`, `overseas`, `battingStyle`, `bowlingStyle`.
   - Validate: all IDs unique, all required fields present.

2. **Define auction types in shared**
   - `AuctionConfig`, `AuctionState`, `AuctionLot`, `AcquiredPlayer`, `FranchiseState`.
   - Extend `ClientMessage` with `PLACE_BID`, `START_AUCTION`, `UPDATE_CONFIG`.
   - Extend `ServerMessage` with `AUCTION_LOT_STARTED`, `BID_UPDATE`, `BID_REJECTED`, `LOT_SOLD`, `LOT_UNSOLD`, `AUCTION_COMPLETE`.

3. **Implement auction configuration**
   - `ConfigScreen.tsx` (creator only): adjust purse, timer, pool size, squad rules.
   - Server validates config on receipt of `UPDATE_CONFIG`.
   - Config is locked on `START_AUCTION`.

4. **Implement auction state machine in Durable Object**
   - States: `LOBBY` → `AUCTION_STARTING` → `BIDDING` → `AWARDING` / `UNSOLD` → `BIDDING` → `COMPLETED`.
   - `startAuction()`: shuffle player pool, begin first lot.
   - `startLot(player)`: set current lot, broadcast `AUCTION_LOT_STARTED`, set alarm.
   - `handleBid(ws, message)`: validate bid (see rules below), update state, broadcast `BID_UPDATE`, reset alarm.
   - `alarm()`: timer expired → resolve lot.
   - `resolveLot()`: award player or mark unsold, broadcast `LOT_SOLD`/`LOT_UNSOLD`, start next lot or complete.
   - `completeAuction()`: compile results, broadcast `AUCTION_COMPLETE`, trigger KV write (Phase 4).

5. **Implement bid validation (server-side only)**
   - Bid ≥ current highest bid + minimum increment.
   - Bidder's remaining purse ≥ bid amount.
   - Bidder doesn't already own this player.
   - Bidder has room in their squad (hasn't hit max squad size).
   - Bidder retains enough purse for mandatory remaining slots.
   - Bidder is not the current highest bidder (prevent self-bidding increment).
   - Use `ctx.storage.transaction()` for atomicity — prevents race conditions on simultaneous bids.

6. **Implement timer display on client**
   - Client shows countdown cosmetically (decrement locally each second).
   - On any `BID_UPDATE`, client resets its countdown to `timeRemaining` from server.
   - Authoritative timer runs in DO via alarm — client timer is display-only.

7. **Build auction UI**
   - `AuctionScreen.tsx`: current player card, current high bid, bidder, timer, all franchises' purse/squad count.
   - `PlayerCard.tsx`: name, role, ratings, base price, overseas badge.
   - `BidPanel.tsx`: bid amount input (pre-filled with next valid bid), Bid button. Disabled when invalid.
   - `BidFeedback.tsx`: flash success (bid accepted) or error (bid rejected with reason).
   - `AuctionSummary.tsx`: final screen showing all franchises' squads and spending.

8. **Write auction tests**
   - Unit: bid validation — valid bid, bid too low, insufficient purse, duplicate ownership, squad full.
   - Unit: purse deduction after award.
   - Unit: simultaneous bid ordering (only one wins per atomicity unit).
   - Unit: unsold player handling.
   - Unit: auction completion condition.

### Acceptance Criteria
- [ ] Multiple clients can participate in the same auction simultaneously.
- [ ] Invalid bids are rejected with a reason; valid bids are accepted.
- [ ] Each player can be sold to exactly one franchise (no duplicates).
- [ ] Purse is correctly deducted; no franchise goes negative.
- [ ] Simultaneous bids are handled deterministically (no double-award).
- [ ] Auction timer runs server-side; client countdown is cosmetic only.
- [ ] Auction completes and shows results screen.
- [ ] All unit tests pass.

---

## Phase 4 — Squad Persistence

**Objective:** Completed squads are saved to Cloudflare KV and retrievable after the room closes. Squad management UI is complete.

**Dependencies:** Phase 3 complete and verified. KV namespace created.

### Tasks (in order)

1. **Save squads to KV on auction completion**
   - Trigger: `AUCTION_COMPLETE` event in Durable Object.
   - For each franchise: write `squad:{franchiseId}` → `FranchiseSquad` JSON to KV.
   - Write `auction:{auctionId}` → `AuctionResult` JSON to KV.
   - Write `user:{discordUserId}:squads` → append franchiseId to list.
   - Handle KV write failures gracefully (log, retry once, then include in error state).

2. **Implement squad retrieval API**
   - Worker route: `GET /api/squad/:franchiseId` → reads from KV, returns squad JSON.
   - Worker route: `GET /api/user/:userId/squads` → returns list of franchise IDs for the user.
   - Validate that the requesting user owns the franchise (match Discord user ID from auth header).

3. **Build squad management UI**
   - `SquadScreen.tsx`: full squad roster view.
   - Franchise header: name, purse remaining, total spent, squad count.
   - Player list with role badges, ratings, purchase price.
   - Role filter tabs (All / Batters / Bowlers / All-Rounders / Wicket-Keepers).
   - Auction log panel: each purchase with price.
   - Unsold players list.

4. **Playing XI and batting order (pre-match prep)**
   - `PlayingXIPanel.tsx`: select 11 from squad.
   - `BattingOrderPanel.tsx`: drag-and-drop or up/down reorder.
   - Validate: exactly 11 players, ≤ 4 overseas, at least 1 WK.
   - Save updated playing XI to KV via `PUT /api/squad/:franchiseId/xi`.

5. **Verify persistence after session end**
   - Close Activity, reopen it, navigate to "My Squads" — squad should be loadable.
   - Test: restart `wrangler dev` and verify KV data still accessible.

6. **Handle edge cases**
   - Duplicate KV write (idempotent write — use `put` with `ifMatch` if needed).
   - KV unavailable — show user-friendly error, do not corrupt state.
   - User owns multiple franchises from different auctions — show list correctly.

### Acceptance Criteria
- [ ] Squad data is readable from KV immediately after auction completes.
- [ ] Squad persists after Discord session ends (tested by closing and reopening Activity).
- [ ] Squad ownership is correctly tied to Discord user ID.
- [ ] Playing XI selection is saveable and retrievable.
- [ ] KV write failures are handled gracefully with user feedback.
- [ ] `GET /api/squad/:franchiseId` returns correct data.

---

## Phase 5 — Tactical Cricket Match Engine

> ⚠ **Do not begin until Phases 1–4 are fully verified.** Design interfaces now but implement later.

**Objective:** Two franchise owners play a tactical over-by-over cricket match. Server simulates deliveries. Scores are deterministic and balanced. Results are saved.

**Dependencies:** Phase 4 complete. Both franchises have valid playing XIs.

### Interface Contracts (Design Now, Implement Later)

```typescript
// packages/shared/src/types.ts — add these for future use

type BattingTactic = "LOFT" | "SLOG" | "ROTATE" | "DEFEND";
type BowlingTactic = "ATTACKING" | "BALANCED" | "DEFENSIVE";

interface OverSimulationInput {
  battingTactic: BattingTactic;
  bowlingTactic: BowlingTactic;
  batter: Player;
  bowler: Player;
  seed: number; // server-generated per over
  overNumber: number;
  wicketsLost: number;
  runsScored: number;
}

interface DeliveryResult {
  runs: number;
  isWicket: boolean;
  wicketType?: "bowled" | "caught" | "lbw" | "run_out" | "stumped";
  isExtra: boolean;
  extraType?: "wide" | "no_ball" | "bye" | "leg_bye";
  isLegal: boolean; // determines if it counts toward 6-ball over
  commentary: string;
}

interface OverResult {
  deliveries: DeliveryResult[];
  runsInOver: number;
  wicketsInOver: number;
  totalRuns: number;
  totalWickets: number;
}
```

---

## Phase 6 — Match History and Tournaments

> Future. Design after Phase 5 is stable.

- Saved match results.
- Head-to-head custom matches.
- Tournament tables and scheduling.
- Playoff brackets.
- Possibly requires Cloudflare D1 for relational queries.

---

## Phase 7 — Polish, Deployment, and Release

**Objective:** Production-quality deployment, UI polish, security review, and documentation for public distribution.

### Tasks
- Full security review: input validation, rate limiting, secret management.
- Performance testing: multiple simultaneous rooms, 10 players per room.
- UI polish: cricket-themed design, animations, transitions.
- Discord Activity metadata: icons, description, preview images.
- Deployment: Cloudflare Pages (frontend) + Worker deploy.
- Custom domain (if required by Discord for public distribution).
- Stress test free-tier limits.
- Write public-facing README.
- Discord Activity approval/submission (required for public distribution to users outside the developer team).

---

## Implementation Order Summary

```
Phase 0 ✅ → Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5 → Phase 6 → Phase 7
(Docs)     (Discord   (Lobby)   (Auction) (Squads)  (Match)   (Tourney) (Release)
            Activity)
```

Each phase must pass its acceptance criteria before the next begins.

---

## Complexity Estimates

| Phase | Estimated Effort | Highest Risk |
|---|---|---|
| 0 | ½ day | None |
| 1 | 1–2 days | Discord Portal configuration |
| 2 | 2–3 days | WebSocket reconnection edge cases |
| 3 | 4–6 days | Bid atomicity, timer accuracy, UI complexity |
| 4 | 1–2 days | KV write reliability, session identity |
| 5 | 5–8 days | Match engine balance, simultaneous tactic reveal |
| 6 | 3–5 days | Tournament scheduling logic |
| 7 | 2–3 days | Production deployment config |
