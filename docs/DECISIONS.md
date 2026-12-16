# docs/DECISIONS.md — Architecture Decision Records

> This file is the log of significant architectural decisions. **Do not reverse any decision here without explicit approval from the project owner.** New decisions are appended at the bottom.

---

---

## ADR-001: Discord Activity as Primary Delivery Mechanism

**Decision:** Build as a Discord Activity (embedded iframe) rather than a standalone website.

**Context:** The project brief specifies a multiplayer game for Discord friend groups. Discord Activities provide native multiplayer context (voice channel, user identity, presence), which is more immersive than a shared website link.

**Alternatives Considered:**
- Standalone website with share link: works everywhere but loses Discord integration.
- Discord bot with commands: cannot render a rich real-time UI; text-only interaction.

**Reason for Selection:** Native Discord integration is a core product requirement. The Embedded App SDK provides user identity, channel context, and launch from the App Launcher without any external account system.

**Consequences:** App only runs inside Discord after SDK initialization. Development requires a tunnel tool. Requires Discord Developer Portal setup and Activity approval for public distribution.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-002: Cloudflare Workers + Durable Objects for Backend

**Decision:** Use Cloudflare Workers for HTTP routing and Durable Objects for stateful room controllers.

**Context:** The project requires a stateful, single-authoritative-instance per room. Durable Objects are purpose-built for this. Cloudflare has a free tier, and the deployment model (no always-on server to manage) suits the ₹0/month target.

**Alternatives Considered:**
- Node.js on Fly.io free tier: requires PostgreSQL for persistence, WebSocket server management, more ops complexity.
- Firebase Realtime Database: vendor lock-in, no server-side game logic without Cloud Functions (paid).
- Supabase: primarily a Postgres wrapper, not ideal for real-time multiplayer game state.
- Partykit: purpose-built for multiplayer Durable Objects but adds a layer of abstraction and dependency.

**Reason for Selection:** Durable Objects provide the room-per-instance model natively with WebSocket hibernation support, SQLite storage, and alarm API (for timers). Free tier is adequate for development; paid tier ($5/month) acceptable if project grows.

**Consequences:**
- Durable Objects **are available on the Free tier** with daily limits: **100,000 requests/day**, **13,000 GB-seconds/day compute**, and SQLite storage backend.
- **Limit Exceeded Behavior:** On the Free tier, these daily quotas are hard caps. If any quota is exceeded, subsequent Durable Object invocations fail with errors until the reset at 00:00 UTC.
- The entire MVP architecture is strictly designed to operate within these free quotas with ₹0/month budget. Paid plans ($5/month base) are not to be enabled without explicit user approval.
- Local development uses `wrangler dev` which simulates Durable Objects locally without consuming Cloudflare account quotas.

**Status:** APPROVED. Free tier confirmed adequate for MVP. Paid plan to be considered only if usage significantly exceeds free-tier daily caps.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-003: React + TypeScript + Vite Frontend Stack

**Decision:** Use React 18, TypeScript, and Vite for the frontend.

**Context:** The official Discord Activity starter (`discord-activity-starter`) uses this exact stack. It is well-supported by the Embedded App SDK team, and the examples are in TypeScript.

**Alternatives Considered:**
- Vue 3 + Vite: Discord has examples but less starter support.
- Svelte: No official Discord examples at time of decision.
- Vanilla TypeScript: More work for complex reactive UI.

**Reason for Selection:** Best alignment with official SDK starter, strong TypeScript ecosystem, team familiarity expected.

**Consequences:** Adds React as a runtime dependency. Component-based architecture suits complex auction UI.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-004: pnpm Workspace Monorepo Structure

**Decision:** Use pnpm workspaces with packages: `client`, `server`, `shared`.

**Context:** The official Discord starter uses pnpm workspaces. A `shared` package for typed message schemas prevents drift between client and server message formats.

**Alternatives Considered:**
- Separate repos for client and server: more complex CI, harder to share types.
- npm workspaces: works but pnpm is used by the official examples.
- Turborepo: additional complexity not needed at MVP scale.

**Reason for Selection:** Follows official starter pattern. `shared` package is our addition for type safety.

**Consequences:** All developers need pnpm installed. Wrangler must be run from `packages/server`.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-005: Server-Authoritative Game State (Non-Negotiable)

**Decision:** The Durable Object is the single source of truth for all auction state. Clients are display surfaces only. No game decision is made client-side.

**Context:** This is a multiplayer competitive game involving real-time bids. Any client-side trust opens cheating vectors.

**Alternatives Considered:**
- Optimistic client-side updates: faster UX but opens bid manipulation.
- Hybrid trust: complex to reason about; partial trust is hard to secure.

**Reason for Selection:** Only a server-authoritative model prevents cheating in a competitive auction.

**Consequences:**
- Clients send intentions (`PLACE_BID`), never state changes (`PURSE_UPDATED`).
- All validation (purse, squad count, overseas limit, bid amount) runs on DO.
- Timers run on DO via Alarm API; clients display timer from server ticks.
- Disconnected clients can rejoin and receive full authoritative snapshot.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-006: Canonical IPL Player Dataset as JSON with Build-Time Generator

**Decision:** Maintain the 150-player IPL dataset as a version-controlled JSON file generated from a curated CSV via an import script.

**Context:** Need a stable, deterministic set of ~150-200 players with stats, ratings, base prices, roles, and overseas flags. Storing in DO SQLite on every room create is wasteful. Generating at build time means zero runtime cost.

**Alternatives Considered:**
- Fetch from external cricket API at runtime: adds latency, external dependency, API cost, potential rate limits.
- SQLite database seeded on DO startup: adds startup latency to every room creation.
- Static JSON: zero runtime cost, fully testable, version-controlled.

**Reason for Selection:** Static JSON in `packages/shared` is loaded into DO memory once per room, zero network calls, fully deterministic.

**Consequences:** Player stats updates require running the import script and committing the output. No live mid-season stat updates without redeployment. Acceptable for MVP.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-007: Cloudflare Free-Tier Development via Wrangler Tunnel

**Decision:** Use `cloudflared` (Cloudflare Tunnel) or `ngrok` for exposing the local Vite server to Discord during development.

**Context:** Discord Activities run inside Discord's client via an iframe. The iframe URL must use HTTPS and be registered in the Discord Developer Portal. Localhost is not directly accessible without a tunnel.

**Alternatives Considered:**
- Deploy to Cloudflare on every change: too slow for frontend development.
- ngrok: good, but free tier has session limits and URL changes on restart.
- Cloudflare Tunnel (`cloudflared`): persistent URL with named tunnel, no session limits, aligns with Cloudflare stack.

**Reason for Selection:** `cloudflared` quick tunnels provide free HTTPS URLs without session time limits, directly mapping to Discord Developer Portal URL mappings.

**Consequences:** Developer must install `cloudflared` CLI. Start script must include tunnel startup or document it clearly.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-008: Cloudflare D1 + SQLite for Persistence Beyond Memory

**Decision:** Use Durable Object SQLite storage for room-level persistence during active auctions; use Cloudflare D1 (serverless SQL) for cross-room historical records, leaderboards, and user profiles.

**Context:** Durable Object state lives for the room's lifetime. Once an auction ends and all players leave, DO storage can be cleared or hibernated. Historical records (past auction results, user career stats) need a global database.

**Alternatives Considered:**
- DO storage only: hard to query across rooms (e.g., "list all past auctions for user X").
- External Postgres (Supabase/Neon): violates ₹0/month budget goal if usage grows beyond free tier.
- D1: built into Cloudflare Workers ecosystem, 5M reads/day on free tier, relational SQL.

**Reason for Selection:** D1 has zero extra cost on Cloudflare Free tier, native bindings in `wrangler.toml`, zero credential management (bound directly to Worker).

**Consequences:** D1 schema migrations managed via Wrangler. Not needed for Phase 1 MVP; planned for Phase 3.

**Date:** 2026-10-14 (Phase 0)

---

## ADR-009: Hybrid Development Server for Frictionless Local Execution

**Decision:** Create a lightweight Node/Express development server (`packages/server/src/dev-server.ts`) that runs alongside Vite and provides both:
1. Discord OAuth2 token exchange endpoint (`/api/token`).
2. An in-memory, zero-dependency RoomManager and WebSocket server (`/api/ws`) matching the Durable Object protocol.

**Context:**
`wrangler dev` with Durable Objects requires Cloudflare account credentials, login steps, and can be cumbersome to spin up during rapid frontend iteration. The project needs a 1-command startup (`pnpm start`) that runs both auth and game logic immediately.

**Alternatives Considered:**
- Require `wrangler dev` always: high friction for local dev, requires Cloudflare login.
- Mock all WebSocket calls in client: diverges client code from production behavior.

**Reason for Selection:**
The hybrid dev server implements the exact same `ClientMessage` and `ServerMessage` protocol as the Cloudflare Durable Object. It allows full multiplayer testing locally across browser tabs without any cloud deployment.

**Consequences:**
Game logic improvements must be maintained in sync between `packages/server/src/rooms/RoomManager.ts` (dev server) and `packages/server/src/durable-objects/AuctionRoomDO.ts` (production DO).

**Date:** 2026-10-15 (Phase 1)

---

## ADR-010: Broadcast Pitch Tactical Pitch Visualization & Archetype Card Imagery

**Decision:**
1. Implement a 2D broadcast pitch visualization (`SquadPitchView.tsx`) mapping players to dynamic tactical roles (`TOP_ORDER`, `MIDDLE_ORDER`, `FINISHER`, `ALL_ROUNDER`, `SPINNER`, `PACER`, `WICKET_KEEPER`).
2. Generate and ship bespoke stylized SVG archetype portrait illustrations (`assets/archetypes/*.svg`) representing all playing archetypes and star tiers, completely removing placeholder emoji avatars.

**Context:**
Cricket fans judge squad balance through tactical XI pitch positions. Generic emojis do not convey the AAA broadcast quality required for the Discord Activity. High-contrast vector archetypes provide immediate role recognition without requiring licensed player photographs.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-10-15 (Phase 3)

---

## ADR-011: Audio Manager with Procedural Web Audio Synthesizer Fallback

**Decision:**
Implement an audio manager (`packages/client/src/utils/audioManager.ts`) utilizing the Web Audio API to synthesize procedural broadcast SFX (bid paddles, hammer strikes, timer countdown ticks, fanfare), complemented by pre-rendered public assets when available.

**Context:**
Real-time audio feedback is essential for auction tension. External audio file dependencies can fail to load or be blocked by cross-origin policies. Procedural Web Audio API sound synthesis produces zero network overhead, zero latency, and 100% reliable sound effects in any browser or Discord iframe.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-10-15 (Phase 3)

---

## ADR-012: Zero-Cost Architectural Commitment & Budget Discipline

**Decision:**
Strictly commit to a **₹0/month operating budget**. All cloud resources (Cloudflare Workers, Durable Objects, D1, Pages) and assets must operate within perpetually free tiers. Never introduce paid third-party dependencies, API subscriptions, or hosted databases without explicit user consent.

**Context:**
The project is designed to run with zero recurring hosting costs. Durable Objects and Cloudflare Workers offer generous daily free quotas that comfortably satisfy community Discord Activity usage.

**Status:** APPROVED & ENFORCED.

**Date:** 2026-10-15 (Phase 3)

---

## ADR-013: Zero-Scroll Viewport Optimization for Discord Embeds

**Decision:**
Refactor all critical activity screens (`HomeLobby`, `LobbyView`, `AuctionStage`, `SquadPitchView`) to fit completely within a single 100vh viewport without page-level vertical scrollbars (`overflow: hidden`).

**Context:**
Discord Activities run inside fixed-dimension embedded iframes. Page-level scrolling obscures live auction countdowns, bid buttons, and player statistics, degrading user experience on mobile and smaller desktop monitors.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-10-15 (Phase 3)

---

## ADR-014: Deterministic Seeded Lot Shuffling for Multiplayer Parity

**Decision:**
Implement a deterministic Pseudo-Random Number Generator (PRNG) using mulberry32 seeded by the room code (`this.state.roomCode`) to guarantee identical lot order across all reconnects and server instances.

**Context:**
Using `Math.random()` caused lot sequence discrepancies between server rebuilds and client expectations. Deterministic seeded shuffling ensures predictable, testable, and reproducible auction lot sequences.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-10-15 (Phase 3)

---

## ADR-015: Automated Discord DM Dispatch of Final Squad Summaries

**Decision:**
Upon auction conclusion (`endAuction`), dispatch formatted markdown direct messages containing full squad rosters, purse remaining, and player ratings directly to each participating manager's Discord inbox via the Discord REST API (`/users/@me/channels` and `/channels/{id}/messages`).

**Context:**
Players want a permanent record of their auction draft results in their Discord chat history after the Activity window is closed.

**Consequences:**
- Bot must share at least one mutual server with the player (which is guaranteed when running the Activity in a voice/text channel of that server).
- Bot token is kept strictly in server `.env` (`DISCORD_BOT_TOKEN`) and never exposed to client code.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-10-15 (Phase 3)

---

## ADR-016: Singleton HTML5 Audio Manager, Autoplay Fallback & Stage-Based Dynamic Fade

**Decision:** Implement a centralized singleton `AudioManager` (`packages/client/src/utils/audioManager.ts`) to manage activity background music:
1. **Asset Location:** Place the audio track in `packages/client/public/audio/main-music.mp3`, served directly by Vite at `/audio/main-music.mp3`.
2. **Lifecycle & Seamless Looping:** Set `audio.loop = true`. Play continuous music across Opening Screen, Home Lobby, War Room, and Squad Pitch.
3. **Auction Silence Fade:** When the active screen transitions to `AUCTION` (or on `onAuctionStarted`), the audio smoothly fades out over 1200ms using `requestAnimationFrame` interpolation down to volume 0 and pauses, heightening bidding tension. When returning to non-auction screens, it smoothly fades back in.
4. **Browser Autoplay Fallback:** If the browser or Discord iframe blocks initial autoplay before user interaction (`NotAllowedError`), register a lightweight one-time gesture listener on `window` to unlock and fade in audio on first touch/click.
5. **In-Game Settings & Persistence:** Persist user volume and mute preferences in `localStorage` (`bidxi_music_volume`, `bidxi_music_muted`). Provide a broadcast-styled Settings Modal on the Home screen with a smooth slider, volume presets (`MUTE`, `25%`, `50%`, `75%`, `100%`), and instant volume reflection.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-10-16 (Phase 3)

---

## ADR-017: Bespoke Independent Typography Pairing (Clash Display + Satoshi via Fontshare)

**Decision:** Replace generic Google Fonts (`Inter` and `Rajdhani`) with a bespoke independent foundry pairing from the Indian Type Foundry via Fontshare: **Clash Display** (Display / Timers / Lot Titles / Numbers) and **Satoshi** (Body / Telemetry / Financial Tables / Controls).

**Context:** The visual identity of BidXI requires an authentic AAA sports-broadcast feel (tension, financial prestige, and sharp statistical legibility). Generic fonts like Inter and Roboto fail to project distinct brand character, while Rajdhani is overused. Independent foundries like Fontshare provide high-character typefaces with variable font support and commercial-free licensing meeting the strict ₹0/month project constraint (ADR-012).

**Alternatives Considered:**
- Inter + Rajdhani (original default): Functional, but visually generic and lacks bespoke tournament punch.
- PP Neue Machina (Pangram Pangram): Exceptional mechanical character, but requires paid commercial licensing ($40–$200) violating the strict ₹0/month budget constraint.
- Syne (Velvetyne): Distinctive, but too wide and artistic; poor micro-legibility for dense cricket stats grids.
- Cabinet Grotesk + Satoshi: Strong, but Clash Display provides superior brutalist numeral presence for auction countdowns and crore bid values.

**Reason for Selection:**
1. **Brand Synergy:** Designed by the Indian Type Foundry (ITF), establishing an authentic connection with the premier Indian cricket tournament.
2. **Visual Authority:** Clash Display features sharp geometric terminals and commanding uppercase silhouettes perfect for player names, bid paddles, and countdown timers.
3. **Telemetry & Small-Scale Legibility:** Satoshi features large x-height, high-contrast counters, and native tabular numerals (`tnum`), preventing numerical layout shift during fast bidding updates.
4. **Licensing & Performance:** 100% free for commercial web use with lightweight WOFF2 variable delivery (<40 KB).

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-11-22

---

## ADR-018: Locked 4:3 (Height:Width) Trading Card Ratio & Image-Free Telemetry Box Fallback

**Decision:**
1. **Trading Card Proportion Lock:** Enforce a strict `aspect-ratio: 3 / 4` (Height 4 : 3 Width) on `.fullCardView` with dual-axis container constraints (`calc(100cqw * 4 / 3)` and `calc(100cqh * 3 / 4)`). All overlay elements (role badges, OVR, name, stats grid, scrims, and sold stamps) scale together as a unified group using the container-query unit `--c-unit: 1cqi`.
2. **Cardless Compact Telemetry Box Fallback:** In small dimension viewports (container height `< 225px`, container width `< 185px`, viewport height `< 560px`, or mobile portrait `< 375px`), automatically unmount/hide the trading card image and replace it with a sleek horizontal telemetry rectangle (`.compactBoxView`).
3. **Telemetry Box Elements:** Displays Player Name (Clash Display, uppercase), OVR badge, Role & Nationality badge, Base Price pill (`₹2.00 Cr`), 4-column IPL Stats grid, and dynamic SOLD/UNSOLD status banner without requiring an image asset.
4. **Interactive Mode Switcher:** Provide a user toggle pill (`AUTO`, `CARD`, `BOX`) on the player stage allowing manual overrides and testing across device profiles.

**Context:** On Discord mobile app embedded iframes or small browser windows, vertical space is highly constrained. Shrinking an image card too small causes overlay text to collide or become unreadable. A locked 4:3 (height:width) aspect ratio maintains the authentic physical trading card look on standard screens, while the image-free compact box guarantees 100% legibility and zero-scroll HUD integrity on miniature screens.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-11-22

---

## ADR-019: Fast Auction Blitz Mode, IPL Auction Set Sequencing & Franchise Bidding Attribution

**Decision:**
1. **⚡ Fast Auction Mode (Preset in Room Creation):**
   - Introduce a 1-click **Fast Auction Mode** preset alongside standard IPL rules.
   - Configures: **5 Players Target Squad**, **Max 2 Overseas Players**, **₹60 Cr Starting Purse**, and **5-second Hammer Countdown** per lot.
   - Server-enforced via `RoomManager`: squad capacity capped at 5, overseas capped at 2, instant 5-second timer reset on counter-bids, and dynamic auto-conclude when all claimed teams fill their 5-player squads.
   - Inter-lot celebration interval streamlined to 2.2 seconds in fast mode (vs 4.0 seconds in standard) to maintain high-tempo blitz energy.
2. **🏏 IPL Auction Set Sequencing System:**
   - Migrate from unconstrained global player lot randomization to official IPL auction set ordering:
     - `M1`, `M2` (Marquee Batters, All-Rounders, Bowlers)
     - Capped Role Sets: `BAT1`, `AR1`, `WK1`, `FAST1`, `SPIN1`, `BAT2`, `AR2`, `WK2`, `FAST2`, `SPIN2`
     - Uncapped Role Sets: `UBAT1`, `UAR1`, `UWK1`, `UFAST1`, `USPIN1`, `UBAT2`, `UAR2`, `UFAST2`
     - Accelerated Round: `ACCEL` (remaining / unsold pools)
   - Stamped all 182 canonical players with:
     - `subRole`: `BAT` | `WK` | `AR` | `FAST` | `SPIN`
     - `cappedStatus`: `CAPPED` | `UNCAPPED`
     - `auctionSet`: `M1`, `BAT1`, etc.
   - Algorithm `buildAuctionLotSequence(players, seed)` strictly progresses through sets in official sequence while drawing randomly *within* each set using a seeded PRNG for deterministic cross-client synchronization.
3. **🏷️ Enhanced Live Bids Franchise Clarity & Practice Mode Isolation:**
   - Added explicit team pill badges (`CSK`, `MI`, `RCB`, etc.) with team brand colors, pulse indicator, and full franchise names (e.g. `Chennai Super Kings`) in the live bids feed.
   - Practice auction removes multi-tab navigation (`TEAMS`, `AUCTION`, `SQUAD`) in favor of a single prominent `🚪 LEAVE AUCTION` button, returning the user cleanly to Home.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-11-22

---

## ADR-020: Host Mid-Match Timer Adjustment, Democratic Lot Skip & Inter-Set Voting

**Decision:**
1. **⏱️ Host Mid-Match Timer Adjustment:**
   - Allow the room host to modify the lot countdown timer duration (pills: `5s`, `10s`, `15s`, `20s`, `30s`) even during an ongoing auction match.
   - Enforce server-authoritative progression: changing `bidTimerSeconds` does not disrupt or truncate the active lot countdown; instead, the new timer duration strictly takes effect starting from the **next LOT or player**, and is broadcast to all clients via a `NEXT: Xs` indicator and feedback toast.
2. **⏭️ Democratic Lot Skip & Instant Hammer:**
   - Introduce a real-time `SKIP / PASS` option button for participants:
     - **No Active Bid:** If all active participants vote to skip, the player is immediately marked `UNSOLD` and advances to the next lot without waiting out the countdown.
     - **Active Bid Present:** The participant holding the current highest bid is barred from skipping (`HOLDING BID 👑`). If all other participants click skip/pass, the auction hammer drops immediately and the player is **sold instantly** to the highest bidder at the active price.
     - Placing a higher counter-bid automatically resets all skip votes to ensure unanimous consent on every price level.
3. **🗳️ Inter-Set Democratic Voting for Remaining Auction Sets:**
   - When any auction set concludes (e.g. `M1`, `BAT1`), the server initiates a 10-second Inter-Set Voting window before moving to the next lot.
   - Participants cast 1 vote for their preferred upcoming set from all remaining sets.
   - **Majority Requirement:** A candidate set must win a strict majority (> 50% of active voters).
   - If a majority is attained, that set is dynamically brought forward as the **NEXT** set to be auctioned, and will not reappear in its original sequence slot.
   - If no majority is reached (or on tie/no votes), the auction gracefully falls back to the natural default IPL sequence order.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-11-22

---

## ADR-021: Fast Auction Config Initialization, Mid-Auction Restart Prevention & Dynamic HUD Limits

**Decision:**
1. **🚀 Atomic Fast Auction Configuration on Join:**
   - Transport `initialConfig` directly inside the `JOIN_ROOM` WebSocket payload (`packages/shared/src/types/protocol.ts`).
   - When the host creates a room or first joins, the server atomically applies the initial configuration (Fast Auction: 5 players, 2 overseas cap, ₹60 Cr purse, 5s timer) upon room instantiation rather than relying on a secondary `UPDATE_CONFIG` message that could race with host ID binding.
   - Guard `UPDATE_CONFIG` in `RoomManager` so if `hostId` has not yet been set on room creation, it immediately binds the current sender as host before updating.
2. **🛡️ Mid-Auction Restart Protection & War Room Navigation:**
   - In `RoomManager.handleMessage('START_AUCTION')`, establish an authoritative server-side guard: if `this.state.phase === 'AUCTION'` or `'COMPLETED'`, immediately reject the start request with a warning log and do not touch `currentLotIndex` or lots.
   - In `LobbyView.tsx`, when the auction is already underway (`roomState.phase === 'AUCTION'`), replace the `START AUCTION ➔` button with `RETURN TO LIVE AUCTION (LOT #{lotNumber}) ➔` with distinct styling. Clicking it invokes only `onEnterAuction()` view navigation and never sends a restart command.
   - Added visual mode indicators (`⚡ FAST BLITZ` vs `🏏 STANDARD IPL`) on the War Room banner.
3. **⚡ Fast Mode Curated Lot Pool & Dynamic HUD Capacity:**
   - In `RoomManager.startAuction()`, if `isFastMode` is active (`maxSquadSize <= 5` or `startingPurseCr <= 60`), filter the auction lot pool to the top 47 marquee and round 1 capped superstars (`M1`, `M2`, `BAT1`, `AR1`, `WK1`, `FAST1`, `SPIN1`).
   - Broadcast total lots in `currentLot.totalLots` and `BID_UPDATE` to eliminate hardcoded `/ 182` lots.
   - Replace hardcoded `/ 18` players signed and `/ 8` overseas limits in `AuctionStage.tsx` with dynamic bindings (`roomState?.config?.maxSquadSize ?? 18` and `roomState?.config?.maxOverseas ?? 8`).

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-11-22

---

## ADR-022: Host Auctioneer Controls Hub, Queueable Set Sequencing & Uncontested Instant Hammer

**Decision:**
1. **⚙️ Host Auctioneer Controls Trigger & High Z-Index Modal:**
   - Placed a dedicated `⚙️ SETTINGS` button immediately to the right of `TEAMS`, `AUCTION`, `SQUAD` in the top header (`Header.tsx`), visible strictly to the room host (`isHost`).
   - Replaced clipped inline dropdowns with a high-priority, full-viewport backdrop modal (`HostSettingsModal.tsx`, `z-index: 10000`, `backdrop-filter: blur(8px)`), fully visible and touch-accessible across desktop, tablet, and mobile viewports.
2. **⏱️ Auction Hammer Countdown Timer Adjustment:**
   - Host can select countdown durations (`5s Blitz`, `10s Fast`, `15s Standard`, `20s Relaxed`, `30s Extended`).
   - Changes take effect dynamically starting from the **upcoming player lot** without disrupting or truncating the active in-flight lot.
3. **🏏 Queueable Next Coming Set / Pool Selection:**
   - Displays current ongoing set (`ONGOING: M1`) with active in-progress lot telemetry.
   - Filters candidate sets to **unstarted & unfinished sets only**, strictly hiding the currently ongoing set and any fully exhausted sets.
   - Host can queue any eligible set (`SELECT_NEXT_SET`); the server stores `queuedNextSet`, and upon conclusion of the active set, immediately moves all remaining lots of the queued set to the front of the auction queue, bypassing or prioritizing over natural sequence.
4. **🔨 Uncontested Instant Hammer & Solo Testing Skip Resolution:**
   - When a manager is testing alone or holds an uncontested high bid with all other managers having passed, the skip button converts to `🔨 HAMMER (WIN NOW)`. Clicking drops the hammer immediately and awards the player to the bidder without stalling out the countdown.
   - When no bids are present, voting skip triggers instant `UNSOLD` resolution with a brisk transition delay (~900ms vs 4000ms), eliminating lag.
5. **🏷️ Top IPL Auction Set Banner & Marquee Pool Clarity:**
   - Built a dedicated Set Context Bar above the player card displaying Set Code (`M1`, `M2`, `BAT1`), Set Name (`Marquee Superstars`), set progress (`Lot 3 of 8 in Set`), and queued next set indicator.
   - Clarified Marquee round composition (`Premier All-Role Superstars: Batters, Bowlers, Keepers & All-Rounders`), making clear why diverse player roles appear in M1/M2 before specialized role sets (`BAT1`, `FAST1`, etc.).

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-11-22

---

## ADR-023: Role-Interleaved Fast Blitz Set Sequencing, Authoritative Set Progress & Solo Practice Set Controls

**Decision:**
1. **⚡ Role-Interleaved Fast Blitz Set Sequencing (`FAST_AUCTION_SET_ORDER`):**
   - In Fast Auction Mode (5-player squad target or <=60 Cr purse), the auction lot sequence interleaves sets across all core cricket disciplines in a 2-lot window:
     `M1 (2 lots) -> BAT1 (2 lots) -> AR1 (2 lots) -> WK1 (2 lots) -> FAST1 (2 lots) -> SPIN1 (2 lots) -> M2 (2 lots) -> BAT2 (2 lots)...`
   - Guarantees that managers drafting 5-player squads actively bid across Marquee, Capped Batters, All-Rounders, Wicketkeepers, Fast Bowlers, and Spinners within 10-12 lots, completely preventing the auction from concluding prematurely inside `M1`.
   - In Standard Mode (18-25 players), the full canonical IPL set exhaustion order is maintained (`M1 (8) -> M2 (8) -> BAT1 (8) -> AR1 (8) -> WK1 (4) -> FAST1 (8)...`).
2. **📡 Server-Authoritative Set Progress Telemetry (`lotIndexInSet` & `totalLotsInSet`):**
   - The server computes `lotIndexInSet` and `totalLotsInSet` authoritatively from `this.auctionLots` and delivers them in `currentLot` (`packages/shared/src/types/protocol.ts`).
   - Fixes the bug where `lotIndexInSet` was previously computed by slicing unsorted raw player JSON on the client, which left the UI stuck on `LOT 1 OF 8 IN SET` on every lot.
3. **📋 Dynamic Authoritative `upcomingSets` in RoomState:**
   - Server computes distinct upcoming sets from `this.auctionLots.slice(nextLotIndex)` and exposes `upcomingSets?: string[]` in `RoomState`.
   - `HostSettingsModal` consumes `roomState.upcomingSets` directly, ensuring the queueable set selection reflects true unstarted/unfinished sets with remaining players in the live queue.
4. **🏏 Set Context Bar Role Specialization & Upcoming Next Indicator:**
   - Set Context Bar dynamically renders role descriptors based on set prefix:
     - `BAT1`/`BAT2`/`UBAT1`: `🏏 Specialist Batters Pool`
     - `AR1`/`AR2`/`UAR1`: `⚡ Dynamic All-Rounders Pool`
     - `WK1`/`WK2`/`UWK1`: `🧤 Specialist Wicketkeeper-Batters Pool`
     - `FAST1`/`FAST2`/`UFAST1`: `🔥 Pace Attack (Fast Bowlers Pool)`
     - `SPIN1`/`SPIN2`/`USPIN1`: `🌀 Spin Specialists Pool`
     - `M1`/`M2`: `★ Premier All-Role Superstars (Batters, Bowlers, Keepers & All-Rounders)`
   - Displays `NEXT: [NAME] ([CODE])` pill so managers always know which pool enters the arena next.
5. **⏭️ Solo Practice Set Navigation:**
   - Practice Mode now defaults to fast blitz sequencing, allowing testers to experience every role set within minutes.
   - Added a dedicated `⏭️ NEXT SET` button beside the practice stage controls, allowing instant jumping to the start of the next set (`BAT1`, `AR1`, `WK1`, `FAST1`, `SPIN1`) for rapid solo verification.

**Status:** APPROVED & IMPLEMENTED.

**Date:** 2026-11-22

---

## ADR-024: Consolidated 9-Set Auction Structure (Single Set per Role & Tier)

**Decision:**
Consolidate the 21 fragmented IPL auction sets (`M1`/`M2`, `BAT1`/`BAT2`, `FAST1`/`FAST2`, `SPIN1`/`SPIN2`, `ACCEL`, etc.) into **9 unified sets** with one set per discipline/tier and zero separate `ACCEL` overflow:
- `M` (`Marquee`): 16 premier capped superstars across all roles (4 BAT, 4 AR, 4 WK, 2 FAST, 2 SPIN)
- `BAT` (`Capped Batters`): 31 players
- `AR` (`Capped All-Rounders`): 40 players
- `WK` (`Capped Wicketkeepers`): 8 players
- `BOWL` (`Capped Bowlers`): 35 players (merged Pace + Spin)
- `UBAT` (`Uncapped Batters`): 15 players
- `UAR` (`Uncapped All-Rounders`): 15 players
- `UWK` (`Uncapped Wicketkeepers`): 3 players
- `UBOWL` (`Uncapped Bowlers`): 19 players (merged Uncapped Pace + Spin)

**Context:**
Splitting roles into Tier 1 / Tier 2 (`1`/`2`), separating `FAST` and `SPIN`, and routing 53 remaining players to `ACCEL` created too many small sets (2–8 players) and an oversized accelerated dump. Consolidating into single sets per role/tier and distributing all `ACCEL` players into their respective sets improves set pacing, inter-set voting clarity, and host queue selection.

**Status:** APPROVED BY USER & IMPLEMENTED.

**Date:** 2026-12-16

---
